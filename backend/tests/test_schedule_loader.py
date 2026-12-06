"""
Tests for ScheduleLoader.
"""

from datetime import datetime, timezone
from unittest.mock import Mock, MagicMock

import pytest

from src.data.espn_api import ESPNAPIError
from src.data.schedule_loader import ScheduleLoader
from src.data.models import Team, Game


class TestScheduleLoader:
    """Tests for ScheduleLoader."""

    @pytest.fixture
    def mock_espn_client(self):
        """Create mock ESPN API client."""
        return Mock()

    @pytest.fixture
    def mock_cache_manager(self):
        """Create mock CacheManager."""
        return Mock()

    @pytest.fixture
    def schedule_loader(self, mock_espn_client, mock_cache_manager):
        """Create ScheduleLoader with mocked dependencies."""
        return ScheduleLoader(mock_espn_client, mock_cache_manager)

    # Tests for load_schedule()

    def test_load_schedule_from_cache(
        self, schedule_loader, mock_cache_manager, sample_game
    ):
        """Test loading schedule from cache when valid cache exists."""
        # Setup mocks
        mock_cache_manager.is_schedule_cached.return_value = True
        mock_cache_manager.load_schedule.return_value = [sample_game]

        # Load schedule
        games = schedule_loader.load_schedule(season=2025, force_refresh=False)

        # Verify cache was checked and used
        mock_cache_manager.is_schedule_cached.assert_called_once_with(2025)
        mock_cache_manager.load_schedule.assert_called_once_with(2025)
        assert games == [sample_game]
        assert len(games) == 1

    def test_load_schedule_from_api_when_no_cache(
        self, schedule_loader, mock_espn_client, mock_cache_manager, sample_game
    ):
        """Test fetching schedule from API when no cache exists."""
        # Setup mocks
        mock_cache_manager.is_schedule_cached.return_value = False
        mock_espn_client.fetch_schedule.return_value = [sample_game]

        # Load schedule
        games = schedule_loader.load_schedule(season=2025, force_refresh=False)

        # Verify API was called and result cached
        mock_cache_manager.is_schedule_cached.assert_called_once_with(2025)
        mock_espn_client.fetch_schedule.assert_called_once_with(2025)
        mock_cache_manager.save_schedule.assert_called_once_with([sample_game], 2025)
        assert games == [sample_game]

    def test_load_schedule_force_refresh(
        self, schedule_loader, mock_espn_client, mock_cache_manager, sample_game
    ):
        """Test force refresh bypasses cache."""
        # Setup mocks
        mock_cache_manager.is_schedule_cached.return_value = True
        mock_espn_client.fetch_schedule.return_value = [sample_game]

        # Load schedule with force_refresh=True
        games = schedule_loader.load_schedule(season=2025, force_refresh=True)

        # Verify cache was NOT checked, API was called directly
        mock_cache_manager.is_schedule_cached.assert_not_called()
        mock_espn_client.fetch_schedule.assert_called_once_with(2025)
        mock_cache_manager.save_schedule.assert_called_once_with([sample_game], 2025)
        assert games == [sample_game]

    def test_load_schedule_cache_returns_none(
        self, schedule_loader, mock_espn_client, mock_cache_manager, sample_game
    ):
        """Test fallback to API when cache returns None."""
        # Setup mocks - cache exists but returns None (corrupted?)
        mock_cache_manager.is_schedule_cached.return_value = True
        mock_cache_manager.load_schedule.return_value = None
        mock_espn_client.fetch_schedule.return_value = [sample_game]

        # Load schedule
        games = schedule_loader.load_schedule(season=2025, force_refresh=False)

        # Verify API was called as fallback
        mock_espn_client.fetch_schedule.assert_called_once_with(2025)
        mock_cache_manager.save_schedule.assert_called_once_with([sample_game], 2025)
        assert games == [sample_game]

    def test_load_schedule_api_returns_empty(
        self, schedule_loader, mock_espn_client, mock_cache_manager
    ):
        """Test handling of empty schedule from API."""
        # Setup mocks
        mock_cache_manager.is_schedule_cached.return_value = False
        mock_espn_client.fetch_schedule.return_value = []

        # Load schedule
        games = schedule_loader.load_schedule(season=2025, force_refresh=False)

        # Verify empty result is handled gracefully
        mock_espn_client.fetch_schedule.assert_called_once_with(2025)
        mock_cache_manager.save_schedule.assert_not_called()  # Don't cache empty
        assert games == []

    # Tests for load_teams()

    def test_load_teams_from_cache(
        self, schedule_loader, mock_cache_manager, sample_team, sample_team_2
    ):
        """Test loading teams from cache when available."""
        # Setup mocks
        teams = [sample_team, sample_team_2]
        mock_cache_manager.load_teams.return_value = teams

        # Load teams
        result = schedule_loader.load_teams(force_refresh=False)

        # Verify cache was used
        mock_cache_manager.load_teams.assert_called_once()
        assert result == teams
        assert len(result) == 2

    def test_load_teams_from_api_when_no_cache(
        self, schedule_loader, mock_espn_client, mock_cache_manager, sample_team
    ):
        """Test fetching teams from API when no cache exists."""
        # Setup mocks
        mock_cache_manager.load_teams.return_value = None
        mock_espn_client.fetch_teams.return_value = [sample_team]

        # Load teams
        teams = schedule_loader.load_teams(force_refresh=False)

        # Verify API was called and result cached
        mock_cache_manager.load_teams.assert_called_once()
        mock_espn_client.fetch_teams.assert_called_once()
        mock_cache_manager.save_teams.assert_called_once_with([sample_team])
        assert teams == [sample_team]

    def test_load_teams_force_refresh(
        self, schedule_loader, mock_espn_client, mock_cache_manager, sample_team
    ):
        """Test force refresh bypasses cache for teams."""
        # Setup mocks
        mock_espn_client.fetch_teams.return_value = [sample_team]

        # Load teams with force_refresh=True
        teams = schedule_loader.load_teams(force_refresh=True)

        # Verify cache was NOT checked
        mock_cache_manager.load_teams.assert_not_called()
        mock_espn_client.fetch_teams.assert_called_once()
        mock_cache_manager.save_teams.assert_called_once_with([sample_team])
        assert teams == [sample_team]

    def test_load_teams_api_returns_empty(
        self, schedule_loader, mock_espn_client, mock_cache_manager
    ):
        """Test handling of empty teams from API."""
        # Setup mocks
        mock_cache_manager.load_teams.return_value = None
        mock_espn_client.fetch_teams.return_value = []

        # Load teams
        teams = schedule_loader.load_teams(force_refresh=False)

        # Verify empty result is handled
        mock_espn_client.fetch_teams.assert_called_once()
        mock_cache_manager.save_teams.assert_not_called()  # Don't cache empty
        assert teams == []

    # Tests for update_results()

    def test_update_results_with_week(
        self, schedule_loader, mock_espn_client, mock_cache_manager, sample_completed_game
    ):
        """Test updating results for specific week."""
        # Setup mocks
        mock_espn_client.fetch_scoreboard.return_value = [sample_completed_game]

        # Update results
        games = schedule_loader.update_results(week=1)

        # Verify scoreboard was fetched and cached
        mock_espn_client.fetch_scoreboard.assert_called_once_with(1)
        mock_cache_manager.save_results.assert_called_once_with([sample_completed_game])
        assert games == [sample_completed_game]

    def test_update_results_current_week(
        self, schedule_loader, mock_espn_client, mock_cache_manager, sample_completed_game
    ):
        """Test updating results for current week (no week specified)."""
        # Setup mocks
        mock_espn_client.fetch_scoreboard.return_value = [sample_completed_game]

        # Update results without week
        games = schedule_loader.update_results(week=None)

        # Verify scoreboard was fetched with None (current week)
        mock_espn_client.fetch_scoreboard.assert_called_once_with(None)
        mock_cache_manager.save_results.assert_called_once_with([sample_completed_game])
        assert games == [sample_completed_game]

    def test_update_results_no_games(
        self, schedule_loader, mock_espn_client, mock_cache_manager
    ):
        """Test handling of no game results."""
        # Setup mocks
        mock_espn_client.fetch_scoreboard.return_value = []

        # Update results
        games = schedule_loader.update_results(week=1)

        # Verify empty result is handled
        mock_espn_client.fetch_scoreboard.assert_called_once_with(1)
        mock_cache_manager.save_results.assert_not_called()  # Don't cache empty
        assert games == []

    # Tests for get_cached_results()

    def test_get_cached_results_exists(
        self, schedule_loader, mock_cache_manager, sample_completed_game
    ):
        """Test getting cached results when they exist."""
        # Setup mocks
        mock_cache_manager.load_results.return_value = [sample_completed_game]

        # Get cached results
        games = schedule_loader.get_cached_results()

        # Verify results were loaded from cache
        mock_cache_manager.load_results.assert_called_once()
        assert games == [sample_completed_game]

    def test_get_cached_results_not_exists(
        self, schedule_loader, mock_cache_manager
    ):
        """Test getting cached results when none exist."""
        # Setup mocks
        mock_cache_manager.load_results.return_value = None

        # Get cached results
        games = schedule_loader.get_cached_results()

        # Verify None is returned
        mock_cache_manager.load_results.assert_called_once()
        assert games is None

    # Tests for clear_all_cache()

    def test_clear_all_cache(self, schedule_loader, mock_cache_manager):
        """Test clearing all cache."""
        # Clear cache
        schedule_loader.clear_all_cache()

        # Verify cache manager's clear was called
        mock_cache_manager.clear_cache.assert_called_once()

    # Tests for get_cache_status()

    def test_get_cache_status(self, schedule_loader, mock_cache_manager):
        """Test getting cache status."""
        # Setup mock
        expected_status = {
            "schedule": {"exists": True, "age_seconds": 1234},
            "results": {"exists": False, "age_seconds": None},
        }
        mock_cache_manager.get_cache_info.return_value = expected_status

        # Get status
        status = schedule_loader.get_cache_status()

        # Verify status was retrieved
        mock_cache_manager.get_cache_info.assert_called_once()
        assert status == expected_status


