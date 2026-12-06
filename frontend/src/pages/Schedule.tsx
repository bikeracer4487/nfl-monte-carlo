import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight, RotateCcw, Save, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { setOverride, resetOverrides, getScheduleStatus, type Game, type Team } from '../lib/api';
import { currentWeek, effectiveScore, spreadLabel, useSeasonSchedule, useTeamMap, type TeamMap } from '../lib/teams';
import { PageHeader, PageMessage, Tag, TeamBadge } from '../components/ui';

const WEEKS = Array.from({ length: 18 }, (_, i) => i + 1);

export const Schedule = () => {
  // null until the user picks a week; until then the page follows the current week.
  const [pickedWeek, setPickedWeek] = useState<number | null>(null);
  const queryClient = useQueryClient();

  const { data: allGames, isLoading: isLoadingGames, error: gamesError } = useSeasonSchedule();
  const { teamMap } = useTeamMap();

  const { data: scheduleStatus } = useQuery({
    queryKey: ['scheduleStatus'],
    queryFn: getScheduleStatus,
  });

  const week = pickedWeek ?? currentWeek(allGames) ?? 1;
  const games = useMemo(
    () => (allGames ?? []).filter((g) => g.week === week).sort((a, b) => a.date.localeCompare(b.date)),
    [allGames, week]
  );

  const refreshSchedule = () => {
    queryClient.invalidateQueries({ queryKey: ['schedule'] });
    queryClient.invalidateQueries({ queryKey: ['scheduleStatus'] });
  };

  const overrideMutation = useMutation({
    mutationFn: ({ gameId, homeScore, awayScore, isOverridden }: { gameId: string; homeScore?: number; awayScore?: number; isOverridden: boolean }) =>
      setOverride(gameId, homeScore, awayScore, isOverridden),
    onSuccess: refreshSchedule,
  });

  const resetMutation = useMutation({
    mutationFn: resetOverrides,
    onSuccess: refreshSchedule,
  });

  const handleOverride = (game: Game, homeScore: string, awayScore: string) => {
    overrideMutation.mutate({
      gameId: game.id,
      homeScore: homeScore ? parseInt(homeScore) : undefined,
      awayScore: awayScore ? parseInt(awayScore) : undefined,
      isOverridden: true,
    });
  };

  const clearOverride = (gameId: string) => {
    overrideMutation.mutate({ gameId, isOverridden: false });
  };

  if (isLoadingGames) return <PageMessage>Loading schedule...</PageMessage>;
  if (gamesError) {
    return <PageMessage tone="error">Couldn't load the schedule. Try reloading the page.</PageMessage>;
  }

  return (
    <div className="p-8">
      <PageHeader title={`Week ${week}`}>
        {scheduleStatus?.has_overrides && (
          <button
            type="button"
            onClick={() => resetMutation.mutate()}
            className="flex items-center gap-2 border border-neg/40 px-3 py-2 text-sm font-medium text-neg transition-colors hover:bg-neg/10"
          >
            <Trash2 size={16} />
            Reset all overrides
          </button>
        )}

        <div className="flex items-stretch gap-[3px] pl-1">
          <button
            type="button"
            onClick={() => setPickedWeek(Math.max(1, week - 1))}
            disabled={week === 1}
            aria-label="Previous week"
            className="slant bg-panel px-3 text-white transition-colors hover:bg-panel-hi disabled:opacity-40"
          >
            <ChevronLeft size={20} className="unslant" />
          </button>

          <div className="slant relative bg-white text-navy">
            <select
              value={week}
              onChange={(e) => setPickedWeek(Number(e.target.value))}
              aria-label="Week"
              className="display cursor-pointer appearance-none bg-transparent py-2 pl-4 pr-9 text-[15px] outline-offset-4"
            >
              {WEEKS.map((w) => (
                <option key={w} value={w}>
                  Week {w}
                </option>
              ))}
            </select>
            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
          </div>

          <button
            type="button"
            onClick={() => setPickedWeek(Math.min(18, week + 1))}
            disabled={week === 18}
            aria-label="Next week"
            className="slant bg-panel px-3 text-white transition-colors hover:bg-panel-hi disabled:opacity-40"
          >
            <ChevronRight size={20} className="unslant" />
          </button>
        </div>
      </PageHeader>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {games.map((game) => {
          // Keyed on the saved result, so a card's score boxes reset whenever that result changes.
          const saved = effectiveScore(game);
          return (
            <GameCard
              key={`${game.id}:${game.is_overridden}:${saved.home}:${saved.away}`}
              game={game}
              teamMap={teamMap}
              onSave={(h, a) => handleOverride(game, h, a)}
              onClear={() => clearOverride(game.id)}
            />
          );
        })}
      </div>
    </div>
  );
};

