import { describe, expect, it } from 'vitest';
import { calculateStandings } from './standings';
import { createRandom, poisson, simulateSeason } from './monteCarlo';
import {
  breakDivisionTieTwo,
  breakWildCardTieTwo,
  determineDivisionWinners,
  seedConference,
  type Season,
} from './tiebreakers';
import { toDecided, type DecidedGame, type Game, type Team } from './types';
import teamsSnapshot from '../data/teams.json';
import scheduleSnapshot from '../data/schedule.json';

// Four 4-team divisions per conference, like the NFL. Ids: AFC_North_1 etc.
const TEAMS: Team[] = ['AFC', 'NFC'].flatMap((conference) =>
  ['North', 'South', 'East', 'West'].flatMap((division) =>
    [1, 2, 3, 4].map((n) => {
      const id = `${conference}_${division}_${n}`;
      return { id, abbreviation: id, name: id, display_name: id, location: '', conference, division };
    })
  )
);

const g = (home: string, away: string, homeScore: number, awayScore: number): DecidedGame => ({
  home,
  away,
  homeScore,
  awayScore,
});

const season = (games: DecidedGame[], teams: Team[] = TEAMS): Season => ({
  games,
  teams,
  teamById: new Map(teams.map((t) => [t.id, t])),
  standings: calculateStandings(games, teams),
  random: createRandom(1),
});

const game = (over: Partial<Game>): Game => ({
  id: 'g',
  week: 1,
  season: 2026,
  home_team_id: 'AFC_North_1',
  away_team_id: 'AFC_North_2',
  date: '2026-09-10T00:00:00+00:00',
  is_completed: false,
  is_overridden: false,
  ...over,
});

describe('toDecided', () => {
  it('ignores unplayed games and incomplete overrides', () => {
    expect(toDecided(game({}))).toBeNull();
    expect(toDecided(game({ is_overridden: true, override_home_score: 20 }))).toBeNull();
  });

  it('prefers a complete override over the real score', () => {
    const d = toDecided(
      game({ is_completed: true, home_score: 10, away_score: 3, is_overridden: true, override_home_score: 7, override_away_score: 14 })
    );
    expect(d).toMatchObject({ homeScore: 7, awayScore: 14 });
  });
});

describe('calculateStandings', () => {
  it('counts overall, division and conference records, points and head-to-head', () => {
    const s = calculateStandings(
      [g('AFC_North_1', 'AFC_North_2', 24, 17), g('AFC_North_1', 'NFC_East_1', 10, 10), g('AFC_South_1', 'AFC_North_1', 30, 3)],
      TEAMS
    );
    const t = s.get('AFC_North_1')!;
    expect([t.wins, t.losses, t.ties]).toEqual([1, 1, 1]);
    expect([t.divisionWins, t.divisionLosses]).toEqual([1, 0]);
    expect([t.conferenceWins, t.conferenceLosses, t.conferenceTies]).toEqual([1, 1, 0]);
    expect([t.pointsFor, t.pointsAgainst]).toEqual([37, 57]);
    expect(t.winPct).toBeCloseTo(0.5);
    expect(t.headToHead.get('AFC_North_2')).toEqual([1, 0, 0]);
    expect(s.get('AFC_North_2')!.headToHead.get('AFC_North_1')).toEqual([0, 1, 0]);
    // Beat a 0-1 team -> SOV 0; opponents 0-1, 0-0-1, 1-0 -> SOS (0 + 0.5 + 1) / 3
    expect(t.strengthOfVictory).toBe(0);
    expect(t.strengthOfSchedule).toBeCloseTo(0.5);
  });
});

describe('two-team tiebreakers', () => {
  it('uses head-to-head when the second-listed team won it', () => {
    const s = season([g('AFC_North_2', 'AFC_North_1', 20, 10)]);
    const [a, b] = [s.standings.get('AFC_North_1')!, s.standings.get('AFC_North_2')!];
    expect(breakDivisionTieTwo(s, a, b)).toBe('AFC_North_2');
    expect(breakWildCardTieTwo(s, a, b)).toBe('AFC_North_2');
  });

  it('falls to division record when head-to-head is split', () => {
    const s = season([
      g('AFC_North_1', 'AFC_North_2', 20, 10),
      g('AFC_North_2', 'AFC_North_1', 20, 10),
      g('AFC_North_1', 'AFC_North_3', 20, 10),
      g('AFC_North_2', 'NFC_North_1', 20, 10),
      g('AFC_North_4', 'AFC_North_2', 20, 10),
      g('NFC_North_2', 'AFC_North_1', 20, 10),
    ]);
    const [a, b] = [s.standings.get('AFC_North_1')!, s.standings.get('AFC_North_2')!];
    expect(a.winPct).toBe(b.winPct);
    expect(breakDivisionTieTwo(s, a, b)).toBe('AFC_North_1');
  });

  it('uses conference record first for wild cards when they did not meet', () => {
    // Both 1-1. North_1 is 1-0 against the AFC, East_1 is 0-1.
    const s = season([
      g('AFC_North_1', 'AFC_South_2', 20, 10),
      g('AFC_North_1', 'NFC_North_2', 10, 20),
      g('AFC_East_1', 'NFC_South_2', 20, 10),
      g('AFC_East_1', 'AFC_West_2', 10, 20),
    ]);
    const [a, b] = [s.standings.get('AFC_North_1')!, s.standings.get('AFC_East_1')!];
    expect(a.winPct).toBe(b.winPct);
    expect(a.conferencePct).toBe(1);
    expect(b.conferencePct).toBe(0);
    expect(breakWildCardTieTwo(s, a, b)).toBe('AFC_North_1');
  });
});

