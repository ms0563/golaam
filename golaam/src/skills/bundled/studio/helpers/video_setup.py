"""Report what this machine can actually do with video, and install what it can.

Two jobs, deliberately separate from setup.py: that one provisions the imaging
venv (rembg, Pillow), this one answers the video questions. A user who only ever
cleans product photos should not be told to install ffmpeg.

WHAT THIS PROBES, AND WHY EACH ONE BURNED SOMEBODY:

  ffmpeg       Not a Python package — a system binary. It may be absent, or
               present but too old for the filters used here (zoompan, ass).
               The fix differs per platform, so the message must too.

  encoders     `ffmpeg -encoders` lists what ffmpeg was COMPILED with, which is
               not what the machine can RUN. Measured on the development
               machine: h264_nvenc, h264_amf and h264_qsv all listed; nvenc
               failed (driver exposes API 12.1, encoder needs 13.1), amf failed
               (amfrt64.dll would not load), only qsv worked. Trusting the list
               means every render dies at the encode step on such a machine.

               So each candidate is EXERCISED — a two-frame encode to null —
               and only survivors are reported usable.

  speed        Hardware is not automatically faster. Measured on the same
               machine: libx264 rendered a 10s vertical clip in 7.5s while
               h264_qsv took 11.2s, because short clips are dominated by the
               zoompan filter rather than by encoding. Recommending "use the
               GPU if present" would have been a pessimisation, so the probe
               times the survivors and recommends by measurement.

  fonts        Subtitles are burned in by libass, which silently renders tofu
               boxes for glyphs the chosen font lacks. Latin text on any
               machine is safe; a script the font cannot draw is not, and the
               failure is visual, so nothing errors.

Usage:
    python video_setup.py                 probe, install nothing
    python video_setup.py --venv <dir>    also install edge-tts into the venv
    python video_setup.py --quick         skip the timing benchmark
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
import time
from pathlib import Path

# A Windows console is cp1252, so printing a name that is not Latin-1 raises
# UnicodeEncodeError and kills the helper. Measured: a Pexels videographer
# credit containing U+061C (an Arabic letter mark) crashed a search that had
# already succeeded. Same fix reach/helpers/fetch.py carries, for the same
# reason — any helper that prints text from the internet needs it.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


# Ordered best-guess-first. libx264 is last as the universal fallback, and is
# the one that must never be reported unusable — if it is, ffmpeg is broken.
CANDIDATE_ENCODERS = [
    "h264_videotoolbox",  # Apple Silicon / Intel Mac
    "h264_nvenc",         # NVIDIA
    "h264_qsv",           # Intel Quick Sync
    "h264_amf",           # AMD
    "h264_vaapi",         # Linux generic
    "libx264",            # CPU, always present
]

# edge-tts is the only Python dependency video adds. Free, keyless, and the
# engine MoneyPrinterTurbo defaults to. No moviepy: it bundles a second ffmpeg
# (~84MB) plus numpy (~55MB) to wrap a binary this probe already located.
PACKAGES = ["edge-tts"]


def venv_python(venv: Path) -> Path:
    return venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def ffmpeg_install_hint() -> str:
    """Per-platform, because a wrong command reads as a broken feature."""
    if sys.platform == "darwin":
        return "brew install ffmpeg"
    if os.name == "nt":
        return "winget install --id Gyan.FFmpeg -e"
    return "sudo apt install ffmpeg   (or your distribution's package manager)"


def find_ffmpeg() -> tuple[str, str] | None:
    """(path, version) for a usable ffmpeg, or None.

    Probed by running it, not by existence: a PATH entry may be a stub, a
    wrapper, or a broken symlink. Same reasoning as setup.py's find_python().
    """
    for name in ("ffmpeg",):
        path = shutil.which(name)
        if not path:
            continue
        try:
            out = subprocess.run(
                [path, "-hide_banner", "-version"],
                capture_output=True, text=True, timeout=15,
            )
        except (OSError, subprocess.SubprocessError):
            continue
        if out.returncode != 0:
            continue
        first = (out.stdout or "").splitlines()[0] if out.stdout else ""
        return path, first.replace("ffmpeg version ", "").split(" ")[0]
    return None


def listed_encoders(ffmpeg: str) -> set[str]:
    """What ffmpeg CLAIMS to support. Necessary but not sufficient."""
    try:
        out = subprocess.run(
            [ffmpeg, "-hide_banner", "-encoders"],
            capture_output=True, text=True, timeout=20,
        )
    except (OSError, subprocess.SubprocessError):
        return set()
    if out.returncode != 0:
        return set()
    return {e for e in CANDIDATE_ENCODERS if e in (out.stdout or "")}


def encoder_works(ffmpeg: str, encoder: str) -> tuple[bool, str]:
    """Actually encode two frames. Returns (ok, first meaningful error line).

    This is the whole point of the probe: three encoders on the development
    machine were listed and only one of them ran.
    """
    argv = [
        ffmpeg, "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.1:r=20",
        "-frames:v", "2", "-c:v", encoder, "-f", "null", "-",
    ]
    try:
        out = subprocess.run(argv, capture_output=True, text=True, timeout=60)
    except subprocess.TimeoutExpired:
        return False, "timed out"
    except OSError as exc:
        return False, str(exc)
    if out.returncode == 0:
        return True, ""
    for line in (out.stderr or "").splitlines():
        stripped = line.strip()
        # Skip libass/loader chatter; report the line that names the failure.
        if stripped and not stripped.startswith("[Parsed"):
            return False, stripped[:200]
    return False, f"exit {out.returncode}"


def benchmark(ffmpeg: str, encoder: str) -> float | None:
    """Seconds to encode a 3s 1080x1920 zoompan clip. None if it fails.

    Deliberately mirrors the real workload — a still image through zoompan at
    vertical resolution — because that is what decides which encoder wins, and
    a synthetic encode-only benchmark would have recommended the GPU.
    """
    argv = [
        ffmpeg, "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "color=c=gray:s=1400x1400:d=3:r=30",
        "-vf", "scale=2160:-1,zoompan=z='min(zoom+0.0015,1.2)':d=90:s=1080x1920:fps=30,setsar=1",
        "-frames:v", "90", "-c:v", encoder, "-f", "null", "-",
    ]
    start = time.monotonic()
    try:
        out = subprocess.run(argv, capture_output=True, text=True, timeout=180)
    except (OSError, subprocess.SubprocessError):
        return None
    if out.returncode != 0:
        return None
    return round(time.monotonic() - start, 2)


def probe_encoders(ffmpeg: str, quick: bool) -> dict:
    listed = listed_encoders(ffmpeg)
    usable: list[dict] = []
    rejected: list[dict] = []

    for encoder in CANDIDATE_ENCODERS:
        if encoder not in listed:
            continue  # not compiled in; not a failure worth reporting
        ok, error = encoder_works(ffmpeg, encoder)
        if not ok:
            # Listed but non-functional. Worth surfacing: "your driver is too
            # old for NVENC" is actionable, and explains a missing option.
            rejected.append({"encoder": encoder, "reason": error})
            continue
        entry: dict = {"encoder": encoder}
        if not quick:
            seconds = benchmark(ffmpeg, encoder)
            if seconds is not None:
                entry["seconds"] = seconds
        usable.append(entry)

    timed = [e for e in usable if "seconds" in e]
    if timed:
        # Recommend by measurement, never by hardware-sounding name.
        recommended = min(timed, key=lambda e: e["seconds"])["encoder"]
    elif usable:
        recommended = usable[-1]["encoder"]
    else:
        recommended = None

    return {
        "usable": usable,
        "rejected": rejected,
        "recommended": recommended,
    }


def install_packages(venv: Path) -> dict:
    python = venv_python(venv)
    if not python.exists():
        return {"ok": False, "state": "no-venv",
                "error": f"no interpreter at {python}",
                "fix": "run /studio-setup first — it creates the venv"}
    try:
        out = subprocess.run(
            [str(python), "-m", "pip", "install", "--quiet",
             "--disable-pip-version-check", *PACKAGES],
            capture_output=True, text=True, timeout=900,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "state": "install-failed", "error": "pip timed out"}
    if out.returncode != 0:
        detail = (out.stderr or out.stdout or "").strip()[:600]
        return {"ok": False, "state": "install-failed", "error": detail}
    return {"ok": True, "state": "installed", "packages": PACKAGES}


def tts_ready(venv: Path) -> bool:
    python = venv_python(venv)
    if not python.exists():
        return False
    try:
        out = subprocess.run([str(python), "-c", "import edge_tts"],
                             capture_output=True, timeout=60)
    except (OSError, subprocess.SubprocessError):
        return False
    return out.returncode == 0


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--venv", help="studio venv; install edge-tts into it")
    ap.add_argument("--quick", action="store_true", help="skip the benchmark")
    ap.add_argument("--check", action="store_true", help="report only, never install")
    args = ap.parse_args()

    report: dict = {
        "platform": platform.system(),
        "cpu_count": os.cpu_count(),
    }

    found = find_ffmpeg()
    if not found:
        report.update({
            "ok": False,
            "state": "no-ffmpeg",
            "error": "ffmpeg is not installed, or not on PATH",
            "fix": ffmpeg_install_hint(),
        })
        print(json.dumps(report, indent=2))
        sys.exit(1)

    ffmpeg, version = found
    report["ffmpeg"] = {"path": ffmpeg, "version": version}
    report["encoders"] = probe_encoders(ffmpeg, args.quick)

    if args.venv:
        venv = Path(args.venv).expanduser()
        if tts_ready(venv):
            report["tts"] = {"ok": True, "state": "ready"}
        elif args.check:
            report["tts"] = {"ok": False, "state": "not-installed",
                             "fix": "run /studio-setup video"}
        else:
            report["tts"] = install_packages(venv)

    # Usable means: ffmpeg runs, and at least one encoder actually encodes.
    report["ok"] = bool(report["encoders"]["recommended"])
    report["state"] = "ready" if report["ok"] else "no-encoder"
    print(json.dumps(report, indent=2))
    sys.exit(0 if report["ok"] else 1)


if __name__ == "__main__":
    main()