const ScoreRow = ({
  team,
  fallback,
  label,
  value,
  onChange,
  lost,
}: {
  team?: Team;
  fallback: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  lost: boolean;
}) => (
  <div className="flex items-center justify-between gap-3">
    <div className="flex min-w-0 items-center gap-3">
      <TeamBadge team={team} fallback={fallback} />
      <span className={clsx('truncate font-semibold', lost && 'text-mut')}>{team?.name}</span>
    </div>
    <input
      type="number"
      min={0}
      placeholder="–"
      aria-label={`${label} score`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={clsx(
        'display w-16 border border-white/25 bg-navy-deep px-2 py-1 text-right text-[26px] placeholder:text-mut/50 focus:border-white',
        lost ? 'text-mut' : 'text-white'
      )}
    />
  </div>
);

/** Where a game's spread came from and when it was last checked, for the tag's tooltip. */
const spreadSource = (game: Game): string => {
  const book = game.spread_provider ? `${game.spread_provider} line` : 'Point spread';
  if (!game.spread_updated) return book;
  const checked = new Date(game.spread_updated).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${book}, checked ${checked}`;
};

const GameCard = ({ game, teamMap, onSave, onClear }: { game: Game; teamMap: TeamMap; onSave: (h: string, a: string) => void; onClear: () => void }) => {
  const { home, away } = effectiveScore(game);
  const [homeScore, setHomeScore] = useState(home?.toString() ?? '');
  const [awayScore, setAwayScore] = useState(away?.toString() ?? '');

  const isEdited = game.is_overridden;
  const homeTeam = teamMap[game.home_team_id];
  const awayTeam = teamMap[game.away_team_id];
  const kickoff = new Date(game.date);
  const homeLost = home !== undefined && away !== undefined && home < away;
  const awayLost = home !== undefined && away !== undefined && away < home;
  const spread = spreadLabel(game, teamMap);

  return (
    <div className={clsx('flex flex-col gap-3 bg-panel p-4', isEdited && 'shadow-[inset_0_0_0_2px_#ffffff]')}>
      <div className="flex min-h-6 items-center justify-between gap-2 text-xs text-mut">
        <span>
          {kickoff.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
          {!game.is_completed &&
            `, ${kickoff.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}
        </span>
        <span className="flex items-center gap-2 pr-1">
          {isEdited && <Tag tone="light">Override</Tag>}
          {spread && (
            <Tag tone="outline" title={spreadSource(game)}>
              {spread}
            </Tag>
          )}
          {game.is_completed && <Tag>Final</Tag>}
        </span>
      </div>

      <ScoreRow
        team={awayTeam}
        fallback={game.away_team_id}
        label={awayTeam?.name ?? 'Away'}
        value={awayScore}
        onChange={setAwayScore}
        lost={awayLost}
      />
      <ScoreRow
        team={homeTeam}
        fallback={game.home_team_id}
        label={homeTeam?.name ?? 'Home'}
        value={homeScore}
        onChange={setHomeScore}
        lost={homeLost}
      />

      <div className="mt-1 flex justify-end gap-4 border-t border-white/10 pt-3 text-sm">
        {isEdited && (
          <button
            type="button"
            onClick={onClear}
            className="flex items-center gap-1.5 text-mut transition-colors hover:text-neg"
          >
            <RotateCcw size={15} />
            Clear override
          </button>
        )}
        <button
          type="button"
          onClick={() => onSave(homeScore, awayScore)}
          className="flex items-center gap-1.5 font-medium text-white underline-offset-4 transition-colors hover:underline"
        >
          <Save size={15} />
          Save override
        </button>
      </div>
    </div>
  );
};
