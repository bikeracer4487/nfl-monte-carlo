# Development Guide

## Setup

```bash
git clone https://github.com/bikeracer4487/nfl-monte-carlo.git
cd nfl-monte-carlo/frontend
npm install
npm run dev     # http://localhost:5173/playoffs/
```

Node.js 20.19+ is required (Vite 7); `frontend/.nvmrc` pins 22.

## How it fits together

```
src/data/*.json ──► lib/api.ts ──► pages (via React Query)
                       │  ▲
                       │  └── localStorage (what-if overrides)
                       ▼
         context/SimulationContext.tsx ──► engine/simulation.worker.ts ──► engine/monteCarlo.ts
                                                                           ├── engine/standings.ts
                                                                           └── engine/tiebreakers.ts
```

- **`lib/api.ts`** serves teams, the schedule (with overrides applied), standings and schedule status. Its functions are async so the pages can keep using React Query; nothing goes over the network.
- **`engine/`** is plain TypeScript with no React or DOM dependencies, so it runs in the worker and under Vitest.
  - `types.ts`: `Game`/`Team` shapes and the rules for when a game counts (`hasResult`, `toDecided`). An override counts only with both scores, and then wins over the real score.
  - `standings.ts`: records, points, head-to-head, strength of victory/schedule.
  - `tiebreakers.ts`: division winners, wild cards and seeds 1-7. Two-team ties use the full NFL procedure (touchdown differential is skipped). Ties of three or more use a shortened version: a head-to-head sweep then win percentage within a division; for wild cards, the best team from each division, then conference record.
  - `monteCarlo.ts`: each unplayed game is a 50/50 coin flip with Poisson(24) scores adjusted so the winner scores more. Pass `seed` for reproducible runs.
- **`SimulationContext`** starts a module Web Worker per run, shows its progress, and cancels by terminating it.

## Tests and checks

```bash
cd frontend
npm test          # Vitest: engine unit tests
npm run lint
npm run build     # also type-checks (tsc -b)
```

The TypeScript engine was checked against the original Python engine: 400 randomized season endings over the 2026 schedule gave identical division winners and seeds.

## Updating data

See [Data Sources](API_SETUP.md). In short: `npm run update-data`, commit `src/data/schedule.json`, push.

## The Python backend

`backend/` holds the original FastAPI + NumPy engine the app was first built on. The web app doesn't use it. Its tests still run:

```bash
python -m venv venv && source venv/bin/activate
pip install -r backend/requirements-dev.txt
cd backend && pytest --no-cov
```
