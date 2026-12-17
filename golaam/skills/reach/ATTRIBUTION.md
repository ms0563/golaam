# Attribution — reach

## agent-reach

The architecture of this skill is derived from **agent-reach** by Agent Eyes:

  https://github.com/Panniantong/agent-reach

Licensed under the MIT License. No agent-reach source is redistributed here —
this is a reimplementation in Golaam's own idiom. golaam-next carries the old
Golaam's reach skill as an OpenCode skill folder (golaam/skills/reach), with
its WebFetch, SerperSearch/ExaSearch and Browser tools. The notice below is
kept because the design is theirs.

### What was taken

Three ideas, each because it answers a problem Golaam has:

1. **Ordered backends per channel.** A platform declares a ranked candidate
   list rather than one implementation, so a broken route is fixed by reordering
   data instead of rewriting a fetcher. agent-reach's own history shows why —
   their README records B站 blocking yt-dlp in June 2026. The same principle
   already governs Golaam's provider capability table
   (`providerRouter.ts:208`): express capability as data, never as a chain of
   comparisons.

2. **Tiers.** 0 = zero config, 1 = free key, 2 = login or install required.
   Mirrors the three-routes model `/setup-golaam` uses for providers, so "what
   can I use today" is answerable without trying everything.

3. **Real health probing.** From `agent_reach/probe.py`, which distinguishes
   four states that `shutil.which()` collapses into one — including `broken`,
   where a command is on PATH but cannot execute because a stale venv shim
   survives a Python upgrade. Golaam's own `setupState.ts` has that latent bug
   for `ollama` and `python`.

### What was deliberately not taken

- **The OpenCLI backend.** agent-reach reaches Instagram, Facebook and other
  login-walled sites through an external `opencli` binary driving the user's
  Chrome. Golaam already ships its own Chrome integration
  (`src/utils/chromeIntegration/`), so those channels route through that rather
  than adding a dependency for a capability we already own.
- **Their CLI, config and update machinery.** Golaam has its own.

### Design that is Golaam's own

The channel list and its backend rankings, the block-page detection in
`fetch.py` (a reader service answers 200 with the block page as the body, which
no status code reveals), the pure-HTTP backends for Reddit/GitHub/HN/RSS/V2EX,
and the prompts.

---

MIT License

Copyright (c) 2025 Agent Eyes

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
