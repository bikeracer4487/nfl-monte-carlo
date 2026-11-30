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
import { halvesFit, shareGames, type Plan } from './reach';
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
 * Standings with every open game started as a home win, and a way to hand any
 * of them to the other team. The standings are kept up to date one flipped
 * game at a time, so only records are right: scores, strength of victory and
 * strength of schedule are not, and the tiebreaker steps used here never read
 * them.
 */
function openStandings(decided: DecidedGame[], open: OpenGame[], teams: Team[]) {
  const all = decided.concat(open.map((g) => ({ home: g.home, away: g.away, homeScore: 1, awayScore: 0 })));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const standings = calculateStandings(all, teams);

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

  return { all, teamById, standings, flip };
}

/** Is it still possible? "maybe" means only through a tie that wins and losses cannot settle. */
export type Possibility = 'yes' | 'maybe' | 'no';

/** More rival games than this and the division is not checked this way (2^n seasons). */
const MAX_DIVISION_GAMES = 22;

/**
 * Whether a team can still win its division (`winning`), or can still fail to
 * (`!winning`), found by trying every result of its division rivals' games.
 *
 * The team's own games are settled first: it wins out when the question is
 * whether it can win, and loses out when the question is whether it can miss.
 * Nothing else could serve it better, since a win lifts it above every team
 * it was level with. A division title then depends only on the games of the
 * four teams, so trying each of the rivals' games both ways covers every case.
 *
 * @param decided Games that already have a result
 * @param open Every game still to play
 * @returns Null when the rivals have too many games left to try
 */
export function divisionOutlook(
  decided: DecidedGame[],
  open: OpenGame[],
  teams: Team[],
  teamId: string,
  winning: boolean
): Possibility | null {
  const team = teams.find((t) => t.id === teamId);
  if (!team) return null;
  const rivals = teams.filter((t) => t.id !== teamId && t.conference === team.conference && t.division === team.division);
  const rivalIds = new Set(rivals.map((t) => t.id));

  const settled = [...decided];
  const tried: OpenGame[] = [];
  for (const g of open) {
    if (g.home === teamId || g.away === teamId) {
      const homeWins = (g.home === teamId) === winning;
      settled.push({ home: g.home, away: g.away, homeScore: homeWins ? 1 : 0, awayScore: homeWins ? 0 : 1 });
    } else if (rivalIds.has(g.home) || rivalIds.has(g.away)) {
      tried.push(g);
    }
  }
  if (tried.length > MAX_DIVISION_GAMES) return null;

  const { all, teamById, standings, flip } = openStandings(settled, tried, teams);
  // A tie the records cannot settle is handed to whichever side the question is about.
  let unsettled = false;
  const season: Season = {
    games: all,
    teams,
    teamById,
    standings,
    random: () => 0,
    undecided: (ids) => {
      unsettled = true;
      return winning ? (ids.includes(teamId) ? teamId : ids[0]) : (ids.find((id) => id !== teamId) ?? ids[0]);
    },
  };
  const mine = standings.get(teamId)!;
  const theirs = rivals.map((t) => standings.get(t.id)!);

  let maybe = false;
  /** Does this season answer the question with a yes? */
  const judge = (): boolean => {
    let best = -1;
    for (const rival of theirs) if (rival.winPct > best) best = rival.winPct;
    if (best !== mine.winPct) return best < mine.winPct === winning;
    unsettled = false;
    const tied = [teamId, ...theirs.filter((rival) => rival.winPct === best).map((rival) => rival.teamId)];
    if ((breakDivisionLeadTie(season, tied) === teamId) !== winning) return false;
    if (unsettled) maybe = true;
    return !unsettled;
  };

  if (judge()) return 'yes';
  const seasons = 2 ** tried.length;
  for (let i = 1; i < seasons; i++) {
    flip(31 - Math.clz32(i & -i));
    if (judge()) return 'yes';
  }
  return maybe ? 'maybe' : 'no';
}

/** More ways than this for a division to finish level and the first seed is not checked this way. */
const MAX_LEVEL_FINISHES = 300_000;
const MAX_PICKS = 400_000;
/** Picks that pass are laid out and played to confirm them, up to this many. */
const MAX_PLANS = 200;

