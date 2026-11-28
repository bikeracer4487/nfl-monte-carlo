# NFL Monte Carlo Simulation

A web app that estimates NFL playoff probabilities by simulating the rest of the season thousands of times, treating every remaining game as an unbiased 50/50 coin flip.

Everything runs in the browser. The simulation engine (standings, NFL tiebreakers, playoff seeding) is TypeScript running in a Web Worker, the schedule ships with the site as a JSON snapshot, and what-if overrides are saved in the browser's local storage. There is no server, so the site deploys as static files (for example to Cloudflare Pages).

## Features

- **Standings**: current records with division, conference and point totals
- **Schedule**: browse weeks and enter what-if scores for any game; standings and simulations use them
- **Simulation**: 1,000 to 100,000+ seasons; playoff, division, #1 seed and per-seed odds for every team, split by conference or division

## Quick start

Requires Node.js 20.19+ (22 recommended; see `frontend/.nvmrc`).

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Type-check and build the static site into `frontend/dist/` |
| `npm run preview` | Serve the built site locally |
| `npm test` | Engine unit tests (Vitest) |
| `npm run lint` | ESLint |
| `npm run update-data` | Refresh `src/data/schedule.json` from ESPN |

## Deploying to Cloudflare Pages

Connect the repository in the Cloudflare dashboard (Workers & Pages → Create → Pages → Connect to Git) with:

| Setting | Value |
|---|---|
| Production branch | `main` |
| Root directory | `frontend` |
| Build command | `npm run build` |
| Build output directory | `dist` |

Pages reads the Node version from `frontend/.nvmrc`. Routing uses URL hashes (`/#/schedule`), so no redirect rules are needed.

## Updating results

The site only knows the results in its bundled snapshot. To pick up new games:

```bash
cd frontend
npm run update-data   # fetches all 18 weeks from ESPN's public scoreboard API
git commit -am "Update schedule snapshot" && git push   # Pages rebuilds on push
```

For a new season, run `npm run update-data -- 2027`. If teams change divisions, also update `src/data/teams.json`.

## Project structure

```
frontend/
├── src/
│   ├── engine/      # Simulation engine: standings, tiebreakers, Monte Carlo, Web Worker
│   ├── data/        # Bundled teams and schedule snapshot
│   ├── lib/api.ts   # Data access: snapshot + localStorage overrides
│   ├── context/     # Simulation state (drives the worker)
│   ├── pages/       # Standings, Schedule, Simulation
│   └── components/
└── scripts/update-data.mjs
backend/             # Original Python engine (no longer used by the app; kept for reference)
```

## Documentation

- [Development Guide](docs/DEVELOPMENT.md)
- [Data Sources](docs/API_SETUP.md)
- [Project Plan](PROJECT_PLAN.md) (historical)
