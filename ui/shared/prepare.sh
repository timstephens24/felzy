#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p portable/generated
ffmpeg -nostdin -loglevel error -f lavfi -i testsrc2=size=640x360:rate=24 \
    -frames:v 288 -pix_fmt yuv420p -c:v libx264 -threads 4 -preset fast -crf 24 \
    -y portable/generated/sample.mp4
