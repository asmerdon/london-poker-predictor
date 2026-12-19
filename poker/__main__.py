"""Command line entry point.

    python -m poker venues     # discover London venues  -> data/processed/venues.csv
    python -m poker scrape     # download league tables  -> data/processed/standings.csv
    python -m poker results    # night-by-night results  -> data/processed/results.csv
    python -m poker model      # score venues            -> data/processed/venue_scores.csv
    python -m poker map        # build the web map       -> docs/index.html
    python -m poker all        # everything, in order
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


def cmd_model(args):
    from .model import run

    run()


def cmd_map(args):
    from .webmap import build

    build()


def main():
    p = argparse.ArgumentParser(prog="poker")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("venues").set_defaults(fn=cmd_venues)
    s = sub.add_parser("scrape")
    s.add_argument("--limit", type=int, help="only the first N venues (for testing)")
    s.add_argument("--years", help="comma-separated Redtooth year ids, default 16-20")
    s.set_defaults(fn=cmd_scrape)
    sub.add_parser("results").set_defaults(fn=cmd_results)
    sub.add_parser("model").set_defaults(fn=cmd_model)
    sub.add_parser("map").set_defaults(fn=cmd_map)

    def everything(a):
        a.limit, a.years = None, None
        for fn in (cmd_venues, cmd_scrape, cmd_results, cmd_model, cmd_map):
            fn(a)

    sub.add_parser("all").set_defaults(fn=everything)
    args = p.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
