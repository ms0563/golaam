"""Speak a script, and write subtitles timed to it.

Free and local-ish: edge-tts is Microsoft's endpoint, needs no key and no
account, and is the engine MoneyPrinterTurbo defaults to. The audio duration it
returns is what times the whole video — images are cut to the narration, never
the other way round.

THREE THINGS MEASURED THE HARD WAY, each silent when wrong:

  1. edge-tts 7.x defaults to boundary="SentenceBoundary". Word timings need
     boundary="WordBoundary" passed explicitly. Without it a 3-sentence script
     yields 2 cues instead of 18, and captions sit on screen for five seconds
     at a time. Nothing errors.

  2. Word cues carry NO PUNCTUATION — 'necklace', never 'necklace.'. So
     sentence boundaries cannot be recovered from the cues at all; they are
     recovered by walking the ORIGINAL text alongside them. An early version
     tried to read punctuation off the cues and silently never broke a line.

  3. libass renders against a default 384x288 canvas and scales up, so
     FontSize and MarginV in an SRT force_style are NOT pixels. Measured:
     FontSize=17, MarginV=210 put captions in the middle of a 1080x1920 frame,
     directly over the product. Writing ASS with an explicit PlayResX/PlayResY
     makes both mean what they say.

Usage:
    python narrate.py --text "..." --voice en-US-AndrewMultilingualNeural \
        --out-dir <dir> [--width 1080] [--height 1920]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import subprocess
import sys
from pathlib import Path

# Helpers are seeded side by side and run by absolute path, so the
# directory is not automatically importable.
sys.path.insert(0, str(Path(__file__).parent))
import prefs  # noqa: E402


# A Windows console is cp1252, so printing a name that is not Latin-1 raises
# UnicodeEncodeError and kills the helper. Measured: a Pexels videographer
# credit containing U+061C (an Arabic letter mark) crashed a search that had
# already succeeded. Same fix reach/helpers/fetch.py carries, for the same
# reason — any helper that prints text from the internet needs it.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


# The newer Multilingual voices are audibly better than the first generation.
# en-US-AriaNeural is the one most tutorials name, and it is the reason free TTS
# has a reputation for sounding cheap.
DEFAULT_VOICE = "en-US-AndrewMultilingualNeural"

# Characters per caption line at 1080 wide. Wider looks cramped against the
# frame edge; narrower wastes lines and makes captions flicker.
MAX_CHARS = 28


def timestamp_ass(seconds: float) -> str:
    """ASS wants centiseconds: H:MM:SS.cc"""
    h = int(seconds // 3600)
    m = int(seconds % 3600 // 60)
    s = seconds % 60
    return f"{h}:{m:02d}:{s:05.2f}"


async def synthesise(text: str, voice: str, mp3: Path):
    import edge_tts  # imported here so --help works without the venv

    comm = edge_tts.Communicate(text, voice, boundary="WordBoundary")
    sub = edge_tts.SubMaker()
    with open(mp3, "wb") as handle:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                handle.write(chunk["data"])
            else:
                sub.feed(chunk)
    return sub.cues


def sentence_end_flags(text: str, cues: list) -> list[bool]:
    """Which CUE indexes end a sentence, read from the SOURCE text.

    The cues cannot answer this themselves: edge-tts strips punctuation from
    them. But the two sequences are not parallel either — the source may hold
    tokens that are never spoken, and each one shifts every later flag.
    Measured: "handmade — gold" yields 32 source words against 31 cues, because
    the em-dash is a token in the text and silence in the audio, so every
    sentence break after it landed one word late and captions ran past the full
    stop ("it We").

    So walk the two together, matching on letters and digits only, and attach
    each sentence-ending token to the cue it actually corresponds to.
    """
    def key(token: str) -> str:
        return re.sub(r"[^0-9a-z]", "", token.lower())

    tokens = [(t, key(t)) for t in re.findall(r"\S+", text)]
    flags = [False] * len(cues)
    position = 0

    for index, cue in enumerate(cues):
        spoken = key(cue.content)
        # Skip source tokens that carry no letters or digits (a bare dash, an
        # ellipsis): they are punctuation the voice does not utter.
        while position < len(tokens) and not tokens[position][1]:
            position += 1
        if position >= len(tokens):
            break
        token, token_key = tokens[position]
        # Tolerate the mismatch that remains: edge-tts may split or merge a
        # hyphenated or numeric token. Advance only on a real correspondence.
        if not (spoken and (token_key == spoken
                            or token_key.startswith(spoken)
                            or spoken.startswith(token_key))):
            continue

        # ONE CUE CAN COVER SEVERAL SOURCE TOKENS, and the sentence-ending one
        # may be any of them. Measured: edge-tts returns "1,000 dollars." as a
        # SINGLE cue "1,000 dollars", so matching one token per cue left the
        # token carrying the full stop unexamined and the caption ran straight
        # through the sentence break — "1,000 dollars Roughly 2.3".
        #
        # Numeric phrases are where this shows up ("2.5 percent", "1,000
        # dollars", "3 million"), which is the same class of edge case
        # MoneyPrinterTurbo guards in split_string_by_punctuations, arriving
        # from the opposite direction: they must NOT split on the dot inside
        # 2.5, we must not MISS the dot after dollars.
        consumed = token_key
        last = position
        while (consumed != spoken and len(consumed) < len(spoken)
               and last + 1 < len(tokens)):
            nxt_key = tokens[last + 1][1]
            if not nxt_key:                       # bare punctuation token
                last += 1
                continue
            if not spoken.startswith(consumed + nxt_key):
                break
            consumed += nxt_key
            last += 1

        # A sentence ends here if ANY token this cue covers ends one.
        flags[index] = any(
            tokens[i][0].rstrip("\"')]}").endswith((".", "!", "?", "…"))
            for i in range(position, last + 1)
        )
        position = last + 1

    return flags


def pack(words: list, budget: int) -> list[list]:
    """Fill lines to a character budget, then even out the tail.

    Greedy packing leaves the remainder on the last line, so a sentence running
    one word past the budget shows a single word alone on screen. Pull words
    back while the previous line still fits.
    """
    lines: list[list] = []
    current: list = []
    for word in words:
        if current and len(" ".join(c.content for c in current + [word])) > budget:
            lines.append(current)
            current = []
        current.append(word)
    if current:
        lines.append(current)

    while len(lines) > 1 and len(lines[-1]) == 1:
        previous = lines[-2]
        moved = previous[-1]
        if len(" ".join(c.content for c in [moved] + lines[-1])) > budget:
            break
        lines[-2] = previous[:-1]
        lines[-1] = [moved] + lines[-1]
        if not lines[-2]:
            lines.pop(-2)
            break
    return lines


def group(cues: list, text: str) -> list[list]:
    """Word cues into caption lines: sentence-aware, then budget-packed."""
    ends = sentence_end_flags(text, cues)
    lines: list[list] = []
    sentence: list = []
    for index, cue in enumerate(cues):
        sentence.append(cue)
        if ends[index]:  # a caption must never run past a full stop
            lines += pack(sentence, MAX_CHARS)
            sentence = []
    if sentence:
        lines += pack(sentence, MAX_CHARS)
    return lines


def ass_colour(value: str, alpha: str = "00") -> str:
    """#RRGGBB -> ASS &HAABBGGRR.

    ASS is little-endian BGR with alpha FIRST, and its alpha is INVERTED —
    00 is opaque, FF is transparent. Feeding it a CSS hex string directly
    swaps red and blue, which reads as a theme choice rather than a bug.
    """
    text = value.strip().lstrip("#")
    if len(text) != 6:
        return "&H00FFFFFF"
    r, g, b = text[0:2], text[2:4], text[4:6]
    return f"&H{alpha}{b}{g}{r}".upper()


#: Caption baseline, as a proportion of frame height from the bottom edge.
POSITIONS = {"bottom": 0.078, "center": 0.42, "top": 0.80}


def to_ass(lines: list[list], width: int, height: int,
           font: str = "Arial", font_scale: float = 1.0,
           colour: str = "#FFFFFF", outline: str = "#000000",
           outline_width: float = 5.0, position: str = "bottom",
           box: bool = False) -> str:
    """ASS with an explicit PlayRes, so sizes and margins are real pixels.

    Sizes are PROPORTIONS of the frame, not constants: a caption sized for
    1080x1920 is unreadable at 720 wide and cartoonish at 4K. MoneyPrinterTurbo
    takes an absolute font_size (default 60), which is why its default looks
    right at exactly one resolution.
    """
    font_size = max(28, round(height * 0.033 * font_scale))
    margin_v = max(40, round(height * POSITIONS.get(position, 0.078)))
    side = max(40, round(width * 0.074))
    # BorderStyle 3 fills a box behind the text instead of outlining it: more
    # legible over busy footage, heavier over calm footage.
    border_style = 3 if box else 1

    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding
Style: D,{font},{font_size},{ass_colour(colour)},{ass_colour(colour)},{ass_colour(outline, "C8")},&H00000000,-1,0,0,0,100,100,1.2,0,{border_style},{outline_width},2,2,{side},{side},{margin_v},1

[Events]
Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
"""
    events = []
    for grp in lines:
        body = " ".join(c.content for c in grp).strip()
        start = timestamp_ass(grp[0].start.total_seconds())
        end = timestamp_ass(grp[-1].end.total_seconds())
        events.append(f"Dialogue: 0,{start},{end},D,,0,0,0,,{body}")
    return head + "\n".join(events) + "\n"


