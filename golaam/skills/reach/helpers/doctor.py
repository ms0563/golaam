"""What can golaam-next reach right now, and through which backend.

Reports rather than acts, like the setup check. The point is that "can I read
Twitter" has a real answer that depends on installed tools, configured keys and
a signed-in Browser tool — and guessing wrong wastes a turn on a command that
was never going to work.

The probe distinguishes four states where `which()` reports one. That
distinction is taken from agent-reach's probe.py, which records the failure it
came from: a stale venv shim passes `which()` and then fails on exec, because a
system Python upgrade left the shebang pointing at an interpreter that no longer
exists (the old Golaam's setupState.ts had the same latent bug for ollama
and python — see ATTRIBUTION.md).

    ok       runs and answers
    missing  not on PATH at all
    broken   on PATH but cannot execute (exit 126/127, or exec fails)
    timeout  runs but does not return
    error    runs and fails

Usage:
    python doctor.py                 human-readable
    python doctor.py --json          machine-readable
    python doctor.py --channel reddit
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from dataclasses import asdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from channels import CHANNELS, Channel, by_name, key  # noqa: E402

#: Shell convention: 126 = found but not executable, 127 = not found.
_BROKEN_EXIT_CODES = (126, 127)


def _known_install_dirs(cmd: str) -> list[str]:
    """Places a package manager installs to but may not put on PATH.

    winget is the specific case: it installs into
    %LOCALAPPDATA%\\Microsoft\\WinGet\\Packages\\<id>\\ and adds a shim to a
    Links directory it also adds to PATH — but the PATH entry only reaches
    shells started afterwards, and on this machine the Links directory did not
    exist at all after installing yt-dlp. Reporting "missing" for a binary that
    is present sends the user to reinstall something they already have.
    """
    out: list[str] = []
    local = os.environ.get("LOCALAPPDATA")
    if not local:
        return out
    exe = f"{cmd}.exe"
    links = Path(local) / "Microsoft" / "WinGet" / "Links" / exe
    if links.exists():
        out.append(str(links))
    pkgs = Path(local) / "Microsoft" / "WinGet" / "Packages"
    if pkgs.is_dir():
        try:
            for d in pkgs.iterdir():
                if cmd.lower() in d.name.lower():
                    hit = next(d.rglob(exe), None)
                    if hit:
                        out.append(str(hit))
        except OSError:
            pass
    return out


def resolve_command(cmd: str) -> str | None:
    """Full path to a runnable command, or None.

    PATH first, then the package-manager locations above — so a freshly
    installed tool is usable in the session that installed it.
    """
    found = shutil.which(cmd)
    if found:
        return found
    return next(iter(_known_install_dirs(cmd)), None)


def probe_command(cmd: str, args=("--version",), timeout: int = 10) -> dict:
    """Is this command actually usable?

    Executes rather than trusting PATH, because the interesting failure is a
    command that exists and cannot run.
    """
    resolved = resolve_command(cmd)
    if not resolved:
        return {"status": "missing", "hint": f"{cmd} is not on PATH"}
    cmd = resolved
    try:
        proc = subprocess.run(
            [cmd, *args],
            capture_output=True,
            text=True,
            timeout=timeout,
            errors="replace",
        )
    except FileNotFoundError:
        # which() found a shim, exec did not. The classic stale-venv failure.
        return {
            "status": "broken",
            "hint": f"{cmd} is on PATH but cannot execute — usually a stale "
            f"install after a Python upgrade. Reinstall it.",
        }
    except subprocess.TimeoutExpired:
        return {"status": "timeout", "hint": f"{cmd} did not respond in {timeout}s"}
    except OSError as exc:
        return {"status": "error", "hint": str(exc)[:200]}

    if proc.returncode in _BROKEN_EXIT_CODES:
        return {
            "status": "broken",
            "hint": f"{cmd} exited {proc.returncode} — present but not runnable",
        }
    if proc.returncode != 0:
        return {"status": "error", "hint": (proc.stderr or proc.stdout).strip()[:200]}
    return {"status": "ok", "output": (proc.stdout or proc.stderr).strip()[:120]}


def backend_available(backend: str) -> dict:
    """Can this specific backend serve a request right now?"""
    # Every model has WebFetch in golaam-next.
    if backend == "webfetch":
        return {"status": "ok", "detail": "the WebFetch tool"}

    # Only some models have a search of their own (Claude on the plan does);
    # this script cannot tell which model is asking.
    if backend == "websearch":
        return {
            "status": "unknown",
            "hint": "only some models have their own web search (Claude on the "
            "plan does); others need a Serper or Exa key in Settings > Keys",
        }

    # Key-gated backends: the key's presence is the whole test. Validating it
    # would cost an API call on every doctor run, which is not worth it.
    for name, env in (("serper", "SERPER_API_KEY"), ("exa", "EXA_API_KEY")):
        if backend == name:
            return (
                {"status": "ok", "detail": f"{env} is set"}
                if key(env)
                else {"status": "missing", "hint": f"save {env} in Settings > Keys"}
            )

    if backend == "ytdlp":
        r = probe_command("yt-dlp")
        return {**r, "detail": r.get("output", "")}

    if backend == "browser":
        # Cannot be verified from a subprocess — whether the user is signed in
        # to a site in the Browser tool's window is golaam-next-side state.
        # Reported as unknown rather than guessed.
        return {
            "status": "unknown",
            "hint": "use the Browser tool (it needs Chrome, Edge or Brave); "
            "sign in to the site in its window once",
        }

    # Pure-HTTP backends need nothing installed; they either answer or they do
    # not, and finding out costs a request we should not make on a health check.
    if backend in ("jina", "rsslib", "ghapi", "hnapi", "redditjson", "v2exapi"):
        return {"status": "ok", "detail": "no setup required"}

    return {"status": "unknown", "hint": f"no probe defined for '{backend}'"}


def evaluate(channel: Channel) -> dict:
    """First working backend wins — that is what 'ordered' means."""
    results = {}
    active = None
    for b in channel.backends:
        r = backend_available(b)
        results[b] = r
        if active is None and r["status"] in ("ok", "unknown"):
            active = b
    return {
        "channel": channel.name,
        "description": channel.description,
        "tier": channel.tier,
        "backends": results,
        "active_backend": active,
        "usable": active is not None,
        "setup_hint": channel.setup_hint,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="What can Golaam reach right now?")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--channel", help="report on one channel only")
    args = ap.parse_args()

    if args.channel:
        ch = by_name(args.channel)
        if not ch:
            print(json.dumps({"ok": False, "error": f"unknown channel '{args.channel}'",
                              "known": [c.name for c in CHANNELS]}))
            sys.exit(1)
        targets = [ch]
    else:
        targets = CHANNELS

    report = [evaluate(c) for c in targets]

    if args.json:
        print(json.dumps({"ok": True, "channels": report}, indent=2))
        return

    for r in report:
        mark = "OK  " if r["usable"] else "--  "
        via = f" via {r['active_backend']}" if r["active_backend"] else ""
        print(f"{mark}{r['channel']:14} tier {r['tier']}{via}")
        if not r["usable"] and r["setup_hint"]:
            print(f"      -> {r['setup_hint']}")


if __name__ == "__main__":
    main()
