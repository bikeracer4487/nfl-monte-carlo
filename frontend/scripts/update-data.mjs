#!/usr/bin/env node
/**
 * Refresh the bundled schedule snapshot (src/data/schedule.json) from ESPN.
 *
 * The web app has no server, so new results only reach the site when this
 * snapshot is updated and the site is rebuilt.
 *
 *   npm run update-data            # season from the current snapshot
 *   npm run update-data -- 2027    # another season
 *
 * Teams (src/data/teams.json) rarely change and are left alone.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const SCHEDULE_PATH = fileURLToPath(new URL('../src/data/schedule.json', import.meta.url));
const SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
const WEEKS = 18;

const current = JSON.parse(await readFile(SCHEDULE_PATH, 'utf8'));
const season = Number(process.argv[2] ?? current.season);
if (!Number.isInteger(season)) {
  console.error(`Not a season year: ${process.argv[2]}`);
  process.exit(1);
}

async function fetchWeek(week) {
  const url = `${SCOREBOARD}?limit=100&dates=${season}&seasontype=2&week=${week}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt >= 3) throw new Error(`Week ${week}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

function parseEvent(event, week, now) {
  const competition = event.competitions?.[0];
  const competitors = competition?.competitors ?? [];
  const home = competitors.find((c) => c.homeAway === 'home');
  const away = competitors.find((c) => c.homeAway === 'away');
  if (competitors.length !== 2 || !home || !away) return null;

  const completed = Boolean(competition.status?.type?.completed);
  const spread = completed ? null : parseSpread(competition);
  return {
    id: String(event.id),
    week: Number(event.week?.number ?? week),
    season: Number(event.season?.year ?? season),
    home_team_id: String(home.id),
    away_team_id: String(away.id),
    date: new Date(event.date).toISOString().replace('.000Z', '+00:00'),
    is_completed: completed,
    home_score: completed ? Number(home.score ?? 0) : null,
    away_score: completed ? Number(away.score ?? 0) : null,
    is_overridden: false,
    override_home_score: null,
    override_away_score: null,
    last_updated: now,
    home_spread: spread?.line ?? null,
    spread_provider: spread?.provider ?? null,
    spread_updated: spread ? now : null,
  };
}

/**
 * The line ESPN lists for a game: `spread` is the home team's (negative when
 * the home team is favored). ESPN shows lines only for the next week or two
 * and drops them once a game is final.
 */
function parseSpread(competition) {
  const odds = competition.odds?.[0];
  const line = Number.parseFloat(odds?.spread);
  if (!Number.isFinite(line)) return null;
  return { line, provider: odds.provider?.name ?? null };
}

const now = new Date().toISOString();
const games = [];
for (let week = 1; week <= WEEKS; week++) {
  const data = await fetchWeek(week);
  for (const event of data.events ?? []) {
    const game = parseEvent(event, week, now);
    if (game) games.push(game);
  }
}

if (games.length === 0) {
  console.error(`ESPN returned no games for ${season}; snapshot left unchanged.`);
  process.exit(1);
}

const snapshot = { season, cached_at: now, game_count: games.length, games };
await writeFile(SCHEDULE_PATH, JSON.stringify(snapshot, null, 2) + '\n');

const played = games.filter((g) => g.is_completed).length;
const lines = games.filter((g) => g.home_spread != null).length;
console.log(
  `Wrote ${games.length} games for ${season} (${played} played, ${lines} with a point spread) to src/data/schedule.json`,
);
