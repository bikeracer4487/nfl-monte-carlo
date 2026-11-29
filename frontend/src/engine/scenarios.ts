/**
 * This week's clinching and elimination scenarios, NFL style: "a win and a
 * Denver loss, or a win and a Chiefs loss".
 *
 * For one conference, every way this week's games can go is a combination:
 * bit i is set when the home team wins game i. Something marks the
 * combinations after which a team is in (or out), and `minimalScenarios`
 * boils the marked combinations down to the shortest lists of results that
 * guarantee it. Three things can do the marking:
 *
 * - the records alone (`recordScenarios`): safe, but late;
 * - every remaining season tried (`exhaustiveScenarios`): exact;
 * - the simulated seasons (`simulatedScenarios`): what happened, not proof.
 */

import type { ExhaustiveResult } from './exhaustive';
import { provenStatuses, type PathGame } from './paths';
import type { Team } from './types';

/** Results that together are enough. */
export interface Scenario {
  /** `game` is an index into the week's games. */
  results: { game: number; homeWins: boolean }[];
  /** Simulated scenarios only: seasons that went this way. */
  seasons?: number;
}

export interface ScenarioList {
  scenarios: Scenario[];
  /** Further ways left off the list to keep it short. */
  more: number;
}

export interface TeamScenarios {
  /** Proven: by the records, or by trying every season. */
  clinch: ScenarioList;
  eliminate: ScenarioList;
  /** Held in every simulated season that went that way. Empty when every season was tried. */
  likelyClinch: ScenarioList;
  likelyEliminate: ScenarioList;
  /** Every season tried: how many had the team in, and out, however unsettled ties fall. */
  exact?: { in: number; out: number };
}

export interface ConferenceScenarios {
  conference: string;
  /** The week the scenarios are for: the conference's next week with a game to play. */
  week: number;
  /** That week's open games involving the conference, in combination bit order. */
  games: PathGame[];
  method: 'records' | 'exhaustive';
  /** Every season tried: the games tried both ways, and the seasons that makes. */
  exact?: { games: number; seasons: number };
  teams: Record<string, TeamScenarios>;
}

/** More games than this in a week and no scenarios are worked out (3^n lists of results to check). */
export const MAX_WEEK_GAMES = 13;

/** A simulated scenario needs at least this many seasons behind it. */
export const MIN_SCENARIO_SEASONS = 200;

/**
 * With thousands of lists of results to check, some hold in every simulated
 * season by luck alone, most often a real scenario with a result or two
 * tacked on that has nothing to do with it. So every result in a list has to
 * earn its place: going by how often the list failed without that result, the
 * list's seasons should have held this many exceptions, and held none. The
 * chance of that by luck is about one in a million.
 */
const EXPECTED_EXCEPTIONS = 14;

const SHOWN_PROVEN = 8;
const SHOWN_LIKELY = 4;

const EMPTY: ScenarioList = { scenarios: [], more: 0 };

/**
 * The conference's next week with a game to play, and its open games that
 * week. Null when the conference has no games left.
 */
export function weekGames(open: PathGame[], teams: Team[], conference: string): { week: number; games: PathGame[] } | null {
  const members = new Set(teams.filter((t) => t.conference === conference).map((t) => t.id));
  const mine = open.filter((g) => members.has(g.home) || members.has(g.away));
  if (!mine.length) return null;
  const week = Math.min(...mine.map((g) => g.week));
  return { week, games: mine.filter((g) => g.week === week) };
}

// -----------------------------------------------------------------------------
// Lists of results
// -----------------------------------------------------------------------------

/**
 * Every list of results for n games, as a number in base 3: digit i is 0 for
 * an away win in game i, 1 for a home win and 2 for "either".
 */
class ResultLists {
  readonly games: number;
  readonly size: number;
  private readonly power: number[];
  /** The lowest game left as "either", or -1. */
  private readonly firstOpen: Int8Array;
  /** For a list with no "either": its combination. */
  private readonly combination: Int32Array;

