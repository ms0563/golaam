"""Provision (or report on) the studio Python environment.

Modelled on plugins/voice/scripts/ensure-venv.mjs, which solves the same problem
for speech: a private venv inside the workspace, provisioned on first use rather
than at install, so a user who never edits a photo never pays for it.

Two differences from the voice plugin, both deliberate:

  * The venv lives under the studio workspace (the user's config home), not
    inside the repo. rembg's dependency tree writes paths long enough to hit
    Windows MAX_PATH (260 chars) — an install into a repo cloned somewhere like
    C:\\Users\\x\\Documents\\projects\\Golaam-Code\\... silently truncates and
    leaves a half-written package that imports as a namespace but has no
    contents. Measured: the failing path was exactly 260 characters.

  * The ~176MB model is fetched on first real use, not here, so setup stays
    fast and an offline machine can still finish provisioning.

Usage:
    python setup.py                 provision if needed
    python setup.py --check         report only, exit 1 if not ready
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

# rembg needs 3.11+. The voice plugin caps at 3.13; nothing here requires that
# ceiling, but staying inside the same window avoids a second Python install.
MIN_MINOR = 11
MAX_MINOR = 13

PACKAGES = ["rembg[cpu]", "pillow"]


def venv_python(venv: Path) -> Path:
    return venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def ready(venv: Path) -> bool:
    """True when the venv exists and the packages actually import.

    Importing is the test rather than checking for a directory: a truncated
    install leaves rembg/ present-but-empty, which imports as an empty namespace
    package and fails only later, at the first real call.
    """
    py = venv_python(venv)
    if not py.exists():
        return False
    probe = subprocess.run(
        [str(py), "-c", "from rembg import remove; from PIL import Image"],
        capture_output=True,
    )
    return probe.returncode == 0


def _candidates() -> list[str]:
    """Interpreters to probe, best first.

    VERSIONED NAMES COME FIRST, newest supported downwards. `python3` is
    whichever interpreter the OS most recently made the default, and that moves:
    on a current Homebrew macOS it is 3.14, outside this window, while
    python3.12 sits in the same directory. Probing only the generic names made
    setup report "needs Python 3.11-3.13 — fix: brew install python@3.12" on a
    machine where python@3.12 was ALREADY INSTALLED, which is the worst kind of
    error message: it names a fix the user has already applied. The workaround
    people reached for was symlinking python3, which is a bad thing to do to a
    system for one optional feature.

    Absolute paths last, for an interpreter installed but not on PATH.
    """
    supported = range(MAX_MINOR, MIN_MINOR - 1, -1)
    named = [f"python3.{m}" for m in supported]
    generic = ["python3", "python", "py"]
    absolute = [
        prefix.format(m=m)
        for m in supported
        for prefix in ("/opt/homebrew/bin/python3.{m}", "/usr/local/bin/python3.{m}")
    ]
    return named + generic + absolute


def find_python() -> tuple[str, str] | None:
    """Locate a usable system Python, or None.

    Probes the version rather than trusting the name: on Windows `python3`
    resolves to a Microsoft Store stub that prints an advert and exits non-zero.
    """
    return _probe_all()[0]


def _probe_all() -> tuple[tuple[str, str] | None, list[str]]:
    """(first usable interpreter, versions seen but rejected).

    The rejected list exists so the failure can say "found 3.14, needs 3.11-3.13"
    rather than "no python" on a machine that plainly has one.
    """
    rejected: list[str] = []
    for candidate in _candidates():
        try:
            probe = subprocess.run(
                [candidate, "-c", 'import sys; print("%d.%d" % sys.version_info[:2])'],
                capture_output=True, text=True, timeout=15,
            )
        except (OSError, subprocess.SubprocessError):
            continue
        if probe.returncode != 0:
            continue
        version = probe.stdout.strip()
        try:
            minor = int(version.split(".")[1])
        except (IndexError, ValueError):
            continue
        if MIN_MINOR <= minor <= MAX_MINOR:
            return (candidate, version), rejected
        if version not in rejected:
            rejected.append(version)
    return None, rejected


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--venv", required=True, help="path to the studio venv")
    ap.add_argument("--check", action="store_true", help="report only")
    args = ap.parse_args()

    venv = Path(args.venv).expanduser()

    if ready(venv):
        print(json.dumps({"ok": True, "state": "ready", "python": str(venv_python(venv))}))
        return

    if args.check:
        print(json.dumps({"ok": False, "state": "missing",
                          "fix": "/studio-setup"}))
        sys.exit(1)

    found, rejected = _probe_all()
    if not found:
        # Name what was actually found. "no python" on a machine holding three
        # interpreters reads as a broken detector, and sends the user to
        # install something they may already have.
        seen = ", ".join(f"3.{v.split('.')[1]}" if "." in v else v for v in rejected)
        print(json.dumps({
            "ok": False,
            "state": "no-python",
            "error": (f"found Python {seen}, but rembg needs 3.{MIN_MINOR}-3.{MAX_MINOR}"
                      if rejected else f"needs Python 3.{MIN_MINOR}-3.{MAX_MINOR}"),
            "fix": ("brew install python@3.12" if sys.platform == "darwin"
                    else "winget install --id Python.Python.3.12 -e" if os.name == "nt"
                    else "sudo apt install python3.12"),
        }))
        sys.exit(1)

    cmd, version = found
    venv.parent.mkdir(parents=True, exist_ok=True)

    if not venv_python(venv).exists():
        made = subprocess.run([cmd, "-m", "venv", str(venv)], capture_output=True, text=True)
        if made.returncode != 0:
            print(json.dumps({"ok": False, "state": "venv-failed",
                              "error": (made.stderr or made.stdout).strip()[:400]}))
            sys.exit(1)

    py = venv_python(venv)
    install = subprocess.run(
        [str(py), "-m", "pip", "install", "--quiet", "--disable-pip-version-check", *PACKAGES],
        capture_output=True, text=True,
    )
    # pip's exit code is not sufficient on Windows: a MAX_PATH truncation can
    # report success while leaving the package unusable. Verify by importing.
    if not ready(venv):
        detail = (install.stderr or install.stdout).strip()[:600]
        hint = ""
        if "No such file or directory" in detail or len(str(venv)) > 120:
            hint = (" The venv path is long; Windows truncates paths over 260 "
                    "characters mid-install. Enable long paths, or set "
                    "GOLAAM_CONFIG_DIR to somewhere shorter.")
        print(json.dumps({"ok": False, "state": "install-failed",
                          "error": detail + hint}))
        sys.exit(1)

    print(json.dumps({"ok": True, "state": "provisioned",
                      "python_version": version, "python": str(py)}))


if __name__ == "__main__":
    main()
