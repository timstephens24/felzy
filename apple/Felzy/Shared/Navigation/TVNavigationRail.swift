#if os(tvOS)
import FelzyKit
import SwiftUI
import UIKit

extension EnvironmentValues {
    @Entry var openTVNavigationRail: (() -> Void)?
    @Entry var tvBrowseFocusRequest = 0
    @Entry var tvAlphabetBack: Binding<(() -> Void)?>?
    @Entry var tvRailEngaged = false
    @Entry var tvHomeResume = 0
    @Entry var tvHomeBackdrop: ((MediaCardUi?) -> Void)?
    @Entry var tvHomeContentReady: ((Bool) -> Void)?
    @Entry var tvHomeHasPosters: ((Bool) -> Void)?
}

/// Only focused library cards override native rail entry. Headers and the index keep their own navigation.
enum LibraryRailPosition: PreferenceKey {
    enum Position: Equatable { case outside, first, interior }
    static let defaultValue = Position.outside

    static func reduce(value: inout Position, nextValue: () -> Position) {
        let next = nextValue()
        if next != .outside { value = next }
    }
}

enum TVRailReturnTarget: Equatable {
    case editLibraries
    case profileSettings

    var focusID: String {
        switch self {
        case .editLibraries: "nav.library.manage"
        case .profileSettings: "nav.profile.settings"
        }
    }
}

struct TVNavigationRail: View {
    static let reservedWidth: CGFloat = 108
    static let homeShelfInset: CGFloat = 22
    static let leadingInset: CGFloat = 14
    static let panelCornerRadius: CGFloat = 28
    static let coordinateSpace = "tv.navigation"
    static let rowFont = Font.callout.weight(.medium)
    static let panelTitleFont = Font.title3.weight(.semibold)
    private static let compactWidth: CGFloat = 80
    static let expandedWidth: CGFloat = 344

    let app: AppModel
    let destinations: [TopLevelDestination]
    let liveTv: Bool
    let nowPlaying: Bool
    let casting: Bool
    let selected: ShellTab
    let libraries: LibrariesUiState?
    let canNavigate: Bool
    let entersFromLibrary: Bool
    let drawerOpen: Bool
    let engaged: Bool
    let focusRequest: Int
    let returnTarget: TVRailReturnTarget?
    let resumeRequest: Int
    let onEnter: () -> Void
    let onReturnFocus: (TVRailReturnTarget) -> Void
    let onExit: () -> Void
    let onManagePreview: (Bool) -> Void
    let onManageRowFrame: (CGRect) -> Void
    let onManageLibraries: () -> Void
    let onProfileActionsActive: (Bool) -> Void
    let onPick: (ShellTab) -> Void

    @Namespace private var railFocusScope
    @FocusState private var focused: String?
    @State private var profileActionsActive = false
    @State private var editingHome = false
    @State private var suppressProfilePreview = false
    @AppStorage("homeSectionLayouts") private var homeLayouts = Data()

    private var expanded: Bool { engaged || focused != nil || profileActionsActive || drawerOpen || editingHome }
    private var width: CGFloat { expanded ? Self.expandedWidth : Self.compactWidth }
    private var profileOpen: Bool {
        !drawerOpen && (profileActionsActive || returnTarget == .profileSettings ||
            (focused == "nav.profile" && !suppressProfilePreview))
    }
    private var manageFocused: Bool { focused == "nav.library.manage" }
    private var inProfileActions: Bool { focused?.hasPrefix("nav.profile.") == true }
    private var profileFirstID: String { destinations.contains(.home) ? "nav.profile.editHome" : "nav.profile.manage" }