  constructor(games: number) {
    this.games = games;
    this.power = Array.from({ length: games + 1 }, (_, i) => 3 ** i);
    this.size = this.power[games];
    this.firstOpen = new Int8Array(this.size).fill(-1);
    this.combination = new Int32Array(this.size);
    for (let code = 0; code < this.size; code++) {
      let rest = code;
      let bits = 0;
      for (let i = 0; i < games; i++) {
        const digit = rest % 3;
        rest = (rest - digit) / 3;
        if (digit === 2) {
          this.firstOpen[code] = i;
          break;
        }
        bits |= digit << i;
      }
      this.combination[code] = bits;
    }
  }

  digit(code: number, game: number): number {
    return Math.floor(code / this.power[game]) % 3;
  }

  /** The same list with one game's result dropped. */
  without(code: number, game: number): number {
    return code + (2 - this.digit(code, game)) * this.power[game];
  }

  /** Add up a per-combination count over every combination each list allows. */
  sum(perCombination: ArrayLike<number>): Float64Array {
    const total = new Float64Array(this.size);
    for (let code = 0; code < this.size; code++) {
      const open = this.firstOpen[code];
      total[code] =
        open < 0
          ? perCombination[this.combination[code]]
          : total[code - 2 * this.power[open]] + total[code - this.power[open]];
    }
    return total;
  }

  results(code: number): Scenario['results'] {
    const results: Scenario['results'] = [];
    for (let game = 0; game < this.games; game++) {
      const digit = this.digit(code, game);
      if (digit !== 2) results.push({ game, homeWins: digit === 1 });
    }
    return results;
  }

  /** Call `visit` with every combination the list allows. */
  eachCombination(code: number, visit: (combination: number) => void) {
    const open: number[] = [];
    let fixed = 0;
    for (let game = 0; game < this.games; game++) {
      const digit = this.digit(code, game);
      if (digit === 2) open.push(game);
      else fixed |= digit << game;
    }
    for (let pick = 0; pick < 1 << open.length; pick++) {
      let combination = fixed;
      for (let j = 0; j < open.length; j++) if (pick & (1 << j)) combination |= 1 << open[j];
      visit(combination);
    }
  }
}

const tables = new Map<number, ResultLists>();
const tableFor = (games: number) => {
  let table = tables.get(games);
  if (!table) {
    table = new ResultLists(games);
    tables.set(games, table);
  }
  return table;
};

/**
 * The shortest lists of results after which something always holds.
 *
 * @param hits Per combination: how often it held
 * @param totals Per list of results: how often it could have held
 * @param sampled The counts are simulated seasons, not every case: see `SAMPLED`
 * @returns Lists with the fewest results first; none is a longer version of another
 */
