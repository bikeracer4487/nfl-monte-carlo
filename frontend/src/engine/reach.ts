/**
 * What a team can still reach: the playoffs, its division title, the first
 * seed. For each, two questions with yes-or-no answers that a simulation can
 * only hint at: can it still happen, and can it still fail to happen?
 *
 * The answers here come from the records alone, the same rule as
 * `provenStatuses` but stronger. That one looks at each rival by itself; this
 * also knows that rivals still have to play each other, so they cannot all
 * lose out, or all win out, at once. It stays on the safe side in the same
 * way: every tie on record is assumed to go against the team being checked,
 * and a remaining game may still end in a tie. So "no" is a proof. "Yes" only
 * means the records allow it; tiebreakers might not.
 *
 * For a "yes", `Reach` can also lay out results that would do it on the
 * records (one team winning out, its rivals losing where they must), for the
 * simulation to play out and see what the tiebreakers say.
 */

import type { Team } from './types';

/** A prize the odds are given for. */
export type Prize = 'playoffs' | 'division' | 'topSeed';

export interface ReachGame {
  home: string;
  away: string;
}

/**
 * Results laid out for the remaining games, in their order: 1 = home win,
 * 0 = away win, 2 = a tie, -1 = left to chance.
 */
export type Plan = Int8Array;

// -----------------------------------------------------------------------------
// Sharing games out
// -----------------------------------------------------------------------------

/** Maximum flow on a small graph, by repeated depth-first search. */
class Flow {
  private readonly first: number[];
  private readonly next: number[] = [];
  private readonly to: number[] = [];
  private readonly room: number[] = [];
  private seen: Uint8Array;

  constructor(nodes: number) {
    this.first = new Array<number>(nodes).fill(-1);
    this.seen = new Uint8Array(nodes);
  }

  /** Returns the link's number, for `sent`. */
  link(from: number, to: number, capacity: number): number {
    this.to.push(to, from);
    this.room.push(capacity, 0);
    this.next.push(this.first[from], this.first[to]);
    this.first[from] = this.to.length - 2;
    this.first[to] = this.to.length - 1;
    return this.to.length - 2;
  }

  /** How much went through a link in the last run. */
  sent(link: number): number {
    return this.room[link ^ 1];
  }

  private push(node: number, sink: number, amount: number): number {
    if (node === sink) return amount;
    this.seen[node] = 1;
    for (let e = this.first[node]; e >= 0; e = this.next[e]) {
      if (!this.room[e] || this.seen[this.to[e]]) continue;
      const sent = this.push(this.to[e], sink, Math.min(amount, this.room[e]));
      if (sent) {
        this.room[e] -= sent;
        this.room[e ^ 1] += sent;
        return sent;
      }
    }
    return 0;
  }

  run(source: number, sink: number): number {
    let total = 0;
    for (;;) {
      this.seen.fill(0);
      const sent = this.push(source, sink, Infinity);
      if (!sent) return total;
      total += sent;
    }
  }
}

/**
 * Can every game hand out its two halves of a win (2-0, 1-1 or 0-2) so that
 * no team takes more halves than its limit?
 *
 * @param games Pairs of team numbers
 * @param limit Halves each team may take, by team number
 */
export function halvesFit(games: [number, number][], limit: number[]): boolean {
  return shareHalves(games, limit) !== null;
}

/**
 * The same question as `halvesFit`, with the answer: for each game, the
 * halves its first team takes (2 = it wins, 1 = a tie, 0 = it loses). Null if
 * the games cannot be shared out within the limits.
 */
export function shareHalves(games: [number, number][], limit: number[]): number[] | null {
  const teams = limit.length;
  const flow = new Flow(2 + teams + games.length);
  const [source, sink] = [0, 1];
  let room = 0;
  for (let t = 0; t < teams; t++) {
    if (limit[t] > 0) flow.link(2 + t, sink, limit[t]);
    room += Math.max(0, limit[t]);
  }
  if (room < 2 * games.length) return null;
  const toFirst = games.map(([a, b], g) => {
    const node = 2 + teams + g;
    flow.link(source, node, 2);
    const link = flow.link(node, 2 + a, 2);
    flow.link(node, 2 + b, 2);
    return link;
  });
  if (flow.run(source, sink) !== 2 * games.length) return null;
  return toFirst.map((link) => flow.sent(link));
}

