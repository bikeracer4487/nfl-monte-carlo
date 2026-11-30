import React from 'react';
import type { TeamSimulationStats } from '../lib/api';
import { ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';
import clsx from 'clsx';
import { useSimulation } from '../context/SimulationContext';
import { formatProbability } from '../lib/format';
import { useTeamMap, type TeamMap } from '../lib/teams';
import { provenPrizes, shownOdds, type Proven, type ProvenPrizes, type TeamPath } from '../engine/paths';
import { PageHeader, Segmented, SettledSlab, TeamBadge } from '../components/ui';
import { SimulationBanners, SimulationRunner } from '../components/SimulationRunner';

type SortKey = 'team' | keyof Omit<TeamSimulationStats, 'seed_probabilities'>;
type SortDirection = 'asc' | 'desc';

interface SortConfig {
  key: SortKey;
  direction: SortDirection;
}

const GROUPINGS = ['conference', 'division'] as const;
type Grouping = (typeof GROUPINGS)[number];

export const Simulation = () => {
  const [sortConfig, setSortConfig] = React.useState<SortConfig>({
    key: 'playoff_probability',
    direction: 'desc'
  });
  const [grouping, setGrouping] = React.useState<Grouping>('conference');

  const { result, exactChecks } = useSimulation();
  const { teamMap } = useTeamMap();

  /** What is certain for a team: from the records, or from the check of every remaining result. */
  const provenOf = (teamId: string): ProvenPrizes | undefined => {
    const path = result?.paths.teams[teamId];
    if (!path) return undefined;
    const conference = teamMap[teamId]?.conference;
    return provenPrizes(path, teamId, exactChecks.find((c) => c.conference === conference)?.scenarios);
  };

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

  return (
    <div className="p-8">
      <PageHeader title="Simulation" />

      <SimulationBanners />
      <SimulationRunner />

      {result && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="max-w-3xl text-sm text-mut">
              Simulated {result.num_simulations.toLocaleString()} seasons in {result.execution_time.toFixed(2)}s.
              Clinched, Eliminated and Out are certain, whatever the remaining games bring. Odds of {'<0.1%'} or{' '}
              {'>99.9%'} include outcomes no simulated season produced but a search showed can still happen. A plain
              0.0% or 100.0% is the rare case where neither could be shown.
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
                provenOf={provenOf}
                foundOf={(teamId) => result.paths.teams[teamId]?.found}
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
  provenOf,
  foundOf,
  sortConfig,
  onSort,
}: {
  name: string;
  rows: [string, TeamSimulationStats][];
  teamMap: TeamMap;
  provenOf: (teamId: string) => ProvenPrizes | undefined;
  /** Per prize: a season was found that goes against odds of exactly 0% or 100%. */
  foundOf: (teamId: string) => TeamPath['found'] | undefined;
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
            const proven = provenOf(teamId);
            const found = foundOf(teamId);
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
                  <ProbabilityBar
                    value={shownOdds(stats.playoff_probability, !!found?.playoffs)}
                    proven={proven?.playoffs}
                    outLabel="Eliminated"
                  />
                </td>
                <td className="px-3 py-2">
                  <ProbabilityBar
                    value={shownOdds(stats.division_win_probability, !!found?.division)}
                    proven={proven?.division}
                  />
                </td>
                <td className="px-3 py-2">
                  <ProbabilityBar
                    value={shownOdds(stats.first_seed_probability, !!found?.topSeed)}
                    proven={proven?.topSeed}
                  />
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

/**
 * A probability as a bar and a number. Once the outcome is certain it shows a
 * slab instead, so a proven result reads differently from a 100.0% or 0.0%
 * that is only what the simulated seasons happened to give. Those are rare:
 * the run settles most of them one way or the other (see `shownOdds`).
 */
const ProbabilityBar = ({
  value,
  proven,
  outLabel = 'Out',
}: {
  value: number;
  proven?: Proven;
  outLabel?: string;
}) =>
  proven ? (
    <div className="flex pl-1">
      <SettledSlab
        outcome={proven}
        label={proven === 'clinched' ? 'Clinched' : outLabel}
        className="flex-1"
      />
    </div>
  ) : (
    <div
      className="flex items-center gap-2"
      title={
        value === 0 || value === 1
          ? 'What every simulated season gave. Not proven, and no season going the other way was found.'
          : undefined
      }
    >
      <div className="slant ml-1 h-2.5 min-w-[48px] flex-1 overflow-hidden bg-white/15">
        <div className="h-full bg-brand" style={{ width: `${value * 100}%` }} />
      </div>
      <span className="w-[52px] text-right font-semibold">{formatProbability(value)}</span>
    </div>
  );
