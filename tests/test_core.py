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
    VENUES = pd.DataFrame({"venue_id": [10, 20, 30], "lat": [51.50, 51.52, 51.80], "lng": [-0.10, -0.12, -0.40]})

    def test_common_name_links_nearby_not_far(self):
        # "Dana" and "Sample" each appear in 4+ full names, so the 10-mile cap applies.
        others = ["Alex Sample", "Bo Sample", "Cy Sample", "Dana Alpha", "Dana Beta", "Dana Gamma"]
        st = pd.DataFrame({
            "player_id": [1, 2, 3] + list(range(4, 10)),
            "player_name": ["Dana Sample", "dana  sample", "Dana Sample"] + others,
            "venue_id": [10, 20, 30] + [10] * 6,
        })
        people = model.link_people(st, self.VENUES)
        self.assertEqual(people[1], people[2])
        self.assertNotEqual(people[1], people[3])

    def test_rare_name_links_at_any_distance(self):
        st = pd.DataFrame({"player_id": [1, 2], "player_name": ["Quill Zephyrine", "Quill Zephyrine"],
                           "venue_id": [10, 30]})
        people = model.link_people(st, self.VENUES)
        self.assertEqual(people[1], people[2])

    def test_marked_duplicate_at_same_pub_links(self):
        st = pd.DataFrame({"player_id": [1, 2, 3], "player_name": ["Z_Dana Sample", "Dana Sample", "Xx Robin Hood"],
                           "venue_id": [10, 10, 10]})
        people = model.link_people(st, self.VENUES)
        self.assertEqual(people[1], people[2])
        self.assertNotEqual(people[1], people[3])

    def test_never_links_two_ids_from_the_same_night(self):
        st = pd.DataFrame({"player_id": [1, 2], "player_name": ["Paul (A) Sample", "Paul (B) Sample"],
                           "venue_id": [10, 10]})
        results = pd.DataFrame({"player_id": [1, 2], "venue_id": [10, 10], "year_id": [19, 19],
                                "season": [1, 1], "week": [3, 3]})
        self.assertEqual(model.link_people(st, self.VENUES)[1], model.link_people(st, self.VENUES)[2])
        people = model.link_people(st, self.VENUES, results)
        self.assertNotEqual(people[1], people[2])


    def test_manual_groups_merge_different_spellings(self):
        st = pd.DataFrame({"player_id": [1, 2], "player_name": ["Quill Zephyrine", "Quill Zephyrina"], "venue_id": [10, 30]})
        self.assertNotEqual(model.link_people(st, self.VENUES)[1], model.link_people(st, self.VENUES)[2])
        people = model.link_people(st, self.VENUES, groups=[([1, 2], 1)])
        self.assertEqual(people[1], people[2])


class CleanName(unittest.TestCase):
    def test_strips_admin_markers(self):
        cases = {
            "Z_Dana Sample": "Dana Sample", "Z Dana Sample": "Dana Sample", "ZZ Dana Sample": "Dana Sample",
            "Zz_Dana Sample": "Dana Sample", "Xx Dana Sample": "Dana Sample", "Y Dana Sample": "Dana Sample",
            "Z..Dana Sample": "Dana Sample", "_Dana Sample": "Dana Sample", "ZDana ZSample": "Dana Sample",
            "Dana Sample (old)": "Dana Sample", "Dana Sample (Do Not Use)": "Dana Sample",
            "XDana Sample": "Dana Sample", "YDana Sample": "Dana Sample",
            "Zdana ZSample": "dana Sample", "ZD. ZSample": "D. Sample",
        }
        for raw, want in cases.items():
            self.assertEqual(" ".join(model.clean_name(raw).split()), want, raw)

    def test_keeps_real_names(self):
        for name in ["Zak Sample", "Zoe Sample", "Xavier Sample", "Yan Sample", "Dana Zhang"]:
            self.assertEqual(" ".join(model.clean_name(name).split()), name)


if __name__ == "__main__":
    unittest.main()


class Finals(unittest.TestCase):
    def test_parse_single_final_post(self):
        from poker import finals
        lines = ["VEGAS100 QUALIFIER – Quill Zephyrine – Leather Bottle, Merton", "02 Dana Sample – Crown, Sutton",
                 "Team Event Winners…", "Crown, Sutton"]
        self.assertEqual(finals.parse("RF London Two", lines),
                         [{"region": "London Two", "name": "Quill Zephyrine", "pub": "Leather Bottle, Merton"}])

    def test_parse_season_post(self):
        from poker import finals
        lines = ["Berkshire: Robin Hood", "London One: Dana Sample", "LONDON THREE – Quill Zephyrine – Star, Wallington",
                 "TEAM WINNERS", "London One: Crown"]
        self.assertEqual([(r["region"], r["name"]) for r in finals.parse("Regional Final Winners 18.1", lines)],
                         [("London One", "Dana Sample"), ("London Three", "Quill Zephyrine")])

    def test_season_of(self):
        from poker import finals
        self.assertEqual(finals.season_of("Regional Final Winners 17.2", None), (17, 2))
        self.assertEqual(finals.season_of("RF London One", pd.Timestamp("2017-06-08")), (11, 1))
        self.assertEqual(finals.season_of("RF London One", pd.Timestamp("2020-03-10")), (13, 4))
        self.assertEqual(finals.season_of("RF London One", pd.Timestamp("2025-01-17")), (18, 3))

    def test_short_first_names(self):
        from poker import finals
        self.assertEqual(finals._loose("dave sample"), finals._loose("david sample"))
