"""Manual merges: people the automatic name matching misses (e.g. a typo in
one pub's spelling: "Dana" vs "Dena").

merges.json is public, so it holds no names: each Redtooth player id is stored
as a keyed hash (HMAC with the players password), and the export matches the
hashes against the ids in the data.

    python -m poker merge "Right Name" "Wrong Name" [...]

links every account with any of those names (markers like Z_ ignored) into
one person, shown under the first name.
"""
from __future__ import annotations

import hashlib
import hmac
import json

import pandas as pd

from . import config, crypto
from .model import clean_name

MERGES_FILE = config.ROOT / "poker" / "merges.json"


def _secret() -> bytes:
    pw = crypto.players_password()
    if not pw:
        raise SystemExit("Manual merges need the players password ($PLAYERS_PASSWORD or .secrets/players_password).")
    return pw.encode()


def id_hash(pid: int, secret: bytes) -> str:
    return hmac.new(secret, f"id:{int(pid)}".encode(), hashlib.sha256).hexdigest()[:16]


def _read() -> dict:
    return json.loads(MERGES_FILE.read_text()) if MERGES_FILE.exists() else {"groups": []}


def load_groups(st: pd.DataFrame) -> list[tuple[list[int], int]]:
    """[(player ids to merge, id whose name to show)] for the ids in `st`."""
    data = _read()
    if not data["groups"]:
        return []
    secret = _secret()
    by_hash = {id_hash(pid, secret): int(pid) for pid in st["player_id"].unique()}
    out = []
    for g in data["groups"]:
        ids = [by_hash[h] for h in g["ids"] if h in by_hash]
        if len(ids) >= 2:
            out.append((ids, by_hash.get(g.get("display"), ids[0])))
    return out


def add_ids(ids: list[int], display: int) -> None:
    """Merge exactly these Redtooth player ids, showing `display`'s name."""
    secret = _secret()
    data = _read()
    data["groups"].append({"ids": sorted({id_hash(p, secret) for p in ids}), "display": id_hash(display, secret)})
    MERGES_FILE.write_text(json.dumps(data, indent=1) + "\n")


def add(names: list[str]) -> None:
    """Merge every account whose cleaned name is one of `names`; show the first."""
    st = pd.read_csv(config.PROCESSED / "standings.csv")
    st["clean"] = st["player_name"].map(clean_name).str.lower().str.split().str.join(" ")
    secret = _secret()
    ids, display = [], None
    for i, name in enumerate(names):
        rows = st[st["clean"] == " ".join(name.lower().split())]
        if rows.empty:
            raise SystemExit(f"No player called {name!r} in the data.")
        found = rows.drop_duplicates("player_id")
        for r in found.itertuples():
            print(f"  {name}: id {r.player_id} at venue {r.venue_id} ({config.year_label(int(r.year_id))})")
        ids += found["player_id"].tolist()
        if i == 0:
            display = int(found.sort_values(["year_id", "season"])["player_id"].iloc[-1])
    data = _read()
    data["groups"].append({"ids": sorted({id_hash(p, secret) for p in ids}), "display": id_hash(display, secret)})
    MERGES_FILE.write_text(json.dumps(data, indent=1) + "\n")
    print(f"Merged {len(set(ids))} accounts. Re-run `python -m poker export` to apply.")