    var body: some View {
        ZStack(alignment: .topLeading) {
            rail
            if profileOpen {
                profileActions
                    .padding(.leading, Self.expandedWidth + 10)
                    .padding(.top, 22)
            }
        }
        .padding(.leading, Self.leadingInset)
        .disabled(!canNavigate)
        .focusSection()
        .focusScope(railFocusScope)
        .defaultFocus($focused, returnTarget?.focusID ?? (engaged ? entryFocusID : nil), priority: .userInitiated)
        .task(id: canNavigate && (engaged || returnTarget != nil) ? focusRequest : nil) {
            guard focusRequest > 0, canNavigate, engaged || returnTarget != nil else { return }
            if let returnTarget {
                setProfileActionsActive(returnTarget == .profileSettings)
                await Task.yield()
                guard !Task.isCancelled else { return }
                if focused != returnTarget.focusID { focused = returnTarget.focusID }
            } else if !profileActionsActive {
                // The expanded rail may take a layout pass before Home can accept focus.
                await FocusRestore.restore($focused, to: entryFocusID, hold: 0.25, replacing: true)
            }
        }
        .onChange(of: resumeRequest) {
            guard resumeRequest > 0 else { return }
            setProfileActionsActive(false)
            focused = nil
            editingHome = false
        }
        .onReceive(NotificationCenter.default.publisher(for: UIFocusSystem.didUpdateNotification)) { notification in
            guard entersFromLibrary, canNavigate, !engaged, !profileActionsActive, !FocusRestore.coverShown(),
                  let context = notification.userInfo?[UIFocusSystem.focusUpdateContextUserInfoKey] as? UIFocusUpdateContext,
                  context.focusHeading == .left else { return }
            // The native focus engine can enter the rail directly from the library's top row.
            // Wait for SwiftUI to reflect that focus, then use the same Home entry as an explicit rail open.
            Task { @MainActor in
                await Task.yield()
                if focused != nil { onEnter() }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIFocusSystem.movementDidFailNotification)) { notification in
            guard canNavigate, !FocusRestore.coverShown(),
                  let context = notification.userInfo?[UIFocusSystem.focusUpdateContextUserInfoKey] as? UIFocusUpdateContext
            else { return }
            guard context.focusHeading == .left, !expanded else { return }
            let moves = FocusRestore.userMoves
            Task { @MainActor in
                guard moves == FocusRestore.userMoves, !expanded else { return }
                onEnter()
            }
        }
        .background {
            let start = focused
            TVRailArrowPress(direction: .rightArrow, active: canNavigate && start != nil && !profileActionsActive,
                             followsSwipe: true, acceptsShortSwipe: true) {
                if start == "nav.profile" {
                    enterProfileActions()
                } else if start == "nav.library.manage" {
                    onManageLibraries()
                } else {
                    leaveRail()
                }
            }
            .frame(width: 0, height: 0)
            TVRailArrowPress(direction: .leftArrow, active: canNavigate && profileActionsActive, followsSwipe: true) {
                leaveProfileActions()
            }
            .frame(width: 0, height: 0)
        }
        .onChange(of: focused) {
            if let focused, focused != "nav.profile", !inProfileActions { suppressProfilePreview = false }
            onManagePreview(manageFocused)
        }
        .onChange(of: canNavigate) {
            if !canNavigate { setProfileActionsActive(false) }
        }
        .onChange(of: drawerOpen) {
            if drawerOpen {
                setProfileActionsActive(false)
            }
        }
        .onExitCommand(perform: canNavigate && (engaged || focused != nil) && !drawerOpen ? {
            if profileActionsActive { leaveProfileActions() }
            else { leaveRail() }
        } : nil)
        .onDisappear { setProfileActionsActive(false) }
        .appSheet(isPresented: $editingHome) {
            HomeSectionsSheet(app: app, storedLayouts: $homeLayouts)
        }
        .environment(\.tvSettingsWorkspace, true)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("nav.tv.rail")
    }

