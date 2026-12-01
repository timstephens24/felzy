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


def main() -> None:
    icon = Image.open(ROOT / "assets/branding/felzy-beta-app-icon.png").convert("RGBA")
    banner = Image.open(ROOT / "assets/branding/felzy-beta-tv-banner.png").convert("RGB")
    for density, scale in [("mdpi", 1), ("hdpi", 1.5), ("xhdpi", 2), ("xxhdpi", 3), ("xxxhdpi", 4)]:
        legacy_size = Image.open(MAIN / f"mipmap-{density}/ic_launcher.png").size
        legacy = icon.resize(legacy_size, Image.Resampling.LANCZOS)
        save(legacy, Path(f"mipmap-{density}/ic_launcher.png"))
        save(legacy, Path(f"mipmap-{density}/ic_launcher_round.png"))
        size = round(108 * scale)
        foreground = Image.new("RGBA", (size, size), "black")
        mark_size = round(72 * scale)
        inset = (size - mark_size) // 2
        foreground.alpha_composite(icon.resize((mark_size, mark_size), Image.Resampling.LANCZOS), (inset, inset))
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
