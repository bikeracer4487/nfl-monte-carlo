/**
 * Every way one conference's remaining games can go.
 *
 * Each open game involving a team from the conference is tried both ways, so
 * n games make 2^n seasons. For every season the conference's playoff teams
 * are worked out from wins and losses alone. A tie that would go on to
 * strength of victory or points cannot be settled that way (those depend on
 * scores, and on games between teams of the other conference), so every way
 * such a tie could fall is followed: a team counts as in only if it is in
 * whichever way they fall, and as out only if it is out whichever way.
 *
 * Tied games are not tried.
 */

import { provenStatuses, type PathGame } from './paths';
import { weekGames } from './scenarios';
import { calculateStandings } from './standings';
import { breakDivisionLeadTie, breakWildCardTie, type Season } from './tiebreakers';
import { recordPct, toDecided, type DecidedGame, type Game, type Record3, type Team, type TeamStanding } from './types';

export interface OpenGame {
  home: string;
  away: string;
}

/** What trying every result for one conference would take. */
export interface ExhaustivePlan {
  conference: string;
  /** The conference's next week with a game to play. */
  week: number;
  /** Games with a result. */
  decided: DecidedGame[];
  /** The games to try both ways, this week's first. */
  open: PathGame[];
  /** How many of `open` are this week's. */
  weekGames: number;
  /** Open games left out because their result cannot change who gets in. */
  skipped: number;
}

/**
 * The games to try for one conference: its open games, minus those in which
 * every team from the conference is already eliminated on the records. Such a
 * team is below a division rival and three wild card teams whatever happens,
 * so it is never part of a tie, and a game between two of them (or between
 * one and a team from the other conference) changes no other team's record.
 *
 * Null when the conference has no games left.
 */
export function planExhaustive(games: Game[], teams: Team[], conference: string): ExhaustivePlan | null {
  const decided: DecidedGame[] = [];
  const open: PathGame[] = [];
  for (const g of games) {
    const d = toDecided(g);
    if (d) decided.push(d);
    else open.push({ id: g.id, week: g.week, home: g.home_team_id, away: g.away_team_id });
  }

  const left = new Map(teams.map((t) => [t.id, 0]));
  for (const g of open) {
    for (const id of [g.home, g.away]) left.set(id, (left.get(id) ?? 0) + 1);
  }
  const proven = provenStatuses(teams, calculateStandings(decided, teams), left);
  const conferenceOf = new Map(teams.map((t) => [t.id, t.conference]));
  const matters = (id: string) => conferenceOf.get(id) === conference && !proven.get(id)!.eliminated;
  const involved = (g: PathGame) => conferenceOf.get(g.home) === conference || conferenceOf.get(g.away) === conference;

  const mine = open.filter(involved);
  const kept = mine.filter((g) => matters(g.home) || matters(g.away));
  const next = weekGames(kept, teams, conference);
  if (!next) return null;
  const thisWeek = new Set(next.games);
  return {
    conference,
    week: next.week,
    decided,
    open: [...next.games, ...kept.filter((g) => !thisWeek.has(g))],
    weekGames: next.games.length,
    skipped: mine.length - kept.length,
  };
}

export interface ExhaustiveOptions {
  /**
   * The first `weekGames` open games are this week's. Counts are also kept for
   * each way those can go: bit i of a combination is set when the home team
   * won open game i.
   */
  weekGames: number;
  /**
   * Try only part of the seasons: the last `games` open games are fixed, the
   * home team winning game (n - games + j) when bit j of `results` is set.
   * Running every value of `results` and adding the counts gives the whole.
   */
  fixed?: { games: number; results: number };
  /** Called with 0-1 as the count advances. */
  onProgress?: (done: number) => void;
  /** Checked now and then; return true to stop. */
  shouldCancel?: () => boolean;
}

export interface ExhaustiveResult {
  /** Seasons tried: 2^(open games not fixed). */
  seasons: number;
  /** Seasons behind each combination of this week's results, once every part is added up. */
  seasonsPerCombination: number;
  /** Team ids of the conference, giving the order of the per-team arrays. */
  teamIds: string[];
  /** Per team: seasons it was in (or out) however the unsettled ties fall. */
  sureIn: number[];
  sureOut: number[];
  /** Per team, then per combination of this week's results. */
  weekSureIn: Uint32Array[];
  weekSureOut: Uint32Array[];
}

/** A season with more ways than this for its ties to fall counts every team as unsettled. */
const MAX_TIE_OUTCOMES = 200;

/** Most open games that can be tried: counts are kept in 32-bit integers. */
export const MAX_OPEN_GAMES = 30;

