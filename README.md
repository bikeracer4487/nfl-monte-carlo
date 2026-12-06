# NFL Monte Carlo Simulation

A web app that estimates NFL playoff probabilities by simulating the rest of the season thousands of times, treating every remaining game as an unbiased 50/50 coin flip.

Everything runs in the browser. The simulation engine (standings, NFL tiebreakers, playoff seeding) is TypeScript running in a Web Worker, the schedule ships with the site as a JSON snapshot, and what-if overrides are saved in the browser's local storage. There is no server; the built files are served from Cloudflare at https://www.dougmason.tech/playoffs/.

## Features

- **Standings**: current records with division, conference and point totals
- **Schedule**: browse weeks and enter what-if scores for any game; standings and simulations use them
- **Simulation**: 1,000 to 1,000,000 seasons; playoff, division, #1 seed and per-seed odds for every team, split by conference or division. Outcomes that are certain show as Clinched, Eliminated or Out in place of a percentage
- **Paths**: what each team needs to get in and what knocks it out: playoff odds at every final record, the games that move its odds most, and Clinched / Eliminated once the records prove it
- **Scenarios**: NFL-style lists of this week's results that clinch a spot or eliminate a team ("a win and a Denver loss"). In the last two or three weeks every remaining result is checked, which makes them exact

## Quick start

Requires Node.js 20.19+ (22 recommended; see `frontend/.nvmrc`).

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173/playoffs/
```

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Type-check and build the static site into `frontend/dist/` |
| `npm run preview` | Serve the built site locally |
| `npm test` | Engine unit tests (Vitest) |
| `npm run lint` | ESLint |
| `npm run update-data` | Refresh `src/data/schedule.json` from ESPN |
| `npm run deploy` | Build and deploy with Wrangler (needs `wrangler login`) |

## Deployment

The site is served at **https://www.dougmason.tech/playoffs/** by a Cloudflare Worker with static assets (`frontend/wrangler.jsonc`). Cloudflare Pages can't serve a site under a path, so it isn't used. The Worker has a route `www.dougmason.tech/playoffs*`. The zone also needs proxied DNS records for `dougmason.tech` and `www`, and a Redirect Rule sending `dougmason.tech` to `www.dougmason.tech`; those live in the Cloudflare dashboard, not in this repo.

**Automatic deploys (recommended):** in the Cloudflare dashboard, go to Workers & Pages → Create → Import a repository, pick this repo and set:

| Setting | Value |
|---|---|
| Project name | `nfl-playoffs` (must match `name` in `wrangler.jsonc`) |
| Production branch | `main` |
| Root directory | `frontend` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |

Every push to `main` then rebuilds and redeploys. The route is created from `wrangler.jsonc` on the first deploy.

**Manual deploy:** `cd frontend && npx wrangler login && npm run deploy`.

The path is set in two places that must agree: `base` in `frontend/vite.config.ts` and `assets.base_path` in `frontend/wrangler.jsonc`. To test the production setup locally: `npm run build && npx wrangler dev`, then open http://localhost:8787/playoffs/.

## Updating results

The site only knows the results in its bundled snapshot. To pick up new games:

```bash
cd frontend
npm run update-data   # fetches all 18 weeks from ESPN's public scoreboard API
git commit -am "Update schedule snapshot" && git push   # Cloudflare redeploys on push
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
│   ├── pages/       # Standings, Schedule, Simulation, Paths
│   └── components/
└── scripts/update-data.mjs
backend/             # Original Python engine (no longer used by the app; kept for reference)
```

## Documentation

- [Development Guide](docs/DEVELOPMENT.md)
- [Data Sources](docs/API_SETUP.md)
- [Project Plan](PROJECT_PLAN.md) (historical)