    private var rail: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 0)
            entries
                .padding(.top, 68)
            Spacer(minLength: 0)
        }
        .padding(.vertical, 18)
        .frame(width: width, alignment: .leading)
        .frame(maxHeight: .infinity)
        .background {
            if expanded {
                Palette.navigationPanel(in: RoundedRectangle(cornerRadius: Self.panelCornerRadius))
                    .padding(.top, 10)
                    .padding(.bottom, 22)
            }
        }
        .overlay(alignment: .topLeading) { brand.padding(.top, 30) }
    }

    private var entries: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                profileRow.disabled(drawerOpen || returnTarget != nil)
                destination(.explore)
                destination(.search)
                destination(.home)
                if expanded && destinations.contains(.libraries) {
                    Divider()
                        .padding(.vertical, 8)
                    Text(TopLevelDestination.libraries.label)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Palette.onSurfaceVariant)
                        .padding(.horizontal, 12)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("nav.libraries")
                    libraryRows
                }
            }
            .frame(width: width - 20, alignment: .leading)
            .padding(10)
            .background {
                if !expanded {
                    Palette.navigationPanel(in: Capsule())
                        .frame(width: 64)
                        .offset(x: -4)
                }
            }
            .disabled(profileActionsActive)
        }
        .scrollIndicators(.hidden)
        .defaultScrollAnchor(.center, for: .alignment)
        .frame(width: width)
    }

    private var brand: some View {
        Image(expanded ? "felzy.wordmark" : "logo.felzy")
            .resizable()
            .scaledToFit()
            .frame(width: expanded ? 125 : 34, height: expanded ? 42 : 34, alignment: .leading)
            .padding(.horizontal, 12)
            .frame(height: 48)
            .accessibilityHidden(true)
    }

    private func leaveRail() {
        focused = nil
        onExit()
    }

    private func setProfileActionsActive(_ active: Bool) {
        guard active != profileActionsActive else { return }
        profileActionsActive = active
        onProfileActionsActive(active)
    }

    private func enterProfileActions() {
        guard !profileActionsActive else { return }
        suppressProfilePreview = false
        setProfileActionsActive(true)
        focused = profileFirstID
    }

    private func leaveProfileActions() {
        suppressProfilePreview = true
        focused = "nav.profile"
        setProfileActionsActive(false)
    }

    private var profileRow: some View {
        let profile = app.userMenu.state
        let title = profile.active?.name ?? T.shared.profiles.sectionTitle
        return Button(action: enterProfileActions) {
            railLabel(title, submenu: true) {
                ProfileAvatar(name: title, url: profile.active?.avatarUrl, size: 26)
            }
        }
        .buttonStyle(TVRailButtonStyle())
        .focusEffectDisabled()
        .focused($focused, equals: "nav.profile")
        .accessibilityLabel(title)
        .accessibilityIdentifier("nav.profile")
    }

    private var profileActions: some View {
        let profile = app.userMenu.state
        let room = app.watchToolbar.state
        let name = profile.active?.name ?? T.shared.profiles.sectionTitle
        return VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 12) {
                ProfileAvatar(name: name, url: profile.active?.avatarUrl, size: 48)
                Text(name).font(.headline)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            if destinations.contains(.home) {
                railButton(T.shared.discover.editHomeSections, icon: "pencil", id: "nav.profile.editHome") {
                    editingHome = true
                }
            }
            if nowPlaying { row(T.shared.music.nowPlaying, icon: "waveform", id: "nav.profile.nowPlaying", tab: .nowPlaying) }
            if casting { row(T.shared.cast.title, icon: "airplay.video", id: "nav.profile.casting", tab: .casting) }
            if destinations.contains(.downloads) {
                row(TopLevelDestination.downloads.label, icon: TopLevelDestination.downloads.systemImage,
                    id: "nav.profile.downloads", tab: .destination(.downloads))
            }
            if destinations.contains(.home) {
                railButton(room.label, icon: room.inSession ? "person.2.fill" : "person.2", id: "nav.profile.watchTogether") {
                    app.navigator.navigate(route: RouteWatchTogether.shared)
                }
            }
            railButton(UserMenuAction.manageProfiles.label, icon: "person.2", id: "nav.profile.manage") {
                app.session.userMenu.act(action: .manageProfiles)
            }
            row(TopLevelDestination.settings.label, icon: "gearshape", id: "nav.profile.settings", tab: .destination(.settings))
            railButton(T.shared.screens.switchProfile, icon: "arrow.left.arrow.right", id: "nav.profile.switch") {
                app.navigator.navigate(route: RouteProfilePicker(required: false, manage: false))
            }
            .disabled(profile.switching)
            if profile.active != nil {
                railButton(UserMenuAction.logout.label, icon: "rectangle.portrait.and.arrow.right", id: "nav.profile.logout") {
                    app.session.userMenu.act(action: .logout)
                }
            }
        }
        .padding(10)
        .frame(width: 450)
        .background {
            Palette.navigationPanel(in: RoundedRectangle(cornerRadius: Self.panelCornerRadius))
        }
        .disabled(!profileActionsActive && returnTarget != .profileSettings)
        .focusSection()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("nav.tv.profile.actions")
    }

    private var entryFocusID: String {
        destinations.contains(.home) ? TopLevelDestination.home.accessibilityId : "nav.profile"
    }

    @ViewBuilder
    private func destination(_ destination: TopLevelDestination) -> some View {
        if destinations.contains(destination) {
            row(destination.label, icon: destination.systemImage, id: destination.accessibilityId, tab: .destination(destination))
        }
    }

    private var libraryRows: some View {
        VStack(alignment: .leading, spacing: 9) {
            ForEach((libraries?.railEntries(hiddenOnes: false) ?? []).compactMap(\.libraryRow),
                    id: \.library.globalKey) { entry in
                let library = entry.library
                row(library.title, icon: library.kind.librarySymbol, id: "nav.library.\(library.globalKey)",
                    tab: .library(library.globalKey))
            }
            if liveTv { row(T.shared.navigation.liveTv, icon: "tv", id: "nav.liveTv", tab: .liveTv) }
            railButton(T.shared.libraries.editLibraries, icon: "slider.horizontal.3", id: "nav.library.manage", submenu: true) {
                onManageLibraries()
            }
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.coordinateSpace)) } action: { frame in
                onManageRowFrame(frame)
            }
        }
    }

    private func row(_ title: String, icon: String, id: String, tab: ShellTab) -> some View {
        railButton(title, icon: icon, id: id, selected: selected == tab) { onPick(tab) }
    }

    private func railButton(
        _ title: String, icon: String, id: String, selected: Bool = false, submenu: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            if id.hasPrefix("nav.profile.") {
                setProfileActionsActive(false)
                focused = nil
                if id != "nav.profile.settings" && id != "nav.profile.editHome" { onExit() }
            }
            action()
        } label: {
            railLabel(title, submenu: submenu) {
                Image(systemName: icon)
                    .font(.system(size: 22, weight: .medium))
            }
            .background {
                if let returnTarget, returnTarget.focusID == id {
                    TVRailReturnFocusReporter { onReturnFocus(returnTarget) }
                }
            }
        }
        .buttonStyle(TVRailButtonStyle())
        .disabled(returnTarget.map { $0.focusID != id } ?? false)
        .focusEffectDisabled()
        .focused($focused, equals: id)
        .accessibilityLabel(title)
        .accessibilityIdentifier(id)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func railLabel<Icon: View>(
        _ title: String, submenu: Bool, @ViewBuilder icon: () -> Icon
    ) -> some View {
        HStack(spacing: 12) {
            icon().frame(width: 32, height: 28).accessibilityHidden(true)
            if expanded {
                Text(title)
                    .font(Self.rowFont)
                    .lineLimit(submenu ? 2 : 1)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                if submenu {
                    Image(systemName: "chevron.forward")
                        .font(.caption2.weight(.semibold))
                        .accessibilityHidden(true)
                }
            }
        }
        .padding(.horizontal, 10)
        .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)

    }

}

