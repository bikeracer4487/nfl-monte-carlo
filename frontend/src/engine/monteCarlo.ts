/**
 * Monte Carlo simulation of the rest of the NFL season.
 *
 * Every game without a result is a 50/50 coin flip. Scores are drawn from a
 * Poisson distribution and adjusted so the coin-flip winner scores more; the
 * scores feed the points-based tiebreakers.
 */

import {
  MIN_RUNG_SEASONS,
  provenStatuses,
  type LadderRung,
  type PathGame,
  type PathStatus,
  type PathsData,
  type ProvenPrizes,
} from './paths';
import { divisionOutlook, topSeedOutlook } from './exhaustive';
import { Reach, type Plan, type Prize } from './reach';
import { MAX_WEEK_GAMES, recordScenarios, simulatedScenarios, weekGames, type ConferenceScenarios } from './scenarios';
import { calculateStandings } from './standings';
import { determineDivisionWinners, seedConference, type Season } from './tiebreakers';
import { CONFERENCES, toDecided, type DecidedGame, type Game, type Team } from './types';

/** Average points per team per game. */
export const POINTS_MEAN = 24;

export interface TeamSimulationStats {
  playoff_probability: number;
  division_win_probability: number;
  first_seed_probability: number;
  average_wins: number;
  /** Seed (1-7) -> probability. */
  seed_probabilities: Record<number, number>;
}

export interface SimulationResult {
  num_simulations: number;
  /** Seconds. */
  execution_time: number;
  team_stats: Record<string, TeamSimulationStats>;
  /** What each team needs: playoff rates by final record and by game result. */
  paths: PathsData;
}

export interface SimulateOptions {
  numSimulations: number;
  /** Fixed seed for reproducible runs. */
  seed?: number;
  /** Called with whole percentages 0-100 as the run advances. */
  onProgress?: (percent: number) => void;
  /** Checked between seasons; return true to stop. */
  shouldCancel?: () => boolean;
}

export class SimulationCancelledError extends Error {
  constructor() {
    super('Simulation cancelled');
    this.name = 'SimulationCancelledError';
  }
}

/** Small, fast seeded PRNG (mulberry32). Returns floats in [0, 1). */
export function createRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Poisson draw (Knuth's method; fine for a mean around 24). */
export function poisson(mean: number, random: () => number): number {
  const limit = Math.exp(-mean);
  let k = 0;
  let p = random();
  while (p > limit) {
    k++;
    p *= random();
  }
  return k;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, Math.round(value)));

/**
 * Winning out and losing out are rare in the main run when a team has many
 * games left, so each is simulated directly until it has this many seasons.
 */
const endRungSeasons = (numSimulations: number) => clamp(numSimulations / 20, MIN_RUNG_SEASONS, 100);

/**
 * Seasons to try, laid out in a team's favor (or against it), when the main
 * run gave it exactly 0% (or 100%) for something the records still allow.
 */
const searchSeasons = (numSimulations: number) => clamp(numSimulations / 20, 100, 5000);

const PRIZES: Prize[] = ['playoffs', 'division', 'topSeed'];

/**
 * Simulate the season many times and report playoff odds per team.
 *
 * Games that were played, or have a complete what-if score, keep that result
 * in every simulation. Overrides missing a score are ignored.
 */
