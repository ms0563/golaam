---
name: studio-size
description: Resize images for the platforms they are going to
---

# /studio-size - Resize images for the platforms they are going to

The text after the command may name files, a folder, a platform, or nothing (then ask where
the images are going).

---

## Run it

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/size.py <files-or-folder> --out <dir> --preset instagram-square
```

`--preset` repeats, so produce every size in one pass:

```bash
--preset instagram-square --preset instagram-story --preset facebook-post
```

For a size not in the table, use `--size 1200x628`.
`{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/size.py --list` prints all presets.

## Which preset

| Preset | Size | For |
|---|---|---|
| `instagram-portrait` | 1080×1350 | Instagram feed — takes the most screen space |
| `instagram-square` | 1080×1080 | Instagram / Facebook feed, safest default |
| `instagram-story` | 1080×1920 | Stories, reels covers, TikTok, WhatsApp status |
| `facebook-post` | 1200×630 | Facebook link posts |
| `pinterest` | 1000×1500 | Pinterest pins |
| `etsy` | 2000×2000 | Etsy listings |
| `shopify` | 2048×2048 | Shopify products |
| `amazon` | 2000×2000 | Amazon — also needs a white background |
| `youtube-thumb` | 1280×720 | Video thumbnails |

If the user does not know, `instagram-portrait` plus `instagram-story` covers
most of what a small shop posts.

## Pad or crop

The default **pads**: the image is scaled to fit and centred, so the whole
product survives. The padding colour is sampled from the image's own edges, so
it usually disappears into the backdrop.

A transparent cut-out stays transparent — padding does not fill it in.

Use `--fit cover` to fill the frame instead, accepting that the edges get cut.
Reasonable for a story background, wrong for a product shot.

Override the pad colour with `--bg white`, `--bg "#f5f5f5"`, or
`--bg transparent`.

Images are never scaled up past their own resolution: enlarging a small photo to
2000px makes it softer, not better. If the user needs a large listing image from
a small original, tell them to re-shoot rather than upscale.

## After it runs

<vision-check>
Read one output.

If you can see it, check the product is centred, nothing important is clipped,
and the padding is not an obvious mismatched band.

If you cannot, say so:

> I can't see images with your current model, so please check one of the
> resized files yourself — or switch to a vision model and run this again.
</vision-check>

Report the directory and the count. Files are named
`<original>__<preset>.<ext>` so several sizes of one product stay together.
