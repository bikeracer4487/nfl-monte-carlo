/**
 * Data shapes shared by the UI and the simulation engine.
 *
 * Field names match the JSON snapshot in src/data/ (snake_case, as ESPN data
 * was first cached by the old Python backend).
 */

export interface Team {
  id: string;
  abbreviation: string;
  name: string;
  display_name: string;
  location: string;
  conference: string;
  division: string;
  color?: string;
  logo_url?: string;
}

export interface Game {
  id: string;
  week: number;
  season: number;
  home_team_id: string;
  away_team_id: string;
  date: string;
  is_completed: boolean;
  home_score?: number | null;
  away_score?: number | null;
  is_overridden: boolean;
  override_home_score?: number | null;
  override_away_score?: number | null;
  last_updated?: string | null;
  /** Home team's point spread: -3.5 means the home team is favored by 3.5. Display only. */
  home_spread?: number | null;
  /** Sportsbook the spread came from. */
  spread_provider?: string | null;
  /** When the spread was last checked. */
  spread_updated?: string | null;
}

/** A game that counts toward standings, reduced to what the engine needs. */
export interface DecidedGame {
  home: string;
  away: string;
  homeScore: number | null;
  awayScore: number | null;
}

export type Record3 = [wins: number, losses: number, ties: number];

/** One team's record and tiebreaker data. */
export interface TeamStanding {
  teamId: string;
  wins: number;
  losses: number;
  ties: number;
  divisionWins: number;
  divisionLosses: number;
  divisionTies: number;
  conferenceWins: number;
  conferenceLosses: number;
  conferenceTies: number;
  pointsFor: number;
  pointsAgainst: number;
  /** Record against each opponent played: opponent id -> [w, l, t]. */
  headToHead: Map<string, Record3>;
  strengthOfVictory: number;
  strengthOfSchedule: number;
  winPct: number;
  divisionPct: number;
  conferencePct: number;
  netPoints: number;
}

export type StandingsMap = Map<string, TeamStanding>;

export const CONFERENCES = ['AFC', 'NFC'] as const;
export const DIVISIONS = ['North', 'South', 'East', 'West'] as const;

/** True when a what-if result with both scores has been set. */
export const hasCompleteOverride = (g: Game): boolean =>
  g.is_overridden && g.override_home_score != null && g.override_away_score != null;

/** True when the game counts: it was played, or it has a what-if result. */
export const hasResult = (g: Game): boolean => g.is_completed || hasCompleteOverride(g);

/** The game as the engine sees it, or null if it still has to be played or simulated. */
export const toDecided = (g: Game): DecidedGame | null => {
  if (!hasResult(g)) return null;
  const override = hasCompleteOverride(g);
  return {
    home: g.home_team_id,
    away: g.away_team_id,
    homeScore: (override ? g.override_home_score : g.home_score) ?? null,
    awayScore: (override ? g.override_away_score : g.away_score) ?? null,
  };
};

/** "home", "away" or "tie". A game missing a score counts as a tie. */
export const winnerOf = (g: DecidedGame): 'home' | 'away' | 'tie' => {
  if (g.homeScore == null || g.awayScore == null) return 'tie';
  if (g.homeScore > g.awayScore) return 'home';
  if (g.awayScore > g.homeScore) return 'away';
  return 'tie';
};

/** Win percentage with ties counted as half a win. */
export const recordPct = (w: number, l: number, t: number): number => {
  const total = w + l + t;
  return total === 0 ? 0 : (w + 0.5 * t) / total;
};
