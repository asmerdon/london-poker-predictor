"""Helpers shared by the pipeline.

* night_total / estimate_nights: recover nights and field size from a league
  table's totals (points do not depend on field size).
* link_people: Redtooth player ids are per venue; link the same person across
  venues by name.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import config

LINK_MAX_MILES = 10            # same name at venues this close = same person


def night_total(n: float) -> float:
    """Total points handed out on a night with field size n (interpolated)."""
    pts = config.POINTS_BY_POSITION
    def at(k: int) -> float:
        k = max(k, 0)
        return sum(pts[:min(k, len(pts))]) + config.PARTICIPATION_POINTS * max(k - len(pts), 0)
    lo = int(np.floor(n))
    return at(lo) + (n - lo) * (at(lo + 1) - at(lo))


def estimate_nights(total_score: float, entries: float, max_games: float) -> float:
    """Solve N * night_total(E/N) = S by bisection (LHS is increasing in N)."""
    if entries <= 0:
        return 0.0
    lo, hi = max(1.0, float(max_games)), float(entries)
    if lo >= hi or lo * night_total(entries / lo) >= total_score:
        return lo
    for _ in range(60):
        mid = (lo + hi) / 2
        if mid * night_total(entries / mid) < total_score:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def _norm_name(name: str) -> str:
    tokens = "".join(c if c.isalpha() or c == " " else " " for c in str(name).lower()).split()
    return " ".join(tokens) if len(tokens) >= 2 and len(tokens[0]) >= 2 and len(tokens[-1]) >= 2 else ""


def _miles(lat1, lng1, lat2, lng2):
    lat1, lng1, lat2, lng2 = map(np.radians, (lat1, lng1, lat2, lng2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lng2 - lng1) / 2) ** 2
    return 3958.8 * 2 * np.arcsin(np.sqrt(a))


def link_people(st: pd.DataFrame, venues: pd.DataFrame, max_miles: float = LINK_MAX_MILES) -> pd.Series:
    """Map player_id -> person id.

    Redtooth player ids are per venue: the same person gets a new id at each
    pub. We link ids whose normalised full names match exactly, at venues
    within `max_miles` of each other (to limit merging different people who
    share a common name). Unlinkable names (single word, initials) stay alone.
    """
    ids = st.drop_duplicates("player_id")[["player_id", "player_name", "venue_id"]].copy()
    ids["key"] = ids["player_name"].map(_norm_name)
    loc = venues.set_index("venue_id")[["lat", "lng"]]
    parent = {pid: pid for pid in ids["player_id"]}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for key, grp in ids[ids["key"] != ""].groupby("key"):
        if grp["venue_id"].nunique() < 2:
            continue
        rows = grp.join(loc, on="venue_id").to_dict("records")
        for i, a in enumerate(rows):
            for b in rows[i + 1:]:
                if a["venue_id"] != b["venue_id"] and _miles(a["lat"], a["lng"], b["lat"], b["lng"]) <= max_miles:
                    parent[find(a["player_id"])] = find(b["player_id"])
    return pd.Series({pid: find(pid) for pid in parent}, name="person_id")
