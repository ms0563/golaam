"""Listen to a recording on this computer: speech to words, with their times.

Studio's Edit room (decisions/0004, slice 1). Whisper runs here, through
faster-whisper (MIT), inside Studio's own Python environment; nothing is
uploaded. Installed on first use, like rembg for photos: a person who never
edits a video never pays for it. The model files are kept in Golaam's own
folder (studio/models/whisper), never in a shared cache.

Usage:
    python listen.py --check              report: is listening ready here? (JSON)
    python listen.py --install            create the venv if needed, install faster-whisper
    <venv python> listen.py FILE [--model base] [--language xx] [--prompt NAMES] [--ffmpeg PATH]
                                          transcribe FILE (ffmpeg reads its sound); print JSON

The JSON has the same shape as Cloudflare's Whisper answer, so one reader in
Golaam (engines/listenEngines.ts) reads every engine:
    {"language": "en", "duration": 61.2,
     "segments": [{"start": 0.0, "end": 4.1, "text": "...",
                   "words": [{"word": " So", "start": 0.0, "end": 0.2}, ...]}]}
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

STUDIO = Path(__file__).resolve().parent.parent
VENV = STUDIO / "venv"
MODELS = STUDIO / "models" / "whisper"
PACKAGE = "faster-whisper"


def venv_python() -> Path:
    return VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def has_faster_whisper(python: Path) -> bool:
    if not python.exists():
        return False
    probe = subprocess.run([str(python), "-c", "import faster_whisper"], capture_output=True)
    return probe.returncode == 0


def check() -> int:
    python = venv_python()
    ready = has_faster_whisper(python)
    print(json.dumps({"ready": ready, "python": str(python), "venv": python.exists()}))
    return 0 if ready else 1


def install() -> int:
    python = venv_python()
    if not python.exists():
        made = subprocess.run([sys.executable, "-m", "venv", str(VENV)], capture_output=True, text=True)
        if made.returncode != 0:
            print(json.dumps({"ok": False, "error": f"Could not make Studio's Python environment: {made.stderr.strip()[-400:]}"}))
            return 1
    pip = subprocess.run(
        [str(python), "-m", "pip", "install", "--disable-pip-version-check", "--quiet", PACKAGE],
        capture_output=True,
        text=True,
    )
    if pip.returncode != 0:
        print(json.dumps({"ok": False, "error": f"Could not install {PACKAGE}: {pip.stderr.strip()[-400:]}"}))
        return 1
    print(json.dumps({"ok": True, "python": str(python)}))
    return 0


def decode(path: str, ffmpeg: str):
    """The sound as Whisper wants it (mono, 16 kHz, float32), read by ffmpeg.

    Not by faster-whisper's own reader (PyAV): measured 2026-11-19, the newest
    faster-whisper (1.2.1) and PyAV (19.0.2) disagree ("open() got an unexpected
    keyword argument 'metadata_errors'"), so every fresh install failed. Golaam
    already relies on ffmpeg for video; reading the sound here keeps listening
    working whatever versions pip brings.
    """
    import numpy as np  # comes with faster-whisper

    ran = subprocess.run(
        [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-i", path, "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
        capture_output=True,
    )
    if ran.returncode != 0:
        raise RuntimeError(f"ffmpeg could not read the sound: {ran.stderr.decode('utf-8', 'replace').strip()[-300:]}")
    return np.frombuffer(ran.stdout, dtype=np.float32)


def transcribe(path: str, model_name: str, language: str | None, ffmpeg: str, prompt: str | None = None) -> int:
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError:
        print(json.dumps({"error": "faster-whisper is not installed here: run listen.py --install"}))
        return 1
    try:
        audio = decode(path, ffmpeg)
    except (OSError, RuntimeError) as error:
        print(json.dumps({"error": str(error)}))
        return 1
    MODELS.mkdir(parents=True, exist_ok=True)
    # int8 on the processor works on every computer; a graphics card is a later step.
    model = WhisperModel(model_name, device="cpu", compute_type="int8", download_root=str(MODELS))
    # The names and words to expect (a channel's name, a product): Whisper's initial prompt.
    segments, info = model.transcribe(audio, language=language or None, initial_prompt=prompt or None, word_timestamps=True, vad_filter=True)
    out = []
    for segment in segments:
        out.append({
            "start": round(segment.start, 3),
            "end": round(segment.end, 3),
            "text": segment.text,
            "words": [{"word": w.word, "start": round(w.start, 3), "end": round(w.end, 3)} for w in (segment.words or [])],
        })
    print(json.dumps({"language": info.language, "duration": round(info.duration, 3), "segments": out}, ensure_ascii=False))
    return 0


def main() -> int:
    # Words in any language: Windows' console code page would refuse most of them.
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("file", nargs="?")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--model", default="base")
    parser.add_argument("--language")
    parser.add_argument("--prompt", help="names and words to expect, so made-up names are heard right")
    parser.add_argument("--ffmpeg", default="ffmpeg", help="the ffmpeg Golaam uses (GOLAAM_FFMPEG_PATH, else the one on PATH)")
    args = parser.parse_args()
    if args.check:
        return check()
    if args.install:
        return install()
    if not args.file:
        parser.error("a file to listen to is required")
    return transcribe(args.file, args.model, args.language, args.ffmpeg, args.prompt)


if __name__ == "__main__":
    sys.exit(main())
