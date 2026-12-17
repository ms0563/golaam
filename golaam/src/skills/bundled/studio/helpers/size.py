"""Resize product images to platform sizes, without distorting them.

Every platform crops differently, and getting it wrong is the most common
self-inflicted problem in shop photography: a 4:5 portrait posted to a square
feed loses the top and bottom of the product. So this pads rather than crops by
default — the whole product survives, on a background that matches the image's
own edges.

`--fit cover` is available for cases where filling the frame matters more than
keeping every edge (story backgrounds, banners).

Sizes are the current published specs. They move occasionally, which is why they
are a table here rather than scattered through the prompts.

Usage:
    python size.py IMAGE [IMAGE ...] --out DIR --preset instagram-square
    python size.py IMAGE --out DIR --size 1080x1350 [--fit cover] [--bg white]
    python size.py --list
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


SUPPORTED = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"}

# name -> (width, height, human description)
PRESETS: dict[str, tuple[int, int, str]] = {
    "instagram-square": (1080, 1080, "Instagram / Facebook feed, 1:1"),
    "instagram-portrait": (1080, 1350, "Instagram feed portrait, 4:5 — largest feed footprint"),
    "instagram-story": (1080, 1920, "Instagram / Facebook story and reel cover, 9:16"),
    "facebook-post": (1200, 630, "Facebook link post, 1.91:1"),
    "facebook-cover": (1640, 856, "Facebook page cover"),
    "tiktok": (1080, 1920, "TikTok, 9:16"),
    "youtube-thumb": (1280, 720, "YouTube thumbnail, 16:9"),
    "pinterest": (1000, 1500, "Pinterest pin, 2:3"),
    "etsy": (2000, 2000, "Etsy listing, square, high resolution"),
    "shopify": (2048, 2048, "Shopify product, square"),
    "amazon": (2000, 2000, "Amazon main image, square — needs a white background"),
    "whatsapp-status": (1080, 1920, "WhatsApp status, 9:16"),
}


def fail(message: str) -> None:
    print(json.dumps({"ok": False, "error": message}))
    sys.exit(1)


def parse_bg(value: str):
    """Colour for padding. 'auto' samples the image's own corners."""
    if value == "auto":
        return "auto"
    named = {"white": (255, 255, 255), "black": (0, 0, 0), "grey": (240, 240, 240),
             "gray": (240, 240, 240), "transparent": None}
    v = value.strip().lower()
    if v in named:
        return named[v]
    if v.startswith("#"):
        h = v[1:]
        if len(h) == 3:
            h = "".join(c * 2 for c in h)
        if len(h) != 6:
            fail(f"--bg '{value}' is not a valid hex colour")
        return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))
    if "," in v:
        parts = [p.strip() for p in v.split(",")]
        if len(parts) == 3 and all(p.isdigit() for p in parts):
            return tuple(int(p) for p in parts)
    fail(f"--bg '{value}' not understood")


def is_cutout(im) -> bool:
    """True when the image carries real transparency.

    The clean → size pipeline is the common path, so this case decides the
    default: padding a cut-out with a sampled colour would fill the frame with
    whatever the transparent corners convert to (black), which is exactly the
    background the user just paid 1.2s an image to remove.
    """
    if im.mode not in ("RGBA", "LA", "P"):
        return False
    alpha = im.convert("RGBA").getchannel("A")
    return alpha.getextrema()[0] < 250


