"""
Tests for ESPN API client.

Note: These are placeholder tests. Real API tests are marked with @pytest.mark.api
and can be run with: pytest -m api
"""

import pytest
import requests
import requests_mock

from src.data.espn_api import ESPNAPIClient, ESPNAPIError


class TestESPNAPIClient:
    """Tests for ESPN API Client."""

    @pytest.fixture
    def espn_client(self):
        """Create ESPN API client."""
        return ESPNAPIClient(
            base_url="https://site.api.espn.com/apis/site/v2",
            core_api_url="https://sports.core.api.espn.com/v2",
        )

    @pytest.mark.api
    def test_fetch_teams_real_api(self, espn_client):
        """
        Test real API call to fetch teams.

        Run with: pytest -m api
        """
        teams = espn_client.fetch_teams()
        assert len(teams) == 32
        assert all(team.conference in ["AFC", "NFC"] for team in teams)
        assert all(
            team.division in ["North", "South", "East", "West"] for team in teams
        )

    @pytest.mark.api
    def test_fetch_schedule_real_api(self, espn_client):
        """
        Test real API call to fetch schedule.

        Run with: pytest -m api
        """
        games = espn_client.fetch_schedule(season=2025)
        # Should have 272 regular season games
        assert len(games) > 250
        assert all(1 <= game.week <= 18 for game in games)

    def test_request_timeout(self, espn_client):
        """Test timeout handling."""
        with requests_mock.Mocker() as m:
            m.get(requests_mock.ANY, exc=requests.exceptions.Timeout)

            with pytest.raises(ESPNAPIError, match="timeout"):
                espn_client._make_request("https://example.com")

    def test_request_http_error(self, espn_client):
        """Test HTTP error handling."""
        with requests_mock.Mocker() as m:
            m.get(requests_mock.ANY, status_code=500)

            with pytest.raises(ESPNAPIError, match="HTTP error"):
                espn_client._make_request("https://example.com")

    # Tests for fetch_week()

    SCOREBOARD_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard"

    @staticmethod
    def _event(game_id, completed, home_score, away_score, odds=None):
        """One scoreboard event shaped like ESPN's, home team 27 vs away team 29."""
        competition_extras = {} if odds is None else {"odds": odds}
        return {
            "id": game_id,
            "date": "2026-12-01T01:15Z",
            "season": {"year": 2026, "type": 2},
            "week": {"number": 12},
            "competitions": [
                {
                    "id": game_id,
                    "competitors": [
                        {"id": "27", "homeAway": "home", "score": home_score},
                        {"id": "29", "homeAway": "away", "score": away_score},
                    ],
                    "status": {"type": {"name": "STATUS_FINAL", "completed": completed}},
                    **competition_extras,
                }
            ],
        }

    def test_fetch_week_asks_espn_for_that_week_of_the_season(self, espn_client):
        """The request names the season, the regular season and the week."""
        with requests_mock.Mocker() as m:
            m.get(self.SCOREBOARD_URL, json={"events": []})

            espn_client.fetch_week(12, season=2026)

            assert m.last_request.qs["week"] == ["12"]
            assert m.last_request.qs["dates"] == ["2026"]
            assert m.last_request.qs["seasontype"] == ["2"]

    def test_fetch_week_returns_final_scores(self, espn_client):
        """A finished game comes back completed with both scores."""
        with requests_mock.Mocker() as m:
            m.get(
                self.SCOREBOARD_URL,
                json={"events": [self._event("401873094", True, "24", "17")]},
            )

            games = espn_client.fetch_week(12, season=2026)

        assert len(games) == 1
        game = games[0]
        assert game.id == "401873094"
        assert game.week == 12
        assert (game.home_team_id, game.away_team_id) == ("27", "29")
        assert game.is_completed is True
        assert (game.home_score, game.away_score) == (24, 17)

    def test_fetch_week_leaves_unplayed_games_without_scores(self, espn_client):
        """ESPN reports 0-0 before kickoff; that must not be read as a result."""
        with requests_mock.Mocker() as m:
            m.get(
                self.SCOREBOARD_URL,
                json={"events": [self._event("401873094", False, "0", "0")]},
            )

            game = espn_client.fetch_week(12, season=2026)[0]

        assert game.is_completed is False
        assert (game.home_score, game.away_score) == (None, None)

    def test_fetch_week_raises_when_espn_is_down(self, espn_client):
        """A failed request surfaces as an error instead of an empty week."""
        with requests_mock.Mocker() as m:
            m.get(self.SCOREBOARD_URL, status_code=404)

            with pytest.raises(ESPNAPIError):
                espn_client.fetch_week(12, season=2026)

    # Tests for the point spread on fetch_week() games

    def _unplayed_game_with_odds(self, espn_client, odds):
        with requests_mock.Mocker() as m:
            m.get(
                self.SCOREBOARD_URL,
                json={"events": [self._event("401873101", False, "0", "0", odds)]},
            )
            return espn_client.fetch_week(13, season=2026)[0]

    def test_fetch_week_reads_the_home_teams_spread(self, espn_client):
        """ESPN's "spread" is the home team's line: negative when home is favored."""
        odds = [{"provider": {"name": "DraftKings"}, "details": "TB -7", "spread": -7.0}]

        game = self._unplayed_game_with_odds(espn_client, odds)

        assert game.home_spread == -7.0
        assert game.spread_provider == "DraftKings"
        assert game.spread_updated is not None

    def test_fetch_week_reads_a_pick_em_as_a_spread_of_zero(self, espn_client):
        """A line of 0 is a real line, not a missing one."""
        odds = [{"provider": {"name": "DraftKings"}, "details": "EVEN", "spread": 0.0}]

        game = self._unplayed_game_with_odds(espn_client, odds)

        assert game.home_spread == 0.0

    def test_fetch_week_leaves_a_game_without_odds_without_a_spread(self, espn_client):
        """ESPN sends no odds for finished games or ones too far out."""
        game = self._unplayed_game_with_odds(espn_client, None)

        assert game.home_spread is None
        assert game.spread_provider is None
        assert game.spread_updated is None

    @pytest.mark.parametrize(
        "odds",
        [
            [],
            [{"provider": {"name": "DraftKings"}, "details": "OFF"}],
            [{"provider": {"name": "DraftKings"}, "spread": "n/a"}],
            [{"provider": {"name": "DraftKings"}, "spread": None}],
        ],
    )
    def test_fetch_week_keeps_a_game_whose_odds_cannot_be_read(self, espn_client, odds):
        """Odds without a usable number cost the spread, never the game."""
        game = self._unplayed_game_with_odds(espn_client, odds)

        assert game.id == "401873101"
        assert game.home_spread is None
        assert game.spread_provider is None
