---
name: studio-clean
description: Remove backgrounds from product photos
---

# /studio-clean - Remove backgrounds from product photos

The text after the command may name files, a folder, or nothing (then ask).

---

## Run it

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/clean.py <files-or-folder> --out <dir>
```

A folder argument processes every image inside it. Say how many were found and
roughly how long it will take (~1.2s each) before starting a large batch.

If the helper reports that dependencies are missing, tell them to run
`/studio-setup`.

## Choosing a model

Default is `u2net`. Change it with `--model` when the default disappoints:

| Model | Use for |
|---|---|
| `u2net` | general products — the default |
| `birefnet-general` | fine detail: chains, lace, mesh, hair. Slower, better edges |
| `birefnet-portrait` | a person wearing or holding the product |
| `isnet-general-use` | fastest; weaker on transparency and thin structures |

Each model downloads once on first use. Switching models costs another download.

## Transparent or solid?

By default the output is a transparent PNG. Add `--bg` for a solid backdrop:

```bash
--bg white          # Amazon requires white; most marketplaces prefer it
--bg "#f5f5f5"      # soft grey, common for catalogues
```

With `--bg` the output is JPEG, which is smaller but cannot hold transparency.
Keep the transparent PNGs if the images will be composited or resized later —
`/studio-size` preserves transparency through a resize.

## After it runs

<vision-check>
Read one or two results.

If you can see them, check the cut is clean: no missing handle, strap, or
shadow the product depends on; no halo of leftover background. Thin or shiny
objects are where `u2net` usually fails — retry those with
`--model birefnet-general`.

If images come back as `[image omitted]`, tell the user:

> I can't see images with your current model, so I can't check these cut-outs.
> Have a look at the files — especially anything thin or reflective — or switch
> to a model that can read images (`/model`, or `/provider`) and run
> `/studio-clean` again.

Do not describe an image you could not see.
</vision-check>

Report the output directory, the count, and any failures. A failed file does not
stop the batch — the others still finish.
