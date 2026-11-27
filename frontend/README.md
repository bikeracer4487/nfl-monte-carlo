# NFL Monte Carlo Frontend

The Electron + React desktop UI for the NFL Monte Carlo simulator. Electron also starts and stops the Python backend, so this is the directory you run the app from.

For first-time setup of the whole project, see the [root README](../README.md).

## Scripts

Run these from `frontend/`.

| Command | What it does |
|---------|--------------|
| `npm start` | Runs the full app: Vite dev server, Electron, and the Python backend |
| `npm run dev` | Vite dev server only, at `http://localhost:5173` (start the backend yourself) |
| `npm run electron` | Compiles `electron/`, waits for port 5173, then launches Electron |
| `npm run lint` | ESLint |
| `npm run build` | Type-checks and builds the React app to `dist/` and the Electron code to `dist-electron/` |
| `npm run preview` | Serves the built React app |
| `npm run electron:build` | Builds everything and packages an installer with Electron Builder |

`npm run electron:build` expects the PyInstaller backend executable at `../dist/nfl_api_server*`. See [Building Executables](../docs/BUILD_EXECUTABLES.md).

## Structure

```
frontend/
├── electron/
│   ├── main.cts                 # Creates the window, spawns and kills the Python backend
│   └── preload.cts              # Context bridge (no IPC methods yet)
└── src/
    ├── App.tsx                  # Providers and routes
    ├── components/Layout.tsx    # Sidebar navigation
    ├── context/SimulationContext.tsx   # Starts, polls and cancels simulation jobs
    ├── lib/api.ts               # Axios client and response types
    └── pages/
        ├── Standings.tsx        # /
        ├── Schedule.tsx         # /schedule  (view games, set and reset overrides)
        └── Simulation.tsx       # /simulation (run simulations, view probabilities)
```

## How it talks to the backend

- All requests go through `src/lib/api.ts` to `http://localhost:8000`. The port is hardcoded there; changing the backend's `PORT` alone will break the UI.
- In development, `electron/main.cts` launches `backend/api/server.py` using the Python in `venv/` or `.venv/` at the project root, falling back to the system Python.
- In a packaged build, it launches the bundled `nfl_api_server` executable from the app's resources directory.
- Backend output is forwarded to the terminal with a `[backend]` prefix.

## Tech stack

React 19, TypeScript, Vite 7, Tailwind CSS 4, React Router 7 (hash routing), TanStack Query 5, Axios, Electron 39.

Node.js 20.19+ or 22.12+ is required (Vite 7). The `@` import alias points to `src/`.
