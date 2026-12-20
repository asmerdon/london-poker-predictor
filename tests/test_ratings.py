"""Ratings and simulation sanity checks on synthetic data."""
import unittest

import numpy as np
import pandas as pd

from poker import config, crypto, ratings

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


class Uncertainty(unittest.TestCase):
    def test_sd_shrinks_with_more_nights(self):
        skill = {i: 0.0 for i in range(1, 11)}
        few = ratings.fit(synthetic_nights(skill, nights=20), with_sd=True)[1]
        many = ratings.fit(synthetic_nights(skill, nights=300), with_sd=True)[1]
        self.assertTrue((many < few).all())
        self.assertTrue((few < ratings.PRIOR_SD).all())

    def test_no_decay_option(self):
        n = synthetic_nights({1: 1.0, 2: 0.0, 3: -1.0}, nights=50)
        r = ratings.fit(n, half_life=None)
        self.assertGreater(r[1], r[3])


class Crypto(unittest.TestCase):
    def test_round_trip(self):
        blob = crypto.encrypt(b'{"names":["A"]}', "pw")
        self.assertEqual(crypto.decrypt(blob, "pw"), b'{"names":["A"]}')
        with self.assertRaises(Exception):
            crypto.decrypt(blob, "wrong")


if __name__ == "__main__":
    unittest.main()
