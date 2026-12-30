"""Command line entry point.

    python -m poker venues     # discover London venues  -> data/processed/venues.csv
    python -m poker scrape     # download league tables  -> data/processed/standings.csv
    python -m poker results    # night-by-night results  -> data/processed/results.csv
    python -m poker finals     # London regional final winners -> data/processed/finals.csv
    python -m poker export     # data for the web app    -> docs/data/*.json, docs/players.enc.js
    python -m poker all        # everything, in order
    python -m poker merge "Right Name" "Wrong Name"   # merge accounts the name matching misses
    python -m poker update     # weekly: only what changed, then export (GitHub Actions runs this)
    python -m poker vault pack|unpack FILE   # the private data, encrypted (for GitHub Actions)
"""
from __future__ import annotations

import argparse

import pandas as pd

from . import config


def cmd_venues(args):
    from .client import Client
    from .venues import discover

    df = discover(Client())
    config.PROCESSED.mkdir(parents=True, exist_ok=True)
    df.to_csv(config.PROCESSED / "venues.csv", index=False)
    print(f"{len(df)} London venues -> {config.PROCESSED / 'venues.csv'}")


def cmd_scrape(args):
    from .client import Client
    from .tables import scrape_standings

    venues = pd.read_csv(config.PROCESSED / "venues.csv")
    ids = venues["venue_id"].tolist()[: args.limit] if args.limit else venues["venue_id"].tolist()
    years = [int(y) for y in args.years.split(",")] if args.years else config.YEAR_IDS
    print(f"Scraping {len(ids)} venues x {len(years)} years x {len(config.SEASONS)} seasons")
    df = scrape_standings(Client(), ids, years)
    df.to_csv(config.PROCESSED / "standings.csv", index=False)
    print(f"{len(df)} standings rows -> {config.PROCESSED / 'standings.csv'}")


def cmd_results(args):
    from .client import Client
    from .tables import scrape_results

    st = pd.read_csv(config.PROCESSED / "standings.csv")
    print(f"Fetching night-by-night results for {len(st)} player-seasons")
    df = scrape_results(Client(), st)
    df.to_csv(config.PROCESSED / "results.csv", index=False)
    print(f"{len(df)} player-nights -> {config.PROCESSED / 'results.csv'}")


def cmd_finals(args):
    from .finals import cmd

    cmd(args)


def cmd_export(args):
    from .export import build

    build()


def cmd_merge(args):
    from .merges import add

    add(args.names)


def cmd_update(args):
    from .update import run

    run()


def cmd_vault(args):
    from pathlib import Path

    from . import vault

    (vault.pack if args.action == "pack" else vault.unpack)(Path(args.file))


def main():
    p = argparse.ArgumentParser(prog="poker")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("venues").set_defaults(fn=cmd_venues)
    s = sub.add_parser("scrape")
    s.add_argument("--limit", type=int, help="only the first N venues (for testing)")
    s.add_argument("--years", help="comma-separated Redtooth year ids, default 11-20")
    s.set_defaults(fn=cmd_scrape)
    sub.add_parser("results").set_defaults(fn=cmd_results)
    sub.add_parser("finals").set_defaults(fn=cmd_finals)
    sub.add_parser("export").set_defaults(fn=cmd_export)
    m = sub.add_parser("merge", help="merge players the name matching misses; first name is shown")
    m.add_argument("names", nargs="+")
    m.set_defaults(fn=cmd_merge)

    sub.add_parser("update").set_defaults(fn=cmd_update)
    v = sub.add_parser("vault")
    v.add_argument("action", choices=["pack", "unpack"])
    v.add_argument("file")
    v.set_defaults(fn=cmd_vault)

    def everything(a):
        a.limit, a.years = None, None
        for fn in (cmd_venues, cmd_scrape, cmd_results, cmd_finals, cmd_export):
            fn(a)

    sub.add_parser("all").set_defaults(fn=everything)
    args = p.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