class FakeESPN:
    """Stands in for ESPN: serves canned weeks and records which were asked for."""

    def __init__(self, weeks, failing_weeks=()):
        self.weeks = weeks
        self.failing_weeks = set(failing_weeks)
        self.requested = []

    def fetch_week(self, week, season):
        self.requested.append(week)
        if week in self.failing_weeks:
            raise ESPNAPIError(f"week {week} unavailable")
        return list(self.weeks.get(week, []))


CHECKED_EARLIER = datetime(2026, 11, 30, 9, 0)
CHECKED_NOW = datetime(2026, 12, 1, 15, 50)


def make_game(
    game_id,
    week,
    completed=False,
    home=None,
    away=None,
    day=6,
    spread=None,
    checked=CHECKED_NOW,
):
    """A 2026 game between teams 1 (home) and 2 (away), with a line if spread is set."""
    return Game(
        id=game_id,
        week=week,
        season=2026,
        home_team_id="1",
        away_team_id="2",
        date=datetime(2026, 12, day, 18, 0, tzinfo=timezone.utc),
        is_completed=completed,
        home_score=home,
        away_score=away,
        home_spread=spread,
        spread_provider="DraftKings" if spread is not None else None,
        spread_updated=checked if spread is not None else None,
    )


class TestRefreshScores:
    """Tests for ScheduleLoader.refresh_scores(), against a real cache on disk."""

    def refresh(self, cache_manager, espn, **kwargs):
        return ScheduleLoader(espn, cache_manager).refresh_scores(season=2026, **kwargs)

    def test_a_game_that_went_final_gets_its_score_saved(self, cache_manager):
        cache_manager.save_schedule([make_game("a", 13)], season=2026)
        espn = FakeESPN({13: [make_game("a", 13, True, 27, 20)]})

        self.refresh(cache_manager, espn)

        saved = cache_manager.load_schedule(2026)[0]
        assert saved.is_completed is True
        assert (saved.home_score, saved.away_score) == (27, 20)

    def test_new_finals_are_reported(self, cache_manager):
        cache_manager.save_schedule(
            [make_game("a", 13), make_game("b", 13)], season=2026
        )
        espn = FakeESPN({13: [make_game("a", 13, True, 27, 20), make_game("b", 13)]})

        summary = self.refresh(cache_manager, espn)

        assert [g.id for g in summary.new_finals] == ["a"]

    def test_only_weeks_with_unfinished_games_are_fetched(self, cache_manager):
        cache_manager.save_schedule(
            [
                make_game("done", 11, True, 10, 3),
                make_game("a", 12),
                make_game("b", 14),
            ],
            season=2026,
        )
        espn = FakeESPN({})

        self.refresh(cache_manager, espn)

        assert espn.requested == [12, 14]

    def test_all_weeks_fetches_the_whole_season(self, cache_manager):
        cache_manager.save_schedule([make_game("a", 12)], season=2026)
        espn = FakeESPN({})

        self.refresh(cache_manager, espn, all_weeks=True)

        assert espn.requested == list(range(1, 19))

    def test_games_espn_did_not_return_are_kept(self, cache_manager):
        cache_manager.save_schedule(
            [make_game("done", 11, True, 10, 3), make_game("a", 13)], season=2026
        )
        espn = FakeESPN({13: [make_game("a", 13, True, 27, 20)]})

        self.refresh(cache_manager, espn)

        saved = {g.id: g for g in cache_manager.load_schedule(2026)}
        assert set(saved) == {"done", "a"}
        assert (saved["done"].home_score, saved["done"].away_score) == (10, 3)

    def test_a_saved_final_is_not_undone_by_a_stale_response(self, cache_manager):
        cache_manager.save_schedule(
            [make_game("a", 13, True, 27, 20), make_game("b", 13)], season=2026
        )
        espn = FakeESPN({13: [make_game("a", 13), make_game("b", 13)]})

        summary = self.refresh(cache_manager, espn)

        saved = {g.id: g for g in cache_manager.load_schedule(2026)}
        assert saved["a"].is_completed is True
        assert (saved["a"].home_score, saved["a"].away_score) == (27, 20)
        assert summary.new_finals == []

    def test_a_corrected_final_score_is_saved_and_reported(self, cache_manager):
        cache_manager.save_schedule([make_game("a", 13, True, 27, 20)], season=2026)
        espn = FakeESPN({13: [make_game("a", 13, True, 27, 23)]})

        summary = self.refresh(cache_manager, espn, all_weeks=True)

        saved = cache_manager.load_schedule(2026)[0]
        assert (saved.home_score, saved.away_score) == (27, 23)
        assert [g.id for g in summary.corrected] == ["a"]
        assert summary.new_finals == []

    def test_a_moved_kickoff_is_saved_and_reported(self, cache_manager):
        cache_manager.save_schedule([make_game("a", 13, day=6)], season=2026)
        espn = FakeESPN({13: [make_game("a", 13, day=7)]})

        summary = self.refresh(cache_manager, espn)

        saved = cache_manager.load_schedule(2026)[0]
        assert saved.date == datetime(2026, 12, 7, 18, 0, tzinfo=timezone.utc)
        assert [g.id for g in summary.rescheduled] == ["a"]

    def test_a_week_that_fails_is_reported_and_the_rest_still_saved(
        self, cache_manager
    ):
        cache_manager.save_schedule(
            [make_game("a", 12), make_game("b", 13)], season=2026
        )
        espn = FakeESPN({13: [make_game("b", 13, True, 14, 7)]}, failing_weeks=[12])

        summary = self.refresh(cache_manager, espn)

        saved = {g.id: g for g in cache_manager.load_schedule(2026)}
        assert summary.failed_weeks == [12]
        assert saved["a"].is_completed is False
        assert (saved["b"].home_score, saved["b"].away_score) == (14, 7)

    def test_nothing_new_leaves_the_cache_file_untouched(self, cache_manager):
        cache_manager.save_schedule([make_game("a", 13)], season=2026)
        path = cache_manager.cache_dir / "schedule_2026.json"
        before = path.read_text()
        espn = FakeESPN({13: [make_game("a", 13)]})

        summary = self.refresh(cache_manager, espn)

        assert path.read_text() == before
        assert summary.changed is False

    def test_a_missing_cache_is_built_from_the_whole_season(self, cache_manager):
        espn = FakeESPN(
            {1: [make_game("w1", 1, True, 20, 17)], 18: [make_game("w18", 18)]}
        )

        summary = self.refresh(cache_manager, espn)

        saved = {g.id: g for g in cache_manager.load_schedule(2026)}
        assert espn.requested == list(range(1, 19))
        assert set(saved) == {"w1", "w18"}
        assert summary.created is True

    def test_a_game_added_to_the_schedule_is_saved_and_reported(self, cache_manager):
        cache_manager.save_schedule([make_game("a", 13)], season=2026)
        espn = FakeESPN({13: [make_game("a", 13), make_game("new", 13)]})

        summary = self.refresh(cache_manager, espn)

        assert {g.id for g in cache_manager.load_schedule(2026)} == {"a", "new"}
        assert [g.id for g in summary.rescheduled] == ["new"]


