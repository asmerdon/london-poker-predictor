"""Ratings and simulation sanity checks on synthetic data."""
import unittest

import numpy as np
import pandas as pd

from poker import config, ratings, simulate

PTS = config.POINTS_BY_POSITION + [config.PARTICIPATION_POINTS] * 50


def synthetic_nights(true_skill: dict, nights: int = 300, seed: int = 1) -> pd.DataFrame:
    """Every player plays every night; finishing order drawn from Plackett-Luce."""
    rng = np.random.default_rng(seed)
    people = list(true_skill)
    theta = np.array([true_skill[p] for p in people])
    rows = []
    for n in range(nights):
        order = np.argsort(-(theta + rng.gumbel(size=len(theta))))
        for pos, i in enumerate(order):
            rows.append(dict(venue_id=1, year_id=20, season=1 + n // 13 % 4, week=1 + n % 13,
                             player_id=people[i], points=PTS[pos], night=n, person=people[i], t=20.0))
    return pd.DataFrame(rows)


class Ratings(unittest.TestCase):
    def test_recovers_skill_order(self):
        skill = {1: 1.0, 2: 0.5, 3: 0.0, 4: 0.0, 5: -0.5, 6: -0.5, 7: -0.5, 8: -1.0, 9: -1.0, 10: -1.0}
        n = synthetic_nights(skill)
        r = ratings.fit(n)
        self.assertGreater(r[1], r[3])
        self.assertGreater(r[3], r[8])
        self.assertGreater(np.corrcoef(r.reindex(list(skill)), list(skill.values()))[0, 1], 0.9)

    def test_evaluate_favourite_beats_chance(self):
        skill = {i: (1.5 if i == 1 else 0.0) for i in range(1, 11)}
        n = synthetic_nights(skill, nights=200)
        ev = ratings.evaluate(n, ratings.fit(n))
        self.assertGreater(ev["favourite_win_rate"], ev["chance_win_rate"])
        self.assertGreater(ev["loglik_per_pick_model"], ev["loglik_per_pick_null"])


class Simulation(unittest.TestCase):
    def test_better_player_qualifies_more_and_small_fields_are_easier(self):
        rng = np.random.default_rng(0)
        def season(field):
            return pd.DataFrame([dict(week=w, person=p) for w in range(1, 14) for p in range(field)])
        r = pd.Series(0.0, index=range(30))
        small = simulate.simulate_season(season(4), r, 0.0, 3, rng, sims=2000)
        big = simulate.simulate_season(season(25), r, 0.0, 3, rng, sims=2000)
        strong = simulate.simulate_season(season(25), r, 1.0, 3, rng, sims=2000)
        self.assertGreater(small["p_qualify"], big["p_qualify"])
        self.assertGreater(strong["p_qualify"], big["p_qualify"])
        # 5 equal players each night, you included: win chance ~ 1/5
        self.assertAlmostEqual(small["p_win_night"], 0.2, delta=0.03)


if __name__ == "__main__":
    unittest.main()
