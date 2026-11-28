/**
 * Monte Carlo simulation of the rest of the NFL season.
 *
 * Every game without a result is a 50/50 coin flip. Scores are drawn from a
 * Poisson distribution and adjusted so the coin-flip winner scores more; the
 * scores feed the points-based tiebreakers.
 */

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

  const progressEvery = Math.max(1, Math.floor(numSimulations / 100));
  let lastPercent = -1;

  for (let sim = 0; sim < numSimulations; sim++) {
    if (sim % progressEvery === 0) {
      if (shouldCancel?.()) throw new SimulationCancelledError();
      const pct = Math.floor((sim / numSimulations) * 100);
      if (pct > lastPercent) {
        onProgress?.(pct);
        lastPercent = pct;
      }
    }

    for (const g of simulated) {
      const homeWins = random() < 0.5;
      let home = poisson(POINTS_MEAN, random);
      let away = poisson(POINTS_MEAN, random);
      if (homeWins && away >= home) home = away + 1;
      else if (!homeWins && home >= away) away = home + 1;
      g.homeScore = home;
      g.awayScore = away;
    }

    const standings = calculateStandings(seasonGames, teams);
    const season: Season = { games: seasonGames, teams, teamById, standings, random };

    for (const [id, st] of standings) counts.get(id)!.wins += st.wins;

    const divisionWinners = determineDivisionWinners(season);
    for (const id of divisionWinners.values()) counts.get(id)!.division++;

    for (const conference of CONFERENCES) {
      seedConference(season, conference, divisionWinners).forEach((id, i) => {
        const c = counts.get(id)!;
        c.playoffs++;
        c.seeds[i + 1]++;
      });
    }
  }

  onProgress?.(100);

  const n = numSimulations;
  const team_stats: Record<string, TeamSimulationStats> = {};
  for (const [id, c] of counts) {
    const seed_probabilities: Record<number, number> = {};
    for (let seed = 1; seed <= 7; seed++) seed_probabilities[seed] = n ? c.seeds[seed] / n : 0;
    team_stats[id] = {
      playoff_probability: n ? c.playoffs / n : 0,
      division_win_probability: n ? c.division / n : 0,
      first_seed_probability: n ? c.seeds[1] / n : 0,
      average_wins: n ? c.wins / n : 0,
      seed_probabilities,
    };
  }

  return {
    num_simulations: n,
    execution_time: (performance.now() - started) / 1000,
    team_stats,
  };
}
