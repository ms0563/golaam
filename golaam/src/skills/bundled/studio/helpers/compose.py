"""Place a cut-out product onto a background, so the product stays real.

The reason composite beats pure generation for a shop: a generated "silver ring
on marble" is *a* ring, not *her* ring. Buyers who receive something that does
not match the photo ask for refunds. Compositing keeps the actual photographed
product and only invents the setting around it.

Three things here matter more than they look:

  * **Contact shadow.** A cut-out dropped on a background floats, and the eye
    reads it as fake instantly even when it cannot say why. A soft ellipse under
    the product is crude but fixes most of it.

  * **Scale.** The product is placed at a fraction of the frame rather than at
    whatever pixel size it happened to be shot at, so a batch stays consistent.

  * **Edge softening.** A one-pixel feather on the alpha kills the razor edge
    that makes composites look pasted.

Usage:
    python compose.py --product cut/ring.png --background scene.png --out final.png
                      [--scale 0.55] [--anchor center|lower|upper]
                      [--shadow soft|none] [--size 1080x1080]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# Helpers are seeded side by side and run by absolute path, so the
# directory is not automatically importable.
sys.path.insert(0, str(Path(__file__).parent))
import prefs  # noqa: E402



def fail(message: str) -> None:
    print(json.dumps({"ok": False, "error": message}))
    sys.exit(1)


def main() -> None:
    ap = argparse.ArgumentParser(description="Composite a product onto a background.")
    ap.add_argument("--product", required=True, help="cut-out PNG with transparency")
    ap.add_argument("--background", required=True, help="background image")
    ap.add_argument("--out", required=True)
    ap.add_argument("--scale", type=float, default=0.55,
                    help="product's longest side as a fraction of the frame (0.1-0.95)")
    ap.add_argument("--anchor", choices=["center", "lower", "upper", "bleed-top"],
                    default="center",
                    help="lower sits the product toward the bottom, which reads as 'on a "
                    "surface'; bleed-top runs the product off the top edge, for items "
                    "that were photographed leaving the frame")
    ap.add_argument("--shadow", choices=["soft", "none"], default="soft")
    ap.add_argument(
        "--no-defringe",
        action="store_true",
        help="keep the outermost pixel of the cut-out. Only useful for products "
        "so thin that losing a pixel matters more than an edge halo",
    )
    ap.add_argument(
        "--match-exposure",
        choices=["auto", "off"],
        default="auto",
        help="lift the product toward the background's brightness so it does not "
        "read as darker than the scene it was placed in",
    )
    ap.add_argument("--size", default=None, help="output WIDTHxHEIGHT; defaults to the background's")
    args = ap.parse_args()
    # Web-UI defaults for anything not passed explicitly. See prefs.py.
    applied_prefs = prefs.apply(args, {
        "shadow": "shadow", "scale": "scale",
    }, ap)

    try:
        from PIL import Image, ImageFilter
    except ImportError as exc:
        fail(f"studio dependencies are not installed ({exc}). Run /studio-setup.")

    if not 0.1 <= args.scale <= 0.95:
        fail("--scale must be between 0.1 and 0.95")

    prod_path = Path(args.product).expanduser()
    bg_path = Path(args.background).expanduser()
    for p in (prod_path, bg_path):
        if not p.exists():
            fail(f"no such file: {p}")

    product = Image.open(prod_path).convert("RGBA")

    # A product with no transparency was never cut out, so compositing it would
    # paste a rectangle of its old background onto the new one.
    if product.getchannel("A").getextrema()[0] > 250:
        fail(
            f"{prod_path.name} has no transparency — run /studio-clean on it "
            "first, otherwise its original background comes along with it"
        )

    background = Image.open(bg_path).convert("RGBA")
    if args.size:
        try:
            w, h = (int(x) for x in args.size.lower().split("x"))
        except ValueError:
            fail(f"--size '{args.size}' is not WIDTHxHEIGHT")
        # Cover-crop the background to the target rather than stretching it.
        s = max(w / background.width, h / background.height)
        background = background.resize(
            (max(1, round(background.width * s)), max(1, round(background.height * s))),
            Image.LANCZOS,
        )
        left = (background.width - w) // 2
        top = (background.height - h) // 2
        background = background.crop((left, top, left + w, top + h))

    fw, fh = background.size

    # Does the product run off the top of its own photograph?
    #
    # A necklace shot hanging on a wall has its chain leaving the frame and no
    # clasp anywhere in the image. Cutting that out and centring it on a new
    # background lifts the cut edge into open space, where the chain appears to
    # stop dead in mid-air at full thickness — checklist B5b. No segmentation
    # model can fix it, because nothing was lost; the placement is what is wrong.
    #
    # Detected rather than left to a flag: the person compositing does not
    # necessarily know their photo has this property, and the failure is subtle
    # enough to survive a glance at the result.
    alpha_full = product.getchannel("A")
    # Scan a band, not a single row. Requiring opaque pixels in row 0 exactly
    # meant one pixel of top margin from clean.py flipped this to False and put
    # the cut edge back in mid-air — a one-pixel difference between working and
    # the bug this detects. A product that genuinely leaves the frame is still
    # near-full-width a few rows in.
    band = min(6, product.height)
    bleeds_top = any(
        sum(1 for v in alpha_full.crop((0, r, product.width, r + 1)).getdata() if v > 200)
        >= 6
        for r in range(band)
    )

    # Trim the transparent margin first: scale must apply to the product itself,
    # not to whatever padding its file happens to carry, or two photos of the
    # same ring end up different sizes.
    bbox = alpha_full.getbbox()
    if bbox:
        product = product.crop(bbox)

    if bleeds_top and args.anchor in ("center", "upper"):
        # Honour an explicit --anchor lower; otherwise keep the cut edge off the
        # canvas so the crop reads as deliberate.
        args.anchor = "bleed-top"

    target_long = args.scale * max(fw, fh)
    factor = target_long / max(product.width, product.height)
    product = product.resize(
        (max(1, round(product.width * factor)), max(1, round(product.height * factor))),
        Image.LANCZOS,
    )

    # Match the product's exposure to the scene it is being placed in.
    #
    # Compositing does not alter colour — measured, the product's pixels come
    # through a resize unchanged. What changes is the *surround*: a necklace
    # photographed against a dim wall (backdrop R148) dropped onto a bright
    # generated linen (R224) is 76 levels darker than its new environment, and
    # reads as dull bronze rather than the bright gold it is. The pixels are
    # right and the picture is wrong, which is exactly the case a per-image
    # colour grade would get wrong by guessing.
    #
    # So this matches brightness rather than colour: a single gain on value,
    # leaving hue and saturation alone. The product's own colour is preserved —
    # only how brightly it is lit changes.
    exposure_gain = 1.0
    if args.match_exposure == "auto":
        from PIL import ImageStat

        # Background luminance from a FIXED central region, not from a box
        # sized to the product.
        #
        # Sizing the probe to the product made the gain unreproducible: the same
        # necklace on the same plate measured 1.42, 1.50 and 1.57 at three
        # different scales, because each sampled a different patch of a
        # non-uniform backdrop. Across a catalogue that reintroduces the colour
        # mismatch one product at a time — every item lands at a slightly
        # different brightness, which is worse than all of them being slightly
        # off in the same direction.
        #
        # The central half is stable across products and still avoids the frame
        # edges, where a vignette or a blown-out window would skew the target.
        probe_box = background.crop(
            (fw // 4, fh // 4, fw - fw // 4, fh - fh // 4)
        ).convert("L")
        bg_lum = ImageStat.Stat(probe_box).mean[0]

        # Product luminance over opaque pixels only — the feathered rim is
        # partly background and would drag the average toward it.
        prod_gray = product.convert("L")
        mask = product.getchannel("A").point(lambda a: 255 if a >= 250 else 0)
        stat = ImageStat.Stat(prod_gray, mask)
        prod_lum = stat.mean[0] if stat.count[0] else 0.0

        if prod_lum > 4 and bg_lum > 4:
            # Aim partway, not all the way: a product exactly as bright as its
            # background disappears into it. 0.62 keeps it distinct while
            # removing the "shot in a different room" mismatch.
            target = prod_lum + (bg_lum - prod_lum) * 0.62
            # Allowed below 1.0: clamping at 1.0 meant only dark products were
            # ever corrected, so a catalogue drifted apart asymmetrically — the
            # dim shots got matched to the plate while the bright ones stayed
            # wherever they were. The floor is 0.75 because darkening much
            # beyond that is no longer an exposure match, it is a colour grade.
            exposure_gain = max(0.75, min(2.2, target / prod_lum))

            # A flat multiply crushes the highlights: at gain 2.14 on a gold
            # necklace, 17% of the product's pixels hit a clipped 255 and the
            # metal's specular detail was gone for good. Back the gain off until
            # clipping is marginal — a slightly darker product is recoverable,
            # blown highlights are not.
            if exposure_gain > 1.02:
                # Measure clipping on a fixed-size thumbnail, not on the placed
                # product. Resampling to a different output size shifts the
                # highlight distribution slightly, so the loop took a different
                # number of steps per scale and the same necklace came out at
                # 1.58, 1.50 and 1.42 on one backdrop. A catalogue built at
                # mixed scales would drift for that reason alone.
                probe = product.copy()
                probe.thumbnail((320, 320), Image.LANCZOS)
                alpha_mask = probe.getchannel("A").point(
                    lambda a: 255 if a >= 250 else 0
                )
                base = probe.convert("RGB")
                while exposure_gain > 1.02:
                    lifted = base.point(lambda v, g=exposure_gain: min(255, int(v * g)))
                    hist = lifted.convert("L").histogram(alpha_mask)
                    total = sum(hist) or 1
                    # 1%, not 2%: the thumbnail averages neighbouring pixels, so
                    # it under-reports clipping relative to the full-size output
                    # — measured 6-8% on the placed product where the probe read
                    # under 2%. The tighter threshold brings the real figure back
                    # near the intended few percent.
                    if sum(hist[252:]) / total <= 0.01:
                        break
                    exposure_gain -= 0.08

            # Applies in both directions now: > 1.02 lifts a dark product,
            # < 0.98 pulls a bright one down. The dead band around 1.0 avoids
            # rewriting every pixel for a change nobody can see.
            if exposure_gain > 1.02 or exposure_gain < 0.98:
                rgb = product.convert("RGB").point(
                    lambda v, g=exposure_gain: min(255, int(v * g))
                )
                rgb.putalpha(product.getchannel("A"))
                product = rgb

    # Drop the contaminated boundary pixel before feathering.
    #
    # A segmentation mask cuts *through* pixels that are already a blend of
    # product and old background. Those blended values stay in the RGB, so a
    # necklace photographed against a pale wall carries a ring of wall-coloured
    # pixels along its edge — on a cream backdrop that reads as a grey fringe
    # outlining the cut-out, which is one of the strongest "this is pasted"
    # signals there is. Feathering alone does not help: it makes the fringe
    # softer, not absent.
    #
    # Eroding the alpha by one pixel discards that boundary ring entirely. The
    # product loses a pixel of its own edge, which is invisible, in exchange for
    # losing the halo, which is not. MinFilter(3) takes the minimum over a 3x3
    # window, so any pixel touching transparency becomes transparent.
    alpha = product.getchannel("A")
    if not args.no_defringe:
        alpha = alpha.filter(ImageFilter.MinFilter(3))

    # Feather the alpha edge — a hard cut reads as pasted.
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.8))
    product.putalpha(alpha)

    pw, ph = product.size
    x = (fw - pw) // 2
    if args.anchor == "bleed-top":
        # Negative y: the cut edge sits above the canvas, so the product enters
        # from off-frame and the crop reads as a photographer's choice.
        #
        # The bleed must be a real distance, not a residual. An earlier version
        # clamped with `ph - int(fh * 0.55)`, which is exactly zero whenever the
        # product was scaled to 0.55 of the frame — the default — so the cut
        # edge sat flush on row 0 and the branch did nothing. It only appeared
        # to work at --scale 0.72, where the same expression happens to be
        # positive.
        #
        # Bleed a fixed fraction of the product instead, floored at enough
        # pixels to actually cross the edge, and capped so at least 70% of the
        # product stays on canvas.
        bleed = max(12, int(ph * 0.10))
        y = -min(bleed, int(ph * 0.30))
    elif args.anchor == "lower":
        y = int(fh * 0.62) - ph // 2
    elif args.anchor == "upper":
        y = int(fh * 0.38) - ph // 2
    else:
        y = (fh - ph) // 2
    if args.anchor != "bleed-top":
        y = max(0, min(y, fh - ph))

    canvas = background.copy()

    if args.shadow == "soft":
        # Derived from the product's own alpha, not a drawn ellipse.
        #
        # An ellipse spanning the product's bounding box shows through anything
        # with a hole in it — on a ring it puts a dark smudge in the middle of
        # the empty centre, which is exactly where the background should be
        # visible. Squashing the real silhouette keeps holes as holes.
        # Two layers, because one cannot do both jobs.
        #
        # The squashed-silhouette version alone measured 5-13 luminance units
        # below the surrounding fabric — while the fabric's own folds varied by
        # ~20. A shadow quieter than the noise it sits in is not a shadow, and
        # the product still read as floating (checklist S2).
        #
        #   contact  a tight, dark, barely-blurred core right under the product,
        #            which is what actually sells "this is resting on something"
        #   cast     the wide soft pool, for general grounding
        squash = 0.18
        sil_h = max(4, int(ph * squash))
        silhouette = product.getchannel("A").resize((pw, sil_h), Image.LANCZOS)

        shadow = Image.new("RGBA", (fw, fh), (0, 0, 0, 0))
        tint = Image.new("RGBA", (pw, sil_h), (0, 0, 0, 130))
        shadow.paste(tint, (x, y + ph - sil_h // 2), silhouette)
        shadow = shadow.filter(ImageFilter.GaussianBlur(max(5, sil_h // 3)))
        canvas = Image.alpha_composite(canvas, shadow)

        contact_h = max(3, int(ph * 0.06))
        contact_sil = product.getchannel("A").resize((pw, contact_h), Image.LANCZOS)
        contact = Image.new("RGBA", (fw, fh), (0, 0, 0, 0))
        contact.paste(
            Image.new("RGBA", (pw, contact_h), (0, 0, 0, 165)),
            (x, y + ph - contact_h),
            contact_sil,
        )
        contact = contact.filter(ImageFilter.GaussianBlur(max(2, contact_h // 3)))
        canvas = Image.alpha_composite(canvas, contact)

        # Both layers above sit at the product's *base*, so anything tall casts
        # nothing along its length: a necklace's 590px of chain had a measured
        # 1.0-unit drop beneath it — no shadow at all — while the pendant had
        # one. That inconsistency is a large part of what makes a composite read
        # as pasted.
        #
        # A displaced copy of the whole silhouette covers it: offset down-right,
        # heavily blurred and faint, which is what a diffuse light source
        # produces. Direction is fixed rather than derived because the scene's
        # light direction is not knowable from the plate alone, and down-right
        # matches the down-and-away convention the contact layers already use.
        drop = max(3, int(ph * 0.012))
        body = Image.new("RGBA", (fw, fh), (0, 0, 0, 0))
        body.paste(
            Image.new("RGBA", (pw, ph), (0, 0, 0, 58)),
            (x + drop, y + drop),
            product.getchannel("A"),
        )
        body = body.filter(ImageFilter.GaussianBlur(max(3, drop)))
        canvas = Image.alpha_composite(canvas, body)

    canvas.alpha_composite(product, (x, y))

    out = Path(args.out).expanduser()
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.suffix.lower() in (".jpg", ".jpeg"):
        canvas.convert("RGB").save(out, quality=94)
    else:
        canvas.save(out)

    print(json.dumps({
        "ok": True, "output": str(out), "size": [fw, fh],
        "product_size": [pw, ph], "anchor": args.anchor, "shadow": args.shadow,
        "exposure_gain": round(exposure_gain, 3),
        # Surfaced so the caller can explain the framing rather than have it
        # look like an arbitrary crop.
        "bleeds_top": bleeds_top,
    }, indent=2))


if __name__ == "__main__":
    main()