/// Keep the rest of the rail out of the focus system until the destination button actually has focus.
private struct TVRailReturnFocusReporter: View {
    let onFocus: () -> Void
    @Environment(\.isFocused) private var focused

    var body: some View {
        Color.clear.onChange(of: focused, initial: true) {
            if focused { onFocus() }
        }
    }
}

private struct TVRailButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        Row(configuration: configuration)
    }

    private struct Row: View {
        let configuration: ButtonStyleConfiguration
        @Environment(\.isFocused) private var focused

        var body: some View {
            configuration.label
                .foregroundStyle(focused ? Color.black : Palette.onBackground)
                .background {
                    Capsule()
                        .fill(.white)
                        .padding(.vertical, 4)
                        .opacity(focused ? 1 : 0)
                }
                .contentShape(Rectangle())
                .opacity(configuration.isPressed ? 0.8 : 1)
                .animation(nil, value: focused)
        }
    }
}

/// Observe an edge press while its associated controls have focus.
struct TVRailArrowPress: UIViewRepresentable {
    let direction: UIPress.PressType
    let active: Bool
    var followsSwipe = false
    var acceptsShortSwipe = false
    let action: () -> Void

    func makeUIView(context: Context) -> ArrowView {
        ArrowView(direction: direction, followsSwipe: followsSwipe, acceptsShortSwipe: acceptsShortSwipe)
    }

    func updateUIView(_ view: ArrowView, context: Context) {
        view.active = active
        view.action = action
    }

    static func dismantleUIView(_ view: ArrowView, coordinator: ()) {
        view.detach()
    }

    final class ArrowView: UIView, UIGestureRecognizerDelegate {
        var active = false {
            didSet {
                if active && !oldValue { becameActive = CACurrentMediaTime() }
                if !active { swipeAction = nil }
            }
        }
        var action: () -> Void = {}
        private let direction: UIPress.PressType
        private let followsSwipe: Bool
        private let acceptsShortSwipe: Bool
        private var swipeAction: (() -> Void)?
        private var becameActive = 0.0
        private var opensRail: Bool { acceptsShortSwipe && direction == .leftArrow }
        private var movesAtTouchDown = 0
        private var peakTravel = CGPoint.zero
        private lazy var swipe: UIGestureRecognizer = {
            if acceptsShortSwipe {
                // A short horizontal Siri Remote slide can fall below UISwipeGestureRecognizer's threshold.
                let pan = UIPanGestureRecognizer(target: self, action: #selector(swiped(_:)))
                configureSwipe(pan)
                return pan
            }
            let gesture = UISwipeGestureRecognizer(target: self, action: #selector(swiped(_:)))
            switch direction {
            case .leftArrow: gesture.direction = .left
            case .rightArrow: gesture.direction = .right
            case .upArrow: gesture.direction = .up
            default: gesture.direction = .down
            }
            configureSwipe(gesture)
            return gesture
        }()

        private func configureSwipe(_ gesture: UIGestureRecognizer) {
            gesture.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.indirect.rawValue)]
            gesture.cancelsTouchesInView = false
            gesture.delegate = self
        }
        private lazy var recognizer: UILongPressGestureRecognizer = {
            let recognizer = UILongPressGestureRecognizer(target: self, action: #selector(pressed))
            recognizer.minimumPressDuration = 0
            recognizer.allowedPressTypes = [NSNumber(value: direction.rawValue)]
            recognizer.cancelsTouchesInView = false
            recognizer.delegate = self
            return recognizer
        }()

        init(direction: UIPress.PressType, followsSwipe: Bool, acceptsShortSwipe: Bool) {
            self.direction = direction
            self.followsSwipe = followsSwipe
            self.acceptsShortSwipe = acceptsShortSwipe
            super.init(frame: .zero)
        }

        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            detach()
            window?.addGestureRecognizer(recognizer)
            if followsSwipe { window?.addGestureRecognizer(swipe) }
            if opensRail, window != nil {
                NotificationCenter.default.addObserver(self, selector: #selector(blockedLeft(_:)),
                    name: UIFocusSystem.movementDidFailNotification, object: nil)
            }
        }

