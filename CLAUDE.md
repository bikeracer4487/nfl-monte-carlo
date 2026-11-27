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

# Testing: run from backend/ (pytest.ini lives there; root-level pytest fails)
cd backend
pytest                           # All tests; coverage always on, fails under 80%
pytest -m "not api"              # Skip tests that hit the real ESPN API
pytest tests/test_tiebreakers.py --no-cov   # Partial run: --no-cov skips the 80% gate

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

## Critical Design Patterns

### Caching Strategy

The `CacheManager` (backend) is central to offline capability:
```python
# Cache dir = CACHE_DIRECTORY env (default: ./data relative to cwd).
# Electron sets it to backend/data/ (gitignored). Root data/ is a tracked
# snapshot, only used if the backend is started from the repo root.
schedule_2025.json       # Fetched only when missing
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
- **Venv location**: Electron dev mode looks for `venv/` or `.venv/` at the repo root, else falls back to system `python3`.
- **No schedule refresh**: the server fetches from ESPN only when the cache file is missing. Delete `backend/data/schedule_2025.json` and restart to pull new results.
- **Season is hardcoded to 2025** as a default arg in `cache_manager.py`, `espn_api.py` and `schedule_loader.py`; there is no config setting.
- **`backend/api.spec` must keep `console=True`**: Electron reads the backend's stdout through pipes, and a windowed PyInstaller build has no stdout. `*.spec` is gitignored except this file.
- **Packaging ships `backend/data/`**: Electron Builder copies it into the app, including any cached schedule and `user_overrides.json`.
- **Stale leftovers**: `test_sorting_script.py` and `demo_phase2.py` are broken (PySide6-era).
- **Most `Config` settings are inert**: only `CACHE_DIRECTORY` and `ESPN_API_BASE_URL` take effect. `LOG_LEVEL`, `LOG_FILE`, `CACHE_MAX_AGE_*`, `ESPN_CORE_API_BASE_URL`, `DEVELOPMENT_MODE` and `MOCK_API_CALLS` are read but never used (every `setup_logger(__name__)` call logs at `INFO`, no file).

## Code Style Conventions

- **Python**: Black formatting, Google-style docstrings, Type hints.
- **TypeScript/React**: Functional components, Hooks, Tailwind CSS classes.
- **Import order**: Stdlib -> 3rd party -> Local.