/**
 * Share the games out within limits given in halves of a win, without a tied
 * game if that works and with as few as the search finds otherwise. Returns
 * the halves each game's first team takes, or null.
 */
export function shareGames(games: [number, number][], limit: number[], random: () => number): number[] | null {
  const winners = chargeGames(games, limit.map((halves) => Math.floor(halves / 2)), random);
  if (winners) return winners.map((team, g) => (team === games[g][0] ? 2 : 0));
  return shareHalves(games, limit);
}

/**
 * Charge each game to one of its two teams, no team taking more than its
 * limit. Returns the team charged for each game, or null if it cannot be done.
 * `random` shuffles the search, so repeated calls give different answers.
 */
function chargeGames(games: [number, number][], limit: number[], random: () => number): number[] | null {
  const charged = new Array<number>(games.length).fill(-1);
  const load = limit.map(() => 0);
  const held: number[][] = limit.map(() => []);
  const order = games.map((_, g) => g);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  let visited = new Uint8Array(limit.length);
  // Put game g on one of its teams, moving that team's other games along if it is full.
  const place = (g: number): boolean => {
    const pair = random() < 0.5 ? games[g] : [games[g][1], games[g][0]];
    for (const team of pair) {
      if (visited[team]) continue;
      visited[team] = 1;
      if (load[team] < limit[team]) {
        charged[g] = team;
        load[team]++;
        held[team].push(g);
        return true;
      }
      for (let k = 0; k < held[team].length; k++) {
        const other = held[team][k];
        // Try to move `other` off this team to make room.
        load[team]--;
        held[team].splice(k, 1);
        if (place(other)) {
          charged[g] = team;
          load[team]++;
          held[team].push(g);
          return true;
        }
        load[team]++;
        held[team].splice(k, 0, other);
      }
    }
    return false;
  };

  for (const g of order) {
    visited = new Uint8Array(limit.length);
    if (!place(g)) return null;
  }
  return charged;
}

/** Every way to pick `size` of the items. */
function choose<T>(items: T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (size > items.length) return [];
  const [head, ...rest] = items;
  return [...choose(rest, size - 1).map((picked) => [head, ...picked]), ...choose(rest, size)];
}

// -----------------------------------------------------------------------------
// Reach
// -----------------------------------------------------------------------------

export class Reach {
  private readonly ids: string[];
  private readonly number: Map<string, number>;
  /** Wins on record in halves (2 per win, 1 per tie), games in a full season, games left. */
  private readonly banked: number[];
  private readonly season: number[];
  private readonly left: number[];
  private readonly games: [number, number][];
  /** Per team: the other teams of its conference, by division, its own division first. */
  private readonly rivals: number[][][];
  // Answers are worked out once per team.
  private readonly freeSets = new Map<number, number[][]>();
  private readonly chaseSets = new Map<number, number[][]>();

  /**
   * @param records Record per team id from the games that have a result
   * @param games Games still to play; plans use this order
   */
  constructor(
    teams: Team[],
    records: Map<string, { wins: number; losses: number; ties: number }>,
    games: ReachGame[]
  ) {
    this.ids = teams.map((t) => t.id);
    this.number = new Map(this.ids.map((id, i) => [id, i]));
    this.games = games.map((g) => [this.number.get(g.home) ?? -1, this.number.get(g.away) ?? -1]);
    this.left = teams.map(() => 0);
    for (const [home, away] of this.games) {
      if (home >= 0) this.left[home]++;
      if (away >= 0) this.left[away]++;
    }
    this.banked = teams.map((t) => {
      const r = records.get(t.id);
      return r ? 2 * r.wins + r.ties : 0;
    });
    this.season = teams.map((t, i) => {
      const r = records.get(t.id);
      return (r ? r.wins + r.losses + r.ties : 0) + this.left[i];
    });
    this.rivals = teams.map((team, i) => {
      const byDivision = new Map<string, number[]>([[team.division, []]]);
      teams.forEach((other, j) => {
        if (j === i || other.conference !== team.conference) return;
        const list = byDivision.get(other.division);
        if (list) list.push(j);
        else byDivision.set(other.division, [j]);
      });
      return [...byDivision.values()];
    });
  }

