"""Start, inspect and stop long-running render jobs.

A render takes minutes. Everything else in Golaam is request/response, so this
is the first thing that outlives the turn that asked for it — and the surfaces
that would otherwise own the work both destroy it:

  * web-ui/server.js kills the CLI worker on Stop, and again whenever provider,
    model or permission mode changes (`killWorker`). A user switching model
    mid-render is ordinary, and would take the render with it.
  * The terminal ends the process group on exit.

So a job is a DIRECTORY, and nothing owns it. The renderer is spawned detached,
writes its own progress, and the folder is the only shared state:

    <batch>/renders/<job-id>/
        job.json      what was asked for, and the exact command
        progress.txt  ffmpeg -progress output, appended live
        render.log    ffmpeg stderr
        status        queued | running | done | failed
        pid           the detached ffmpeg, for liveness
        output.mp4    appears on success

Both surfaces READ that folder — the CLI on request, the web UI on a poll — so
neither reimplements the other's knowledge (the trap web-ui/list-models.mjs
exists to avoid). It also survives a worker respawn, a browser reload and a
reboot, and leaves an honest record when it does not.

`status` is written last, after output.mp4 is in place, so a reader never sees
"done" for a file that is not there yet. A crashed renderer leaves "running"
behind, which is why `pid` exists: state() reports `stale` rather than lying.

Usage:
    python render.py start  --job <dir> --command <argv.json>
    python render.py state  --job <dir>
    python render.py stop   --job <dir>
"""

from __future__ import annotations

import argparse
import json
import os
import signal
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


QUEUED, RUNNING, DONE, FAILED = "queued", "running", "done", "failed"


def _write(path: Path, text: str) -> None:
    """Write atomically: a reader polling this folder must never see half a file."""
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def _read(path: Path, default: str = "") -> str:
    try:
        return path.read_text(encoding="utf-8").strip()
    except OSError:
        return default


def pid_alive(pid: int) -> bool:
    """Is this pid still running?

    Windows has no kill(0), so ask the task list. Both paths answer False on a
    pid that never existed, which is what a truncated `pid` file looks like.
    """
    if pid <= 0:
        return False
    if os.name == "nt":
        try:
            out = subprocess.run(
                ["tasklist", "/FI", f"PID eq {pid}", "/NH"],
                capture_output=True, text=True, timeout=10,
            )
        except (OSError, subprocess.SubprocessError):
            return False  # cannot prove alive; caller reports stale, not running
        return str(pid) in (out.stdout or "")
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True  # exists, owned by someone else
    return True


def spawn_detached(argv: list[str], log_path: Path) -> int:
    """Spawn the renderer so that killing Golaam does not kill the render.

    The whole point of the job directory: this process must not be a child of
    whatever asked for it. Windows wants DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;
    POSIX wants start_new_session (setsid). stdin is closed so a stray prompt
    cannot block forever with nobody attached to answer it.
    """
    kwargs: dict = {}
    if os.name == "nt":
        DETACHED_PROCESS = 0x00000008
        CREATE_NEW_PROCESS_GROUP = 0x00000200
        kwargs["creationflags"] = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True

    with open(log_path, "ab") as log:
        proc = subprocess.Popen(
            argv,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=log,
            close_fds=True,
            **kwargs,
        )
    return proc.pid


def cmd_start(job: Path, command_file: Path,
              expected_seconds: float | None = None) -> dict:
    job.mkdir(parents=True, exist_ok=True)
    argv = json.loads(command_file.read_text(encoding="utf-8"))
    if not isinstance(argv, list) or not argv:
        raise SystemExit("command file must hold a non-empty argv array")

    progress = job / "progress.txt"
    # -progress writes key=value lines we can parse for a percentage without
    # scraping stderr, which is human-formatted and changes between builds.
    if "-progress" not in argv:
        argv = [argv[0], "-progress", str(progress), *argv[1:]]

    _write(job / "status", QUEUED)
    meta = {"argv": argv, "started": time.time(), "output": str(job / "output.mp4")}
    if expected_seconds:
        # The finished length, known up front because the narration decides it.
        # A progress bar needs a denominator, and out_time_ms alone has none.
        meta["expected_seconds"] = expected_seconds
    _write(job / "job.json", json.dumps(meta, indent=2))

    pid = spawn_detached(argv, job / "render.log")
    _write(job / "pid", str(pid))
    _write(job / "status", RUNNING)
    return {"ok": True, "state": RUNNING, "pid": pid, "job": str(job)}


