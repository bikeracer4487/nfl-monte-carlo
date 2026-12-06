import { describe, expect, it } from 'vitest';
import { addCounts, enumerateConference, planExhaustive, type ExhaustiveResult } from './exhaustive';
import { exhaustiveScenarios, recordScenarios, simulatedScenarios, weekGames, type TeamRecord } from './scenarios';
import { calculateStandings } from './standings';
import { determineDivisionWinners, determineWildCards, type Season } from './tiebreakers';
import { toDecided, type DecidedGame, type Game, type Team } from './types';
import type { PathGame } from './paths';
import teamsSnapshot from '../data/teams.json';
import scheduleSnapshot from '../data/schedule.json';

const teams = teamsSnapshot.teams as Team[];
const conferenceOf = new Map(teams.map((t) => [t.id, t.conference]));

// A made-up season on the real schedule. Only who plays whom, and in which
// week, comes from the snapshot: every result is made up, so these tests do
// not change when the snapshot gets new scores. The team earlier in id order
// wins three games in four, which leaves some teams far enough behind to be
// eliminated with games still to play.
const schedule = [...(scheduleSnapshot.games as Game[])].sort((a, b) => a.id.localeCompare(b.id));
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
const playedThrough = (lastWeek: number, keepOpen: Set<string> = new Set()): Game[] =>
  schedule.map((g) => {
    const base = { ...g, is_overridden: false, override_home_score: null, override_away_score: null };
    if (g.week > lastWeek || keepOpen.has(g.id)) {
      return { ...base, is_completed: false, home_score: null, away_score: null };
    }
    const homeWins = madeUpHomeWin.get(g.id)!;
    return { ...base, is_completed: true, home_score: homeWins ? 24 : 17, away_score: homeWins ? 17 : 24 };
  });

const split = (games: Game[]) => {
  const decided: DecidedGame[] = [];
  const open: PathGame[] = [];
  for (const g of games) {
    const d = toDecided(g);
    if (d) decided.push(d);
    else open.push({ id: g.id, week: g.week, home: g.home_team_id, away: g.away_team_id });
  }
  return { decided, open };
};

const involves = (conference: string) => (g: PathGame) =>
  conferenceOf.get(g.home) === conference || conferenceOf.get(g.away) === conference;

/**
 * The slow way: build each season from scratch and run the whole playoff
 * picture, following every way the unsettled ties can fall.
 */
function bruteForce(decided: DecidedGame[], open: PathGame[], conference: string) {
  const members = teams.filter((t) => t.conference === conference).map((t) => t.id);
  const sureIn = new Map(members.map((id) => [id, 0]));
  const sureOut = new Map(members.map((id) => [id, 0]));
  for (let bits = 0; bits < 2 ** open.length; bits++) {
    const games = decided.concat(
      open.map((g, i) => ({ home: g.home, away: g.away, homeScore: (bits >> i) & 1, awayScore: 1 - ((bits >> i) & 1) }))
    );
    const choices: number[] = [];
    const sizes: number[] = [];
    let depth = 0;
    const season: Season = {
      games,
      teams,
      teamById: new Map(teams.map((t) => [t.id, t])),
      standings: calculateStandings(games, teams),
      random: () => 0,
      undecided: (ids) => {
        if (depth === choices.length) {
          choices.push(0);
          sizes.push(ids.length);
        }
        return ids[choices[depth++]];
      },
    };
    const timesIn = new Map(members.map((id) => [id, 0]));
    let outcomes = 0;
    for (;;) {
      depth = 0;
      const winners = new Set(determineDivisionWinners(season).values());
      const field = [...winners, ...determineWildCards(season, conference, winners)];
      for (const id of field) if (timesIn.has(id)) timesIn.set(id, timesIn.get(id)! + 1);
      outcomes++;
      while (choices.length && choices.at(-1) === sizes.at(-1)! - 1) {
        choices.pop();
        sizes.pop();
      }
      if (!choices.length) break;
      choices[choices.length - 1]++;
    }
    for (const id of members) {
      if (timesIn.get(id) === outcomes) sureIn.set(id, sureIn.get(id)! + 1);
      else if (timesIn.get(id) === 0) sureOut.set(id, sureOut.get(id)! + 1);
    }
  }
  return { sureIn, sureOut };
}

