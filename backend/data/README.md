# Data Cache Directory

This directory stores cached ESPN data to minimize API calls and enable offline use. It was the cache for the Python backend, which the web app no longer uses.

## Cache Files

### schedule_2026.json
- **Purpose**: Complete 2026-27 NFL regular season schedule (272 games), including scores of completed games and the point spread of upcoming ones
- **Source**: ESPN API
- **Update Frequency**: Fetched by the app only when this file is missing; brought up to date by `scripts/update_scores.py` (scores) and `scripts/update_odds.py` (point spreads)

### teams.json
- **Purpose**: NFL team information (names, divisions, conferences, logos)
- **Source**: ESPN API
- **Update Frequency**: Fetched by the app only when this file is missing

### user_overrides.json
- **Purpose**: User-defined game result overrides
- **Source**: The Schedule page in the app
- **Update Frequency**: On user change
- **Never auto-deleted**: cleared with "Reset All" on the Schedule page

### results_current.json
- **Purpose**: Completed game results
- **Source**: ESPN Scoreboard API
- **Written by**: `ScheduleLoader.update_results()` only. The app does not read or write this file.

## Gitignore

All `.json` files in this directory are gitignored to avoid committing cached data.
Only this README and `.gitkeep` are tracked in git.

## Cache Location

The cache directory is set by the `CACHE_DIRECTORY` environment variable and defaults to `data`, relative to the directory the backend is started from.

- **Desktop app (development)**: Electron sets `CACHE_DIRECTORY` to this directory, `backend/data/`.
- **Packaged app**: the contents of this directory at build time are bundled, and the app uses a `data/` folder next to the backend executable.
- **Backend run on its own**: from `backend/`, the default resolves to this directory. From the project root, it resolves to the root `data/` folder instead.

## Refreshing Data

The app loads the cache at startup and has no refresh button. To pull the latest official scores, run the update script from the project root with the virtualenv active:

```bash
python scripts/update_scores.py
```

It checks the weeks that still have unfinished games, saves new final scores into `schedule_2026.json`, and tells a running app to reload, so no restart is needed. Your overrides are left alone. Options:

- `--all-weeks`: also re-check finished weeks, to pick up corrected scores
- `--cache-dir <dir>`: update a different cache directory (for example the root `data/` snapshot)
- `--port <n>`: port of the running backend to notify (default 8000)
- `--no-reload`: only update the file

### Point spreads

To pull the latest point spreads, run:

```bash
python scripts/update_odds.py
```

It saves the spread ESPN lists (DraftKings' line) for each unplayed game, removes the spread from every game that is now final, and tells a running app to reload. ESPN only lists lines for the next week or two, so later weeks have none. The script never records scores; if games have finished since the last score update, it says so and you run `update_scores.py` as well. It takes the same `--cache-dir`, `--port` and `--no-reload` options.

Each game stores the line as `home_spread`, the home team's number: `-3.5` means the home team is favored by 3.5, `2.5` means the away team is favored by 2.5.

### Starting over

To rebuild the schedule from scratch instead, delete the file and run the script (or restart the app):

```bash
# From backend/
rm data/schedule_2026.json
```

## Manual Cache Management

Run these from `backend/` so that `src` is importable and `data` resolves to this directory.

### Clear all caches

```python
from pathlib import Path

from src.data.cache_manager import CacheManager

cache = CacheManager(Path("data"))
cache.clear_cache()  # Keeps user_overrides.json
```

### Clear specific cache

```python
cache.clear_cache("schedule")  # or "results", "teams"
```

### Check cache status

```python
info = cache.get_cache_info()
print(info)
```

Or simply delete the JSON files manually. This also deletes your overrides:

```bash
# From backend/
rm data/*.json
```

## Offline Mode

Once the schedule and teams are cached, the app starts and runs simulations without a network connection.