function minimalLists(table: ResultLists, hits: ArrayLike<number>, totals: Float64Array, sampled = false): number[] {
  const hitSums = table.sum(hits);
  const holds = (code: number) =>
    totals[code] > 0 && hitSums[code] === totals[code] && (!sampled || totals[code] >= MIN_SCENARIO_SEASONS);

  const found: { code: number; length: number }[] = [];
  for (let code = 0; code < table.size; code++) {
    if (!holds(code)) continue;
    let length = 0;
    let keep = true;
    for (let game = 0; game < table.games && keep; game++) {
      if (table.digit(code, game) === 2) continue;
      length++;
      const shorter = table.without(code, game);
      if (holds(shorter)) keep = false;
      else if (sampled) {
        // Without this result there were exceptions. Would this list's seasons
        // have held enough of them, at that rate, for none to be a finding?
        const exceptions = totals[shorter] - hitSums[shorter];
        if ((totals[code] * exceptions) / totals[shorter] < EXPECTED_EXCEPTIONS) keep = false;
      }
    }
    if (keep) found.push({ code, length });
  }
  // Fewest results first, then by the games involved in schedule order.
  const gamesOf = (code: number) => table.results(code).map((r) => r.game * 2 + (r.homeWins ? 0 : 1));
  const byGames = (a: number, b: number) => {
    const [x, y] = [gamesOf(a), gamesOf(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  };
  return found.sort((a, b) => a.length - b.length || byGames(a.code, b.code)).map((x) => x.code);
}

/** Drop lists that add no combination to the ones before them, then cut to `shown`. */
function toScenarioList(table: ResultLists, codes: number[], shown: number, seasons?: Float64Array): ScenarioList {
  // Holding whatever happens this week is a settled team, not a scenario.
  if (codes[0] === table.size - 1) return EMPTY;
  const covered = new Uint8Array(1 << table.games);
  const kept: number[] = [];
  for (const code of codes) {
    let adds = false;
    table.eachCombination(code, (combination) => {
      if (!covered[combination]) {
        covered[combination] = 1;
        adds = true;
      }
    });
    if (adds) kept.push(code);
  }
  return {
    scenarios: kept.slice(0, shown).map((code) => ({
      results: table.results(code),
      ...(seasons ? { seasons: seasons[code] } : {}),
    })),
    more: Math.max(0, kept.length - shown),
  };
}

// -----------------------------------------------------------------------------
// Proof from the records
// -----------------------------------------------------------------------------

export interface TeamRecord {
  wins: number;
  losses: number;
  ties: number;
}

/**
 * Scenarios the records prove: after these results the team has clinched, or
 * is eliminated, whatever happens in every later game.
 *
 * @param records Current record per team id
 * @param remaining Games left per team id, this week's included
 * @param games This week's open games involving the conference
 */
export function recordScenarios(
  teams: Team[],
  conference: string,
  records: Map<string, TeamRecord>,
  remaining: Map<string, number>,
  games: PathGame[]
): Record<string, Pick<TeamScenarios, 'clinch' | 'eliminate'>> {
  const members = teams.filter((t) => t.conference === conference);
  const result: Record<string, Pick<TeamScenarios, 'clinch' | 'eliminate'>> = {};
  for (const t of members) result[t.id] = { clinch: EMPTY, eliminate: EMPTY };
  if (!games.length || games.length > MAX_WEEK_GAMES) return result;

  const combinations = 1 << games.length;
  const clinched = new Map(members.map((t) => [t.id, new Uint8Array(combinations)]));
  const eliminated = new Map(members.map((t) => [t.id, new Uint8Array(combinations)]));

  const left = new Map(remaining);
  for (const g of games) {
    for (const id of [g.home, g.away]) left.set(id, (left.get(id) ?? 1) - 1);
  }
  for (let combination = 0; combination < combinations; combination++) {
    const after = new Map<string, TeamRecord>();
    for (const [id, r] of records) after.set(id, { ...r });
    games.forEach((g, i) => {
      const homeWins = (combination >> i) & 1;
      const [winner, loser] = homeWins ? [g.home, g.away] : [g.away, g.home];
      const [w, l] = [after.get(winner), after.get(loser)];
      if (w) w.wins++;
      if (l) l.losses++;
    });
    const proven = provenStatuses(teams, after, left);
    for (const t of members) {
      const status = proven.get(t.id)!;
      if (status.clinched) clinched.get(t.id)![combination] = 1;
      if (status.eliminated) eliminated.get(t.id)![combination] = 1;
    }
  }

  const table = tableFor(games.length);
  const totals = table.sum(new Uint8Array(combinations).fill(1));
  for (const t of members) {
    result[t.id] = {
      clinch: toScenarioList(table, minimalLists(table, clinched.get(t.id)!, totals), SHOWN_PROVEN),
      eliminate: toScenarioList(table, minimalLists(table, eliminated.get(t.id)!, totals), SHOWN_PROVEN),
    };
  }
  return result;
}

// -----------------------------------------------------------------------------
// The simulated seasons
// -----------------------------------------------------------------------------


/**
 * Scenarios that held in every simulated season: after these results the
 * team always made the playoffs, or always missed.
 *
 * @param seasons Per combination of this week's results: simulated seasons
 * @param playoffs Per team id, per combination: seasons that made the playoffs
 * @param skip Per team id: proven scenarios, which are not repeated here
 */
export function simulatedScenarios(
  games: PathGame[],
  seasons: ArrayLike<number>,
  playoffs: Map<string, ArrayLike<number>>,
  skip: Record<string, Pick<TeamScenarios, 'clinch' | 'eliminate'>> = {}
): Record<string, Pick<TeamScenarios, 'likelyClinch' | 'likelyEliminate'>> {
  const result: Record<string, Pick<TeamScenarios, 'likelyClinch' | 'likelyEliminate'>> = {};
  for (const id of playoffs.keys()) result[id] = { likelyClinch: EMPTY, likelyEliminate: EMPTY };
  if (!games.length || games.length > MAX_WEEK_GAMES) return result;

  const table = tableFor(games.length);
  const totals = table.sum(seasons);
  const all = totals[table.size - 1];
  if (!all) return result;

  const sameResults = (a: Scenario, b: Scenario) =>
    a.results.length === b.results.length &&
    a.results.every((r, i) => r.game === b.results[i].game && r.homeWins === b.results[i].homeWins);
  const fresh = (list: ScenarioList, proven?: ScenarioList): ScenarioList => {
    if (!proven?.scenarios.length) return list;
    return { ...list, scenarios: list.scenarios.filter((s) => !proven.scenarios.some((p) => sameResults(s, p))) };
  };

  for (const [id, made] of playoffs) {
    const madeRate = table.sum(made)[table.size - 1] / all;
    // A team that always or never made it has nothing that depends on this week.
    if (madeRate === 0 || madeRate === 1) continue;
    const missed = Float64Array.from(seasons, (n, i) => n - made[i]);

    result[id] = {
      likelyClinch: fresh(
        toScenarioList(table, minimalLists(table, made, totals, true), SHOWN_LIKELY, totals),
        skip[id]?.clinch
      ),
      likelyEliminate: fresh(
        toScenarioList(table, minimalLists(table, missed, totals, true), SHOWN_LIKELY, totals),
        skip[id]?.eliminate
      ),
    };
  }
  return result;
}

// -----------------------------------------------------------------------------
// Every season tried
// -----------------------------------------------------------------------------

/** Exact scenarios from `enumerateConference`, whose first `games.length` open games are this week's. */
export function exhaustiveScenarios(
  conference: string,
  week: number,
  games: PathGame[],
  openGames: number,
  counts: ExhaustiveResult
): ConferenceScenarios {
  const teams: Record<string, TeamScenarios> = {};
  const usable = games.length <= MAX_WEEK_GAMES;
  const table = usable ? tableFor(games.length) : null;
  const totals = table?.sum(new Float64Array(1 << games.length).fill(counts.seasonsPerCombination));

  counts.teamIds.forEach((id, t) => {
    const settled = counts.sureIn[t] === counts.seasons || counts.sureOut[t] === counts.seasons;
    const list = (hits: Uint32Array) =>
      table && totals && !settled ? toScenarioList(table, minimalLists(table, hits, totals), SHOWN_PROVEN) : EMPTY;
    teams[id] = {
      clinch: list(counts.weekSureIn[t]),
      eliminate: list(counts.weekSureOut[t]),
      likelyClinch: EMPTY,
      likelyEliminate: EMPTY,
      exact: { in: counts.sureIn[t], out: counts.sureOut[t] },
    };
  });

  return {
    conference,
    week,
    games,
    method: 'exhaustive',
    exact: { games: openGames, seasons: counts.seasons },
    teams,
  };
}