def sample_edge_colour(im) -> tuple[int, int, int]:
    """Average the four corners — a decent guess at 'what colour is this backdrop'.

    Only meaningful for images that still have a background; callers must check
    is_cutout() first, since a transparent corner converts to black here.
    """
    rgb = im.convert("RGB")
    w, h = rgb.size
    pts = [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]
    px = [rgb.getpixel(p) for p in pts]
    return tuple(sum(c[i] for c in px) // len(px) for i in range(3))


def main() -> None:
    ap = argparse.ArgumentParser(description="Resize images to platform sizes.")
    ap.add_argument("images", nargs="*", help="image files, or directories to scan")
    ap.add_argument("--out", help="output directory")
    ap.add_argument("--preset", action="append", help="platform preset (repeatable)")
    ap.add_argument("--size", action="append", help="explicit WIDTHxHEIGHT (repeatable)")
    ap.add_argument("--fit", choices=["pad", "cover"], default="pad",
                    help="pad keeps the whole product (default); cover fills the frame")
    ap.add_argument("--bg", default="auto",
                    help="padding colour: auto (sample edges), white, #hex, R,G,B, transparent")
    ap.add_argument("--list", action="store_true", help="list presets and exit")
    args = ap.parse_args()
    # Web-UI defaults for anything not passed explicitly. See prefs.py.
    applied_prefs = prefs.apply(args, {"fit": "fit"}, ap)

    if args.list:
        print(json.dumps(
            {"ok": True, "presets": {k: {"width": w, "height": h, "note": n}
                                     for k, (w, h, n) in PRESETS.items()}},
            indent=2))
        return

    if not args.images or not args.out:
        fail("images and --out are required (or pass --list)")

    try:
        from PIL import Image
    except ImportError as exc:
        fail(f"studio dependencies are not installed ({exc}). Run /studio-setup.")

    targets: list[tuple[str, int, int]] = []
    for name in args.preset or []:
        if name not in PRESETS:
            fail(f"unknown preset '{name}' — run with --list to see them")
        w, h, _ = PRESETS[name]
        targets.append((name, w, h))
    for raw in args.size or []:
        try:
            w, h = (int(x) for x in raw.lower().split("x"))
        except ValueError:
            fail(f"--size '{raw}' is not WIDTHxHEIGHT")
        targets.append((f"{w}x{h}", w, h))
    if not targets:
        fail("give at least one --preset or --size")

    paths: list[Path] = []
    for raw in args.images:
        p = Path(raw).expanduser()
        if p.is_dir():
            paths.extend(sorted(c for c in p.iterdir() if c.suffix.lower() in SUPPORTED))
        elif p.suffix.lower() in SUPPORTED:
            paths.append(p)
        else:
            fail(f"no such image: {p}")
    if not paths:
        fail("no images found")

    out_dir = Path(args.out).expanduser()
    out_dir.mkdir(parents=True, exist_ok=True)
    bg_spec = parse_bg(args.bg)

    results = []
    for src in paths:
        for label, tw, th in targets:
            try:
                with Image.open(src) as im:
                    im = im.convert("RGBA")
                    if args.fit == "cover":
                        # Scale to cover, then centre-crop the overflow.
                        scale = max(tw / im.width, th / im.height)
                        new = im.resize((max(1, round(im.width * scale)),
                                         max(1, round(im.height * scale))),
                                        Image.LANCZOS)
                        left = (new.width - tw) // 2
                        top = (new.height - th) // 2
                        canvas = new.crop((left, top, left + tw, top + th))
                    else:
                        # Scale to fit inside, then centre on a plate. Never
                        # upscales past the target — enlarging a small photo to
                        # 2000px makes it look worse, not bigger.
                        scale = min(tw / im.width, th / im.height)
                        nw = max(1, round(im.width * scale))
                        nh = max(1, round(im.height * scale))
                        new = im.resize((nw, nh), Image.LANCZOS)
                        if bg_spec == "auto":
                            # A cut-out keeps its transparency: sampling its
                            # corners would fill the pad with black and undo the
                            # background removal that produced it.
                            fill = (0, 0, 0, 0) if is_cutout(im) else sample_edge_colour(im) + (255,)
                        elif bg_spec is None:
                            fill = (0, 0, 0, 0)
                        else:
                            fill = tuple(bg_spec) + (255,)
                        canvas = Image.new("RGBA", (tw, th), fill)
                        canvas.alpha_composite(new, ((tw - nw) // 2, (th - nh) // 2))

                    # JPEG cannot hold alpha; PNG keeps it. Choose by whether
                    # the result actually has transparency to preserve.
                    has_alpha = canvas.getchannel("A").getextrema()[0] < 255
                    if has_alpha:
                        target = out_dir / f"{src.stem}__{label}.png"
                        canvas.save(target)
                    else:
                        target = out_dir / f"{src.stem}__{label}.jpg"
                        canvas.convert("RGB").save(target, quality=92)
                results.append({"input": str(src), "preset": label,
                                "output": str(target), "ok": True})
            except Exception as exc:  # noqa: BLE001
                results.append({"input": str(src), "preset": label,
                                "ok": False, "error": str(exc)})

    ok = sum(1 for r in results if r["ok"])
    print(json.dumps({"ok": True, "written": ok, "failed": len(results) - ok,
                      "results": results}, indent=2))


if __name__ == "__main__":
    main()
