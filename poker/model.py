"""Helpers shared by the pipeline.

* night_total / estimate_nights: recover nights and field size from a league
  table's totals (points do not depend on field size).
* link_people: Redtooth player ids are per venue; link the same person across
  venues by name.
"""
from __future__ import annotations

import re

import numpy as np
import pandas as pd

from . import config

LINK_MAX_MILES = 10            # same name at venues this close = same person
RARE_NAME_KEYS = 3             # first name or surname in at most this many full names = rare: link at any distance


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


# Pubs "archive" old or duplicate accounts by renaming them so they sort to the
# bottom of the league table: "Z_Ann Smith", "Zz ANN SMITH", "Xx Ann Smith",
# "Y Ann Smith", "Z..Ann Smith", "ZAnn Smith (old)". clean_name undoes that.
_EMAIL = re.compile(r"\S+@\S+")
_TAG = re.compile(r"\((?:old|new|dup|duplicate|do not use|dnu|inactive|not used|\d+)\)", re.I)
_MARK_DOUBLE = re.compile(r"^(?:[Zz]{2,}|[Xx]{2,})(?:[\s_.\-]+|(?=[A-Z]))")
_MARK_SINGLE = re.compile(r"^[ZzXxYy][\s_.\-]+(?=\S+\s+\S)")      # needs 2+ words after it
_MARK_GLUED = re.compile(r"^[ZXY](?=[A-Z][a-z'])")                 # "ZDana", "XRobin", "YDana"
_MARK_PUNCT = re.compile(r"^[_.\-]+")


def clean_name(name: str) -> str:
    """Display name with archive markers, "(old)" tags and email addresses removed."""
    s = _TAG.sub(" ", _EMAIL.sub(" ", str(name))).replace("\u2019", "'").replace("`", "'")
    s = " ".join(s.split())
    marked = False
    for _ in range(3):
        new = s
        for rx in (_MARK_DOUBLE, _MARK_SINGLE, _MARK_GLUED, _MARK_PUNCT):
            new = rx.sub("", new, count=1)
        if new == s:
            break
        s, marked = new.strip(), True
    if marked:   # "ZDana ZO'Sample": the marker is sometimes on the surname too
        s = " ".join(re.sub(r"^[ZXY](?=[A-Z])", "", t) if len(t) >= 2 else t for t in s.split())
    else:        # "Zdana ZSample", "ZD. ZSample": a Z on every word, at least one glued to a capital
        toks = s.split()
        if len(toks) >= 2 and all(t[:1] == "Z" and len(t) >= 2 for t in toks) and \
                any(re.match(r"Z[A-Z]", t) for t in toks):
            s = " ".join(t[1:] for t in toks)
    return s


def _norm_name(name: str) -> str:
    """Key for matching people: cleaned, lower case, letters only, nicknames in
    quotes or brackets dropped. Empty (never linked) unless it looks like a
    full name: 2+ words, first and last at least 2 letters."""
    s = re.sub(r'\([^)]*\)|"[^"]*"', " ", clean_name(name)).lower()
    tokens = "".join(c if c.isalpha() or c == " " else " " for c in s).split()
    return " ".join(tokens) if len(tokens) >= 2 and len(tokens[0]) >= 2 and len(tokens[-1]) >= 2 else ""


def _miles(lat1, lng1, lat2, lng2):
    lat1, lng1, lat2, lng2 = map(np.radians, (lat1, lng1, lat2, lng2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lng2 - lng1) / 2) ** 2
    return 3958.8 * 2 * np.arcsin(np.sqrt(a))


def link_people(st: pd.DataFrame, venues: pd.DataFrame, results: pd.DataFrame | None = None,
                max_miles: float = LINK_MAX_MILES, groups: list | None = None) -> pd.Series:
    """Map player_id -> person id.

    Redtooth player ids are per venue: the same person gets a new id at each
    pub, and sometimes a second id at the same pub (the old one is then
    renamed with a marker, see clean_name). We link ids whose normalised full
    names match, at the same venue or at venues within `max_miles` of each
    other (to limit merging different people who share a common name). A
    rare name (its first name or its surname is used by at most RARE_NAME_KEYS
    different full names in the data) links at any distance. Every
    name an id has had counts. With `results`, two ids are never merged if
    they played the same night at the same pub: they must be different people.
    Unlinkable names (single word, initials) stay alone. `groups` are manual
    merges (lists of player ids, see merges.py), applied first.
    """
    names = st.drop_duplicates(["player_id", "player_name"])[["player_id", "player_name", "venue_id"]].copy()
    names["key"] = names["player_name"].map(_norm_name)
    loc = venues.set_index("venue_id")[["lat", "lng"]]
    parent = {pid: pid for pid in names["player_id"].unique()}
    nights: dict = {pid: set() for pid in parent}
    if results is not None:
        for pid, v, y, s, w in results[["player_id", "venue_id", "year_id", "season", "week"]].itertuples(index=False):
            if pid in nights:
                nights[pid].add((v, y, s, w))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra == rb or nights[ra] & nights[rb]:
            return
        if len(nights[ra]) < len(nights[rb]):
            ra, rb = rb, ra
        parent[rb] = ra
        nights[ra] |= nights.pop(rb)

    for ids, _ in groups or []:
        for other in ids[1:]:
            if ids[0] in parent and other in parent:
                if nights[find(ids[0])] & nights[find(other)]:
                    print(f"  manual merge skipped: ids {ids[0]} and {other} played the same night")
                union(ids[0], other)

    keyed = names[names["key"] != ""]
    parts = keyed.drop_duplicates("key")["key"].str.split()
    first_keys, last_keys = parts.str[0].value_counts(), parts.str[-1].value_counts()
    for key, grp in keyed.groupby("key"):
        rows = grp.drop_duplicates("player_id").join(loc, on="venue_id").to_dict("records")
        tok = key.split()
        rare = min(first_keys[tok[0]], last_keys[tok[-1]]) <= RARE_NAME_KEYS
        for i, a in enumerate(rows):
            for b in rows[i + 1:]:
                if rare or a["venue_id"] == b["venue_id"] or _miles(a["lat"], a["lng"], b["lat"], b["lng"]) <= max_miles:
                    union(a["player_id"], b["player_id"])
    return pd.Series({pid: find(pid) for pid in parent}, name="person_id")
