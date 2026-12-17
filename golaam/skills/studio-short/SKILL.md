---
name: studio-short
description: Make a short video about a topic
---

# /studio-short - Make a short video about a topic

For a video that is *about* something rather than *of* something you sell: a
tip, an explainer, a piece of advice, a story. The footage illustrates the
words rather than being the product.

**For the seller's own product, use `/studio-video`.** That one animates real
photos of a real thing, and the honesty rules there exist for a reason.

The text after the command is the topic, and may also name a folder of footage or a platform.

Follow these steps **in order**.

---

## Step 0: Can this machine render?

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/video_setup.py --quick --check --venv {{STUDIO_DIR}}/venv
```

`no-ffmpeg` → give the `fix` line verbatim and stop; `tts.state:
"not-installed"` → run it again without `--check`; otherwise note
`encoders.recommended` and use it for this batch.

The shop profile is **not** required here — a topic video is not a product
claim. Read `{{STUDIO_DIR}}/brand/01-shop-profile.md` if it exists and is
populated, but never block on it.

<settings>
The web UI may hold defaults in `{{STUDIO_DIR}}/prefs.json` — voice, aspect,
max clip, transition, music volume, subtitle styling. The helpers read that
file themselves, so you do not need to pass those flags or read it.

**A flag you pass explicitly always wins**, so pass one only when the
conversation called for it. If a finished render surprises the user, their
settings are the first thing to check.
</settings>

## Step 1: Write the script — you are the writer

You are the model. Write it yourself: no separate LLM, no JSON handshake, no
retry loop.

**Let the subject decide the length.** A single tip is twenty seconds. "The
top 5 mysteries of X" is five things and needs room for all five. An explainer
runs as long as the explanation takes. Do not pad, and do not compress
something that needs space — a thin script on a big subject is the more common
failure.

Only when the user names a duration does arithmetic matter, and then:

    seconds ≈ spoken-words / 3.0  +  0.25 × sentences

**Spoken words, not written ones.** A digit reads as about one word: "1977" is
one word on the page and four out loud, which is why a number-heavy script
runs far longer than its word count suggests. Count each digit as a word.

The second term is the breath between sentences: eight short ones take
noticeably longer than one long one of the same word count. Fitted against
eight real renders — worst error 8%, against 22% for a flat rate.

Rules that carry the voice:

- **Full sentences with connective tissue.** Fragments flatten any voice.
- **Contractions**, always.
- **Open on the strongest line.** The first two seconds decide the rest.
- **One idea per sentence**, varied in length.

<accuracy>
A topic video makes claims about the world, and the user answers for them once
posted. Write what you are confident is true, say plainly when something is
contested, and never invent a number to sound authoritative.

**When a fact needs checking, check it** — `WebSearch` or `SerperSearch` for
exact names and figures, `ExaSearch` for questions whose answering page shares
no words with the query.

When a page refuses to load — 403, login wall, a bot-check served as content —
reach routes around it:

```bash
python {{REACH_DIR}}/helpers/fetch.py --url "<the blocked url>" --backend jina
```

No key, no venv, standard library only.

If a fact still cannot be confirmed, **write around it**. "Three surveys
disagree" beats a year you could not verify, and usually makes the better
video. Tell the user what you could not confirm.
</accuracy>

Show the script and get agreement before rendering.

<batch-location>
**`<batch>` is `{{STUDIO_DIR}}/work/<name>` — an ABSOLUTE path, always.**
Pick `<name>` from the topic; under it: `footage/`, `video/`, `renders/`,
`CREDITS.md`. In a Studio project (this chat's folder is inside
`{{STUDIO_DIR}}/work/`), `<batch>` IS that folder.

A relative name once put finished videos inside a git checkout, lost.
</batch-location>

## Step 2: Decide where the pictures come from — ask

**The user's own footage comes first.** Ask before searching stock:

> Do you have footage or photos for this, or should I look for stock clips?

- **They have files** → use them. Nothing downloaded, no key, and the video is
  genuinely theirs.
- **Stock** → step 3.
- **Photos** → `/studio-video`'s machinery with a topic script. Stills with a
  slow move often beat mismatched stock.

Never search stock without asking. They are the only one who knows their own
footage exists.

## Step 3: Stock footage, when that is the answer

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/footage.py sources
```

Nothing configured → name the free routes and stop:

> Stock footage needs a free API key — Pexels (`PEXELS_API_KEY`,
> pexels.com/api), Pixabay (`PIXABAY_API_KEY`) or Coverr (`COVERR_API_KEY`).
> None asks for a card; any one is enough. Add one (Settings › Keys)
> and I'll carry on — or point me at your own footage and we need no key at all.

