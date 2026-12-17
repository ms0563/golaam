---
name: studio-generate
description: Generate a whole image from a description
---

# /studio-generate - Generate a whole image from a description

For images where the product does not need to be exact: banners, seasonal
graphics, lifestyle mood shots, background plates.

**For an actual product photo, use `/studio-compose` instead.** A generated
version of a product is never quite the product, and a buyer who receives
something that does not match the picture asks for a refund. That is not a
stylistic preference, it is the difference between a sale and a complaint.

The text after the command: what to make, and optionally where it is going.

---

## Step 1: Load the shop

Read and keep in working memory:

- `{{STUDIO_DIR}}/brand/01-shop-profile.md`
- `{{STUDIO_DIR}}/brand/02-visual-style.md`

Stop and point at `/studio-setup` if the profile is still unpopulated.

## Step 2: Say what it costs

Call the `MakePicture` tool with `action: "list"`. It reports which picture
engines are connected, which are free, and which one this run will use: the
user's choice in Studio settings, or Auto, which takes a free engine first.

Nothing connected → relay what the list says each engine needs, free ones
first, and stop. Do not pretend a local fallback exists; there is not one.

Say which engine will run and whether it is free. If it is paid, state how many
images will be generated and confirm before spending on a batch.

## Step 3: Check this should be generated at all

Ask yourself, and the user if it is unclear:

- Is a real product meant to be recognisable in this? → `/studio-compose`
- Does it need text on it? → generation mangles text; make the plate here and
  add words in a real tool
- Does it imply a claim the shop cannot make — a hallmark, packaging, a
  certification? → change the concept

## Step 4: Write the prompt

Use the scaffold in `02-visual-style.md`. Concrete beats evocative: name the
surface, the light direction, the props, the camera angle. "Warm minimal vibes"
produces mush; "cream linen, soft window light from the left, one dried stem,
shot slightly from above" produces an image.

Pass the file's negative prompt as `avoid`, plus `text, watermark`. Some
engines cannot leave things out; the result says so, and then the prompt itself
has to describe a scene with nothing extra in it.

Call `MakePicture` with the prompt, `avoid`, the `shape` the destination needs
(`square` for a feed, `tall` for stories, `wide` for banners), `count: 2`, and
`save_to` a file in this job's folder.

`count: 2` is usually the right call for a first attempt: two options cost
little more than one and save a full round trip when the first is wrong.

## Step 5: Inspect

Run the `/studio-inspect` flow. For generated images the blocking failures are
B3 (mangled text), B4 (extra or missing parts), B7 (implied claim) and B8
(violates a shop rule).

Regenerate rather than accepting a blocking failure. After three attempts, stop
and say the concept is not generating reliably — that is usually a sign it
should be a composite instead.

<vision-check>
Read each generated image before accepting it.

If images come back as `[image omitted]`, stop and say so:

> I can't see images with your current model, so I can't tell whether what came
> back is usable — generated images fail in ways only looking catches, like
> mangled text or a product with three clasps. Switch to a vision model
> (`/model`, or `/provider`) before generating, or check the files yourself.

Generation without inspection wastes money on images nobody verified. Never
describe a generated image you did not receive.
</vision-check>

## Step 6: Report

Say which engine and model were used, how many images were generated, what they
cost if the engine is paid, and what was rejected before you arrived at the
final one. Then hand off to `/studio-size`.
