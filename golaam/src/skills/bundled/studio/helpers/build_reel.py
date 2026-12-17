"""Cut video clips to a narration and join them, detached.

The moving-footage sibling of build_video.py. Stills need a camera move
invented for them (zoompan); clips already move, so the work is different:
trim each to its share of the narration, make them agree on size, framerate
and pixel format, then concatenate.

WHY THE FILTER GRAPH LOOKS LIKE THIS:

  scale + crop        Stock clips arrive at whatever the videographer shot.
                      `scale=...:force_original_aspect_ratio=increase` then
                      `crop` fills a 9:16 frame without letterboxing and
                      without distortion — a landscape clip is centre-cropped,
                      which is what a human editor would do.

  fps + format + sar  concat REQUIRES every input to agree on framerate, pixel
                      format and sample aspect ratio. Mismatched inputs do not
                      error; they produce a stream that stutters, or plays the
                      first clip and stops. Normalising each one is the fix.

  trim + setpts       Each clip is cut to its share and its timestamps reset to
                      zero. Without setpts the concatenated output carries the
                      source's original timestamps and seeking breaks.

  out_range=tv        Same reason as build_video.py: full-range input yields
                      yuvj420p, which browsers refuse.

  -movflags faststart Puts the index first so a browser can stream it.

Usage:
    python build_reel.py --clips a.mp4 b.mp4 --audio voice.mp3 \
        --subs subs.ass --job <dir> [--encoder libx264]
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path


sys.path.insert(0, str(Path(__file__).parent))
import prefs  # noqa: E402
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
# Below this a clip reads as a cut rather than a shot, so a long narration is
# spread over fewer clips instead of flashing through all of them.
MIN_CLIP_SECONDS = 1.6
# Longest a single shot holds before cutting. MoneyPrinterTurbo defaults to 5
# and its UI offers 2-10; ~4 keeps a short moving without feeling frantic.
MAX_CLIP_SECONDS = 4.0


def studio_dir() -> Path:
    configured = os.environ.get("GOLAAM_CONFIG_DIR")
    home = Path(configured) if configured else Path.home() / ".golaam-next"
    return home / "studio"


def register_job(job: Path) -> None:
    """Append to the index both surfaces read. See build_video.register_job."""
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


# Nominal floor is 480, but allow a few pixels under it. Encoders and
# messaging apps round down — MoneyPrinterTurbo's comment names WhatsApp's
# 478x850 specifically, and rejecting that would be wrong.
MIN_DIMENSION = 480
DIMENSION_TOLERANCE = 4


def probe_stream(path: Path) -> tuple[int, int, float] | None:
    """Width, height and duration of the first video stream — None if unusable.

    ffprobe reads the container header. A download truncated by a dropped
    connection still has one, so `format=duration` alone can answer for a file
    with no decodable frames; asking the STREAM for its dimensions is what
    actually proves there is video here.
    """
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=width,height",
             "-show_entries", "format=duration",
             "-of", "default=nw=1:nk=1", str(path)],
            capture_output=True, text=True, timeout=30,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    fields = [f.strip() for f in (out.stdout or "").splitlines() if f.strip()]
    if len(fields) < 3:
        return None
    try:
        width, height = int(fields[0]), int(fields[1])
        seconds = float(fields[2])
    except ValueError:
        return None
    if width <= 0 or height <= 0 or seconds <= 0:
        return None
    return width, height, seconds


def usable_clips(clips: list[Path]) -> tuple[list[Path], list[dict]]:
    """Split the material into what will render and what will not, with reasons.

    Skipping bad material rather than failing on it is MoneyPrinterTurbo's
    behaviour (video.py: `skip unreadable local material`, and the resolution
    warning below it). It is the right call for stock footage: clips arrive
    over the network from three different APIs, and losing one of six to a
    truncated download should cost a shot, not the video. The caller still
    reports every skip — silently dropping material is how you get a reel that
    is mysteriously short.
    """
    good: list[Path] = []
    skipped: list[dict] = []
    floor = MIN_DIMENSION - DIMENSION_TOLERANCE
    for clip in clips:
        probed = probe_stream(clip)
        if probed is None:
            skipped.append({"clip": str(clip), "reason": "unreadable",
                            "detail": "no decodable video stream"})
            continue
        width, height, seconds = probed
        if width < floor or height < floor:
            skipped.append({"clip": str(clip), "reason": "low-resolution",
                            "detail": f"{width}x{height}, need {MIN_DIMENSION}px"})
            continue
        if seconds < MIN_CLIP_SECONDS:
            skipped.append({"clip": str(clip), "reason": "too-short",
                            "detail": f"{seconds:.2f}s"})
            continue
        good.append(clip)
    return good, skipped


def plan_clips(clips: list[Path], total: float,
               max_clip: float = MAX_CLIP_SECONDS) -> list[tuple[Path, float, float]]:
    """Cut the sources into short SEGMENTS and interleave them.

    Returns (path, start, duration) triples.

    THIS IS THE THING THAT MAKES A REEL FEEL LIKE A REEL, and an earlier
    version of this helper missed it entirely: it played each downloaded clip
    once, whole, in the order given. Six clips over 27 seconds meant 4.6
    seconds on each shot — which drags, and reads as a slideshow.

    MoneyPrinterTurbo slices every source into `max_clip_duration` chunks
    (their default 5, the WebUI offers 2-10) and shuffles them, so one 20s
    download yields four or five separate shots. Measured on the same brief:
    8 search terms became 12 segments where ours produced 6.

    Two rules beyond the slicing:

      * INTERLEAVE. Segments are taken round-robin across sources, so
        consecutive shots come from different footage. Playing a source's
        segments back to back looks like a jump cut in the same scene, which
        is worse than not cutting at all.
      * Never exceed the narration. Segments are accumulated only until the
        audio is covered; the rest are discarded rather than padding the end.
    """
    if not clips:
        return []

    # Slice each source into its own list of segments.
    per_source: list[list[tuple[Path, float, float]]] = []
    for clip in clips:
        available = probe_duration(clip)
        if not available or available <= 0:
            continue
        segments = []
        start = 0.0
        while start < available - 0.2:          # ignore a sub-frame tail
            length = min(max_clip, available - start)
            if length < MIN_CLIP_SECONDS and segments:
                # Too short to read as a shot: extend the previous segment
                # rather than emitting a flash frame.
                path, prev_start, prev_len = segments[-1]
                segments[-1] = (path, prev_start, prev_len + length)
                break
            segments.append((clip, start, length))
            start += length
        if segments:
            per_source.append(segments)

    if not per_source:
        return []

    # LONGEST SEGMENT OF EACH SOURCE FIRST.
    #
    # From MoneyPrinterTurbo's _prioritize_unique_source_clips (video.py):
    # "online material often has one long video cut into several short
    # segments... the user perceives it as repeated material". Round-robin
    # alone does not prevent that, because sources have different numbers of
    # segments: measured here, three 5s clips give one segment each while an
    # 11s clip gives three, so once the short ones are spent the long one plays
    # three shots in a row — 04, 04, 04 — which is exactly the jump-cut-in-one-
    # scene the interleave exists to avoid.
    #
    # Their reason for choosing the LONGEST rather than the first is worth
    # keeping too: it avoids picking a source's ragged tail while its good
    # footage is still unused.
    for segments in per_source:
        segments.sort(key=lambda seg: seg[2], reverse=True)

    # Round-robin across sources: source A seg 0, source B seg 0, ... then a
    # second pass for the next segment of each.
    #
    # The second pass is ROTATED. A plain restart goes back to source 0, so the
    # opening shot returns as soon as every source has given one segment —
    # measured on a real run: six clips over 26s needs seven shots, and shot 7
    # was the drone clip that opened the video, four seconds from the end. It
    # is a different segment, but the eye reads it as the video repeating
    # itself. Starting each pass one source further along spreads the reprises
    # instead of stacking them at the front.
    # Always take from the source that has given the FEWEST shots so far, and
    # never from the one that just played.
    #
    # A fixed rotation is not enough, because sources have different numbers of
    # segments. Measured: three 5s clips give one segment each while an 11s
    # clip gives three, so the rotation exhausts the short ones and the long
    # one then plays 04 -> 04 -> 04, which reads as a jump cut inside one
    # scene. Picking by least-used spreads the long source through the reel
    # instead of leaving it to fill the tail alone.
    plan: list[tuple[Path, float, float]] = []
    covered = 0.0
    used = [0] * len(per_source)
    last_index = -1
    while covered < total:
        # Eligible: still has an unplayed segment, and is not the source that
        # played last — unless nothing else is left, in which case a repeat
        # beats stopping short of the narration.
        candidates = [i for i, segs in enumerate(per_source) if used[i] < len(segs)]
        if not candidates:
            break
        spread = [i for i in candidates if i != last_index] or candidates
        index = min(spread, key=lambda i: (used[i], i))
        path, start, length = per_source[index][used[index]]
        used[index] += 1
        last_index = index

        # Trim the final segment to land exactly on the narration.
        if covered + length > total:
            length = total - covered
            if length < 0.4:                    # not worth a shot this short
                break
        plan.append((path, start, length))
        covered += length

    return plan


def build_filter(plan: list[tuple[Path, float, float]], width: int, height: int,
                 transition: str = "", transition_seconds: float = 0.0) -> str:
    parts = []
    for index, (_clip, start, seconds) in enumerate(plan):
        # trim=start:end takes the SEGMENT out of the source. Several entries
        # may share one input index; the graph reads it once per segment.
        parts.append(
            f"[{index}:v]trim=start={start:.3f}:duration={seconds:.3f},"
            f"setpts=PTS-STARTPTS,"
            # Fill the frame, then crop the overflow — never letterbox, never
            # squash. A landscape clip becomes a centre crop, as an editor
            # would do it.
            f"scale={width}:{height}:force_original_aspect_ratio=increase"
            f":out_range=tv,"
            f"crop={width}:{height},"
            # concat demands agreement on all three, and disagreement does not
            # error — it stutters or truncates.
            f"fps={FPS},format=yuv420p,setsar=1[v{index}]"
        )
    if transition and len(plan) > 1:
        # A real overlap, unlike MPT's per-clip fade — see build_video.py.
        # Offsets are on the OUTPUT timeline, which is shorter than the sum of
        # the inputs because each join overlaps.
        prev = "v0"
        elapsed = plan[0][2]
        for index in range(1, len(plan)):
            offset = elapsed - transition_seconds
            elapsed += plan[index][2] - transition_seconds
            label = "vx" if index == len(plan) - 1 else f"vx{index}"
            parts.append(
                f"[{prev}][v{index}]xfade=transition={transition}"
                f":duration={transition_seconds}:offset={max(0.0, offset):.3f}[{label}]"
            )
            prev = label
        parts.append(f"[{prev}]format=yuv420p[vcat]")
        return ";".join(parts)

    chain = "".join(f"[v{i}]" for i in range(len(plan)))
    parts.append(f"{chain}concat=n={len(plan)}:v=1:a=0[vcat]")
    return ";".join(parts)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--clips", nargs="+", required=True)
    ap.add_argument("--audio", required=True)
    ap.add_argument("--subs")
    ap.add_argument("--job", required=True)
    ap.add_argument("--encoder", default="libx264")
    ap.add_argument("--width", type=int, default=1080)
    ap.add_argument("--height", type=int, default=1920)
    ap.add_argument("--max-clip", type=float, default=MAX_CLIP_SECONDS,
                    help="longest single shot before cutting away")
    ap.add_argument("--transition", default="fade",
                    choices=["none", "fade", "fadeblack", "dissolve", "smoothleft",
                             "smoothright", "circlecrop", "wipeleft", "slideup"])
    ap.add_argument("--transition-seconds", type=float, default=0.6)
    ap.add_argument("--music", help="background track to mix under the voice")
    ap.add_argument("--music-volume", type=float, default=0.18)
    ap.add_argument("--no-duck", action="store_true",
                    help="fixed music level instead of ducking under speech")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    # Web-UI defaults for anything not passed explicitly. See prefs.py.
    applied_prefs = prefs.apply(args, {
        "width": "width", "height": "height", "max_clip": "max_clip",
        "transition": "transition", "music_volume": "music_volume",
    }, ap)

    clips = [Path(c).expanduser() for c in args.clips]
    missing = [str(c) for c in clips if not c.exists()]
    if missing:
        print(json.dumps({"ok": False, "state": "missing-clips", "missing": missing}))
        sys.exit(1)

    # Existing on disk is not the same as usable. Check before spending
    # minutes on an encode that will die on the fourth clip.
    clips, skipped = usable_clips(clips)
    if not clips:
        print(json.dumps({"ok": False, "state": "no-usable-clips",
                          "skipped": skipped}, indent=2))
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

    transition = "" if args.transition == "none" else args.transition
    tsec = args.transition_seconds if transition else 0.0
    # Each join swallows `tsec`, so ask plan_clips for a longer total.
    # Plan first to learn the segment count, then re-plan with the overlap
    # budget: each cross-fade swallows `tsec`, and the count is not known
    # until the sources have been sliced.
    plan = plan_clips(clips, duration, args.max_clip)
    if transition and len(plan) > 1:
        # Iterate to a fixed point rather than compensating once.
        #
        # Asking for a longer total produces MORE segments, and more segments
        # means more joins, so a single correction under-budgets by exactly the
        # joins it added. Measured: 24.0s of narration planned 6 segments, so
        # it budgeted for 5 joins — but the larger budget planned 7 segments
        # with 6 joins, and the video finished 0.6s early, cutting the last
        # word in half. Reported as the narration stopping mid-sentence.
        #
        # Converges in two or three passes; the cap is only there so a
        # pathological set of clips cannot spin.
        for _ in range(6):
            joins = len(plan) - 1
            candidate = plan_clips(clips, duration + joins * tsec, args.max_clip)
            if len(candidate) == len(plan):
                plan = candidate
                break
            plan = candidate

        # The loop can only ask for more; it cannot conjure footage that is not
        # there. With four clips totalling 26.2s and 27.0s needed, planning
        # stops when the sources are exhausted and the video lands short —
        # measured at 23.13s against 24.0s of narration, cutting the last words
        # again by a different route.
        #
        # Hold the final shot longer instead. A frozen extra second at the end
        # of a clip is invisible; a sentence cut in half is not.
        # Cover the narration, CYCLING the segments when the footage runs out.
        #
        # Taken from MoneyPrinterTurbo (video.py, `itertools.cycle(base_clips)`),
        # which is a better answer than the two this file tried first. Extending
        # the last segment asked a clip for footage past its own end — measured,
        # a tail starting at 8.0s of an 11.157s file was stretched to 3.985s
        # when 3.157s remained, and ffmpeg quietly produced 23.13s of a 24.0s
        # video. Spreading the shortfall over clips with headroom then ran out
        # of headroom too: four clips totalling 26.2s cannot fill 27.0s however
        # the time is divided.
        #
        # Replaying earlier segments can. A reel that revisits a shot is
        # ordinary; a sentence cut in half is not.
        #
        # The 0.1s margin is theirs as well (_VIDEO_DURATION_SAFETY_MARGIN):
        # landing exactly on the audio lets frame-rate rounding finish a frame
        # short, which is the difference between a clean last word and a clipped
        # one.
        target = duration + 0.1
        covered = sum(s for _, _, s in plan) - (len(plan) - 1) * tsec
        source_index = 0
        while covered < target and plan and source_index < 200:
            path, start, length = plan[source_index % len(plan)]
            source_index += 1
            need = target - covered
            take = min(length, need + tsec)
            if take < MIN_CLIP_SECONDS and covered + take < target - 0.05:
                continue
            plan.append((path, start, take))
            covered += take - tsec
    job = Path(args.job).expanduser()
    job.mkdir(parents=True, exist_ok=True)
    output = job / "output.mp4"

    argv = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    for clip, _start, _seconds in plan:
        # One input per segment. Repeating a path is deliberate: each segment
        # trims a different range out of it, and ffmpeg handles the repeat.
        argv += ["-i", str(clip)]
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

    graph = build_filter(plan, args.width, args.height, transition, tsec)
    if args.subs:
        subs = Path(args.subs).expanduser()
        if not subs.exists():
            print(json.dumps({"ok": False, "state": "missing-subs", "subs": str(subs)}))
            sys.exit(1)
        # ':' and '\' are filter-graph syntax; a Windows path breaks it.
        escaped = str(subs).replace("\\", "/").replace(":", "\\:")
        graph += f";[vcat]ass='{escaped}'[v]"
    else:
        graph += ";[vcat]null[v]"

    if music:
        # Voice is input index len(visuals); music is the one after it.
        graph += ";" + build_music_filter(
            duration, args.music_volume, not args.no_duck,
            music_label=f"{len(plan) + 1}:a", voice_label=f"{len(plan)}:a")

    argv += [
        "-filter_complex", graph,
        "-map", "[v]", "-map", ("[aout]" if music else f"{len(plan)}:a"),
        "-c:v", args.encoder, "-pix_fmt", "yuv420p",
        # 192k, not the 128k default. MoneyPrinterTurbo raises this explicitly
        # (video.py: audio_bitrate = "192k") because ffmpeg's native AAC
        # encoder at default settings audibly wobbles on speech. This is a
        # voice track over music — the two artefacts compound.
        "-c:a", "aac", "-b:a", "192k",
        # Pin the output format so both paths agree. With music, music.py's
        # filter already resolves to 44.1k stereo; WITHOUT music the voice is
        # mapped straight through and the file inherits edge-tts's 24000 Hz
        # mono — measured on a finished render. Same video, two different
        # audio formats depending on a flag, is the kind of inconsistency that
        # surfaces later as "why does this one sound different".
        "-ar", "44100", "-ac", "2",
        "-movflags", "+faststart",
        "-shortest", str(output),
    ]
    if args.encoder == "libx264":
        at = argv.index("-c:v") + 2
        argv[at:at] = ["-preset", "medium", "-crf", "20"]

    if args.dry_run:
        print(json.dumps({
            "ok": True, "state": "dry-run", "argv": argv,
            "duration": round(duration, 3),
            "plan": [{"clip": Path(c).name, "start": round(st, 2),
                       "seconds": round(sec, 3)} for c, st, sec in plan],
            **({"skipped": skipped} if skipped else {}),
        }, indent=2))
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
        "clips": len(plan),
        "encoder": args.encoder,
        "output": str(output),
    })
    if skipped:
        # Surfaced, not swallowed: a reel built from four clips when six were
        # fetched is a thing the user should hear about from us rather than
        # notice on playback.
        result["skipped"] = skipped
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
