"""Build the static web map (docs/index.html) from data/processed/venue_scores.csv.

The page is a single self-contained HTML file (Leaflet from cdnjs, venue data
embedded), so it can be opened locally or served by GitHub Pages from /docs.
"""
from __future__ import annotations

import base64
import datetime as dt
import json
import os
from pathlib import Path

import numpy as np
import pandas as pd

from . import config

HERE = Path(__file__).resolve().parent
BASE_FIELDS = ["venue_id", "name", "address", "town", "postcode", "lat", "lng", "game_night", "url",
               "rated", "recently_active", "ease_score", "v1_ease_score", "field", "seasons",
               "nights_total", "last_played", "field_rating", "field_rank", "field_ranked_of",
               "top_players", "regulars", "regular_attendance", "sim_seasons_average", "top_regulars"]
SIM_PREFIXES = ("p_qualify_", "p_win_night_", "p_top3_night_", "points_per_night_")
INT_FIELDS = {"seasons", "field_rank", "field_ranked_of", "top_players", "regulars", "sim_seasons_average"}


def build(out: Path = config.DOCS / "index.html") -> Path:
    df = pd.read_csv(config.PROCESSED / "venue_scores.csv")
    cols = [c for c in BASE_FIELDS if c in df] + [c for c in df if c.startswith(SIM_PREFIXES)]
    df = df[cols].astype(object).where(df[cols].notna(), None)
    records = []
    for r in df.to_dict(orient="records"):
        for k, v in r.items():
            if v is None or isinstance(v, str):
                continue
            if k in ("rated", "recently_active"):
                r[k] = bool(v)
            elif k in INT_FIELDS or k == "venue_id":
                r[k] = int(v)
            elif isinstance(v, (float, np.floating)):
                r[k] = round(float(v), 4 if k.startswith("p_") else 2)
        records.append(r)

    years = f"{config.year_label(config.YEAR_IDS[0])[:4]}–{config.year_label(config.YEAR_IDS[-1])[-4:]}"
    meta = {"generated": dt.date.today().strftime("%-d %b %Y"), "years": years,
            "n_venues": len(records), "n_rated": sum(r["rated"] for r in records)}
    st_path, pl_path = config.PROCESSED / "standings.csv", config.PROCESSED / "players.csv"
    if st_path.exists():
        st = pd.read_csv(st_path, usecols=["venue_id", "year_id", "season"])
        meta["n_rows"] = f"{len(st):,}"
        meta["n_tables"] = f"{len(st.drop_duplicates()):,}"
    if pl_path.exists():
        meta["n_linked"] = f"{(pd.read_csv(pl_path, usecols=['venues'])['venues'] > 1).sum():,}"
    report_path = config.PROCESSED / "model_report.json"
    if report_path.exists():
        rep = json.loads(report_path.read_text())
        h = rep.get("holdout", {})
        meta |= {"people_rated": f"{rep['people_rated']:,}", "nights": f"{rep['nights']:,}",
                 "player_nights": f"{rep['player_nights']:,}", "holdout_nights": f"{h.get('nights', 0):,}",
                 "fav_win": f"{h.get('favourite_win_rate', 0):.0%}", "chance_win": f"{h.get('chance_win_rate', 0):.0%}"}

    page = (HERE / "map_template.html").read_text(encoding="utf-8")
    page = page.replace("/*__LEAFLET_CSS__*/", (HERE / "static" / "leaflet.css").read_text(encoding="utf-8"))
    # json.dumps output is safe inside <script> once "</" is escaped.
    page = page.replace("/*__DATA__*/[]", json.dumps(records, ensure_ascii=False).replace("</", "<\\/"))
    page = page.replace("/*__META__*/{}", json.dumps(meta))
    # The template is a page body for Claude's preview; as a standalone file it
    # needs a doctype and charset, or browsers mis-decode "·" as "Â·".
    page = '<!doctype html>\n<html lang="en">\n<meta charset="utf-8">\n' + page
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page, encoding="utf-8")
    write_players(df, out.parent / "players.enc.js")
    print(f"map with {len(records)} venues -> {out}")
    return out


PASSWORD_FILE = config.ROOT / ".secrets" / "players_password"
KDF_ITERATIONS = 310_000


def players_password() -> str | None:
    """From $PLAYERS_PASSWORD, else .secrets/players_password (gitignored)."""
    pw = os.environ.get("PLAYERS_PASSWORD") or (PASSWORD_FILE.read_text().strip() if PASSWORD_FILE.exists() else "")
    return pw or None


def encrypt(plaintext: bytes, password: str) -> dict:
    """AES-256-GCM with a PBKDF2-SHA256 key: the same scheme the page's
    WebCrypto code reverses, so the browser can decrypt with the password."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

    salt, iv = os.urandom(16), os.urandom(12)
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=KDF_ITERATIONS).derive(password.encode())
    b64 = lambda b: base64.b64encode(b).decode()
    return {"v": 1, "kdf": "PBKDF2-SHA256", "iter": KDF_ITERATIONS, "salt": b64(salt), "iv": b64(iv),
            "ct": b64(AESGCM(key).encrypt(iv, plaintext, None))}


def write_players(venue_df: pd.DataFrame, out: Path) -> None:
    """Player rankings with names, encrypted with a password.

    The public repo and site carry only ciphertext; the map asks for the
    password and decrypts in the browser. Without a password set, no player
    file is written and the map works without names.
    """
    path = config.PROCESSED / "players.csv"
    password = players_password()
    if not path.exists() or "elo" not in pd.read_csv(path, nrows=1):
        return
    if not password:
        print(f"No {PASSWORD_FILE.relative_to(config.ROOT)} or $PLAYERS_PASSWORD: skipping player rankings.")
        return
    p = pd.read_csv(path, index_col=0)
    needed = {int(x) for ids in venue_df.get("top_regulars", pd.Series(dtype=str)).dropna()
              for x in str(ids).split(";") if x}
    keep = p[p["london_rank"].notna() | p.index.isin(needed)]
    now = p["last_t"].max()
    def tidy(name: str) -> str:
        name = " ".join(str(name).split())
        return name.title() if name.isupper() or name.islower() else name

    rows = [[int(pid), tidy(r["name"]), round(float(r["elo"])), int(r["nights"]),
             [int(v) for v in str(r["venue_ids"]).split(";") if v],
             bool(r["last_t"] >= now - 1), None if pd.isna(r["london_rank"]) else int(r["london_rank"])]
            for pid, r in keep.iterrows()]
    payload = {"fields": ["id", "name", "elo", "nights", "venues", "active", "rank"],
               "min_nights": 30, "rows": rows}
    blob = encrypt(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(), password)
    out.write_text("window.PLAYERS_ENC = " + json.dumps(blob) + ";\n", encoding="utf-8")
    print(f"{len(rows)} players -> {out} (encrypted)")
