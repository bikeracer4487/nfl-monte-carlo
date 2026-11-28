import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { getStandings, getScheduleStatus, type Standing } from '../lib/api';
import { useTeamMap, type TeamMap } from '../lib/teams';
import { Banner, PageHeader, PageMessage, Segmented, TeamBadge } from '../components/ui';

const VIEW_MODES = ['division', 'conference', 'league'] as const;
type ViewMode = (typeof VIEW_MODES)[number];

const byWinPct = (a: Standing, b: Standing) => b.win_percentage - a.win_percentage;
const record = (w: number, l: number, t: number) => `${w}-${l}-${t}`;

/* Points for and against only show once a table is wide enough to hold them. */
const WIDE_ONLY = 'hidden @3xl:table-cell';

const StandingsTable = ({ name, rows, teamMap }: { name: string; rows: Standing[]; teamMap: TeamMap }) => (
  <section className="@container min-w-0">
    <h3 className="slant display mb-1 ml-1 inline-block bg-white px-4 py-1.5 text-lg tracking-wider text-navy">
      <span className="unslant">{name}</span>
    </h3>
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm tabular-nums">
        <thead className="text-[11px] font-semibold uppercase tracking-wider text-mut">
          <tr>
            <th className="px-3 py-2">Team</th>
            <th className="px-3 py-2 text-right">W</th>
            <th className="px-3 py-2 text-right">L</th>
            <th className="px-3 py-2 text-right">T</th>
            <th className="px-3 py-2 text-right">Pct</th>
            <th className="px-3 py-2 text-right">Div</th>
            <th className="px-3 py-2 text-right">Conf</th>
            <th className={clsx('px-3 py-2 text-right', WIDE_ONLY)}>PF</th>
            <th className={clsx('px-3 py-2 text-right', WIDE_ONLY)}>PA</th>
            <th className="px-3 py-2 text-right">Diff</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((stat) => {
            const team = teamMap[stat.team_id];
            return (
              <tr
                key={stat.team_id}
                className="border-b-[3px] border-navy bg-panel transition-colors hover:bg-panel-hi"
              >
                <td className="w-full px-3 py-2">
                  <div className="flex items-center gap-3">
                    <TeamBadge team={team} />
                    <span className="whitespace-nowrap font-semibold">
                      {team?.display_name || stat.team_name}
                    </span>
                  </div>
                </td>
                <td className="display px-3 py-2 text-right text-[21px]">{stat.wins}</td>
                <td className="display px-3 py-2 text-right text-[21px]">{stat.losses}</td>
                <td className="display px-3 py-2 text-right text-[21px] text-mut">{stat.ties}</td>
                <td className="px-3 py-2 text-right">{stat.win_percentage.toFixed(3)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-mut">
                  {record(stat.division_wins, stat.division_losses, stat.division_ties)}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-mut">
                  {record(stat.conference_wins, stat.conference_losses, stat.conference_ties)}
                </td>
                <td className={clsx('px-3 py-2 text-right', WIDE_ONLY)}>{stat.points_for}</td>
                <td className={clsx('px-3 py-2 text-right', WIDE_ONLY)}>{stat.points_against}</td>
                <td
                  className={clsx(
                    'px-3 py-2 text-right font-medium',
                    stat.net_points > 0 ? 'text-pos' : stat.net_points < 0 ? 'text-neg' : 'text-mut'
                  )}
                >
                  {stat.net_points > 0 ? '+' : ''}
                  {stat.net_points}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </section>
);

export const Standings = () => {
  const [viewMode, setViewMode] = useState<ViewMode>('division');

  const { data: standings, isLoading: isLoadingStandings, error: standingsError } = useQuery({
    queryKey: ['standings'],
    queryFn: getStandings,
  });

  const { data: scheduleStatus } = useQuery({
    queryKey: ['scheduleStatus'],
    queryFn: getScheduleStatus,
  });

  const { teamMap, isLoading: isLoadingTeams } = useTeamMap();

  const groups = useMemo(() => {
    if (!standings) return [];

    if (viewMode === 'league') {
      return [{ name: 'NFL', teams: [...standings].sort(byWinPct) }];
    }

    if (viewMode === 'conference') {
      return ['AFC', 'NFC'].map((conf) => ({
        name: conf,
        teams: standings.filter((s) => teamMap[s.team_id]?.conference === conf).sort(byWinPct),
      }));
    }

    return ['AFC', 'NFC'].flatMap((conf) =>
      ['East', 'North', 'South', 'West'].map((div) => ({
        name: `${conf} ${div}`,
        teams: standings
          .filter((s) => teamMap[s.team_id]?.conference === conf && teamMap[s.team_id]?.division === div)
          .sort(byWinPct),
      }))
    );
  }, [standings, teamMap, viewMode]);

  if (isLoadingStandings || isLoadingTeams) return <PageMessage>Loading standings...</PageMessage>;
  if (standingsError) {
    return <PageMessage tone="error">Couldn't load standings. Is the backend running?</PageMessage>;
  }

  return (
    <div className="p-8">
      {scheduleStatus?.has_overrides && <Banner tone="info">Custom schedule overrides active</Banner>}

      <PageHeader title="Standings">
        <Segmented label="Group standings by" options={VIEW_MODES} value={viewMode} onChange={setViewMode} />
      </PageHeader>

      <div className={clsx('grid gap-x-5 gap-y-7', viewMode !== 'league' && 'lg:grid-cols-2')}>
        {groups.map((group) => (
          <StandingsTable key={group.name} name={group.name} rows={group.teams} teamMap={teamMap} />
        ))}
      </div>
    </div>
  );
};
