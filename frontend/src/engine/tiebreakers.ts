/**
 * NFL tiebreakers for division winners, wild cards and playoff seeding.
 *
 * Two-team ties go through the full NFL procedure (touchdown differential is
 * skipped). Ties of three or more teams use a shortened procedure:
 * - division: a head-to-head sweep, then overall win percentage
 * - wild card: best team from each division first, then conference record
 *
 * Reference: https://www.nfl.com/standings/tie-breaking-procedures
 */

import {
  CONFERENCES,
  DIVISIONS,
  recordPct,
  winnerOf,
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
}

const byPctDesc = (a: TeamStanding, b: TeamStanding) => b.winPct - a.winPct;

/** Pick the better of two values; null if equal. */
const better = <T>(a: number, b: number, ifA: T, ifB: T, lowerWins = false): T | null => {
  if (a === b) return null;
  return (a > b) !== lowerWins ? ifA : ifB;
};

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

const h2hRecord = (s: Season, team: string, opponent: string): Record3 =>
  s.standings.get(team)?.headToHead.get(opponent) ?? [0, 0, 0];

/** The team that beat every other tied team (and lost to none), if any. */
function headToHeadSweep(s: Season, ids: string[]): string | null {
  for (const id of ids) {
    const sweptAll = ids.every((opp) => {
      if (opp === id) return true;
      const [w, l] = h2hRecord(s, id, opp);
      return w > 0 && l === 0;
    });
    if (sweptAll) return id;
  }
  return null;
}

/** Games every tied team played against opponents all of them faced. */
function commonGames(s: Season, ids: string[]): DecidedGame[] {
  const opponentSets = ids.map((id) => {
    const set = new Set<string>();
    for (const g of s.games) {
      if (g.home === id) set.add(g.away);
      else if (g.away === id) set.add(g.home);
    }
    return set;
  });
  const [first, ...rest] = opponentSets;
  const common = new Set([...first].filter((o) => rest.every((set) => set.has(o))));

  const result: DecidedGame[] = [];
  for (const g of s.games) {
    for (const id of ids) {
      if ((g.home === id && common.has(g.away)) || (g.away === id && common.has(g.home))) {
        result.push(g);
      }
    }
  }
  return result;
}

function recordIn(team: string, games: DecidedGame[]): Record3 {
  const rec: Record3 = [0, 0, 0];
  for (const g of games) {
    if (g.home !== team && g.away !== team) continue;
    const w = winnerOf(g);
    if (w === 'tie') rec[2]++;
    else if ((w === 'home') === (g.home === team)) rec[0]++;
    else rec[1]++;
  }
  return rec;
}

function netPointsIn(team: string, games: DecidedGame[]): number {
  let net = 0;
  for (const g of games) {
    if (g.homeScore == null || g.awayScore == null) continue;
    if (g.home === team) net += g.homeScore - g.awayScore;
    else if (g.away === team) net += g.awayScore - g.homeScore;
  }
  return net;
}

/** Rank in points scored plus rank in points allowed (lower is better). */
function combinedRanking(s: Season, team: string, conferenceOnly: boolean): number {
  const conf = s.teamById.get(team)?.conference;
  if (conferenceOnly && !conf) return 999;
  const pool = s.teams
    .filter((t) => !conferenceOnly || t.conference === conf)
    .map((t) => s.standings.get(t.id))
    .filter((x): x is TeamStanding => !!x);

  const pfRank = [...pool].sort((a, b) => b.pointsFor - a.pointsFor).findIndex((x) => x.teamId === team);
  const paRank = [...pool].sort((a, b) => a.pointsAgainst - b.pointsAgainst).findIndex((x) => x.teamId === team);
  return (pfRank < 0 ? 999 : pfRank + 1) + (paRank < 0 ? 999 : paRank + 1);
}

function conferenceGames(s: Season, team: string): DecidedGame[] {
  const conf = s.teamById.get(team)?.conference;
  if (!conf) return [];
  return s.games.filter((g) => {
    const opp = g.home === team ? g.away : g.away === team ? g.home : null;
    return opp !== null && s.teamById.get(opp)?.conference === conf;
  });
}

const coinToss = (s: Season, a: string, b: string) => (s.random() < 0.5 ? a : b);

// -----------------------------------------------------------------------------
// Two-team tiebreakers
// -----------------------------------------------------------------------------

/** Winner of a tie between two teams in the same division. */
export function breakDivisionTieTwo(s: Season, t1: TeamStanding, t2: TeamStanding): string {
  const a = t1.teamId;
  const b = t2.teamId;

  // 1. Head-to-head
  const h2h = h2hRecord(s, a, b);
  let r = better(recordPct(h2h[0], h2h[1], h2h[2]), recordPct(h2h[1], h2h[0], h2h[2]), a, b);
  if (r) return r;

  // 2. Division record
  if ((r = better(t1.divisionPct, t2.divisionPct, a, b))) return r;

  // 3. Common games (minimum 4)
  const common = commonGames(s, [a, b]);
  if (common.length >= 4) {
    const ra = recordIn(a, common);
    const rb = recordIn(b, common);
    if ((r = better(recordPct(...ra), recordPct(...rb), a, b))) return r;
  }

  // 4. Conference record
  if ((r = better(t1.conferencePct, t2.conferencePct, a, b))) return r;
  // 5. Strength of victory
  if ((r = better(t1.strengthOfVictory, t2.strengthOfVictory, a, b))) return r;
  // 6. Strength of schedule
  if ((r = better(t1.strengthOfSchedule, t2.strengthOfSchedule, a, b))) return r;
  // 7. Combined ranking within the conference
  if ((r = better(combinedRanking(s, a, true), combinedRanking(s, b, true), a, b, true))) return r;
  // 8. Combined ranking among all teams
  if ((r = better(combinedRanking(s, a, false), combinedRanking(s, b, false), a, b, true))) return r;
  // 9. Net points in common games
  if (common.length >= 4 && (r = better(netPointsIn(a, common), netPointsIn(b, common), a, b))) return r;
  // 10. Net points in all games
  if ((r = better(t1.netPoints, t2.netPoints, a, b))) return r;
  // 11. Coin toss
  return coinToss(s, a, b);
}

