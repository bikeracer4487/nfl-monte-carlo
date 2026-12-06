"""
High-level interface for loading NFL schedule with automatic caching.

Combines ESPN API and cache manager for seamless data loading.
"""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional

from ..utils.logger import setup_logger
from .cache_manager import CacheManager
from .espn_api import ESPNAPIClient
from .models import CURRENT_SEASON, Game, Team

REGULAR_SEASON_WEEKS = range(1, 19)


@dataclass
class RefreshSummary:
    """What a score refresh changed in the cached schedule."""

    new_finals: list[Game] = field(default_factory=list)  # Went final since last time
    corrected: list[Game] = field(default_factory=list)  # Final score was revised
    rescheduled: list[Game] = field(default_factory=list)  # Moved, or newly added
    failed_weeks: list[int] = field(default_factory=list)  # Weeks ESPN didn't return
    created: bool = False  # No cache existed, so the whole season was fetched
    total_games: int = 0
    total_final: int = 0

    @property
    def changed(self) -> bool:
        """True when the cached schedule was rewritten."""
        return bool(
            self.created or self.new_finals or self.corrected or self.rescheduled
        )


@dataclass
class OddsSummary:
    """What an odds refresh changed in the cached schedule."""

    added: list[Game] = field(default_factory=list)  # Got their first line
    moved: list[tuple[Game, float]] = field(
        default_factory=list
    )  # (game, the home line it had before)
    removed: list[Game] = field(default_factory=list)  # Game over, line dropped
    awaiting_scores: list[Game] = field(
        default_factory=list
    )  # ESPN has them final, the cache doesn't yet
    failed_weeks: list[int] = field(default_factory=list)  # Weeks ESPN didn't return
    saved: bool = False  # True when the cached schedule was rewritten
    total_games: int = 0
    total_unplayed: int = 0
    total_with_line: int = 0


