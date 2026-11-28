# Development Guide

## Setup

### 1. Clone the repository

```bash
git clone <your-repo-url>
cd nfl-monte-carlo
```

### 2. Create virtual environment

Create it in the **project root**, not inside `backend/`. Electron looks for `venv/` or `.venv/` there when it launches the backend.

```bash
# From project root:
python -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate
```

### 3. Install dependencies

```bash
# Backend, including test and lint tools (pulls in requirements.txt)
pip install -r backend/requirements-dev.txt

# Frontend
cd frontend
npm install
```

`backend/requirements.txt` alone is enough to run the app, but not the tests.

### 4. Configure environment (optional)

No API keys are required. A `.env` file in the project root can set `CACHE_DIRECTORY`, but only when you run the backend on its own: Electron always sets `CACHE_DIRECTORY` to `backend/data/` itself.

### 5. Run the app

```bash
cd frontend
npm start
```

This starts the Vite dev server, launches Electron, and Electron spawns the Python backend on port 8000.

To run the backend on its own:

```bash
cd backend
uvicorn server:app --reload --app-dir api
```

`uvicorn api.server:app` does not work, because `server.py` imports its sibling `simulation_jobs` as a top-level module.

### 6. Run tests

```bash
cd backend
pytest -m "not api" --no-cov
```

## Project Structure

```
nfl-monte-carlo/
├── backend/
│   ├── api/                # FastAPI server (server.py) and simulation jobs
│   ├── src/
│   │   ├── data/           # ESPN API client, caching, models
│   │   ├── simulation/     # Monte Carlo engine, standings, tiebreakers
│   │   └── utils/          # Logging, config
│   ├── tests/              # Test suite
│   ├── data/               # Cache directory used by the app (gitignored JSON)
│   └── pytest.ini
├── frontend/
│   ├── electron/           # Electron main process and preload
│   └── src/                # React UI (pages, components, API client)
├── docs/                   # Documentation
└── data/                   # Tracked snapshot of the 2026 schedule and teams
```

## Development Workflow

### Running Tests

Run all test commands from `backend/`. `pytest.ini` lives there; from the project root, its markers and coverage settings are not applied.

```bash
cd backend

# All tests, including the two that call the live ESPN API
pytest --no-cov

# Skip the live ESPN API tests
pytest -m "not api" --no-cov

# Specific test file
pytest tests/test_models.py --no-cov

# Specific test
pytest tests/test_models.py::TestTeam::test_team_creation --no-cov

# With coverage (see note below)
pytest

# Open coverage report
open htmlcov/index.html  # macOS
# or
start htmlcov/index.html  # Windows
```

Without `--no-cov`, coverage is on: `pytest.ini` adds `--cov=src`, writes an HTML report to `backend/htmlcov/`, and fails the run if coverage is under 80%. The suite currently reaches about 72% (68% without the live API tests), so a plain `pytest` exits with a failure even when every test passes.

### Code Quality

```bash
# From project root
black backend/src/ backend/tests/     # Format
flake8 backend/src/ backend/tests/    # Lint

# Type checking
cd backend
mypy src/

# Frontend lint
cd frontend
npm run lint
```

### Debugging

Backend log lines appear in the terminal where you ran `npm start`, prefixed with `[backend]`.

The backend logs at `INFO`. `LOG_LEVEL` and `LOG_FILE` are read into `Config` but are not passed to the loggers, so setting them in `.env` currently has no effect.

## Simulation Progress & Cancellation

The UI uses asynchronous simulation jobs so it can show live progress and allow cancellation:

- Backend orchestrator: `backend/api/simulation_jobs.py`
  - `POST /simulation-jobs` starts a job and returns `job_id`, status, and initial progress (0%).
  - `GET /simulation-jobs/{job_id}` returns current progress (`0-100`), status (`pending`, `running`, `completed`, `cancelled`, `error`), and the serialized `SimulationResult` once complete.
  - `DELETE /simulation-jobs/{job_id}` signals cancellation via a threading event. `simulate_season()` accepts a `cancel_callback` and raises `SimulationCancelledError` so jobs stop cleanly.
  - Only one job may run at a time; new requests while another job is active receive HTTP `409`.

- Frontend workflow: `frontend/src/context/SimulationContext.tsx` (state and polling) and `frontend/src/pages/Simulation.tsx` (UI)
  - Clicking “Run Simulation” calls `startSimulationJob()` and begins polling every second via `getSimulationJob()`.
  - A progress bar and status text display percentage complete and automatically switch from “seconds” to “minutes” messaging when `num_simulations >= 100_000`.
  - The “Cancel” button issues `cancelSimulationJob()`. When cancellation completes, the UI surfaces the cancelled state; otherwise, successful runs display the results table using `job.result`.

When adding new clients (CLI, GUI, etc.), prefer this job API so every surface gets consistent progress reporting and cancellation semantics.

## Troubleshooting

### All tests pass but pytest reports a failure

The 80% coverage threshold was not met. Add `--no-cov` to check the tests alone.

### `ModuleNotFoundError: No module named 'requests_mock'` or unrecognized `--cov` arguments

The dev dependencies are missing:

```bash
pip install -r backend/requirements-dev.txt
```

### Virtual environment not activated

```bash
source venv/bin/activate  # macOS/Linux
venv\Scripts\activate     # Windows
```

### Port 8000 already in use

A previous backend process is still running. Stop it before starting the app again.

### Stale or corrupt cache

Delete the cached schedule and restart the app to fetch it again:

```bash
rm backend/data/schedule_2026.json
```

See [backend/data/README.md](../backend/data/README.md) for the other cache files.

## Contributing

1. Create a feature branch
2. Write tests for new functionality
3. Ensure all tests pass
4. Run code formatting (black)
5. Submit pull request

## Resources

- [FastAPI Documentation](https://fastapi.tiangolo.com/)
- [Electron Documentation](https://www.electronjs.org/docs/latest/)
- [NFL Tiebreaker Rules](https://operations.nfl.com/the-rules/nfl-tie-breaking-procedures/)
- [Building Executables](BUILD_EXECUTABLES.md)
