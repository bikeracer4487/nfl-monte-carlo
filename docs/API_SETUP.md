# API Setup Guide

The application relies exclusively on ESPN's public endpoints for teams, schedules, and scores. There are **no third-party betting APIs** or API keys to configure. Standings are calculated locally from the game results.

## ESPN Data Sources

All requests go to the ESPN site API at [site.api.espn.com](https://site.api.espn.com/apis/site/v2):

- **Teams**: `/sports/football/nfl/teams`
- **Schedule / Scores**: `/sports/football/nfl/scoreboard`

These endpoints are publicly accessible and do not require authentication. Responses are cached on disk (`backend/data/` in development) so the app can run offline after the first sync. See [backend/data/README.md](../backend/data/README.md) for the cache files.

## Environment Variables

No configuration is needed. To override the defaults when running the backend on its own, create a `.env` file in the project root (see [`.env.example`](../.env.example)):

```
CACHE_DIRECTORY=data
ESPN_API_BASE_URL=https://site.api.espn.com/apis/site/v2
```

| Variable | Default | Effect |
|----------|---------|--------|
| `CACHE_DIRECTORY` | `data` | Where cache files are stored, relative to the directory the backend is started from. The desktop app always sets this itself, so a `.env` value is ignored there. |
| `ESPN_API_BASE_URL` | `https://site.api.espn.com/apis/site/v2` | Base URL for all ESPN requests. |

`Config` also reads `ESPN_CORE_API_BASE_URL`, `CACHE_MAX_AGE_SCHEDULE`, `CACHE_MAX_AGE_RESULTS`, `LOG_LEVEL`, `LOG_FILE`, `DEVELOPMENT_MODE` and `MOCK_API_CALLS`, but the application does not currently act on them.

## Testing Connectivity

Two tests call the live ESPN API and are marked `api`. Run them to check connectivity:

```bash
cd backend
pytest -m api --no-cov
```

The rest of the suite uses fixtures and mocked HTTP, and runs offline:

```bash
cd backend
pytest -m "not api" --no-cov
```

Both need the dev dependencies: `pip install -r backend/requirements-dev.txt`.

## Troubleshooting

- **ESPN API not responding**: ESPN occasionally rate-limits or returns 5xx errors. The client retries automatically; if it still fails, try again later. Cached data continues to work in the meantime.
- **Stale data**: The app fetches the schedule only when its cache file is missing. Delete `backend/data/schedule_2026.json` and restart the app to fetch current results.

That's it! No additional setup is needed beyond Python/Node dependencies.
