"""Build the static web map (docs/index.html) from data/processed/venue_scores.csv.

The page is a single self-contained HTML file (Leaflet from cdnjs, venue data
embedded), so it can be opened locally or served by GitHub Pages from /docs.
"""
from __future__ import annotations

import datetime as dt
import json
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
    write_players(df, out.parent / "players.js")
    print(f"map with {len(records)} venues -> {out}")
    return out


def write_players(venue_df: pd.DataFrame, out: Path) -> None:
    """Player rankings with names, in a separate file that git ignores.

    The committed map only carries anonymous player ids; it loads this file if
    it is present (locally or in a private preview) to show names.
    """
    path = config.PROCESSED / "players.csv"
    if not path.exists() or "elo" not in pd.read_csv(path, nrows=1):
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
    out.write_text("window.PLAYERS = " + json.dumps(payload, ensure_ascii=False).replace("</", "<\\/") + ";\n",
                   encoding="utf-8")
    print(f"{len(rows)} players -> {out} (gitignored)")
