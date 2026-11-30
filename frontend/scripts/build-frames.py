"""Encode the opening scroll-reveal frame sequence into web-sized WebP sets.

Source: the 1920x1080 PNG export in ../frames/<export>/frame_NNNNNN.png (≈560 KB each, 53 MB total).
Output: public/frames/lg/NNN.webp (1600w, desktop) and public/frames/sm/NNN.webp (960w, phones),
roughly 35 KB and 17 KB per frame. Re-run after replacing the source export:

    python scripts/build-frames.py
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE_DIRS = sorted((ROOT.parent / "frames").glob("*/"))
OUT = ROOT / "public" / "frames"
SIZES = {"lg": (1600, 80), "sm": (960, 76)}


def main() -> int:
    if not SOURCE_DIRS:
        print("No source export found in ../frames/<export>/", file=sys.stderr)
        return 1
    frames = sorted(SOURCE_DIRS[0].glob("frame_*.png"))
    if not frames:
        print(f"No frame_*.png files in {SOURCE_DIRS[0]}", file=sys.stderr)
        return 1

    for name in SIZES:
        (OUT / name).mkdir(parents=True, exist_ok=True)

    for i, path in enumerate(frames, start=1):
        with Image.open(path) as src:
            img = src.convert("RGB")
            for name, (width, quality) in SIZES.items():
                height = round(width * img.height / img.width)
                img.resize((width, height), Image.LANCZOS).save(
                    OUT / name / f"{i:03d}.webp", "WEBP", quality=quality, method=6
                )
    print(f"Encoded {len(frames)} frames into {', '.join(SIZES)} under {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
