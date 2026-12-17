---
framework_version: 1.0.0
---

# Visual Style

<!-- Populated by /studio-setup, refined by /studio-outcome. -->
<!-- This is what turns a shop description into an actual image prompt. -->

## Scene recipes

Reusable descriptions of settings this shop's products belong in. The generator
combines one of these with the product to build a prompt, so they should read
like a description of a photograph, not a mood.

Write each as: surface, background, lighting, props, camera angle.

| Name | Recipe |
|---|---|
| `studio-clean` | [product] on a seamless [COLOUR] backdrop, soft even lighting, no props, straight-on eye-level, shallow depth of field |
| `marble-luxe` | [product] on white marble, soft window light from the left, one dried stem beside it, 45-degree angle |
| `linen-warm` | [product] on cream linen, warm afternoon light, gentle shadows, slightly overhead |
| `outdoor-natural` | [product] on weathered wood outdoors, dappled daylight, greenery blurred behind, close three-quarter view |

Add, delete and rewrite these freely. Four is a starting point, not a limit.

Name a mid tone, not an extreme. "Near-black" and "pure white" both generate
backdrops with no tonal range, and a product photographed against one either
vanishes into it or floats on it — measured: a "seamless near-black backdrop"
came back almost uniformly black, correct in structure and useless in practice.
A backdrop has to be separable from both the product and its shadow, so reach
for charcoal-grey or warm off-white and let the lighting carry the mood.

## Prompt scaffold

The sentence pattern that has worked for this shop. Keep it — consistency across
a catalogue matters more than any single striking image.

```
[PRODUCT DESCRIPTION], [SCENE RECIPE], [LIGHTING], photographed for [PLATFORM],
[ASPECT], product in sharp focus, realistic scale, no text, no watermark
```

## Negative prompt

What must never appear. Prepended to every generation request that supports it.

```
text, watermark, logo, extra fingers, distorted product, blurry product,
plastic-looking, oversaturated, cluttered background, multiple products
```

## What works for this shop

<!-- /studio-outcome appends here. Leave it empty until there is real evidence. -->
<!-- Each entry: what was posted, which recipe, what happened. -->

| Date | Product | Recipe | Result | Keep? |
|---|---|---|---|---|

## What does not work

<!-- Same, for the failures. This is the more valuable table. -->

| Date | What was tried | Why it failed |
|---|---|---|
