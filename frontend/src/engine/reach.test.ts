import { describe, expect, it } from 'vitest';
import { divisionOutlook, topSeedOutlook } from './exhaustive';
import { conferenceOf, playedThrough, schedule, split, teams } from './madeUpSeason';
import { createRandom, simulateSeason } from './monteCarlo';
import { Reach, shareGames, shareHalves, type Prize } from './reach';
import { calculateStandings } from './standings';
import { determineDivisionWinners, seedConference, type Season } from './tiebreakers';
import type { DecidedGame, Team } from './types';
import type { PathGame } from './paths';

const PRIZES: Prize[] = ['playoffs', 'division', 'topSeed'];

/**
 * The slow way, for one conference: try every result of its open games, and
 * for each team see whether some season gives it each prize, and whether some
 * season keeps it from each. A tie that wins and losses cannot settle is
 * handed to the team when asking whether it can win, and away from it when
 * asking whether it can miss.
 */
function bruteForce(decided: DecidedGame[], open: PathGame[], conference: string) {
  const members = teams.filter((t) => t.conference === conference).map((t) => t.id);
  const none = () => ({ playoffs: false, division: false, topSeed: false });
  const canWin = new Map(members.map((id) => [id, none()]));
  const canMiss = new Map(members.map((id) => [id, none()]));
  const teamById = new Map(teams.map((t) => [t.id, t]));

  for (let bits = 0; bits < 2 ** open.length; bits++) {
    const games = decided.concat(
      open.map((g, i) => ({ home: g.home, away: g.away, homeScore: (bits >> i) & 1, awayScore: 1 - ((bits >> i) & 1) }))
    );
    const standings = calculateStandings(games, teams);
    for (const id of members) {
      for (const winning of [true, false]) {
        const season: Season = {
          games,
          teams,
          teamById,
          standings,
          random: () => 0,
          undecided: (ids) => (winning ? (ids.includes(id) ? id : ids[0]) : (ids.find((other) => other !== id) ?? ids[0])),
        };
        const winners = determineDivisionWinners(season);
        const seeds = seedConference(season, conference, winners);
        const got = {
          playoffs: seeds.includes(id),
          division: [...winners.values()].includes(id),
          topSeed: seeds[0] === id,
        };
        for (const prize of PRIZES) {
          if (winning && got[prize]) canWin.get(id)![prize] = true;
          if (!winning && !got[prize]) canMiss.get(id)![prize] = true;
        }
      }
    }
  }
  return { canWin, canMiss };
}

