"""Background music: find a track, and build the filter that mixes it under speech.

Music is most of why a short "feels produced". A narration over silence reads as
a voice memo; the same narration over a bed reads as a reel. This is the one
quality gap MoneyPrinterTurbo had over the first version of studio's video
sector, and it is worth closing properly rather than approximately.

WHAT THIS DOES THAT MPT DOES NOT: DUCKING.

MPT multiplies the music by a fixed 0.2 and composites it. That is the whole of
their mix. A fixed level cannot be right for both halves of a track — quiet
passages vanish, loud ones fight the voice — so the usual outcome is music that
is either inaudible or slightly in the way.

`sidechaincompress` makes the VOICE control the music's gain: the bed sits at a
useful level and dips automatically whenever the narrator speaks, recovering in
the gaps. That is how broadcast does it, it costs one filter, and it is audibly
better than any fixed number.

Two more things a fixed multiply misses:

  loudnorm   Tracks arrive at wildly different mastered levels, so one file at
             0.2 is background and another at 0.2 is a nightclub. Normalising
             to a target LUFS first makes the mix predictable across a library.

  afade out  A track that stops dead at the last word sounds like a dropped
             connection. Three seconds of fade is what MPT uses and it is
             right.

Nothing is bundled. MPT ships 56MB of tracks; music taste is personal and a
repo is a bad place to keep audio, so this reads a user library
(~/.golaam-next/studio/music/) and tells the caller where to put files when it is
empty.

Usage:
    python music.py list
    python music.py pick   --mood calm
    python music.py filter --music bed.mp3 --duration 18.5 [--volume 0.18]
"""

from __future__ import annotations

import argparse
import json
import os
import random
import subprocess
import sys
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


AUDIO_SUFFIXES = {".mp3", ".m4a", ".wav", ".ogg", ".opus", ".flac", ".aac"}

# Music sits about 18 dB under speech. Lower than most people first guess: the
# bed should be felt rather than heard, and ducking means it can afford to.
DEFAULT_VOLUME = 0.18

# EBU R128 target for the music BEFORE ducking. -23 LUFS is broadcast standard;
# the bed is pulled further down by the volume factor after this.
TARGET_LUFS = -23.0

FADE_OUT_SECONDS = 3.0

# 44.1 kHz stereo, the rate every music track already is and the one AAC
# encodes best. The voice is upsampled to meet the music rather than the music
# being downsampled to meet the voice: resampling 24k speech up costs nothing
# audible, while resampling 44.1k music down to 24k permanently discards
# everything above 12 kHz. MoneyPrinterTurbo pins the output rate for the same
# class of reason (video.py: output_audio_fps, "避免...再次重采样带来的音质波动"
# — avoiding resample-induced quality wobble); ours has to be pinned in the
# filter graph too, because that is where the two streams actually meet.
AUDIO_RATE = 44100
AUDIO_FORMAT = f"sample_fmts=fltp:sample_rates={AUDIO_RATE}:channel_layouts=stereo"

# Mood is a folder name, not a classifier. A user who wants "calm" music puts
# files in music/calm/. Anything at the top level is used for any mood, so the
# feature works before anyone has organised anything.
MOODS = ["calm", "upbeat", "warm", "cinematic"]


def music_dir() -> Path:
    configured = os.environ.get("GOLAAM_CONFIG_DIR")
    home = Path(configured) if configured else Path.home() / ".golaam-next"
    return home / "studio" / "music"


def list_tracks(mood: str | None = None) -> list[Path]:
    """Tracks for a mood, falling back to the whole library.

    A named mood prefers music/<mood>/ but does not require it: an empty mood
    folder must not mean "no music", or the feature breaks for everyone who has
    not sorted their library.
    """
    root = music_dir()
    if not root.exists():
        return []

    def scan(folder: Path) -> list[Path]:
        return sorted(p for p in folder.rglob("*")
                      if p.is_file() and p.suffix.lower() in AUDIO_SUFFIXES)

    if mood:
        specific = root / mood
        if specific.is_dir():
            found = scan(specific)
            if found:
                return found
    return scan(root)


