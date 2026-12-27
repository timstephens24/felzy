"""Exercise the Apple receiver's real progress branch with isolated Swift accounts."""
from pathlib import Path
import subprocess
import tempfile

source = (Path(__file__).resolve().parents[2] / "apps/apple/tvos/Plex.swift").read_text()
report = source.split("private func report(_ status:String,ended:Bool=false) {", 1)[1].split("if let key=songPositionKey", 1)[0]
assert "self.castGuest=guest" in source
assert "castGuest=nil" in source.split("private func stop() {", 1)[1].split("#if", 1)[0]
program = """
enum Service { case plex, jellyfin }
final class Library {
    let service: Service
    var events = [String]()
    init(_ s: Service) { service=s }
    func timeline(_ row:[String:Int],_ at:Int,_ status:String) async {
        events.append(status + String(at))
    }
}
@main @MainActor final class Probe {
    var castGuest: Library?
    var cachedRow: [String:Int]? = ["ratingKey":7]
    var position=14, issuedSeek = -1, lastReport=0, local=0
    var progressSeen=false, reportStarted=false
    var reports:Task<Void,Never>?
    func report(_ status:String,ended:Bool=false) {
""" + report + """
        local += 1
    }
    static func main() async {
        let p=Probe(), sender=Library(.plex), other=Library(.jellyfin)
        p.castGuest=sender
        p.report("playing")
        p.progressSeen=true
        p.report("playing")
        p.issuedSeek=99
        p.report("playing")
        p.issuedSeek = -1
        p.position=99
        p.report("paused")
        p.report("stopped")
        p.cachedRow=nil
        p.report("playing")
        p.cachedRow=["ratingKey":9]
        p.castGuest=other
        p.report("playing")
        p.castGuest=nil
        await p.reports?.value
        precondition(sender.events == ["playing14","paused99","stopped99"])
        precondition(other.events.isEmpty && p.local == 0)
        p.report("playing")
        precondition(p.local == 1)
        print("PASS guest isolation, pending seeks, ordered stop and owner fallback")
    }
}
"""
with tempfile.TemporaryDirectory() as folder:
    path = Path(folder) / "Probe.swift"
    path.write_text(program)
    binary = path.with_suffix("")
    subprocess.run(["xcrun", "swiftc", "-parse-as-library", path, "-o", binary], check=True)
    subprocess.run([binary], check=True)
