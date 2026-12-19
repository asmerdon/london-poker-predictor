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
FIELDS = ["venue_id", "name", "address", "town", "postcode", "lat", "lng", "game_night", "url",
          "rated", "recently_active", "ease_score", "field", "opposition", "qual_gap",
          "qualify_score", "qualify_pos", "seasons", "nights_total", "last_played"]


def build(out: Path = config.DOCS / "index.html") -> Path:
    df = pd.read_csv(config.PROCESSED / "venue_scores.csv")
    df = df[FIELDS].replace({np.nan: None})
    records = []
    for r in df.to_dict(orient="records"):
        for k in ("ease_score", "field", "opposition", "qual_gap", "qualify_score", "nights_total"):
            if r[k] is not None:
                r[k] = round(float(r[k]), 2)
        for k in ("seasons", "qualify_pos"):
            if r[k] is not None:
                r[k] = int(r[k])
        r["rated"], r["recently_active"] = bool(r["rated"]), bool(r["recently_active"])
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
    print(f"map with {len(records)} venues -> {out}")
    return out
