---
name: studio-compose
description: Put the real product into a generated scene
---

# /studio-compose - Put the real product into a generated scene

The default way to make a product image, and the reason is fidelity: a generated
"silver ring on marble" is *a* ring, not *this* ring. Buyers who receive
something that does not match the photo ask for refunds. Compositing keeps the
actual photographed product and invents only the setting.

Use `/studio-generate` instead when the product does not need to be exact — a
banner, a lifestyle mood shot, a seasonal graphic.

The text after the command: product photos or a folder, optionally a scene name or description.

Follow these steps **in order**.

---

## Step 1: Load the shop

Read, and keep in working memory for the whole run:

- `{{STUDIO_DIR}}/brand/01-shop-profile.md` — look, rules, claims
- `{{STUDIO_DIR}}/brand/02-visual-style.md` — scene recipes, prompt scaffold, negative prompt

If `01-shop-profile.md` still holds `[SHOP_NAME]`, stop and say to run
`/studio-setup` first. Everything below depends on knowing the shop, and
guessing produces images that look like nobody's brand.

## Step 2: Check the cost, before spending anything

Backgrounds are made by a picture engine, and some engines **cost money per
image**.

Call the `MakePicture` tool with `action: "list"`. It says which engines are
connected, which are free, and which one this run will use.

If none is connected, say so, relay what the list says each engine needs (free
ones first), and offer the free path instead:

> Without a picture engine I can still cut the product out and size it for
> posting, just on a plain background.

Then either stop, or continue with `/studio-clean` + `/studio-size` if they want
the free path.

If one *is* connected, say which, and whether it is free. Say how many images
will be generated and confirm before generating a batch. One background can
serve a whole catalogue — ask whether they want one shared scene or one per
product, because the difference is a single call versus forty.

## Step 3: Cut the product out

The product must be a transparent cut-out, or its old background comes along.

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/clean.py <files-or-folder> --out <batch>/cutout
```

`<batch>` is this product's own folder — see `/studio`'s output layout. Do not
write to a shared scratch path: the next product would overwrite this one's
cut-outs, and a user re-running a week later would find someone else's files.

Use `--model birefnet-general` for fine detail — chains, lace, thin straps. It
is slower and much better at exactly the parts a cut-out usually loses.

## Step 4: Build the scene prompt

Pick a recipe from `02-visual-style.md` that suits the product and the shop, or
write one in the same shape if the user described something specific.

Fill the prompt scaffold from that file. Rules:

- **Describe a surface and a setting, not the product.** The product is being
  composited in; a background that also contains a ring gives you two rings.
  Ask for "an empty marble surface with soft window light", never "a ring on
  marble".
- **Respect the shop's rules.** Nothing from the profile's "never show" list.
- **Use the file's negative prompt** verbatim, plus anything product-specific.
- **Match the aspect** to where it is going — square for feed, 9:16 for stories.

Call `MakePicture` with the scene as `prompt`, the negatives as `avoid`, the
`shape` that matches where it is going, and `save_to` `<batch>/scene/scene.png`.

## Step 5: Composite

```bash
{{STUDIO_PY}} {{STUDIO_DIR}}/helpers/compose.py --product <cut.png> --background <scene.png> --out <final.png> --anchor lower --size 1080x1080
```

- `--scale` sets the product's longest side as a fraction of the frame.
  0.55 is a sensible default; 0.4 for a spacious, premium feel; 0.7 when the
  detail matters more than the setting.
- `--anchor lower` reads as sitting on a surface. `center` suits a flat-lay.
- `--shadow soft` is on by default and derives from the product's own outline,
  so holes stay open. `--shadow none` only for a genuine flat-lay from directly
  above, where there would be no visible contact shadow.

Keep `--scale` and the recipe **the same across a batch**. Consistency across a
catalogue matters more than any single image.

## Step 6: Inspect — do not skip this

Run the `/studio-inspect` flow over the composites before showing them.

The failures that matter here are S2 (floating product), S4 (lighting mismatch
between product and background) and B5 (cut-out ate part of the product). All
three are invisible in the JSON output of the steps above and obvious the moment
you look at the image.

<vision-check>
Read one of the composites.

If it comes back as `[image omitted]`, the inspection cannot happen. Say so:

> I've built the composites, but I can't see images with your current model, so
> I can't check whether the product sits properly or the lighting matches.
> Please look at them — or switch to a model that can read images (`/model`,
> or `/provider`) and
> run `/studio-inspect` to have me check them.

Do not present a composite you have not looked at, and never imply you checked.
</vision-check>

## Step 7: Size and report

Hand off to `/studio-size` for the platform versions.

Report where the files are, which recipe was used, and how many API calls were
spent. The last one matters — this is the part of studio that costs money, and a
user who does not know what they spent cannot decide whether it was worth it.