describe('enumerateConference', () => {
  // Week 18 plus three week 17 games per conference: 11 games, 2,048 seasons.
  const sixFromWeek17 = new Set(schedule.filter((g) => g.week === 17).slice(0, 6).map((g) => g.id));
  const games = playedThrough(17, sixFromWeek17);
  const { decided, open } = split(games);

  it.each(['AFC', 'NFC'])('matches the playoff picture built from scratch for every season (%s)', (conference) => {
    const mine = open.filter(involves(conference));
    expect(mine.length).toBeGreaterThanOrEqual(9);
    const counts = enumerateConference(decided, mine, teams, conference, { weekGames: 0 });
    const expected = bruteForce(decided, mine, conference);
    expect(counts.seasons).toBe(2 ** mine.length);
    counts.teamIds.forEach((id, t) => {
      expect([id, counts.sureIn[t], counts.sureOut[t]]).toEqual([id, expected.sureIn.get(id), expected.sureOut.get(id)]);
    });
    // Seven teams get in; a season with a tie only points could break leaves some of them unsettled.
    expect(counts.sureIn.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(7 * counts.seasons);
    expect(counts.sureOut.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(9 * counts.seasons);
  });

  it('adds up to the same counts when the seasons are tried in parts', () => {
    const mine = open.filter(involves('AFC'));
    const options = { weekGames: 4 };
    const whole = enumerateConference(decided, mine, teams, 'AFC', options);
    let sum: ExhaustiveResult | null = null;
    for (let results = 0; results < 8; results++) {
      const part = enumerateConference(decided, mine, teams, 'AFC', { ...options, fixed: { games: 3, results } });
      expect(part.seasons).toBe(whole.seasons / 8);
      sum = sum ? addCounts(sum, part) : part;
    }
    expect(sum).toEqual(whole);
    // Each combination of this week's results has the same number of seasons behind it.
    expect(whole.seasonsPerCombination).toBe(whole.seasons / 16);
    whole.weekSureIn.forEach((perCombination, t) => {
      expect(perCombination.reduce((a, b) => a + b, 0)).toBe(whole.sureIn[t]);
      for (const n of perCombination) expect(n).toBeLessThanOrEqual(whole.seasonsPerCombination);
    });
  });

  it('gets the same answer after leaving out games between eliminated teams', () => {
    for (const conference of ['AFC', 'NFC']) {
      const plan = planExhaustive(games, teams, conference)!;
      const mine = open.filter(involves(conference));
      expect(plan.skipped).toBe(mine.length - plan.open.length);
      expect(plan.open.slice(0, plan.weekGames).every((g) => g.week === plan.week)).toBe(true);
      const full = enumerateConference(decided, mine, teams, conference, { weekGames: 0 });
      const planned = enumerateConference(plan.decided, plan.open, teams, conference, { weekGames: plan.weekGames });
      const scale = 2 ** plan.skipped;
      expect(planned.sureIn.map((n) => n * scale)).toEqual(full.sureIn);
      expect(planned.sureOut.map((n) => n * scale)).toEqual(full.sureOut);
    }
    // The made-up season has eliminated teams still playing each other.
    expect(planExhaustive(games, teams, 'AFC')!.skipped + planExhaustive(games, teams, 'NFC')!.skipped).toBeGreaterThan(0);
  });

  it('has nothing to try once a conference is done', () => {
    expect(planExhaustive(playedThrough(18), teams, 'AFC')).toBeNull();
  });
});

describe('scenarios', () => {
  const game = (id: string, home: string, away: string): PathGame => ({ id, week: 17, home, away });

  it('picks the next week that has a game for the conference', () => {
    const open = split(playedThrough(11)).open;
    const next = weekGames(open, teams, 'AFC')!;
    expect(next.week).toBe(12);
    expect(next.games.every((g) => g.week === 12 && involves('AFC')(g))).toBe(true);
    expect(weekGames([], teams, 'AFC')).toBeNull();
  });

  it('boils the combinations down to the shortest lists of results', () => {
    // Three games this week, four seasons behind each combination.
    // A is in when game 0 goes to the home team and either game 1 goes away or game 2 goes home.
    // B is in whatever happens. C is out whenever game 0 goes to the away team.
    const combinations = [0, 1, 2, 3, 4, 5, 6, 7];
    const bit = (c: number, i: number) => (c >> i) & 1;
    const mark = (holds: (c: number) => boolean) => Uint32Array.from(combinations, (c) => (holds(c) ? 4 : 0));
    const counts: ExhaustiveResult = {
      seasons: 32,
      seasonsPerCombination: 4,
      teamIds: ['A', 'B', 'C'],
      sureIn: [12, 32, 0],
      sureOut: [0, 0, 16],
      weekSureIn: [mark((c) => !!bit(c, 0) && (!bit(c, 1) || !!bit(c, 2))), mark(() => true), mark(() => false)],
      weekSureOut: [mark(() => false), mark(() => false), mark((c) => !bit(c, 0))],
    };
    const games = [game('g0', 'A', 'X'), game('g1', 'Y', 'Z'), game('g2', 'C', 'W')];
    const result = exhaustiveScenarios('AFC', 17, games, 5, counts);

    expect(result).toMatchObject({ method: 'exhaustive', week: 17, exact: { games: 5, seasons: 32 } });
    expect(result.teams.A.clinch).toEqual({
      scenarios: [
        { results: [{ game: 0, homeWins: true }, { game: 1, homeWins: false }] },
        { results: [{ game: 0, homeWins: true }, { game: 2, homeWins: true }] },
      ],
      more: 0,
    });
    expect(result.teams.A.eliminate.scenarios).toEqual([]);
    expect(result.teams.A.exact).toEqual({ in: 12, out: 0 });
    // Already in: nothing to list.
    expect(result.teams.B.clinch.scenarios).toEqual([]);
    expect(result.teams.C.eliminate.scenarios).toEqual([{ results: [{ game: 0, homeWins: false }] }]);
  });

  it('finds what the records prove after each way the week can go', () => {
    // Ten games played, two left, one of them this week. North_1 has 8 wins. Seven teams with
    // 7 wins can still match it: one in its division and two in each other division, so three
    // of them could take the wild cards. A North_1 win puts it out of reach of any of them that
    // loses this week, and one such loss leaves too few.
    const ids = ['AFC', 'NFC'].flatMap((c) => ['North', 'South', 'East', 'West'].flatMap((d) => [1, 2, 3, 4].map((n) => `${c}_${d}_${n}`)));
    const made: Team[] = ids.map((id) => {
      const [conference, division] = id.split('_');
      return { id, abbreviation: id, name: id, display_name: id, location: '', conference, division };
    });
    const wins: Record<string, number> = { AFC_North_1: 8, AFC_North_2: 7 };
    for (const d of ['South', 'East', 'West']) for (const n of [1, 2]) wins[`AFC_${d}_${n}`] = 7;
    const records = new Map<string, TeamRecord>(ids.map((id) => [id, { wins: wins[id] ?? 0, losses: 10 - (wins[id] ?? 0), ties: 0 }]));
    const remaining = new Map(ids.map((id) => [id, 2]));
    const week = [
      game('g0', 'AFC_North_1', 'NFC_North_1'),
      game('g1', 'AFC_South_1', 'NFC_North_2'),
      game('g2', 'NFC_North_3', 'AFC_East_1'),
      game('g3', 'AFC_West_1', 'NFC_North_4'),
    ];
    const result = recordScenarios(made, 'AFC', records, remaining, week);

    expect(result.AFC_North_1.clinch).toEqual({
      scenarios: [
        { results: [{ game: 0, homeWins: true }, { game: 1, homeWins: false }] },
        { results: [{ game: 0, homeWins: true }, { game: 2, homeWins: true }] },
        { results: [{ game: 0, homeWins: true }, { game: 3, homeWins: false }] },
      ],
      more: 0,
    });
    expect(result.AFC_North_1.eliminate.scenarios).toEqual([]);
    // Already eliminated whatever happens: a settled team has no scenarios.
    expect(result.AFC_North_4).toEqual({ clinch: { scenarios: [], more: 0 }, eliminate: { scenarios: [], more: 0 } });
    expect(Object.keys(result)).toHaveLength(16);
  });

  it('lists what every simulated season agreed on, but not what luck alone explains', () => {
    const week = [game('g0', 'A', 'X'), game('g1', 'Y', 'Z')];
    const seasons = [1000, 1000, 1000, 1000];
    const playoffs = new Map<string, number[]>([
      // In every season the home team won game 0, half of the others.
      ['A', [500, 1000, 500, 1000]],
      // Missed 2 seasons in 4,000. That none came with a home win in game 1 is luck.
      ['B', [999, 999, 1000, 1000]],
      // Never in.
      ['C', [0, 0, 0, 0]],
    ]);
    const result = simulatedScenarios(week, seasons, playoffs);
    expect(result.A.likelyClinch).toEqual({ scenarios: [{ results: [{ game: 0, homeWins: true }], seasons: 2000 }], more: 0 });
    expect(result.A.likelyEliminate.scenarios).toEqual([]);
    expect(result.B.likelyClinch.scenarios).toEqual([]);
    expect(result.C.likelyEliminate.scenarios).toEqual([]);

    // A proven scenario is not repeated as a simulated one.
    const proven = { A: { clinch: { scenarios: [{ results: [{ game: 0, homeWins: true }] }], more: 0 }, eliminate: { scenarios: [], more: 0 } } };
    expect(simulatedScenarios(week, seasons, playoffs, proven).A.likelyClinch.scenarios).toEqual([]);
  });
});
