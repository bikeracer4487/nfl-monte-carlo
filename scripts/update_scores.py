#!/usr/bin/env python3
"""
Pull the latest official NFL scores from ESPN into the app's schedule cache.

Run it from anywhere with the project's virtualenv:

    python scripts/update_scores.py

It checks the weeks that still have unfinished games, saves any new final
scores to backend/data/schedule_<season>.json, and tells a running backend to
reload so the app shows them without a restart. What-if overrides are left
alone.

Exit code is 0 on success and 1 if ESPN could not be reached for any week.
"""

import argparse
import logging
import sys

from _common import base_parser, notify_backend

from src.data.cache_manager import CacheManager  # noqa: E402
from src.data.espn_api import ESPNAPIClient  # noqa: E402
from src.data.models import CURRENT_SEASON, Game  # noqa: E402
from src.data.schedule_loader import RefreshSummary, ScheduleLoader  # noqa: E402
from src.utils.config import Config  # noqa: E402


def parse_args() -> argparse.Namespace:
    """Read the command line."""
    parser = base_parser(
        "Update the app's cached schedule with the latest ESPN scores."
    )
    parser.add_argument(
        "--all-weeks",
        action="store_true",
        help="re-check finished weeks too (picks up corrected scores)",
    )
    return parser.parse_args()


def describe(game: Game, names: dict[str, str]) -> str:
    """One line for a game, such as 'Week 12  CAR 17 at TB 24'."""
    away = names.get(game.away_team_id, game.away_team_id)
    home = names.get(game.home_team_id, game.home_team_id)
    if game.is_completed:
        return (
            f"Week {game.week:<2}  {away} {game.away_score} at {home} {game.home_score}"
        )
    kickoff = game.date.astimezone()
    when = f"{kickoff:%a %b} {kickoff.day}, {kickoff.hour % 12 or 12}:{kickoff:%M %p}"
    return f"Week {game.week:<2}  {away} at {home}, {when}"


def print_summary(summary: RefreshSummary, names: dict[str, str]) -> None:
    """Say what the refresh changed."""
    if summary.created:
        print("No cached schedule found, so the whole season was fetched.")

    sections = [
        ("New final scores", summary.new_finals),
        ("Corrected final scores", summary.corrected),
        ("Schedule changes", summary.rescheduled),
    ]
    for title, games in sections:
        if not games:
            continue
        print(f"{title} ({len(games)}):")
        for game in sorted(games, key=lambda g: (g.week, g.date)):
            print(f"  {describe(game, names)}")

    if not summary.changed and not summary.failed_weeks:
        print("No new scores. The cache is already up to date.")

    print(f"{summary.total_final} of {summary.total_games} games are final.")

    if summary.failed_weeks:
        weeks = ", ".join(str(week) for week in summary.failed_weeks)
        print(f"Could not reach ESPN for week(s) {weeks}. Run again to retry.")


def main() -> int:
    """Refresh the cache and report. Returns the process exit code."""
    args = parse_args()
    if not args.verbose:
        logging.disable(logging.WARNING)

    config = Config.load()
    cache = CacheManager(args.cache_dir)
    espn = ESPNAPIClient(config.ESPN_API_BASE_URL, config.ESPN_CORE_API_BASE_URL)
    loader = ScheduleLoader(espn, cache)

    summary = loader.refresh_scores(CURRENT_SEASON, all_weeks=args.all_weeks)

    if summary.total_games == 0:
        print("Could not fetch the schedule from ESPN. Nothing was changed.")
        return 1

    teams = cache.load_teams() or []
    names = {team.id: team.abbreviation for team in teams}
    print_summary(summary, names)

    if summary.changed and not args.no_reload:
        notify_backend(args.port)

    return 1 if summary.failed_weeks else 0


if __name__ == "__main__":
    sys.exit(main())
