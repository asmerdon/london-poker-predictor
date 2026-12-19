"""Download and parse venue league tables.

The venue page loads its table with
    POST /league/GetVenueLeagueTable  venueid=<id>&season=<1-4>&yearid=<id>
which returns an HTML <table>. Each row has the player's numeric id in its
onclick handler, so players can be matched across venues exactly. A solid red
border marks the last qualifying position; a dashed red border marks a second
cut-off (believed to be the play-off zone).
"""
from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
from selectolax.lexbor import LexborHTMLParser as HTMLParser

from . import config
from .client import Client

ONCLICK = re.compile(r"getGraph\(this,\s*(\d+)")


def fetch_table(client: Client, venue_id: int, year_id: int, season: int) -> str:
    return client.post(
        "/league/GetVenueLeagueTable",
        {"venueid": venue_id, "season": season, "yearid": year_id},
        cache_key=f"tables/{venue_id}/{year_id}_{season}",
    )


def _int(text: str) -> int | None:
    text = text.strip()
    return int(text) if re.fullmatch(r"-?\d+", text) else None


def parse_table(html: str) -> list[dict]:
    rows = []
    for tr in HTMLParser(html).css("tr"):
        m = ONCLICK.search(tr.attributes.get("onclick") or "")
        tds = tr.css("td")
        if not m or len(tds) < 4:
            continue
        style = tds[0].attributes.get("style") or ""
        rows.append({
            "position": _int(tds[0].text()),
            "player_id": int(m.group(1)),
            "player_name": " ".join(tds[1].text().split()),
            "games": _int(tds[2].text()),
            "score": _int(tds[3].text()),
            "qualify_line": "solid red" in style,
            "second_line": "dashed red" in style,
        })
    return rows


def scrape_standings(client: Client, venue_ids, year_ids=None, seasons=None, progress=True) -> pd.DataFrame:
    year_ids = year_ids or config.YEAR_IDS
    seasons = seasons or config.SEASONS
    jobs = [(v, y, s) for v in venue_ids for y in year_ids for s in seasons]

    def work(job):
        v, y, s = job
        return [dict(venue_id=v, year_id=y, season=s, **r) for r in parse_table(fetch_table(client, v, y, s))]

    out = []
    with ThreadPoolExecutor(config.WORKERS) as pool:
        for i, rows in enumerate(pool.map(work, jobs), 1):
            out.extend(rows)
            if progress and (i % 200 == 0 or i == len(jobs)):
                print(f"  tables {i}/{len(jobs)}  (network calls so far: {client.network_calls})", flush=True)
    df = pd.DataFrame(out)
    if not df.empty:
        df.insert(2, "year_label", df["year_id"].map(config.year_label))
    return df


# ---------------------------------------------------------------------------
# Night-by-night results
#
# POST /league/GetPlayerGraphData  punterid=<id>&yearid=<id>&season=<n>
# returns "1,80||2,70||3,0||..." = points scored in each week of the season
# (0 = didn't play). Player ids are per venue, so this is that venue's data.
# Combining every player at a venue-season rebuilds each night's results.
# ---------------------------------------------------------------------------

def fetch_weeks(client: Client, player_id: int, year_id: int, season: int) -> str:
    return client.post(
        "/league/GetPlayerGraphData",
        {"punterid": player_id, "season": season, "yearid": year_id},
        cache_key=f"weeks/{year_id}_{season}/{player_id}",
    )


def parse_weeks(body: str) -> dict[int, int]:
    out = {}
    for pair in body.strip().split("||"):
        parts = pair.split(",")
        if len(parts) == 2 and parts[0].strip().isdigit() and parts[1].strip().lstrip("-").isdigit():
            out[int(parts[0])] = int(parts[1])
    return out


def scrape_results(client: Client, standings: pd.DataFrame, progress=True) -> pd.DataFrame:
    """One row per player per night played: venue, year, season, week, points."""
    jobs = standings[["venue_id", "year_id", "season", "player_id"]].drop_duplicates().to_records(index=False)

    def work(job):
        v, y, s, p = map(int, job)
        weeks = parse_weeks(fetch_weeks(client, p, y, s))
        return [dict(venue_id=v, year_id=y, season=s, week=w, player_id=p, points=pts)
                for w, pts in weeks.items() if pts > 0]

    out = []
    with ThreadPoolExecutor(config.WEEKS_WORKERS) as pool:
        for i, rows in enumerate(pool.map(work, jobs), 1):
            out.extend(rows)
            if progress and (i % 1000 == 0 or i == len(jobs)):
                print(f"  players {i}/{len(jobs)}  (network calls so far: {client.network_calls})", flush=True)
    return pd.DataFrame(out)