describe('what a team can still reach', () => {
  // Week 18 plus four week 17 games: about ten open games per conference.
  const keepOpen = new Set(schedule.filter((g) => g.week === 17).slice(0, 4).map((g) => g.id));
  const { decided, open } = split(playedThrough(17, keepOpen));
  const reach = new Reach(teams, calculateStandings(decided, teams), open);

  it.each(['AFC', 'NFC'])('never rules out, or locks in, what trying every season shows otherwise (%s)', (conference) => {
    const mine = open.filter((g) => conferenceOf.get(g.home) === conference || conferenceOf.get(g.away) === conference);
    expect(mine.length).toBeLessThanOrEqual(12);
    const truth = bruteForce(decided, mine, conference);

    const proofs = { out: 0, in: 0, divisionOut: 0, divisionIn: 0, topSeedOut: 0 };
    for (const [id, canWin] of truth.canWin) {
      const canMiss = truth.canMiss.get(id)!;
      for (const prize of PRIZES) {
        // The records alone: a "no" has to be right, a "yes" may be wrong.
        if (!reach.canWin(id, prize)) {
          expect([id, prize, canWin[prize]]).toEqual([id, prize, false]);
          proofs.out++;
        }
        if (!reach.canMiss(id, prize)) {
          expect([id, prize, canMiss[prize]]).toEqual([id, prize, false]);
          proofs.in++;
        }
      }

      // Trying every result of the division's games is exact both ways.
      const winDivision = divisionOutlook(decided, open, teams, id, true);
      const missDivision = divisionOutlook(decided, open, teams, id, false);
      expect([id, winDivision !== 'no']).toEqual([id, canWin.division]);
      expect([id, missDivision !== 'no']).toEqual([id, canMiss.division]);
      if (winDivision === 'no') proofs.divisionOut++;
      if (missDivision === 'no') proofs.divisionIn++;

      const topSeed = topSeedOutlook(decided, open, teams, id);
      if (topSeed === 'no') {
        expect([id, canWin.topSeed]).toEqual([id, false]);
        proofs.topSeedOut++;
      }
    }
    // The made-up season has plenty that is settled, so the checks above are not empty.
    expect(proofs.out).toBeGreaterThan(0);
    expect(proofs.in).toBeGreaterThan(0);
    expect(proofs.divisionOut).toBeGreaterThan(0);
    expect(proofs.divisionIn + proofs.topSeedOut).toBeGreaterThan(0);
  });

  it('knows that rivals who still play each other cannot both stand still', () => {
    // One game left each: North_1 against an outsider, its two rivals, both on 9 wins, against
    // each other. One rival will reach 10 wins, or both 9.5.
    const made: Team[] = ['AFC', 'NFC'].flatMap((conference) =>
      ['North', 'South', 'East', 'West'].flatMap((division) =>
        [1, 2, 3, 4].map((n) => {
          const id = `${conference}_${division}_${n}`;
          return { id, abbreviation: id, name: id, display_name: id, location: '', conference, division };
        })
      )
    );
    const [first, second, third] = ['AFC_North_1', 'AFC_North_2', 'AFC_North_3'];
    const record = (wins: number, losses: number, ties = 0) => ({ wins, losses, ties });
    const records = new Map(made.map((t) => [t.id, record(0, 16)]));
    for (const id of [second, third]) records.set(id, record(9, 7));

    const games = [
      { home: first, away: 'NFC_North_1' },
      { home: second, away: third },
    ];
    // At 8-8, North_1 tops out at 9 wins. Neither rival is ahead of that yet, but one will be.
    records.set(first, record(8, 8));
    expect(new Reach(made, records, games).canWin(first, 'division')).toBe(false);
    // At 9-7 it can finish level with whichever rival wins.
    records.set(first, record(9, 7));
    expect(new Reach(made, records, games).canWin(first, 'division')).toBe(true);

    // 8-7-1 with a win to come is 9.5 wins: both rivals fit under that only if they tie.
    records.set(first, record(8, 7, 1));
    const tight = new Reach(made, records, games);
    expect(tight.canWin(first, 'division')).toBe(true);
    const plan = tight.planToWin(first, 'division', createRandom(1));
    expect(plan && [...plan]).toEqual([1, 2]);
  });

  it('shares games out without a tie when it can, and with one when it must', () => {
    const random = createRandom(2);
    // Two teams, one game: a full win fits under a limit of 2 halves for either.
    expect(shareHalves([[0, 1]], [2, 0])).toEqual([2]);
    expect(shareHalves([[0, 1]], [1, 1])).toEqual([1]);
    expect(shareHalves([[0, 1]], [1, 0])).toBeNull();
    expect(shareGames([[0, 1]], [1, 1], random)).toEqual([1]);
    // Three games round a triangle, each team allowed one win: every team wins exactly once.
    const taken = shareGames([[0, 1], [1, 2], [2, 0]], [2, 2, 2], random)!;
    expect(taken.every((halves) => halves === 0 || halves === 2)).toBe(true);
    expect(taken.filter((halves, g) => halves === 2 && g === 0).length + (taken[2] === 0 ? 1 : 0)).toBe(1);
  });
});

describe('odds of exactly 0% or 100%', () => {
  const keepOpen = new Set(schedule.filter((g) => g.week >= 15).map((g) => g.id));
  const games = playedThrough(18, keepOpen);
  const n = 400;
  const { team_stats, paths } = simulateSeason(games, teams, { numSimulations: n, seed: 21 });
  const odds = (id: string): Record<Prize, number> => ({
    playoffs: team_stats[id].playoff_probability,
    division: team_stats[id].division_win_probability,
    topSeed: team_stats[id].first_seed_probability,
  });

  it('are settled as proven, or as contradicted by a season that was found, never both', () => {
    let proven = 0;
    let found = 0;
    for (const team of teams) {
      const path = paths.teams[team.id];
      for (const prize of PRIZES) {
        const value = odds(team.id)[prize];
        if (path.proven[prize] === 'clinched') expect([team.id, prize, value]).toEqual([team.id, prize, 1]);
        if (path.proven[prize] === 'out') expect([team.id, prize, value]).toEqual([team.id, prize, 0]);
        if (path.found[prize]) {
          expect([0, 1]).toContain(value);
          expect(path.proven[prize]).toBeNull();
          found++;
        }
        if (path.proven[prize]) proven++;
      }
      // One prize depends on another.
      if (path.proven.topSeed === 'clinched') expect(path.proven.division).toBe('clinched');
      if (path.proven.division === 'clinched') expect(path.proven.playoffs).toBe('clinched');
      if (path.proven.playoffs === 'out') expect(path.proven.division).toBe('out');
      if (path.proven.division === 'out') expect(path.proven.topSeed).toBe('out');
    }
    expect(proven).toBeGreaterThan(0);
    expect(found).toBeGreaterThan(0);
  });

  it('leave a team alive when a season was found that goes against the main run', () => {
    for (const team of teams) {
      const path = paths.teams[team.id];
      if (path.found.playoffs) expect(path.status).toBe('alive');
      if (path.proven.playoffs === 'clinched') expect(path.status).toBe('clinched');
      if (path.proven.playoffs === 'out') expect(path.status).toBe('eliminated');
    }
  });
});
