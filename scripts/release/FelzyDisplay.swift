import Foundation
import CoreGraphics

// Never guess the target screen or change pixel density for rate-only requests.
struct Mode {
    let width, height: Int
    let rate: Double

    func score(fps: Double, width targetWidth: Int, height targetHeight: Int) -> Double? {
        guard width == targetWidth, height == targetHeight else { return nil }
        guard fps > 0 else { return 0 }
        guard rate > 0 else { return nil }
        let multiple = (rate / fps).rounded()
        guard multiple >= 1, multiple <= 10 else { return nil }
        let error = abs(rate / multiple - fps)
        guard error < 0.015 else { return nil }
        return error + multiple * 0.0001
    }
}

if CommandLine.arguments.dropFirst() == ["--test"] {
    let mode = Mode(width: 1920, height: 1080, rate: 59.94)
    precondition(mode.score(fps: 29.97, width: 1920, height: 1080) != nil)
    precondition(mode.score(fps: 30, width: 1920, height: 1080) == nil)
    precondition(mode.score(fps: 24, width: 1920, height: 1080) == nil)
    precondition(mode.score(fps: 0, width: 1280, height: 720) == nil)
    exit(0)
}

let args = CommandLine.arguments
guard args.count == 4, let fps = Double(args[1]), fps.isFinite, fps >= 0,
      let w = Int(args[2]), let h = Int(args[3]),
      (w == 0 && h == 0 && fps > 0) || (w > 0 && h > 0) else { exit(2) }

var count: UInt32 = 0
guard CGGetOnlineDisplayList(0, nil, &count) == .success, count == 1 else { exit(0) }
let display = CGMainDisplayID()
guard let original = CGDisplayCopyDisplayMode(display),
      let modes = CGDisplayCopyAllDisplayModes(display, nil) as? [CGDisplayMode] else { exit(0) }

func score(_ mode: CGDisplayMode) -> Double? {
    guard mode.isUsableForDesktopGUI(),
          mode.width * original.pixelWidth == mode.pixelWidth * original.width,
          mode.height * original.pixelHeight == mode.pixelHeight * original.height,
          fps > 0 || mode.refreshRate == original.refreshRate else { return nil }
    return Mode(width: mode.pixelWidth, height: mode.pixelHeight, rate: mode.refreshRate)
        .score(fps: fps, width: w == 0 ? original.pixelWidth : w, height: h == 0 ? original.pixelHeight : h)
}

var best = original
var rank = score(original) ?? Double.infinity
for mode in modes {
    if let value = score(mode), value < rank {
        rank = value
        best = mode
    }
}
guard best.ioDisplayModeID != original.ioDisplayModeID else { exit(0) }
signal(SIGPIPE, SIG_IGN)
guard CGDisplaySetDisplayMode(display, best, nil) == .success else { exit(0) }
print("changed")
fflush(stdout)
while readLine() != nil {}
// Leave a subsequent manual display change intact.
if CGDisplayCopyDisplayMode(display)?.ioDisplayModeID == best.ioDisplayModeID {
    if CGDisplaySetDisplayMode(display, original, nil) != .success { exit(1) }
}
