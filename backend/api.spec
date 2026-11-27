# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for the NFL Monte Carlo backend.

Build from the project root with the venv activated:

    pyinstaller backend/api.spec

Output: dist/nfl_api_server (dist/nfl_api_server.exe on Windows), which
Electron Builder bundles via `extraResources` in frontend/package.json.
"""

import os

from PyInstaller.utils.hooks import collect_submodules

# SPECPATH is the directory containing this file (backend/).
BACKEND_DIR = SPECPATH

a = Analysis(
    [os.path.join(BACKEND_DIR, "api", "server.py")],
    # backend/ makes the `src` package importable; the script's own directory
    # (backend/api/) is added automatically, which covers `simulation_jobs`.
    pathex=[BACKEND_DIR],
    binaries=[],
    datas=[],
    # uvicorn picks its loop/protocol implementations by name at runtime.
    hiddenimports=collect_submodules("uvicorn"),
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="nfl_api_server",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    runtime_tmpdir=None,
    # Keep the console: Electron reads the backend's stdout/stderr through
    # pipes and hides the window itself (windowsHide). A windowed build has
    # no stdout, which breaks logging.
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
