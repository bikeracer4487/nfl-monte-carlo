"""
Shared pieces of the update scripts: the import path, the command line options
they have in common, and telling a running backend to reload.
"""

import argparse
import os
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CACHE_DIR = REPO_ROOT / "backend" / "data"


def _use_project_venv() -> None:
    """Re-run the script under the repo's venv/ or .venv/ if it isn't already.

    Lets `python scripts/update_scores.py` work without activating the venv
    first, since the backend's dependencies (python-dotenv, etc.) live there.
    Looks in the same places Electron does.
    """
    if os.environ.get("NFL_MC_VENV_REEXEC"):
        return
    for name in ("venv", ".venv"):
        venv = REPO_ROOT / name
        python = venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        if not python.exists():
            continue
        if Path(sys.prefix).resolve() == venv.resolve():
            return
        os.environ["NFL_MC_VENV_REEXEC"] = "1"
        os.execv(str(python), [str(python), *sys.argv])


_use_project_venv()

import requests  # noqa: E402

# Lets the scripts import the backend's "src" package.
sys.path.insert(0, str(REPO_ROOT / "backend"))


def base_parser(description: str) -> argparse.ArgumentParser:
    """A parser with the options every update script takes."""
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=DEFAULT_CACHE_DIR,
        help="cache directory to update (default: backend/data, the app's cache)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.getenv("PORT", 8000)),
        help="port of the running backend to notify (default: $PORT or 8000)",
    )
    parser.add_argument(
        "--no-reload",
        action="store_true",
        help="don't tell a running backend to reload",
    )
    parser.add_argument(
        "--verbose", action="store_true", help="show the backend's log messages"
    )
    return parser


def notify_backend(port: int) -> None:
    """Ask a running backend to re-read the cache, if there is one."""
    url = f"http://127.0.0.1:{port}/schedule/reload"
    try:
        response = requests.post(url, timeout=5)
    except requests.RequestException:
        print(
            "The app isn't running, so it will pick up the changes next time it starts."
        )
        return

    if response.ok:
        print("The running app has reloaded the schedule.")
    else:
        print(
            f"The backend on port {port} did not reload (HTTP {response.status_code}). "
            "Restart the app to see the changes."
        )
