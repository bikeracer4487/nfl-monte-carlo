/**
 * Paths to the playoffs: what each team needs to get in, and what puts it out.
 *
 * Two kinds of answer live here.
 *
 * - Proof. `provenStatuses` marks a team clinched or eliminated only when the
 *   records alone force it, whatever happens in the remaining games.
 * - Simulation. `simulateSeason` fills a `PathsData` with how often each team
 *   made the playoffs at each final record, and with each remaining game going
 *   each way. `pathThresholds` and `gameSwings` read answers out of that.
 */

import type { ConferenceScenarios } from './scenarios';
import type { Team } from './types';

/**
 * - clinched / eliminated: proven from the records.
 * - always-in / always-out: never missed (or never made) the playoffs in any
 *   simulated season, but the records do not prove it.
 * - alive: seen both in and out of the playoffs.
 */
export type PathStatus = 'clinched' | 'eliminated' | 'always-in' | 'always-out' | 'alive';

/** A game still to be played or simulated. */
export interface PathGame {
  id: string;
  week: number;
  home: string;
  away: string;
}

/** Seasons that ended with one final record, and how many of them made the playoffs. */
export interface LadderRung {
  seasons: number;
  playoffs: number;
}

/** What is certain about one prize: it is won, it cannot be won, or (null) it is still open. */
export type Proven = 'clinched' | 'out' | null;

/** What is certain for one team about each thing the odds are given for. */
export interface ProvenPrizes {
  playoffs: Proven;
  division: Proven;
  topSeed: Proven;
}

export interface TeamPath {
  status: PathStatus;
  /** What the records prove. Odds of 100% or 0% that are not listed here are only what the simulation saw. */
  proven: ProvenPrizes;
  /**
   * Per prize: the main run gave exactly 0% or 100%, but a search then found
   * a season that goes the other way. Such odds are shown as <0.1% or >99.9%.
   */
  found: Record<keyof ProvenPrizes, boolean>;
  /** Record when the simulation ran. */
  wins: number;
  losses: number;
  ties: number;
  /** Games left. */
  remaining: number;
  /** Seasons of the main run (num_simulations) that made the playoffs. */
  playoffs: number;
  /**
   * Index = wins in the remaining games, 0 to `remaining`. The first and last
   * rungs can hold extra seasons simulated with the team losing or winning
   * out, so the rungs do not add up to num_simulations.
   */
  ladder: LadderRung[];
  /** For each game in PathsData.games: playoff seasons of the main run in which the home team won it. */
  playoffsWhenHomeWon: number[];
}

export interface PathsData {
  /** Games without a result, in schedule order. */
  games: PathGame[];
  /** For each game: seasons of the main run in which the home team won. */
  homeWins: number[];
  teams: Record<string, TeamPath>;
  /** This week's clinching and elimination scenarios, per conference. */
  scenarios: Record<string, ConferenceScenarios>;
}

/** A rung needs this many seasons before its playoff rate is shown or used. */
export const MIN_RUNG_SEASONS = 30;

// -----------------------------------------------------------------------------
// Proof from the records
// -----------------------------------------------------------------------------

export interface ProvenStatus {
  /** A playoff spot. */
  clinched: boolean;
  clinchedDivision: boolean;
  clinchedTopSeed: boolean;
  /** No playoff spot. */
  eliminated: boolean;
  /** Cannot win the division. */
  noDivision: boolean;
  /** Cannot be the conference's first seed. */
  noTopSeed: boolean;
}

/**
 * What the records alone prove for every team.
 *
 * Only win percentage is used, and every tie in it is assumed to go against
 * the team being checked. That keeps each answer safe (a team marked clinched
 * or eliminated really is) but late: the NFL can call it a week or two sooner
 * from tiebreakers and from rivals still having to play each other.
 *
 * @param standings Records from the games that have a result, per team id
 * @param remaining Games left per team id
 */
export function provenStatuses(
  teams: Team[],
  standings: Map<string, { wins: number; losses: number; ties: number }>,
  remaining: Map<string, number>
): Map<string, ProvenStatus> {
  // Win percentage as a fraction, so comparisons are exact: (2W + T) / 2G.
  const range = new Map(
    teams.map((t) => {
      const s = standings.get(t.id);
      const left = remaining.get(t.id) ?? 0;
      const banked = s ? 2 * s.wins + s.ties : 0;
      const played = s ? s.wins + s.losses + s.ties : 0;
      return [t.id, { min: banked, max: banked + 2 * left, games: played + left }];
    })
  );
  /** True when a/aGames is at least (or, if strict, more than) b/bGames. */
  const beats = (a: number, aGames: number, b: number, bGames: number, strict: boolean) => {
    if (!aGames || !bGames) return !strict;
    const [left, right] = [a * bGames, b * aGames];
    return strict ? left > right : left >= right;
  };

  const result = new Map<string, ProvenStatus>();
  for (const team of teams) {
    const me = range.get(team.id)!;
    // Per division: rivals that can still match this team's worst finish, and
    // rivals already sure to finish above its best.
    const canCatch = new Map<string, number>();
    const sureAhead = new Map<string, number>();
    for (const other of teams) {
      if (other.id === team.id || other.conference !== team.conference) continue;
      const them = range.get(other.id)!;
      if (beats(them.max, them.games, me.min, me.games, false)) {
        canCatch.set(other.division, (canCatch.get(other.division) ?? 0) + 1);
      }
      if (beats(them.min, them.games, me.max, me.games, true)) {
        sureAhead.set(other.division, (sureAhead.get(other.division) ?? 0) + 1);
      }
    }

    // A division's best club is its winner, so at most (count - 1) of the
    // clubs counted in a division are in the wild card race.
    const wildCardRivals = (counts: Map<string, number>) => {
      let total = 0;
      for (const n of counts.values()) total += n - 1;
      return total;
    };

    // Missing the playoffs takes a division rival finishing level or better,
    // plus three clubs that did not win a division doing the same.
    const clinchedDivision = !canCatch.has(team.division);
    const clinched = clinchedDivision || wildCardRivals(canCatch) < 3;
    // Elimination takes a division rival sure to finish above, plus three
    // clubs that will not win a division sure to finish above.
    const noDivision = sureAhead.has(team.division);
    const eliminated = noDivision && wildCardRivals(sureAhead) >= 3;

    // The first seed is the division winner with the best record. It is
    // clinched when no club in the conference can match this one, and gone
    // when any club is sure to finish above it: a division rival takes the
    // division, and a club elsewhere means that division's winner is above too.
    const clinchedTopSeed = canCatch.size === 0;
    const noTopSeed = sureAhead.size > 0;

    result.set(team.id, { clinched, clinchedDivision, clinchedTopSeed, eliminated, noDivision, noTopSeed });
  }
  return result;
}

