# Frontend

The NFL Monte Carlo web app: React + TypeScript + Vite. It runs entirely in the browser and is served at www.dougmason.tech/playoffs/ by a static-assets Cloudflare Worker (`wrangler.jsonc`). See the [root README](../README.md) for deployment and the [Development Guide](../docs/DEVELOPMENT.md) for how the pieces fit.

| Command | What it does |
|---|---|
| `npm run dev` | Dev server at http://localhost:5173/playoffs/ |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve `dist/` locally |
| `npm test` | Vitest engine tests |
| `npm run lint` | ESLint |
| `npm run update-data` | Refresh `src/data/schedule.json` from ESPN |
| `npm run deploy` | Build and deploy with Wrangler |

```
src/
├── engine/       # Standings, tiebreakers, Monte Carlo, Web Worker (no React)
├── data/         # Bundled teams.json and schedule.json
├── lib/          # api.ts (data + overrides), teams.ts (UI helpers), format.ts (percentages), exhaustiveRunner.ts
├── context/      # SimulationContext: runs the worker
├── pages/        # Standings, Schedule, Simulation, Paths
└── components/   # Layout and shared UI
scripts/update-data.mjs
```

Stack: React 19, TypeScript, Vite 7, Tailwind CSS 4, React Router 7 (hash routing), TanStack Query 5, Vitest.
