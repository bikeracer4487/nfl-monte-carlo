import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { ChevronDown } from 'lucide-react';
import { useSimulation } from '../context/SimulationContext';
import {
  MIN_RUNG_SEASONS,
  gameSwings,
  pathThresholds,
  type GameSwing,
  type PathStatus,
  type PathsData,
  type TeamPath,
} from '../engine/paths';
import type { Team } from '../lib/api';
import { formatProbability } from '../lib/format';
import { useTeamMap, type TeamMap } from '../lib/teams';
import { PageHeader, Segmented, TeamBadge } from '../components/ui';
import { SimulationBanners, SimulationRunner } from '../components/SimulationRunner';

const GROUPINGS = ['conference', 'division'] as const;
type Grouping = (typeof GROUPINGS)[number];

const CONFERENCES = ['AFC', 'NFC'] as const;
const DIVISIONS = ['East', 'North', 'South', 'West'] as const;

/** Other teams' games listed per team. */
const HELP_GAMES = 5;

// -----------------------------------------------------------------------------
// Wording
// -----------------------------------------------------------------------------

/** The team's record after winning `wins` of its remaining games. */
const recordAfter = (path: TeamPath, wins: number): string => {
  const record = `${path.wins + wins}-${path.losses + path.remaining - wins}`;
  return path.ties ? `${record}-${path.ties}` : record;
};

const rate = (playoffs: number, seasons: number) => formatProbability(seasons ? playoffs / seasons : 0);

const count = (n: number, one: string, many: string) => `${n} more ${n === 1 ? one : many}`;

/** "winning out" and "losing out", or the plain version when one game is left. */
const winningOut = (path: TeamPath) => (path.remaining === 1 ? 'winning their last game' : 'winning out');
const losingOut = (path: TeamPath) => (path.remaining === 1 ? 'losing their last game' : 'losing out');
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/**
 * Playoff odds from the main run. A team seen both in and out of the playoffs
 * never reads as a flat 0% or 100%, even if the main run alone came out that way.
 */
const playoffOdds = (path: TeamPath, numSimulations: number): string => {
  const odds = numSimulations ? path.playoffs / numSimulations : 0;
  if (path.status !== 'alive') return formatProbability(odds);
  return formatProbability(Math.min(1 - 1e-9, Math.max(1e-9, odds)));
};

/** What gets a team in and what puts it out, read off its ladder. */
const describeAlive = (path: TeamPath): { getsIn: string; goesOut: string } => {
  const { ladder, remaining } = path;
  const { winsToGetIn, winsStillOut } = pathThresholds(ladder);
  const top = ladder[remaining];
  const bottom = ladder[0];

  if (remaining === 0) {
    const odds = rate(bottom.playoffs, bottom.seasons);
    return {
      getsIn: `Out of their hands. With no games left, other results got them in ${odds} of the time.`,
      goesOut: 'Other results going against them.',
    };
  }

  let getsIn: string;
  if (winsToGetIn === null) {
    getsIn = `Needs help. ${capital(winningOut(path))} (${recordAfter(path, remaining)}) got them in ${rate(top.playoffs, top.seasons)} of the time.`;
  } else if (winsToGetIn === 0) {
    getsIn = 'Got in at every record that came up often enough to judge.';
  } else if (winsToGetIn === remaining) {
    getsIn =
      remaining === 1
        ? `Win their last game (${recordAfter(path, remaining)}) and they got in every time.`
        : `Win out (${recordAfter(path, remaining)}) and they got in every time.`;
  } else {
    getsIn = `${count(winsToGetIn, 'win', 'wins')} (${recordAfter(path, winsToGetIn)} or better) got them in every time.`;
  }

  let goesOut: string;
  if (winsStillOut === null) {
    goesOut = `Not their own results alone. ${capital(losingOut(path))} (${recordAfter(path, 0)}) still got them in ${rate(bottom.playoffs, bottom.seasons)} of the time.`;
  } else if (winsStillOut === remaining) {
    goesOut = 'Missed at every record that came up often enough to judge.';
  } else if (winsStillOut === remaining - 1) {
    goesOut =
      remaining === 1
        ? `A loss in their last game (${recordAfter(path, 0)}) kept them out every time.`
        : `Any loss. Only winning out (${recordAfter(path, remaining)}) ever got them in.`;
  } else {
    const losses = remaining - winsStillOut;
    goesOut = `${count(losses, 'loss', 'losses')} (${recordAfter(path, winsStillOut)} or worse) kept them out every time.`;
  }

  return { getsIn, goesOut };
};