class TestRefreshOdds:
    """Tests for ScheduleLoader.refresh_odds(), against a real cache on disk."""

    def refresh(self, cache_manager, espn):
        return ScheduleLoader(espn, cache_manager).refresh_odds(season=2026)

    def saved(self, cache_manager):
        return {g.id: g for g in cache_manager.load_schedule(2026)}

    def test_a_new_line_is_saved_on_its_game(self, cache_manager):
        cache_manager.save_schedule([make_game("a", 13)], season=2026)
        espn = FakeESPN({13: [make_game("a", 13, spread=-3.5)]})

        self.refresh(cache_manager, espn)

        game = self.saved(cache_manager)["a"]
        assert game.home_spread == -3.5
        assert game.spread_provider == "DraftKings"
        assert game.spread_updated == CHECKED_NOW

    def test_new_lines_are_reported(self, cache_manager):
        cache_manager.save_schedule(
            [make_game("a", 13), make_game("b", 13)], season=2026
        )
        espn = FakeESPN({13: [make_game("a", 13, spread=-3.5), make_game("b", 13)]})

        summary = self.refresh(cache_manager, espn)

        assert [g.id for g in summary.added] == ["a"]
        assert summary.moved == []

    def test_a_line_that_moved_is_saved_and_reported_with_the_old_number(
        self, cache_manager
    ):
        cache_manager.save_schedule(
            [make_game("a", 13, spread=-3.5, checked=CHECKED_EARLIER)], season=2026
        )
        espn = FakeESPN({13: [make_game("a", 13, spread=-2.5)]})

        summary = self.refresh(cache_manager, espn)

        assert self.saved(cache_manager)["a"].home_spread == -2.5
        assert [(g.id, was) for g, was in summary.moved] == [("a", -3.5)]
        assert summary.added == []

    def test_a_line_that_held_is_not_reported_but_its_checked_time_moves_on(
        self, cache_manager
    ):
        cache_manager.save_schedule(
            [make_game("a", 13, spread=-3.5, checked=CHECKED_EARLIER)], season=2026
        )
        espn = FakeESPN({13: [make_game("a", 13, spread=-3.5)]})

        summary = self.refresh(cache_manager, espn)

        assert summary.added == [] and summary.moved == []
        assert self.saved(cache_manager)["a"].spread_updated == CHECKED_NOW

    def test_the_line_of_a_game_that_has_gone_final_is_removed_and_reported(
        self, cache_manager
    ):
        cache_manager.save_schedule(
            [make_game("done", 12, True, 24, 17, spread=-3.5), make_game("a", 13)],
            season=2026,
        )
        espn = FakeESPN({13: [make_game("a", 13)]})

        summary = self.refresh(cache_manager, espn)

        done = self.saved(cache_manager)["done"]
        assert done.home_spread is None
        assert done.spread_provider is None
        assert done.spread_updated is None
        assert (done.home_score, done.away_score) == (24, 17)
        assert [g.id for g in summary.removed] == ["done"]

    def test_a_final_game_never_gets_a_line(self, cache_manager):
        cache_manager.save_schedule(
            [make_game("done", 13, True, 24, 17), make_game("a", 13)], season=2026
        )
        espn = FakeESPN(
            {13: [make_game("done", 13, spread=-3.5), make_game("a", 13, spread=1.5)]}
        )

        self.refresh(cache_manager, espn)

        assert self.saved(cache_manager)["done"].home_spread is None

    def test_only_weeks_with_unplayed_games_are_fetched(self, cache_manager):
        cache_manager.save_schedule(
            [
                make_game("done", 12, True, 24, 17),
                make_game("a", 13),
                make_game("b", 14),
            ],
            season=2026,
        )
        espn = FakeESPN({})

        self.refresh(cache_manager, espn)

        assert espn.requested == [13, 14]

    def test_a_game_espn_shows_as_finished_loses_its_line_but_gets_no_score(
        self, cache_manager
    ):
        """Recording results is the score refresh's job; this only drops the line."""
        cache_manager.save_schedule([make_game("a", 13, spread=-3.5)], season=2026)
        espn = FakeESPN({13: [make_game("a", 13, True, 27, 20)]})

        summary = self.refresh(cache_manager, espn)

        game = self.saved(cache_manager)["a"]
        assert game.home_spread is None
        assert game.is_completed is False
        assert (game.home_score, game.away_score) == (None, None)
        assert [g.id for g in summary.removed] == ["a"]
        assert [g.id for g in summary.awaiting_scores] == ["a"]

    def test_a_line_espn_stopped_listing_before_kickoff_is_kept(self, cache_manager):
        cache_manager.save_schedule(
            [make_game("a", 13, spread=-3.5, checked=CHECKED_EARLIER)], season=2026
        )
        espn = FakeESPN({13: [make_game("a", 13)]})

        summary = self.refresh(cache_manager, espn)

        game = self.saved(cache_manager)["a"]
        assert game.home_spread == -3.5
        assert game.spread_updated == CHECKED_EARLIER
        assert summary.removed == []

    def test_a_week_that_fails_is_reported_and_keeps_its_lines(self, cache_manager):
        cache_manager.save_schedule(
            [make_game("a", 13, spread=-3.5), make_game("b", 14)], season=2026
        )
        espn = FakeESPN({14: [make_game("b", 14, spread=6.5)]}, failing_weeks=[13])

        summary = self.refresh(cache_manager, espn)

        saved = self.saved(cache_manager)
        assert summary.failed_weeks == [13]
        assert saved["a"].home_spread == -3.5
        assert saved["b"].home_spread == 6.5

    def test_kickoffs_and_the_list_of_games_are_left_alone(self, cache_manager):
        cache_manager.save_schedule([make_game("a", 13, day=6)], season=2026)
        espn = FakeESPN(
            {13: [make_game("a", 13, day=7, spread=-3.5), make_game("new", 13)]}
        )

        self.refresh(cache_manager, espn)

        saved = self.saved(cache_manager)
        assert set(saved) == {"a"}
        assert saved["a"].date.day == 6

    def test_unplayed_games_and_lines_are_counted(self, cache_manager):
        cache_manager.save_schedule(
            [
                make_game("done", 12, True, 24, 17),
                make_game("a", 13),
                make_game("b", 13),
                make_game("c", 14),
            ],
            season=2026,
        )
        espn = FakeESPN(
            {13: [make_game("a", 13, spread=-3.5), make_game("b", 13, spread=0.0)]}
        )

        summary = self.refresh(cache_manager, espn)

        assert summary.total_unplayed == 3
        assert summary.total_with_line == 2

    def test_no_lines_anywhere_leaves_the_cache_file_untouched(self, cache_manager):
        cache_manager.save_schedule([make_game("a", 13)], season=2026)
        path = cache_manager.cache_dir / "schedule_2026.json"
        before = path.read_text()
        espn = FakeESPN({13: [make_game("a", 13)]})

        summary = self.refresh(cache_manager, espn)

        assert path.read_text() == before
        assert summary.saved is False

    def test_a_refresh_that_changed_something_says_it_saved(self, cache_manager):
        cache_manager.save_schedule([make_game("a", 13)], season=2026)
        espn = FakeESPN({13: [make_game("a", 13, spread=-3.5)]})

        assert self.refresh(cache_manager, espn).saved is True

    def test_without_a_cached_schedule_nothing_is_fetched_or_written(
        self, cache_manager
    ):
        espn = FakeESPN({13: [make_game("a", 13, spread=-3.5)]})

        summary = self.refresh(cache_manager, espn)

        assert summary.total_games == 0
        assert espn.requested == []
        assert not (cache_manager.cache_dir / "schedule_2026.json").exists()
