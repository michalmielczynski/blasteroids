#!/usr/bin/env python3
"""Convert bench/shot.mjs raw framebuffer dumps (.raw + .meta.json) to PNG.

gl.readPixels returns bottom-up rows, so the image is flipped here.

  python3 bench/raw2png.py /tmp/shot.png.raw /tmp/out.png
"""
import json
import sys
from pathlib import Path

from PIL import Image


def convert(raw_path: Path, out_path: Path) -> None:
    meta_path = Path(str(raw_path) + ".meta.json")
    try:
        meta = json.loads(meta_path.read_text())
        w, h = int(meta["width"]), int(meta["height"])
    except (OSError, ValueError, KeyError, TypeError) as err:
        raise SystemExit(f"{meta_path}: cannot read frame dimensions ({err})") from err
    data = raw_path.read_bytes()
    expected = w * h * 4
    if len(data) != expected:
        raise SystemExit(f"{raw_path}: {len(data)} bytes, expected {expected} for {w}x{h}")
    img = Image.frombytes("RGBA", (w, h), data, "raw", "RGBA", w * 4, -1)  # -1 = bottom-up
    img.convert("RGB").save(out_path)
    print(f"{out_path} ({w}x{h})")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    convert(Path(sys.argv[1]), Path(sys.argv[2]))
