/**
 * NFL tiebreakers for division winners, wild cards and playoff seeding.
 *
 * Ties of any size go through the NFL procedure, one step at a time. Whenever
 * a step drops some clubs but leaves more than one, the clubs that are left
 * start again at step 1. Net touchdowns is the only step skipped (the data has
 * no touchdowns), so a tie that survives every other step goes to a coin toss.
 *
 * Reference: https://www.nfl.com/standings/tie-breaking-procedures
 */

import {
  CONFERENCES,
  DIVISIONS,
  recordPct,
  type DecidedGame,
  type Record3,
  type StandingsMap,
  type Team,
  type TeamStanding,
} from './types';

/** Everything a tiebreaker needs about one simulated (or real) season. */
export interface Season {
  games: DecidedGame[];
  teams: Team[];
  teamById: Map<string, Team>;
  standings: StandingsMap;
  /** Uniform [0, 1) random numbers, for coin tosses. */
  random: () => number;
  /**
   * For seasons where only wins and losses are known. When set, a tie uses
   * only the steps that wins and losses settle (head-to-head, division and
   * conference record, common games), and a tie those steps leave is handed
   * to this function, which names the winner, instead of going on to strength
   * of victory, points and a coin toss.
   */
  undecided?: (ids: string[]) => string;
}

/**
 * One tiebreaker step: takes the clubs still tied and returns the ones that
 * stay alive. Returning every club means the step did not separate them.
 */
type Step = (s: Season, ids: string[]) => string[];

const byPctDesc = (a: TeamStanding, b: TeamStanding) => b.winPct - a.winPct;

// Percentages are sums of fractions added in different orders, so two values
// that are equal on paper can differ in the last bits.
const EPSILON = 1e-9;

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/** The clubs with the best value (highest, or lowest when lowerWins). */
function keepBest(ids: string[], value: (id: string) => number, lowerWins = false): string[] {
  const values = ids.map(value);
  let best = values[0];
  for (const v of values) if (lowerWins ? v < best : v > best) best = v;
  return ids.filter((_, i) => Math.abs(values[i] - best) < EPSILON);
}

const standing = (s: Season, id: string): TeamStanding => s.standings.get(id)!;

const h2hRecord = (s: Season, team: string, opponent: string): Record3 =>
  s.standings.get(team)?.headToHead.get(opponent) ?? [0, 0, 0];

/** A club's combined record against a set of opponents. */
function recordAgainst(s: Season, team: string, opponents: Iterable<string>): Record3 {
  const total: Record3 = [0, 0, 0];
  for (const opp of opponents) {
    if (opp === team) continue;
    const [w, l, t] = h2hRecord(s, team, opp);
    total[0] += w;
    total[1] += l;
    total[2] += t;
  }
  return total;
}

/** Opponents every tied club has played. The tied clubs themselves never count. */
function commonOpponents(s: Season, ids: string[]): string[] {
  const [first, ...rest] = ids.map((id) => standing(s, id).headToHead);
  return [...first.keys()].filter((opp) => rest.every((played) => played.has(opp)));
}

/** Net points for a club over the games that pass the filter. */
function netPointsIn(s: Season, team: string, counts: (opponent: string) => boolean): number {
  let net = 0;
  for (const g of s.games) {
    if (g.homeScore == null || g.awayScore == null) continue;
    if (g.home === team && counts(g.away)) net += g.homeScore - g.awayScore;
    else if (g.away === team && counts(g.home)) net += g.awayScore - g.homeScore;
  }
  return net;
}

/**
 * Rank in points scored plus rank in points allowed (lower is better). Clubs
 * level on points share a rank.
 */
function combinedRanking(s: Season, team: string, conferenceOnly: boolean): number {
  const conference = s.teamById.get(team)?.conference;
  const me = standing(s, team);
  let rank = 2;
  for (const t of s.teams) {
    if (conferenceOnly && t.conference !== conference) continue;
    const other = s.standings.get(t.id);
    if (!other) continue;
    if (other.pointsFor > me.pointsFor) rank++;
    if (other.pointsAgainst < me.pointsAgainst) rank++;
  }
  return rank;
}

const coinToss = (s: Season, ids: string[]): string => ids[Math.floor(s.random() * ids.length)];

// -----------------------------------------------------------------------------
// Steps
// -----------------------------------------------------------------------------

const pctOf = (rec: Record3) => recordPct(rec[0], rec[1], rec[2]);

