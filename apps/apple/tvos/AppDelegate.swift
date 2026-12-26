import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  #if os(iOS)
  private var playbackMask:UIInterfaceOrientationMask?
  func application(_ application:UIApplication, supportedInterfaceOrientationsFor window:UIWindow?) -> UIInterfaceOrientationMask {
    playbackMask ?? (UIDevice.current.userInterfaceIdiom == .pad ? .all : .allButUpsideDown)
  }
  func lockPlaybackOrientation(_ lock:Bool) {
    let scene=UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
    playbackMask=nil
    if lock, let orientation=scene?.interfaceOrientation, orientation != .unknown {
      playbackMask=UIInterfaceOrientationMask(rawValue:1 << orientation.rawValue)
    }
    if #available(iOS 16.0, *) {
      scene?.windows.first(where:{ $0.isKeyWindow })?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
    }
  }
  #endif
}

#if os(iOS)
private final class PlaybackWindow: UIWindow {
  private func editing(_ view: UIView) -> Bool {
    if view.isFirstResponder && view is UIKeyInput { return true }
    return view.subviews.contains(where: editing)
  }

  override func sendEvent(_ event: UIEvent) {
    defer { super.sendEvent(event) }
    guard let presses = event as? UIPressesEvent, isKeyWindow,
          windowScene?.activationState == .foregroundActive,
          rootViewController?.presentedViewController == nil,
          let key = presses.allPresses.first(where: { $0.phase == .began })?.key,
          key.modifierFlags.intersection([.command, .control, .alternate, .shift]).isEmpty,
          !editing(self) else { return }
    let action: String
    switch key.keyCode {
    case .keyboardSpacebar: action = "toggle"
    case .keyboardLeftArrow: action = "left"
    case .keyboardRightArrow: action = "right"
    case .keyboardI: action = "playbackInfo"
    case .keyboardA: action = "nextAudio"
    case .keyboardS: action = "nextSubtitle"
    case .keyboardEscape: action = "back"
    default: return
    }
    NotificationCenter.default.post(name: .init("FelzyRemoteSelection"), object: action)
  }
}
#endif

#if os(tvOS)
// Keep Select independent of the React focus target as screens mount and dismiss.
// System alerts and the keyboard retain their own press handling.
private final class RemoteWindow: UIWindow {
  private var pending: DispatchWorkItem?

  func observeSurfaceTaps() {
    let tap = UITapGestureRecognizer(target: self, action: #selector(surfaceTapped))
    tap.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.indirect.rawValue)]
    tap.allowedPressTypes = []
    tap.cancelsTouchesInView = false
    addGestureRecognizer(tap)
  }

  @objc private func surfaceTapped() {
    guard isKeyWindow, pending == nil, rootViewController?.presentedViewController == nil else { return }
    deliver("touchTap")
  }

  func cancelSelection() {
    pending?.cancel()
    pending = nil
  }

  private func deliver(_ key: String) {
    NotificationCenter.default.post(name: .init("FelzyRemoteSelection"), object: key)
  }

  override func sendEvent(_ event: UIEvent) {
    guard let presses = event as? UIPressesEvent,
          let press = presses.allPresses.first(where: { $0.type == .select }) else {
      super.sendEvent(event)
      return
    }
    guard isKeyWindow, rootViewController?.presentedViewController == nil else {
      cancelSelection()
      super.sendEvent(event)
      return
    }
    switch press.phase {
    case .began:
      cancelSelection()
      let hold = DispatchWorkItem { [weak self] in
        guard let self, self.pending != nil else { return }
        self.pending = nil
        if self.isKeyWindow && self.rootViewController?.presentedViewController == nil {
          self.deliver("context")
        }
      }
      pending = hold
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: hold)
    case .ended:
      if pending != nil {
        cancelSelection()
        deliver("select")
      }
    case .cancelled:
      cancelSelection()
    default: break
    }
    super.sendEvent(event)
  }
}
#endif

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private let delegate = ReactNativeDelegate()
  private var factory: RCTReactNativeFactory?

  #if os(tvOS)
  func sceneWillResignActive(_ scene: UIScene) {
    (window as? RemoteWindow)?.cancelSelection()
  }
  #endif

  #if os(tvOS) && canImport(FelzyKit)
  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    if let url=contexts.first?.url { FelzyPlex.openShelf(url) }
  }
  #endif

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
             options connectionOptions: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    #if os(tvOS)
    let window = RemoteWindow(windowScene: scene)
    window.observeSurfaceTaps()
    #if canImport(FelzyKit)
    if let url=connectionOptions.urlContexts.first?.url { FelzyPlex.openShelf(url) }
    #endif
    #else
    let window = PlaybackWindow(windowScene: scene)
    #endif
    self.window = window
    delegate.dependencyProvider = RCTAppDependencyProvider()
    let factory = RCTReactNativeFactory(delegate: delegate)
    self.factory = factory
    factory.startReactNative(withModuleName: "FelzyPortable", in: window, launchOptions: nil)
  }
}

final class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? { bundleURL() }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
