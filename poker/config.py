"""Project-wide settings. Tweak here rather than in the modules."""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
RAW = DATA / "raw"            # cached HTTP responses (gitignored)
PROCESSED = DATA / "processed"
DOCS = ROOT / "docs"          # static web map (GitHub Pages friendly)

BASE_URL = "https://www.redtoothpoker.com"
USER_AGENT = "london-poker-predictor/0.1 (personal hobby project; low request rate)"

# Politeness: at most this many requests per second across all worker threads.
MAX_REQUESTS_PER_SECOND = 3.0
WORKERS = 3
# The site answers slowly (~2-3 s), so more workers are needed to reach the
# same rate cap for the ~20k weekly-results requests.
WEEKS_WORKERS = 8

# Redtooth "year" ids: yearid N is labelled "(2006+N) - (2007+N)" on the site.
# A year has 4 seasons of ~13 weekly games. 11..20 = 2017-18 to 2026-27.
YEAR_IDS = list(range(11, 21))
SEASONS = [1, 2, 3, 4]


def year_label(year_id: int) -> str:
    return f"{2006 + year_id}-{2007 + year_id}"


# Venue discovery: the site's search returns every venue within ~15 miles of a
# point, so a coarse grid over Greater London's bounding box catches them all.
LONDON_BBOX = dict(lat_min=51.28, lat_max=51.70, lng_min=-0.52, lng_max=0.34)
GRID_STEP_LAT = 0.10   # ~11 km
GRID_STEP_LNG = 0.15   # ~10 km

# Redtooth nightly points by finishing position; everyone below 8th gets 10.
POINTS_BY_POSITION = [100, 80, 70, 60, 50, 40, 30, 20]
PARTICIPATION_POINTS = 10
