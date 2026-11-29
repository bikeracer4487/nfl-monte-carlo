import { Outlet, NavLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import nflLogo from '../assets/nfl-logo.svg';
import { getScheduleStatus, type Game } from '../lib/api';
import {
  currentWeek,
  effectiveScore,
  latestFinalsWeek,
  useSeasonSchedule,
  useTeamMap,
  type TeamMap,
} from '../lib/teams';

const NavTab = ({ to, label }: { to: string; label: string }) => (
  <NavLink
    to={to}
    end
    className={({ isActive }) =>
      clsx(
        'slant display px-5 py-2.5 text-[17px] tracking-wider transition-colors',
        isActive ? 'bg-brand text-white' : 'bg-panel text-white hover:bg-panel-hi'
      )
    }
  >
    <span className="unslant">{label}</span>
  </NavLink>
);

/** The white strip of final scores under the nav, like a broadcast bottom line. */
const FinalsTicker = ({ games, teamMap }: { games: Game[]; teamMap: TeamMap }) => {
  const week = latestFinalsWeek(games);
  if (week === null) return null;

  const finals = games
    .filter((g) => g.week === week && g.is_completed)
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="flex shrink-0 items-stretch overflow-x-auto whitespace-nowrap bg-white text-[13px] text-ticker-ink">
      <span className="display flex items-center bg-brand px-4 py-2.5 text-[15px] tracking-wider text-white">
        Week {week} finals
      </span>
      {finals.map((game) => {
        const { home, away } = effectiveScore(game);
        const homeSide = { name: teamMap[game.home_team_id]?.abbreviation ?? 'HOME', score: home ?? 0 };
        const awaySide = { name: teamMap[game.away_team_id]?.abbreviation ?? 'AWAY', score: away ?? 0 };
        const [first, second] =
          homeSide.score >= awaySide.score ? [homeSide, awaySide] : [awaySide, homeSide];
        const decided = first.score !== second.score;

        return (
          <span key={game.id} className="flex items-center border-r border-ticker-line px-4 py-2">
            <b className={clsx('font-bold', decided ? 'text-navy' : 'font-normal')}>
              {first.name} {first.score}
            </b>
            <span>
              , {second.name} {second.score}
            </span>
          </span>
        );
      })}
    </div>
  );
};

export const Layout = () => {
  const { data: games } = useSeasonSchedule();
  const { teamMap } = useTeamMap();
  const { data: scheduleStatus } = useQuery({
    queryKey: ['scheduleStatus'],
    queryFn: getScheduleStatus,
  });

  const week = currentWeek(games);
  const played = games?.filter((g) => g.is_completed).length;
  const season = scheduleStatus?.season ?? games?.[0]?.season;

  return (
    <div className="flex h-screen flex-col bg-navy font-sans text-white">
      <header className="flex shrink-0 flex-wrap items-center gap-x-8 gap-y-3 border-b-[3px] border-brand bg-navy-deep px-6 py-3">
        <div className="flex items-center gap-3">
          <img src={nflLogo} alt="NFL" className="h-11 w-auto" />
          <div className="flex flex-col gap-1">
            <h1 className="display text-2xl">Playoff Simulator</h1>
            <span className="text-xs text-mut">
              {season ? `${season} season` : 'Monte Carlo simulator'}
              {week !== null && `, week ${week}`}
            </span>
          </div>
        </div>

        <nav className="flex flex-wrap gap-1.5 pl-1" aria-label="Sections">
          <NavTab to="/" label="Standings" />
          <NavTab to="/schedule" label="Schedule" />
          <NavTab to="/simulation" label="Simulation" />
          <NavTab to="/paths" label="Paths" />
        </nav>

        <div className="ml-auto text-right text-xs text-mut">
          {games && played !== undefined && (
            <div>
              {played} of {games.length} games played
            </div>
          )}
          <div>v0.1.0</div>
        </div>
      </header>

      {games && <FinalsTicker games={games} teamMap={teamMap} />}

      <main className="flex-1 overflow-auto">
        <Outlet />
      </main>
    </div>
  );
};
