# Data Sources

The app uses ESPN's public endpoints for teams, schedules and scores. There are no API keys. Standings are calculated in the browser from the game results.

## How data gets into the app

The site has no server. Teams and the schedule are bundled into the build from:

- `frontend/src/data/teams.json`: the 32 teams with conference, division, color and logo URL
- `frontend/src/data/schedule.json`: every regular-season game with scores for completed games

`npm run update-data` (in `frontend/`) rebuilds `schedule.json` from ESPN's scoreboard API:

```
https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=<season>&seasontype=2&week=<1-18>
```

It reads the season from the current snapshot, or from an argument (`npm run update-data -- 2027`). If ESPN returns no games, the snapshot is left unchanged. After updating, rebuild and redeploy the site.

## What-if overrides

Scores entered on the Schedule page are stored in the browser's `localStorage` under `nfl-monte-carlo:overrides:<season>`. They stay on that device and browser only. If storage is unavailable (for example in some private windows), overrides last until the page is reloaded.

## Team logos

Logos load from ESPN's CDN (`a.espncdn.com`) at runtime. Without network access to it the app still works and shows empty logo boxes.
