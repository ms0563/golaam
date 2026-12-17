"""Fetch content through whichever backend is currently working.

Only covers backends that are pure HTTP and need nothing installed. The rest —
WebFetch, a model's own web search, and golaam-next's Browser tool — are tools the
model calls directly and would be worse off going through a subprocess: it would
lose the tool's own rendering, permissions and error handling.

So this script exists for the routes golaam-next has no tool for: Reddit's public
JSON, the GitHub and Hacker News APIs, RSS, the Jina reader, and yt-dlp
subtitles. `/reach` decides which to use from the doctor report.

Usage:
    python fetch.py --url https://reddit.com/r/x/comments/y
    python fetch.py --url <url> --backend jina
    python fetch.py --rss https://example.com/feed.xml
    python fetch.py --github-repo owner/name
    python fetch.py --subs https://youtube.com/watch?v=ID
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from channels import for_url, key  # noqa: E402

# Windows consoles default to a legacy codepage (cp1252 here), so printing any
# CJK text raises UnicodeEncodeError and every Chinese-platform fetch dies on
# output rather than on the request. Reconfiguring stdout is the fix; without
# it the whole zhihu/v2ex/weibo/bilibili half of the channel list is unusable
# on Windows, which is where Golaam mostly runs.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

UA = "Mozilla/5.0 (compatible; golaam-next/1.0)"


def fail(msg: str, **extra) -> None:
    print(json.dumps({"ok": False, "error": msg, **extra}, ensure_ascii=False))
    sys.exit(1)


def get(url: str, timeout: int = 30, headers: dict | None = None) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"HTTP {exc.code} from {url}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"network error: {exc.reason}") from exc


def strip_tags(html: str, limit: int = 20000) -> str:
    """Crude text extraction, for when nothing better is available."""
    html = re.sub(r"(?is)<(script|style|nav|footer|header)[^>]*>.*?</\1>", " ", html)
    text = re.sub(r"(?s)<[^>]+>", " ", html)
    text = re.sub(r"&(nbsp|amp|lt|gt|quot|#39);", " ", text)
    return re.sub(r"\s+", " ", text).strip()[:limit]


#: Phrases that mean "this fetch technically succeeded and returned nothing
#: useful". Reader services answer 200 with the *block page* as the body, so
#: HTTP status is not enough — a caller would record a login wall as content and
#: hand the model a page about being blocked as if it were the article.
_BLOCK_MARKERS = (
    "you've been blocked by network security",
    "returned error 403",
    "returned error 401",
    "log in to your reddit account",
    "enable javascript and cookies to continue",
    "checking your browser before accessing",
    "are you a robot",
    "verify you are human",
)


def _blocked(text: str) -> str | None:
    low = text[:4000].lower()
    return next((m for m in _BLOCK_MARKERS if m in low), None)


def via_jina(url: str) -> dict:
    """r.jina.ai renders a page to markdown. No key, and it executes JS.

    Worth having because it reaches pages that defeat a plain fetch, without a
    browser — the middle ground between webfetch and the Browser tool.
    """
    content = get(f"https://r.jina.ai/{url}", timeout=60)[:40000]
    marker = _blocked(content)
    if marker:
        raise RuntimeError(
            f"jina reached the page but it is login-walled or bot-blocked "
            f"(matched: {marker!r}). Use Golaam's Browser tool, which "
            f"reads with your own session."
        )
    return {"backend": "jina", "content": content}


def via_reddit(url: str) -> dict:
    """Reddit serves JSON for any post or listing by appending .json.

    No key, no login, and it returns the full comment tree — which is the part
    that is actually worth reading and the part a rendered page buries.
    """
    clean = url.split("?")[0].rstrip("/")
    data = json.loads(get(f"{clean}.json?limit=100", timeout=30))
    out = []
    listings = data if isinstance(data, list) else [data]
    for listing in listings:
        for child in listing.get("data", {}).get("children", []):
            d = child.get("data", {})
            body = d.get("selftext") or d.get("body") or ""
            if not body and not d.get("title"):
                continue
            out.append({
                "title": d.get("title"),
                "author": d.get("author"),
                "score": d.get("score"),
                "text": body[:4000],
                "created_utc": d.get("created_utc"),
            })
    return {"backend": "redditjson", "items": out[:120]}


def via_exa(query: str, n: int = 8) -> dict:
    """Semantic search — matches on meaning rather than keywords.

    Worth having alongside ordinary search because the two fail differently: a
    keyword engine needs the words the page used, while this finds a page that
    is *about* the thing. For a question phrased the way a person would ask it,
    that difference is most of the value.

    Returns text excerpts inline, so a search often answers without a second
    fetch — which matters when the alternative is eight page loads.
    """
    exa_key = key("EXA_API_KEY")
    if not exa_key:
        raise RuntimeError("no Exa key — save EXA_API_KEY in Settings > Keys (free tier at exa.ai)")
    body = json.dumps({
        "query": query,
        "numResults": max(1, min(n, 25)),
        "contents": {"text": {"maxCharacters": 1200}},
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://api.exa.ai/search",
        data=body,
        headers={"Content-Type": "application/json", "x-api-key": exa_key},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            data = json.loads(res.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:300]
        if exc.code in (401, 403):
            raise RuntimeError(f"Exa rejected the key (HTTP {exc.code}): {detail}") from exc
        if exc.code == 429:
            raise RuntimeError("Exa rate limit reached — the free tier has a monthly cap") from exc
        raise RuntimeError(f"HTTP {exc.code}: {detail}") from exc

    return {
        "backend": "exa",
        "query": query,
        "results": [
            {
                "title": r.get("title"),
                "url": r.get("url"),
                "published": r.get("publishedDate"),
                "author": r.get("author"),
                "text": (r.get("text") or "")[:1200],
            }
            for r in data.get("results", [])
        ],
    }


def via_github(repo: str) -> dict:
    """Unauthenticated api.github.com. 60 requests/hour is plenty for reading."""
    base = f"https://api.github.com/repos/{repo}"
    meta = json.loads(get(base))
    return {
        "backend": "ghapi",
        "repo": meta.get("full_name"),
        "description": meta.get("description"),
        "stars": meta.get("stargazers_count"),
        "language": meta.get("language"),
        "license": (meta.get("license") or {}).get("spdx_id"),
        "updated": meta.get("pushed_at"),
        "topics": meta.get("topics", []),
    }


def via_github_url(url: str) -> dict:
    """A github.com address, routed by URL (golaam-next: the old map had no
    entry for `ghapi`, so every GitHub link failed as "not scriptable").

    The API answers for a repository; a page inside one (an issue, a file)
    is better read whole, so that says where to go instead.
    """
    m = re.match(r"(?i)^https?://(?:www\.)?github\.com/([^/?#]+)/([^/?#]+)/?(.*)$", url)
    if not m:
        raise RuntimeError("no owner/repository in this GitHub address")
    rest = m.group(3).split("?")[0].split("#")[0].strip("/")
    if rest:
        raise RuntimeError("this is a page inside a repository; read it with "
                           "WebFetch, or --backend jina")
    name = m.group(2)
    return via_github(f"{m.group(1)}/{name[:-4] if name.endswith('.git') else name}")


def via_hn(url: str) -> dict:
    m = re.search(r"id=(\d+)", url)
    if not m:
        raise RuntimeError("no Hacker News item id in URL")
    item = json.loads(get(f"https://hacker-news.firebaseio.com/v0/item/{m.group(1)}.json"))
    return {"backend": "hnapi", "item": item}


def via_rss(url: str) -> dict:
    """Feeds without a dependency: RSS <item> and Atom <entry> only differ in tags."""
    xml = get(url, timeout=30)
    blocks = re.findall(r"(?is)<(?:item|entry)\b.*?</(?:item|entry)>", xml)
    items = []
    for b in blocks[:60]:
        def tag(name: str) -> str:
            m = re.search(rf"(?is)<{name}[^>]*>(.*?)</{name}>", b)
            if not m:
                return ""
            v = re.sub(r"(?s)<!\[CDATA\[(.*?)\]\]>", r"\1", m.group(1))
            return re.sub(r"\s+", " ", re.sub(r"(?s)<[^>]+>", "", v)).strip()[:1500]
        link = tag("link")
        if not link:
            m = re.search(r'(?is)<link[^>]*href="([^"]+)"', b)
            link = m.group(1) if m else ""
        items.append({
            "title": tag("title"),
            "link": link,
            "published": tag("pubDate") or tag("updated") or tag("published"),
            "summary": tag("description") or tag("summary"),
        })
    return {"backend": "rsslib", "count": len(items), "items": items}


def via_v2ex(url: str) -> dict:
    m = re.search(r"/t/(\d+)", url)
    if not m:
        raise RuntimeError("no V2EX topic id in URL")
    tid = m.group(1)
    topic = json.loads(get(f"https://www.v2ex.com/api/topics/show.json?id={tid}"))
    replies = json.loads(get(f"https://www.v2ex.com/api/replies/show.json?topic_id={tid}"))
    return {"backend": "v2exapi", "topic": topic, "replies": replies[:80]}


def pick_caption_track(meta: dict) -> tuple[str, str, str] | None:
    """The track that is the video's own words: (format, url, track name).

    Its own subtitles in its own language first, then its own-language
    automatic captions (yt-dlp names the original "<lang>-orig" when it has
    one), then any subtitles it has. No language is preferred by name: the
    video's own language decides (golaam-next's rule: no hardcoded language).
    """
    subs = meta.get("subtitles") or {}
    auto = meta.get("automatic_captions") or {}
    lang = (meta.get("language") or "").lower()
    base = lang.split("-")[0]

    def best(formats):
        by_ext = {f.get("ext"): f.get("url") for f in formats or [] if f.get("url")}
        for ext in ("json3", "vtt"):
            if by_ext.get(ext):
                return ext, by_ext[ext]
        return None

    candidates = []
    if lang:
        candidates += [(subs, k) for k in subs if k.lower() == lang or k.lower().split("-")[0] == base]
    candidates += [(auto, k) for k in auto if k.lower().endswith("-orig")]
    if lang:
        candidates += [(auto, k) for k in auto if k.lower() == lang or k.lower() == base]
    candidates += [(subs, k) for k in subs if k != "live_chat"]
    for tracks, name in candidates:
        found = best(tracks.get(name))
        if found:
            return found[0], found[1], name
    return None


def transcript_from_json3(text: str) -> str:
    """YouTube's json3 captions as running text: each event's pieces joined."""
    data = json.loads(text)
    lines = []
    for event in data.get("events") or []:
        piece = "".join(seg.get("utf8", "") for seg in event.get("segs") or []).strip()
        if piece and (not lines or lines[-1] != piece):
            lines.append(piece)
    return re.sub(r"[ \t]+", " ", " ".join(lines)).strip()


def transcript_from_vtt(text: str) -> str:
    """WebVTT as running text: timings, cue numbers and tags gone; a line that
    repeats (automatic captions roll each line twice) kept once."""
    lines = []
    for raw in text.splitlines():
        line = re.sub(r"<[^>]+>", "", raw).strip()
        if not line or line == "WEBVTT" or "-->" in line or line.isdigit() or re.match(r"^(Kind|Language|NOTE)\b", line):
            continue
        if not lines or lines[-1] != line:
            lines.append(line)
    return " ".join(lines).strip()


def via_ytdlp(url: str) -> dict:
    """Metadata plus subtitles when yt-dlp is installed.

    Subtitles are the valuable part: they turn a video into text the model can
    reason over cheaply, which is the same trick video editing uses.
    """
    # Resolve through the same path logic the doctor uses, or a winget install
    # that has not been picked up by PATH yet fails here while the doctor says
    # it is fine — the two must agree about what "installed" means.
    from doctor import resolve_command

    exe = resolve_command("yt-dlp")
    if not exe:
        raise RuntimeError(
            "yt-dlp is not installed — winget install yt-dlp (macOS: brew install yt-dlp)"
        )
    probe = subprocess.run(
        [exe, "--dump-json", "--no-warnings", "--skip-download", url],
        capture_output=True, text=True, timeout=120, errors="replace",
    )
    if probe.returncode != 0:
        raise RuntimeError((probe.stderr or probe.stdout).strip()[:300])
    meta = json.loads(probe.stdout)
    # What is said in it (golaam-next's research reads a video by its words): the
    # track pick_caption_track chooses, fetched from the address yt-dlp already
    # gave, so no second download. Missing or failing: the rest still answers.
    transcript, track, note = "", None, None
    picked = pick_caption_track(meta)
    if picked:
        fmt, track_url, track = picked
        try:
            body = get(track_url, timeout=60)
            transcript = transcript_from_json3(body) if fmt == "json3" else transcript_from_vtt(body)
        except Exception as exc:  # noqa: BLE001 — a note, not a failure
            note = f"the captions could not be read: {str(exc)[:120]}"
    else:
        note = "this video has no captions"
    return {
        "backend": "ytdlp",
        "title": meta.get("title"),
        "uploader": meta.get("uploader"),
        "duration": meta.get("duration"),
        "upload_date": meta.get("upload_date"),
        "view_count": meta.get("view_count"),
        "description": (meta.get("description") or "")[:8000],
        "subtitle_langs": sorted((meta.get("subtitles") or {}).keys())[:20],
        "transcript_track": track,
        "transcript": transcript[:60000],
        **({"transcript_note": note} if note else {}),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Fetch through a working backend.")
    ap.add_argument("--url")
    ap.add_argument("--backend", help="force a backend instead of routing by URL")
    ap.add_argument("--rss")
    ap.add_argument("--github-repo")
    ap.add_argument("--subs", help="video URL — metadata and subtitle languages")
    ap.add_argument("--search", help="semantic search via Exa (needs EXA_API_KEY)")
    ap.add_argument("-n", type=int, default=8, help="results for --search")
    ap.add_argument("--route", help="which channel and backends a URL takes, without fetching it "
                                    "(golaam-next's research reader asks this, so this list stays the one place)")
    args = ap.parse_args()

    if args.route:
        ch = for_url(args.route)
        print(json.dumps({"ok": True, "channel": ch.name if ch else None,
                          "backends": ch.backends if ch else []}, ensure_ascii=False))
        return

    try:
        if args.search:
            print(json.dumps({"ok": True, **via_exa(args.search, args.n)},
                             indent=2, ensure_ascii=False))
            return
        if args.rss:
            print(json.dumps({"ok": True, **via_rss(args.rss)}, indent=2, ensure_ascii=False))
            return
        if args.github_repo:
            print(json.dumps({"ok": True, **via_github(args.github_repo)}, indent=2, ensure_ascii=False))
            return
        if args.subs:
            print(json.dumps({"ok": True, **via_ytdlp(args.subs)}, indent=2, ensure_ascii=False))
            return
        if not args.url:
            fail("give --url, --rss, --github-repo or --subs")

        backend = args.backend
        if not backend:
            ch = for_url(args.url)
            # First backend this script can actually serve; the rest belong to
            # golaam-next's tools and are reported so the caller uses those.
            # Backends that can serve a *URL*. `exa` is deliberately absent: it
            # is a search backend reached with --search, and routing a URL to it
            # would silently turn "read this page" into "find pages like it".
            servable = {"jina", "redditjson", "ghapi", "hnapi", "rsslib", "v2exapi", "ytdlp"}
            backend = next((b for b in (ch.backends if ch else []) if b in servable), None)
            if not backend:
                fail(
                    "no scriptable backend for this URL — use the WebFetch "
                    "tool, or the Browser tool for login-walled sites",
                    channel=ch.name if ch else None,
                    backends=ch.backends if ch else [],
                )

        fn = {
            "jina": via_jina, "redditjson": via_reddit, "hnapi": via_hn, "ghapi": via_github_url,
            "v2exapi": via_v2ex, "ytdlp": via_ytdlp, "rsslib": via_rss,
        }.get(backend)
        if not fn:
            fail(f"backend '{backend}' is not scriptable from here")
        print(json.dumps({"ok": True, **fn(args.url)}, indent=2, ensure_ascii=False))
    except Exception as exc:  # noqa: BLE001 — reported as JSON, not a trace
        fail(str(exc)[:400], backend=args.backend)


if __name__ == "__main__":
    main()
