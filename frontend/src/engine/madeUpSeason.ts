/**
 * A made-up season on the real schedule, for tests.
 *
 * Only who plays whom, and in which week, comes from the snapshot: every
 * result is made up, so tests built on this do not change when the snapshot
 * gets new scores. The team earlier in id order wins three games in four,
 * which leaves some teams far enough behind to be eliminated with games still
 * to play.
 */

import scheduleSnapshot from '../data/schedule.json';
import teamsSnapshot from '../data/teams.json';
import type { PathGame } from './paths';
import { toDecided, type DecidedGame, type Game, type Team } from './types';

export const teams = teamsSnapshot.teams as Team[];
export const conferenceOf = new Map(teams.map((t) => [t.id, t.conference]));

export const schedule = [...(scheduleSnapshot.games as Game[])].sort((a, b) => a.id.localeCompare(b.id));

const strength = new Map([...teams].sort((a, b) => a.id.localeCompare(b.id)).map((t, i) => [t.id, i]));
const madeUpHomeWin = new Map<string, boolean>();
{
  let seed = 12345;
  for (const g of schedule) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const homeFavored = strength.get(g.home_team_id)! < strength.get(g.away_team_id)!;
    madeUpHomeWin.set(g.id, seed / 2147483648 < 0.75 ? homeFavored : !homeFavored);
  }
}

/** The made-up season with every game through `lastWeek` played, except those in `keepOpen`. */
export const playedThrough = (lastWeek: number, keepOpen: Set<string> = new Set()): Game[] =>
  schedule.map((g) => {
    const base = { ...g, is_overridden: false, override_home_score: null, override_away_score: null };
    if (g.week > lastWeek || keepOpen.has(g.id)) {
      return { ...base, is_completed: false, home_score: null, away_score: null };
    }
    const homeWins = madeUpHomeWin.get(g.id)!;
    return { ...base, is_completed: true, home_score: homeWins ? 24 : 17, away_score: homeWins ? 17 : 24 };
  });

/** Games with a result, and games without. */
export const split = (games: Game[]) => {
  const decided: DecidedGame[] = [];
  const open: PathGame[] = [];
  for (const g of games) {
    const d = toDecided(g);
    if (d) decided.push(d);
    else open.push({ id: g.id, week: g.week, home: g.home_team_id, away: g.away_team_id });
  }
  return { decided, open };
};
