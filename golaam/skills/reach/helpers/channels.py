"""Which platforms golaam-next can reach, and how.

From the old Golaam's reach skill (its own work), with one route renamed:
its Chrome integration is golaam-next's Browser tool (`browser`).

Ported in design (not code) from agent-reach by Agent Eyes — see ATTRIBUTION.md.
Three ideas are taken deliberately, each because it solves a problem Golaam
already has or will hit:

  1. **Ordered backends.** A platform declares a ranked candidate list rather
     than one implementation. When a route breaks — and they do; agent-reach
     records B站 blocking yt-dlp in June 2026 — the fix is reordering a list,
     not rewriting a fetcher. This is the same principle as the provider
     capability table in the old Golaam's providerRouter.ts: ask what something CAN DO,
     express it as data, never as a chain of comparisons.

  2. **Tiers.** 0 = works right now with nothing configured, 1 = needs a free
     key, 2 = needs a real login or install. Mirrors what the setup check
     does for providers, so "what can I use today" is answerable without
     trying everything.

  3. **Real health probes.** `which()` reports one state where there are four.
     A stale venv shim passes `which()` and fails on exec — see doctor.py.

Deliberately NOT ported: agent-reach reaches Instagram and Facebook through an
external `opencli` binary driving the user's Chrome. golaam-next has its own
Browser tool (golaam/src/services/browser/), so those route through that
instead of adding a dependency for a capability we own.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import List


@dataclass
class Channel:
    name: str
    description: str
    #: Ordered candidates. backends[0] is preferred; the rest are fallbacks.
    backends: List[str]
    #: 0 = zero config, 1 = free key, 2 = login or install required.
    tier: int
    #: URL fragments that identify this platform.
    domains: List[str] = field(default_factory=list)
    #: Other names users call this platform, so `--channel twitter` still works.
    aliases: List[str] = field(default_factory=list)
    #: Env var that unlocks tier 1, when there is one.
    env_key: str = ""
    #: What to tell the user when nothing serves this channel.
    setup_hint: str = ""


# Backend vocabulary, so a reader can tell what each name means:
#
#   webfetch              the WebFetch tool every model has. Always available.
#   websearch             a model's own web search: Claude on the plan has one;
#                         the others search with serper or exa.
#   serper                SERPER_API_KEY — the SerperSearch tool, free tier.
#   exa                   EXA_API_KEY — the ExaSearch tool, semantic, free tier.
#   browser               golaam-next's Browser tool, in its own window where
#                         the user signs in once. Reaches what login-walled
#                         sites will not serve anonymously.
#   ytdlp                 yt-dlp, for video metadata and subtitles.
#   rsslib                plain HTTP + feed parsing, no dependency.
#   ghapi                 api.github.com, generous unauthenticated limits.
#   jina                  r.jina.ai reader, no key, turns a page into markdown.

CHANNELS: List[Channel] = [
    # ---- tier 0: work immediately -------------------------------------
    Channel(
        name="web",
        description="Any web page, article or documentation",
        backends=["webfetch", "jina", "browser"],
        tier=0,
        domains=["http://", "https://"],
    ),
    Channel(
        name="search",
        description="General web search",
        backends=["serper", "exa", "websearch"],
        tier=0,
    ),
    Channel(
        name="github",
        description="Repositories, issues, code, releases",
        backends=["ghapi", "webfetch"],
        tier=0,
        domains=["github.com"],
    ),
    Channel(
        name="rss",
        description="RSS and Atom feeds",
        backends=["rsslib"],
        tier=0,
    ),
    Channel(
        name="youtube",
        description="Video metadata, description and subtitles",
        backends=["ytdlp", "webfetch"],
        tier=0,
        domains=["youtube.com", "youtu.be"],
        setup_hint="yt-dlp gives subtitles; without it only page metadata is available",
    ),
    Channel(
        name="hackernews",
        description="Hacker News posts and comment threads",
        backends=["hnapi", "webfetch"],
        tier=0,
        domains=["news.ycombinator.com"],
    ),
    # ---- tier 1: free key improves or enables -------------------------
    Channel(
        name="reddit",
        description="Subreddits, posts and comment threads",
        # `redditjson` is listed last on purpose. Appending .json to a Reddit URL
        # used to work unauthenticated; measured 2026-08-05 it returns 403
        # "Blocked" for every User-Agent tried, including a plain browser string
        # — the endpoint now wants OAuth. It stays in the list because this is
        # exactly the decay an ordered list exists to absorb: if Reddit reopens
        # it, this becomes a reordering rather than a code change.
        backends=["jina", "webfetch", "browser", "redditjson"],
        tier=0,
        domains=["reddit.com", "redd.it"],
        setup_hint="Reddit's .json endpoints now require OAuth; reads go via "
        "the Jina reader or the Browser tool",
    ),
    Channel(
        # Named `x` for what the platform is called now, with `twitter` kept as
        # an alias: half the world still says Twitter, most links in circulation
        # are still twitter.com, and a channel nobody can name is unusable.
        name="x",
        aliases=["twitter"],
        description="X (formerly Twitter) — posts, threads and profiles",
        backends=["browser", "jina", "webfetch"],
        tier=2,
        domains=["x.com", "twitter.com"],
        setup_hint="X blocks anonymous reads; the Browser tool uses your signed-in session",
    ),
    Channel(
        name="exa",
        description="Semantic web search — finds by meaning, not keywords",
        backends=["exa"],
        tier=1,
        env_key="EXA_API_KEY",
        setup_hint="free tier at exa.ai",
    ),
    # ---- Chinese platforms: the same web, different half --------------
    # Included because capability should not stop at a language boundary.
    # China's technical and consumer discussion is large, current, and largely
    # absent from Anglophone search results — a product question answered on
    # XiaoHongShu will not surface via Google.
    Channel(
        name="bilibili",
        description="B站 — video, descriptions and subtitles",
        backends=["ytdlp", "browser", "webfetch"],
        tier=0,
        domains=["bilibili.com", "b23.tv"],
        setup_hint="yt-dlp routes change when B站 blocks them; the Browser tool is the fallback",
    ),
    Channel(
        name="xiaohongshu",
        description="小红书 (RedNote) — product reviews, lifestyle, shopping",
        backends=["browser", "jina"],
        tier=2,
        domains=["xiaohongshu.com", "xhslink.com"],
        setup_hint="login-walled; needs the Browser tool, signed in",
    ),
    Channel(
        name="zhihu",
        description="知乎 — long-form Q&A, technical and consumer",
        backends=["jina", "browser", "webfetch"],
        tier=0,
        domains=["zhihu.com", "zhuanlan.zhihu.com"],
    ),
    Channel(
        name="weibo",
        description="微博 — short posts, trending topics",
        backends=["browser", "jina"],
        tier=2,
        domains=["weibo.com", "weibo.cn"],
        setup_hint="login-walled; needs the Browser tool, signed in",
    ),
    Channel(
        name="v2ex",
        description="V2EX — Chinese developer community",
        backends=["v2exapi", "webfetch"],
        tier=0,
        domains=["v2ex.com"],
    ),
    # ---- login-walled western platforms -------------------------------
    Channel(
        name="instagram",
        description="Posts, profiles and hashtag pages",
        backends=["browser"],
        tier=2,
        domains=["instagram.com", "instagr.am"],
        setup_hint="login-walled; the Browser tool uses your own session",
    ),
    Channel(
        name="facebook",
        description="Pages, posts and groups",
        backends=["browser"],
        tier=2,
        domains=["facebook.com", "fb.com", "fb.watch"],
        setup_hint="login-walled; the Browser tool uses your own session",
    ),
    Channel(
        name="linkedin",
        description="Profiles, companies and job posts",
        backends=["browser"],
        tier=2,
        domains=["linkedin.com"],
        setup_hint="aggressively blocks anonymous reads; needs the Browser tool",
    ),
]


def key(name: str) -> str:
    """A key by name: the environment, else golaam-next's key file.

    Settings > Keys saves keys in <home>/.env (GOLAAM_CONFIG_DIR, else
    ~/.golaam-next), the same file golaam/engines/home.ts reads, so a key
    saved there works here without a restart.
    """
    direct = os.environ.get(name, "").strip()
    if direct:
        return direct
    home = os.environ.get("GOLAAM_CONFIG_DIR") or str(Path.home() / ".golaam-next")
    try:
        text = (Path(home) / ".env").read_text(encoding="utf-8")
    except OSError:
        return ""
    for line in text.splitlines():
        at = line.find("=")
        if at < 0 or line.strip().startswith("#") or line[:at].strip() != name:
            continue
        value = line[at + 1:].strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        return value.strip()
    return ""


def by_name(name: str) -> Channel | None:
    """Look up by canonical name or alias — `x` and `twitter` both resolve."""
    low = name.lower()
    return next(
        (c for c in CHANNELS if c.name == low or low in c.aliases),
        None,
    )


def for_url(url: str) -> Channel | None:
    """Which channel handles this URL.

    Longest domain match wins, so `zhuanlan.zhihu.com` picks zhihu rather than
    falling through to the generic web channel, and a bare URL still resolves.
    """
    low = url.lower()
    best: Channel | None = None
    best_len = 0
    for ch in CHANNELS:
        for d in ch.domains:
            if d in ("http://", "https://"):
                continue
            if d in low and len(d) > best_len:
                best, best_len = ch, len(d)
    if best:
        return best
    return by_name("web") if low.startswith(("http://", "https://")) else None
