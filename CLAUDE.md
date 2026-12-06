# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Desktop application using Monte Carlo simulations to estimate NFL playoff probabilities using unbiased 50/50 coin flips for remaining games.
**Architecture**: Hybrid Electron + React frontend with Python (FastAPI/NumPy) backend.

## Quick Commands

```bash
# Setup (First time)
python -m venv venv
.\venv\Scripts\activate      # Windows
source venv/bin/activate     # Mac/Linux
pip install -r backend/requirements-dev.txt   # includes requirements.txt + pytest-cov, requests-mock, black, flake8
cd frontend && npm install

# Development (Run entire app)
cd frontend
npm start           # Starts React dev server, Electron, and Python backend automatically

# Backend-only Dev (api.server:app fails: server.py imports sibling simulation_jobs as top-level)
cd backend
uvicorn server:app --reload --app-dir api

# Testing: run from backend/ (pytest.ini with markers + coverage lives there)
cd backend
pytest --no-cov                  # All tests, including 2 that hit the live ESPN API
pytest -m "not api" --no-cov     # Offline tests only
pytest tests/test_tiebreakers.py --no-cov   # Single file
pytest                           # With coverage; exits non-zero even when all tests pass (72% < 80% gate)

# Refresh scores and point spreads (from repo root; safe to run while the app is open)
python scripts/update_scores.py              # new finals from ESPN -> backend/data, then reloads a running backend
python scripts/update_scores.py --all-weeks  # also re-check finished weeks for corrected scores
python scripts/update_odds.py                # spreads for unplayed games; drops the spread from games now final

# Code quality (from repo root)
black backend/src/ backend/tests/     # Format code
flake8 backend/src/ backend/tests/    # Lint
cd frontend && npm run lint           # ESLint

# Package (see docs/BUILD_EXECUTABLES.md), needs `pip install pyinstaller`
pyinstaller backend/api.spec           # from repo root -> dist/nfl_api_server
cd frontend && npm run electron:build  # bundles ../dist/nfl_api_server*
```

## Architecture Overview

### Layer Responsibilities

**Backend** (`backend/`)
- **API**: FastAPI server (`api/server.py`)
- **Data Layer** (`src/data/`): ESPN API integration, JSON caching
- **Simulation Engine** (`src/simulation/`): vectorized NumPy Monte Carlo (`monte_carlo.py`), NFL tiebreakers (`tiebreakers.py`), Poisson scores (`scores.py`). Numba is in requirements but unused.
- **Models**: Dataclasses for Teams, Games, Standings

**Frontend** (`frontend/`)
- **Electron**: Main process, backend orchestration (`electron/main.cts`)
- **React**: UI components, routing, state management
- **Styling**: Tailwind CSS
- **API Client**: `lib/api.ts` for communicating with Python backend

### Data Flow

1. **App Start**: Electron launches; spawns Python backend process.
2. **Data Load**: React queries Backend API (`GET /status`, `GET /teams`, `GET /schedule`).
3. **Simulation**: UI starts a job via POST `/simulation-jobs`, polls GET `/simulation-jobs/{id}` for progress, cancels via DELETE (`api/simulation_jobs.py`). One job at a time (409 otherwise). POST `/simulate` is the older synchronous path.
4. **Updates**: User edits schedule -> POST `/override` -> Backend updates cache.
5. **Score and odds refresh**: `scripts/update_scores.py` and `scripts/update_odds.py` rewrite the schedule cache -> POST `/schedule/reload` -> Backend re-reads it with overrides applied (`CacheManager.load_schedule_with_overrides`).

## Critical Design Patterns

### Caching Strategy

The `CacheManager` (backend) is central to offline capability:
```python
# Cache dir = CACHE_DIRECTORY env (default: ./data relative to cwd).
# Electron sets it to backend/data/ (gitignored). Root data/ is a tracked
# snapshot, only used if the backend is started from the repo root.
schedule_2026.json       # Fetched only when missing
results_current.json     # Written by ScheduleLoader; not used by the API server
teams.json               # Fetched only when missing
user_overrides.json      # User's "what if" scenarios
```

### Build System

- **Backend**: PyInstaller compiles `api/server.py` to a single executable.
- **Frontend**: Electron Builder packages React app and bundles the Backend executable.
- **Production**: Electron detects packaged environment and spawns the bundled backend executable from `resources/`.

## Gotchas

- **Port 8000 is hardcoded** in `frontend/src/lib/api.ts`. The backend honors `PORT`, the frontend doesn't. A leftover backend process on 8000 makes the new one fail to bind.
- **Electron install fails silently on Node 26**: its postinstall unzips with `extract-zip`, which exits partway with code 0, so `npm start` dies with "Electron failed to install correctly". Fix: `ditto -x -k ~/Library/Caches/electron/*/electron-v<version>-darwin-arm64.zip frontend/node_modules/electron/dist`, then write `Electron.app/Contents/MacOS/Electron` (no newline) to `frontend/node_modules/electron/path.txt`. Or install under Node 22/24.
- **Venv location**: Electron dev mode looks for `venv/` or `.venv/` at the repo root, else falls back to system `python3`.
- **The app never refreshes scores itself**: the server fetches from ESPN only when the cache file is missing. `scripts/update_scores.py` merges new finals into `backend/data/schedule_2026.json` (it never deletes games or touches overrides) and POSTs `/schedule/reload` so a running backend re-reads the file. It does not update the tracked root `data/` snapshot unless run with `--cache-dir data`.
- **Point spreads live on the game**: `Game.home_spread` is the home team's line (`-3.5` = home favored by 3.5), parsed from the same ESPN scoreboard call as scores (`odds[0].spread`, DraftKings). ESPN lists lines only for the next week or two and drops them once a game is final. `scripts/update_odds.py` (`ScheduleLoader.refresh_odds`) saves them and clears the spread from final games; it never records scores, and `update_scores.py` never touches spreads. The Schedule page shows the spread as an outlined tag until the game is final. The simulation ignores spreads (still 50/50).
- **Season is one constant**: `CURRENT_SEASON` in `backend/src/data/models.py` (2026). It is the default arg everywhere and names the cache file; there is no env setting. After changing it, also replace the root `data/schedule_<year>.json` snapshot.
- **Frontend theme ("Primetime")**: colors and fonts are Tailwind v4 `@theme` tokens in `frontend/src/index.css` (no `tailwind.config.js` values are used). Shared pieces live in `frontend/src/components/ui.tsx`; fonts are bundled via `@fontsource`, not loaded from the web.
- **`backend/api.spec` must keep `console=True`**: Electron reads the backend's stdout through pipes, and a windowed PyInstaller build has no stdout. `*.spec` is gitignored except this file.
- **Packaging ships `backend/data/`**: Electron Builder copies it into the app, including any cached schedule and `user_overrides.json`.
- **Most `Config` settings are inert**: only `CACHE_DIRECTORY` and `ESPN_API_BASE_URL` take effect. `LOG_LEVEL`, `LOG_FILE`, `CACHE_MAX_AGE_*`, `ESPN_CORE_API_BASE_URL`, `DEVELOPMENT_MODE` and `MOCK_API_CALLS` are read but never used (every `setup_logger(__name__)` call logs at `INFO`, no file).

## Code Style Conventions

- **Python**: Black formatting, Google-style docstrings, Type hints.
- **TypeScript/React**: Functional components, Hooks, Tailwind CSS classes.
- **Import order**: Stdlib -> 3rd party -> Local.