const byDivisionRecord: Step = (s, ids) => keepBest(ids, (id) => standing(s, id).divisionPct);
const byConferenceRecord: Step = (s, ids) => keepBest(ids, (id) => standing(s, id).conferencePct);
const byStrengthOfVictory: Step = (s, ids) => keepBest(ids, (id) => standing(s, id).strengthOfVictory);
const byStrengthOfSchedule: Step = (s, ids) => keepBest(ids, (id) => standing(s, id).strengthOfSchedule);
const byConferenceRanking: Step = (s, ids) => keepBest(ids, (id) => combinedRanking(s, id, true), true);
const byLeagueRanking: Step = (s, ids) => keepBest(ids, (id) => combinedRanking(s, id, false), true);
const byNetPoints: Step = (s, ids) => keepBest(ids, (id) => standing(s, id).netPoints);

/** Division step 1: best record in the games among the tied clubs. */
const byHeadToHeadRecord: Step = (s, ids) => keepBest(ids, (id) => pctOf(recordAgainst(s, id, ids)));

/**
 * Wild card head-to-head. Two clubs: the better record between them, if they
 * played. Three or more: only a sweep counts, where one club beat every other
 * (it wins) or lost to every other (it drops out).
 */
const byHeadToHeadSweep: Step = (s, ids) => {
  if (ids.length === 2) {
    const [w, l, t] = h2hRecord(s, ids[0], ids[1]);
    return w + l + t === 0 ? ids : byHeadToHeadRecord(s, ids);
  }
  const against = (id: string, test: (rec: Record3) => boolean) =>
    ids.every((opp) => opp === id || test(h2hRecord(s, id, opp)));
  const sweeper = ids.find((id) => against(id, ([w, l]) => w > 0 && l === 0));
  if (sweeper) return [sweeper];
  const swept = ids.find((id) => against(id, ([w, l]) => l > 0 && w === 0));
  return swept ? ids.filter((id) => id !== swept) : ids;
};

/** Best record against common opponents. Wild cards need four such games per club. */
const byCommonGames =
  (minimumGames: number): Step =>
  (s, ids) => {
    const common = commonOpponents(s, ids);
    const records = new Map(ids.map((id) => [id, recordAgainst(s, id, common)]));
    for (const [w, l, t] of records.values()) if (w + l + t < minimumGames) return ids;
    return keepBest(ids, (id) => pctOf(records.get(id)!));
  };

const byNetPointsInCommonGames: Step = (s, ids) => {
  const common = new Set(commonOpponents(s, ids));
  if (!common.size) return ids;
  return keepBest(ids, (id) => netPointsIn(s, id, (opp) => common.has(opp)));
};

const byNetPointsInConferenceGames: Step = (s, ids) =>
  keepBest(ids, (id) => {
    const conference = s.teamById.get(id)?.conference;
    return netPointsIn(s, id, (opp) => s.teamById.get(opp)?.conference === conference);
  });

/** Clubs from the same division (NFL steps 1-10; 11 is net touchdowns). */
const DIVISION_STEPS: Step[] = [
  byHeadToHeadRecord,
  byDivisionRecord,
  byCommonGames(1),
  byConferenceRecord,
  byStrengthOfVictory,
  byStrengthOfSchedule,
  byConferenceRanking,
  byLeagueRanking,
  byNetPointsInCommonGames,
  byNetPoints,
];

/** The division steps that need only wins and losses. */
const DIVISION_RECORD_STEPS = DIVISION_STEPS.slice(0, 4);

/** Clubs from different divisions, one per division (NFL steps 2-10 for three or more clubs). */
const WILD_CARD_STEPS: Step[] = [
  byHeadToHeadSweep,
  byConferenceRecord,
  byCommonGames(4),
  byStrengthOfVictory,
  byStrengthOfSchedule,
  byConferenceRanking,
  byLeagueRanking,
  byNetPointsInConferenceGames,
  byNetPoints,
];

/** The wild card steps that need only wins and losses. */
const WILD_CARD_RECORD_STEPS = WILD_CARD_STEPS.slice(0, 3);

/**
 * The one club that wins a tie. Each time a step drops clubs, the rest go back
 * to step 1; if no step separates them, a coin toss decides.
 */
function breakTie(s: Season, ids: string[], kind: 'division' | 'wildCard'): string {
  const steps =
    kind === 'division'
      ? s.undecided ? DIVISION_RECORD_STEPS : DIVISION_STEPS
      : s.undecided ? WILD_CARD_RECORD_STEPS : WILD_CARD_STEPS;
  let tied = ids;
  restart: while (tied.length > 1) {
    for (const step of steps) {
      const alive = step(s, tied);
      if (alive.length < tied.length) {
        tied = alive;
        continue restart;
      }
    }
    return s.undecided ? s.undecided(tied) : coinToss(s, tied);
  }
  return tied[0];
}

// -----------------------------------------------------------------------------
// Ordering tied clubs
// -----------------------------------------------------------------------------

/** Order clubs from one division, best first: pick a winner, then start over with the rest. */
function rankDivisionTie(s: Season, ids: string[]): string[] {
  const ordered: string[] = [];
  let left = ids;
  while (left.length > 1) {
    const winner = breakTie(s, left, 'division');
    ordered.push(winner);
    left = left.filter((id) => id !== winner);
  }
  return ordered.concat(left);
}

