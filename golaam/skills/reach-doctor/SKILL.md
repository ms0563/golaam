---
name: reach-doctor
description: What can Golaam reach right now, and through what - which platforms are reachable and which backend serves each.
---

# /reach-doctor - What can Golaam reach right now, and through what

Reports which platforms are reachable and which backend is currently serving
each. Run it when a fetch fails unexpectedly, after installing something, or to
answer "can Golaam read X".

The helpers belong to the reach skill, in the folder next to this one: `<base>`
below is the "Base directory for this skill" given at the end, and the script is
in `<base>/../reach/helpers/`. If `python` is not found, try `python3` or `py`.

---

## Run it

```bash
python "<base>/../reach/helpers/doctor.py"
```

Add `--json` for the machine-readable form, or `--channel <name>` for one
platform.

## Read the result

Each channel reports an **ordered** backend list and the first one that works.
`active_backend` is what a fetch would use right now. A channel is `usable`
when any backend is available.

Four states, and the distinction matters:

| | Meaning |
|---|---|
| `ok` | ran and answered |
| `missing` | not installed, or its key is not saved |
| `broken` | installed but **cannot execute** — usually a stale install after a Python upgrade |
| `unknown` | cannot be checked from a script (the Browser tool, a model's own web search) |

`broken` is the one worth explaining if you see it: the command exists, so a
naive check calls it present, and every attempt to use it fails. Reinstalling
fixes it.

## Tiers

- **0** — works now, nothing configured
- **1** — a free key improves or enables it
- **2** — needs a login or an install

Report tier 2 channels honestly: they are not broken, they need the user's own
session. Instagram, Facebook, LinkedIn, 微博 and 小红书 will never be readable
anonymously, and no backend change will alter that.

## Improving coverage

Only suggest what the report shows is missing:

- `yt-dlp` — subtitles for YouTube and B站
  (`winget install yt-dlp` / `brew install yt-dlp`)
- `EXA_API_KEY` — semantic search, free tier at exa.ai (Settings > Keys)
- `SERPER_API_KEY` — Google search, free tier at serper.dev (Settings > Keys)
- **The Browser tool** — the only route to login-walled platforms; it needs
  Chrome, Edge or Brave, and the user signs in to the site in its window once

Do not recommend installing something for a channel the user has not asked
about.