/** One sentence for a team whose simulated seasons all ended the same way. */
const describeSettled = (path: TeamPath, team?: Team): string => {
  const { ladder, remaining } = path;
  switch (path.status) {
    case 'clinched':
      return path.clinchedDivision && team
        ? `Clinched the ${team.conference} ${team.division}. No remaining result can take it away.`
        : 'Clinched a playoff spot. No remaining result can take it away.';
    case 'eliminated':
      return remaining
        ? `Eliminated. Even ${winningOut(path)} (${recordAfter(path, remaining)}) cannot get them in.`
        : 'Eliminated.';
    case 'always-in': {
      const worst = remaining
        ? `, including ${ladder[0].seasons.toLocaleString()} that had them ${losingOut(path)} (${recordAfter(path, 0)})`
        : '';
      return `Made the playoffs in every simulated season${worst}. The records alone do not prove it yet, so this is not marked clinched.`;
    }
    case 'always-out': {
      const best = remaining
        ? `, including ${ladder[remaining].seasons.toLocaleString()} that had them ${winningOut(path)} (${recordAfter(path, remaining)})`
        : '';
      return `Missed the playoffs in every simulated season${best}. The records alone do not rule them out yet, so this is not marked eliminated.`;
    }
    default:
      return '';
  }
};

// -----------------------------------------------------------------------------
// Pieces of a team card
// -----------------------------------------------------------------------------

const STATUS_TAGS: Partial<Record<PathStatus, { label: string; className: string }>> = {
  clinched: { label: 'Clinched', className: 'bg-pos text-navy' },
  'always-in': { label: 'All but in', className: 'text-pos shadow-[inset_0_0_0_2px_var(--color-pos)]' },
  'always-out': { label: 'All but out', className: 'text-mut shadow-[inset_0_0_0_2px_var(--color-mut)]' },
  eliminated: { label: 'Eliminated', className: 'bg-navy-deep text-mut' },
};

const StatusTag = ({ status }: { status: PathStatus }) => {
  const tag = STATUS_TAGS[status];
  if (!tag) return null;
  return (
    <span className={clsx('slant display px-2.5 py-1 text-[13px] tracking-wider', tag.className)}>
      <span className="unslant">{tag.label}</span>
    </span>
  );
};

/** Playoff odds at each final record, best record first. */
const Ladder = ({ path }: { path: TeamPath }) => (
  <div>
    <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-mut">
      Playoff odds by final record
    </h4>
    <ol className="flex flex-wrap gap-[3px]">
      {path.ladder
        .map((rung, wins) => ({ rung, wins }))
        .reverse()
        .map(({ rung, wins }) => {
          const judged = rung.seasons >= MIN_RUNG_SEASONS;
          const share = judged ? rung.playoffs / rung.seasons : 0;
          return (
            <li
              key={wins}
              className="min-w-[66px] flex-1 bg-navy px-2 pb-1.5 pt-2 text-center"
              title={
                judged
                  ? `Made the playoffs in ${rung.playoffs.toLocaleString()} of ${rung.seasons.toLocaleString()} seasons`
                  : 'Came up too rarely to judge'
              }
            >
              <div className="display text-[17px]">{recordAfter(path, wins)}</div>
              <div
                className={clsx(
                  'mt-1 text-sm font-semibold tabular-nums',
                  !judged || share === 0 ? 'text-mut' : share === 1 ? 'text-pos' : 'text-white'
                )}
              >
                {judged ? rate(rung.playoffs, rung.seasons) : '–'}
              </div>
              <div className="mt-1.5 h-1 overflow-hidden bg-white/15">
                <div className="h-full bg-brand" style={{ width: `${share * 100}%` }} />
              </div>
            </li>
          );
        })}
    </ol>
  </div>
);

interface SwingRow {
  key: string;
  week: number;
  /** The result that helps the team. */
  result: string;
  withIt: number | null;
  withoutIt: number | null;
}