/**
 * Order tied clubs from one conference, best first, stopping after `limit`.
 *
 * Clubs from the same division are ordered by the division tiebreaker first,
 * and that order is kept. Each pick then compares only the best club left
 * from each division.
 */
function rankWildCardTie(s: Season, ids: string[], limit = ids.length): string[] {
  const byDivision = new Map<string, string[]>();
  for (const id of ids) {
    const division = s.teamById.get(id)?.division ?? '';
    const list = byDivision.get(division);
    if (list) list.push(id);
    else byDivision.set(division, [id]);
  }
  const queues = [...byDivision.values()].map((group) => rankDivisionTie(s, group));

  const ordered: string[] = [];
  while (ordered.length < limit) {
    const heads = queues.filter((q) => q.length).map((q) => q[0]);
    if (!heads.length) break;
    const winner = breakTie(s, heads, 'wildCard');
    ordered.push(winner);
    queues.find((q) => q[0] === winner)!.shift();
  }
  return ordered;
}

const idsOf = (tied: TeamStanding[]) => tied.map((x) => x.teamId);

/** Winner of a tie between two teams in the same division. */
export const breakDivisionTieTwo = (s: Season, t1: TeamStanding, t2: TeamStanding): string =>
  breakTie(s, [t1.teamId, t2.teamId], 'division');

/** Winner of a tie between two teams for a wild card or a seed. */
export const breakWildCardTieTwo = (s: Season, t1: TeamStanding, t2: TeamStanding): string =>
  rankWildCardTie(s, [t1.teamId, t2.teamId], 1)[0];

/** Order tied teams from the same division, best first. */
export const breakDivisionTieMulti = (s: Season, tied: TeamStanding[]): string[] => rankDivisionTie(s, idsOf(tied));

/** Order tied teams from the same conference, best first. */
export const breakWildCardTieMulti = (s: Season, tied: TeamStanding[]): string[] => rankWildCardTie(s, idsOf(tied));

/** The division winner among teams tied on top of one division. */
export const breakDivisionLeadTie = (s: Season, ids: string[]): string => breakTie(s, ids, 'division');

/** The best `limit` of the teams tied for a wild card, best first. */
export const breakWildCardTie = (s: Season, ids: string[], limit: number): string[] => rankWildCardTie(s, ids, limit);

// -----------------------------------------------------------------------------
// Playoff picture
// -----------------------------------------------------------------------------

/** Division winners keyed like "AFC_North". */
export function determineDivisionWinners(s: Season): Map<string, string> {
  const winners = new Map<string, string>();
  for (const conference of CONFERENCES) {
    for (const division of DIVISIONS) {
      const group = s.teams
        .filter((t) => t.conference === conference && t.division === division)
        .map((t) => s.standings.get(t.id))
        .filter((x): x is TeamStanding => !!x)
        .sort(byPctDesc);
      if (!group.length) continue;

      const tiedForFirst = group.filter((x) => x.winPct === group[0].winPct);
      winners.set(`${conference}_${division}`, breakTie(s, idsOf(tiedForFirst), 'division'));
    }
  }
  return winners;
}

/** Up to three wild cards for a conference, in seed order. */
export function determineWildCards(s: Season, conference: string, divisionWinners: Set<string>): string[] {
  const pool = s.teams
    .filter((t) => t.conference === conference && !divisionWinners.has(t.id))
    .map((t) => s.standings.get(t.id)!)
    .sort(byPctDesc);

  const picked: string[] = [];
  for (let i = 0; i < pool.length && picked.length < 3; ) {
    const tied = pool.filter((x) => x.winPct === pool[i].winPct);
    picked.push(...rankWildCardTie(s, idsOf(tied), 3 - picked.length));
    i += tied.length;
  }
  return picked;
}

/**
 * Seeds 1-7 for a conference: division winners (1-4) by record with
 * tiebreakers, then wild cards (5-7).
 */
export function seedConference(s: Season, conference: string, divisionWinners: Map<string, string>): string[] {
  const winnerStandings = DIVISIONS.map((d) => divisionWinners.get(`${conference}_${d}`))
    .filter((id): id is string => !!id)
    .map((id) => s.standings.get(id)!)
    .sort(byPctDesc);

  const ranked: string[] = [];
  for (let i = 0; i < winnerStandings.length; ) {
    const tied = winnerStandings.filter((x) => x.winPct === winnerStandings[i].winPct);
    ranked.push(...rankWildCardTie(s, idsOf(tied)));
    i += tied.length;
  }

  const wildCards = determineWildCards(s, conference, new Set(divisionWinners.values()));
  return [...ranked.slice(0, 4), ...wildCards.slice(0, 3)];
}
