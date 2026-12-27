"""Export the data the Toothpick web app runs on (docs/data/*.json).

The app does its modelling in the browser (poker web app: docs/engine.js), so
it can offer several rating models and expose their settings. Python does the
parts that are slow or need the raw data:

  games.json    every night at every venue: who played and their points.
                Players appear as anonymous numbers (0, 1, 2, ...).
  venues.json   venue details (name, address, coordinates, game night).
  batch.json    batch Plackett-Luce ratings (fitted with scipy) for a few
                recency settings, with uncertainty, plus the same fits made
                without the final year so the app can score them on it.
  meta.json     counts and dates.
  (games.json also lists London regional final wins: finals.py.)
  ../players.enc.js  player names, encrypted with a password (see crypto.py).

Players are linked by cleaned name (model.link_people: same pub, or pubs within
10 miles, never two ids that played the same night) before they are
numbered, so one person has one number.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import re

import numpy as np
import pandas as pd

from . import config, crypto, finals, merges
from . import ratings as rt
from .model import clean_name, link_people

OUT = config.DOCS / "data"
HOLDOUT_YEARS = 1.0
# Batch Plackett-Luce variants: name -> recency half-life in years (None = no decay).
BATCH_VARIANTS = {"pl_hl1": 1.0, "pl_hl2": 2.0, "pl_all": None}


def _dump(obj, name: str) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"  {name}: {(OUT / name).stat().st_size / 1e6:.2f} MB")


def _r(a, nd=3):
    return [round(float(x), nd) for x in a]


def _finals(st, venues, people, pidx) -> list:
    """London regional final wins: [player, year, season, 'London One'] (see finals.py)."""
    path = config.PROCESSED / "finals.csv"
    if not path.exists():
        print("  no finals.csv (run: python -m poker finals)")
        return []
    df = finals.match(pd.read_csv(path).fillna(""), st, venues, people)
    df = df[df["person"].isin(pidx)]
    print(f"  {len(df)} London regional final wins matched to players")
    return [[pidx[r.person], int(r.year_id), int(r.season), r.region] for r in df.itertuples()]


def build() -> None:
    st = pd.read_csv(config.PROCESSED / "standings.csv")
    venues = pd.read_csv(config.PROCESSED / "venues.csv")
    results = pd.read_csv(config.PROCESSED / "results.csv")
    groups = merges.load_groups(st)
    people = link_people(st, venues, results, groups=groups)
    nights = rt.build_nights(results, people)
    nights = nights[nights["venue_id"].isin(venues["venue_id"])]

    persons = np.sort(nights["person"].unique())
    pidx = {p: i for i, p in enumerate(persons)}
    vids = venues["venue_id"].tolist()
    vidx = {v: i for i, v in enumerate(vids)}

    # games.json: nights in time order, players sorted by points (best first).
    nights = nights.sort_values(["t", "venue_id", "points"], ascending=[True, True, False])
    games = []
    for (vid, y, s, w), g in nights.groupby(["venue_id", "year_id", "season", "week"], sort=False):
        games.append([vidx[vid], int(y), int(s), int(w),
                      [pidx[p] for p in g["person"]], [int(x) // 10 for x in g["points"]]])
    print(f"Exporting {len(games):,} nights, {len(nights):,} player-nights, {len(persons):,} people")
    _dump({"fields": ["venue", "year", "season", "week", "players", "points_div_10"],
           "n_persons": len(persons), "keys": _keys(people, persons), "nights": games,
           "finals": _finals(st, venues, people, pidx)}, "games.json")

    _dump([{"id": int(r.venue_id), "name": r.name, "address": r.address, "town": r.town,
            "postcode": r.postcode, "lat": round(float(r.lat), 5), "lng": round(float(r.lng), 5),
            "night": r.game_night if isinstance(r.game_night, str) else "", "url": r.url}
           for r in venues.itertuples()], "venues.json")

    # Batch Plackett-Luce, tuned per variant on the final year.
    cutoff = float(nights["t"].max()) - HOLDOUT_YEARS
    past, future = nights[nights["t"] < cutoff], nights[nights["t"] >= cutoff]
    batch = {"holdout_from": round(cutoff, 4), "variants": {}}
    for name, hl in BATCH_VARIANTS.items():
        best = None
        for sd in rt.PRIOR_SD_GRID:
            train = rt.fit(past, now=cutoff, prior_sd=sd, half_life=hl)
            ll = rt.evaluate(future, train)["loglik_per_pick_model"]
            print(f"  {name} prior_sd={sd}: holdout loglik/pick {ll}")
            if best is None or ll > best[0]:
                best = (ll, sd, train)
        _, sd, train = best
        mu, sigma = rt.fit(nights, prior_sd=sd, half_life=hl, with_sd=True)
        batch["variants"][name] = {
            "half_life": hl, "prior_sd": sd,
            "mu": _r(mu.reindex(persons).fillna(0)), "sd": _r(sigma.reindex(persons).fillna(sd)),
            "train_mu": _r(train.reindex(persons).fillna(0)),
        }
    _dump(batch, "batch.json")

    years = sorted(nights["year_id"].unique())
    _dump({"generated": dt.date.today().isoformat(),
           "years": f"{config.year_label(int(years[0]))[:4]}–{config.year_label(int(years[-1]))[-4:]}",
           "n_venues": len(vids), "n_nights": len(games), "n_player_nights": int(len(nights)),
           "n_persons": len(persons), "n_league_tables": int(st[["venue_id", "year_id", "season"]].drop_duplicates().shape[0]),
           "t_max": round(float(nights["t"].max()), 4)}, "meta.json")

    # Names, encrypted. Index i = person number i in games.json.
    # Most recent name, with admin markers (Z_, Xx, "(old)") removed.
    names = (st.assign(person=st["player_id"].map(people), player_name=st["player_name"].map(clean_name))
               .loc[lambda d: d["player_name"].str.strip() != ""]
               .sort_values(["year_id", "season"]).groupby("person")["player_name"].last())
    for _, display in groups:   # manual merges: show the name chosen
        shown = st.loc[st["player_id"] == display].sort_values(["year_id", "season"])["player_name"]
        if len(shown):
            names[people[display]] = clean_name(shown.iloc[-1])
    crypto.write_names([_tidy(names.get(p, "")) for p in persons], config.DOCS / "players.enc.js")


def _keys(people: pd.Series, persons) -> list[str]:
    """A stable, anonymous key per person (so pins and exclusions saved in a
    browser survive re-exports, which renumber people): a keyed hash of the
    person's oldest Redtooth id. Without the password it can't be reversed."""
    first = people.reset_index().groupby(people.name)["index"].min()
    secret = (crypto.players_password() or "toothpick").encode()
    return [hmac.new(secret, str(int(first[p])).encode(), hashlib.sha256).hexdigest()[:10] for p in persons]


def _tidy(name: str) -> str:
    name = " ".join(str(name).split())
    if re.fullmatch(r"(?i)[zxy\s_.\-]*(n/?a)?", name):   # placeholder accounts: "Z Z", "Xxx", "Z N/A"
        return "Unnamed player"
    return name.title() if name.isupper() or name.islower() else name