# Hardware encoders, and the CPU encoder every ffmpeg build has. libx264 is
# slower but it is the one that cannot be taken away by a driver or a busy GPU.
CPU_ENCODER = "libx264"
# Must cover everything video_setup.py can recommend, or a machine using the
# one that is missing gets no retry at all. h264_vaapi is the Linux generic
# path and was absent from this list on the first pass — exactly the kind of
# gap that only shows up on the platform nobody developed on.
HW_ENCODERS = ("h264_nvenc", "h264_qsv", "h264_amf", "h264_videotoolbox",
               "h264_vaapi",
               "hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_videotoolbox",
               "hevc_vaapi")


def _frames_written(progress: str) -> int:
    """Highest `frame=N` in the progress file. 0 if nothing encoded."""
    best = 0
    for line in progress.splitlines():
        if line.startswith("frame="):
            value = line.split("=", 1)[1].strip()
            if value.isdigit():
                best = max(best, int(value))
    return best


def argv_of(job: Path) -> list[str]:
    try:
        meta = json.loads(_read(job / "job.json", "{}") or "{}")
    except json.JSONDecodeError:
        return []
    argv = meta.get("argv")
    return argv if isinstance(argv, list) else []


def _retry_on_cpu(job: Path, argv: list[str]) -> bool:
    """Re-run a crashed render on libx264. True if a retry was started.

    Only once, and only when a hardware encoder was actually in use — a
    libx264 render that died has nothing left to fall back to, and retrying it
    would spin. The marker file is what makes "once" durable: cmd_state is
    polled every couple of seconds by both surfaces, and without it a job that
    fails twice would be restarted forever.
    """
    if not argv or (job / "retried").exists():
        return False

    used = next((a for a in argv if a in HW_ENCODERS), None)
    if used is None:
        return False

    # A partial output.mp4 is in the way: ffmpeg was given -y, but leaving it
    # means a reader between the retry starting and the first frame landing
    # sees stale bytes from the failed attempt.
    try:
        (job / "output.mp4").unlink()
    except OSError:
        pass

    retried = [CPU_ENCODER if a == used else a for a in argv]
    # Encoder-specific flags are meaningless to libx264 and some are fatal:
    # -rc:v vbr and -cq are NVENC spellings. Drop the pair, keep everything
    # else — -crf, -preset and the filter graph all carry over.
    cleaned: list[str] = []
    skip = False
    for i, a in enumerate(retried):
        if skip:
            skip = False
            continue
        if a in ("-rc:v", "-rc", "-cq", "-cq:v", "-quality", "-usage"):
            skip = i + 1 < len(retried)
            continue
        cleaned.append(a)

    (job / "progress.txt").write_text("", encoding="utf-8")
    _write(job / "retried", f"{used} failed; retrying on {CPU_ENCODER}")

    try:
        pid = spawn_detached(cleaned, job / "render.log")
    except OSError:
        return False

    meta = {"argv": cleaned, "started": time.time(),
            "output": str(job / "output.mp4"), "retry_of": used}
    try:
        old = json.loads(_read(job / "job.json", "{}") or "{}")
        if old.get("expected_seconds"):
            meta["expected_seconds"] = old["expected_seconds"]
    except json.JSONDecodeError:
        pass
    _write(job / "job.json", json.dumps(meta, indent=2))
    _write(job / "pid", str(pid))
    _write(job / "status", RUNNING)
    return True


def _progress_seconds(job: Path) -> float | None:
    """Last out_time_ms from the progress file, in seconds."""
    text = _read(job / "progress.txt")
    if not text:
        return None
    best = None
    for line in text.splitlines():
        if line.startswith("out_time_ms="):
            try:
                best = int(line.split("=", 1)[1]) / 1_000_000
            except ValueError:
                continue
    return best


