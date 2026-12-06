import { describe, expect, it } from 'vitest';
import { calculateStandings } from './standings';
import { createRandom, poisson, simulateSeason } from './monteCarlo';
import { gameSwings, pathThresholds, provenStatuses, type PathsData } from './paths';
import {
  breakDivisionTieMulti,
  breakDivisionTieTwo,
  breakWildCardTieMulti,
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

describe('ties of three or more teams', () => {
  const [N1, N2, N3, N4] = [1, 2, 3, 4].map((n) => `AFC_North_${n}`);
  const [S1, E1, E2] = ['AFC_South_1', 'AFC_East_1', 'AFC_East_2'];
  const beat = (winner: string, loser: string) => g(winner, loser, 20, 10);
  const tied = (s: Season, ids: string[]) => {
    const group = ids.map((id) => s.standings.get(id)!);
    expect(new Set(group.map((x) => x.winPct)).size).toBe(1);
    return group;
  };

  it('ranks a division tie by record among the tied teams, without needing a sweep', () => {
    // Among the three: North_3 3-1, North_2 2-2, North_1 1-3. All finish 3-3.
    const s = season([
      beat(N3, N2), beat(N3, N2), beat(N2, N1), beat(N2, N1), beat(N1, N3), beat(N3, N1),
      beat(N1, 'NFC_North_1'), beat(N1, 'NFC_North_2'),
      beat(N2, 'NFC_North_1'), beat('NFC_North_2', N2),
      beat('NFC_North_1', N3), beat('NFC_North_2', N3),
    ]);
    expect(breakDivisionTieMulti(s, tied(s, [N1, N2, N3]))).toEqual([N3, N2, N1]);
    expect(determineDivisionWinners(s).get('AFC_North')).toBe(N3);
  });

  it('goes back to head-to-head once a division tie is down to two teams', () => {
    // 2 swept 1, 1 swept 3, 3 swept 2. North_3 drops out on division record (2-4 against 3-3).
    // North_1 has the better record in common games and in the conference, but North_2 swept it.
    const s = season([
      beat(N2, N1), beat(N2, N1), beat(N1, N3), beat(N1, N3), beat(N3, N2), beat(N3, N2),
      beat(N1, N4), beat(N4, N1), beat(N2, N4), beat(N4, N2), beat(N4, N3), beat(N4, N3),
      beat('AFC_South_1', N2), beat('AFC_South_2', N2),
      beat('NFC_South_1', N1), beat('NFC_South_2', N1),
      beat(N3, 'NFC_South_3'), beat('NFC_South_4', N3),
    ]);
    expect(breakDivisionTieMulti(s, tied(s, [N1, N2, N3]))).toEqual([N2, N1, N3]);
  });

  it('gives a wild card to the team that beat all the others, ahead of conference record', () => {
    // South_1 beat both. North_1 has the best conference record but lost to East_1 as well.
    const s = season([
      beat(S1, N1), beat(S1, E1), beat(E1, N1),
      beat(N1, 'AFC_West_1'), beat(N1, 'AFC_West_2'), beat(N1, 'AFC_West_3'),
      beat(E1, 'NFC_West_1'), beat(E1, 'NFC_West_2'), beat('AFC_West_4', E1),
      beat(S1, 'NFC_West_3'), beat('AFC_West_1', S1), beat('AFC_West_2', S1),
    ]);
    expect(breakWildCardTieMulti(s, tied(s, [N1, S1, E1]))).toEqual([S1, E1, N1]);
  });

  it('drops a team that lost to all the others, then uses conference record', () => {
    // North_1 has the best conference record but lost to both. South_1 and East_1 did not meet.
    const s = season([
      beat(S1, N1), beat(E1, N1),
      beat(N1, 'AFC_West_1'), beat(N1, 'AFC_West_2'), beat(N1, 'AFC_West_3'),
      beat(S1, 'AFC_West_4'), beat(S1, 'NFC_West_1'), beat('AFC_West_1', S1), beat('AFC_West_2', S1),
      beat(E1, 'NFC_West_2'), beat(E1, 'NFC_West_3'), beat('AFC_West_3', E1), beat('AFC_West_4', E1),
    ]);
    expect(breakWildCardTieMulti(s, tied(s, [N1, S1, E1]))).toEqual([S1, E1, N1]);
  });

  it('settles teams from one division first and compares only the best of each division', () => {
    // North_2 swept North_3, so North_3 waits behind it even with the best conference record.
    // East_2 beat North_2, so East_2 is first.
    const s = season([
      beat(N2, N3), beat(N2, N3), beat(N3, E2), beat(E2, N2),
      beat(N2, 'NFC_West_1'), beat('AFC_West_1', N2), beat('NFC_West_2', N2),
      beat(N3, 'AFC_West_2'), beat(N3, 'AFC_West_3'), beat('NFC_West_3', N3),
      beat(E2, 'NFC_West_4'), beat('NFC_West_1', E2),
    ]);
    const group = tied(s, [N2, N3, E2]);
    expect(group[1].conferencePct).toBeGreaterThan(group[0].conferencePct);
    expect(breakWildCardTieMulti(s, group)).toEqual([E2, N2, N3]);
    expect(breakWildCardTieMulti(s, [...group].reverse())).toEqual([E2, N2, N3]);
    // Two teams from one division use the division steps: the sweep beats conference record.
    expect(breakWildCardTieTwo(s, group[1], group[0])).toBe(N2);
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

  it('does not depend on the order teams are listed in', () => {
    const a = simulateSeason(games, teams, { numSimulations: 300, seed: 11 });
    const b = simulateSeason(games, [...teams].reverse(), { numSimulations: 300, seed: 11 });
    expect(b.team_stats).toEqual(a.team_stats);
    expect(b.paths).toEqual(a.paths);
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

describe('provenStatuses', () => {
  // Every team has played `played` games and has `left` to go; wins are given per team, the rest lose.
  const prove = (played: number, left: number, wins: Record<string, number>) => {
    const games: DecidedGame[] = [];
    for (const t of TEAMS) {
      const w = wins[t.id] ?? 0;
      // Opponents from outside the league, so one team's results do not touch another's.
      for (let i = 0; i < played; i++) games.push(i < w ? g(t.id, 'nobody', 20, 10) : g('nobody', t.id, 20, 10));
    }
    const outsider: Team = { ...TEAMS[0], id: 'nobody', conference: 'None', division: 'None' };
    const standings = calculateStandings(games, [...TEAMS, outsider]);
    return provenStatuses(TEAMS, standings, new Map(TEAMS.map((t) => [t.id, left])));
  };

  it('proves nothing while every team can still catch every other', () => {
    // The leader is 3 wins clear with 7 games left.
    for (const status of prove(10, 7, { AFC_North_1: 3 }).values()) {
      expect(status).toEqual({
        clinched: false,
        clinchedDivision: false,
        clinchedTopSeed: false,
        eliminated: false,
        noDivision: false,
        noTopSeed: false,
      });
    }
  });

  it('clinches a division only when no rival can match the leader', () => {
    // 10-0 with 2 left; rivals at 7-3 top out at 9 wins, one at 8-2 can still reach 10.
    const level = prove(10, 2, { AFC_North_1: 10, AFC_North_2: 8, AFC_North_3: 7 });
    expect(level.get('AFC_North_1')).toMatchObject({ clinchedDivision: false });
    const clear = prove(10, 2, { AFC_North_1: 10, AFC_North_2: 7, AFC_North_3: 7 });
    expect(clear.get('AFC_North_1')).toMatchObject({ clinched: true, clinchedDivision: true, eliminated: false });
  });

  it('clinches a wild card when fewer than three other non-winners can catch up', () => {
    // North_2 (8-2) can lose the division to North_1. Besides North_1, only the
    // South pair can reach 8 wins, and one of those two must win the South.
    const wins = { AFC_North_1: 9, AFC_North_2: 8, AFC_South_1: 6, AFC_South_2: 6 };
    expect(prove(10, 2, wins).get('AFC_North_2')).toMatchObject({ clinched: true, clinchedDivision: false, eliminated: false });
    // Add two more South teams within reach: now three non-winners can catch North_2.
    const crowded = prove(10, 2, { ...wins, AFC_South_3: 6, AFC_South_4: 6 });
    expect(crowded.get('AFC_North_2')).toMatchObject({ clinched: false });
  });

  it('settles the division and the first seed on their own terms', () => {
    // North_1 (10-0, 2 left) is out of reach of its division, but South_1 (9-1) can still match it.
    const wins = { AFC_North_1: 10, AFC_North_2: 7, AFC_South_1: 9 };
    const contested = prove(10, 2, wins);
    expect(contested.get('AFC_North_1')).toMatchObject({ clinchedDivision: true, clinchedTopSeed: false, noTopSeed: false });
    // North_2 tops out at 9 wins: no division title, so no first seed, but a wild card is open.
    expect(contested.get('AFC_North_2')).toMatchObject({ noDivision: true, noTopSeed: true, eliminated: false });
    // South_1 can still win its division and catch North_1.
    expect(contested.get('AFC_South_1')).toMatchObject({ noDivision: false, noTopSeed: false });
    // East_1 (0-10) can still win a weak division, but a team elsewhere is sure to finish above it.
    expect(contested.get('AFC_East_1')).toMatchObject({ noDivision: false, noTopSeed: true });

    // With South_1 a game further back, nobody can match North_1.
    const clear = prove(10, 2, { ...wins, AFC_South_1: 7 });
    expect(clear.get('AFC_North_1')).toMatchObject({ clinchedTopSeed: true });
    // Level on wins is a tie the records cannot call.
    const level = prove(10, 2, { ...wins, AFC_South_1: 8 });
    expect(level.get('AFC_North_1')).toMatchObject({ clinchedTopSeed: false });
  });

  it('eliminates a team only when the division and three wild cards are out of reach', () => {
    // North_4 (0-10, 2 left) tops out at 2 wins. North_1 already has 3.
    const wins: Record<string, number> = { AFC_North_1: 3 };
    expect(prove(10, 2, wins).get('AFC_North_4')).toMatchObject({ eliminated: false });
    // Two teams ahead in each of two other divisions: only two are sure to miss a division title.
    Object.assign(wins, { AFC_South_1: 3, AFC_South_2: 3, AFC_East_1: 3, AFC_East_2: 3 });
    expect(prove(10, 2, wins).get('AFC_North_4')).toMatchObject({ eliminated: false });
    // A third team ahead in the South makes three.
    wins.AFC_South_3 = 3;
    expect(prove(10, 2, wins).get('AFC_North_4')).toMatchObject({ eliminated: true });
    // Level on wins is not enough: North_4 could still win a tiebreaker.
    wins.AFC_North_1 = 2;
    expect(prove(10, 2, wins).get('AFC_North_4')).toMatchObject({ eliminated: false });
    // The other conference never counts.
    expect(prove(10, 2, wins).get('NFC_North_4')).toMatchObject({ eliminated: false });
  });
});

describe('paths', () => {
  const teams = teamsSnapshot.teams as Team[];
  const games = scheduleSnapshot.games as Game[];
  const rung = (playoffs: number, seasons: number) => ({ playoffs, seasons });

  it('finds the wins that always got in and the wins that never did', () => {
    const ladder = [rung(0, 100), rung(0, 400), rung(120, 900), rung(700, 900), rung(400, 400), rung(100, 100)];
    expect(pathThresholds(ladder)).toEqual({ winsToGetIn: 4, winsStillOut: 1 });
  });

  it('reports no threshold when winning out can miss or losing out can get in', () => {
    const ladder = [rung(3, 100), rung(50, 100), rung(99, 100)];
    expect(pathThresholds(ladder)).toEqual({ winsToGetIn: null, winsStillOut: null });
  });

  it('skips rungs with too few seasons to judge', () => {
    const ladder = [rung(0, 100), rung(1, 5), rung(50, 100), rung(4, 5), rung(100, 100)];
    expect(pathThresholds(ladder)).toEqual({ winsToGetIn: 4, winsStillOut: 0 });
  });

  it('counts every season once per ladder and once per game', () => {
    const n = 400;
    const { paths, team_stats } = simulateSeason(games, teams, { numSimulations: n, seed: 5 });
    expect(paths.games).toHaveLength(games.filter((x) => !x.is_completed).length);
    for (const count of paths.homeWins) expect(count).toBeLessThanOrEqual(n);

    for (const team of teams) {
      const path = paths.teams[team.id];
      expect(path.ladder).toHaveLength(path.remaining + 1);
      expect(path.wins + path.losses + path.ties + path.remaining).toBe(17);
      expect(path.playoffs).toBe(Math.round(team_stats[team.id].playoff_probability * n));
      // Only the first and last rungs get seasons on top of the main run.
      const middle = path.ladder.slice(1, -1);
      expect(middle.reduce((sum, x) => sum + x.seasons, 0)).toBeLessThanOrEqual(n);
      expect(path.ladder.reduce((sum, x) => sum + x.seasons, 0)).toBeGreaterThanOrEqual(n);
      for (const x of path.ladder) expect(x.playoffs).toBeLessThanOrEqual(x.seasons);
      path.playoffsWhenHomeWon.forEach((count, i) => {
        expect(count).toBeLessThanOrEqual(Math.min(path.playoffs, paths.homeWins[i]));
      });
    }
  });

  it('gives both ends of every ladder enough seasons to read', () => {
    const { paths } = simulateSeason(games, teams, { numSimulations: 200, seed: 5 });
    for (const path of Object.values(paths.teams)) {
      // Teams the records already settle get no extra seasons; their ladder is not read.
      if (path.status === 'clinched' || path.status === 'eliminated') continue;
      expect(path.ladder[0].seasons).toBeGreaterThanOrEqual(30);
      expect(path.ladder.at(-1)!.seasons).toBeGreaterThanOrEqual(30);
    }
  });

  it('settles every team once the season is over', () => {
    const played = games.map((x) => ({ ...x, is_completed: true, home_score: x.home_score ?? 21, away_score: x.away_score ?? 20 }));
    const { paths } = simulateSeason(played, teams, { numSimulations: 20, seed: 1 });
    const statuses = Object.values(paths.teams).map((x) => x.status);
    expect(statuses.filter((x) => x === 'clinched')).toHaveLength(14);
    expect(statuses.filter((x) => x === 'eliminated')).toHaveLength(18);
    const prizes = Object.values(paths.teams).map((x) => x.proven);
    expect(prizes.filter((x) => x.playoffs === 'clinched')).toHaveLength(14);
    expect(prizes.filter((x) => x.division === 'clinched')).toHaveLength(8);
    expect(prizes.filter((x) => x.topSeed === 'clinched')).toHaveLength(2);
    // Nothing is left open, and no team holds a prize without the one it depends on.
    for (const x of prizes) {
      expect([x.playoffs, x.division, x.topSeed]).not.toContain(null);
      if (x.topSeed === 'clinched') expect(x.division).toBe('clinched');
      if (x.division === 'clinched') expect(x.playoffs).toBe('clinched');
    }
  });

  it('measures how a game moves a team', () => {
    // Two seasons in three the home team won; the team made the playoffs in most of those.
    const open = { playoffs: null, division: null, topSeed: null };
    const paths: PathsData = {
      games: [{ id: 'g1', week: 13, home: 'A', away: 'B' }],
      homeWins: [6000],
      scenarios: {},
      teams: {
        A: { status: 'alive', proven: open, wins: 6, losses: 5, ties: 0, remaining: 1, playoffs: 5000, ladder: [], playoffsWhenHomeWon: [4500] },
        C: { status: 'alive', proven: open, wins: 6, losses: 5, ties: 0, remaining: 0, playoffs: 6000, ladder: [], playoffsWhenHomeWon: [3010] },
      },
    };
    const [own] = gameSwings(paths, 'A', 9000);
    expect(own).toMatchObject({ own: true, noticeable: true });
    expect(own.ifHomeWins).toBeCloseTo(0.75);
    expect(own.ifAwayWins).toBeCloseTo(500 / 3000);
    // 50.2% against 49.8% is noise at this sample size.
    const [other] = gameSwings(paths, 'C', 12000);
    expect(other).toMatchObject({ own: false, noticeable: false });
    expect(gameSwings(paths, 'missing', 9000)).toEqual([]);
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
