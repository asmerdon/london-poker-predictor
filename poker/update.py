"""Weekly update: fetch only what can have changed since the last scrape.

    python -m poker update

- pubs: the venue search again (new pubs are added; pubs that have gone stay,
  with their history)
- league tables: the latest Redtooth year and the next one (in case a new
  year has started), for every pub
- night-by-night results: only for player-seasons that are new or whose
  games count changed
- regional final winners: the news posts again
then the usual export. Uses a fresh download cache, so nothing is stale.
"""
from __future__ import annotations

import tempfile
from pathlib import Path

import pandas as pd

from . import config

KEY = ["venue_id", "year_id", "season", "player_id"]


def run() -> None:
    from . import finals
    from .client import Client
    from .export import build
    from .tables import scrape_results, scrape_standings
    from .venues import discover

    client = Client(cache_dir=Path(tempfile.mkdtemp(prefix="poker-cache-")))
    P = config.PROCESSED
    old_venues = pd.read_csv(P / "venues.csv")
    old_st = pd.read_csv(P / "standings.csv")
    old_res = pd.read_csv(P / "results.csv")

    print("Pubs")
    try:
        found = discover(client)
        venues = pd.concat([found, old_venues[~old_venues["venue_id"].isin(found["venue_id"])]], ignore_index=True)
        print(f"  {len(venues)} pubs ({len(set(found['venue_id']) - set(old_venues['venue_id']))} new)")
    except Exception as exc:   # the venue search failing shouldn't stop the update
        print(f"  venue search failed ({exc}); keeping last week's list")
        venues = old_venues

    years = sorted({int(old_st["year_id"].max()), int(old_st["year_id"].max()) + 1})
    print(f"League tables for years {years}")
    new_st = scrape_standings(client, venues["venue_id"].tolist(), years)
    if new_st.empty:
        raise SystemExit("No league tables came back: is redtoothpoker.com up? Nothing changed.")
    kept = old_st[~old_st["year_id"].isin(years)]
    # Seasons that came back empty this time keep what we had (a pub's table
    # can vanish from the site when it stops running).
    got = new_st[["venue_id", "year_id", "season"]].drop_duplicates()
    lost = old_st[old_st["year_id"].isin(years)].merge(got, how="left", indicator=True)
    lost = lost[lost["_merge"] == "left_only"].drop(columns="_merge")
    st = pd.concat([kept, lost, new_st], ignore_index=True)

    before = old_st.set_index(KEY)["games"]
    now = new_st.set_index(KEY)["games"]
    changed = now[~now.index.isin(before.index) | (now != before.reindex(now.index))].index
    jobs = new_st.set_index(KEY).loc[changed].reset_index()
    print(f"Results for {len(jobs)} new or changed player-seasons")
    new_res = scrape_results(client, jobs) if len(jobs) else old_res.iloc[:0]
    drop = old_res.set_index(KEY).index.isin(changed)
    res = pd.concat([old_res[~drop], new_res], ignore_index=True)

    venues.to_csv(P / "venues.csv", index=False)
    st.to_csv(P / "standings.csv", index=False)
    res.to_csv(P / "results.csv", index=False)
    print(f"  {len(st):,} league table rows, {len(res):,} player-nights ({len(res) - len(old_res):+,})")

    print("Regional final winners")
    try:
        df = finals.scrape(client)
        if len(df):
            df.to_csv(P / "finals.csv", index=False)
        print(f"  {len(df)} London winners")
    except Exception as exc:
        print(f"  news pages failed ({exc}); keeping the old list")

    print("Export")
    build()