        func detach() {
            NotificationCenter.default.removeObserver(self, name: UIFocusSystem.movementDidFailNotification, object: nil)
            recognizer.view?.removeGestureRecognizer(recognizer)
            if followsSwipe { swipe.view?.removeGestureRecognizer(swipe) }
            swipeAction = nil
        }

        // The focus engine can consume a remote swipe before the window pan reaches .ended.
        // A failed left move on a leading card is itself a directional input.
        @objc private func blockedLeft(_ notification: Notification) {
            guard active, !FocusRestore.coverShown(),
                  let context = notification.userInfo?[UIFocusSystem.focusUpdateContextUserInfoKey] as? UIFocusUpdateContext,
                  context.focusHeading == .left else { return }
            // Ignore momentum arriving from another column. A fresh edge touch can enter immediately.
            let freshTouch = swipeAction != nil && movesAtTouchDown == FocusRestore.userMoves
            guard freshTouch || CACurrentMediaTime() - becameActive > 0.25 else { return }
            enterRail()
        }

        private func enterRail() {
            active = false
            action()
        }

        @objc private func swiped(_ recognizer: UIGestureRecognizer) {
            if let pan = recognizer as? UIPanGestureRecognizer {
                // Keep the strongest horizontal displacement even if the thumb rolls back at lift-off.
                let travel = pan.translation(in: pan.view)
                if abs(travel.x) > abs(peakTravel.x) { peakTravel.x = travel.x }
                peakTravel.y = max(peakTravel.y, abs(travel.y))
                // A clear left slide can be cancelled by native focus before lift-off.
                if opensRail, recognizer.state == .changed, active, swipeAction != nil,
                   movesAtTouchDown == FocusRestore.userMoves, !FocusRestore.coverShown(),
                   -travel.x >= 12, -travel.x > 2 * peakTravel.y {
                    enterRail()
                    return
                }
            }
            guard recognizer.state == .ended else { return }
            defer { swipeAction = nil }
            // A native focus move already consumed this swipe, even if it ended on another edge cell.
            guard active, movesAtTouchDown == FocusRestore.userMoves, !FocusRestore.coverShown() else { return }
            if let pan = recognizer as? UIPanGestureRecognizer {
                let entering = direction == .leftArrow
                let towardEdge = entering ? -peakTravel.x : peakTravel.x
                // Allow a short slide into the rail, but require a deliberate exit while browsing its rows.
                guard towardEdge >= (entering ? 10 : 20), towardEdge > 1.5 * peakTravel.y else { return }
                let finalTravel = pan.translation(in: pan.view)
                guard (entering ? -finalTravel.x : finalTravel.x) > 0 else { return }
            }
            if opensRail, swipeAction != nil { enterRail() } else { swipeAction?() }
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            guard followsSwipe, gestureRecognizer === swipe else { return false }
            // Capture focus at touch-down so a swipe arriving at the edge cannot also cross it.
            movesAtTouchDown = FocusRestore.userMoves
            peakTravel = .zero
            swipeAction = active ? action : nil
            return active
        }

        @objc private func pressed() {
            guard recognizer.state == .began, active, !FocusRestore.coverShown() else { return }
            swipeAction = nil
            if opensRail { enterRail() } else { action() }
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive press: UIPress) -> Bool {
            gestureRecognizer === recognizer && active && press.type == direction
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            true
        }
    }
}

#endif
