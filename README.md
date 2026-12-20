# London poker predictor

Which Redtooth pub poker league in London is the easiest to do well in?

This scrapes five years of league tables and night-by-night results for every
Redtooth venue in Greater London, rates every player, and simulates your chance
of qualifying at each pub if you played there every week. The result is an
interactive map: green pubs are easier, red pubs are harder.

## Quick start

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m poker all        # venues -> scrape -> results -> model -> map
cd docs && python3 -m http.server    # then open http://localhost:8000

# Hosted with GitHub Pages from /docs on main:
# https://asmerdon.github.io/london-poker-predictor/
```

Tests: `.venv/bin/python -m unittest discover -s tests -t .`

Steps can be run on their own: `venues`, `scrape` (`--limit 3` for a quick
test), `results`, `model`, `map`. Every HTTP response is cached in `data/raw/`,
so re-running is free; delete a cached file to refresh it. At 3 requests a
second, `scrape` (~1,500 requests) takes ~9 minutes and `results` (~20,000
requests) about 2 hours.

## Where the data comes from

The site has no public API, but its pages call two JSON/HTML endpoints that
can be requested directly, so no browser automation is needed:

| Endpoint | Sends | Returns |
|---|---|---|
| `POST /venues/find_ajax/` | `lat`, `lng` | JSON: every venue within ~15 miles, with id, name, address, postcode, coordinates and game night |
| `POST /league/GetVenueLeagueTable` | `venueid`, `yearid`, `season` | HTML table: position, player, games, score. Each row carries the player's numeric id (unique per venue, not per person). A solid red border marks the qualifying cut-off, a dashed one a second cut-off |
| `POST /league/GetPlayerGraphData` | `punterid`, `yearid`, `season` | Points per week for one player (`1,80\|\|2,70\|\|…`, 0 = didn't play). Ids are per venue, so this is that venue's data; all players together rebuild each night's finishing order |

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

## The model (version 2)

**1. Player ratings** (`poker/ratings.py`). Each night's top 8 finishing order
(from the points) is fitted with a Plackett-Luce model: finishers are picked one
at a time from those still in, with probability proportional to
`exp(rating)`. Everyone below 8th scored 10 and counts as unordered. Fitted by
maximum likelihood over every night at every venue, with:
- a Gaussian prior pulling players with few games toward average, its strength
  picked by how well it predicts a held-out final year;
- recency weights (a night two years old counts half);
- one rating per person: Redtooth ids are **per venue**, so ids are linked by
  exact normalised name between venues within 10 miles of each other
  (`model.LINK_MAX_MILES`). Players who play at several pubs put all venues on
  one scale.

A rating gap of `d` means the stronger player finishes ahead head to head with
probability `1 / (1 + exp(-d))`. The map shows ratings on an Elo scale
(`1500 + d * 400 / ln 10`, with 1500 = a typical opponent), which gives exactly
the same head-to-head odds as chess Elo.

Player names never go into git in readable form. `python -m poker map` encrypts
the rankings into `docs/players.enc.js` with the password in
`.secrets/players_password` (gitignored; or set `$PLAYERS_PASSWORD`). The map
asks for the password in its "Player rankings" panel and decrypts in the browser
(WebCrypto). Without a password set, no player file is written and the map works
without names. To change the password, edit that file and re-run `map`.

**2. Simulation** (`poker/simulate.py`). For each venue, its last four seasons
(6+ nights each) are replayed with the real attendance, plus "you" playing every
night. Results are drawn from the same model (rating + Gumbel noise, sorted),
points are totted up, and the table is settled; 2,000 runs per season, recent
seasons weighted more. "You" is simulated at four levels: the 25th, 50th, 75th
and 90th percentile of the ratings of the people you'd actually sit down with.

Outputs per venue and level: chance of qualifying (top 3 at every London venue),
chance of winning a given night, points per night, plus field strength (mean
rating of recent opponents) and how many of London's top-100 players (30+
nights) are regulars.

**3. Validation.** Ratings fitted on everything before the final year predict
that year's nights better than chance; numbers are in
`data/processed/model_report.json` and on the map's "How the score works" panel.

### Version 1 (kept for comparison)

Built from season tables alone (`model.score_venues`): players per night (35%),
regulars' strength from points per game (40%) and points needed above average to
reach 3rd (25%), as a weighted z-score ranked to 0-100. Still output as
`v1_ease_score`.

## Outputs

| File | Contents | In git? |
|---|---|---|
| `data/processed/venues.csv` | London venues, coordinates, game night, borough | yes |
| `data/processed/venue_seasons.csv` | one row per venue-season: nights, field size, qualifying score… | yes |
| `data/processed/venue_scores.csv` | simulated chances per level, field strength, v1 score | yes |
| `data/processed/model_report.json` | hold-out validation, tuned prior, skill levels | yes |
| `data/processed/standings.csv` | every player row of every table | no (players' names) |
| `data/processed/results.csv` | every player's points on every night | no (players' ids) |
| `data/processed/players.csv` | every person's rating and London rank | no (players' names) |
| `docs/index.html` | the map (venue data and anonymous player ids only) | yes |
| `docs/players.enc.js` | player rankings with names, **encrypted** (AES-GCM, key from a password via PBKDF2) | yes (ciphertext only) |
| `.secrets/players_password` | the password used to encrypt it | no |

## Ideas for the next pass

- Let ratings drift over time (players improve) instead of only down-weighting
  old nights.
- Model attendance too: some venues' regulars turn up every week, which makes
  qualifying harder than the field size suggests.
- Add the dashed-line cut-off once its meaning is confirmed.
