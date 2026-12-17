---
name: studio-video
description: Turn product photos into a short video
---

# /studio-video - Turn product photos into a short video

Takes photos this shop already has — ideally the ones `/studio-clean` produced —
and makes a vertical short: slow camera move over each image, spoken narration,
burned-in captions.

**This is the seller's own product.** For a video about a topic rather than a
thing you sell, that is `/studio-short`, which sources footage elsewhere.

The text after the command may name a folder, files, a platform, or nothing.

Follow these steps **in order**.

---

## Step 0: Is the shop known, and can this machine render?

Read `{{STUDIO_DIR}}/brand/01-shop-profile.md`. Missing or still holding
`[SHOP_NAME]` → stop and point at `/studio-setup`, exactly as `/studio` does.

Then check the video tools:

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/video_setup.py --quick --check --venv {{STUDIO_DIR}}/venv
```

Read the JSON:

- `"state": "no-ffmpeg"` → give the `fix` line **verbatim** (it is per-platform)
  and stop. ffmpeg is a system install, not a pip package.
- `tts.state: "not-installed"` → run the same command without `--check` to
  install edge-tts (~5MB, a few seconds), then continue.
- `"state": "ready"` → note `encoders.recommended`. Use it for every render in
  this batch.

`encoders.rejected` explains a missing option. Mention it only if the user asks
why a render is slow — "your NVIDIA driver is too old for NVENC, so this is
running on CPU" is useful; volunteering it unprompted is noise.

<settings>
The web UI's Studio section may hold defaults in `{{STUDIO_DIR}}/prefs.json`
— voice, aspect ratio, max clip length, transition, music volume, and for
images fit, shadow and product scale. The helpers read that file themselves,
so you do NOT need to pass those flags, and you do not need to read it.

What matters to you: **a flag you pass explicitly always wins.** So pass one
only when the conversation actually called for it — if the user asks for a
landscape video, pass `--width/--height`; if they say nothing about shape,
pass nothing and let their setting apply. Passing a flag "to be safe"
overrides a choice they made deliberately in the UI.

If a finished render does not match what the user expected, their settings are
the first thing to check — say so rather than re-rendering blindly.
</settings>

## Step 1: Find the photos

Use the text after the command if it names a folder or files; otherwise ask. Never scan the
whole disk.

Prefer a `golaam-studio/<product>/final/` folder if one exists — those images
already passed inspection. Say which you are using and how many.

**Order matters.** A video is a sequence, not a set. Ask which image should open
unless it is obvious; the first frame is what stops the scroll.

<batch-location>
**`<batch>` is `{{STUDIO_DIR}}/work/<name>` — an ABSOLUTE path, always.**

Pick `<name>` from the topic (`cox-bazar`, `sourdough`, `deep-sea`). Everything
for one video lives under it: `footage/`, `video/`, `renders/`, `CREDITS.md`.

In a Studio project (this chat's folder is itself inside `{{STUDIO_DIR}}/work/`),
`<batch>` IS that folder: the video joins the project's other work, never a new
folder beside it.

Never use a bare relative name like `sourdough/`. A relative path resolves
against whatever directory Golaam happens to be running from — measured, that
was the user's SOURCE REPOSITORY, which put two finished videos and 36MB of
stock footage inside a git checkout. The user then could not find their own
work, and `/studio-outcome` (which reads `{{STUDIO_DIR}}/work/`) could not see
it either.
</batch-location>

## Step 2: Write the narration — for the ear, not the spec sheet

This is the single biggest difference between a video that sounds produced and
one that sounds like a robot reading a label. Both use the same voice.

Bad, and typical of what a product description becomes if you read it aloud:

> Handmade gold plated square necklace. Lightweight, hypoallergenic, and
> finished by hand in our studio. Free shipping this week.

Three fragments with no connective tissue. Any voice flattens on that.

Better:

> This one's handmade — gold plated, and light enough that you'll forget you're
> wearing it. We finish every piece by hand. Free shipping this week.

Rules that matter:

- **Full sentences with connective words.** "and", "so", "because" carry the
  prosody. Fragments kill it.
- **Contractions.** "you'll", "it's", "we've". Nobody narrates in full form.
- **One idea per sentence**, but sentences should vary in length.
- **Say the price and the offer plainly** if there is one. That is the point.
- **Let the product decide the length.** One hero piece is twenty seconds; a
  three-piece collection needs longer. Do not pad, and do not rush past
  something worth showing.

  Only when the user names a duration does arithmetic matter:
  `seconds ≈ spoken-words / 3.0 + 0.25 × sentences`. **Spoken** words: a digit
  reads as about one word, so "£1,250" is far longer out loud than on the
  page — which is exactly what a price-carrying script is full of.

Read the shop profile's Voice section first — the same one `/studio-caption`
uses, so the video sounds like the captions read.

<accuracy>
Every claim rule from `/studio-caption` applies here and is binding. Do not say
"sterling silver" or "waterproof" unless the profile establishes it. A spoken
claim is not softer than a written one.
</accuracy>

Show the user the script and get agreement before spending time rendering it.

## Step 3: Pick the voice

Default: **`en-US-AndrewMultilingualNeural`**. The Multilingual voices are a
newer generation and audibly more natural than the older ones — `en-US-AriaNeural`
in particular reads flat, and is the default that makes free TTS sound cheap.

Reasonable alternatives, all free and keyless:

| Voice | Sounds like |
|---|---|
| `en-US-AndrewMultilingualNeural` | warm, male, unhurried — the default |
| `en-US-AvaMultilingualNeural` | warm, female, conversational |
| `en-US-EmmaMultilingualNeural` | brighter, female, younger |
| `en-GB-SoniaNeural` | British, female, composed |

Suggest one that fits the shop profile's audience rather than making the user
audition a catalogue. Offer to try a different one after they hear it — one
render is cheap and settles it better than any description.

To hear the full list: `{{STUDIO_PY}} -m edge_tts --list-voices`.

## Step 4: Build the narration and the captions

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/narrate.py \
  --text "<the approved script>" \
  --voice en-US-AndrewMultilingualNeural \
  --out-dir "<batch>/video" \
  --width 1080 --height 1920
```