describe('playoff picture', () => {
  it('seeds 4 division winners then 3 wild cards per conference', () => {
    // Every team in a division beats the next-numbered team, so _1 wins each division.
    const games: DecidedGame[] = [];
    for (const t of TEAMS) {
      const n = Number(t.id.slice(-1));
      for (let m = n + 1; m <= 4; m++) games.push(g(t.id, t.id.slice(0, -1) + m, 20, 10));
    }
    // North_1 and South_1 lose a game, so West_1 and East_1 (still unbeaten) take seeds 1-2.
    games.push(g('NFC_West_4', 'AFC_North_1', 20, 10), g('NFC_West_3', 'AFC_South_1', 20, 10));
    // South_2 adds a win (3-1), the best record among non-winners.
    games.push(g('AFC_South_2', 'NFC_South_4', 20, 10));

    const s = season(games);
    const winners = determineDivisionWinners(s);
    expect(winners.get('AFC_North')).toBe('AFC_North_1');
    const seeds = seedConference(s, 'AFC', winners);
    expect(seeds).toHaveLength(7);
    expect(new Set(seeds.slice(0, 2))).toEqual(new Set(['AFC_West_1', 'AFC_East_1']));
    expect(seeds[4]).toBe('AFC_South_2');
    expect(new Set(seeds).size).toBe(7);
  });
});

describe('simulateSeason', () => {
  const teams = teamsSnapshot.teams as Team[];
  const games = scheduleSnapshot.games as Game[];

  it('returns probabilities that add up', () => {
    const r = simulateSeason(games, teams, { numSimulations: 300, seed: 7 });
    const stats = Object.values(r.team_stats);
    expect(stats).toHaveLength(32);
    const playoffSpots = stats.reduce((sum, x) => sum + x.playoff_probability, 0);
    const divisions = stats.reduce((sum, x) => sum + x.division_win_probability, 0);
    expect(playoffSpots).toBeCloseTo(14);
    expect(divisions).toBeCloseTo(8);
    for (const x of stats) {
      const seedSum = Object.values(x.seed_probabilities).reduce((a, b) => a + b, 0);
      expect(seedSum).toBeCloseTo(x.playoff_probability);
      expect(x.first_seed_probability).toBe(x.seed_probabilities[1]);
    }
  });

  it('is reproducible with a seed', () => {
    const a = simulateSeason(games, teams, { numSimulations: 100, seed: 42 });
    const b = simulateSeason(games, teams, { numSimulations: 100, seed: 42 });
    expect(a.team_stats).toEqual(b.team_stats);
  });

  it('keeps played results fixed', () => {
    const played = games.map((x) => ({ ...x, is_completed: true, home_score: x.home_score ?? 21, away_score: x.away_score ?? 20 }));
    const a = simulateSeason(played, teams, { numSimulations: 20, seed: 1 });
    for (const x of Object.values(a.team_stats)) expect([0, 1]).toContain(x.playoff_probability);
  });

  it('reports progress and can be cancelled', () => {
    const seen: number[] = [];
    simulateSeason(games, teams, { numSimulations: 200, seed: 1, onProgress: (p) => seen.push(p) });
    expect(seen[0]).toBe(0);
    expect(seen.at(-1)).toBe(100);
    expect(() => simulateSeason(games, teams, { numSimulations: 200, shouldCancel: () => true })).toThrow(/cancelled/);
  });
});

describe('poisson', () => {
  it('has roughly the requested mean', () => {
    const rand = createRandom(3);
    let total = 0;
    for (let i = 0; i < 5000; i++) total += poisson(24, rand);
    expect(total / 5000).toBeGreaterThan(23.3);
    expect(total / 5000).toBeLessThan(24.7);
  });
});