def audio_duration(mp3: Path) -> float | None:
    """Probe the real duration; the last cue ends before the audio does."""
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", str(mp3)],
            capture_output=True, text=True, timeout=30,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    try:
        return round(float((out.stdout or "").strip()), 3)
    except ValueError:
        return None


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--text", required=True, help="the narration script")
    ap.add_argument("--voice", default=DEFAULT_VOICE)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--width", type=int, default=1080)
    ap.add_argument("--height", type=int, default=1920)
    ap.add_argument("--font", default="Arial", help="any font installed here")
    ap.add_argument("--font-scale", type=float, default=1.0,
                    help="multiplier on the proportional default")
    ap.add_argument("--colour", default="#FFFFFF")
    ap.add_argument("--outline", default="#000000")
    ap.add_argument("--outline-width", type=float, default=5.0)
    ap.add_argument("--position", default="bottom",
                    choices=list(POSITIONS))
    ap.add_argument("--caption-box", action="store_true",
                    help="filled box behind the text; better over busy footage")
    args = ap.parse_args()
    # Web-UI defaults for anything not passed explicitly. See prefs.py.
    applied_prefs = prefs.apply(args, {
        "voice": "voice", "width": "width", "height": "height",
        # Subtitle styling. These flags existed from the start and nothing
        # ever passed them, so every video shipped with the hardcoded
        # defaults — the web UI is the first thing that can reach them.
        "font_scale": "font_scale", "caption_position": "position",
        "caption_colour": "colour", "caption_box": "caption_box",
    }, ap)

    text = args.text.strip()
    if not text:
        print(json.dumps({"ok": False, "state": "empty-text"}))
        sys.exit(1)

    out_dir = Path(args.out_dir).expanduser()
    out_dir.mkdir(parents=True, exist_ok=True)
    mp3 = out_dir / "voice.mp3"
    ass = out_dir / "subs.ass"

    try:
        cues = asyncio.run(synthesise(text, args.voice, mp3))
    except ImportError:
        print(json.dumps({
            "ok": False, "state": "no-edge-tts",
            "fix": "run video_setup.py --venv <studio venv> to install it",
        }))
        sys.exit(1)
    except Exception as exc:
        # A bad voice name and a network failure both land here; the message is
        # the only thing that distinguishes them, so pass it through.
        print(json.dumps({"ok": False, "state": "tts-failed", "error": str(exc)[:400]}))
        sys.exit(1)

    if not cues:
        print(json.dumps({
            "ok": False, "state": "no-timings",
            "error": "no word boundaries returned; captions cannot be timed",
        }))
        sys.exit(1)

    lines = group(cues, text)
    # Pass the styling through. This call used to take three arguments, so
    # every one of these flags was silently ignored — `--colour`, `--position`
    # and `--caption-box` had existed since the file was written and none of
    # them had ever changed an output. The defaults happened to be the right
    # ones, which is exactly why nobody noticed.
    ass.write_text(
        to_ass(lines, args.width, args.height,
               font=args.font, font_scale=args.font_scale,
               colour=args.colour, outline=args.outline,
               outline_width=args.outline_width, position=args.position,
               box=args.caption_box),
        encoding="utf-8", newline="\n")

    duration = audio_duration(mp3) or round(cues[-1].end.total_seconds(), 3)
    print(json.dumps({
        "ok": True,
        "state": "ready",
        "audio": str(mp3),
        "subs": str(ass),
        "duration": duration,
        "voice": args.voice,
        "words": len(cues),
        "caption_lines": len(lines),
    }, indent=2))


if __name__ == "__main__":
    main()
