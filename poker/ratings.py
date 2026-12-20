"""Player ratings from night-by-night finishing orders (Plackett-Luce).

Each night we know who played and, from the points, the finishing order of
the top 8 (100, 80, 70, ... 20); everyone else got 10 and is unordered.
Plackett-Luce treats a finishing order as repeatedly picking "who finishes
next" from the players still in, with probability proportional to exp(rating):

    P(order) = prod_k  exp(r[k-th finisher]) / sum_{j still in} exp(r[j])

We maximise that likelihood over every night at every venue, with:
  * a Gaussian prior on ratings (shrinks players with few games toward 0),
  * recency weights (a night two years old counts half),
  * people linked across venues (model.link_people), so one rating per person.

A rating difference of d means: head to head, the stronger player finishes
ahead with probability 1 / (1 + exp(-d)).
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.optimize import minimize

from . import config

PRIOR_SD = 0.7            # prior spread of ratings (model.run_v2 tunes it on held-out data)
PRIOR_SD_GRID = (0.2, 0.3, 0.45, 0.7, 1.0)
HALF_LIFE_YEARS = 2.0
TOP_PLACES = len(config.POINTS_BY_POSITION)   # 8 ordered places, rest tied


def build_nights(results: pd.DataFrame, people: pd.Series) -> pd.DataFrame:
    """Attach person ids and a night id; one row per player per night."""
    r = results.copy()
    r["person"] = r["player_id"].map(people).fillna(r["player_id"]).astype(int)
    r["night"] = r.groupby(["venue_id", "year_id", "season", "week"]).ngroup()
    r["t"] = r["year_id"] + (r["season"] - 1) / 4 + (r["week"] - 1) / 52
    return r


def _stages(nights: pd.DataFrame, person_index: dict, night_weight: pd.Series):
    """Flatten nights into Plackett-Luce choice stages.

    Returns chosen[S], weight[S], pair_stage[P], pair_player[P] where each
    stage s picks chosen[s] from the risk set {pair_player[p] : pair_stage[p]==s}.
    """
    chosen, weight, pair_stage, pair_player = [], [], [], []
    s = 0
    for nid, g in nights.groupby("night", sort=False):
        g = g.sort_values("points", ascending=False)
        idx = [person_index[p] for p in g["person"]]
        pts = g["points"].to_numpy()
        n = len(idx)
        if n < 2:
            continue
        w = night_weight[nid]
        # Ordered places: everyone scoring more than the participation 10,
        # plus the last finisher in fields of 8 or fewer (all places scored).
        ordered = int((pts > config.PARTICIPATION_POINTS).sum())
        for k in range(min(ordered, n - 1)):
            chosen.append(idx[k])
            weight.append(w)
            pair_stage.extend([s] * (n - k))
            pair_player.extend(idx[k:])
            s += 1
    return (np.array(chosen), np.array(weight), np.array(pair_stage), np.array(pair_player))


def fit(nights: pd.DataFrame, now: float | None = None, prior_sd: float = PRIOR_SD,
        half_life: float | None = HALF_LIFE_YEARS, with_sd: bool = False):
    """Fit ratings; returns a Series indexed by person id.

    half_life=None weights every night equally. with_sd=True also returns the
    posterior standard deviation of each rating (Laplace approximation: one
    over the square root of the diagonal of the Hessian at the optimum).
    """
    persons = np.sort(nights["person"].unique())
    person_index = {p: i for i, p in enumerate(persons)}
    now = nights["t"].max() if now is None else now
    t_night = nights.groupby("night")["t"].first()
    night_weight = (0.5 ** ((now - t_night) / half_life) if half_life
                    else pd.Series(1.0, index=t_night.index))

    chosen, w, ps, pp = _stages(nights, person_index, night_weight)
    S, N = len(chosen), len(persons)

    def objective(theta):
        e = np.exp(theta[pp])
        denom = np.bincount(ps, weights=e, minlength=S)
        ll = np.sum(w * (theta[chosen] - np.log(denom)))
        grad = np.bincount(chosen, weights=w, minlength=N)
        grad -= np.bincount(pp, weights=w[ps] * e / denom[ps], minlength=N)
        ll -= np.sum(theta ** 2) / (2 * prior_sd ** 2)
        grad -= theta / prior_sd ** 2
        return -ll, -grad

    res = minimize(objective, np.zeros(N), jac=True, method="L-BFGS-B", options={"maxiter": 500})
    rating = pd.Series(res.x, index=persons, name="rating")
    if not with_sd:
        return rating
    e = np.exp(res.x[pp])
    denom = np.bincount(ps, weights=e, minlength=S)
    p = e / denom[ps]
    hess = np.bincount(pp, weights=w[ps] * p * (1 - p), minlength=N) + 1 / prior_sd ** 2
    return rating, pd.Series(1 / np.sqrt(hess), index=persons, name="sd")


def evaluate(nights: pd.DataFrame, ratings: pd.Series) -> dict:
    """How well do ratings predict nights they weren't fitted on?

    Compares per-stage log-likelihood against everyone-equal (null), and the
    rate at which the highest-rated player present wins vs 1/field.
    """
    known = ratings.reindex(nights["person"].unique()).fillna(0.0)
    person_index = {p: i for i, p in enumerate(known.index)}
    theta = known.to_numpy()
    ones = pd.Series(1.0, index=nights["night"].unique())
    chosen, w, ps, pp = _stages(nights, person_index, ones)
    e = np.exp(theta[pp])
    denom = np.bincount(ps, weights=e, minlength=len(chosen))
    ll_model = np.mean(theta[chosen] - np.log(denom))
    ll_null = np.mean(-np.log(np.bincount(ps, minlength=len(chosen))))

    fav_wins, chance = [], []
    for _, g in nights.groupby("night"):
        if len(g) < 3:
            continue
        r = g["person"].map(known)
        fav_wins.append(float(g.loc[r.idxmax(), "points"] == 100))
        chance.append(1 / len(g))
    return {
        "nights": int(nights["night"].nunique()),
        "loglik_per_pick_model": round(float(ll_model), 4),
        "loglik_per_pick_null": round(float(ll_null), 4),
        "favourite_win_rate": round(float(np.mean(fav_wins)), 3),
        "chance_win_rate": round(float(np.mean(chance)), 3),
    }