def cmd_state(job: Path, total_seconds: float | None = None) -> dict:
    if not job.exists():
        return {"ok": False, "state": "missing", "job": str(job)}

    status = _read(job / "status", QUEUED)
    output = job / "output.mp4"

    # `progress=end` alone does NOT mean success. ffmpeg writes that line when
    # it stops for ANY reason, including "Conversion failed!" — and it creates
    # an empty output.mp4 before it ever tries the encoder. Measured: a job
    # asking for h264_nvenc on a machine without it left progress=end and a
    # 0-byte output.mp4, and this function called it done.
    #
    # So require a frame to have actually been encoded. `frame=` in the
    # progress file is the honest signal: it is written by the encoder, not by
    # the shutdown path.
    progress = _read(job / "progress.txt")
    done_marker = "progress=end" in progress and _frames_written(progress) > 0

    # The renderer cannot write its own terminal status: it is a bare ffmpeg,
    # not a wrapper. Derive it here, and only call it done when the file is
    # actually on disk.
    if status == RUNNING:
        pid = int(_read(job / "pid", "0") or 0)
        alive = pid_alive(pid)
        if done_marker and output.exists():
            status = DONE
            _write(job / "status", DONE)
        elif not alive:
            # Gone without `progress=end`: crashed, or killed. A part-written
            # output.mp4 is not success — ffmpeg had not finalised the container
            # — so this is always a failure, however many bytes are on disk.
            #
            # Before calling it failed, retry once on libx264 if a hardware
            # encoder was in use. video_setup.py exercises encoders at SETUP
            # time, but a GPU that answered a two-frame probe can still fail
            # minutes into a real encode — a driver reset, another process
            # taking the session, thermal limits. MoneyPrinterTurbo does the
            # same (video.py: run_concat falls back to _DEFAULT_VIDEO_CODEC and
            # then _disable_runtime_video_codec) rather than losing the work.
            if _retry_on_cpu(job, argv_of(job)):
                status = RUNNING
            else:
                status = FAILED
                _write(job / "status", FAILED)

    result: dict = {"ok": True, "state": status, "job": str(job)}
    # Only advertise output.mp4 when the render actually finished. ffmpeg writes
    # the file as it encodes, so a stopped or crashed job leaves megabytes of
    # unplayable, un-finalised MP4 behind — reporting that as "output" invites a
    # caller to hand the user a broken video.
    if status == DONE and output.exists():
        result["output"] = str(output)
        result["bytes"] = output.stat().st_size
    elif output.exists():
        result["partial_bytes"] = output.stat().st_size

    # Tell the caller the encoder changed under it. The render still finishes,
    # but it finishes slower than the estimate implied, and a user watching a
    # progress bar deserves to know why.
    note = _read(job / "retried")
    if note:
        result["retried"] = note

    elapsed = _progress_seconds(job)
    if elapsed is not None:
        result["rendered_seconds"] = round(elapsed, 2)
        if total_seconds:
            result["percent"] = min(100, round(elapsed / total_seconds * 100))

    if status == FAILED:
        tail = _read(job / "render.log")
        if tail:
            result["error"] = tail[-600:]
    return result


def cmd_stop(job: Path) -> dict:
    pid = int(_read(job / "pid", "0") or 0)
    if pid and pid_alive(pid):
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(pid), "/F"],
                               capture_output=True, timeout=10)
            else:
                os.kill(pid, signal.SIGTERM)
        except (OSError, subprocess.SubprocessError) as exc:
            return {"ok": False, "state": "stop-failed", "error": str(exc)}
    _write(job / "status", FAILED)
    return {"ok": True, "state": FAILED, "job": str(job)}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("action", choices=["start", "state", "stop"])
    ap.add_argument("--job", required=True, help="the job directory")
    ap.add_argument("--command", help="JSON file holding the argv array (start)")
    ap.add_argument("--total", type=float,
                    help="expected finished duration, for percent")
    args = ap.parse_args()

    job = Path(args.job)
    try:
        if args.action == "start":
            if not args.command:
                raise SystemExit("--command is required for start")
            out = cmd_start(job, Path(args.command), args.total)
        elif args.action == "state":
            out = cmd_state(job, args.total)
        else:
            out = cmd_stop(job)
    except SystemExit:
        raise
    except Exception as exc:  # report as JSON; callers parse stdout
        out = {"ok": False, "state": "error", "error": str(exc)}

    print(json.dumps(out, indent=2))
    sys.exit(0 if out.get("ok") else 1)


if __name__ == "__main__":
    main()
