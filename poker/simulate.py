"""Simulate "if I played here every week, how would I do?".

For each venue we replay its most recent seasons using the real attendance
(who actually turned up each night) and the fitted ratings, and add "you",
playing every night. Finishing orders are drawn from the same Plackett-Luce
model the ratings were fitted with (Gumbel trick: rating + Gumbel noise,
sorted). Points follow the Redtooth scale, the season table is totted up, and
we count how often you finish inside the qualifying places.

"You" is simulated at several skill levels, set as percentiles of the
ratings of the people you actually sit down with across London (each
player-night counts once), so "average" means an average opponent.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import config

SIMS = 2000
SEASONS_PER_VENUE = 4          # most recent seasons replayed per venue
MIN_NIGHTS = 6                 # skip seasons with fewer nights
HALF_LIFE_YEARS = 2.0
LEVELS = {"casual": 25, "average": 50, "good": 75, "strong": 90}   # rating percentiles

PTS = np.array(config.POINTS_BY_POSITION + [config.PARTICIPATION_POINTS] * 200)


def skill_levels(nights: pd.DataFrame, ratings: pd.Series) -> dict[str, float]:
    recent = nights[nights["t"] >= nights["t"].max() - 2]
    r = recent["person"].map(ratings).dropna()
    return {name: float(np.percentile(r, pct)) for name, pct in LEVELS.items()}


def simulate_season(season: pd.DataFrame, ratings: pd.Series, you: float, qualify_pos: int,
                    rng: np.random.Generator, sims: int = SIMS) -> dict:
    persons = season["person"].unique()
    col = {p: i for i, p in enumerate(persons)}
    theta = np.append(ratings.reindex(persons).fillna(0.0).to_numpy(), you)
    me = len(persons)
    totals = np.zeros((sims, me + 1))
    wins = top3 = pts_sum = 0.0
    n_nights = 0
    for _, g in season.groupby("week"):
        cols = np.append(g["person"].map(col).to_numpy(), me)
        noisy = theta[cols] + rng.gumbel(size=(sims, len(cols)))
        rank = np.argsort(np.argsort(-noisy, axis=1), axis=1)     # 0 = winner
        pts = PTS[rank]
        totals[:, cols] += pts
        wins += (rank[:, -1] == 0).mean()
        top3 += (rank[:, -1] < 3).mean()
        pts_sum += pts[:, -1].mean()
        n_nights += 1
    mine = totals[:, me:me + 1]
    others = totals[:, :me]
    above = (others > mine).sum(axis=1)
    tied = (others == mine).sum(axis=1)
    finish = above + np.floor(rng.random(sims) * (tied + 1))     # random tie-break
    return {
        "nights": n_nights,
        "p_qualify": float((finish < qualify_pos).mean()),
        "p_win_night": wins / n_nights,
        "p_top3_night": top3 / n_nights,
        "points_per_night": pts_sum / n_nights,
        "season_rank": float(np.median(finish) + 1),
    }


def simulate_venues(nights: pd.DataFrame, ratings: pd.Series, venue_seasons: pd.DataFrame,
                    seed: int = 7) -> tuple[pd.DataFrame, dict]:
    rng = np.random.default_rng(seed)
    levels = skill_levels(nights, ratings)
    now = nights["t"].max()
    qpos = venue_seasons.set_index(["venue_id", "year_id", "season"])["qualify_pos"]

    rows = []
    for vid, vg in nights.groupby("venue_id"):
        seasons = (vg.groupby(["year_id", "season"])
                     .agg(n=("week", "nunique"), t=("t", "min"))
                     .query("n >= @MIN_NIGHTS")
                     .sort_values("t").tail(SEASONS_PER_VENUE))
        if seasons.empty:
            continue
        for (y, s), meta in seasons.iterrows():
            sg = vg[(vg["year_id"] == y) & (vg["season"] == s)]
            w = 0.5 ** ((now - meta["t"]) / HALF_LIFE_YEARS)
            for name, you in levels.items():
                out = simulate_season(sg, ratings, you, int(qpos.get((vid, y, s), 3)), rng)
                rows.append({"venue_id": vid, "year_id": y, "season": s, "level": name, "w": w * out["nights"], **out})
    per_season = pd.DataFrame(rows)

    def wavg(g):
        return pd.Series({c: np.average(g[c], weights=g["w"])
                          for c in ("p_qualify", "p_win_night", "p_top3_night", "points_per_night", "season_rank")}
                         | {"sim_seasons": len(g)})

    summary = per_season.groupby(["venue_id", "level"]).apply(wavg, include_groups=False).reset_index()
    wide = summary.pivot(index="venue_id", columns="level")
    wide.columns = [f"{a}_{b}" for a, b in wide.columns]
    return wide.reset_index(), levels


def field_strength(nights: pd.DataFrame, ratings: pd.Series, top_n: int = 100, min_nights: int = 30) -> pd.DataFrame:
    """Recent opposition quality per venue: mean rating of who you'd sit with,
    and how many of London's top-N rated players are regulars there."""
    recent = nights[nights["t"] >= nights["t"].max() - 1]          # last ~year
    played = nights.groupby("person").size()
    eligible = ratings[played.reindex(ratings.index).fillna(0) >= min_nights]
    top = set(eligible.sort_values(ascending=False).head(top_n).index)
    rows = []
    for vid, g in recent.groupby("venue_id"):
        regulars = g.groupby("person").size()
        regulars = regulars[regulars >= 5].index
        # How often the three most frequent players turn up, as a share of nights.
        # Near 100% means the top 3 rarely miss a week: season points are harder to catch.
        share = [s.groupby("person").size().nlargest(3).mean() / s["week"].nunique()
                 for _, s in g.groupby(["year_id", "season"])]
        rows.append({
            "venue_id": vid,
            "field_rating": float(g["person"].map(ratings).mean()),
            "top_players": int(len(set(regulars) & top)),
            "regulars": int(len(regulars)),
            "regular_attendance": float(np.mean(share)),
        })
    return pd.DataFrame(rows)
