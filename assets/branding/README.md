# Felzy Android artwork

Orange and amber layered F, with a play-shaped space between the layers.

- `felzy-app-icon.png`: approved square launcher master.
- `felzy-logo.png`: approved horizontal logo master.
- `felzy-mark.png`: transparent mark for Flutter, adaptive launcher and splash.
- `felzy-tv-banner.png`: 1280x720 landscape master for Android TV / Fire TV.

The approved masters and their generation prompts are retained in `concepts/`.
The transparent mark was made with the built-in image generator using this prompt:

> Edit the supplied approved Felzy icon. Remove ONLY the dark charcoal background to genuine transparency. Preserve exactly the existing orange and amber layered F symbol, geometry, colors and edges. No redesign, no added text. Keep the symbol centered in the same square canvas and its size and position unchanged. Transparent PNG for Android adaptive foreground and splash.

Regenerate density-specific PNGs on Windows with:

```powershell
./scripts/codegen/generate_felzy_android_icons.ps1
```

This script performs sizing and monochrome-alpha conversion only. Launcher icons
are supplied at 80dp for Android TV as well as phones. The adaptive foreground has
extra mask-safe padding. TV banners include the Felzy name and use a 16:9 ratio,
including the 320x180 xhdpi resource. Android 12+ uses the adaptive mark for its
system splash; earlier Android uses the centered launch drawable. Flutter startup,
sign-in and About screens use the transparent mark.

Upstream alternate Android icon resources have been removed. Existing alias IDs
remain as compatibility entries pointing at the new artwork; Android's alternate
icon picker is disabled. Unchanged upstream artwork elsewhere in the repository
is retained as source for platforms this fork does not distribute.
