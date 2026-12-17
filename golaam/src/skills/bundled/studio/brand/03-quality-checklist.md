---
framework_version: 1.0.0
---

# Quality Checklist

<!-- The known failure modes. /studio-inspect checks every image against these. -->
<!-- Add rows as this shop discovers its own; that is the point of the file. -->

Modelled on the layout checklist in the job-search `/apply` flow, which names
each specific failure it has seen rather than asking "does this look good" — a
generic question gets a generic answer, and the failure that actually recurs
gets missed.

## Blocking — never post with these

| # | Failure | How to spot it | Fix |
|---|---|---|---|
| B1 | **Product distorted** | the item is not the shape it really is — a bent ring, a warped bottle, wrong proportions | regenerate; for exact fidelity switch to composite mode (`/studio-compose`) |
| B2 | **Wrong product** | generated a different item than the one being sold | composite the real photo instead of generating |
| B3 | **Mangled text** | any lettering on the product or packaging is nonsense | regenerate with `no text` in the negative prompt, or composite |
| B4 | **Extra or missing parts** | two clasps, three earrings, a missing handle | regenerate; note the recipe in "what does not work" |
| B5 | **Cut-out ate the product** | a thin part is gone — chain, strap, handle, stem | **check the source first** (see below), then re-run clean with `--model birefnet-general` |
| B5b | **Cut edge floating mid-frame** | the product ends at a straight horizontal line in open background — a chain stopping in mid-air at full thickness | not a cut-out failure: the product left the frame in the original photo. Re-place it so the cut edge exits the frame, or re-shoot |
| B6 | **Halo** | a pale outline of the old background clings to the edge | re-run clean with a better model; if it persists, the source needs more contrast |
| B7 | **Claim the shop cannot make** | image implies waterproof, hallmarked, boxed — anything not in the profile's allowed claims | change the scene; never imply an unverified claim |
| B8 | **Violates a shop rule** | anything in the profile's "never show" list | regenerate within the rules |

## Serious — fix unless the user says otherwise

| # | Failure | How to spot it | Fix |
|---|---|---|---|
| S1 | **Product touches the frame edge** | no breathing room; will crop badly in feed | re-size with more padding |
| S2 | **Floating product** | no shadow or contact point, so it hangs in space | keep the original shadow, or pick a recipe with a surface |
| S3 | **Scale unreadable** | cannot tell if the ring is a ring or a bangle | add a scale prop or use a worn shot |
| S4 | **Lighting mismatch in a composite** | the product is lit from the left, the background from the right | regenerate the background with matching light direction |
| S5 | **Inconsistent with the rest of the catalogue** | this one is warm and moody, the other forty are bright and clean | use the same recipe as the others |
| S6 | **Busy background competing with the product** | eye goes to the props first | simplify the recipe |

## Minor — mention, do not block

| # | Failure | Note |
|---|---|---|
| M1 | Slightly off-centre | fine unless it reads as a mistake |
| M2 | Colour slightly shifted from the real product | flag it — buyers complain about colour more than anything else |
| M3 | Background repeats across the batch | fine for a catalogue, dull for a feed |

## Before acting on B5

A missing end is not always a cut-out failure, and re-running `clean` on a
photo that never contained the missing part wastes several minutes to produce
exactly the same image.

Check the cut-out's alpha at the frame edge. If it reaches row 0 (or the last
row / either side) **at full width**, the product ran out of the original
photograph — a necklace shot hanging on a wall has no clasp in frame, and no
model can recover what was never captured. That is **B5b**, and the fix is
placement, not segmentation.

Genuine B5 looks different: the alpha tapers to nothing *inside* the frame,
where a thin part faded into a low-contrast background.

## Shop-specific

<!-- Add rows here as this shop finds its own recurring failures. -->

| # | Failure | How to spot it | Fix |
|---|---|---|---|
