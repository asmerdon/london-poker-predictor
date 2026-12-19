# London poker predictor

Which Redtooth pub poker league in London is the easiest to do well in?

This scrapes five years of league tables for every Redtooth venue in Greater
London, scores each venue on how hard it is, and draws the result on an
interactive map: green pubs are easier, red pubs are harder.

## Quick start

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m poker all        # venues -> scrape -> model -> map
open docs/index.html                 # or serve /docs with GitHub Pages
```

Tests: `.venv/bin/python -m unittest discover -s tests -t .`

Steps can be run on their own: `venues`, `scrape` (`--limit 3` for a quick
test), `model`, `map`. Every HTTP response is cached in `data/raw/`, so
re-running is free; delete a cached file to refresh it. A full scrape is
~1,500 requests at 3 requests/second (~9 minutes).

## Where the data comes from

The site has no public API, but its pages call two JSON/HTML endpoints that
can be requested directly, so no browser automation is needed:

| Endpoint | Sends | Returns |
|---|---|---|
| `POST /venues/find_ajax/` | `lat`, `lng` | JSON: every venue within ~15 miles, with id, name, address, postcode, coordinates and game night |
| `POST /league/GetVenueLeagueTable` | `venueid`, `yearid`, `season` | HTML table: position, player, games, score. Each row carries the player's numeric id (unique per venue, not per person). A solid red border marks the qualifying cut-off, a dashed one a second cut-off |
| `POST /league/GetPlayerGraphData` | `punterid`, `yearid`, `season` | Points per week for one player (`1,80\|\|2,70\|\|…`). Not used yet: ~30x more requests |

Venue discovery queries a grid of points over London, de-duplicates, and keeps
venues whose postcode is in the London region (via postcodes.io).

Redtooth "years" are numbered: `yearid` N is labelled `(2006+N)-(2007+N)`;
each has four seasons of ~13 weekly games. The default is ids 16-20.

## Points system

Checked by rebuilding one season night by night from the weekly endpoint:

| Finish | 1st | 2nd | 3rd | 4th | 5th | 6th | 7th | 8th | 9th+ |
|---|---|---|---|---|---|---|---|---|---|
| Points | 100 | 80 | 70 | 60 | 50 | 40 | 30 | 20 | 10 |

Because points don't depend on field size, a season table's total points and
total games are enough to solve for the number of nights and the average
players per night (`model.estimate_nights`; exact on the checked season).

## The model (first pass)

See `poker/model.py`. For each venue, recent seasons weighted most (2-year
half-life):

- **field**: average players per night. Fewer opponents, more wins.
- **opposition**: cross-venue strength of the players you'd face. A
  player's per-game "excess" is their points per game minus the venue average.
  Redtooth player ids are **per venue** (the same person gets a new id at each
  pub), so people are linked across venues by exact normalised name, only
  between venues within 10 miles of each other (`LINK_MAX_MILES`) to avoid
  merging different people who share a common name. People who play at several
  pubs link the venues together; player skill and venue opposition are solved
  together by alternating averages.
- **repeat_qualifiers** (shown, not weighted yet): share of each season's top 3
  who were also top 3 in one of the previous four seasons there.
- **qual_gap**: points per night above an average entrant needed to reach
  the qualifying line if you played every week.

The three are combined as a weighted z-score (`WEIGHTS`), shrunk toward average
for venues with little data, and ranked to a 0-100 ease score. Venues need
about one season of recent data to get a colour.

## Outputs

| File | Contents | In git? |
|---|---|---|
| `data/processed/venues.csv` | London venues, coordinates, game night, borough | yes |
| `data/processed/venue_seasons.csv` | one row per venue-season: nights, field size, qualifying score… | yes |
| `data/processed/venue_scores.csv` | model features and ease score per venue | yes |
| `data/processed/standings.csv` | every player row of every table | no (players' names) |
| `data/processed/players.csv` | cross-venue player ratings | no (players' names) |
| `docs/index.html` | the map | yes |

## Ideas for the next pass

- Use the weekly endpoint for a sample of venues to get real per-night field
  sizes and finishing positions, then fit a proper finishing-order model
  (e.g. Plackett-Luce) instead of excess points per game.
- Simulate "if I play every week here, what's my chance of qualifying?"
- Add the dashed-line cut-off once its meaning is confirmed.
