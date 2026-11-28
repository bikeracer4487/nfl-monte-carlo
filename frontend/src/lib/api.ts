/**
 * Data access for the UI. Everything runs in the browser: teams and the
 * schedule come from the JSON snapshot bundled in src/data/, and what-if
 * overrides are kept in localStorage. Refresh the snapshot with
 * `npm run update-data`.
 *
 * Functions stay async so pages can keep using them through React Query.
 */

import scheduleSnapshot from '../data/schedule.json';
import teamsSnapshot from '../data/teams.json';
import { calculateStandings } from '../engine/standings';
import { toDecided, type DecidedGame, type Game, type Team } from '../engine/types';

export type { Game, Team } from '../engine/types';
export type { SimulationResult, TeamSimulationStats } from '../engine/monteCarlo';

export interface Standing {
  team_id: string;
  team_name: string;
  wins: number;
  losses: number;
  ties: number;
  win_percentage: number;
  division_wins: number;
  division_losses: number;
  division_ties: number;
  conference_wins: number;
  conference_losses: number;
  conference_ties: number;
  points_for: number;
  points_against: number;
  net_points: number;
}

export interface ScheduleStatus {
  has_overrides: boolean;
  /** When the schedule or the overrides last changed (ISO). */
  last_updated: string | null;
  season?: number;
}

interface StoredOverride {
  home_score?: number | null;
  away_score?: number | null;
}

interface StoredOverrides {
  updated_at: string | null;
  games: Record<string, StoredOverride>;
}

export const SEASON: number = scheduleSnapshot.season;
const SNAPSHOT_GAMES = scheduleSnapshot.games as Game[];
const TEAMS = teamsSnapshot.teams as Team[];
const OVERRIDES_KEY = `nfl-monte-carlo:overrides:${SEASON}`;

// Storage can be missing or throw (private windows, blocked site data). The app
// still works then; overrides just don't survive a reload.
let memoryOverrides: StoredOverrides = { updated_at: null, games: {} };

function loadOverrides(): StoredOverrides {
  try {
    const raw = localStorage.getItem(OVERRIDES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredOverrides;
      if (parsed && typeof parsed.games === 'object') memoryOverrides = parsed;
    }
  } catch {
    // fall back to the in-memory copy
  }
  return memoryOverrides;
}

function saveOverrides(next: StoredOverrides) {
  memoryOverrides = next;
  try {
    localStorage.setItem(OVERRIDES_KEY, JSON.stringify(next));
  } catch {
    // in-memory only
  }
}

/** The season's games with the user's overrides applied. */
function gamesWithOverrides(): Game[] {
  const { games: overrides } = loadOverrides();
  return SNAPSHOT_GAMES.map((g) => {
    const o = overrides[g.id];
    if (!o) return { ...g, is_overridden: false, override_home_score: null, override_away_score: null };
    return {
      ...g,
      is_overridden: true,
      override_home_score: o.home_score ?? null,
      override_away_score: o.away_score ?? null,
    };
  });
}

/** The current games, for handing to the simulation worker. */
export const getCurrentGames = (): Game[] => gamesWithOverrides();

export const getAllTeams = (): Team[] => TEAMS;

export const getTeams = async (): Promise<Team[]> => TEAMS;

export const getSchedule = async (week?: number): Promise<Game[]> => {
  const games = gamesWithOverrides();
  return week === undefined ? games : games.filter((g) => g.week === week);
};

/** Standings from real results plus any complete what-if scores. */
export const getStandings = async (): Promise<Standing[]> => {
  const decided = gamesWithOverrides()
    .map(toDecided)
    .filter((g): g is DecidedGame => g !== null);
  const standings = calculateStandings(decided, TEAMS);
  return TEAMS.map((team) => {
    const s = standings.get(team.id)!;
    return {
      team_id: team.id,
      team_name: team.name,
      wins: s.wins,
      losses: s.losses,
      ties: s.ties,
      win_percentage: s.winPct,
      division_wins: s.divisionWins,
      division_losses: s.divisionLosses,
      division_ties: s.divisionTies,
      conference_wins: s.conferenceWins,
      conference_losses: s.conferenceLosses,
      conference_ties: s.conferenceTies,
      points_for: s.pointsFor,
      points_against: s.pointsAgainst,
      net_points: s.netPoints,
    };
  });
};

/** Set (or with isOverridden=false, clear) a what-if score for one game. */
export const setOverride = async (
  gameId: string,
  homeScore?: number,
  awayScore?: number,
  isOverridden: boolean = true
): Promise<{ status: string; game: Game }> => {
  if (!SNAPSHOT_GAMES.some((g) => g.id === gameId)) throw new Error(`Game not found: ${gameId}`);

  const current = loadOverrides();
  const games = { ...current.games };
  if (isOverridden) games[gameId] = { home_score: homeScore ?? null, away_score: awayScore ?? null };
  else delete games[gameId];
  saveOverrides({ updated_at: new Date().toISOString(), games });

  return { status: 'success', game: gamesWithOverrides().find((g) => g.id === gameId)! };
};

export const resetOverrides = async (): Promise<{ status: string; message: string }> => {
  saveOverrides({ updated_at: new Date().toISOString(), games: {} });
  return { status: 'success', message: 'All overrides reset' };
};

export const getScheduleStatus = async (): Promise<ScheduleStatus> => {
  const { updated_at, games } = loadOverrides();
  const times = [scheduleSnapshot.cached_at, updated_at]
    .filter((t): t is string => !!t)
    .map((t) => new Date(t).getTime())
    .filter((t) => !Number.isNaN(t));
  return {
    has_overrides: Object.keys(games).length > 0,
    last_updated: times.length ? new Date(Math.max(...times)).toISOString() : null,
    season: SEASON,
  };
};