export function simulateSeason(games: Game[], teams: Team[], options: SimulateOptions): SimulationResult {
  const { numSimulations, onProgress, shouldCancel } = options;
  const started = performance.now();
  const random = createRandom(options.seed ?? Math.floor(Math.random() * 2 ** 32));

  const decided: DecidedGame[] = [];
  const remaining: Game[] = [];
  for (const g of games) {
    const d = toDecided(g);
    if (d) decided.push(d);
    else remaining.push(g);
  }

  // Reused every season: only the scores change.
  const simulated: DecidedGame[] = remaining.map((g) => ({
    home: g.home_team_id,
    away: g.away_team_id,
    homeScore: 0,
    awayScore: 0,
  }));
  const seasonGames = decided.concat(simulated);
  const teamById = new Map(teams.map((t) => [t.id, t]));

  const counts = new Map(
    teams.map((t) => [t.id, { wins: 0, playoffs: 0, division: 0, seeds: [0, 0, 0, 0, 0, 0, 0, 0] }])
  );

  // Path data. Teams are numbered for the per-season scratch arrays; games
  // involving a team that is not in `teams` are simulated but not tracked.
  const teamNumber = new Map(teams.map((t, i) => [t.id, i]));
  const homeNumber = simulated.map((g) => teamNumber.get(g.home) ?? -1);
  const awayNumber = simulated.map((g) => teamNumber.get(g.away) ?? -1);
  const gamesLeft = teams.map(() => 0);
  for (let i = 0; i < simulated.length; i++) {
    if (homeNumber[i] >= 0) gamesLeft[homeNumber[i]]++;
    if (awayNumber[i] >= 0) gamesLeft[awayNumber[i]]++;
  }
  const ladders: LadderRung[][] = gamesLeft.map((left) =>
    Array.from({ length: left + 1 }, () => ({ seasons: 0, playoffs: 0 }))
  );
  const homeWinCounts = simulated.map(() => 0);
  const playoffsWhenHomeWon = teams.map(() => simulated.map(() => 0));
  // This season only: wins in the simulated games, and whether the home team won each.
  const seasonWins = teams.map(() => 0);
  const homeWon = simulated.map(() => false);

  // Per conference: its next week's open games, and for each way those went
  // (bit i set = home team won game i), the seasons and each team's playoff seasons.
  const openGames: PathGame[] = remaining.map((g) => ({
    id: g.id,
    week: g.week,
    home: g.home_team_id,
    away: g.away_team_id,
  }));
  const weeks = CONFERENCES.map((conference) => {
    const next = weekGames(openGames, teams, conference);
    const games = next && next.games.length <= MAX_WEEK_GAMES ? next.games : [];
    const combinations = 2 ** games.length;
    return {
      conference,
      week: next?.week ?? 0,
      games,
      gameNumbers: games.map((g) => openGames.indexOf(g)),
      seasons: new Uint32Array(combinations),
      playoffs: new Map(
        teams.filter((t) => t.conference === conference).map((t) => [t.id, new Uint32Array(combinations)])
      ),
    };
  });

  /**
   * Play the remaining games and seed both conferences.
   *
   * @param forced A team number whose games are all decided by `forcedWin`
   * @param plan Results laid out for some of the games
   */
  const playSeason = (forced = -1, forcedWin = false, plan?: Plan) => {
    seasonWins.fill(0);
    for (let i = 0; i < simulated.length; i++) {
      const g = simulated[i];
      let homeWins = random() < 0.5;
      if (forced >= 0) {
        if (homeNumber[i] === forced) homeWins = forcedWin;
        else if (awayNumber[i] === forced) homeWins = !forcedWin;
      }
      if (plan && plan[i] >= 0) homeWins = plan[i] === 1;
      let home = poisson(POINTS_MEAN, random);
      let away = poisson(POINTS_MEAN, random);
      if (plan && plan[i] === 2) {
        // A laid-out tie. No season that is counted has one, so the tallies below are not kept for it.
        g.homeScore = home;
        g.awayScore = home;
        homeWon[i] = false;
        continue;
      }
      if (homeWins && away >= home) home = away + 1;
      else if (!homeWins && home >= away) away = home + 1;
      g.homeScore = home;
      g.awayScore = away;

      homeWon[i] = homeWins;
      const winner = homeWins ? homeNumber[i] : awayNumber[i];
      if (winner >= 0) seasonWins[winner]++;
    }

    const standings = calculateStandings(seasonGames, teams);
    const season: Season = { games: seasonGames, teams, teamById, standings, random };
    const divisionWinners = determineDivisionWinners(season);
    const seeds = CONFERENCES.map((conference) => seedConference(season, conference, divisionWinners));
    return { standings, divisionWinners, seeds };
  };

  // The main run fills 0-90% of the progress bar; the extra seasons for the
  // ends of each ladder take the rest.
  const MAIN_SHARE = 90;
  const progressEvery = Math.max(1, Math.floor(numSimulations / 100));
  let lastPercent = -1;
  const report = (percent: number) => {
    if (percent > lastPercent) {
      onProgress?.(percent);
      lastPercent = percent;
    }
  };

  for (let sim = 0; sim < numSimulations; sim++) {
    if (sim % progressEvery === 0) {
      if (shouldCancel?.()) throw new SimulationCancelledError();
      report(Math.floor((sim / numSimulations) * MAIN_SHARE));
    }

    const { standings, divisionWinners, seeds } = playSeason();

    for (const [id, st] of standings) counts.get(id)!.wins += st.wins;
    for (const id of divisionWinners.values()) counts.get(id)!.division++;

    for (let i = 0; i < simulated.length; i++) if (homeWon[i]) homeWinCounts[i]++;
    for (let t = 0; t < teams.length; t++) ladders[t][seasonWins[t]].seasons++;

    seeds.forEach((conferenceSeeds, conferenceNumber) => {
      const week = weeks[conferenceNumber];
      let combination = 0;
      week.gameNumbers.forEach((g, bit) => {
        if (homeWon[g]) combination |= 1 << bit;
      });
      week.seasons[combination]++;

      conferenceSeeds.forEach((id, i) => {
        const c = counts.get(id)!;
        c.playoffs++;
        c.seeds[i + 1]++;

        const t = teamNumber.get(id)!;
        ladders[t][seasonWins[t]].playoffs++;
        const whenHomeWon = playoffsWhenHomeWon[t];
        for (let g = 0; g < simulated.length; g++) if (homeWon[g]) whenHomeWon[g]++;
        week.playoffs.get(id)![combination]++;
      });
    });
  }

  // Clinched and eliminated, where the records prove it.
  const n = numSimulations;
  const current = calculateStandings(decided, teams);
  const proven = provenStatuses(teams, current, new Map(teams.map((t, i) => [t.id, gamesLeft[i]])));
  // With no games left the main run is the answer (a coin toss can still split it).
  const seasonOver = simulated.length === 0 && n > 0;

  // Extra seasons with one team winning out, then losing out, to give the ends
  // of its ladder enough seasons to read. Teams go in id order so the result
  // does not depend on the order of `teams`.
  const order = teams.map((_, i) => i).sort((a, b) => (teams[a].id < teams[b].id ? -1 : 1));
  const plan: { team: number; win: boolean; seasons: number }[] = [];
  for (const t of order) {
    const id = teams[t].id;
    const { clinched, eliminated } = proven.get(id)!;
    if (!gamesLeft[t] || clinched || eliminated || !n) continue;
    for (const win of [true, false]) {
      const rung = ladders[t][win ? gamesLeft[t] : 0];
      const wanted = endRungSeasons(n);
      if (rung.seasons < wanted) plan.push({ team: t, win, seasons: wanted - rung.seasons });
    }
  }

  const extraTotal = plan.reduce((sum, p) => sum + p.seasons, 0);
  let extraDone = 0;
  for (const { team, win, seasons } of plan) {
    const rung = ladders[team][win ? gamesLeft[team] : 0];
    const id = teams[team].id;
    for (let i = 0; i < seasons; i++, extraDone++) {
      if (extraDone % progressEvery === 0) {
        if (shouldCancel?.()) throw new SimulationCancelledError();
        report(MAIN_SHARE + Math.floor((extraDone / extraTotal) * (100 - MAIN_SHARE)));
      }
      const { seeds } = playSeason(team, win);
      rung.seasons++;
      if (seeds.some((conferenceSeeds) => conferenceSeeds.includes(id))) rung.playoffs++;
    }
  }

  // Odds of exactly 0% or 100% are settled one way or the other where
  // possible. First by proof: the records, counting that rivals still have to
  // play each other, may rule the prize out or lock it in. Failing that, by
  // example: seasons are laid out in the team's favor (or against it) and
  // played, looking for one where the tiebreakers agree.
  const byId = [...teams].sort((a, b) => (a.id < b.id ? -1 : 1));
  const reach = new Reach(byId, current, simulated);
  const prizes = new Map<string, ProvenPrizes>();
  const foundFor = new Map<string, Record<Prize, boolean>>();
  const tries = searchSeasons(n);
  for (const team of byId) {
    const id = team.id;
    const c = counts.get(id)!;
    const proof = proven.get(id)!;
    const held: ProvenPrizes = { playoffs: null, division: null, topSeed: null };
    const found: Record<Prize, boolean> = { playoffs: false, division: false, topSeed: false };
    const seasonsWon: Record<Prize, number> = { playoffs: c.playoffs, division: c.division, topSeed: c.seeds[1] };
    const provenIn: Record<Prize, boolean> = {
      playoffs: proof.clinched,
      division: proof.clinchedDivision,
      topSeed: proof.clinchedTopSeed,
    };
    const provenOut: Record<Prize, boolean> = {
      playoffs: proof.eliminated,
      division: proof.noDivision,
      topSeed: proof.noTopSeed,
    };
    const won = (prize: Prize, season: ReturnType<typeof playSeason>): boolean => {
      if (prize === 'division') return [...season.divisionWinners.values()].includes(id);
      return season.seeds.some((seeds) => (prize === 'topSeed' ? seeds[0] === id : seeds.includes(id)));
    };

    for (const prize of PRIZES) {
      const count = seasonsWon[prize];
      if (!n || (count > 0 && count < n)) continue;
      const never = count === 0;
      if (seasonOver) {
        // With no games left the main run is the answer.
        held[prize] = never ? 'out' : 'clinched';
        continue;
      }
      if (never ? provenOut[prize] || !reach.canWin(id, prize) : provenIn[prize] || !reach.canMiss(id, prize)) {
        held[prize] = never ? 'out' : 'clinched';
        continue;
      }
      if (prize === 'division') {
        // A division title turns on four teams' games, few enough to try every result.
        const outlook = divisionOutlook(decided, simulated, teams, id, never);
        if (outlook === 'no') {
          held[prize] = never ? 'out' : 'clinched';
          continue;
        }
        if (outlook === 'yes') {
          found[prize] = true;
          continue;
        }
      }
      for (let i = 0; i < tries && !found[prize]; i++) {
        if (shouldCancel?.()) throw new SimulationCancelledError();
        const laidOut = never ? reach.planToWin(id, prize, random, i) : reach.planToMiss(id, prize, random, i);
        if (!laidOut) break;
        if (won(prize, playSeason(-1, false, laidOut)) === never) found[prize] = true;
      }
      // No example of a first seed. Work through who could finish level with
      // the team: that either rules it out or lays out seasons worth playing.
      if (prize === 'topSeed' && never && !found[prize]) {
        const outlook = topSeedOutlook(
          decided,
          simulated,
          teams,
          id,
          (laidOut) => won(prize, playSeason(-1, false, laidOut)),
          random
        );
        if (outlook === 'no') held[prize] = 'out';
        else if (outlook === 'yes') found[prize] = true;
      }
    }

    // One prize settles another: no playoffs means no division title, and so on.
    if (held.playoffs === 'out') held.division = 'out';
    if (held.division === 'out') held.topSeed = 'out';
    if (held.topSeed === 'clinched') held.division = 'clinched';
    if (held.division === 'clinched') held.playoffs = 'clinched';
    prizes.set(id, held);
    foundFor.set(id, found);
  }

  report(100);

  // This week's scenarios: those the records prove, then those every simulated season agreed on.
  const leftById = new Map(teams.map((t, i) => [t.id, gamesLeft[i]]));
  const scenarios: Record<string, ConferenceScenarios> = {};
  for (const week of weeks) {
    const fromRecords = recordScenarios(teams, week.conference, current, leftById, week.games);
    const fromSeasons = simulatedScenarios(week.games, week.seasons, week.playoffs, fromRecords);
    const byTeam: ConferenceScenarios['teams'] = {};
    for (const id of week.playoffs.keys()) byTeam[id] = { ...fromRecords[id], ...fromSeasons[id] };
    scenarios[week.conference] = {
      conference: week.conference,
      week: week.week,
      games: week.games,
      method: 'records',
      teams: byTeam,
    };
  }

  const team_stats: Record<string, TeamSimulationStats> = {};
  const pathTeams: PathsData['teams'] = {};
  teams.forEach((team, t) => {
    const id = team.id;
    const c = counts.get(id)!;
    const seed_probabilities: Record<number, number> = {};
    for (let seed = 1; seed <= 7; seed++) seed_probabilities[seed] = n ? c.seeds[seed] / n : 0;
    team_stats[id] = {
      playoff_probability: n ? c.playoffs / n : 0,
      division_win_probability: n ? c.division / n : 0,
      first_seed_probability: n ? c.seeds[1] / n : 0,
      average_wins: n ? c.wins / n : 0,
      seed_probabilities,
    };

    const ladder = ladders[t];
    const held = prizes.get(id)!;
    const found = foundFor.get(id)!;
    // In and out of the playoffs both seen: in the main run, with the team
    // winning or losing out, or in a season laid out to show it.
    const madeIt = ladder.some((rung) => rung.playoffs > 0) || (c.playoffs === 0 && found.playoffs);
    const missed = ladder.some((rung) => rung.playoffs < rung.seasons) || (c.playoffs === n && found.playoffs);
    let status: PathStatus = 'alive';
    if (held.playoffs === 'clinched') status = 'clinched';
    else if (held.playoffs === 'out') status = 'eliminated';
    else if (n && !missed) status = 'always-in';
    else if (n && !madeIt) status = 'always-out';

    const st = current.get(id)!;
    pathTeams[id] = {
      status,
      proven: held,
      found,
      wins: st.wins,
      losses: st.losses,
      ties: st.ties,
      remaining: gamesLeft[t],
      playoffs: c.playoffs,
      ladder,
      playoffsWhenHomeWon: playoffsWhenHomeWon[t],
    };
  });

  return {
    num_simulations: n,
    execution_time: (performance.now() - started) / 1000,
    team_stats,
    paths: {
      games: openGames,
      homeWins: homeWinCounts,
      teams: pathTeams,
      scenarios,
    },
  };
}
