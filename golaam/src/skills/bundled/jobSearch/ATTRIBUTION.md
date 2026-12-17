# Attribution — job-search workflow

The markdown prompts in this directory are derived from **ai-job-search** by
Mads Lorentzen:

  https://github.com/MadsLorentzen/ai-job-search

Licensed under the MIT License. The MIT terms require this copyright notice and
permission notice to be included in all copies or substantial portions of the
software — which is what this file is for. Keep it in the distribution.

## Changes made in Golaam

The upstream project is a repository you fork and work inside: its prompts
reference `documents/`, `cv/`, `.claude/skills/...` and similar paths relative
to the repo root. Golaam ships them as bundled skills instead, so they had to
stop assuming a checkout:

- Every workspace-relative path was rewritten to a `{{JOBSEARCH_DIR}}`
  placeholder, substituted at runtime with a per-user directory under the
  Golaam config home (golaam-next: `GOLAAM_CONFIG_DIR`, default
  `~/.golaam-next`). See `../jobSearch.ts`.
- `.claude/skills/job-application-assistant/*` became `{{JOBSEARCH_DIR}}/profile/*`,
  seeded on first use and thereafter owned by the user.
- `CLAUDE.md` references became `GOLAAM.md`.
- `job-scraper/SKILL.md` and `upskill/SKILL.md` became the `/scrape` and
  `/upskill` commands.
- golaam-next: the commands are OpenCode skills (`golaam/skills/<name>`);
  `/apply` names AI tools as the candidate's profile does (upstream named one
  product in every cover letter); the dashboard footer says Golaam.

No claim is made over the upstream prompt engineering — the drafter/reviewer
split, the triage-vs-evaluation separation, the compile-and-inspect loop, and
the profile file structure are all Mads Lorentzen's design.

---

MIT License

Copyright (c) 2026 Mads Lorentzen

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