/**
 * What is certain for a team, with the exhaustive check's answer about the
 * playoffs taking over from the records once it has run for the conference.
 */
export function provenPrizes(path: TeamPath, teamId: string, scenarios?: ConferenceScenarios): ProvenPrizes {
  const exact = scenarios?.teams[teamId]?.exact;
  const seasons = scenarios?.exact?.seasons;
  if (!exact || !seasons) return path.proven;

  const playoffs: Proven = exact.in === seasons ? 'clinched' : exact.out === seasons ? 'out' : null;
  // No playoff spot means no division title and no first seed either.
  if (playoffs === 'out') return { playoffs, division: 'out', topSeed: 'out' };
  return { ...path.proven, playoffs };
}

/**
 * A team's odds of a prize, for display. Exactly 0 or 1 is kept for odds
 * nothing contradicts; where a search found a season going the other way the
 * value is nudged off the end, so it formats as <0.1% or >99.9%.
 */
export function shownOdds(odds: number, found: boolean): number {
  return found ? Math.min(1 - 1e-9, Math.max(1e-9, odds)) : odds;
}

// -----------------------------------------------------------------------------
// Reading the simulation
// -----------------------------------------------------------------------------

export interface PathThresholds {
  /**
   * Fewest more wins that made the playoffs in every simulated season, at that
   * record and every better one. Null when even winning out was not always enough.
   */
  winsToGetIn: number | null;
  /**
   * Most more wins that missed the playoffs in every simulated season, at that
   * record and every worse one. Null when losing out still got in sometimes.
   */
  winsStillOut: number | null;
}

/** Rungs with too few seasons are skipped, as if they matched their neighbors. */
export function pathThresholds(ladder: LadderRung[]): PathThresholds {
  let winsToGetIn: number | null = null;
  for (let k = ladder.length - 1; k >= 0; k--) {
    const rung = ladder[k];
    if (rung.seasons < MIN_RUNG_SEASONS) continue;
    if (rung.playoffs < rung.seasons) break;
    winsToGetIn = k;
  }

  let winsStillOut: number | null = null;
  for (let k = 0; k < ladder.length; k++) {
    const rung = ladder[k];
    if (rung.seasons < MIN_RUNG_SEASONS) continue;
    if (rung.playoffs > 0) break;
    winsStillOut = k;
  }

  return { winsToGetIn, winsStillOut };
}

export interface GameSwing {
  game: PathGame;
  /** The team plays in this game. */
  own: boolean;
  /** Playoff rate when the home / away team won. Null if that never happened. */
  ifHomeWins: number | null;
  ifAwayWins: number | null;
  /** ifHomeWins - ifAwayWins, or 0 when either is unknown. */
  swing: number;
  /** The swing is too large to be sampling noise. */
  noticeable: boolean;
}

// With 100 or so games checked for each of 32 teams, a looser cut would show
// a few games that only look important by chance.
const NOTICEABLE_Z = 3.5;
const NOTICEABLE_SWING = 0.01;

/** How one team's playoff rate moved with each remaining game, in schedule order. */
export function gameSwings(paths: PathsData, teamId: string, numSimulations: number): GameSwing[] {
  const team = paths.teams[teamId];
  if (!team) return [];

  return paths.games.map((game, i) => {
    const homeSeasons = paths.homeWins[i];
    const awaySeasons = numSimulations - homeSeasons;
    const inWithHome = team.playoffsWhenHomeWon[i];
    const inWithAway = team.playoffs - inWithHome;
    const ifHomeWins = homeSeasons ? inWithHome / homeSeasons : null;
    const ifAwayWins = awaySeasons ? inWithAway / awaySeasons : null;

    let swing = 0;
    let noticeable = false;
    if (ifHomeWins !== null && ifAwayWins !== null) {
      swing = ifHomeWins - ifAwayWins;
      const pooled = team.playoffs / numSimulations;
      const error = Math.sqrt(pooled * (1 - pooled) * (1 / homeSeasons + 1 / awaySeasons));
      noticeable = Math.abs(swing) >= NOTICEABLE_SWING && error > 0 && Math.abs(swing) / error >= NOTICEABLE_Z;
    }

    return {
      game,
      own: game.home === teamId || game.away === teamId,
      ifHomeWins,
      ifAwayWins,
      swing,
      noticeable,
    };
  });
}