const odds = (value: number | null) => (value === null ? '–' : formatProbability(value));

const SwingTable = ({ title, rows }: { title: string; rows: SwingRow[] }) => (
  <table className="w-full text-left text-sm tabular-nums">
    <thead className="text-[11px] font-semibold uppercase tracking-wider text-mut">
      <tr>
        <th className="w-12 py-1 pr-3 font-semibold">Wk</th>
        <th className="py-1 pr-3 font-semibold">{title}</th>
        <th className="w-20 py-1 pr-3 text-right font-semibold">If so</th>
        <th className="w-20 py-1 text-right font-semibold">If not</th>
      </tr>
    </thead>
    <tbody>
      {rows.map((row) => (
        <tr key={row.key} className="border-t border-white/10">
          <td className="py-1.5 pr-3 text-mut">{row.week}</td>
          <td className="py-1.5 pr-3 font-medium">{row.result}</td>
          <td className={clsx('py-1.5 pr-3 text-right font-semibold', row.withIt === 1 && 'text-pos')}>
            {odds(row.withIt)}
          </td>
          <td className={clsx('py-1.5 text-right', row.withoutIt === 0 ? 'text-mut' : 'text-white')}>
            {odds(row.withoutIt)}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);

/** The team's own games, then the other games that moved its odds the most. */
const GamesThatMatter = ({
  teamId,
  paths,
  numSimulations,
  teamMap,
}: {
  teamId: string;
  paths: PathsData;
  numSimulations: number;
  teamMap: TeamMap;
}) => {
  const { own, help } = useMemo(() => {
    const name = (id: string) => teamMap[id]?.abbreviation ?? id;
    const swings = gameSwings(paths, teamId, numSimulations);
    const byWeek = (a: GameSwing, b: GameSwing) => a.game.week - b.game.week;

    const own: SwingRow[] = swings
      .filter((s) => s.own)
      .sort(byWeek)
      .map((s) => {
        const atHome = s.game.home === teamId;
        return {
          key: s.game.id,
          week: s.game.week,
          result: atHome ? `Beat ${name(s.game.away)}` : `Win at ${name(s.game.home)}`,
          withIt: atHome ? s.ifHomeWins : s.ifAwayWins,
          withoutIt: atHome ? s.ifAwayWins : s.ifHomeWins,
        };
      });

    const help: SwingRow[] = swings
      .filter((s) => !s.own && s.noticeable)
      .sort((a, b) => Math.abs(b.swing) - Math.abs(a.swing))
      .slice(0, HELP_GAMES)
      .map((s) => {
        const homeHelps = s.swing > 0;
        const [winner, loser] = homeHelps ? [s.game.home, s.game.away] : [s.game.away, s.game.home];
        return {
          key: s.game.id,
          week: s.game.week,
          result: `${name(winner)} over ${name(loser)}`,
          withIt: homeHelps ? s.ifHomeWins : s.ifAwayWins,
          withoutIt: homeHelps ? s.ifAwayWins : s.ifHomeWins,
        };
      });

    return { own, help };
  }, [paths, teamId, numSimulations, teamMap]);

  return (
    <div className="grid items-start gap-x-8 gap-y-4 pt-3 md:grid-cols-2">
      {own.length > 0 && <SwingTable title="Their games" rows={own} />}
      {help.length > 0 ? (
        <SwingTable title="Help from other games" rows={help} />
      ) : (
        <p className="text-sm text-mut">No other single game moved their odds enough to stand out in this run.</p>
      )}
    </div>
  );
};

const TeamCard = ({
  teamId,
  paths,
  numSimulations,
  teamMap,
}: {
  teamId: string;
  paths: PathsData;
  numSimulations: number;
  teamMap: TeamMap;
}) => {
  const [showGames, setShowGames] = useState(false);
  const path = paths.teams[teamId];
  const team = teamMap[teamId];
  const alive = path.status === 'alive';
  const lines = alive ? describeAlive(path) : null;

  return (
    <article className="bg-panel">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3">
        <TeamBadge team={team} fallback={teamId} />
        <div className="min-w-0 flex-1">
          <h4 className="truncate font-semibold">
            <span className="sm:hidden">{team?.name ?? teamId}</span>
            <span className="hidden sm:inline">{team?.display_name ?? teamId}</span>
          </h4>
          <p className="text-xs text-mut">
            {recordAfter({ ...path, remaining: 0 }, 0)}, {path.remaining} to play
          </p>
        </div>
        <span className="pr-1">
          <StatusTag status={path.status} />
        </span>
        <div className="text-right">
          <div className="display text-[26px] tabular-nums">{playoffOdds(path, numSimulations)}</div>
          <div className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-mut">Playoff odds</div>
        </div>
      </header>

      {lines ? (
        <div className="space-y-4 px-4 pb-3 pt-3">
          <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1.5 text-sm">
            <dt className="display text-[15px] text-pos">Gets in</dt>
            <dd>{lines.getsIn}</dd>
            <dt className="display text-[15px] text-neg">Goes out</dt>
            <dd>{lines.goesOut}</dd>
          </dl>

          <Ladder path={path} />

          {paths.games.length > 0 && (
            <div>
              <button
                type="button"
                aria-expanded={showGames}
                onClick={() => setShowGames((open) => !open)}
                className="flex items-center gap-1.5 text-sm font-medium text-white underline-offset-4 hover:underline"
              >
                <ChevronDown size={16} className={clsx('transition-transform', showGames && 'rotate-180')} />
                Games that matter
              </button>
              {showGames && (
                <GamesThatMatter teamId={teamId} paths={paths} numSimulations={numSimulations} teamMap={teamMap} />
              )}
            </div>
          )}
        </div>
      ) : (
        <p className="px-4 pb-4 pt-3 text-sm">{describeSettled(path, team)}</p>
      )}
    </article>
  );
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export const Paths = () => {
  const [grouping, setGrouping] = useState<Grouping>('conference');
  const { result } = useSimulation();
  const { teamMap } = useTeamMap();

  // AFC groups first, then NFC; in each, the likeliest playoff teams first.
  const groups = useMemo(() => {
    if (!result) return [];
    const stats = result.team_stats;
    const ranked = Object.keys(result.paths.teams).sort(
      (a, b) =>
        stats[b].playoff_probability - stats[a].playoff_probability ||
        stats[b].average_wins - stats[a].average_wins ||
        a.localeCompare(b)
    );
    return CONFERENCES.flatMap((conference) => {
      const inConference = ranked.filter((id) => teamMap[id]?.conference === conference);
      if (grouping === 'conference') return [{ name: conference, teamIds: inConference }];
      return DIVISIONS.map((division) => ({
        name: `${conference} ${division}`,
        teamIds: inConference.filter((id) => teamMap[id]?.division === division),
      }));
    });
  }, [result, teamMap, grouping]);

  return (
    <div className="p-8">
      <PageHeader title="Paths" />

      <SimulationBanners />

      <p className="mb-6 max-w-3xl text-sm text-mut">
        What each team needs to reach the playoffs, and what would knock it out. Paths come from simulated
        seasons in which every remaining game is a coin flip, so "every time" means every simulated season.
        A team is marked Clinched or Eliminated only when the records prove it.
      </p>

      <SimulationRunner />

      {result && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="text-sm text-mut">
              From {result.num_simulations.toLocaleString()} simulated seasons
            </p>
            <Segmented label="Group teams by" options={GROUPINGS} value={grouping} onChange={setGrouping} />
          </div>

          {/* Side by side, the AFC always fills the left column and the NFC the right. */}
          <div
            className={clsx(
              'grid gap-x-5 gap-y-7 2xl:grid-cols-2',
              grouping === 'division' && '2xl:grid-flow-col 2xl:grid-rows-[repeat(4,auto)]'
            )}
          >
            {groups.map((group) => (
              <section key={group.name} className="min-w-0">
                <h3 className="slant display mb-1 ml-1 inline-block bg-white px-4 py-1.5 text-lg tracking-wider text-navy">
                  <span className="unslant">{group.name}</span>
                </h3>
                <div className="space-y-[3px]">
                  {group.teamIds.map((teamId) => (
                    <TeamCard
                      key={teamId}
                      teamId={teamId}
                      paths={result.paths}
                      numSimulations={result.num_simulations}
                      teamMap={teamMap}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
