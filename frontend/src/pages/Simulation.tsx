import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getScheduleStatus, type TeamSimulationStats } from '../lib/api';
import { Play, Loader2, ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';
import clsx from 'clsx';
import { useSimulation } from '../context/SimulationContext';
import { useTeamMap, type TeamMap } from '../lib/teams';
import { Banner, PageHeader, PrimaryButton, Segmented, TeamBadge } from '../components/ui';

type SortKey = 'team' | keyof Omit<TeamSimulationStats, 'seed_probabilities'>;
type SortDirection = 'asc' | 'desc';

interface SortConfig {
  key: SortKey;
  direction: SortDirection;
}

const GROUPINGS = ['conference', 'division'] as const;
type Grouping = (typeof GROUPINGS)[number];

export const Simulation = () => {
  const [numSimulations, setNumSimulations] = React.useState(10000);
  const [sortConfig, setSortConfig] = React.useState<SortConfig>({
    key: 'playoff_probability',
    direction: 'desc'
  });
  const [grouping, setGrouping] = React.useState<Grouping>('conference');

  const {
    result,
    jobData,
    jobError,
    isCancelling,
    simulatedAt,
    startSimulation,
    cancelSimulation,
  } = useSimulation();

  const { teamMap } = useTeamMap();

  const { data: scheduleStatus } = useQuery({
    queryKey: ['scheduleStatus'],
    queryFn: getScheduleStatus,
  });

  const isJobActive = jobData?.status === 'pending' || jobData?.status === 'running';
  const progressValue = jobData ? jobData.progress ?? 0 : 0;

  const handleSort = (key: SortKey) => {
    setSortConfig(current => ({
      key,
      direction: current.key === key && current.direction === 'desc' ? 'asc' : 'desc'
    }));
  };

  const sortedData = React.useMemo(() => {
    if (!result) return [];

    return Object.entries(result.team_stats).sort(([aId, aStats], [bId, bStats]) => {
      const direction = sortConfig.direction === 'asc' ? 1 : -1;

      if (sortConfig.key === 'team') {
        const aName = teamMap[aId]?.name || aId;
        const bName = teamMap[bId]?.name || bId;
        return aName.localeCompare(bName) * direction;
      }

      const aValue = aStats[sortConfig.key as keyof TeamSimulationStats];
      const bValue = bStats[sortConfig.key as keyof TeamSimulationStats];

      if (typeof aValue === 'number' && typeof bValue === 'number') {
        return (aValue - bValue) * direction;
      }
      return 0;
    });
  }, [result, sortConfig, teamMap]);

  // AFC groups first, then NFC, each keeping the current sort.
  const groups = React.useMemo(
    () =>
      CONFERENCES.flatMap((conference) => {
        const inConference = sortedData.filter(([teamId]) => teamMap[teamId]?.conference === conference);
        if (grouping === 'conference') return [{ name: conference, rows: inConference }];
        return DIVISIONS.map((division) => ({
          name: `${conference} ${division}`,
          rows: inConference.filter(([teamId]) => teamMap[teamId]?.division === division),
        }));
      }),
    [sortedData, teamMap, grouping]
  );

  const isOutOfDate = React.useMemo(() => {
    if (!result || !simulatedAt || !scheduleStatus?.last_updated) return false;
    const lastUpdate = new Date(scheduleStatus.last_updated);
    return lastUpdate > simulatedAt;
  }, [result, simulatedAt, scheduleStatus]);

  return (
    <div className="p-8">
      <PageHeader title="Simulation" />

      {scheduleStatus?.has_overrides && <Banner tone="info">Custom schedule overrides active</Banner>}

      {isOutOfDate && (
        <Banner tone="warn">Results out of date due to schedule changes. Run a new simulation.</Banner>
      )}

      <div className="mb-8 bg-panel p-5">
        <div className="flex flex-wrap items-end gap-5">
          <div className="max-w-xs flex-1">
            <label htmlFor="num-simulations" className="mb-2 block text-xs font-medium text-mut">
              Number of simulations
            </label>
            <select
              id="num-simulations"
              value={numSimulations}
              onChange={(e) => setNumSimulations(Number(e.target.value))}
              className="w-full border border-white/25 bg-navy-deep px-3 py-2 text-white focus:border-white"
            >
              <option value={1000}>1,000 (Fast)</option>
              <option value={10000}>10,000 (Standard)</option>
              <option value={100000}>100,000 (High Precision)</option>
            </select>
          </div>

          <div className="flex items-center gap-4 pl-1">
            <PrimaryButton
              onClick={() => startSimulation(numSimulations)}
              disabled={isJobActive}
              className="min-w-[200px]"
            >
              {isJobActive ? (
                <>
                  <Loader2 className="animate-spin" size={20} />
                  Simulating...
                </>
              ) : (
                <>
                  <Play size={20} />
                  Run simulation
                </>
              )}
            </PrimaryButton>
            {isJobActive && (
              <button
                type="button"
                onClick={() => cancelSimulation()}
                disabled={isCancelling}
                className="border border-white/25 px-4 py-2 font-medium text-white transition-colors hover:border-neg hover:text-neg disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isCancelling ? 'Cancelling...' : 'Cancel'}
              </button>
            )}
          </div>
        </div>
      </div>

      {jobError && (
        <div className="mb-6 border-l-4 border-neg bg-panel px-4 py-3 text-sm font-medium text-neg">
          {jobError}
        </div>
      )}

      {jobData && jobData.status !== 'completed' && (
        <div className="mb-8 space-y-3 bg-panel p-5">
          <div className="flex items-center gap-3">
            {isJobActive ? <Loader2 className="animate-spin text-white" size={24} /> : null}
            <div>
              <h3 className="display text-xl">
                {jobData.status === 'cancelled'
                  ? 'Simulation cancelled'
                  : jobData.status === 'error'
                  ? 'Simulation failed'
                  : 'Simulation in progress'}
              </h3>
              <p className="mt-1 text-sm text-mut">
                {jobData.message ||
                  `Status: ${jobData.status.charAt(0).toUpperCase()}${jobData.status.slice(1)}`}
              </p>
              {isJobActive && (
                <p className="mt-1 text-xs text-mut">
                  Running {jobData.num_simulations.toLocaleString()} simulations.{' '}
                  {jobData.num_simulations >= 100000
                    ? 'This may take a few minutes.'
                    : 'This may take a few seconds.'}
                </p>
              )}
            </div>
          </div>

          {isJobActive && (
            <div>
              <div className="mb-2 flex items-center justify-between text-xs text-mut">
                <span>Progress</span>
                <span className="tabular-nums">{progressValue}%</span>
              </div>
              <div className="slant mx-1 h-2.5 overflow-hidden bg-white/15">
                <div
                  className="h-full bg-brand transition-all duration-300"
                  style={{ width: `${progressValue}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="text-sm text-mut">
              Simulated {result.num_simulations.toLocaleString()} seasons in {result.execution_time.toFixed(2)}s
            </p>
            <Segmented label="Group results by" options={GROUPINGS} value={grouping} onChange={setGrouping} />
          </div>

          {/* Side by side, the AFC always fills the left column and the NFC the right. */}
          <div
            className={clsx(
              'grid gap-x-5 gap-y-7 2xl:grid-cols-2',
              grouping === 'division' && '2xl:grid-flow-col 2xl:grid-rows-4'
            )}
          >
            {groups.map((group) => (
              <ResultsTable
                key={group.name}
                name={group.name}
                rows={group.rows}
                teamMap={teamMap}
                sortConfig={sortConfig}
                onSort={handleSort}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

const CONFERENCES = ['AFC', 'NFC'] as const;
const DIVISIONS = ['East', 'North', 'South', 'West'] as const;

/** One conference's or division's results. Every table shares a single sort. */
const ResultsTable = ({
  name,
  rows,
  teamMap,
  sortConfig,
  onSort,
}: {
  name: string;
  rows: [string, TeamSimulationStats][];
  teamMap: TeamMap;
  sortConfig: SortConfig;
  onSort: (key: SortKey) => void;
}) => (
  <section className="min-w-0">
    <h3 className="slant display mb-1 ml-1 inline-block bg-white px-4 py-1.5 text-lg tracking-wider text-navy">
      <span className="unslant">{name}</span>
    </h3>
    <div className="overflow-x-auto">
      {/* Fixed column widths keep every conference and division table lined up. */}
      <table className="w-full min-w-[700px] table-fixed text-left text-sm tabular-nums">
        <colgroup>
          <col className="w-[32%]" />
          <col className="w-[11%]" />
          <col className="w-[19%]" />
          <col className="w-[19%]" />
          <col className="w-[19%]" />
        </colgroup>
        <thead className="text-[11px] font-semibold uppercase tracking-wider text-mut">
          <tr className="group">
            <SortHeader label="Team" sortKey="team" sortConfig={sortConfig} onSort={onSort} />
            <SortHeader label="Avg Wins" sortKey="average_wins" sortConfig={sortConfig} onSort={onSort} />
            <SortHeader label="Playoff %" sortKey="playoff_probability" sortConfig={sortConfig} onSort={onSort} />
            <SortHeader label="Division %" sortKey="division_win_probability" sortConfig={sortConfig} onSort={onSort} />
            <SortHeader label="#1 Seed %" sortKey="first_seed_probability" sortConfig={sortConfig} onSort={onSort} />
          </tr>
        </thead>
        <tbody>
          {rows.map(([teamId, stats]) => {
            const team = teamMap[teamId];
            return (
              <tr
                key={teamId}
                className="border-b-[3px] border-navy bg-panel transition-colors hover:bg-panel-hi"
              >
                <td className="px-3 py-2">
                  <div className="flex items-center gap-3">
                    <TeamBadge team={team} fallback={teamId} />
                    <span className="whitespace-nowrap font-semibold">{team?.name || teamId}</span>
                  </div>
                </td>
                <td className="display px-3 py-2 text-[21px]">{stats.average_wins.toFixed(1)}</td>
                <td className="px-3 py-2">
                  <ProbabilityBar value={stats.playoff_probability} />
                </td>
                <td className="px-3 py-2">
                  <ProbabilityBar value={stats.division_win_probability} />
                </td>
                <td className="px-3 py-2">
                  <ProbabilityBar value={stats.first_seed_probability} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </section>
);

interface SortHeaderProps {
  label: string;
  sortKey: SortKey;
  sortConfig: SortConfig;
  onSort: (key: SortKey) => void;
}

const SortHeader: React.FC<SortHeaderProps> = ({ label, sortKey, sortConfig, onSort }) => {
  const isSorted = sortConfig.key === sortKey;
  return (
    <th
      className="px-3 py-2 font-semibold"
      aria-sort={isSorted ? (sortConfig.direction === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={clsx(
          'flex select-none items-center gap-2 whitespace-nowrap uppercase tracking-wider transition-colors hover:text-white',
          isSorted && 'text-white'
        )}
      >
        {label}
        {isSorted ? (
          sortConfig.direction === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />
        ) : (
          <ArrowUpDown size={14} className="opacity-0 transition-opacity group-hover:opacity-100" />
        )}
      </button>
    </th>
  );
};

const ProbabilityBar = ({ value }: { value: number }) => (
  <div className="flex items-center gap-2">
    <div className="slant ml-1 h-2.5 min-w-[48px] flex-1 overflow-hidden bg-white/15">
      <div className="h-full bg-brand" style={{ width: `${value * 100}%` }} />
    </div>
    <span className="w-[52px] text-right font-semibold">{(value * 100).toFixed(1)}%</span>
  </div>
);
