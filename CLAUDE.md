# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Web app using Monte Carlo simulations to estimate NFL playoff probabilities using unbiased 50/50 coin flips for remaining games.
**Architecture**: static React + TypeScript site (Vite). Everything runs in the browser: the simulation engine runs in a Web Worker, data is a bundled JSON snapshot, overrides live in localStorage. Deployed at www.dougmason.tech/playoffs/ as a static-assets-only Cloudflare Worker. No server.

## Quick Commands

```bash
cd frontend
npm install
npm run dev           # http://localhost:5173/playoffs/
npm test              # Vitest tests (engine, formatting)
npm run lint          # ESLint
npm run build         # tsc -b + vite build -> frontend/dist
npm run update-data   # refresh src/data/schedule.json from ESPN (needs network)
```

Deploy: merging to `main` deploys the live site automatically, through Cloudflare Workers Builds (root `frontend`, build `npm run build`, deploy `npx wrangler deploy`). `npm run deploy` does the same by hand. Config in `frontend/wrangler.jsonc`.

## Architecture Overview

- `frontend/src/engine/`: pure TS, no React/DOM. `types.ts` (Game/Team, `hasResult`/`toDecided`), `standings.ts`, `tiebreakers.ts`, `monteCarlo.ts` (seedable mulberry32 RNG, Poisson scores), `paths.ts` (clinch/elimination proofs, reading path data), `scenarios.ts` (this week's clinch/elimination scenarios), `exhaustive.ts` (every remaining result for one conference; exact division and #1 seed checks), `reach.ts` (what the records still allow, counting that rivals play each other), `simulation.worker.ts`, `exhaustive.worker.ts`. Tests that need a season use `madeUpSeason.ts`, which takes only the schedule from the snapshot, so score updates cannot break them.
- `frontend/src/lib/api.ts`: async functions over the bundled snapshot + localStorage overrides (key `nfl-monte-carlo:overrides:<season>`). Pages use them through React Query.
- `frontend/src/context/SimulationContext.tsx`: one Web Worker per run; cancel = `worker.terminate()`. One run feeds both the Simulation and Paths pages (`components/SimulationRunner.tsx` is the shared run button). It also owns the exhaustive check (`exactChecks`), which `lib/exhaustiveRunner.ts` spreads over several workers.
- `frontend/src/data/`: `teams.json`, `schedule.json` (snake_case fields, from the old Python cache format).
- `backend/`: original Python FastAPI/NumPy engine. Not used by the app; kept for reference. Its tests run from `backend/` with `pytest --no-cov`.

## Gotchas

- **Data is a snapshot**: the site shows only results in `src/data/schedule.json`. Run `npm run update-data` and redeploy to pick up new games. The season comes from the snapshot's `season` field.
- **Overrides**: count only when both scores are set; then they win over the real result (same rule in `engine/types.ts` and `lib/teams.ts` `effectiveScore`).
- **Tiebreakers** follow the full NFL procedure for ties of any size (`engine/tiebreakers.ts`), except net touchdowns, which is skipped. Results must not depend on the order of `teams.json`; a test checks this. The old Python engine still uses a shortened procedure for 3+ team ties, so its numbers differ.
- **Paths** (`engine/paths.ts`, `pages/Paths.tsx`): `simulateSeason` also returns `paths`: per team, playoff counts by final record (the "ladder") and by each remaining game's result. After the main run it simulates extra seasons with one team winning out or losing out; those only add to the first and last ladder rungs, never to the odds. "Clinched" and "Eliminated" come from `provenStatuses`, which uses win percentage only and must stay safe (never claim either unless the records force it); teams the simulation always or never put in are "All but in" / "All but out".
- **Certain outcomes** replace the percentage with a slab (`SettledSlab` in `components/ui.tsx`): "Clinched", "Eliminated" (playoffs) or "Out" (division, #1 seed). They come from `provenPrizes` (`engine/paths.ts`): the records, or the exhaustive check for the playoff column. Never show the slab for odds that are only what the simulation saw.
- **Odds of exactly 0% or 100%** are settled at the end of a run (`simulateSeason`), per team and prize. Proof first: `provenStatuses`, then `Reach` (records with rivals' games against each other, a max-flow), then `divisionOutlook` (every result of the division's games, exact) and `topSeedOutlook` (who can finish level, then the seeding tiebreaker). Failing that, example: seasons laid out in the team's favor are played with the full tiebreakers, and a hit sets `found`, shown as `<0.1%` / `>99.9%` (`shownOdds`). Proofs must stay safe: they allow for tied games, and a brute-force test (`reach.test.ts`) checks them against every season of a small case. Laid-out seasons may contain a tie (plan value 2); counted seasons never do. A plain 0.0% or 100.0% now means neither proof nor example was found.
- **Scenarios** (`engine/scenarios.ts`): per conference, for its next week with open games, the shortest lists of results that put a team in or out. "Clinches with" / "Eliminated with" are proven (by the records, or by the exhaustive check); "Simulated: always ..." only held in every simulated season, and each result in such a list must be statistically needed (`EXPECTED_EXCEPTIONS`) or coincidences get listed.
- **Exhaustive check** (`engine/exhaustive.ts`): tries every win/loss result of a conference's open games (2^n seasons, no ties). It starts with a run at 22 games or fewer, is offered behind a button up to 28 (`EXACT_AUTO_GAMES` / `EXACT_MAX_GAMES` in `SimulationContext`), and is out of reach before that (about 300,000 seasons a second per worker). It uses only tiebreaker steps that wins and losses settle (`Season.undecided`); a tie that would need strength of victory or points is followed every way it could fall, and a team counts as in or out only if every way agrees. Results are cached per set of game results, not per run.
- **Probabilities** are shown with `formatProbability` (`lib/format.ts`): `<0.1%` / `>99.9%` when a value is not exactly 0 or 1 but rounds to it.
- **Served under `/playoffs/`**: Vite `base` (`vite.config.ts`) and `assets.base_path` (`wrangler.jsonc`) must match. Worker route is `www.dougmason.tech/playoffs*`; `dougmason.tech` redirects to www via a dashboard Redirect Rule.
- **Routing uses HashRouter**, so no rewrite rules are needed.
- **localStorage is shared with the rest of www.dougmason.tech** (same origin); keep keys prefixed `nfl-monte-carlo:`.
- **Team logos** load from `a.espncdn.com` at runtime.

## Code Style Conventions

- **TypeScript/React**: Functional components, Hooks, Tailwind CSS classes.
- **Python** (backend): Black, Google-style docstrings, type hints.