  // ---------------------------------------------------------------------------
  // Finishing at or below a team that wins out
  // ---------------------------------------------------------------------------

  /** Halves of a win `team` may still take without passing `x` when `x` wins out. Negative: already past. */
  private headroom(x: number, team: number): number {
    if (!this.season[x] || !this.season[team]) return 0;
    const best = this.banked[x] + 2 * this.left[x];
    return Math.floor((best * this.season[team]) / this.season[x]) - this.banked[team];
  }

  /** Games between two of the given teams, not involving `x`. */
  private gamesAmong(x: number, inGroup: boolean[]): { pairs: [number, number][]; index: number[] } {
    const pairs: [number, number][] = [];
    const index: number[] = [];
    this.games.forEach(([home, away], g) => {
      if (home < 0 || away < 0 || home === x || away === x) return;
      if (inGroup[home] && inGroup[away]) {
        pairs.push([home, away]);
        index.push(g);
      }
    });
    return { pairs, index };
  }

  /** With `x` winning out, can all of `held` finish level with it or below? */
  private canHoldBelow(x: number, held: number[]): boolean {
    const inGroup = this.ids.map(() => false);
    const limit = this.ids.map(() => 0);
    for (const t of held) {
      inGroup[t] = true;
      limit[t] = this.headroom(x, t);
      if (limit[t] < 0) return false;
    }
    // A team being held loses to everyone outside the group; games inside it must go to someone.
    return halvesFit(this.gamesAmong(x, inGroup).pairs, limit);
  }

  /**
   * Results with `x` winning out and all of `held` finishing level with it or
   * below. A team that finishes level leaves it to the tiebreakers, so each
   * held team is kept strictly below where that works, except that with odds
   * of `levelChance` a team is allowed to finish level anyway (some plans
   * only work with the right teams level).
   */
  private planHoldBelow(x: number, held: number[], random: () => number, levelChance: number): Plan | null {
    const inGroup = this.ids.map(() => false);
    const level = this.ids.map(() => 0);
    const below = this.ids.map(() => 0);
    for (const t of held) {
      inGroup[t] = true;
      const room = this.headroom(x, t);
      if (room < 0) return null;
      level[t] = room;
      below[t] = room >= 1 && random() >= levelChance ? room - 1 : room;
    }
    const { pairs, index } = this.gamesAmong(x, inGroup);
    // Some sets of games only fit with a tie in them.
    const taken = shareGames(pairs, below, random) ?? shareGames(pairs, level, random);
    if (!taken) return null;

    const plan: Plan = new Int8Array(this.games.length).fill(-1);
    this.games.forEach(([home, away], g) => {
      if (home === x) plan[g] = 1;
      else if (away === x) plan[g] = 0;
      else if (home >= 0 && away >= 0 && inGroup[home] !== inGroup[away]) plan[g] = inGroup[home] ? 0 : 1;
    });
    index.forEach((g, i) => {
      plan[g] = taken[i] === 1 ? 2 : taken[i] === 2 ? 1 : 0;
    });
    return plan;
  }

  /**
   * Missing the wild cards takes three teams that did not win a division
   * finishing above. So a wild card is open when everyone can be held level
   * or below except one team per division and two more. These are the sets
   * of teams left free that the records allow.
   */
  private wildCardFreeSets(x: number): number[][] {
    const cached = this.freeSets.get(x);
    if (cached) return cached;

    const divisions = this.rivals[x];
    const everyone = divisions.flat();
    const mustBeFree = new Set(everyone.filter((t) => this.headroom(x, t) < 0));
    const found: number[][] = [];
    // extra[d] = teams left free in division d beyond the first.
    const tryExtras = (extra: number[]) => {
      const picks = divisions.map((members, d) => choose(members, Math.min(members.length, 1 + extra[d])));
      const build = (d: number, free: number[]) => {
        if (d === divisions.length) {
          if ([...mustBeFree].every((t) => free.includes(t))) {
            const held = everyone.filter((t) => !free.includes(t));
            if (this.canHoldBelow(x, held)) found.push(free);
          }
          return;
        }
        for (const pick of picks[d]) build(d + 1, [...free, ...pick]);
      };
      build(0, []);
    };
    for (let a = 0; a < divisions.length; a++) {
      for (let b = a; b < divisions.length; b++) {
        const extra = divisions.map(() => 0);
        extra[a]++;
        extra[b]++;
        tryExtras(extra);
      }
    }
    this.freeSets.set(x, found);
    return found;
  }