**Always pass `--batch`.** Each beat is a separate search; without it nothing
knows what the previous one took, and stock libraries return the same popular
clip for related queries. `skipped_duplicates` reports when it saved you.

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/footage.py search --terms "<1-3 words>" --orientation portrait --limit 3 --batch "<batch>"
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/footage.py fetch --url "<chosen url>" --out "<batch>/footage/01.mp4"
```

⚠ **Every term needs BOTH the subject and what the line shows.** This is the
one rule worth stating twice, because dropping the subject silently returns
the wrong continent: `pyramid interior` and `pyramid night sky` put the
Louvre, Teotihuacán and Chichén Itzá in the top results for a Great Pyramid
video, while `great pyramid giza` returns four genuine Giza clips. Same
library, same API.

1. **Name the subject in every term.** "gold plated jewelry", "stainless steel
   jewelry", "gold necklace closeup" — the product is in all three.

   **A real place, brand or person is the subject — search it literally**, and
   before any generic term. `cox's bazar beach` returns
   `aerial-view-of-boat-on-cox-s-bazar-shoreline`; "aerial ocean and beach"
   never reaches it.

   Stock libraries are thin outside Europe and North America, so this
   sometimes genuinely finds nothing. **Then say so before falling back:**

   > I couldn't find real Cox's Bazar footage — the clips below are generic
   > beaches matched to the lines. Your own phone video would be better here,
   > and needs no key.

   Generic footage is a reasonable fallback. Passing it off as the place is
   not.
2. **Concrete nouns, not abstractions.** "sunrise window" returns footage;
   "productivity" returns people pointing at whiteboards.
3. **Vary across the video.** The same term twice looks like a stutter.
4. **Match the mood.** A line about slowing down wants a slow clip.

**Look at what came back before using it.** Read the slug in each result URL —
that is what the clip actually shows, and it is the only check between a
search and a finished video.

Search two or three terms for an important beat, especially the opening one. A
search is free; a bad first two seconds costs the whole video.

`search` gathers across sources until it has what you asked for, so `sources`
may list more than one and `attribution` covers all of them. `skipped` means a
key is absent (setup, not failure); `tried` with an error means a configured
source failed — worth telling the user, because the fixes differ.

⚠ **`ai_generated: true` on a clip means it is synthetic.** Coverr labels
these and most of its vertical catalogue is one — measured, 4 of 5. Never use
one for a real place, person or product without saying so: a video about the
Great Pyramid illustrated with an AI desert is a claim the user answers for.
For an abstract topic it is fine, and worth a line in the credits either way.

**`short` in the result means the libraries could not fill the order.** Say so
before rendering rather than after: a long script over a narrow subject runs
out of real footage, and the shots will repeat. Offer the honest options —
fewer clips and a shorter script, a broader term, or the user's own video.

<attribution>
The result carries an `attribution` field, and Pexels asks for the
videographer's name. Report it with the finished video and write it into the
batch folder as `CREDITS.md`. It costs one line and is the licence's whole ask.
</attribution>

## Step 4: Narrate

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/narrate.py \
  --text "<the approved script>" \
  --voice en-US-AndrewMultilingualNeural \
  --out-dir "<batch>/video" --width 1080 --height 1920
```

`en-US-AndrewMultilingualNeural` is the default; a brisk explainer may suit
`en-US-EmmaMultilingualNeural`. The web UI's voice picker can play a sample of
any of the 47 English voices.

## Step 5: Render

**Photos** — `/studio-video` step 5, `build_video.py`.

**Video clips** — they already move, so Ken Burns is wrong; they need
trimming and joining to the narration:

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/build_reel.py \
  --clips <clip1> <clip2> ... \
  --audio "<batch>/video/voice.mp3" \
  --subs "<batch>/video/subs.ass" \
  --job "<batch>/renders/<job-id>" \
  --encoder <encoders.recommended>
```

Returns immediately; the render is detached and survives this session.

## Step 6: Progress, and Step 7: Present

`render.py state` — and only `output` is a finished file. When presenting, add
the attribution if stock was used, and note that the user's own footage would
need no key.

<vision-check>
Nothing has watched this video, and frame-grabbing is not watching:

> Rendered and the captions are timed to the narration. I haven't watched it —
> worth checking the clips actually suit the lines before you post.

Never claim a video passed inspection.
</vision-check>

Golaam produces files. It does not post them anywhere.
