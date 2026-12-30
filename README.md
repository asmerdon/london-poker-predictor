# Toothpick

Where in London can you make money playing pub poker?

Toothpick scrapes every Redtooth pub poker league in Greater London back to
2017: league tables and night-by-night results. It rates every player and then
simulates you playing at every pub, using the people who actually turn up
there. The result is a web app with a map (green = best for you, red = worst),
a page for every pub and every player, player rankings, and a settings page
where every model and assumption can be changed.

**Live:** https://asmerdon.github.io/london-poker-predictor/ (player names are
encrypted: "Show names" asks for the password).

## Quick start

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m poker all        # venues -> scrape -> results -> finals -> export
cd docs && python3 -m http.server    # then open http://localhost:8000
```

Tests: `.venv/bin/python -m unittest discover -s tests -t .` and
`node tests/js/engine.test.js`. `node tests/js/real_eval.js` scores every rating
model on the exported data.

Steps can be run on their own: `venues`, `scrape` (`--limit 3` for a quick
test, `--years 19,20` for some years), `results`, `export`. Every HTTP response
is cached in `data/raw/`, so re-running is free; delete a cached file to
refresh it. At 3 requests a second a full scrape from nothing takes ~3 hours.

## How it is built

| Part | Where | What |
|---|---|---|
| Scraper | `poker/client.py`, `venues.py`, `tables.py` | Venues, league tables and weekly results from redtoothpoker.com |
| Regional finals | `poker/finals.py` | London One/Two/Three winners from Redtooth's news posts, matched to players (🏆, and a flag on their rating chart) |
| Linking | `poker/model.py` | Redtooth ids are per pub; the same name at pubs within 10 miles = one person |
| Batch ratings | `poker/ratings.py` | Plackett-Luce maximum likelihood (scipy), with a prior and recency weights; uncertainty from the Hessian |
| Export | `poker/export.py`, `crypto.py` | `docs/data/*.json` (anonymous) and `docs/players.enc.js` (names, encrypted) |
| Engine | `docs/engine.js` | In-browser rating models, evaluation, simulation, pub and player statistics |
| App | `docs/index.html`, `app.js`, `pages.js`, `charts.js`, `style.css` | Map (MapLibre + OpenFreeMap tiles), pages, settings |

The app does its modelling in the browser, so the settings page can switch
models and change any parameter without re-running Python.

## Where the data comes from

The site has no public API, but its pages call endpoints that can be requested
directly:

| Endpoint | Sends | Returns |
|---|---|---|
| `POST /venues/find_ajax/` | `lat`, `lng` | JSON: every venue within ~15 miles: id, name, address, postcode, coordinates, game night |
| `POST /league/GetVenueLeagueTable` | `venueid`, `yearid`, `season` | HTML table: position, player, games, score; each row carries the player's id (unique per venue) |
| `POST /league/GetPlayerGraphData` | `punterid`, `yearid`, `season` | Points per week for one player (`1,80\|\|2,70\|\|…`, 0 = didn't play). All players together rebuild each night |

Redtooth `yearid` N is labelled `(2006+N)-(2007+N)`; each year has four seasons
of ~13 weekly games. The default is ids 11-20 (2017-18 onwards).

## Points and places

| Finish | 1st | 2nd | 3rd | 4th | 5th | 6th | 7th | 8th | 9th+ |
|---|---|---|---|---|---|---|---|---|---|
| Points | 100 | 80 | 70 | 60 | 50 | 40 | 30 | 20 | 10 |

The top 8 are ordered; everyone else is tied on 10. Where one finishing place is
needed (share of the field beaten, the simple models), a 10-pointer is placed at
the median of 9th..last, so a 10 in a field of 30 is a worse result than in a
field of 12. The rating models treat 10-pointers as "beaten by the top 8, order
unknown".

## Rating models

All in `docs/engine.js` except the batch fits. Each model is scored on the last
12 months of results it was not fitted on, and rescaled so its ratings best
predict them. That puts every model on one Plackett-Luce/Elo scale, so they can
be compared, blended and simulated.

| Model | Notes |
|---|---|
| Plackett-Luce batch (1y, 2y, no decay) | Default. Fitted in Python; prior strength tuned on the held-out year |
| OpenSkill Plackett-Luce | Weng-Lin Bayesian update after each night; matches the `openskill` package |
| OpenSkill Bradley-Terry | All pairs; matches the `openskill` package |
| OpenSkill Thurstone-Mosteller | TrueSkill-like; pair updates averaged (the summed form diverges in big fields) |
| Multiplayer Elo | Pairwise, K/(n-1); borrows batch PL uncertainty |
| Share of field beaten, average points | Simple baselines that ignore who the opponents were |
| Blend | Weighted average of any of the above |

Defaults for OpenSkill (beta) and Elo (K) were tuned on the held-out year:
poker has far more luck than the libraries' defaults assume.

## Simulation and money

For each pub, the last 4 seasons (6+ nights each) are replayed with the real
attendance plus "you". Each draw samples every player's rating from its
uncertainty; each night's order is Plackett-Luce (rating + Gumbel noise); the
league table is totted up for the chance of qualifying. Expected £ a night =
your share of the prizes minus the buy-in and rebuys, using each pub's buy-in,
rebuys and paid places (each a % of the pot or a fixed £, e.g. `60%, 40%, £10`;
set on the pub page, saved in the browser, exportable;
`docs/data/pub_settings.json` in the repo sets defaults for everyone). Players
left out of pub numbers (retired, by hand or "no games for N months") are
replaced by a typical player so turnout and pots stay the same.

Ratings are shown as percentiles of active players (10+ nights, played in the
last 2 years), with the Elo-scale number underneath.

## Weekly updates and settings sync

- **Data**: `.github/workflows/update.yml` runs every Tuesday morning (and on
  demand: the site's *Update tables now* button, or Actions → Update data →
  Run workflow). It decrypts last week's private data from the `data` branch,
  runs `python -m poker update` (only new or changed player-seasons), and
  pushes the new site data. Needs the repository secret `PLAYERS_PASSWORD`.
- **Settings**: once names are unlocked, settings and pub money settings are
  saved encrypted (same password) to the `sync` branch, so every device
  shows the same. Saving uses a GitHub token pasted once in Settings → Sync
  and updates; it's stored on the same branch, encrypted with the password.
  Use a fine-grained token for this repository only, with Contents and
  Actions read and write.

## Manual merges

Name matching misses typos in one pub's spelling ("Dana" vs "Dena"). Merge
them by hand, first name = the one to show:

```bash
python -m poker merge "Right Name" "Wrong Name"
python -m poker export
```

`poker/merges.json` stores only keyed hashes of the Redtooth ids, no names.

## Privacy

Player names never go into git readable. `export` writes them to
`docs/players.enc.js`, encrypted (AES-256-GCM, key from the password with
PBKDF2-SHA256, 310k iterations) with the password in
`.secrets/players_password` (gitignored) or `$PLAYERS_PASSWORD`. The app
decrypts in the browser. Everything else in `docs/data/` uses anonymous player
numbers, plus a stable key per player (a keyed hash of their oldest Redtooth
id) so pins and exclusions saved in a browser survive re-exports.

| File | In git? |
|---|---|
| `data/processed/venues.csv` | yes |
| `data/processed/standings.csv`, `results.csv` | no (names and ids) |
| `docs/data/games.json`, `batch.json`, `venues.json`, `meta.json` | yes (anonymous) |
| `docs/players.enc.js` | yes (ciphertext only) |
| `.secrets/players_password` | no |

Third-party code: MapLibre GL JS 5.24 (BSD-3, `docs/vendor/`). Map tiles:
OpenFreeMap, falling back to OpenStreetMap.
