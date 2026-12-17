"""Remove backgrounds from product photos.

Wraps rembg, which runs a local ONNX model — no API key, no network after the
first run, and the images never leave the machine. That last point is the reason
this is a local tool rather than a hosted call: a shop's unreleased product
photos are exactly the kind of thing people do not want uploaded.

Model choice is the only real decision here, and it is deliberately exposed
rather than guessed:

    u2net              general default, good on objects
    birefnet-general   higher quality, slower, better edges on fine detail
    birefnet-portrait  people — a model wearing the product
    isnet-general-use  fast, weaker on hair and transparency

The first run of any model downloads it (~176MB for u2net) to ~/.u2net/ and
every run after is offline. Cost is roughly 1.2s per image once loaded, so the
session is created once and reused across a batch rather than per file.

Usage:
    python clean.py IMAGE [IMAGE ...] --out DIR [--model NAME] [--bg COLOR]

    --bg  composite onto a solid colour instead of leaving transparency.
          Accepts "white", "#ffffff" or "255,255,255". Marketplaces that reject
          alpha (and printers) need this; social posts usually do not.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

SUPPORTED = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"}


def fail(message: str) -> None:
    """Exit with a machine-readable error.

    The model reads stdout, so a failure has to be as parseable as a success —
    otherwise a missing dependency surfaces as a stack trace it has to interpret.
    """
    print(json.dumps({"ok": False, "error": message}))
    sys.exit(1)


def parse_bg(value: str) -> tuple[int, int, int, int]:
    """Parse a background colour into RGBA."""
    named = {
        "white": (255, 255, 255),
        "black": (0, 0, 0),
        "grey": (240, 240, 240),
        "gray": (240, 240, 240),
    }
    v = value.strip().lower()
    if v in named:
        r, g, b = named[v]
    elif v.startswith("#"):
        h = v[1:]
        if len(h) == 3:
            h = "".join(c * 2 for c in h)
        if len(h) != 6:
            fail(f"--bg '{value}' is not a valid hex colour")
        r, g, b = (int(h[i : i + 2], 16) for i in (0, 2, 4))
    elif "," in v:
        parts = [p.strip() for p in v.split(",")]
        if len(parts) != 3 or not all(p.isdigit() for p in parts):
            fail(f"--bg '{value}' is not 'R,G,B'")
        r, g, b = (int(p) for p in parts)
    else:
        fail(f"--bg '{value}' not understood — use a name, #hex or R,G,B")
    return (r, g, b, 255)


def main() -> None:
    ap = argparse.ArgumentParser(description="Remove backgrounds from product photos.")
    ap.add_argument("images", nargs="+", help="image files, or directories to scan")
    ap.add_argument("--out", required=True, help="output directory")
    ap.add_argument("--model", default="u2net", help="rembg model name")
    ap.add_argument("--bg", default=None, help="composite onto this colour instead of transparency")
    args = ap.parse_args()

    try:
        from rembg import new_session, remove
        from PIL import Image
    except ImportError as exc:
        fail(
            f"studio dependencies are not installed ({exc}). "
            "Run /studio-setup to provision them."
        )

    # Accept directories as well as files: "clean everything in this folder" is
    # the common case, and making the model expand the glob itself wastes a turn.
    paths: list[Path] = []
    for raw in args.images:
        p = Path(raw).expanduser()
        if p.is_dir():
            paths.extend(sorted(c for c in p.iterdir() if c.suffix.lower() in SUPPORTED))
        elif p.suffix.lower() in SUPPORTED:
            paths.append(p)
        elif p.exists():
            # Named explicitly but unsupported — worth saying, since silently
            # skipping a file the user asked for looks like a bug.
            print(json.dumps({"ok": False, "error": f"unsupported file type: {p}"}))
            sys.exit(1)
        else:
            fail(f"no such file or directory: {p}")

    if not paths:
        fail("no images found")

    out_dir = Path(args.out).expanduser()
    out_dir.mkdir(parents=True, exist_ok=True)
    bg = parse_bg(args.bg) if args.bg else None

    # One session for the whole batch: loading the model is ~1.6s and per-image
    # work is ~1.2s, so recreating it per file would more than double a batch.
    try:
        session = new_session(args.model)
    except Exception as exc:  # noqa: BLE001 - surfaced as JSON, not a trace
        fail(f"could not load model '{args.model}': {exc}")

    results = []
    started = time.time()
    for src in paths:
        try:
            with Image.open(src) as im:
                cut = remove(im.convert("RGBA"), session=session)
            if bg:
                plate = Image.new("RGBA", cut.size, bg)
                plate.alpha_composite(cut)
                cut = plate.convert("RGB")
                target = out_dir / f"{src.stem}.jpg"
                cut.save(target, quality=95)
            else:
                target = out_dir / f"{src.stem}.png"
                cut.save(target)
            results.append({"input": str(src), "output": str(target), "ok": True})
        except Exception as exc:  # noqa: BLE001
            # One bad file must not abandon a 40-image batch half-done.
            results.append({"input": str(src), "ok": False, "error": str(exc)})

    ok = sum(1 for r in results if r["ok"])
    print(
        json.dumps(
            {
                "ok": True,
                "model": args.model,
                "processed": ok,
                "failed": len(results) - ok,
                "seconds": round(time.time() - started, 1),
                "results": results,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
