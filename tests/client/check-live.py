"""Run the local, isolated desktop test. Credentials travel over stdin only."""
import getpass
import json
from pathlib import Path
import secrets
import subprocess
import sys

interactive = sys.argv[2:] == ['--open']
resume = sys.argv[2:] == ['--resume']
if len(sys.argv) != 2 and not (interactive or resume):
    raise SystemExit("Pass the Chrome or Chromium executable path")
browser = str(Path(sys.argv[1]).resolve(strict=True))
session = dict(base=input("Jellyfin server URL "), user=input("Username "),
               password=getpass.getpass("Password "), secret=secrets.token_hex(24))
runtime = Path("build/runtime/node.exe")
node = str(runtime.resolve()) if sys.platform == "win32" and runtime.is_file() else "node"
with subprocess.Popen([node, "live-fixture.cjs"], stdin=subprocess.PIPE,
                      stdout=subprocess.PIPE, text=True) as host:
    try:
        host.stdin.write(json.dumps(session)+"\n")
        host.stdin.flush()
        del session["password"]
        port = host.stdout.readline().strip()
        if not port.isdigit():
            raise SystemExit("Could not connect to the server. Check the URL and credentials.")
        subprocess.run([node, "test-live.cjs", browser, port] + sys.argv[2:],
                       input=session["secret"], text=True, timeout=None if interactive else 90, check=True)
    finally:
        host.stdin.close()
        try:
            host.wait(timeout=20)
        except subprocess.TimeoutExpired:
            host.terminate()
