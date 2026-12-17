"""List the available narration voices, and render a spoken sample of one.

WHY THIS EXISTS.

A voice name tells you nothing. `en-GB-SoniaNeural` and `en-GB-LibbyNeural`
are both British women and sound completely different, and no amount of
reading the name settles which one suits a video. MoneyPrinterTurbo has a
Preview Voice button for exactly this reason; without one, picking a voice is
guessing.

Two things make the choice real:

  * THE FULL LIST, grouped. edge-tts offers 322 voices, 47 of them English
    across 14 locales — Australian, Indian, Irish, Kenyan, Singaporean and
    more. The web UI used to show eight, all US and UK, which quietly told
    every other English speaker that Golaam had nothing for them.

  * A SAMPLE YOU CAN HEAR. Microsoft ships personality tags on every voice
    (`VoiceTag.VoicePersonalities` — Andrew is "Warm, Confident, Authentic,
    Honest") and those help, but most non-US voices are tagged the same bland
    "Friendly, Positive". Only listening settles it.

Samples are CACHED under `<studio>/voice-cache/`. The sentence is fixed, so a
voice sampled once never needs the network again — measured 6.5s cold, and the
whole point is that the second click is instant.

Usage:
    python voices.py list [--locale en] [--json]
    python voices.py sample --voice en-GB-SoniaNeural [--out <path>]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import prefs  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


# Fixed on purpose, and the reason is caching: a sample tied to the current
# script could never be reused, so every click would cost a round trip. It also
# says what it is, so a listener knows they are hearing the narration voice
# rather than a system beep.
SAMPLE_TEXT = (
    "This is how I sound. Your video will be narrated in this voice, "
    "with captions timed to every word."
)

# The Multilingual generation is audibly better than the first. Surfacing that
# in the list matters more than it looks: en-US-AriaNeural is the voice most
# tutorials name, and it is why free TTS has a reputation for sounding cheap.
def _generation(short_name: str) -> str:
    return "multilingual" if "Multilingual" in short_name else "standard"


def cache_dir() -> Path:
    return prefs.studio_dir() / "voice-cache"


async def _fetch_voices() -> list[dict]:
    import edge_tts
    return await edge_tts.list_voices()


def list_voices(locale_prefix: str = "en") -> list[dict]:
    """Voices for a locale prefix, flattened to what a picker actually needs.

    Sorted by locale then name so the UI can group without re-sorting, and so
    two runs produce the same order — a list that reshuffles between reloads
    is one nobody can learn.
    """
    try:
        raw = asyncio.run(_fetch_voices())
    except Exception as exc:                      # offline, or a blocked host
        raise SystemExit(json.dumps({
            "ok": False, "state": "list-failed", "error": str(exc)[:300],
        }, indent=2))

    out = []
    for v in raw:
        if locale_prefix and not v.get("Locale", "").startswith(locale_prefix):
            continue
        tag = v.get("VoiceTag") or {}
        out.append({
            "name": v.get("ShortName", ""),
            "gender": v.get("Gender", ""),
            "locale": v.get("Locale", ""),
            "locale_name": v.get("LocaleName", ""),
            # Microsoft's own description of the voice. Bland for many
            # non-US voices ("Friendly, Positive"), genuinely useful for the
            # rest — so it is shown, not relied upon.
            "personalities": tag.get("VoicePersonalities") or [],
            "categories": tag.get("ContentCategories") or [],
            "generation": _generation(v.get("ShortName", "")),
        })
    out.sort(key=lambda v: (v["locale"], v["name"]))
    return out


def sample_path(voice: str) -> Path:
    return cache_dir() / f"{voice}.mp3"


def render_sample(voice: str, out: Path | None = None) -> tuple[Path, bool]:
    """Speak SAMPLE_TEXT in `voice`. Returns (path, was_cached)."""
    target = out or sample_path(voice)
    if target.exists() and target.stat().st_size > 0:
        return target, True

    target.parent.mkdir(parents=True, exist_ok=True)

    async def go():
        import edge_tts
        comm = edge_tts.Communicate(SAMPLE_TEXT, voice)
        await comm.save(str(target))

    try:
        asyncio.run(go())
    except Exception as exc:
        # A bad voice name and a dead network land here alike. Leave nothing
        # half-written behind: a zero-byte mp3 in the cache would be served
        # forever as if it were a real sample.
        try:
            if target.exists() and target.stat().st_size == 0:
                target.unlink()
        except OSError:
            pass
        raise SystemExit(json.dumps({
            "ok": False, "state": "sample-failed", "voice": voice,
            "error": str(exc)[:300],
        }, indent=2))

    return target, False


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("action", choices=["list", "sample"])
    ap.add_argument("--locale", default="en",
                    help="locale prefix to filter by; empty for every language")
    ap.add_argument("--voice", help="voice short name (sample)")
    ap.add_argument("--out", help="write the sample here instead of the cache")
    args = ap.parse_args()

    if args.action == "list":
        voices = list_voices(args.locale)
        print(json.dumps({
            "ok": True,
            "count": len(voices),
            "sample_text": SAMPLE_TEXT,
            "voices": voices,
        }, indent=2))
        return

    if not args.voice:
        raise SystemExit("--voice is required for sample")
    path, cached = render_sample(args.voice, Path(args.out) if args.out else None)
    print(json.dumps({
        "ok": True, "voice": args.voice, "path": str(path),
        "cached": cached, "bytes": path.stat().st_size,
    }, indent=2))


if __name__ == "__main__":
    main()
