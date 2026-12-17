"""Compose photos + narration + captions into a vertical short, detached.

Builds the ffmpeg command and hands it to render.py, which spawns it so that it
outlives the turn, the session, and a change of provider or model. This script
returns as soon as the render STARTS.

WHY THE FILTER GRAPH LOOKS LIKE THIS:

  scale then zoompan     zoompan samples its input once per output frame, so
                         zooming a 1080-wide image produces visible stepping as
                         the crop window lands between pixels. Scaling up first
                         (2160) gives it room to interpolate. This is the single
                         biggest quality difference in the whole pipeline.

  d= in FRAMES           zoompan's duration is frames, not seconds. Passing
                         seconds yields a clip that ends almost immediately.

  alternating direction  Every image zooming in the same way reads as a
                         slideshow template. Alternating in/out is one line and
                         looks deliberate.

  ass, not subtitles     The `subtitles` filter with force_style measures in
                         libass's default 384x288 canvas. narrate.py writes ASS
                         with a real PlayRes; this filter honours it.

  -shortest              The images are cut to the narration. If the audio runs
                         longer than the images, the tail would freeze on the
                         last frame; if shorter, it would play in silence.

Usage:
    python build_video.py --images a.jpg b.jpg --audio voice.mp3 \
        --subs subs.ass --job <dir> [--encoder libx264] [--width] [--height]
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from music import build_filter as build_music_filter  # noqa: E402

# A Windows console is cp1252, so printing a name that is not Latin-1 raises
# UnicodeEncodeError and kills the helper. Measured: a Pexels videographer
# credit containing U+061C (an Arabic letter mark) crashed a search that had
# already succeeded. Same fix reach/helpers/fetch.py carries, for the same
# reason — any helper that prints text from the internet needs it.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


FPS = 30
# Cap the zoom. Beyond ~1.25 a still starts to look like a crop rather than a
# camera move, and any softness in the source becomes obvious.
MAX_ZOOM = 1.25


def studio_dir() -> Path:
    """The studio workspace, honouring GOLAAM_CONFIG_DIR like the skill does."""
    configured = os.environ.get("GOLAAM_CONFIG_DIR")
    home = Path(configured) if configured else Path.home() / ".golaam-next"
    return home / "studio"


def register_job(job: Path) -> None:
    """Append this job to the index both surfaces read.

    Renders land beside the user's photos — anywhere on disk — so neither the
    web UI nor a later session could find them by walking a known directory.
    A line-delimited index in the workspace is the registry, and for the web UI
    it doubles as the allow-list: /api/render/video refuses any path the index
    does not name, so a query parameter cannot become an arbitrary file read.

    Best-effort: a render that cannot be indexed must still run, because the
    terminal path does not depend on this file at all.
    """
    try:
        index = studio_dir() / "renders.index"
        index.parent.mkdir(parents=True, exist_ok=True)
        with open(index, "a", encoding="utf-8", newline="\n") as handle:
            handle.write(f"{job.resolve()}\n")
    except OSError:
        pass


def probe_duration(path: Path) -> float | None:
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", str(path)],
            capture_output=True, text=True, timeout=30,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    try:
        return float((out.stdout or "").strip())
    except ValueError:
        return None


def build_filter(count: int, per_image: float, width: int, height: int,
                 transition: str = "", transition_seconds: float = 0.0) -> str:
    """One zoompan per image, then join — by concat, or by cross-fade."""
    frames = max(2, round(per_image * FPS))
    # Per-frame zoom step that reaches MAX_ZOOM exactly at the last frame.
    step = round((MAX_ZOOM - 1.0) / frames, 6)

    parts = []
    for index in range(count):
        if index % 2 == 0:
            # Zoom in: 1.0 -> MAX_ZOOM, centred.
            zoom = f"min(zoom+{step},{MAX_ZOOM})"
        else:
            # Zoom out: start wide and settle. `if(eq(on,0),...)` seeds the
            # first frame, because zoom carries over from the previous frame
            # and would otherwise start at 1.0 and zoom the wrong way.
            zoom = f"if(eq(on,0),{MAX_ZOOM},max(zoom-{step},1.0))"
        # `d` is output frames PER INPUT FRAME, not the clip length. Feeding a
        # looped still (many identical input frames) multiplies them: measured,
        # a 30-frame input with d=30 produced 900 output frames, so a 10.7s
        # narration rendered 12.4s of video and the later images never
        # appeared. `trim` takes exactly one frame; zoompan then expands that
        # one into the clip.
        parts.append(
            f"[{index}:v]trim=end_frame=1,setpts=PTS-STARTPTS,"
            # out_range=tv on the scale that is already happening. Decoding a
            # JPEG gives full-range yuvj420p, and that range survives both
            # `format=yuv420p` and `-pix_fmt yuv420p` — measured, the output
            # still reported yuvj420p and every browser <video> rejected it
            # with "MEDIA_ELEMENT_ERROR: Format error" while desktop players
            # played it fine. This converts the range rather than relabelling.
            f"scale={width * 2}:-1:out_range=tv,"
            f"zoompan=z='{zoom}':d={frames}"
            f":x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
            f":s={width}x{height}:fps={FPS},setsar=1[v{index}]"
        )

    if transition and count > 1:
        # A REAL cross-fade: xfade overlaps two streams, so one shot dissolves
        # into the next. MoneyPrinterTurbo fades each clip independently
        # (fadein_transition per clip), which reads as a blink to black between
        # shots rather than a blend — the frames never coexist.
        #
        # xfade CONSUMES `dur` seconds of overlap, so each join shortens the
        # result. Every clip except the first is lengthened by that much in the
        # caller, or the video ends before the narration does.
        # `offset` is measured on the OUTPUT timeline, and the output is
        # shorter than the sum of its inputs because each join overlaps. So
        # track the running length and start each fade `transition_seconds`
        # before it ends, rather than deriving the offset from the index.
        prev = "v0"
        elapsed = per_image
        for index in range(1, count):
            offset = elapsed - transition_seconds
            elapsed += per_image - transition_seconds
            label = "vx" if index == count - 1 else f"vx{index}"
            parts.append(
                f"[{prev}][v{index}]xfade=transition={transition}"
                f":duration={transition_seconds}:offset={max(0.0, offset):.3f}[{label}]"
            )
            prev = label
        parts.append(f"[{prev}]format=yuv420p[vcat]")
        return ";".join(parts)

    chain = "".join(f"[v{i}]" for i in range(count))
    # `format=yuv420p` inside the graph, not just -pix_fmt on the output.
    # Decoding a JPEG yields yuvj420p (full-range), and that range propagates
    # through the filters to the encoder: measured, the output reported
    # pix_fmt=yuvj420p despite `-pix_fmt yuv420p`, and every browser <video>
    # refused it with a bare "MEDIA_ELEMENT_ERROR: Format error" on a file that
    # desktop players opened without complaint.
    parts.append(f"{chain}concat=n={count}:v=1:a=0,format=yuv420p[vcat]")
    return ";".join(parts)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--images", nargs="+", required=True)
    ap.add_argument("--audio", required=True)
    ap.add_argument("--subs")
    ap.add_argument("--job", required=True, help="job directory for render.py")
    ap.add_argument("--encoder", default="libx264")
    ap.add_argument("--width", type=int, default=1080)
    ap.add_argument("--height", type=int, default=1920)
    ap.add_argument("--transition", default="fade",
                    choices=["none", "fade", "fadeblack", "dissolve", "smoothleft",
                             "smoothright", "circlecrop", "wipeleft", "slideup"],
                    help="cross-fade between shots; none = hard cuts")
    ap.add_argument("--transition-seconds", type=float, default=0.6)
    ap.add_argument("--music", help="background track to mix under the voice")
    ap.add_argument("--music-volume", type=float, default=0.18)
    ap.add_argument("--no-duck", action="store_true",
                    help="fixed music level instead of ducking under speech")
    ap.add_argument("--dry-run", action="store_true",
                    help="print the command without starting it")
    args = ap.parse_args()

    images = [Path(p).expanduser() for p in args.images]
    missing = [str(p) for p in images if not p.exists()]
    if missing:
        print(json.dumps({"ok": False, "state": "missing-images", "missing": missing}))
        sys.exit(1)

    audio = Path(args.audio).expanduser()
    if not audio.exists():
        print(json.dumps({"ok": False, "state": "missing-audio", "audio": str(audio)}))
        sys.exit(1)

    duration = probe_duration(audio)
    if not duration:
        print(json.dumps({"ok": False, "state": "bad-audio",
                          "error": f"could not read a duration from {audio}"}))
        sys.exit(1)

    # The narration decides the length; the images divide it.
    transition = "" if args.transition == "none" else args.transition
    tsec = args.transition_seconds if transition else 0.0
    # A cross-fade OVERLAPS its two clips, so every join swallows `tsec` of
    # runtime. Without compensating, an N-image video finishes (N-1) x tsec
    # early and the last frame freezes under the remaining narration.
    joins = len(images) - 1 if transition else 0
    per_image = (duration + joins * tsec) / len(images)

    job = Path(args.job).expanduser()
    job.mkdir(parents=True, exist_ok=True)
    output = job / "output.mp4"

    argv = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    for image in images:
        # A single decode of the still. The clip length comes from zoompan's
        # `d`, not from looping the input — see build_filter().
        argv += ["-i", str(image)]
    argv += ["-i", str(audio)]

    # Music is the LAST input, so the voice keeps its index and only the
    # music label depends on how many visuals there are.
    music = Path(args.music).expanduser() if args.music else None
    if music and not music.exists():
        print(json.dumps({"ok": False, "state": "missing-music",
                          "music": str(music)}))
        sys.exit(1)
    if music:
        argv += ["-i", str(music)]

    graph = build_filter(len(images), per_image, args.width, args.height,
                         transition, tsec)
    if args.subs:
        subs = Path(args.subs).expanduser()
        if not subs.exists():
            print(json.dumps({"ok": False, "state": "missing-subs", "subs": str(subs)}))
            sys.exit(1)
        # ffmpeg's filter parser treats ':' and '\' as syntax. On Windows a path
        # like C:\Users\... breaks the graph, so escape both.
        escaped = str(subs).replace("\\", "/").replace(":", "\\:")
        graph += f";[vcat]ass='{escaped}'[v]"
    else:
        graph += ";[vcat]null[v]"

    if music:
        # Voice is input index len(visuals); music is the one after it.
        graph += ";" + build_music_filter(
            duration, args.music_volume, not args.no_duck,
            music_label=f"{len(images) + 1}:a", voice_label=f"{len(images)}:a")

    argv += [
        "-filter_complex", graph,
        "-map", "[v]", "-map", ("[aout]" if music else f"{len(images)}:a"),
        "-c:v", args.encoder, "-pix_fmt", "yuv420p",
        # 192k — see build_reel.py. Same reason, same source.
        "-c:a", "aac", "-b:a", "192k",
        # See build_reel.py — same reason, so the stills path and the reel
        # path produce audio in the same format.
        "-ar", "44100", "-ac", "2",
        # ffmpeg writes the moov atom (the index) AFTER the media data, because
        # it cannot know the final sizes until encoding ends. A desktop player
        # simply seeks to the end and reads it; a browser <video> streaming over
        # HTTP does not, and fails with a bare "Format error" on a file that is
        # otherwise perfectly good. Measured on a working render: ftyp, free,
        # mdat (620KB), THEN moov. +faststart re-muxes it to the front in a
        # second pass over the finished file.
        "-movflags", "+faststart",
        "-shortest", str(output),
    ]
    # libx264 takes -crf/-preset; hardware encoders reject or ignore them, so
    # only add them where they mean something.
    if args.encoder == "libx264":
        argv[argv.index("-c:v") + 2:argv.index("-c:v") + 2] = ["-preset", "medium", "-crf", "20"]

    if args.dry_run:
        print(json.dumps({"ok": True, "state": "dry-run", "argv": argv,
                          "duration": round(duration, 3),
                          "per_image": round(per_image, 3)}, indent=2))
        return

    command_file = job / "command.json"
    command_file.write_text(json.dumps(argv), encoding="utf-8", newline="\n")
    register_job(job)

    render = Path(__file__).with_name("render.py")
    started = subprocess.run(
        [sys.executable, str(render), "start", "--job", str(job),
         "--command", str(command_file), "--total", f"{duration:.3f}"],
        capture_output=True, text=True, timeout=120,
    )
    if started.returncode != 0:
        print(json.dumps({"ok": False, "state": "start-failed",
                          "error": (started.stderr or started.stdout or "").strip()[:400]}))
        sys.exit(1)

    result = json.loads(started.stdout)
    result.update({
        "duration": round(duration, 3),
        "images": len(images),
        "per_image": round(per_image, 3),
        "encoder": args.encoder,
        "output": str(output),
    })
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
