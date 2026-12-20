"""First-pass "how easy is this venue" model.

Inputs: data/processed/standings.csv (one row per player per venue-season).

1. Venue-season stats. Points are fixed per finishing position (100, 80, 70,
   60, 50, 40, 30, 20, then 10 for everyone else), so from a table's total
   points S and total games E we can solve for the number of nights N, and
   hence the average field size E/N.

2. Player skill across venues. A player's per-game "excess" at a venue is
   their points per game minus the venue-season average points per entry.
   Because players are identified by id, people who play at several venues
   link the venues together. We alternate:
       skill(player)   = shrunk average of (excess + opposition at that venue)
       opposition(vs)  = games-weighted average skill of the players there
   which converges to a cross-venue rating of each field's strength.

3. Venue features (recency weighted, newer seasons count more):
       field      average players per night            (fewer -> easier)
       opposition average skill of the people you'd face (weaker -> easier)
       qual_gap   points/night above an average entrant you'd need to
                  finish on the qualifying line if you played every week
                                                       (smaller -> easier)
   Combined as a weighted z-score, shrunk toward average for venues with
   little data, and converted to a 0-100 "ease" score (100 = easiest).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import config

WEIGHTS = {"field": 0.35, "opposition": 0.40, "qual_gap": 0.25}
HALF_LIFE_YEARS = 2.0          # a season 2 years old counts half as much
MIN_NIGHTS = 3                 # ignore venue-seasons with fewer nights
SKILL_SHRINK_GAMES = 10        # pseudo-games pulling player skill toward 0
VENUE_SHRINK_NIGHTS = 26       # ~2 seasons of data = half-trust
MIN_NIGHTS_TO_RATE = 13        # need ~a season of recent data to get a colour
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


def venue_seasons(st: pd.DataFrame) -> pd.DataFrame:
    def agg(g: pd.DataFrame) -> pd.Series:
        g = g.sort_values("position")
        S, E = g["score"].sum(), g["games"].sum()
        N = estimate_nights(S, E, g["games"].max())
        line = g[g["qualify_line"]]
        q_pos = int(line["position"].iloc[0]) if len(line) else 3
        q_score = g[g["position"] <= q_pos]["score"].min() if len(g) >= q_pos else np.nan
        return pd.Series({
            "players": len(g), "entries": E, "total_score": S, "max_games": g["games"].max(),
            "nights": N, "qualify_pos": q_pos, "qualify_score": q_score,
            "winner_score": g["score"].max(),
        })

    vs = st.groupby(["venue_id", "year_id", "season"]).apply(agg, include_groups=False).reset_index()
    vs["avg_field"] = vs["entries"] / vs["nights"]
    vs["avg_points_per_entry"] = vs["total_score"] / vs["entries"]
    vs["qual_gap"] = vs["qualify_score"] / vs["nights"] - vs["avg_points_per_entry"]
    vs["t"] = vs["year_id"] + (vs["season"] - 1) / 4
    return vs.merge(repeat_qualifiers(st), on=["venue_id", "year_id", "season"], how="left")


def repeat_qualifiers(st: pd.DataFrame, lookback: int = 4) -> pd.DataFrame:
    """Share of a season's top-3 who were also top-3 in one of the previous
    `lookback` seasons at the same venue. High = the same regulars keep winning."""
    top = st[st["position"] <= 3].copy()
    top["t"] = top["year_id"] * 4 + top["season"] - 1
    out = []
    for vid, g in top.groupby("venue_id"):
        by_t = g.groupby("t")["player_id"].apply(set).sort_index()
        for t, ids in by_t.items():
            prev = [by_t[p] for p in range(t - lookback, t) if p in by_t.index]
            if prev:
                seen = set().union(*prev)
                out.append({"venue_id": vid, "year_id": t // 4, "season": t % 4 + 1,
                            "repeat_qualifiers": len(ids & seen) / len(ids)})
    return pd.DataFrame(out, columns=["venue_id", "year_id", "season", "repeat_qualifiers"])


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


def player_skill(st: pd.DataFrame, vs: pd.DataFrame, people: pd.Series, iterations: int = 50):
    key = ["venue_id", "year_id", "season"]
    st = st.assign(player_id=st["player_id"].map(people))  # rate people, not per-venue ids
    df = st.merge(vs[key + ["avg_points_per_entry", "nights"]], on=key)
    df = df[(df["nights"] >= MIN_NIGHTS) & (df["games"] > 0)].copy()
    df["excess"] = df["score"] / df["games"] - df["avg_points_per_entry"]
    df["vs_key"] = list(zip(df["venue_id"], df["year_id"], df["season"]))

    opp = pd.Series(0.0, index=pd.Index(df["vs_key"].unique()))
    for _ in range(iterations):
        df["adj"] = df["excess"] + df["vs_key"].map(opp)
        g = df.groupby("player_id")
        skill = (g.apply(lambda x: (x["adj"] * x["games"]).sum(), include_groups=False)
                 / (g["games"].sum() + SKILL_SHRINK_GAMES))
        skill -= np.average(skill, weights=g["games"].sum())
        df["skill"] = df["player_id"].map(skill)
        new_opp = df.groupby("vs_key").apply(
            lambda x: np.average(x["skill"], weights=x["games"]), include_groups=False)
        if np.max(np.abs(new_opp - opp)) < 1e-4:
            opp = new_opp
            break
        opp = 0.5 * opp + 0.5 * new_opp   # damping

    players = (df.groupby("player_id")
                 .agg(name=("player_name", "last"), games=("games", "sum"),
                      venues=("venue_id", "nunique"), skill=("skill", "first"))
                 .sort_values("skill", ascending=False))
    opp_df = pd.DataFrame(list(opp.index), columns=key).assign(opposition=opp.values)
    return players, opp_df


def _wavg(x, w):
    m = x.notna() & (w > 0)
    return np.average(x[m], weights=w[m]) if m.any() else np.nan


def score_venues(venues: pd.DataFrame, vs: pd.DataFrame) -> pd.DataFrame:
    now = vs["t"].max()
    vs = vs[vs["nights"] >= MIN_NIGHTS].copy()
    vs["w"] = vs["nights"] * 0.5 ** ((now - vs["t"]) / HALF_LIFE_YEARS)

    rows = []
    for vid, g in vs.groupby("venue_id"):
        last = g.sort_values("t").iloc[-1]
        rows.append({
            "venue_id": vid,
            "seasons": len(g),
            "nights_total": g["nights"].sum(),
            "nights_weighted": g["w"].sum(),
            "field": _wavg(g["avg_field"], g["w"]),
            "opposition": _wavg(g["opposition"], g["w"]),
            "qual_gap": _wavg(g["qual_gap"], g["w"]),
            "repeat_qualifiers": _wavg(g["repeat_qualifiers"], g["w"]),
            "qualify_score": _wavg(g["qualify_score"], g["w"]),
            "qualify_pos": int(last["qualify_pos"]),
            "players_per_season": g["players"].mean(),
            "last_played": config.year_label(int(last["year_id"])) + f" S{int(last['season'])}",
            "last_t": last["t"],
        })
    sc = pd.DataFrame(rows)

    rated = sc["nights_weighted"] >= MIN_NIGHTS_TO_RATE
    difficulty = pd.Series(0.0, index=sc.index)
    for feat, w in WEIGHTS.items():
        x = sc.loc[rated, feat]
        z = (sc[feat] - x.mean()) / x.std(ddof=0)
        difficulty += w * z.fillna(0)
    reliability = sc["nights_weighted"] / (sc["nights_weighted"] + VENUE_SHRINK_NIGHTS)
    sc["difficulty"] = difficulty * reliability
    sc["rated"] = rated
    sc["ease_score"] = np.where(rated, 100 * (1 - sc["difficulty"].rank(pct=True)), np.nan)
    # Rank only among rated venues so the scale runs 0..100 for them.
    sc.loc[rated, "ease_score"] = 100 * (1 - (sc.loc[rated, "difficulty"].rank(pct=True) - 0.5 / rated.sum()))
    sc["recently_active"] = sc["last_t"] >= now - 0.5   # played in the last ~2 seasons

    out = venues.merge(sc, on="venue_id", how="left")
    out["rated"] = out["rated"].fillna(False).astype(bool)
    out["recently_active"] = out["recently_active"].fillna(False).astype(bool)
    return out.sort_values("ease_score", ascending=False)


def run():
    st = pd.read_csv(config.PROCESSED / "standings.csv")
    venues = pd.read_csv(config.PROCESSED / "venues.csv")
    vs = venue_seasons(st)
    people = link_people(st, venues)
    players, opp = player_skill(st, vs, people)
    vs = vs.merge(opp, on=["venue_id", "year_id", "season"], how="left")
    scores = score_venues(venues, vs).rename(columns={"ease_score": "v1_ease_score"})
    vs.to_csv(config.PROCESSED / "venue_seasons.csv", index=False)

    results_path = config.PROCESSED / "results.csv"
    if results_path.exists():
        scores, players = run_v2(st, venues, vs, people, scores, pd.read_csv(results_path))
    else:
        print("No results.csv (run `python -m poker results`): using the v1 score only.")
        scores["ease_score"] = scores["v1_ease_score"]

    players.to_csv(config.PROCESSED / "players.csv")
    scores.sort_values("ease_score", ascending=False).to_csv(config.PROCESSED / "venue_scores.csv", index=False)
    print(f"{len(vs)} venue-seasons; {scores['rated'].sum()} venues rated -> {config.PROCESSED / 'venue_scores.csv'}")
    cols = [c for c in ["name", "town", "game_night", "ease_score", "p_win_night_average", "field",
                        "field_rating", "top_players", "v1_ease_score"] if c in scores]
    print(scores[scores["rated"]].sort_values("ease_score", ascending=False)[cols].round(2).to_string(index=False))


def run_v2(st, venues, vs, people, scores, results):
    """Ratings from night-by-night results + simulated chance of qualifying."""
    import json

    from . import ratings as rt
    from . import simulate as sm

    nights = rt.build_nights(results, people)

    # Honest check: fit on everything before the last ~year, predict that year.
    cutoff = nights["t"].max() - 1
    past, future = nights[nights["t"] < cutoff], nights[nights["t"] >= cutoff]
    tuning = {sd: rt.evaluate(future, rt.fit(past, prior_sd=sd)) for sd in rt.PRIOR_SD_GRID}
    best_sd = max(tuning, key=lambda sd: tuning[sd]["loglik_per_pick_model"])
    report = {"prior_sd": best_sd, "holdout": tuning[best_sd],
              "prior_sd_tuning": {str(sd): v["loglik_per_pick_model"] for sd, v in tuning.items()}}

    r = rt.fit(nights, prior_sd=best_sd)
    sim, levels = sm.simulate_venues(nights, r, vs)
    fs = sm.field_strength(nights, r)
    report |= {"levels": levels, "people_rated": int(len(r)), "nights": int(nights["night"].nunique()),
               "player_nights": int(len(nights))}
    (config.PROCESSED / "model_report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))

    # One row per person: name, rating, rank among people with enough games.
    names = st.assign(person=st["player_id"].map(people)).groupby("person")["player_name"].last()
    played = nights.groupby("person").agg(nights=("night", "size"), venues=("venue_id", "nunique"),
                                          last_t=("t", "max"))
    players = pd.DataFrame({"name": names.reindex(r.index), "rating": r}).join(played)
    players["head_to_head_vs_average"] = 1 / (1 + np.exp(-(players["rating"] - levels["average"])))
    ranked = players["nights"] >= 30
    players.loc[ranked, "london_rank"] = players.loc[ranked, "rating"].rank(ascending=False, method="min")
    # Elo-style scale: 1500 = a typical opponent. Plackett-Luce head-to-head odds
    # 1/(1+exp(-d)) equal Elo's 1/(1+10^(-D/400)) with D = d * 400/ln(10).
    players["elo"] = 1500 + (players["rating"] - levels["average"]) * 400 / np.log(10)
    venue_nights = nights.groupby(["person", "venue_id"]).size().sort_values(ascending=False)
    players["venue_ids"] = (venue_nights.reset_index().groupby("person")["venue_id"]
                            .apply(lambda v: ";".join(map(str, v))))
    players = players.sort_values("rating", ascending=False)

    # Each venue's three highest-rated regulars (5+ nights in the last year).
    recent = nights[nights["t"] >= nights["t"].max() - 1]
    reg = recent.groupby(["venue_id", "person"]).size().reset_index(name="n").query("n >= 5")
    reg["rating"] = reg["person"].map(r)
    top_regs = (reg.sort_values("rating", ascending=False).groupby("venue_id")["person"]
                   .apply(lambda p: ";".join(map(str, p.head(3)))).rename("top_regulars"))

    scores = scores.merge(sim, on="venue_id", how="left").merge(fs, on="venue_id", how="left")
    scores["rated"] = scores["p_qualify_average"].notna()
    scores["ease_score"] = 100 * scores["p_qualify_average"]
    ok = scores["field_rating"].notna()
    scores.loc[ok, "field_rank"] = scores.loc[ok, "field_rating"].rank(ascending=False, method="min")
    scores["field_ranked_of"] = int(ok.sum())
    scores = scores.merge(top_regs, left_on="venue_id", right_index=True, how="left")
    return scores, players
