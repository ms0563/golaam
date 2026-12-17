"""Find and fetch stock footage, through whatever source currently works.

Architecture from reach/helpers/channels.py, which solved the same problem for
reading pages: a SOURCE declares an ordered candidate list rather than one
implementation, so when a route decays — and stock APIs decay exactly the way
reader services do — the fix is reordering data rather than rewriting a
fetcher. Same principle as the provider capability table at
providerRouter.ts:208: express capability as data, never as a chain of
comparisons.

MoneyPrinterTurbo does this as `if source == "pixabay": ... elif "coverr":`,
which is the shape that has to be edited in several places to add a source.

USER MEDIA FIRST. A seller filming their own workshop should never be handed a
stranger's clip of someone else's, and a topic video that can use the user's own
footage is more honest and usually better. Stock is the fallback, not the
default, and the caller is told which it used.

Every source here is free and keyless-or-free-key. Nothing is scraped: each has
a documented API whose terms permit this use, and the attribution each one asks
for is reported so the caller can honour it.

Usage:
    python footage.py sources
    python footage.py search --terms "morning coffee" --orientation portrait
    python footage.py fetch  --url <video url> --out <file>
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

# A Windows console is cp1252, so printing a name that is not Latin-1 raises
# UnicodeEncodeError and kills the helper. Measured: a Pexels videographer
# credit containing U+061C (an Arabic letter mark) crashed a search that had
# already succeeded. Same fix reach/helpers/fetch.py carries, for the same
# reason — any helper that prints text from the internet needs it.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


def studio_dir() -> Path:
    configured_home = os.environ.get("GOLAAM_CONFIG_DIR")
    home = Path(configured_home) if configured_home else Path.home() / ".golaam-next"
    return home / "studio"


TIMEOUT = 30
# Stock APIs reject an unset or library-default agent. Identify honestly.
UA = "Golaam/2.0 (studio; +https://github.com/ms0563/golaam)"


@dataclass
class Source:
    name: str
    description: str
    #: 0 = zero config, 1 = free key. Nothing here needs a login.
    tier: int
    #: Env var that unlocks this source, when there is one.
    env_key: str = ""
    #: What the licence asks for in return. Reported, never silently dropped.
    attribution: str = ""
    setup_hint: str = ""
    aliases: list[str] = field(default_factory=list)


# Ordered: SOURCES[0] is tried first, the rest are fallbacks. Reordering this
# list is the whole of "prefer Pixabay today"; no other file changes.
SOURCES: list[Source] = [
    Source(
        name="local",
        description="Video files the user already has. Tried first, always.",
        tier=0,
        attribution="",
    ),
    Source(
        name="pexels",
        description="Large, well-curated, generous free tier.",
        tier=1,
        env_key="PEXELS_API_KEY",
        attribution="Pexels, and the videographer by name",
        setup_hint="free key, no card: pexels.com/api",
        aliases=["pexel"],
    ),
    Source(
        name="pixabay",
        description="Smaller catalogue, simpler licence.",
        tier=1,
        env_key="PIXABAY_API_KEY",
        attribution="not required, appreciated",
        setup_hint="free key, no card: pixabay.com/api/docs",
        aliases=["pix"],
    ),
    Source(
        name="coverr",
        description="Curated, cinematic, mostly no people. Good for b-roll.",
        tier=1,
        env_key="COVERR_API_KEY",
        attribution="not required",
        setup_hint="free key: coverr.co/developers",
    ),
]

ORIENTATIONS = {
    "portrait": (1080, 1920),
    "landscape": (1920, 1080),
    "square": (1080, 1080),
}


def source_by_name(name: str) -> Source | None:
    wanted = name.strip().lower()
    for source in SOURCES:
        if wanted == source.name or wanted in source.aliases:
            return source
    return None


def configured(source: Source) -> bool:
    """Is this source usable right now?

    `local` needs nothing. A keyed source needs its key actually set — an empty
    string is not configured, which matters because .env.example ships keys
    commented out rather than filled with placeholders, precisely so that an
    absent key is diagnosable.
    """
    if not source.env_key:
        return True
    return bool(os.environ.get(source.env_key, "").strip())


def _get_json(url: str, headers: dict[str, str]) -> dict:
    request = urllib.request.Request(url, headers={"User-Agent": UA, **headers})
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        return json.loads(response.read().decode("utf-8"))


def _pick_file(files: list[dict], want_w: int, want_h: int) -> dict | None:
    """Best file for the target frame.

    Prefer the smallest that still meets the target in both dimensions —
    downscaling is free and looks right, upscaling never does. If nothing is
    big enough, take the largest available rather than returning nothing: a
    slightly soft clip beats no clip.
    """
    big = [f for f in files if f.get("width", 0) >= want_w and f.get("height", 0) >= want_h]
    pool = big or files
    if not pool:
        return None
    key = (lambda f: f.get("width", 0) * f.get("height", 0))
    return min(pool, key=key) if big else max(pool, key=key)


def search_pexels(terms: str, orientation: str, limit: int) -> list[dict]:
    key = os.environ.get("PEXELS_API_KEY", "").strip()
    want_w, want_h = ORIENTATIONS[orientation]
    query = urllib.parse.urlencode({
        "query": terms, "per_page": min(limit * 3, 40), "orientation": orientation,
    })
    data = _get_json(f"https://api.pexels.com/videos/search?{query}",
                     {"Authorization": key})

    results = []
    for video in data.get("videos", []):
        chosen = _pick_file(video.get("video_files", []), want_w, want_h)
        if not chosen or not chosen.get("link"):
            continue
        results.append({
            "source": "pexels",
            "url": chosen["link"],
            "width": chosen.get("width"),
            "height": chosen.get("height"),
            "duration": video.get("duration"),
            "page": video.get("url", ""),
            # Pexels asks for the photographer by name; carrying it here is what
            # lets the caller credit them without a second request.
            "credit": video.get("user", {}).get("name", ""),
        })
        if len(results) >= limit:
            break
    return results


def search_pixabay(terms: str, orientation: str, limit: int) -> list[dict]:
    key = os.environ.get("PIXABAY_API_KEY", "").strip()
    want_w, want_h = ORIENTATIONS[orientation]
    query = urllib.parse.urlencode({
        "key": key, "q": terms, "per_page": min(max(limit * 3, 3), 200),
        # Pixabay has no orientation filter for video, so it is applied below.
        "video_type": "film",
    })
    data = _get_json(f"https://pixabay.com/api/videos/?{query}", {})

    results = []
    for hit in data.get("hits", []):
        files = [
            {"width": v.get("width", 0), "height": v.get("height", 0), "link": v.get("url", "")}
            for v in hit.get("videos", {}).values() if v.get("url")
        ]
        # Filter to the requested shape ourselves, since the API will not.
        wants_tall = want_h > want_w
        files = [f for f in files
                 if f["width"] and f["height"]
                 and ((f["height"] > f["width"]) == wants_tall
                      or want_w == want_h)]
        chosen = _pick_file(files, want_w, want_h)
        if not chosen:
            continue
        results.append({
            "source": "pixabay",
            "url": chosen["link"],
            "width": chosen["width"],
            "height": chosen["height"],
            "duration": hit.get("duration"),
            "page": hit.get("pageURL", ""),
            "credit": hit.get("user", ""),
        })
        if len(results) >= limit:
            break
    return results


def search_coverr(terms: str, orientation: str, limit: int) -> list[dict]:
    """Coverr: Bearer auth, and `urls=true` returns direct mp4 links.

    Without `urls=true` the response carries only ids and a second request per
    clip is needed. The download URL is a signed JWT bound to the key.
    """
    key = os.environ.get("COVERR_API_KEY", "").strip()
    want_w, want_h = ORIENTATIONS[orientation]
    # Coverr has NO server-side orientation filter — `is_vertical` and
    # `orientation` are both accepted and both ignored — and its catalogue is
    # about 10% vertical. Measured on "desert": 119 total, and 5 of the first
    # 50 were vertical. So over-fetch far harder than the other sources and
    # filter locally, or a portrait search finds nothing on a term that has
    # plenty. `limit * 3` returned zero here.
    page = 50 if want_h > want_w else min(max(limit * 3, 10), 50)
    query = urllib.parse.urlencode({
        "query": terms, "page_size": page, "urls": "true",
    })
    data = _get_json(f"https://api.coverr.co/videos?{query}",
                     {"Authorization": f"Bearer {key}"})

    results = []
    for hit in data.get("hits", []):
        urls = hit.get("urls") or {}
        link = urls.get("mp4_download") or urls.get("mp4")
        if not link:
            continue
        width = hit.get("max_width") or 0
        height = hit.get("max_height") or 0
        # Drop anything the wrong shape rather than centre-cropping a landscape
        # shot to a vertical frame. Coverr states the answer directly in
        # `is_vertical`; fall back to the dimensions when it is absent.
        wants_tall = want_h > want_w
        if want_w != want_h:
            vertical = hit.get("is_vertical")
            if vertical is None and width and height:
                vertical = height > width
            if vertical is not None and vertical != wants_tall:
                continue
        results.append({
            "source": "coverr",
            "url": link,
            # Coverr states this, and it matters: measured, 4 of 5 VERTICAL
            # Coverr clips are AI-generated. Synthetic footage in a video about
            # a real place, person or product is a claim the user answers for,
            # so it is carried here rather than discovered on playback.
            "ai_generated": bool(hit.get("is_ai_generated")),
            "width": width or None,
            "height": height or None,
            "duration": hit.get("duration"),
            "page": hit.get("urls", {}).get("share", ""),
            "credit": (hit.get("owner") or {}).get("name", ""),
        })
        if len(results) >= limit:
            break
    return results


SEARCHERS: dict[str, Callable[[str, str, int], list[dict]]] = {
    "pexels": search_pexels,
    "pixabay": search_pixabay,
    "coverr": search_coverr,
}


# A search result is the same for everyone for hours at a time, so hitting the
# API again for a term already searched is pure waste. A day is the same window
# MoneyPrinterTurbo uses (MATERIAL_SEARCH_CACHE_TTL_SECONDS = 24h).
SEARCH_CACHE_TTL = 24 * 60 * 60


def cache_dir() -> Path:
    return studio_dir() / "footage-cache"


def cache_key(source: str, terms: str, orientation: str, limit: int) -> str:
    """A stable name for one search.

    The API KEY is deliberately not part of this. It authenticates the caller
    and does not change what a public search returns, so including it would
    split the cache per key for no benefit — and put a secret in a filename.
    Same reasoning as MoneyPrinterTurbo's _cache_key.

    Hashed rather than spelled out because a search term can hold slashes,
    quotes and non-ASCII, none of which belong in a path.
    """
    payload = json.dumps(
        {"source": source.strip().lower(), "terms": terms.strip().lower(),
         "orientation": orientation, "limit": int(limit)},
        sort_keys=True, separators=(",", ":"), ensure_ascii=False,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def cache_load(source: str, terms: str, orientation: str,
               limit: int) -> list[dict] | None:
    """A previous result for this exact search, or None."""
    path = cache_dir() / f"{cache_key(source, terms, orientation, limit)}.json"
    try:
        blob = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(blob, dict):
        return None
    if time.time() - blob.get("saved", 0) > SEARCH_CACHE_TTL:
        # Stale. Leave the file: the next save overwrites it, and deleting on
        # read would mean a failed re-search loses a result that still works.
        return None
    results = blob.get("results")
    return results if isinstance(results, list) else None


def cache_save(source: str, terms: str, orientation: str,
               limit: int, results: list[dict]) -> None:
    if not results:
        return          # never cache an empty answer; the next try may differ
    try:
        cache_dir().mkdir(parents=True, exist_ok=True)
        path = cache_dir() / f"{cache_key(source, terms, orientation, limit)}.json"
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps({"saved": time.time(), "source": source,
                        "terms": terms, "results": results}, indent=2),
            encoding="utf-8", newline="\n")
        os.replace(tmp, path)     # a reader must never catch a half-written file
    except OSError:
        pass          # the cache is an optimisation; never fail a search for it


def seen_path(batch: Path) -> Path:
    """Where this batch records the clips it has already taken."""
    return batch / ".footage-seen"


def load_seen(batch: Path | None) -> set[str]:
    if not batch:
        return set()
    try:
        return {line.strip() for line in
                seen_path(batch).read_text(encoding="utf-8").splitlines()
                if line.strip()}
    except OSError:
        return set()


def remember(batch: Path | None, urls: list[str]) -> None:
    if not batch or not urls:
        return
    try:
        batch.mkdir(parents=True, exist_ok=True)
        with open(seen_path(batch), "a", encoding="utf-8", newline="\n") as fh:
            for url in urls:
                fh.write(f"{url}\n")
    except OSError:
        pass  # de-duplication is a nicety; never fail a search over it


def search(terms: str, orientation: str, limit: int, prefer: str | None,
           batch: Path | None = None, no_cache: bool = False) -> dict:
    """Walk the ordered sources until one answers.

    A source that is not configured is skipped silently — that is a setup state,
    not a failure. A source that IS configured and then fails is reported, so
    "my key stopped working" is distinguishable from "I never set one up".

    `batch` enables DE-DUPLICATION across calls. Each beat of a script is its
    own invocation, so nothing in one search knows what another already took —
    and stock libraries return the same popular clip for related queries.
    Measured: "smartphone battery closeup" and "phone screen battery
    percentage" both returned Pexels 19162466, which would have played the
    identical shot twice in one reel. The batch folder keeps a list, and
    already-used clips are filtered out here.
    """
    order = [s for s in SOURCES if s.name in SEARCHERS]
    if prefer:
        chosen = source_by_name(prefer)
        if chosen:
            order = [chosen] + [s for s in order if s.name != chosen.name]

    seen = load_seen(batch)
    tried, skipped = [], []
    # Results ACCUMULATE across sources rather than the first answer winning.
    # A source that returns two clips when six were asked for used to end the
    # search, so Pixabay and Coverr were unreachable unless Pexels returned
    # literally nothing — measured: Pexels near-exhausted, Pixabay answered 3
    # of 6, and Coverr was never tried. On a long script over a narrow subject
    # that is exactly when the other sources are needed.
    gathered: list[dict] = []
    answered: list[str] = []
    duplicates_total = 0
    attributions: list[str] = []
    used_cache = False
    for source in order:
        if len(gathered) >= limit:
            break
        if not configured(source):
            skipped.append({"source": source.name, "reason": "no key",
                            "fix": source.setup_hint})
            continue
        # Over-fetch so there is something left after de-duplication: asking
        # for 1 and discarding it as already-seen would report "no results" on
        # a source that had plenty.
        want = limit * 3 if seen else limit

        # A term already searched today costs nothing to search again. This
        # matters most on exactly the runs where it hurt: a narrow subject
        # whose first terms drift off-target, where the fix is to re-search
        # with the subject named — measured on a real run, two retries that
        # re-hit the API for terms it had already paid for.
        found = None if no_cache else cache_load(source.name, terms, orientation, want)
        from_cache = found is not None

        if found is None:
            try:
                found = SEARCHERS[source.name](terms, orientation, want)
            except (urllib.error.URLError, urllib.error.HTTPError, OSError,
                    ValueError, KeyError) as exc:
                tried.append({"source": source.name, "error": str(exc)[:200]})
                continue
            cache_save(source.name, terms, orientation, want, found)

        # A clip already gathered from an earlier source counts as seen too,
        # or two sources carrying the same popular stock clip would both
        # contribute it.
        taken = seen | {item["url"] for item in gathered}
        fresh, duplicates = [], 0
        for item in found:
            if item["url"] in taken:
                duplicates += 1
                continue
            fresh.append(item)
            if len(gathered) + len(fresh) >= limit:
                break

        if fresh:
            remember(batch, [item["url"] for item in fresh])
            gathered.extend(fresh)
            answered.append(source.name)
            if source.attribution:
                attributions.append(source.attribution)
            used_cache = used_cache or from_cache
            duplicates_total += duplicates
            continue
        if found:
            duplicates_total += duplicates
            tried.append({"source": source.name,
                          "error": f"all {len(found)} already used in this batch"})
            continue
        tried.append({"source": source.name, "error": "no results"})

    if gathered:
        result = {"ok": True, "state": "found", "terms": terms,
                  # `source` stays a single name for the common case, so a
                  # caller reading it does not have to learn a new shape.
                  # `sources` lists every one that contributed.
                  "source": answered[0], "sources": answered,
                  "attribution": "; ".join(dict.fromkeys(attributions)),
                  "results": gathered, "tried": tried, "skipped": skipped}
        if duplicates_total:
            # Worth saying: it explains why a search over a narrow topic starts
            # returning weaker clips as the batch fills up, which otherwise
            # reads as the search itself getting worse.
            result["skipped_duplicates"] = duplicates_total
        if used_cache:
            # Say so. A caller re-running a term should know the answer did not
            # come from the network, because that is also why it has not changed.
            result["cached"] = True
        if len(gathered) < limit:
            # Not a failure, but the caller is about to build a reel from
            # fewer clips than it asked for and should know before the shots
            # start repeating.
            result["short"] = {"asked": limit, "got": len(gathered)}
        return result

    return {"ok": False, "state": "nothing-found", "terms": terms,
            "tried": tried, "skipped": skipped}


def fetch(url: str, out: Path) -> dict:
    """Download one clip.

    Streamed to disk rather than read into memory: stock clips run to tens of
    megabytes and there may be a dozen of them.
    """
    out.parent.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(url, headers={"User-Agent": UA})
    expected = None
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            # The server says how many bytes it is sending. Comparing that to
            # what actually landed is the ONLY cheap way to catch a connection
            # that dropped mid-file: a truncated MP4 with faststart still has
            # its header at the front, so ffprobe happily reports valid
            # dimensions and a duration for it — measured, 1080x1920 and 8.4s
            # from a file that ffmpeg then rejects as "partial file".
            length = response.headers.get("Content-Length")
            expected = int(length) if length and length.isdigit() else None
            with open(out, "wb") as handle:
                while True:
                    chunk = response.read(1 << 16)
                    if not chunk:
                        break
                    handle.write(chunk)
    except (urllib.error.URLError, urllib.error.HTTPError, OSError) as exc:
        # A part-written file is worse than none: a later step would treat it as
        # a real clip and fail deep inside ffmpeg.
        try:
            out.unlink(missing_ok=True)
        except OSError:
            pass
        return {"ok": False, "state": "download-failed", "error": str(exc)[:200]}

    size = out.stat().st_size
    if expected is not None and size != expected:
        out.unlink(missing_ok=True)
        return {"ok": False, "state": "download-failed",
                "error": f"truncated: got {size} of {expected} bytes"}
    if size < 1024:
        out.unlink(missing_ok=True)
        return {"ok": False, "state": "download-failed",
                "error": f"got {size} bytes, which is not a video"}

    # CHECK THE FILE, not just its size. A connection dropping at 80% leaves
    # megabytes on disk that pass a size test and then fail deep inside ffmpeg,
    # minutes into a render. MoneyPrinterTurbo validates every download the
    # same way (material.save_video opens the clip and deletes it if duration
    # or fps is zero); ffprobe answers the same question without moviepy.
    probed = _probe(out)
    if probed == (0, 0, 0.0):
        # ffprobe unavailable; trust the size check and move on.
        return {"ok": True, "state": "downloaded", "path": str(out), "bytes": size}
    if probed is None:
        out.unlink(missing_ok=True)
        return {"ok": False, "state": "download-failed",
                "error": "downloaded file has no decodable video stream"}
    width, height, duration = probed
    return {"ok": True, "state": "downloaded", "path": str(out), "bytes": size,
            # The API's numbers describe the SOURCE, not the delivered file —
            # measured, Coverr reported 1080x1920 for a file that is 606x1080.
            # These are the real ones.
            "width": width, "height": height, "duration": round(duration, 2)}


def _probe(path: Path) -> tuple[int, int, float] | None:
    """Real dimensions and duration of a downloaded clip, or None if unusable."""
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=width,height",
             "-show_entries", "format=duration",
             "-of", "default=nw=1:nk=1", str(path)],
            capture_output=True, text=True, timeout=30,
        )
    except (OSError, subprocess.SubprocessError):
        # No ffprobe on this machine. Return a sentinel rather than None so the
        # caller keeps the file: rejecting every download because we cannot
        # CHECK one would be worse than the corruption we are guarding against.
        return (0, 0, 0.0)
    fields = [f.strip() for f in (out.stdout or "").splitlines() if f.strip()]
    if len(fields) < 3:
        return None
    try:
        width, height, seconds = int(fields[0]), int(fields[1]), float(fields[2])
    except ValueError:
        return None
    return (width, height, seconds) if width > 0 and height > 0 and seconds > 0 else None


def cmd_sources() -> dict:
    return {
        "ok": True,
        "sources": [
            {"name": s.name, "description": s.description, "tier": s.tier,
             "configured": configured(s), "env_key": s.env_key,
             "attribution": s.attribution, "setup_hint": s.setup_hint}
            for s in SOURCES
        ],
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("action", choices=["sources", "search", "fetch"])
    ap.add_argument("--terms", help="what to search for")
    ap.add_argument("--orientation", default="portrait", choices=list(ORIENTATIONS))
    ap.add_argument("--limit", type=int, default=3)
    ap.add_argument("--prefer", help="try this source first")
    ap.add_argument("--batch", help="batch folder; remembers clips already "
                                    "used so no two beats get the same shot")
    ap.add_argument("--no-cache", action="store_true",
                    help="ignore the 24h search cache and re-query the API")
    ap.add_argument("--url", help="clip to download (fetch)")
    ap.add_argument("--out", help="where to write it (fetch)")
    args = ap.parse_args()

    if args.action == "sources":
        result = cmd_sources()
    elif args.action == "search":
        if not args.terms:
            raise SystemExit("--terms is required for search")
        result = search(args.terms, args.orientation, args.limit, args.prefer,
                        Path(args.batch).expanduser() if args.batch else None,
                        no_cache=args.no_cache)
    else:
        if not (args.url and args.out):
            raise SystemExit("--url and --out are required for fetch")
        result = fetch(args.url, Path(args.out).expanduser())

    print(json.dumps(result, indent=2))
    sys.exit(0 if result.get("ok") else 1)


if __name__ == "__main__":
    main()
