---
name: studio
description: Product photos and captions, end to end
---

# /studio - Product photos and captions, end to end

The front door. Takes a set of product photos and produces post-ready images
with captions, going through the same shape as the job-search `/apply` flow:
draft, review against a checklist, fix, second opinion, present.

The text after the command may name a folder, files, a platform, or nothing.

Follow these steps **in order**.

---

## Step 0: Is the shop known?

Read `{{STUDIO_DIR}}/brand/01-shop-profile.md`.

If it is missing or still contains `[SHOP_NAME]`, stop:

> I don't know your shop yet — run `/studio-setup` first. It asks about what you
> sell, who buys it, and how your feed looks, and every step after that uses the
> answers. Takes a couple of minutes and only happens once.

Keep the profile in working memory. Do not re-read it in later steps.

Then check the tools:

```bash
python {{STUDIO_DIR}}/helpers/setup.py --venv {{STUDIO_DIR}}/venv --check
```

System `python`, not `{{STUDIO_PY}}` — this check runs *before* the venv is
known to exist, so pointing it at the venv's own interpreter would fail with a
missing-file error instead of reporting "not provisioned".

Non-zero → point at `/studio-setup` and stop.

## Step 0b: Decide where the output goes — one place, every time

Every studio run writes into **one folder per product batch**, named after the
product. In a Studio project's chat (its folder is in `{{STUDIO_DIR}}/work`), the
batch goes in the project's own folder, so the project shows it (Made, the Kit
tab); anywhere else, in a `golaam-studio/` folder beside the source photos:

```
<the project's folder, or the photos' folder + golaam-studio>/
    <product-name>/
      cutout/     the product with its background removed
      scene/      generated backgrounds
      work/       composites before sizing
      final/      ← the files to post
      captions.md
```

Three rules, and they exist because the alternative is a mess:

1. **Name the folder after the product**, in kebab-case, from the filename or
   what the user calls it — `gold-square-necklace`, not `run-2` or a date. The
   user has to find these again in a month.
2. **Never write into a batch folder that already exists.** If it does, add
   `-2`, `-3` and say so. A second run must never overwrite the first, and must
   never mix new outputs among old ones.
3. **`final/` holds only files that passed inspection.** Intermediate attempts,
   rejected cut-outs and diagnostic crops stay out of it — the user should be
   able to open `final/` and post everything in it without choosing.

Delete scratch files you create while inspecting. Do not leave three abandoned
cut-out attempts behind for the user to work out.

State the folder before starting so the user knows where to look.

## Step 1: Find the photos and say what it will cost

Use the text after the command if it names a folder or files; otherwise ask. Never scan the
whole disk.

Count them, then state the plan before starting anything expensive:

- Background removal: ~1.2s per image, free, local
- Generated backgrounds: made by a picture engine, free or **paid per image**
  depending on which (`MakePicture` with `action: "list"` says)
- Everything else: free

For a large batch, say the total time and the number of API calls, and confirm.

## Step 2: Ask what these are for

Unless the text after the command already says:

1. **Where is this going?** Decides the sizes.
2. **Plain background, or a scene?**
   - plain / transparent → `/studio-clean` + `/studio-size`, free
   - a scene → `/studio-compose`, needs a key
3. **Is this the actual product being sold?** If yes, composite — never generate
   a replacement for a real product.

If they are unsure, do one photo both ways and let them look. That is one API
call and settles the question better than any description.

## Step 3: Produce

Follow `/studio-clean`, then `/studio-compose` if a scene was chosen. Use the
same recipe and `--scale` for every image in the batch — a catalogue that looks
like one shop beats forty individually pretty pictures.

## Step 4: Inspect — mandatory

Run the `/studio-inspect` flow over everything produced.

Do not skip this and do not present images that have not passed it. The whole
argument for doing this in Golaam rather than a phone app is that something
looks at the result and fixes it; skipping the check removes the only reason to
be here.

Blocking findings get fixed and re-checked, up to three attempts. After three,
say the approach is not working and suggest the alternative — usually composite
instead of generate, or a better cut-out model.

<vision-check>
Inspection is entirely visual, so establish first whether it can happen at all.

If images come back as `[image omitted]`, do the mechanical work and say plainly
what was not done:

> Your current model can't see images, so the photos were cleaned and sized but
> nothing checked them. Have a look before posting — or switch to a vision model
> (`/model`, or `/provider`) and run `/studio-inspect` on the output folder.

Never report images as passing inspection when no inspection happened.
</vision-check>

## Step 5: Size

`/studio-size` with the presets for wherever this is going. Ask before adding
sizes they did not request; every extra preset is another file to sort through.

## Step 6: Captions

Follow `/studio-caption`. It reads the same shop profile, so the voice matches
what the images look like.

## Step 7: Present

Report:

- where the files are, and how many
- which recipe and settings were used, so the next batch can match
- what the inspection found and fixed
- what the reviewer suggested that you did not apply
- what it cost, if anything was generated

Then save what is in `final/` with the `ReadyToPost` tool (several products at
once, as one album: one kit with every file), so the person can open Ready to
post, copy the words and send the files to their phone. Show the finished
pictures in your answer as Markdown pictures (`![what it is](path)`).

Then mention `/studio-outcome` — recording how a post actually performed is what
makes the next one better, and nobody does it unless prompted.

Golaam produces files. It does not post them anywhere.