  // ---------------------------------------------------------------------------
  // Finishing level with or above a team that loses out
  // ---------------------------------------------------------------------------

  /** Halves of a win `team` still needs to finish level with `x` or above when `x` loses out. */
  private shortfall(x: number, team: number): number {
    if (!this.season[x] || !this.season[team]) return 0;
    return Math.max(0, Math.ceil((this.banked[x] * this.season[team]) / this.season[x]) - this.banked[team]);
  }

  /** Per chaser: halves still needed after beating everyone outside the group, and its games inside it. */
  private chase(x: number, chasers: number[]) {
    const inGroup = this.ids.map(() => false);
    for (const t of chasers) inGroup[t] = true;
    const outside = this.ids.map(() => 0);
    const inside = this.ids.map(() => 0);
    const pairs: [number, number][] = [];
    const index: number[] = [];
    this.games.forEach(([home, away], g) => {
      const [h, a] = [home >= 0 && inGroup[home], away >= 0 && inGroup[away]];
      if (h && a) {
        pairs.push([home, away]);
        index.push(g);
        inside[home]++;
        inside[away]++;
      } else if (h) outside[home]++;
      else if (a) outside[away]++;
    });
    const needed = this.ids.map((_, t) => (inGroup[t] ? Math.max(0, this.shortfall(x, t) - 2 * outside[t]) : 0));
    return { inGroup, inside, pairs, index, needed };
  }

  /** With `x` losing out, can all of `chasers` finish level with it or above? */
  private canAllCatch(x: number, chasers: number[]): boolean {
    const { inside, pairs, needed } = this.chase(x, chasers);
    // Needing halves from the games inside the group is the same as a limit on the halves given away there.
    const limit = needed.map((need, t) => 2 * inside[t] - need);
    if (chasers.some((t) => limit[t] < 0)) return false;
    return halvesFit(pairs, limit);
  }

  /**
   * Results with `x` losing out and all of `chasers` finishing level with it
   * or above: strictly above where that works, as in `planHoldBelow`.
   */
  private planAllCatch(x: number, chasers: number[], random: () => number, levelChance: number): Plan | null {
    const { inGroup, inside, pairs, index, needed } = this.chase(x, chasers);
    // Each game inside the group is shared out by the halves a team gives away.
    const level = needed.map((need, t) => 2 * inside[t] - need);
    if (chasers.some((t) => level[t] < 0)) return null;
    const above = level.map((halves, t) => (inGroup[t] && halves >= 1 && random() >= levelChance ? halves - 1 : halves));
    const given = shareGames(pairs, above, random) ?? shareGames(pairs, level, random);
    if (!given) return null;

    const plan: Plan = new Int8Array(this.games.length).fill(-1);
    this.games.forEach(([home, away], g) => {
      if (home === x) plan[g] = 0;
      else if (away === x) plan[g] = 1;
      else if (home >= 0 && away >= 0 && inGroup[home] !== inGroup[away]) plan[g] = inGroup[home] ? 1 : 0;
      else if (home < 0 || away < 0) plan[g] = home >= 0 && inGroup[home] ? 1 : away >= 0 && inGroup[away] ? 0 : -1;
    });
    index.forEach((g, i) => {
      plan[g] = given[i] === 1 ? 2 : given[i] === 2 ? 0 : 1;
    });
    return plan;
  }