def probe_duration(path: Path) -> float | None:
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", str(path)],
            capture_output=True, text=True, timeout=30,
        )
        return float((out.stdout or "").strip())
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def build_filter(video_duration: float, volume: float, duck: bool,
                 music_label: str = "1:a", voice_label: str = "0:a") -> str:
    """The audio half of a filter_complex, mixing music under narration.

    Returns a chain ending in [aout]. The caller supplies input labels because
    the input order differs between build_video.py and build_reel.py.

    Reading it in order:
      voice  -> split, one copy to the mix and one to drive the compressor
      music  -> loop to length, normalise, trim, drop to `volume`, fade out
      duck   -> sidechaincompress keyed on the voice copy
      mix    -> amix, then the voice back on top at full level
    """
    fade_start = max(0.0, video_duration - FADE_OUT_SECONDS)

    # Both branches are forced to the same rate and layout BEFORE they meet.
    #
    # Measured: edge-tts returns 24000 Hz mono, and music is almost always
    # 44100 Hz stereo. Left alone, ffmpeg inserts its own conversions and
    # settles the mix on the voice's format — the finished file came out
    # 24000 Hz mono, which throws away everything above 12 kHz. That is the
    # air and cymbal content that makes a bed sound produced rather than
    # muffled, so the music was being quietly ruined by the voice's format.
    #
    # sidechaincompress needs the match anyway: it compares two streams, and
    # feeding it mismatched ones leaves the conversion to chance.
    voice_in = f"[{voice_label}]aformat={AUDIO_FORMAT}[vin]"
    parts = [
        voice_in,
        # aloop with a huge sample count then atrim is how a short track covers
        # a long video; -stream_loop on the input would need a second pass.
        f"[{music_label}]aformat={AUDIO_FORMAT},"
        f"aloop=loop=-1:size=2e9,"
        f"atrim=0:{video_duration:.3f},"
        f"loudnorm=I={TARGET_LUFS}:TP=-2:LRA=11,"
        f"aformat={AUDIO_FORMAT},"
        f"volume={volume},"
        f"afade=t=out:st={fade_start:.3f}:d={FADE_OUT_SECONDS}[bed]",
    ]
    # loudnorm resamples to 192 kHz internally and outputs its own layout, so
    # the second aformat above is not redundant — without it the bed arrives at
    # the compressor in a different format from the key.
    voice_label = "vin"

    if duck:
        # The voice must be split: one copy is heard, the other is only a
        # control signal. Using the same stream for both is a common mistake
        # and silently produces no ducking at all.
        parts.append(f"[{voice_label}]asplit=2[vmain][vkey]")
        # threshold/ratio chosen for speech over a bed: dip fast, recover
        # slowly enough not to pump between words.
        parts.append(
            "[bed][vkey]sidechaincompress="
            "threshold=0.05:ratio=8:attack=20:release=400:makeup=1[ducked]"
        )
        # `threshold` here applies to the sidechain KEY — the voice — not to
        # the bed, so attenuating the bed beforehand does not disable the
        # compressor. Verified by measuring the bed in isolation with `volume`
        # on either side of this filter: gain-matched, the two are identical.
        parts.append("[vmain][ducked]amix=inputs=2:duration=first:"
                     "dropout_transition=0:normalize=0[aout]")
    else:
        parts.append(f"[{voice_label}][bed]amix=inputs=2:duration=first:"
                     "dropout_transition=0:normalize=0[aout]")

    return ";".join(parts)


def cmd_list() -> dict:
    tracks = list_tracks()
    return {
        "ok": True,
        "state": "ready" if tracks else "empty",
        "dir": str(music_dir()),
        "count": len(tracks),
        "moods": [m for m in MOODS if (music_dir() / m).is_dir()],
        "tracks": [str(t) for t in tracks[:50]],
        "hint": (
            "" if tracks else
            f"Drop .mp3 or .wav files in {music_dir()} — optionally in "
            f"subfolders named {', '.join(MOODS)}. Free CC0 sources: "
            "freepd.com, incompetech.com, or the YouTube Audio Library."
        ),
    }


def cmd_pick(mood: str | None, seed: int | None) -> dict:
    tracks = list_tracks(mood)
    if not tracks:
        listing = cmd_list()
        return {"ok": False, "state": "no-music", "dir": listing["dir"],
                "hint": listing["hint"]}
    if seed is not None:
        random.seed(seed)
    chosen = random.choice(tracks)
    return {"ok": True, "state": "picked", "path": str(chosen),
            "name": chosen.stem, "mood": mood or "any",
            "duration": probe_duration(chosen), "of": len(tracks)}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("action", choices=["list", "pick", "filter"])
    ap.add_argument("--mood", choices=MOODS)
    ap.add_argument("--seed", type=int, help="reproducible pick, for tests")
    ap.add_argument("--music", help="track path (filter)")
    ap.add_argument("--duration", type=float, help="finished length (filter)")
    ap.add_argument("--volume", type=float, default=DEFAULT_VOLUME)
    ap.add_argument("--no-duck", action="store_true",
                    help="fixed level instead of ducking under the voice")
    ap.add_argument("--music-label", default="1:a")
    ap.add_argument("--voice-label", default="0:a")
    args = ap.parse_args()

    if args.action == "list":
        result = cmd_list()
    elif args.action == "pick":
        result = cmd_pick(args.mood, args.seed)
    else:
        if not args.duration:
            raise SystemExit("--duration is required for filter")
        result = {
            "ok": True, "state": "ready",
            "filter": build_filter(args.duration, args.volume,
                                   not args.no_duck,
                                   args.music_label, args.voice_label),
            "volume": args.volume, "ducking": not args.no_duck,
        }

    print(json.dumps(result, indent=2))
    sys.exit(0 if result.get("ok") else 1)


if __name__ == "__main__":
    main()
