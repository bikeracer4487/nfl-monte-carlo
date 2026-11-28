/**
 * Standings: overall, division and conference records, points, head-to-head
 * records, strength of victory and strength of schedule.
 */

import { recordPct, winnerOf, type DecidedGame, type Record3, type StandingsMap, type Team, type TeamStanding } from './types';

const emptyStanding = (teamId: string): TeamStanding => ({
  teamId,
  wins: 0,
  losses: 0,
  ties: 0,
  divisionWins: 0,
  divisionLosses: 0,
  divisionTies: 0,
  conferenceWins: 0,
  conferenceLosses: 0,
  conferenceTies: 0,
  pointsFor: 0,
  pointsAgainst: 0,
  headToHead: new Map(),
  strengthOfVictory: 0,
  strengthOfSchedule: 0,
  winPct: 0,
  divisionPct: 0,
  conferencePct: 0,
  netPoints: 0,
});

const bumpH2H = (s: TeamStanding, opponent: string, index: 0 | 1 | 2) => {
  let rec = s.headToHead.get(opponent);
  if (!rec) {
    rec = [0, 0, 0] as Record3;
    s.headToHead.set(opponent, rec);
  }
  rec[index] += 1;
};

/**
 * Build standings from decided games.
 *
 * @param games Games with a result (real, what-if or simulated)
 * @param teams All teams; games involving unknown teams are skipped
 */
export function calculateStandings(games: DecidedGame[], teams: Team[]): StandingsMap {
  const standings: StandingsMap = new Map();
  const teamById = new Map<string, Team>();
  for (const t of teams) {
    standings.set(t.id, emptyStanding(t.id));
    teamById.set(t.id, t);
  }

  const beaten = new Map<string, string[]>();
  const opponents = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, k: string, v: string) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };

  for (const g of games) {
    const homeTeam = teamById.get(g.home);
    const awayTeam = teamById.get(g.away);
    if (!homeTeam || !awayTeam) continue;
    const home = standings.get(g.home)!;
    const away = standings.get(g.away)!;

    const division = homeTeam.conference === awayTeam.conference && homeTeam.division === awayTeam.division;
    const conference = homeTeam.conference === awayTeam.conference;
    const winner = winnerOf(g);

    if (winner === 'tie') {
      home.ties++;
      away.ties++;
      if (division) {
        home.divisionTies++;
        away.divisionTies++;
      }
      if (conference) {
        home.conferenceTies++;
        away.conferenceTies++;
      }
      bumpH2H(home, g.away, 2);
      bumpH2H(away, g.home, 2);
    } else {
      const [w, l] = winner === 'home' ? [home, away] : [away, home];
      w.wins++;
      l.losses++;
      if (division) {
        w.divisionWins++;
        l.divisionLosses++;
      }
      if (conference) {
        w.conferenceWins++;
        l.conferenceLosses++;
      }
      bumpH2H(w, l.teamId, 0);
      bumpH2H(l, w.teamId, 1);
      push(beaten, w.teamId, l.teamId);
    }

    if (g.homeScore != null && g.awayScore != null) {
      home.pointsFor += g.homeScore;
      home.pointsAgainst += g.awayScore;
      away.pointsFor += g.awayScore;
      away.pointsAgainst += g.homeScore;
    }

    push(opponents, g.home, g.away);
    push(opponents, g.away, g.home);
  }

  for (const s of standings.values()) {
    s.winPct = recordPct(s.wins, s.losses, s.ties);
    s.divisionPct = recordPct(s.divisionWins, s.divisionLosses, s.divisionTies);
    s.conferencePct = recordPct(s.conferenceWins, s.conferenceLosses, s.conferenceTies);
    s.netPoints = s.pointsFor - s.pointsAgainst;
  }

  // Strength of victory / schedule: average win% of opponents beaten / played.
  const avgPct = (ids: string[] | undefined) =>
    ids && ids.length ? ids.reduce((sum, id) => sum + standings.get(id)!.winPct, 0) / ids.length : 0;
  for (const s of standings.values()) {
    s.strengthOfVictory = avgPct(beaten.get(s.teamId));
    s.strengthOfSchedule = avgPct(opponents.get(s.teamId));
  }

  return standings;
}