class ScheduleLoader:
    """High-level interface for loading NFL schedule."""

    def __init__(self, espn_client: ESPNAPIClient, cache_manager: CacheManager):
        """
        Initialize schedule loader.

        Args:
            espn_client: ESPN API client
            cache_manager: Cache manager
        """
        self.espn_client = espn_client
        self.cache_manager = cache_manager
        self.logger = setup_logger(__name__)

    def load_schedule(
        self, season: int = CURRENT_SEASON, force_refresh: bool = False
    ) -> list[Game]:
        """
        Load NFL schedule from cache or API.

        Args:
            season: Season year
            force_refresh: If True, bypass cache and fetch from API

        Returns:
            List of Game objects

        Logic:
            1. If force_refresh is False and valid cache exists, return cached data
            2. Otherwise, fetch from ESPN API
            3. Save to cache
            4. Return games
        """
        if not force_refresh and self.cache_manager.is_schedule_cached(season):
            self.logger.info(f"Loading {season} schedule from cache")
            cached_schedule = self.cache_manager.load_schedule(season)
            if cached_schedule:
                return cached_schedule

        self.logger.info(f"Fetching {season} schedule from ESPN API")
        games = self.espn_client.fetch_schedule(season)

        if games:
            self.logger.info(f"Saving {len(games)} games to cache")
            self.cache_manager.save_schedule(games, season)
        else:
            self.logger.warning(f"No games found for {season} season")

        return games

    def load_teams(self, force_refresh: bool = False) -> list[Team]:
        """
        Load all NFL teams from cache or API.

        Args:
            force_refresh: If True, bypass cache and fetch from API

        Returns:
            List of Team objects (32 teams)
        """
        if not force_refresh:
            cached_teams = self.cache_manager.load_teams()
            if cached_teams:
                self.logger.info("Loading teams from cache")
                return cached_teams

        self.logger.info("Fetching teams from ESPN API")
        teams = self.espn_client.fetch_teams()

        if teams:
            self.logger.info(f"Saving {len(teams)} teams to cache")
            self.cache_manager.save_teams(teams)
        else:
            self.logger.warning("No teams found")

        return teams

    def refresh_scores(
        self, season: int = CURRENT_SEASON, all_weeks: bool = False
    ) -> RefreshSummary:
        """
        Bring the cached schedule up to date with ESPN's latest results.

        Fetches the weeks that still have unfinished games (or every week when
        all_weeks is set, or when there is no cache yet) and merges them into
        the cached schedule. Cached games ESPN doesn't return are kept, and a
        game already saved as final is never turned back into an unplayed one.
        The cache file is rewritten only if something changed.

        Args:
            season: Season year
            all_weeks: If True, re-check finished weeks too (picks up score
                corrections)

        Returns:
            RefreshSummary describing what changed
        """
        cached = self.cache_manager.load_schedule(season) or []
        summary = RefreshSummary(created=not cached)

        if all_weeks or not cached:
            weeks = list(REGULAR_SEASON_WEEKS)
        else:
            weeks = sorted({g.week for g in cached if not g.is_completed})

        games = {game.id: game for game in cached}
        for week in weeks:
            try:
                fetched = self.espn_client.fetch_week(week, season)
            except Exception as e:
                self.logger.warning(f"Failed to fetch week {week}: {e}")
                summary.failed_weeks.append(week)
                continue

            for latest in fetched:
                current = games.get(latest.id)
                if current is None:
                    games[latest.id] = latest
                    if summary.created:
                        continue
                    if latest.is_completed:
                        summary.new_finals.append(latest)
                    else:
                        summary.rescheduled.append(latest)
                else:
                    self._merge_game(current, latest, summary)

        merged = list(games.values())
        summary.total_games = len(merged)
        summary.total_final = sum(1 for g in merged if g.is_completed)

        if merged and summary.changed:
            self.cache_manager.save_schedule(merged, season)

        return summary

    def _merge_game(self, current: Game, latest: Game, summary: RefreshSummary) -> None:
        """Copy ESPN's latest result and kickoff onto a cached game, noting changes."""
        if current.is_completed and not latest.is_completed:
            self.logger.warning(
                f"ESPN shows game {current.id} as unplayed; keeping the saved final"
            )
            return

        changed = False

        if latest.is_completed:
            scores = (latest.home_score, latest.away_score)
            if not current.is_completed:
                summary.new_finals.append(current)
                changed = True
            elif scores != (current.home_score, current.away_score):
                summary.corrected.append(current)
                changed = True
            current.is_completed = True
            current.home_score, current.away_score = scores

        if (latest.date, latest.week) != (current.date, current.week):
            current.date, current.week = latest.date, latest.week
            summary.rescheduled.append(current)
            changed = True

        if changed:
            current.last_updated = datetime.now()

    def refresh_odds(self, season: int = CURRENT_SEASON) -> OddsSummary:
        """
        Bring the point spreads in the cached schedule up to date with ESPN.

        Drops the line from every game that is final, then fetches the weeks
        that still have unplayed games and saves the lines ESPN lists for
        them. A line ESPN has stopped listing before kickoff is kept. Scores,
        kickoff times and the list of games are never changed; that is
        refresh_scores' job.

        Args:
            season: Season year

        Returns:
            OddsSummary describing what changed
        """
        cached = self.cache_manager.load_schedule(season) or []
        summary = OddsSummary(total_games=len(cached))
        if not cached:
            return summary

        for game in cached:
            if game.is_completed and game.home_spread is not None:
                self._clear_spread(game)
                summary.removed.append(game)

        lines_checked = False
        games = {game.id: game for game in cached}
        for week in sorted({g.week for g in cached if not g.is_completed}):
            try:
                fetched = self.espn_client.fetch_week(week, season)
            except Exception as e:
                self.logger.warning(f"Failed to fetch week {week}: {e}")
                summary.failed_weeks.append(week)
                continue

            for latest in fetched:
                current = games.get(latest.id)
                if current is None or current.is_completed:
                    continue

                if latest.is_completed:
                    summary.awaiting_scores.append(current)
                    if current.home_spread is not None:
                        self._clear_spread(current)
                        summary.removed.append(current)
                    continue

                if latest.home_spread is None:
                    continue

                if current.home_spread is None:
                    summary.added.append(current)
                elif current.home_spread != latest.home_spread:
                    summary.moved.append((current, current.home_spread))

                current.home_spread = latest.home_spread
                current.spread_provider = latest.spread_provider
                current.spread_updated = latest.spread_updated
                lines_checked = True

        unplayed = [g for g in cached if not g.is_completed]
        summary.total_unplayed = len(unplayed)
        summary.total_with_line = sum(1 for g in unplayed if g.home_spread is not None)

        if lines_checked or summary.removed:
            self.cache_manager.save_schedule(cached, season)
            summary.saved = True

        return summary

    @staticmethod
    def _clear_spread(game: Game) -> None:
        """Forget a game's point spread."""
        game.home_spread = None
        game.spread_provider = None
        game.spread_updated = None

    def update_results(self, week: Optional[int] = None) -> list[Game]:
        """
        Update game results from ESPN scoreboard.

        Args:
            week: Optional week number (if None, gets current week)

        Returns:
            List of updated Game objects
        """
        self.logger.info(f"Fetching game results for week {week or 'current'}")
        updated_games = self.espn_client.fetch_scoreboard(week)

        if updated_games:
            self.cache_manager.save_results(updated_games)
            self.logger.info(f"Updated results for {len(updated_games)} games")
        else:
            self.logger.info("No game results to update")

        return updated_games

    def get_cached_results(self) -> Optional[list[Game]]:
        """
        Get cached game results without fetching from API.

        Returns:
            List of Game objects or None if no cached results
        """
        return self.cache_manager.load_results()

    def clear_all_cache(self) -> None:
        """Clear all cached data (except user overrides)."""
        self.logger.info("Clearing all cache")
        self.cache_manager.clear_cache()

    def get_cache_status(self) -> dict:
        """
        Get status of all caches.

        Returns:
            Dictionary with cache information
        """
        return self.cache_manager.get_cache_info()
