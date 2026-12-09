"""Crop the first-party skill covers from the model-generated atlas (Pillow)."""

from io import BytesIO
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "assets/skill-guide-cover-atlas.webp"
OUTPUT = ROOT / "web/public/skill-guide-covers"
WIDTH, HEIGHT = 640, 360
MAX_BYTES = 48 * 1024
SKILLS = (
    "product-image-preflight",
    "social-cover-design",
    "visual-reference-brief",
    "commercial-shot-plan",
)


def render():
    covers = {}
    with Image.open(SOURCE) as atlas:
        if atlas.size != (2 * WIDTH, 2 * HEIGHT):
            raise SystemExit(f"Expected a {2 * WIDTH}×{2 * HEIGHT} atlas, got {atlas.size}")
        for index, name in enumerate(SKILLS):
            x, y = WIDTH * (index % 2), HEIGHT * (index // 2)
            panel = atlas.crop((x, y, x + WIDTH, y + HEIGHT))
            buffer = BytesIO()
            panel.save(buffer, "WEBP", quality=82, method=6)
            data = buffer.getvalue()
            if len(data) > MAX_BYTES:
                raise SystemExit(f"{name}: {len(data)} bytes exceeds the {MAX_BYTES}-byte cover budget")
            covers[name] = data

    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, data in covers.items():
        (OUTPUT / f"{name}.webp").write_bytes(data)
        print(f"{name}: {len(data):,} bytes")


if __name__ == "__main__":
    render()