/** Winner of a tie between two teams from different divisions. */
export function breakWildCardTieTwo(s: Season, t1: TeamStanding, t2: TeamStanding): string {
  const a = t1.teamId;
  const b = t2.teamId;
  let r: string | null;

  // 1. Head-to-head, if they played
  const h2h = h2hRecord(s, a, b);
  if (h2h[0] + h2h[1] + h2h[2] > 0) {
    if ((r = better(recordPct(h2h[0], h2h[1], h2h[2]), recordPct(h2h[1], h2h[0], h2h[2]), a, b))) return r;
  }

  // 2. Conference record
  if ((r = better(t1.conferencePct, t2.conferencePct, a, b))) return r;

  // 3. Common games (minimum 4)
  const common = commonGames(s, [a, b]);
  if (common.length >= 4) {
    const ra = recordIn(a, common);
    const rb = recordIn(b, common);
    if ((r = better(recordPct(...ra), recordPct(...rb), a, b))) return r;
  }

  // 4. Strength of victory
  if ((r = better(t1.strengthOfVictory, t2.strengthOfVictory, a, b))) return r;
  // 5. Strength of schedule
  if ((r = better(t1.strengthOfSchedule, t2.strengthOfSchedule, a, b))) return r;
  // 6. Combined ranking within the conference
  if ((r = better(combinedRanking(s, a, true), combinedRanking(s, b, true), a, b, true))) return r;
  // 7. Combined ranking among all teams
  if ((r = better(combinedRanking(s, a, false), combinedRanking(s, b, false), a, b, true))) return r;
  // 8. Net points in conference games
  if ((r = better(netPointsIn(a, conferenceGames(s, a)), netPointsIn(b, conferenceGames(s, b)), a, b))) return r;
  // 9. Net points in all games
  if ((r = better(t1.netPoints, t2.netPoints, a, b))) return r;
  // 10. Coin toss
  return coinToss(s, a, b);
}

// -----------------------------------------------------------------------------
// Ties of three or more teams
// -----------------------------------------------------------------------------

const pairOrder = (winner: string, pair: TeamStanding[]) => [winner, pair.find((x) => x.teamId !== winner)!.teamId];

/** Order tied teams from the same division, best first. */
export function breakDivisionTieMulti(s: Season, tied: TeamStanding[]): string[] {
  if (tied.length <= 1) return tied.map((x) => x.teamId);
  if (tied.length === 2) return pairOrder(breakDivisionTieTwo(s, tied[0], tied[1]), tied);

  const ids = tied.map((x) => x.teamId);
  const sweeper = headToHeadSweep(s, ids);
  if (sweeper) {
    const rest = tied.filter((x) => x.teamId !== sweeper);
    return [sweeper, ...breakDivisionTieMulti(s, rest)];
  }

  return [...tied].sort(byPctDesc).map((x) => x.teamId);
}

/** Order tied teams from different divisions, best first. */
export function breakWildCardTieMulti(s: Season, tied: TeamStanding[]): string[] {
  if (tied.length <= 1) return tied.map((x) => x.teamId);
  if (tied.length === 2) return pairOrder(breakWildCardTieTwo(s, tied[0], tied[1]), tied);

  // Only the best team from each division stays in the tie.
  const byDivision = new Map<string, TeamStanding[]>();
  for (const st of tied) {
    const t = s.teamById.get(st.teamId)!;
    const key = `${t.conference}_${t.division}`;
    const list = byDivision.get(key);
    if (list) list.push(st);
    else byDivision.set(key, [st]);
  }
  const remaining = [...byDivision.values()].map((group) =>
    group.length === 1 ? group[0] : s.standings.get(breakDivisionTieMulti(s, group)[0])!
  );

  if (remaining.length <= 2) return breakWildCardTieMulti(s, remaining);

  return [...remaining]
    .sort((x, y) => y.conferencePct - x.conferencePct || y.winPct - x.winPct)
    .map((x) => x.teamId);
}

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
      const winner = tiedForFirst.length === 1 ? tiedForFirst[0].teamId : breakDivisionTieMulti(s, tiedForFirst)[0];
      winners.set(`${conference}_${division}`, winner);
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
  for (let position = 0; position < 3 && position < pool.length; position++) {
    const target = pool[position].winPct;
    const tied = pool.filter((x) => x.winPct === target && !picked.includes(x.teamId));
    if (!tied.length) continue;
    picked.push(tied.length === 1 ? tied[0].teamId : breakWildCardTieMulti(s, tied)[0]);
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
  let remaining = winnerStandings;
  while (remaining.length) {
    const best = remaining[0].winPct;
    const tied = remaining.filter((x) => x.winPct === best);
    if (tied.length === 1) ranked.push(tied[0].teamId);
    else ranked.push(...breakWildCardTieMulti(s, tied));
    remaining = remaining.filter((x) => x.winPct < best);
  }

  const wildCards = determineWildCards(s, conference, new Set(divisionWinners.values()));
  return [...ranked.slice(0, 4), ...wildCards.slice(0, 3)];
}
