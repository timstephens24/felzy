'''Record the time between OS initialization and the first UIKit frame.'''
from pathlib import Path
import statistics
import subprocess
import sys
import xml.etree.ElementTree as ET

folder = Path(sys.argv[1])
if len(sys.argv) == 3:
    # A fresh directory keeps unrelated traces and existing tests intact.
    folder.mkdir()
    for name in ("rn1", "rn2", "rn3"):
        trace = folder / (name + ".trace")
        subprocess.run(["xcrun", "xctrace", "record", "--template", "App Launch",
                        "--device", sys.argv[2], "--time-limit", "4s", "--output", trace,
                        "--launch", "--", "com.timstephens24.felzy.tvoslab"], check=True)
        subprocess.run(["xcrun", "xctrace", "export", "--input", trace, "--xpath",
                        '/trace-toc/run[@number="1"]/data/table[@schema="life-cycle-period"]',
                        "--output", folder / (name + ".xml")], check=True)

values = []
for trial in (1, 2, 3):
    rows = ET.parse(folder / f"rn{trial}.xml").findall(".//row")
    def period(name):
        return next(row for row in rows if row.find("app-period").get("fmt") == name)
    first = period("Initializing - System Interface Initialization")
    last = period("Launching - Initial Frame Rendering")
    elapsed = (int(last.findtext("start-time")) + int(last.findtext("duration"))
               - int(first.findtext("start-time")))
    values.append(round(elapsed / 1e6, 2))
print("React", values, "median ms", statistics.median(values))
