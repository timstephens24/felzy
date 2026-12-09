#!/usr/bin/env python3
"""Generate Android density variants from the approved Felzy Beta artwork."""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MAIN = ROOT / "android/app/src/main/res"
OUTPUT = ROOT / "android/app/src/betaBrand/res"


def save(image: Image.Image, relative: Path) -> None:
    target = OUTPUT / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    image.save(target)


def launcher_layer(icon: Image.Image, size: int, mark_size: int) -> Image.Image:
    # Center the visible artwork, including the Beta badge, inside the launcher mask.
    left, top, right, bottom = icon.convert("L").point(lambda value: 255 if value > 30 else 0).getbbox()
    x = round(size / 2 - (left + right) / 2 * mark_size / icon.width)
    y = round(size / 2 - (top + bottom) / 2 * mark_size / icon.height)
    layer = Image.new("RGBA", (size, size), "black")
    layer.alpha_composite(icon.resize((mark_size, mark_size), Image.Resampling.LANCZOS), (x, y))
    return layer


def main() -> None:
    icon = Image.open(ROOT / "assets/branding/felzy-beta-app-icon.png").convert("RGBA")
    banner = Image.open(ROOT / "assets/branding/felzy-beta-tv-banner.png").convert("RGB")
    for density, scale in [("mdpi", 1), ("hdpi", 1.5), ("xhdpi", 2), ("xxhdpi", 3), ("xxxhdpi", 4)]:
        legacy_size = Image.open(MAIN / f"mipmap-{density}/ic_launcher.png").size
        legacy = launcher_layer(icon, legacy_size[0], round(legacy_size[0] * 0.9))
        save(legacy, Path(f"mipmap-{density}/ic_launcher.png"))
        save(legacy, Path(f"mipmap-{density}/ic_launcher_round.png"))
        size = round(108 * scale)
        foreground = Image.new("RGBA", (size, size), "black")
        # Adaptive launchers can crop the 108 dp layer to a 66 dp safe zone.
        foreground = launcher_layer(icon, size, round(64 * scale))
        mask = foreground.convert("L").point(lambda value: 255 if value > 30 else 0)
        monochrome = Image.new("RGBA", foreground.size, "white")
        monochrome.putalpha(mask)
        for directory, name, image in [
            ("drawable", "felzy_foreground", foreground), ("drawable", "felzy_monochrome", monochrome),
            ("mipmap", "ic_launcher_foreground", foreground), ("mipmap", "ic_launcher_monochrome", monochrome),
        ]:
            save(image, Path(f"{directory}-{density}/{name}.png"))
        old_banner = MAIN / f"drawable-{density}/banner.png"
        if old_banner.exists():
            save(banner.resize(Image.open(old_banner).size, Image.Resampling.LANCZOS), Path(f"drawable-{density}/banner.png"))


if __name__ == "__main__":
    main()
