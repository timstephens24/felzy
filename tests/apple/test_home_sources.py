"""Compile the real Apple provider and serve synthetic catalogs on loopback."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import tempfile
import threading
from urllib.parse import urlsplit, parse_qs


class Catalog(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        url = urlsplit(self.path)
        _, label, path = url.path.split("/", 2)
        service, user = label.split("-")
        plex = service == "Plex"
        token = self.headers.get("X-Plex-Token" if plex else "X-Emby-Token")
        if token != "test-" + label or (path.startswith("Users/") and path.split("/")[1] != user):
            self.server.mismatch = True
            self.send_error(403)
            return
        ids = ["1", "2"]
        if path == "media/providers":
            result = {"MediaContainer": {"MediaProvider": [{"protocols": "livetv",
                      "Feature": [{"type": "grid", "key": "/fixture-grid"}]}]}}
        elif path == "fixture-grid":
            args = parse_qs(url.query)
            start = int(args["endsAt>"][0])
            assert int(args["beginsAt<"][0])-start == 43200
            result = {"MediaContainer": {"Metadata": [{"title": "News", "guid": "private",
                      "Media": [{"channelCallSign": "Channel", "beginsAt": start, "endsAt": start+3600}]}]}}
        elif path == "LiveTv/Channels":
            result = {"Items": [{"Id": "abc", "Name": "Channel"}]}
        elif path == "LiveTv/Programs":
            result = {"Items": [{"ChannelId": "abc", "Name": "News", "Id": "private",
                      "StartDate": "2027-01-01T12:00:00Z", "EndDate": "2027-01-01T13:00:00Z"}]}
        elif path.startswith(("media/subscriptions", "media/grabbers", "LiveTv/Timers", "LiveTv/SeriesTimers")):
            if user == "child":
                if not plex or self.command != "GET":
                    self.server.mismatch = True
                self.send_error(403)
                return
            if self.command == "DELETE":
                self.server.cancellations.append((label, path))
                self.send_response(204)
                self.end_headers()
                return
            if plex:
                if path.endswith("scheduled"):
                    rows = [] if (label, "media/grabbers/operations/7") in self.server.cancellations else [
                        {"key": "/media/grabbers/operations/7", "Metadata": {"title": "News"}}]
                    result = {"MediaContainer": {"MediaGrabOperation": rows}}
                else:
                    result = {"MediaContainer": {"MediaSubscription": [{"key": "9", "title": "Series"}]}}
            else:
                result = {"Items": [] if (label, path+"/key") in self.server.cancellations else [
                          {"Id": "key", "Name": "News", "Status": "New"}]}
        elif path == "library":
            if user != "parent":
                self.send_error(403)
                return
            result = {"MediaContainer": {"Directory": []}}
        elif path == "butler":
            result = {"MediaContainer": {"ButlerTask": [{"name": "BackupDatabase"}, {"name": "AutomaticUpdates"}]}}
        elif path in ("library/sections/1/analyze", "ScheduledTasks/Running/test", "butler/BackupDatabase"):
            self.server.writes.append((label, self.command, path))
            self.send_response(204)
            self.end_headers()
            return
        elif path == "Users/" + user:
            result = {"Id": user, "Policy": {"IsAdministrator": user == "parent", "EnableLiveTvManagement": user == "parent"}}
        elif path == "ScheduledTasks":
            result = [{"Id": "test", "Name": "Scan", "State": "Idle"},
                      {"Id": "../bad", "Name": "Bad", "State": "Idle"}]
        elif plex:
            if path == "library/sections":
                result = {"Directory": [{"key": i, "type": "movie", "title": i} for i in ids]}
            else:
                result = {"Metadata": [{"ratingKey": str(122 + int(i)), "type": "movie",
                                        "title": label, "librarySectionID": int(i)} for i in ids]}
            result = {"MediaContainer": result}
        elif path.endswith("/Views"):
            result = {"Items": [{"Id": i, "Name": i, "CollectionType": "movies"} for i in ids]}
        elif path.startswith(("DisplayPreferences/", "Shows/")):
            result = {"Items": []}
        else:
            parents = parse_qs(url.query).get("ParentId", ids)
            result = {"Items": [{"Id": str(122 + int(i)), "Name": label, "Type": "Movie"} for i in parents]}
        data = json.dumps(result).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


    do_POST = do_GET
    do_DELETE = do_GET


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory() as folder, ThreadingHTTPServer(("127.0.0.1", 0), Catalog) as server:
        program = Path(folder) / "home-test"
        subprocess.run(["xcrun", "swiftc", root / "apps/apple/tvos/Library.swift",
                        root / "tests/apple/HomeSourcesTest.swift", "-o", program], check=True)
        server.mismatch = False
        server.writes = []
        server.cancellations = []
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            subprocess.run([program, f"http://127.0.0.1:{server.server_port}"], check=True, timeout=60)
            assert not server.mismatch
            assert sorted(server.cancellations) == [
                ("Emby-parent", "LiveTv/Timers/key"), ("Jellyfin-parent", "LiveTv/Timers/key"),
                ("Plex-parent", "media/grabbers/operations/7")]
            print("PASS Apple guide search, recording permissions, single-airing cancellation and preserved rules")
            assert sorted(server.writes) == [
                ("Emby-parent", "POST", "ScheduledTasks/Running/test"),
                ("Jellyfin-parent", "POST", "ScheduledTasks/Running/test"),
                ("Plex-parent", "DELETE", "butler/BackupDatabase"),
                ("Plex-parent", "GET", "library/sections/1/analyze"),
                ("Plex-parent", "POST", "butler/BackupDatabase"),
            ]
            print("PASS Apple owner, administrator, restricted accounts and replay protection")
        finally:
            server.shutdown()
