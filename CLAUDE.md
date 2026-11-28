# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Web app using Monte Carlo simulations to estimate NFL playoff probabilities using unbiased 50/50 coin flips for remaining games.
**Architecture**: static React + TypeScript site (Vite). Everything runs in the browser: the simulation engine runs in a Web Worker, data is a bundled JSON snapshot, overrides live in localStorage. Deployed to Cloudflare Pages. No server.

## Quick Commands

```bash
cd frontend
npm install
npm run dev           # http://localhost:5173
npm test              # Vitest engine tests
npm run lint          # ESLint
npm run build         # tsc -b + vite build -> frontend/dist
npm run update-data   # refresh src/data/schedule.json from ESPN (needs network)
```

Cloudflare Pages: root `frontend`, build `npm run build`, output `dist`, Node from `frontend/.nvmrc`.

## Architecture Overview

- `frontend/src/engine/`: pure TS, no React/DOM. `types.ts` (Game/Team, `hasResult`/`toDecided`), `standings.ts`, `tiebreakers.ts`, `monteCarlo.ts` (seedable mulberry32 RNG, Poisson scores), `simulation.worker.ts`.
- `frontend/src/lib/api.ts`: async functions over the bundled snapshot + localStorage overrides (key `nfl-monte-carlo:overrides:<season>`). Pages use them through React Query.
- `frontend/src/context/SimulationContext.tsx`: one Web Worker per run; cancel = `worker.terminate()`.
- `frontend/src/data/`: `teams.json`, `schedule.json` (snake_case fields, from the old Python cache format).
- `backend/`: original Python FastAPI/NumPy engine. Not used by the app; kept for reference. Its tests run from `backend/` with `pytest --no-cov`.

## Gotchas

- **Data is a snapshot**: the site shows only results in `src/data/schedule.json`. Run `npm run update-data` and redeploy to pick up new games. The season comes from the snapshot's `season` field.
- **Overrides**: count only when both scores are set; then they win over the real result (same rule in `engine/types.ts` and `lib/teams.ts` `effectiveScore`).
- **Multi-team ties (3+)** use a shortened procedure, not the full NFL steps (same as the Python engine). Two-team ties are complete except touchdown differential.
- **Routing uses HashRouter**, so static hosting needs no rewrite rules.
- **Team logos** load from `a.espncdn.com` at runtime.

## Code Style Conventions

- **TypeScript/React**: Functional components, Hooks, Tailwind CSS classes.
- **Python** (backend): Black, Google-style docstrings, type hints.
