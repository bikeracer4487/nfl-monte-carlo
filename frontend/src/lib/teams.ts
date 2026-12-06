import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSchedule, getTeams, type Game, type Team } from './api';

export type TeamMap = Record<string, Team>;

/** All teams keyed by ESPN id. */
export const useTeamMap = (): { teamMap: TeamMap; isLoading: boolean } => {
  const { data: teams, isLoading } = useQuery({ queryKey: ['teams'], queryFn: getTeams });

  const teamMap = useMemo(() => {
    const map: TeamMap = {};
    teams?.forEach((t) => {
      map[t.id] = t;
    });
    return map;
  }, [teams]);

  return { teamMap, isLoading };
};

/** The whole season's schedule. Shared by the nav, the ticker and the Schedule page. */
export const useSeasonSchedule = () =>
  useQuery({ queryKey: ['schedule', 'all'], queryFn: () => getSchedule() });

/** Black or white, whichever reads on the given team color. */
export const inkOn = (hex?: string): string => {
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return '#ffffff';
  const n = parseInt(hex, 16);
  const luminance = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return luminance > 150 ? '#0a1f44' : '#ffffff';
};

/** ESPN's logo variant drawn for dark backgrounds, so navy and green marks stay visible. */
export const logoOnDark = (url: string): string => url.replace('/teamlogos/nfl/500/', '/teamlogos/nfl/500-dark/');

/** The scores a game currently counts as: a what-if override wins over the real result. */
export const effectiveScore = (game: Game): { home?: number; away?: number } => {
  // Same rule as the simulation engine: an override only counts when it has both scores.
  if (game.is_overridden && game.override_home_score != null && game.override_away_score != null) {
    return { home: game.override_home_score, away: game.override_away_score };
  }
  if (game.is_completed) {
    return { home: game.home_score ?? undefined, away: game.away_score ?? undefined };
  }
  return {};
};

/** The favorite and its line, such as "TB −3.5". Null when a game has no spread to show. */
export const spreadLabel = (game: Game, teamMap: TeamMap): string | null => {
  // A line only means something until the game is played.
  if (game.is_completed || game.home_spread == null) return null;
  if (game.home_spread === 0) return "Pick'em";
  const favorite = teamMap[game.home_spread < 0 ? game.home_team_id : game.away_team_id];
  return favorite ? `${favorite.abbreviation} \u2212${Math.abs(game.home_spread)}` : null;
};

/** The week being played now: the first week that still has a game to play. */
export const currentWeek = (games: Game[] | undefined): number | null => {
  if (!games?.length) return null;
  const open = games.filter((g) => !g.is_completed).map((g) => g.week);
  return open.length ? Math.min(...open) : Math.max(...games.map((g) => g.week));
};

/** The most recent week with at least one final score. */
export const latestFinalsWeek = (games: Game[] | undefined): number | null => {
  const done = games?.filter((g) => g.is_completed).map((g) => g.week) ?? [];
  return done.length ? Math.max(...done) : null;
};
