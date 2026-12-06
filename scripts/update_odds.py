#!/usr/bin/env python3
"""
Pull the latest point spreads from ESPN into the app's schedule cache.

Run it from anywhere with the project's virtualenv:

    python scripts/update_odds.py

It saves the spread ESPN lists (DraftKings' line) for each unplayed game in
backend/data/schedule_<season>.json, removes the spread from every game that
is now final, and tells a running backend to reload so the app shows the
change without a restart. ESPN only lists lines for the next week or two.

It never records scores. Run scripts/update_scores.py for those.

Exit code is 0 on success and 1 if ESPN could not be reached for any week or
there is no cached schedule yet.
"""

import argparse
import logging
import sys

from _common import base_parser, notify_backend

from src.data.cache_manager import CacheManager  # noqa: E402
from src.data.espn_api import ESPNAPIClient  # noqa: E402
from src.data.models import CURRENT_SEASON, Game  # noqa: E402
from src.data.schedule_loader import OddsSummary, ScheduleLoader  # noqa: E402
from src.utils.config import Config  # noqa: E402


def parse_args() -> argparse.Namespace:
    """Read the command line."""
    return base_parser(
        "Update the point spreads in the app's cached schedule from ESPN."
    ).parse_args()


def matchup(game: Game, names: dict[str, str], home_spread: float | None) -> str:
    """A game with its favorite's line, such as 'KC -2.5 at LAR'."""
    away = names.get(game.away_team_id, game.away_team_id)
    home = names.get(game.home_team_id, game.home_team_id)
    if home_spread is None:
        return f"{away} at {home}"
    if home_spread == 0:
        return f"{away} at {home} (pick'em)"
    if home_spread < 0:
        return f"{away} at {home} {home_spread:g}"
    return f"{away} {-home_spread:g} at {home}"


def favorite(game: Game, names: dict[str, str], home_spread: float) -> str:
    """Just the favorite and its line, such as 'KC -2.5'."""
    if home_spread == 0:
        return "pick'em"
    team_id = game.home_team_id if home_spread < 0 else game.away_team_id
    return f"{names.get(team_id, team_id)} {-abs(home_spread):g}"


def print_summary(
    summary: OddsSummary, names: dict[str, str], providers: list[str]
) -> None:
    """Say what the refresh changed."""

    def by_kickoff(game: Game) -> tuple:
        return (game.week, game.date)

    if summary.removed:
        print(f"Lines removed because the game is over ({len(summary.removed)}):")
        for game in sorted(summary.removed, key=by_kickoff):
            print(f"  Week {game.week:<2}  {matchup(game, names, None)}")

    if summary.added:
        print(f"New lines ({len(summary.added)}):")
        for game in sorted(summary.added, key=by_kickoff):
            print(f"  Week {game.week:<2}  {matchup(game, names, game.home_spread)}")

    if summary.moved:
        print(f"Line moves ({len(summary.moved)}):")
        for game, was in sorted(summary.moved, key=lambda move: by_kickoff(move[0])):
            print(
                f"  Week {game.week:<2}  {matchup(game, names, game.home_spread)}"
                f" (was {favorite(game, names, was)})"
            )

    changed = summary.removed or summary.added or summary.moved
    if not changed and not summary.failed_weeks:
        print("No line has changed since the last update.")

    source = f" ({', '.join(providers)}, via ESPN)" if providers else ""
    print(
        f"{summary.total_with_line} of {summary.total_unplayed} unplayed games "
        f"have a line{source}."
    )

    if summary.awaiting_scores:
        count = len(summary.awaiting_scores)
        finished = "1 game has" if count == 1 else f"{count} games have"
        print(
            f"{finished} finished since the last score update. "
            "Run scripts/update_scores.py to record the results."
        )

    if summary.failed_weeks:
        weeks = ", ".join(str(week) for week in summary.failed_weeks)
        print(f"Could not reach ESPN for week(s) {weeks}. Run again to retry.")


def main() -> int:
    """Refresh the lines and report. Returns the process exit code."""
    args = parse_args()
    if not args.verbose:
        logging.disable(logging.WARNING)

    config = Config.load()
    cache = CacheManager(args.cache_dir)
    espn = ESPNAPIClient(config.ESPN_API_BASE_URL, config.ESPN_CORE_API_BASE_URL)
    loader = ScheduleLoader(espn, cache)

    summary = loader.refresh_odds(CURRENT_SEASON)

    if summary.total_games == 0:
        print("No cached schedule found. Run scripts/update_scores.py first.")
        return 1

    names = {team.id: team.abbreviation for team in cache.load_teams() or []}
    games = cache.load_schedule(CURRENT_SEASON) or []
    providers = sorted({g.spread_provider for g in games if g.spread_provider})
    print_summary(summary, names, providers)

    if summary.saved and not args.no_reload:
        notify_backend(args.port)

    return 1 if summary.failed_weeks else 0


if __name__ == "__main__":
    sys.exit(main())
