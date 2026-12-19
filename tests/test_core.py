"""Run with:  .venv/bin/python -m pytest -q   (or python -m unittest)"""
import unittest

import pandas as pd

from poker import model
from poker.tables import parse_table

# Same shape as the site's GetVenueLeagueTable response (synthetic names).
TABLE = (
    '<table class="styledTbl pointer"><tr class="smallText"><th>Position</th><th>Player</th><th>Games</th><th>Score</th></tr>'
    '<tr onclick="getGraph(this,111,20,3)"><td style=\'\'>1</td><td class=\'underlineText\'>Ann  Example</td><td>3</td><td>250</td></tr>'
    '<tr onclick="getGraph(this,222,20,3)"><td style=\'border-bottom:3px solid red;\'>2</td><td>Bob Example</td><td>3</td><td>190</td></tr>'
    '<tr onclick="getGraph(this,333,20,3)"><td style=\'border-bottom:3px dashed red;\'>3</td><td>Cat Example</td><td>2</td><td>90</td></tr>'
    "<table>"
)


class ParseTable(unittest.TestCase):
    def test_rows_and_lines(self):
        rows = parse_table(TABLE)
        self.assertEqual([r["player_id"] for r in rows], [111, 222, 333])
        self.assertEqual(rows[0]["player_name"], "Ann Example")
        self.assertEqual((rows[0]["games"], rows[0]["score"]), (3, 250))
        self.assertTrue(rows[1]["qualify_line"] and not rows[1]["second_line"])
        self.assertTrue(rows[2]["second_line"])

    def test_empty(self):
        self.assertEqual(parse_table(""), [])


class Nights(unittest.TestCase):
    def test_night_total(self):
        self.assertEqual(model.night_total(1), 100)
        self.assertEqual(model.night_total(8), 450)
        self.assertEqual(model.night_total(13), 500)

    def test_estimate_matches_known_season(self):
        # Season rebuilt night-by-night from the weekly endpoint: 13 nights, 174 entries, 5930 points.
        self.assertAlmostEqual(model.estimate_nights(5930, 174, 13), 13.0, places=1)

    def test_small_fields(self):
        # 10 nights of exactly 4 players: 310 points a night.
        self.assertAlmostEqual(model.estimate_nights(3100, 40, 8), 10.0, places=1)


class Linking(unittest.TestCase):
    def test_same_name_nearby_links_far_does_not(self):
        st = pd.DataFrame({
            "player_id": [1, 2, 3], "player_name": ["Dana Sample", "dana  sample", "Dana Sample"],
            "venue_id": [10, 20, 30],
        })
        venues = pd.DataFrame({"venue_id": [10, 20, 30], "lat": [51.50, 51.52, 52.50], "lng": [-0.10, -0.12, -1.90]})
        people = model.link_people(st, venues)
        self.assertEqual(people[1], people[2])
        self.assertNotEqual(people[1], people[3])


if __name__ == "__main__":
    unittest.main()