Writes `voice.mp3`, `subs.ass`, and prints the audio duration as JSON. That
duration drives everything downstream — the images are timed to the narration,
never the other way round.

Two things this helper handles that are not obvious, both measured:

- edge-tts returns **sentence-level** timings unless asked for word-level, and
  word cues carry **no punctuation**, so sentence boundaries come from the
  original text.
- Subtitles are written as **ASS with an explicit `PlayResX/Y`**. libass
  otherwise renders against a 384×288 canvas and scales, so a font size in
  "pixels" is not pixels and captions land in the middle of the frame over the
  product.

## Step 5: Render

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/build_video.py \
  --images <img1> <img2> ... \
  --audio "<batch>/video/voice.mp3" \
  --subs "<batch>/video/subs.ass" \
  --job "<batch>/renders/<job-id>" \
  --encoder <encoders.recommended> \
  --width 1080 --height 1920
```

`<job-id>` is a timestamp, `YYYY-MM-DD-HHMMSS`. Never reuse a job directory.

This **returns immediately** — the render runs detached and outlives this turn,
the session, and a switch of provider or model. Tell the user roughly how long
it will take (about a quarter of the video's length per image on CPU) and that
they can keep working.

## Step 6: Report progress when asked

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/render.py state --job "<batch>/renders/<job-id>" --total <duration>
```

- `running` → give `percent`
- `done` → give the path in `output`
- `failed` → give `error`; it holds ffmpeg's own words

**Only `output` is a finished video.** `partial_bytes` is an un-finalised file
that will not play — never present it as a result.

Do not poll in a loop. Check when the user asks, or once after roughly the
estimated time.

## Step 7: Present

- where the file is, and how long it runs
- the voice used, so the next one can match
- the encoder used, if it is worth knowing
- what it cost: **nothing** — edge-tts and ffmpeg are both free and local

Then mention `/studio-caption` for the post text, and `/studio-outcome` for
recording how it performed.

<vision-check>
Nobody can watch a video the way `/studio-inspect` looks at a still, and pulling
frames back out to check them is not inspection — it is guessing at a moving
thing from stills.

So say plainly what was and was not checked:

> The video is rendered and the captions are timed to the narration. I haven't
> watched it — have a look before posting, particularly that the captions sit
> clear of the product.

Never claim a video passed inspection.
</vision-check>

Golaam produces files. It does not post them anywhere.