/** Add the counts of two parts of the same conference's seasons. */
export function addCounts(a: ExhaustiveResult, b: ExhaustiveResult): ExhaustiveResult {
  const addArrays = (x: Uint32Array, y: Uint32Array) => x.map((v, i) => v + y[i]);
  return {
    seasons: a.seasons + b.seasons,
    seasonsPerCombination: a.seasonsPerCombination,
    teamIds: a.teamIds,
    sureIn: a.sureIn.map((v, i) => v + b.sureIn[i]),
    sureOut: a.sureOut.map((v, i) => v + b.sureOut[i]),
    weekSureIn: a.weekSureIn.map((x, i) => addArrays(x, b.weekSureIn[i])),
    weekSureOut: a.weekSureOut.map((x, i) => addArrays(x, b.weekSureOut[i])),
  };
}

/**
 * Try every result of `open` on top of the `decided` games.
 *
 * @param decided Games that already have a result (any conference)
 * @param open The conference's games still to play, this week's first
 */
export function enumerateConference(
  decided: DecidedGame[],
  open: OpenGame[],
  teams: Team[],
  conference: string,
  options: ExhaustiveOptions
): ExhaustiveResult {
  const n = open.length;
  if (n > MAX_OPEN_GAMES) throw new Error(`Too many open games to try every result: ${n}`);
  const { weekGames, onProgress, shouldCancel } = options;

  // Every open game starts as a home win. Standings are then kept up to date
  // one flipped game at a time, so only records are right: scores, strength of
  // victory and strength of schedule are not, and the steps used never read them.
  const all = decided.concat(open.map((g) => ({ home: g.home, away: g.away, homeScore: 1, awayScore: 0 })));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const standings = calculateStandings(all, teams);
  const members = teams.filter((t) => t.conference === conference);
  const teamIds = members.map((t) => t.id);
  const memberNumber = new Map(teamIds.map((id, i) => [id, i]));

  interface Flip {
    home: TeamStanding;
    away: TeamStanding;
    homeRecord: Record3;
    awayRecord: Record3;
    division: boolean;
    conference: boolean;
  }
  const flips: Flip[] = open.map((g) => {
    const [home, away] = [standings.get(g.home)!, standings.get(g.away)!];
    const [homeTeam, awayTeam] = [teamById.get(g.home)!, teamById.get(g.away)!];
    const sameConference = homeTeam.conference === awayTeam.conference;
    return {
      home,
      away,
      homeRecord: home.headToHead.get(g.away)!,
      awayRecord: away.headToHead.get(g.home)!,
      division: sameConference && homeTeam.division === awayTeam.division,
      conference: sameConference,
    };
  });
  const homeWon = open.map(() => true);

  const refresh = (s: TeamStanding) => {
    s.winPct = recordPct(s.wins, s.losses, s.ties);
    s.divisionPct = recordPct(s.divisionWins, s.divisionLosses, s.divisionTies);
    s.conferencePct = recordPct(s.conferenceWins, s.conferenceLosses, s.conferenceTies);
  };
  /** Give open game i to the other team. */
  const flip = (i: number) => {
    const f = flips[i];
    homeWon[i] = !homeWon[i];
    const [winner, loser, winnerRecord, loserRecord] = homeWon[i]
      ? [f.home, f.away, f.homeRecord, f.awayRecord]
      : [f.away, f.home, f.awayRecord, f.homeRecord];
    winner.wins++;
    winner.losses--;
    loser.wins--;
    loser.losses++;
    if (f.division) {
      winner.divisionWins++;
      winner.divisionLosses--;
      loser.divisionWins--;
      loser.divisionLosses++;
    }
    if (f.conference) {
      winner.conferenceWins++;
      winner.conferenceLosses--;
      loser.conferenceWins--;
      loser.conferenceLosses++;
    }
    winnerRecord[0]++;
    winnerRecord[1]--;
    loserRecord[0]--;
    loserRecord[1]++;
    refresh(winner);
    refresh(loser);
  };

  // Ties the records cannot settle. Each run through the tiebreakers follows
  // one list of choices; `nextOutcome` moves to the next list until all are done.
  const choices: number[] = [];
  const sizes: number[] = [];
  let depth = 0;
  const season: Season = {
    games: all,
    teams: members,
    teamById,
    standings,
    random: () => 0,
    undecided: (ids) => {
      if (depth === choices.length) {
        choices.push(0);
        sizes.push(ids.length);
      }
      return ids[choices[depth++]];
    },
  };
  const nextOutcome = (): boolean => {
    while (choices.length && choices[choices.length - 1] === sizes[sizes.length - 1] - 1) {
      choices.pop();
      sizes.pop();
    }
    if (!choices.length) return false;
    choices[choices.length - 1]++;
    return true;
  };

  const combinations = 2 ** weekGames;
  const sureIn = members.map(() => 0);
  const sureOut = members.map(() => 0);
  const weekSureIn = members.map(() => new Uint32Array(combinations));
  const weekSureOut = members.map(() => new Uint32Array(combinations));
  const timesIn = members.map(() => 0);
  // All home wins: every bit set.
  let combination = combinations - 1;

  const memberStandings = members.map((t) => standings.get(t.id)!);
  const divisionNames = [...new Set(members.map((t) => t.division))];
  const divisionOf = members.map((t) => divisionNames.indexOf(t.division));
  // Per division: the team on top, and the teams level with it when it is not alone.
  const leader = divisionNames.map(() => -1);
  const coLeaders: string[][] = divisionNames.map(() => []);
  const isWinner = members.map(() => false);
  const cutTie: string[] = [];

  /**
   * Mark the conference's seven playoff teams in `isWinner` and `timesIn`,
   * for one way the unsettled ties can fall. The tiebreakers run only for
   * ties that decide a spot: a shared division lead, and a tie across the
   * third wild card. Teams tied with each other but all in, or all out, are
   * left alone.
   */
  const pickField = () => {
    isWinner.fill(false);
    for (let d = 0; d < leader.length; d++) {
      const tied = coLeaders[d];
      const winner = tied.length ? memberNumber.get(breakDivisionLeadTie(season, tied))! : leader[d];
      isWinner[winner] = true;
      timesIn[winner]++;
    }

    // Third and fourth best records among the teams that did not win a division.
    let [first, second, third, fourth] = [-1, -1, -1, -1];
    for (let t = 0; t < memberStandings.length; t++) {
      if (isWinner[t]) continue;
      const pct = memberStandings[t].winPct;
      if (pct > first) [first, second, third, fourth] = [pct, first, second, third];
      else if (pct > second) [second, third, fourth] = [pct, second, third];
      else if (pct > third) [third, fourth] = [pct, third];
      else if (pct > fourth) fourth = pct;
    }

    let spots = 3;
    cutTie.length = 0;
    for (let t = 0; t < memberStandings.length; t++) {
      if (isWinner[t]) continue;
      const pct = memberStandings[t].winPct;
      if (pct > third || (pct === third && third > fourth)) {
        timesIn[t]++;
        spots--;
      } else if (pct === third) {
        cutTie.push(teamIds[t]);
      }
    }
    if (cutTie.length) {
      for (const id of breakWildCardTie(season, cutTie, spots)) timesIn[memberNumber.get(id)!]++;
    }
  };

  const judge = () => {
    // Division leaders, and whether any lead is shared.
    leader.fill(-1);
    for (let t = 0; t < memberStandings.length; t++) {
      const d = divisionOf[t];
      const pct = memberStandings[t].winPct;
      const best = leader[d] < 0 ? -1 : memberStandings[leader[d]].winPct;
      if (pct > best) {
        leader[d] = t;
        coLeaders[d].length = 0;
      } else if (pct === best) {
        if (!coLeaders[d].length) coLeaders[d].push(teamIds[leader[d]]);
        coLeaders[d].push(teamIds[t]);
      }
    }

    timesIn.fill(0);
    choices.length = 0;
    sizes.length = 0;
    let outcomes = 0;
    do {
      depth = 0;
      pickField();
      outcomes++;
    } while (outcomes <= MAX_TIE_OUTCOMES && nextOutcome());
    if (outcomes > MAX_TIE_OUTCOMES) return;

    for (let t = 0; t < timesIn.length; t++) {
      if (timesIn[t] === outcomes) {
        sureIn[t]++;
        weekSureIn[t][combination]++;
      } else if (timesIn[t] === 0) {
        sureOut[t]++;
        weekSureOut[t][combination]++;
      }
    }
  };

  const fixedGames = Math.min(options.fixed?.games ?? 0, n);
  for (let j = 0; j < fixedGames; j++) {
    if (options.fixed!.results & (1 << j)) continue;
    const game = n - fixedGames + j;
    flip(game);
    if (game < weekGames) combination ^= 1 << game;
  }

  // Gray code order: each season differs from the one before by a single game.
  const seasons = 2 ** (n - fixedGames);
  judge();
  for (let i = 1; i < seasons; i++) {
    const game = 31 - Math.clz32(i & -i);
    flip(game);
    if (game < weekGames) combination ^= 1 << game;
    judge();
    if ((i & 8191) === 0) {
      if (shouldCancel?.()) throw new Error('Simulation cancelled');
      onProgress?.(i / seasons);
    }
  }
  onProgress?.(1);

  return {
    seasons,
    seasonsPerCombination: 2 ** (n - weekGames),
    teamIds,
    sureIn,
    sureOut,
    weekSureIn,
    weekSureOut,
  };
}