/**
 * Whether the tiebreakers rule a team out of its conference's first seed.
 *
 * The team wins out (its best case). No other team may then finish above it,
 * so what is left to decide is who finishes level with it. For each other
 * division this lists every way a team could win that division while level
 * with it: which of its remaining games it wins, and who in its division is
 * level too. Then every pick of one such winner per division (or none, where
 * a whole division can finish below) is put through the seeding tiebreaker.
 * Where the team comes out first, the last check is whether every other team
 * can finish below at once, given the games they have against each other. If
 * no pick passes both, the team cannot be the first seed.
 *
 * It errs toward "maybe": a tie that wins and losses cannot settle counts in
 * the team's favor, and its own division rivals only have to finish level.
 * So each pick that passes is laid out as results for `confirm` to play out
 * with the full tiebreakers; one that holds up there makes the answer "yes".
 *
 * @param decided Games that already have a result
 * @param open Every game still to play; plans use this order
 * @param confirm Plays a plan and says whether the team took the first seed
 * @returns "no" as proof; null when there are too many cases to try
 */
export function topSeedOutlook(
  decided: DecidedGame[],
  open: OpenGame[],
  teams: Team[],
  teamId: string,
  confirm?: (plan: Plan, random: () => number) => boolean,
  random: () => number = () => 0.5
): Possibility | null {
  const team = teams.find((t) => t.id === teamId);
  if (!team) return null;
  const teamById = new Map(teams.map((t) => [t.id, t]));

  // The team's own games go its way; the rest are what can still vary.
  const settled = [...decided];
  const others: OpenGame[] = [];
  /** For each of `others`, its place in `open`. */
  const place: number[] = [];
  open.forEach((g, i) => {
    if (g.home === teamId || g.away === teamId) {
      const homeWins = g.home === teamId;
      settled.push({ home: g.home, away: g.away, homeScore: homeWins ? 1 : 0, awayScore: homeWins ? 0 : 1 });
    } else {
      others.push(g);
      place.push(i);
    }
  });
  const base = calculateStandings(settled, teams);
  const mine = base.get(teamId)!;
  const halves = (s: TeamStanding) => 2 * s.wins + s.ties;
  const played = (s: TeamStanding) => s.wins + s.losses + s.ties;
  if (!played(mine)) return null;

  /** One team finishing level with the team being checked. */
  interface Finish {
    id: string;
    /** Indexes into `others` of the games it wins. */
    wins: Set<number>;
    standing: TeamStanding;
  }
  /** A team's standing after winning exactly the given games of those it has left. */
  const finish = (id: string, games: number[], gamesWon: number[]): Finish => {
    const from = base.get(id)!;
    const standing: TeamStanding = {
      ...from,
      headToHead: new Map([...from.headToHead].map(([opponent, record]) => [opponent, [...record] as Record3])),
    };
    const wins = new Set(gamesWon);
    for (const g of games) {
      const opponent = others[g].home === id ? others[g].away : others[g].home;
      const [us, them] = [teamById.get(id)!, teamById.get(opponent)];
      const sameConference = us.conference === them?.conference;
      const sameDivision = sameConference && us.division === them?.division;
      const won = wins.has(g);
      const result = won ? 0 : 1;
      if (won) standing.wins++;
      else standing.losses++;
      if (sameConference && won) standing.conferenceWins++;
      else if (sameConference) standing.conferenceLosses++;
      if (sameDivision && won) standing.divisionWins++;
      else if (sameDivision) standing.divisionLosses++;
      let record = standing.headToHead.get(opponent);
      if (!record) {
        record = [0, 0, 0];
        standing.headToHead.set(opponent, record);
      }
      record[result]++;
    }
    standing.winPct = recordPct(standing.wins, standing.losses, standing.ties);
    standing.divisionPct = recordPct(standing.divisionWins, standing.divisionLosses, standing.divisionTies);
    standing.conferencePct = recordPct(standing.conferenceWins, standing.conferenceLosses, standing.conferenceTies);
    return { id, wins, standing };
  };

  /** Do two finishes agree on the games their teams play against each other? */
  const agree = (a: Finish, b: Finish): boolean => {
    for (let g = 0; g < others.length; g++) {
      const { home, away } = others[g];
      const between = (home === a.id && away === b.id) || (home === b.id && away === a.id);
      if (between && a.wins.has(g) === b.wins.has(g)) return false;
    }
    return true;
  };

  // The tiebreakers read only the standings of the teams in the tie.
  const standings = new Map<string, TeamStanding>([[teamId, mine]]);
  let favored = teamId;
  const season: Season = {
    games: [],
    teams,
    teamById,
    standings,
    random: () => 0,
    undecided: (ids) => (ids.includes(favored) ? favored : ids[0]),
  };

  // Per other division: every finish that could be its winner while level, and whether it can do without one.
  const divisions = new Map<string, Team[]>();
  for (const t of teams) {
    if (t.conference !== team.conference || t.division === team.division) continue;
    const list = divisions.get(t.division);
    if (list) list.push(t);
    else divisions.set(t.division, [t]);
  }
  // The other teams of the conference, numbered for the check that they can all finish below.
  const conference = teams.filter((t) => t.conference === team.conference && t.id !== teamId);
  const memberNumber = new Map(conference.map((t, i) => [t.id, i]));
  /** Halves of a win each may still take: short of level, or up to level for a division rival. */
  const room = conference.map((t) => {
    const s = base.get(t.id)!;
    const left = others.filter((g) => g.home === t.id || g.away === t.id).length;
    const level = (halves(mine) * (played(s) + left)) / played(mine);
    return (t.division === team.division ? Math.floor(level) : Math.ceil(level) - 1) - halves(s);
  });
  /** With these teams finishing level as given: what is left for the others, who must all finish below. */
  const rest = (level: Finish[]) => {
    const isLevel = new Map(level.map((f) => [f.id, f]));
    const limit = [...room];
    const pairs: [number, number][] = [];
    const pairGames: number[] = [];
    for (let g = 0; g < others.length; g++) {
      const [home, away] = [memberNumber.get(others[g].home), memberNumber.get(others[g].away)];
      const [homeLevel, awayLevel] = [isLevel.get(others[g].home), isLevel.get(others[g].away)];
      // A game against a level team is already decided; one between two others is still to be shared out.
      if (homeLevel && away !== undefined && !awayLevel && !homeLevel.wins.has(g)) limit[away] -= 2;
      else if (awayLevel && home !== undefined && !homeLevel && !awayLevel.wins.has(g)) limit[home] -= 2;
      else if (home !== undefined && away !== undefined && !homeLevel && !awayLevel) {
        pairs.push([home, away]);
        pairGames.push(g);
      }
    }
    let fits = true;
    for (const t of conference) {
      const i = memberNumber.get(t.id)!;
      if (isLevel.has(t.id)) limit[i] = 0;
      else if (limit[i] < 0) fits = false;
    }
    return { isLevel, limit, pairs, pairGames, fits: fits && halvesFit(pairs, limit) };
  };

  /** Results for every game that matters to a pick that passed. */
  const layOut = (level: Finish[]): Plan | null => {
    const { isLevel, limit, pairs, pairGames } = rest(level);
    const taken = shareGames(pairs, limit, random);
    if (!taken) return null;
    const plan: Plan = new Int8Array(open.length).fill(-1);
    open.forEach((g, i) => {
      if (g.home === teamId) plan[i] = 1;
      else if (g.away === teamId) plan[i] = 0;
    });
    others.forEach((g, i) => {
      const [homeLevel, awayLevel] = [isLevel.get(g.home), isLevel.get(g.away)];
      const [home, away] = [memberNumber.has(g.home), memberNumber.has(g.away)];
      if (homeLevel) plan[place[i]] = homeLevel.wins.has(i) ? 1 : 0;
      else if (awayLevel) plan[place[i]] = awayLevel.wins.has(i) ? 0 : 1;
      // A team that has to finish below loses to anyone outside the conference.
      else if (home !== away) plan[place[i]] = home ? 0 : 1;
    });
    pairGames.forEach((g, i) => {
      plan[place[g]] = taken[i] === 1 ? 2 : taken[i] === 2 ? 1 : 0;
    });
    return plan;
  };

  /** One way a division can finish: who is level, and which of them could be its winner. */
  interface DivisionFinish {
    level: Finish[];
    winners: Finish[];
  }
  const finishesByDivision: DivisionFinish[][] = [];
  for (const members of divisions.values()) {
    // Per member: the ways it can finish level, and whether it can finish below instead.
    const options = members.map((t) => {
      const s = base.get(t.id)!;
      const left = others.flatMap((g, i) => (g.home === t.id || g.away === t.id ? [i] : []));
      const needed = (halves(mine) * (played(s) + left.length)) / played(mine) - halves(s);
      const level: Finish[] = [];
      if (Number.isInteger(needed) && needed >= 0 && needed % 2 === 0 && needed / 2 <= left.length) {
        for (const won of subsets(left, needed / 2)) level.push(finish(t.id, left, won));
      }
      return { level, canFinishBelow: needed > 0, above: needed < 0 };
    });
    if (options.some((o) => o.above)) return 'no';

    const found: DivisionFinish[] = [];
    // Pick, for each member, a level finish or a finish below; the level ones contest the division.
    const pick = (m: number, level: Finish[]) => {
      if (found.length > MAX_LEVEL_FINISHES) return;
      if (m === members.length) {
        for (const f of level) standings.set(f.id, f.standing);
        const ids = level.map((f) => f.id);
        const winners = level.filter((f) => {
          favored = f.id;
          return ids.length === 1 || breakDivisionLeadTie(season, ids) === f.id;
        });
        found.push({ level, winners });
        return;
      }
      if (options[m].canFinishBelow) pick(m + 1, level);
      for (const f of options[m].level) {
        if (level.every((other) => agree(other, f))) pick(m + 1, [...level, f]);
      }
    };
    pick(0, []);
    if (found.length > MAX_LEVEL_FINISHES) return null;
    // Fewest level teams first: those are the picks most likely to pass.
    found.sort((a, b) => a.level.length - b.level.length);
    finishesByDivision.push(found);
  }

  // One finish per division, and one of its possible winners, against the team
  // being checked. Picks with the fewest level teams are tried first, since
  // those are the likeliest to pass: `budget` is the number of level teams.
  const fewestFrom = finishesByDivision.map(() => 0);
  let most = 0;
  for (let d = finishesByDivision.length - 1; d >= 0; d--) {
    const sizes = finishesByDivision[d].map((way) => way.level.length);
    fewestFrom[d] = Math.min(...sizes) + (fewestFrom[d + 1] ?? 0);
    most += Math.max(...sizes);
  }
  let passed = 0;
  let picks = 0;
  let confirmed = false;
  const combine = (d: number, level: Finish[], winners: Finish[], budget: number) => {
    if (confirmed || passed >= MAX_PLANS || picks > MAX_PICKS) return;
    picks++;
    if (d === finishesByDivision.length) {
      if (level.length !== budget) return;
      for (const f of winners) standings.set(f.id, f.standing);
      favored = teamId;
      const first = !winners.length || breakWildCardTie(season, [teamId, ...winners.map((f) => f.id)], 1)[0] === teamId;
      if (!first || !rest(level).fits) return;
      passed++;
      const plan = confirm ? layOut(level) : null;
      if (plan && confirm?.(plan, random)) confirmed = true;
      return;
    }
    for (const way of finishesByDivision[d]) {
      // Sorted by level teams, so once one is over budget the rest are too.
      if (level.length + way.level.length + (fewestFrom[d + 1] ?? 0) > budget) break;
      if (!way.level.every((f) => level.every((other) => agree(other, f)))) continue;
      const all = [...level, ...way.level];
      if (!way.winners.length) combine(d + 1, all, winners, budget);
      for (const winner of way.winners) combine(d + 1, all, [...winners, winner], budget);
    }
  };
  for (let budget = fewestFrom[0] ?? 0; budget <= most; budget++) combine(0, [], [], budget);
  if (confirmed) return 'yes';
  if (passed) return 'maybe';
  // Giving up part way is not a proof.
  return picks > MAX_PICKS ? null : 'no';
}

/** Every way to pick `size` of the items. */
function subsets(items: number[], size: number): number[][] {
  if (size === 0) return [[]];
  if (size > items.length) return [];
  const [head, ...rest] = items;
  return [...subsets(rest, size - 1).map((picked) => [head, ...picked]), ...subsets(rest, size)];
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

  const { all, teamById, standings, flip } = openStandings(decided, open, teams);
  const members = teams.filter((t) => t.conference === conference);
  const teamIds = members.map((t) => t.id);
  const memberNumber = new Map(teamIds.map((id, i) => [id, i]));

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
