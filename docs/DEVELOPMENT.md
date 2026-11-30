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
  - `tiebreakers.ts`: division winners, wild cards and seeds 1-7. Ties of any size use the full NFL procedure, except net touchdowns, which is skipped.
  - `monteCarlo.ts`: each unplayed game is a 50/50 coin flip with Poisson(24) scores adjusted so the winner scores more. Pass `seed` for reproducible runs. Besides the odds, a run returns `paths` for the Paths page.
  - `paths.ts`: the Paths page's logic. `provenStatuses` marks a team clinched or eliminated when win percentages alone force it (safe, but later than the NFL, which also uses tiebreakers). `pathThresholds` and `gameSwings` read the run's path data: playoff counts by final record and by each remaining game's result. Winning out and losing out are rare in a normal run, so `simulateSeason` adds seasons with each team doing exactly that; they count only toward those two records.
  - `scenarios.ts`: this week's clinching and elimination scenarios for a conference. Every way the week's games can go is a combination; something marks the combinations after which a team is in or out, and the marked ones are boiled down to the shortest lists of results. The marking comes from the records (proof), from the exhaustive check (exact), or from the simulated seasons (labelled as simulated).
  - `exhaustive.ts`: every win/loss result of one conference's open games, in Gray code order so each season differs from the last by one game. Tiebreakers run only for ties that decide a spot, and only the steps that wins and losses settle; a tie that needs strength of victory or points is followed every way it could fall. A test checks it against the playoff picture built from scratch for every season of a small case.
  - `reach.ts`: whether the records still allow a team to win, or to miss, the playoffs, its division or the #1 seed. Unlike `provenStatuses` it knows rivals still play each other (a small max-flow shares their games out), and it can lay out results that fit, for the simulation to play. At the end of a run every 0% or 100% is settled with these, with `divisionOutlook` and `topSeedOutlook` in `exhaustive.ts`, and with laid-out seasons: proven ones show a slab, and ones contradicted by a found season show `<0.1%` or `>99.9%`.
- **`lib/exhaustiveRunner.ts`** cuts a conference's seasons into parts and feeds them to `exhaustive.worker.ts` on several workers. The check starts with a run when a conference has 22 or fewer games to try (the final two weeks), and is offered behind a button up to 28 (the start of week 16, several minutes).
- **`SimulationContext`** starts a module Web Worker per run, shows its progress, and cancels by terminating it. The Simulation and Paths pages share one run and the same run button (`components/SimulationRunner.tsx`).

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
