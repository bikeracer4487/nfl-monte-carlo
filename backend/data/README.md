# Data Cache Directory

This directory stores cached ESPN data to minimize API calls and enable offline use. It was the cache for the Python backend, which the web app no longer uses.

## Cache Files

### schedule_2026.json
- **Purpose**: Complete 2026-27 NFL regular season schedule (272 games), including scores of completed games
- **Source**: ESPN API
- **Update Frequency**: Fetched by the app only when this file is missing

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

The app loads the cache at startup and has no refresh button. To pull newer results, delete the schedule file and restart the app:

```bash
# From backend/
rm data/schedule_2026.json
```

Or force a refresh from Python, then restart the app:

```python
# Run from backend/
from pathlib import Path

from src.data.cache_manager import CacheManager
from src.data.espn_api import ESPNAPIClient
from src.data.schedule_loader import ScheduleLoader

espn = ESPNAPIClient("https://site.api.espn.com/apis/site/v2", "https://sports.core.api.espn.com/v2")
cache = CacheManager(Path("data"))
loader = ScheduleLoader(espn, cache)

schedule = loader.load_schedule(force_refresh=True)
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
