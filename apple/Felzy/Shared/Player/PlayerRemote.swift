import SwiftUI
import FelzyKit

#if os(macOS) || os(tvOS)
import Combine
#endif

#if os(macOS)
import Carbon.HIToolbox
#endif

#if os(tvOS)
/// A remote button as a key press and release (tvOS reports buttons whole, without repeats).
@MainActor
enum RemotePress {
    /// Whether the store's keymap used the press.
    @discardableResult
    static func send(_ key: InputKey, to store: PlayerStore) -> Bool {
        let handled = store.onInput(event: InputEventKeyDown(key: key, modifiers: KeyModifiers.companion.NONE, repeat: false, source: .remote))
        _ = store.onInput(event: InputEventKeyUp(key: key))
        return handled
    }
}

/// No highlight, scale or focus lift: the layer never moves over the video.
struct VideoLayerButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label }
}

/// Swipes on the Siri Remote's touch surface, as the system player takes them. Horizontal: a drag along the timeline,
/// the preview moves relative to its starting position, with a bounded travel distance. Releasing commits the seek
/// and dismisses the controls after a pause. Down: the panel
/// across the bottom on its first tab (the chapters or the queue), as Down from the timeline opens it; nothing where it
/// has no tab; only while `opensPanel`. Everything else stays with the focus engine.
struct RemoteSwipe: UIViewRepresentable {
    let store: PlayerStore
    let scrubs: Bool
    let opensPanel: Bool

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> SwipeHost {
        let view = SwipeHost()
        view.isUserInteractionEnabled = false
        view.recognizers = [context.coordinator.scrub, context.coordinator.down]
        return view
    }

    func updateUIView(_ view: SwipeHost, context: Context) {
        context.coordinator.store = store
        context.coordinator.scrub.isEnabled = scrubs
        context.coordinator.down.isEnabled = opensPanel
    }

    static func dismantleUIView(_ view: SwipeHost, coordinator: Coordinator) {
        coordinator.cancelPendingHide()
        view.recognizers = []
    }

    /// Puts the recognizers on its window: the remote's touches go to the focused view's window, not to this view.
    final class SwipeHost: UIView {
        var recognizers: [UIGestureRecognizer] = [] {
            didSet {
                for recognizer in oldValue { recognizer.view?.removeGestureRecognizer(recognizer) }
                attach()
            }
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            attach()
        }

        private func attach() {
            guard let window else { return }
            for recognizer in recognizers where recognizer.view !== window {
                window.addGestureRecognizer(recognizer)
            }
        }
    }

    @MainActor
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        let scrub = UIPanGestureRecognizer()
        let down = UISwipeGestureRecognizer()
        var store: PlayerStore?
        /// The bar's position when the swipe began, as a fraction.
        private var start = 0.0
        private var hideAfterScrub: Task<Void, Never>?

        func cancelPendingHide() { hideAfterScrub?.cancel() }

        override init() {
            super.init()
            let indirect = [NSNumber(value: UITouch.TouchType.indirect.rawValue)]
            scrub.allowedTouchTypes = indirect
            scrub.cancelsTouchesInView = false
            scrub.delegate = self
            scrub.addTarget(self, action: #selector(pan(_:)))
            down.direction = .down
            down.allowedTouchTypes = indirect
            down.cancelsTouchesInView = false
            down.delegate = self
            down.addTarget(self, action: #selector(swipeDown(_:)))
        }

        @objc private func pan(_ recognizer: UIPanGestureRecognizer) {
            guard let store, let window = recognizer.view else { return }
            switch recognizer.state {
            case .began:
                hideAfterScrub?.cancel()
                let timeline = store.timeline.value
                start = Double(timeline.scrub?.progress ?? timeline.progress)
            case .changed:
                let timeline = store.timeline.value
                let width = Double(max(window.bounds.width, 1))
                let duration = max(timeline.durationSeconds, 1)
                let travel = min(120 / duration, 0.25)
                let fraction = start + Double(recognizer.translation(in: window).x) / width * travel
                store.dispatch(command: PlayerCommandScrubTo(fraction: min(max(fraction, 0), 1)))
            case .ended, .cancelled:
                guard store.state.value.scrubbing else { return }
                store.dispatch(command: PlayerCommandCommitScrub.shared)
                hideAfterScrub = Task { [weak store] in
                    try? await Task.sleep(for: .seconds(3))
                    guard !Task.isCancelled, let store else { return }
                    let state = store.state.value
                    if state.menu == nil && !state.scrubbing {
                        store.dispatch(command: PlayerCommandHideControls.shared)
                    }
                }
            default:
                break
            }
        }

        @objc private func swipeDown(_ recognizer: UISwipeGestureRecognizer) {
            guard let store, recognizer.state == .ended, store.state.value.menu == nil else { return }
            openPanel(state: store.state.value, store: store)
        }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return true }
            let velocity = pan.velocity(in: pan.view)
            return abs(velocity.x) > abs(velocity.y)
        }

        func gestureRecognizer(
            _ gestureRecognizer: UIGestureRecognizer,
            shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
        ) -> Bool { true }
    }
}
#endif