  /**
   * Missing the playoffs takes a division rival finishing level or above,
   * plus three teams that did not win a division doing the same; each of
   * those from another division brings its division's winner along. These
   * are the smallest such groups the records allow.
   */
  private missSets(x: number): number[][] {
    const cached = this.chaseSets.get(x);
    if (cached) return cached;

    const able = (t: number) => this.shortfall(x, t) <= 2 * this.left[t];
    const divisions = this.rivals[x].map((members) => members.filter(able));
    const found: number[][] = [];
    // A division with k teams in the group adds k - 1 that did not win it. Three are needed.
    const build = (d: number, group: number[], count: number) => {
      if (count > 3) return;
      if (d === divisions.length) {
        if (count === 3 && this.canAllCatch(x, group)) found.push(group);
        return;
      }
      const own = d === 0;
      if (!own) build(d + 1, group, count);
      for (let size = own ? 1 : 2; size <= divisions[d].length; size++) {
        for (const pick of choose(divisions[d], size)) build(d + 1, [...group, ...pick], count + size - 1);
      }
    };
    build(0, [], 0);
    this.chaseSets.set(x, found);
    return found;
  }

  // ---------------------------------------------------------------------------
  // Questions
  // ---------------------------------------------------------------------------

  /** False only when the records prove the team cannot win this prize. */
  canWin(teamId: string, prize: Prize): boolean {
    const x = this.number.get(teamId);
    if (x === undefined) return false;
    const [division, ...others] = this.rivals[x];
    if (prize === 'topSeed') return this.canHoldBelow(x, [...division, ...others.flat()]);
    if (prize === 'division') return this.canHoldBelow(x, division);
    return this.canHoldBelow(x, division) || this.wildCardFreeSets(x).length > 0;
  }

  /** False only when the records prove the team has won this prize already. */
  canMiss(teamId: string, prize: Prize): boolean {
    const x = this.number.get(teamId);
    if (x === undefined) return true;
    const [division, ...others] = this.rivals[x];
    const able = (t: number) => this.shortfall(x, t) <= 2 * this.left[t];
    if (prize === 'topSeed') return [...division, ...others.flat()].some(able);
    if (prize === 'division') return division.some(able);
    return this.missSets(x).length > 0;
  }

  /**
   * Results under which the records let the team win the prize, the rest left
   * to chance. Null when there are none. Each
   * call can give a different plan; the first (`attempt` 0) keeps every rival
   * it can strictly below, later ones let some finish level.
   */
  planToWin(teamId: string, prize: Prize, random: () => number, attempt = 0): Plan | null {
    const x = this.number.get(teamId);
    if (x === undefined) return null;
    const [division, ...others] = this.rivals[x];
    const everyone = [...division, ...others.flat()];
    const levelChance = attempt === 0 ? 0 : random() * random();
    if (prize === 'topSeed') return this.planHoldBelow(x, everyone, random, levelChance);
    if (prize === 'division') return this.planHoldBelow(x, division, random, levelChance);

    // The division title is one way in; a wild card with some set of teams above is another.
    const freeSets = this.wildCardFreeSets(x);
    const ways = freeSets.length + (this.canHoldBelow(x, division) ? 1 : 0);
    if (!ways) return null;
    const pick = Math.floor(random() * ways);
    if (pick === freeSets.length) return this.planHoldBelow(x, division, random, levelChance);
    const free = freeSets[pick];
    return this.planHoldBelow(x, everyone.filter((t) => !free.includes(t)), random, levelChance);
  }

  /** Results under which the records let the team miss the prize, the rest left to chance. */
  planToMiss(teamId: string, prize: Prize, random: () => number, attempt = 0): Plan | null {
    const x = this.number.get(teamId);
    if (x === undefined) return null;
    const [division, ...others] = this.rivals[x];
    const pickFrom = <T>(items: T[]): T | undefined => items[Math.floor(random() * items.length)];
    const levelChance = attempt === 0 ? 0 : random() * random();
    if (prize === 'playoffs') {
      const group = pickFrom(this.missSets(x));
      return group ? this.planAllCatch(x, group, random, levelChance) : null;
    }
    // One team finishing level or above is enough to put the division, or the first seed, in doubt.
    const pool = prize === 'division' ? division : [...division, ...others.flat()];
    const chaser = pickFrom(pool.filter((t) => this.shortfall(x, t) <= 2 * this.left[t]));
    return chaser === undefined ? null : this.planAllCatch(x, [chaser], random, levelChance);
  }
}
