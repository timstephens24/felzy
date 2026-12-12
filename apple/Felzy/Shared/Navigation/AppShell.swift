import SwiftUI
import FelzyKit

/// The running app: the navigation chrome over the shared navigator's back stacks, each route drawn by `RouteView` in a
/// `RouteStack`, the chrome's destinations those the shell shows (`ShellStore`: which show, online or not; a pick goes
/// through `select`).
///
/// The destinations (`TopLevelDestination`) are the system's tabs. Each has a back stack of its own (`NavigationStacks`),
/// which its tab shows in a `NavigationStack` and keeps while another tab shows:
///
/// - iPhone: the tab bar, which names the destination: its screen shows no navigation bar (`destinationChrome`). From
///   iOS 26 Search is the round button at the bar's trailing end (`searchRole`). Libraries and More open pickers.
/// - iPad: the same bottom tab bar and pickers as iPhone.
/// - Mac: the window's sidebar (`NavigationSplitView`, `Sidebar`) with the destinations, the libraries and the running
///   profile at its bottom, which Always Keep Sidebar Open keeps shown; the toolbar is compact (the window's
///   `unifiedCompact` style) and holds navigation only.
/// - Apple TV: a focus-driven side rail with libraries nested under Libraries.
///
/// A stack with no top-level destination (the sign-in, the required profile picker, a `--dev-open` start on another
/// screen) shows its screens without the chrome: the root switch between signing in and the running app. Offline, or
/// while a server refuses the account, a line over the screens says so (`ShellNoticeLine`): on iOS across the top of
/// each tab's stack, whose screens start under it (`tabScreen`). The shell's toasts show in the band at the foot of the
/// screen on top (`ToastRelay`, `RouteStack`), clear of the tab bar, the mini-player and the cast or playback bar, and
/// over the Mac's Now Playing in its own. The menus' destinations (`AppCommands`) go through the shell too. Music: Now
/// Playing is a full-screen cover while it is the top screen; on the Mac the full-window player over the window, with the playback
/// bar and its side panel on the split view while music plays (`MacNowPlaying`). On Apple TV the remote's Play/Pause
/// that no screen takes pauses the music or plays it again (`NowPlayingCenter.remotePlayPause`).
/// Casting (`CastModel`): while this device casts, the cast bar takes the mini-player's place (on Apple TV a Casting
/// tab), its control sheet and notices show over the shell, and the receiver's pairing question over everything.
///
/// The player (`RoutePlayer` on top) shows the app's current playback (`AppModel.playback`) over the chrome: a
/// full-screen cover on iOS and tvOS (on tvOS up at once), an overlay in the Mac window. Dismissing the cover pops the
/// player's route, which ends the playback. A tab picked shows its stack as it was left; the selected tab picked again
/// pops its stack to its root (`PlezyNavigator.pick`). A sidebar (iPad, the Mac) highlights the row the screen on top
/// belongs to, wherever it was pushed from (`highlightedTab`): a movie opened from Home highlights its library, an
/// artist its music library.
struct AppShell: View {
    let app: AppModel

    @State private var music: MusicChromeModel
    /// The shell's toasts, shown in the band of the screen on top.
    @State private var toasts = ToastRelay()
    @Environment(\.displayScale) private var displayScale
    @Environment(\.appActive) private var appActive
    /// The libraries the sidebars list (iPad, the Mac); nil without a Libraries store.
    @State private var libraries: StoreModel<LibrariesScreenStore, LibrariesUiState>?
    /// The tab last picked, until the shell's state follows (`selectionBinding`).
    @State private var pickedTab: ShellTab?
    #if os(macOS)
    /// The split view's columns (`splitChrome`): the sidebar shown as each shell starts, a profile switch's new shell
    /// too, which the split view otherwise opened with its sidebar collapsed.
    @State private var columns = NavigationSplitViewVisibility.all
    @State private var macBrowseDestination: TopLevelDestination?
    @State private var macProfileVisible = false
    @State private var macRailHovered = false
    @State private var macRailFocused = false
    @State private var macRailSuppressHover = false
    @State private var macRailFocusRequest = 0
    @State private var macRailFocusRelease = 0
    #endif
    #if os(macOS)
    /// The Mac's music player: the playback bar and its side panel (`MacNowPlaying`).
    @State private var macPlayer: MacPlayerModel?
    /// The sidebar's width, which the playback bar keeps clear of.
    @State private var sidebarWidth: CGFloat = 200
    #endif

    #if !os(macOS)
    /// The player's cover is up.
    @State private var coverShown = false
    @State private var navigationPicker: NavigationPicker = .libraries
    @State private var showingNavigationPicker = false
    #if os(tvOS)
    @State private var afterNavigationPicker: (() -> Void)?
    #endif
    /// The player's cover waiting for a sheet over the shell to go (`showCover`).
    @State private var coverWait: Task<Void, Never>?
    #endif
    #if os(iOS)
    @State private var lastMainTab: ShellTab = .destination(.home)
    @State private var visitedTouchTabs: Set<TopLevelDestination> = []
    @State private var showingTouchSecondaryPage = false
    @State private var touchStandaloneLibraries = false
    @State private var editingTouchHome = false
    @State private var touchLibraryAnchor = CGRect.zero
    @AppStorage("homeSectionLayouts") private var touchHomeLayouts = Data()
    #endif

    #if os(tvOS)
    @Environment(\.scenePhase) private var tvScenePhase
    @State private var tvWasBackgrounded = false
    @State private var tvHomeResume = 0
    @State private var tvManagePreview = false
    @State private var tvManageRowFrame = CGRect.zero
    @State private var tvManageListHeight: CGFloat?
    @State private var tvRailReturnTarget: TVRailReturnTarget?
    @State private var tvSettingsFromProfile = false
    @Namespace private var tvManageFocus
    @Namespace private var tvContentFocus
    @Environment(\.resetFocus) private var resetTVFocus
    @State private var tvContentEntry = 0
    @State private var tvAlphabetBack: (() -> Void)?
    @State private var tvRailEntry = 0
    @State private var tvManageLibraries = false
    @State private var tvRailEngaged = false
    @State private var tvOpeningSettings = false
    @State private var tvClosingSettings = false
    @State private var tvBackgroundDestination: TopLevelDestination = .home
    @State private var tvHomeReady = false
    @State private var libraryPosition = LibraryRailPosition.defaultValue
    @State private var tvHomeHasPosters = false
    @State private var tvProfileActionsActive = false
    @State private var tvHomeBackdropCard: MediaCardUi?
    #endif

    init(app: AppModel) {
        self.app = app
        _music = State(initialValue: MusicChromeModel(session: app.session))
        #if os(macOS)
        _macPlayer = State(initialValue: MacPlayerModel(session: app.session))
        #endif
        _libraries = State(initialValue: StoreModel(app.session.libraries()) { $0.state })
    }

    var body: some View {
        let appearance = app.appearance.state
        let shell = app.shell.state
        let layout = BackStackLayout.companion.of(backStack: app.backStack)
        let screens = layout.screens
        let playerShown = screens.last is RoutePlayer
        // The required profile picker a return to the app asked for covers the player, which stays up, paused, under it.
        let overPlayer = layout.overPlayer
        let nowPlaying = screens.last is RouteNowPlaying
        // iPhone's, iPad's and Apple TV's Now Playing is a full-screen cover, which the shell can't present over: while it
        // shows, its own hosts present the item menus (its ⋯) and the download flows' questions.
        #if os(macOS)
        let covered = false
        #else
        let covered = nowPlaying
        #endif
        // Read on every pass, so an ended playback's model goes as the playback does (`AppModel.playback`).
        let playback = app.playback
        // The tier the user's visual effects choice picks: the views below read it (`reducedEffects`), the artwork's
        // memory budget follows it (`ArtworkPipeline.use`).
        let reduced = ArtworkScreen.display(scale: displayScale, tv: appearance.tv, visualEffects: appearance.visualEffects).reduced
        chrome(shell: shell, screens: screens.filter { !($0 is RouteNowPlaying) }, nowPlaying: nowPlaying)
            #if os(macOS)
            // Under the player the screens take no keys: Tab and the arrows stay in the player's controls rather than
            // reaching the screen hidden behind it.
            .disabled(playerShown)
            // The player's video had the keyboard: closed, the window's SwiftUI view kept it with nothing focused under
            // it, and took Escape for nothing. The window takes the keys again, so Escape goes back (`WindowBack`).
            .onChange(of: playerShown) { _, shown in
                if !shown { NSApp.keyWindow?.makeFirstResponder(nil) }
            }
            // The Mac's Now Playing: the full-window player over the window, under the shell's menus, the shell's toasts
            // in its own band.
            .overlay { if nowPlaying { MacFullPlayer(app: app).toastBand(toasts) } }
            .task { await macPlayer?.run() }
            #endif
            // Under the player the screens aren't in use: their artwork timers (the hero's pages, the backdrops'
            // rotation) hold still, as while the app is away.
            .environment(\.appActive, appActive && !playerShown)
            #if os(iOS)
            // iPad's floating tab bar reads the shell's top safe area (`shellTop`); iPhone's shell is as it was.
            .modifier(PadShellTop())
            #elseif os(tvOS)
            .safeAreaInset(edge: .top, spacing: 0) {
                if TopLevelDestination.companion.selectedIn(backStack: screens) != nil { ShellNoticeLine(app: app) }
            }
            // The remote's Play/Pause that no screen takes (the player and the guide take their own) pauses the music or
            // plays it again, on Now Playing too; without music it does nothing.
            .onPlayPauseCommand { AppleAppPlatform.musicNowPlaying.remotePlayPause() }
            .onChange(of: tvScenePhase) { _, phase in
                if phase == .background { tvWasBackgrounded = true }
                guard phase == .active, tvWasBackgrounded else { return }
                tvWasBackgrounded = false
                guard !playerShown, !nowPlaying, shell.destinations.contains(.home) else { return }
                tvManageLibraries = false
                tvManagePreview = false
                tvRailReturnTarget = nil
                tvSettingsFromProfile = false
                tvRailEngaged = false
                tvOpeningSettings = false
                tvClosingSettings = false
                tvProfileActionsActive = false
                app.session.shell.openAtRoot(destination: .home)
                tvHomeResume += 1
            }
            .task(id: tvHomeResume) {
                guard tvHomeResume > 0 else { return }
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled else { return }
                tvHomeResume = 0
            }
            #endif
            .environment(\.musicChrome, music)
            #if !os(macOS)
            .fullScreenCover(isPresented: nowPlayingBinding(nowPlaying)) {
                NowPlayingScreen(app: app)
                    #if os(tvOS)
                    .onPlayPauseCommand { AppleAppPlatform.musicNowPlaying.remotePlayPause() }
                    #else
                    .downloadOverlays(app.session.downloads)
                    #endif
                    .mediaMenuHost(app.menu)
                    .toast(app.menu.message?.text, id: "menu.message", isError: app.menu.message?.isError == true, onShown: app.menu.menu.messageShown)
                    .environment(\.musicChrome, music)
                    .environment(\.cast, app.cast)
                    .castNotice(app.cast, shown: true)
                    .formFactorEnvironment(tv: appearance.tv)
                    .environment(\.visualEffects, appearance.visualEffects)
                    .environment(\.reducedEffects, reduced)
            }
            // The reduced tier puts the cover up and takes it down at once.
            .transaction(value: nowPlaying) { if reduced { $0.disablesAnimations = true } }
            #endif
            #if DEBUG
            .modifier(OverlaySample())
            #endif
            #if !os(tvOS)
            // The download flows' questions and a slow deletion's progress, wherever they are asked from.
            .downloadOverlays(app.session.downloads, presenting: !covered)
            #endif
            #if DEBUG && os(tvOS)
            .overlay { TopShelfProbe() }
            #endif
            #if DEBUG && os(macOS)
            .overlay { KeyboardFocusProbe() }
            #endif
            // Items' and playlists' menus, their questions and sheets.
            .mediaMenuHost(app.menu, presenting: !covered)
            .modifier(ShellPrompts(app: app, pinElsewhere: pinInPlayerCover(overPlayer)))
            // A sheet route on top of the shown stack (Seerr's request) over its screens; closing it pops it.
            .appSheet(item: layout.sheet.map(RouteKey.init), onDismiss: {
                if let sheet = layout.sheet { _ = app.navigator.pop(route: sheet) }
            }) { key in
                RouteView(app: app, route: key.route)
            }
            .modifier(ShellNotices(app: app, toasts: toasts))
            .watchNotices(app, relay: toasts)
            .userMenuNotices(app, relay: toasts)
            .formFactorEnvironment(tv: appearance.tv)
            .environment(\.visualEffects, appearance.visualEffects)
            .environment(\.reducedEffects, reduced)
            .environment(\.openRoute, app.openRoute)
            .onChange(of: appearance.visualEffects, initial: true) { _, effects in ArtworkPipeline.use(visualEffects: effects) }
            .background(Palette.background)
            // Back at the first destination's root (a remote's, a controller's B, the Mac's Escape) arms the exit.
            .toast(shell.exitPrompt ? T.shared.common.pressBackAgainToExit : nil, id: "shell.exitPrompt", in: toasts) {}
            .modifier(ShellMessages(app: app, music: music, toasts: toasts, covered: covered))
            // Casting: the receiver's pairing question over everything, the sender's control sheet (from the cast bar)
            // and its notices, while no cover is up over the shell (the player's and Now Playing's show their own).
            .castReceiverPrompt(app.cast)
            .castControls(app.cast, presenting: !covered && !playerShown)
            .castNotice(app.cast, shown: !covered && !playerShown, in: toasts)
            .environment(\.cast, app.cast)
            // Game controllers' menu key and Back (and on the Mac the window's Escape).
            #if os(macOS)
            .gamepadInput(app, playerShown: playerShown && overPlayer == nil, dismissPanel: dismissMacPanel)
            #else
            .gamepadInput(app, playerShown: playerShown && overPlayer == nil)
            #endif
            .task { await app.observe() }
            // The start's work that waits for the app's first frame (`afterFirstFrame`): the shell is on screen.
            .onAppear {
                app.platform.refreshVideoCapabilities()
                AfterFirstFrameKt.afterFirstFrame(graph: app.session.graph, platform: app.platform)
            }
            .task { for await value in app.session.notice { if let value { app.notice = value } } }
            .task { await music.observe() }
            .task { await libraries?.state.observe() }
            #if os(iOS)
            .environment(\.openTouchProfilePanel, openTouchProfilePanel)
            .accessibilityHidden(showingNavigationPicker)
            .overlay {
                ZStack {
                    if showingNavigationPicker {
                        touchNavigationPanel(navigationPicker, shell: shell)
                    }
                }
                .allowsHitTesting(showingNavigationPicker)
                .animation(.easeInOut(duration: 0.22), value: showingNavigationPicker)
            }
            .onChange(of: moreHeld(shell).contains(shell.selected), initial: true) { _, isSecondary in
                showingTouchSecondaryPage = isSecondary
            }
            .sheet(isPresented: $showingTouchSecondaryPage, onDismiss: {
                touchStandaloneLibraries = false
                let state = app.shell.state
                if moreHeld(state).contains(state.selected) { returnToMainTab() }
            }) {
                touchSecondaryPage(shell: app.shell.state)
                    .presentationDragIndicator(.visible)
            }
            .sheet(isPresented: $editingTouchHome) {
                HomeSectionsSheet(app: app, storedLayouts: $touchHomeLayouts)
                    .presentationBackground { Palette.navigationPanel(in: Rectangle()) }
            }
            .onChange(of: touchTab(shell, screens: screens), initial: true) { _, tab in
                if tab == .liveTv || [ShellTab.destination(.home), .destination(.libraries), .destination(.explore), .destination(.search)].contains(tab) {
                    lastMainTab = tab
                }
            }
            #elseif os(tvOS)
            .appSheet(isPresented: $showingNavigationPicker, id: "nav.picker", size: .list, onDismiss: {
                app.session.serverTasks.close()
                let action = afterNavigationPicker
                afterNavigationPicker = nil
                action?()
            }) {
                navigationPickerPage(navigationPicker, shell: shell)
            }
            #endif
            .onChange(of: shell.selected) { pickedTab = nil }
            .modifier(LibrarySelectionWatch(libraries: libraries) { pickedTab = nil })
            .onChange(of: highlightedTab(shell, screens: screens)) { pickedTab = nil }
            #if !os(tvOS)
            // The menus' destinations (`AppCommands`), but while the player is up.
            .focusedSceneValue(\.destinationPicker, playerShown ? nil : DestinationPicker(
                session: app.session, destinations: shell.destinations, language: InterfaceLocale.shared.tag.value as String,
                tv: appearance.tv
            ))
            #endif
            #if os(iOS)
            // The Playback menu's player while its cover is up.
            .playbackCommands(playerShown && coverShown && overPlayer == nil ? playback : nil)
            #endif
            #if os(macOS)
            .overlay {
                if playerShown, let playback {
                    PlayerScreen(playback: playback).id(ObjectIdentifier(playback))
                        .disabled(overPlayer != nil)
                        .castPlayerPicker(app.cast)
                        .castNotice(app.cast, shown: true)
                        // The overlay is outside the shell's environment: its cast button and "Casting from" line.
                        .environment(\.cast, app.cast)
                    pickerOverPlayer(overPlayer)
                }
            }
            #else
            .fullScreenCover(isPresented: playerBinding) {
                ZStack {
                    Palette.background.ignoresSafeArea()
                    if let playback {
                        PlayerScreen(playback: playback).id(ObjectIdentifier(playback))
                            .disabled(overPlayer != nil)
                            .castPlayerPicker(app.cast)
                            .castNotice(app.cast, shown: true)
                            .environment(\.cast, app.cast)
                    }
                    pickerOverPlayer(overPlayer)
                        .formFactorEnvironment(tv: appearance.tv)
                        .environment(\.visualEffects, appearance.visualEffects)
                        .environment(\.reducedEffects, reduced)
                }
            }
            .onChange(of: playerShown, initial: true) { _, shown in
                coverWait?.cancel()
                if shown, Self.sheetUp {
                    coverWait = Task { await showCoverAfterSheets() }
                } else if shown {
                    showCover()
                } else {
                    coverShown = false
                }
            }
            #endif
    }

    /// The required profile picker over the player (`BackStackLayout.overPlayer`), in a stack of its own for its Back.
    @ViewBuilder
    private func pickerOverPlayer(_ route: (any Route)?) -> some View {
        if let route {
            NavigationStack { RouteView(app: app, route: route) }
                .background(Palette.background.ignoresSafeArea())
                .pinPrompt(pinInPlayerCover(route) ? app.pin.state : nil, prompter: app.session.onboarding.pin)
        }
    }

    /// The shell can't present over the player's full-screen cover (iOS, tvOS): the picker over it asks for PINs.
    private func pinInPlayerCover(_ overPlayer: (any Route)?) -> Bool {
        #if os(macOS)
        false
        #else
        overPlayer != nil
        #endif
    }

    @ViewBuilder
    private func chrome(shell: ShellUiState, screens: [any Route], nowPlaying: Bool) -> some View {
        if TopLevelDestination.companion.selectedIn(backStack: screens) == nil {
            // Signing in, the required profile pick: no chrome.
            RouteStack(app: app, stack: screens, toasts: toasts)
        } else {
            #if os(macOS)
            // The Mac's own sidebar: a `TabView`'s sidebar rows carry no accessibility identifiers there, and the
            // player's overlay loses the keyboard to it.
            splitChrome(shell: shell, screens: screens, nowPlaying: nowPlaying)
            #elseif os(tvOS)
            tvChrome(shell: shell, screens: screens, nowPlaying: nowPlaying)
            #else
            touchChrome(shell: shell, screens: screens)
            #endif
        }
    }

    #if os(macOS)
    /// The sidebar (`Sidebar`) beside the shown destination's stack: on the Mac. With Always Keep
    /// Sidebar Open the sidebar stays shown: no toggle, and a collapse (View → Hide Sidebar, the divider dragged) is
    /// undone at once. On the Mac the music's playback bar floats over the detail and its side panel opens beside it
    /// (`macMusicPlayer`); while Now Playing (`nowPlaying`, on top of the stack) covers the window the toolbar hides.
    private func dismissMacPanel() -> Bool {
        if macProfileVisible {
            macProfileVisible = false
            return true
        }
        if app.backStack.last is RouteSettings, let macBrowseDestination {
            app.navigator.pick(destination: macBrowseDestination)
            return true
        }
        if !app.appearance.state.alwaysKeepSidebarOpen && (macRailFocused || (macRailHovered && !macRailSuppressHover)) {
            leaveMacRail()
            return true
        }
        return false
    }

    private func leaveMacRail() {
        macRailSuppressHover = macRailHovered
        macRailFocused = false
        macRailFocusRelease += 1
        NSApp.keyWindow?.makeFirstResponder(nil)
    }

    private func splitChrome(shell: ShellUiState, screens: [any Route], nowPlaying: Bool = false) -> some View {
        let keep = app.appearance.state.alwaysKeepSidebarOpen
        let covered = screens.last is RoutePlayer
        let current = TopLevelDestination.companion.selectedIn(backStack: screens)
        let settingsVisible = current == .settings
        let railExpanded = keep || macProfileVisible || settingsVisible || macRailFocused || (macRailHovered && !macRailSuppressHover)
        let railWidth: CGFloat = railExpanded ? 230 : 72
        let browseStack = settingsVisible
            ? macBrowseDestination.flatMap { app.stacks.state.stack(destination: $0) }
            : screens
        let visibleStack = browseStack.map { stack in
            showsLiveTv(shell, screens: stack) ? Array(stack.drop(while: { !($0 is RouteLiveTv) })) : stack
        }
        let reservedWidth: CGFloat = keep ? 230 : 72
        let panelInset = max(railWidth - reservedWidth, 0)
        let sidebar =
        Sidebar(
            app: app, destinations: shell.destinations, libraries: libraries, selection: selectionBinding(shell, screens: screens),
            covered: covered, liveTv: shell.liveTv, openProfile: {
                if settingsVisible, let macBrowseDestination {
                    app.navigator.pick(destination: macBrowseDestination)
                } else {
                    macProfileVisible.toggle()
                }
            },
            expanded: railExpanded,
            focusRequest: macRailFocusRequest, focusRelease: macRailFocusRelease,
            onFocusChanged: { macRailFocused = $0 }, leaveRail: leaveMacRail
        )
        .onHover { inside in
            macRailHovered = inside
            if !inside { macRailSuppressHover = false }
        }
        return NavigationSplitView(columnVisibility: $columns) {
            Color.clear
                .accessibilityHidden(true)
                .toolbar(removing: keep ? .sidebarToggle : nil)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { sidebarWidth = $0 }
                .navigationSplitViewColumnWidth(min: reservedWidth, ideal: reservedWidth, max: reservedWidth)
        } detail: {
            ZStack(alignment: .bottomLeading) {
                if let visibleStack, !visibleStack.isEmpty {
                    RouteStack(app: app, stack: visibleStack, toasts: settingsVisible ? nil : toasts, acceptsBack: !settingsVisible)
                        .disabled(settingsVisible || macProfileVisible)
                        .accessibilityHidden(settingsVisible || macProfileVisible)
                }
                if settingsVisible {
                    if let macBrowseDestination {
                        Palette.background.opacity(0.38)
                            .onTapGesture { app.navigator.pick(destination: macBrowseDestination) }
                            .accessibilityHidden(true)
                    }
                    VStack(spacing: 0) {
                        HStack {
                            Text(T.shared.common.settings)
                                .font(.headline)
                                .accessibilityAddTraits(.isHeader)
                                .accessibilityIdentifier("settings.mac.title")
                            Spacer()
                            if let macBrowseDestination {
                                Button {
                                    app.navigator.pick(destination: macBrowseDestination)
                                } label: {
                                    Image(systemName: "xmark")
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(T.shared.common.close)
                                .accessibilityIdentifier("settings.mac.close")
                            }
                        }
                        .padding(14)
                        RouteStack(app: app, stack: screens, toasts: toasts)
                    }
                    .frame(idealWidth: 620, maxWidth: 620, maxHeight: 640)
                    .background(Color(white: 0.08), in: RoundedRectangle(cornerRadius: 20))
                    .clipShape(RoundedRectangle(cornerRadius: 20))
                    .environment(\.colorScheme, .dark)
                    .padding(16)
                    .padding(.leading, panelInset)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("settings.mac.panel")
                } else if macProfileVisible {
                    Palette.background.opacity(0.38)
                        .onTapGesture { macProfileVisible = false }
                        .accessibilityHidden(true)
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            ProfileHeader(app: app).actions { macProfileVisible = false }
                        }
                        .padding(20)
                        .buttonStyle(.plain)
                    }
                    .frame(width: 320)
                    .frame(maxHeight: 320)
                    .background(Color(white: 0.08), in: RoundedRectangle(cornerRadius: 20))
                    .clipShape(RoundedRectangle(cornerRadius: 20))
                    .environment(\.colorScheme, .dark)
                    .padding(16)
                    .padding(.leading, panelInset)
                    .onExitCommand { macProfileVisible = false }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("nav.profile.panel")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onChange(of: current, initial: true) { _, destination in
                if let destination, destination != .settings { macBrowseDestination = destination }
                macProfileVisible = false
            }
        }
        .macMusicPlayer(macPlayer, chrome: music, sidebarWidth: columns == .detailOnly ? 0 : sidebarWidth, nowPlaying: nowPlaying)
        .overlay(alignment: .leading) {
            if columns != .detailOnly {
                sidebar
                    .frame(width: railWidth)
                    .frame(maxHeight: .infinity)
                    .background(.black)
            }
        }
        .toolbar(nowPlaying ? .hidden : .visible, for: .windowToolbar)
        // In full screen the screens come down with the title bar the pointer brings down at the screen's top edge.
        .fullScreenTitleBarDrop()
        .onAppear {
            ArrowFocus.shared.openSidebar = {
                guard columns != .detailOnly, !macRailFocused, !macProfileVisible,
                      !(app.backStack.first is RouteSettings), !(app.backStack.last is RoutePlayer) else { return false }
                macRailFocusRequest += 1
                return true
            }
        }
        .onDisappear { ArrowFocus.shared.openSidebar = nil }
        .onChange(of: keep, initial: true) { if keep { columns = .all } }
        // Not within the change: the split view is still collapsing.
        .onChange(of: columns) { if keep, columns != .all { DispatchQueue.main.async { columns = .all } } }
    }
    #endif

    #if os(tvOS)
    private func tvChrome(shell: ShellUiState, screens: [any Route], nowPlaying: Bool) -> some View {
        let selected: ShellTab = showsLiveTv(shell, screens: screens) ? .liveTv :
            (shell.selected == .libraries ? libraries?.state.state.selected.map { .library($0.globalKey) } : nil)
            ?? .destination(shell.selected)
        let showingSettings = screens.first is RouteSettings
        let manageVisible = tvManagePreview || tvManageLibraries
        let settingsPresented = showingSettings || tvOpeningSettings
        let settingsVisible = settingsPresented || manageVisible
        let drawerActive = settingsPresented || tvManageLibraries
        let previousStack = app.stacks.state.stack(destination: tvBackgroundDestination)
        let browseScreens = showingSettings
            ? (previousStack.flatMap { $0.isEmpty ? nil : $0 } ?? [tvBackgroundDestination.route])
            : screens
        let homeBehind = browseScreens.first is RouteHome
        // A swipe reaching column one must end before a new gesture can enter the rail.
        let libraryCardFocused = browseScreens.last is RouteLibraries && libraryPosition != .outside
        let takesExplicitRailEntry = browseScreens.last is RouteHome && tvHomeHasPosters || libraryCardFocused
        let canNavigateRail = !drawerActive && !tvClosingSettings && !nowPlaying && !(screens.last is RoutePlayer)
            && (!homeBehind || tvHomeReady || settingsVisible || showsLiveTv(shell, screens: screens))
            && (!takesExplicitRailEntry || tvRailEngaged)
        let settingsPage: (any Route)? = manageVisible
            ? RouteSettingsPage(page: .manageLibraries, arg: nil)
            : (showingSettings ? screens.last { !($0 is RoutePlayer || $0 is RouteNowPlaying) } : RouteSettings.shared)
        let closeManageLibraries = {
            guard tvManageLibraries else { return }
            tvRailReturnTarget = .editLibraries
            tvManagePreview = true
            tvManageLibraries = false
            tvRailEntry += 1
        }
        let closeSettings = {
            if let settingsPage, !(settingsPage is RouteSettings), app.navigator.pop(route: settingsPage) {
                return
            }
            if tvSettingsFromProfile {
                tvSettingsFromProfile = false
                tvRailEngaged = true
                tvRailReturnTarget = .profileSettings
                tvRailEntry += 1
                app.session.shell.select(destination: tvBackgroundDestination)
            } else if tvRailReturnTarget != .profileSettings {
                tvClosingSettings = true
                tvOpeningSettings = false
                tvRailEngaged = false
                app.session.shell.openAtRoot(destination: .home)
                tvContentEntry += 1
            }
        }
        let enterRail = {
            tvRailEngaged = true
            tvRailReturnTarget = nil
            tvRailEntry += 1
        }
        return ZStack(alignment: .leading) {
            RouteStack(app: app, stack: browseScreens, toasts: settingsVisible ? nil : toasts)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(.leading, TVNavigationRail.reservedWidth)
                .disabled(tvRailEngaged || tvProfileActionsActive || settingsVisible)
                .accessibilityHidden(drawerActive)
                .focusSection()
                .environment(\.tvHomeBackdrop, { tvHomeBackdropCard = $0 })
                .environment(\.tvHomeContentReady, { tvHomeReady = $0 })
                .environment(\.tvHomeHasPosters, { tvHomeHasPosters = $0 })
                .environment(\.openTVNavigationRail, enterRail)
                .environment(\.tvRailEngaged, tvRailEngaged)
                .environment(\.tvHomeResume, tvHomeResume)
                .environment(\.tvBrowseFocusRequest, tvContentEntry)
                .environment(\.tvAlphabetBack, $tvAlphabetBack)
                .onPreferenceChange(LibraryRailPosition.self) { libraryPosition = $0 }
                .background {
                    TVRailArrowPress(
                        direction: .leftArrow,
                        active: libraryCardFocused && libraryPosition == .first && !tvRailEngaged &&
                            !drawerActive && !settingsVisible && !nowPlaying && !tvProfileActionsActive,
                        followsSwipe: true, acceptsShortSwipe: true, action: enterRail
                    )
                    .frame(width: 0, height: 0)
                }
                .focusScope(tvContentFocus)
                .onExitCommand(perform: !settingsVisible && !tvProfileActionsActive &&
                    (selected != .destination(.home)) && browseScreens.count == 1 ? (tvAlphabetBack ?? enterRail) : nil)
                .task(id: tvContentEntry) {
                    guard tvContentEntry > 0, !settingsVisible, !tvProfileActionsActive,
                          !(browseScreens.last is RouteHome) else { return }
                    let moves = FocusRestore.userMoves
                    await Task.yield()
                    guard !Task.isCancelled, FocusRestore.userMoves == moves else { return }
                    resetTVFocus(in: tvContentFocus)
                }

            if settingsVisible, let settingsPage {
                GeometryReader { geometry in
                    let margin: CGFloat = 22
                    let availableHeight = max(0, geometry.size.height - 2 * margin)
                    let estimatedListHeight = CGFloat(libraries?.state.state.libraries.count ?? 0) * 60 + 28
                    let panelHeight = min(availableHeight, (tvManageListHeight ?? estimatedListHeight) + 78)
                    let anchorBottom = tvManageRowFrame.isEmpty ? geometry.size.height - margin : tvManageRowFrame.maxY
                    let panelTop = max(margin, min(anchorBottom, geometry.size.height - margin) - panelHeight)
                    RouteView(app: app, route: settingsPage)
                        .toastBand(toasts)
                        .environment(\.tvSettingsWorkspace, true)
                        .environment(\.tvLibraryPreview, manageVisible && !tvManageLibraries)
                        .environment(\.tvLibraryListHeightChanged, manageVisible ? { tvManageListHeight = $0 } : nil)
                        .tvSettingsDrawerSurface(height: manageVisible ? panelHeight : nil, top: manageVisible ? panelTop : margin)
                        .focusSection()
                        .focusScope(tvManageFocus)
                        .task(id: drawerActive) {
                            guard drawerActive else { return }
                            await Task.yield()
                            guard !Task.isCancelled else { return }
                            resetTVFocus(in: tvManageFocus)
                        }
                        .disabled(tvProfileActionsActive || (manageVisible && !tvManageLibraries))
                        .background {
                            TVRailArrowPress(direction: .leftArrow, active: settingsPage is RouteSettings,
                                             followsSwipe: true, action: closeSettings)
                                .frame(width: 0, height: 0)
                        }
                        .onExitCommand(perform: tvManageLibraries ? closeManageLibraries : showingSettings ? closeSettings : nil)
                }
            }

            TVNavigationRail(
                app: app, destinations: shell.destinations, liveTv: shell.liveTv,
                nowPlaying: music.state.state.railItem, casting: app.cast.senderState.state.casting,
                selected: selected, libraries: libraries?.state.state,
                canNavigate: canNavigateRail, entersFromLibrary: browseScreens.last is RouteLibraries,
                drawerOpen: drawerActive, engaged: tvRailEngaged, focusRequest: tvRailEntry, returnTarget: tvRailReturnTarget,
                resumeRequest: tvHomeResume,
                onEnter: enterRail,
                onReturnFocus: { target in
                    guard tvRailReturnTarget == target else { return }
                    if target == .editLibraries { tvManagePreview = true }
                    tvRailReturnTarget = nil
                },
                onExit: {
                    tvRailEngaged = false
                    tvContentEntry += 1
                },
                onManagePreview: { shown in
                    if !tvManageLibraries && tvRailReturnTarget != .editLibraries { tvManagePreview = shown }
                },
                onManageRowFrame: { tvManageRowFrame = $0 },
                onManageLibraries: { tvManageLibraries = true },
                onProfileActionsActive: { tvProfileActionsActive = $0 },
                onPick: { tab in
                    switch tab {
                    case .nowPlaying: music.store.open()
                    case .casting: app.cast.sender.openControls()
                    case .destination(.settings):
                        tvSettingsFromProfile = true
                        tvOpeningSettings = true
                        tvManagePreview = false
                        app.navigator.select(destination: .settings, screen: nil)
                    default:
                        tvRailEngaged = false
                        selectionBinding(shell, screens: screens).wrappedValue = tab
                        tvContentEntry += 1
                    }
                }
            )
        }
        .coordinateSpace(name: TVNavigationRail.coordinateSpace)
        .background {
            TVRailArrowPress(direction: .leftArrow, active: tvManageLibraries, followsSwipe: true, action: closeManageLibraries)
                .frame(width: 0, height: 0)
        }
        .ignoresSafeArea(.container, edges: .leading)
        .onChange(of: showingSettings) {
            if showingSettings { tvOpeningSettings = false }
        }
        .task(id: tvClosingSettings && !showingSettings) {
            guard tvClosingSettings, !showingSettings else { return }
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            tvClosingSettings = false
        }
        .onChange(of: shell.selected, initial: true) { _, current in
            if current != .settings { tvBackgroundDestination = current }
        }
        .background(alignment: .top) {
            if homeBehind, !showsLiveTv(shell, screens: screens), let card = tvHomeBackdropCard {
                let art = card.backdrops.isEmpty ? (card.blurred ? nil : card.artwork).map { [$0] } ?? [] : card.backdrops
                Backdrop(key: card.id, backdrops: art)
                    .environment(\.appActive, appActive && !tvRailEngaged && !drawerActive)
            }
        }
    }
    #endif

    /// Destinations presented separately from the online iPhone and iPad tab bar.
    private func moreHeld(_ shell: ShellUiState) -> [TopLevelDestination] {
        #if os(iOS)
        guard shell.destinations.contains(.home) else { return [] }
        return shell.destinations.filter {
            $0 == .downloads || $0 == .settings
        }
        #else
        return []
        #endif
    }

    private func showsLiveTv(_ shell: ShellUiState, screens: [any Route]) -> Bool {
        shell.liveTv && screens.contains { $0 is RouteLiveTv }
    }

    #if os(iOS)
    private func touchTab(_ shell: ShellUiState, screens: [any Route]) -> ShellTab {
        if showsLiveTv(shell, screens: screens) { return .liveTv }
        let destination = TopLevelDestination.companion.selectedIn(backStack: screens) ?? shell.selected
        return moreHeld(shell).contains(destination) ? lastMainTab : .destination(destination)
    }

    private func touchChrome(shell: ShellUiState, screens: [any Route]) -> some View {
        let tab = touchTab(shell, screens: screens)
        let shown = tab == .liveTv ? TopLevelDestination.home : touchDestination(tab)
        let destinations = shell.destinations.filter { !moreHeld(shell).contains($0) }
        let current = TopLevelDestination.companion.selectedIn(backStack: screens)
        return ZStack {
            ForEach(destinations, id: \.self) { destination in
                if shown == destination || visitedTouchTabs.contains(destination) {
                    let stored = destination == current ? screens : app.stacks.state.stack(destination: destination) ?? []
                    // The shared navigator stores Live TV on Home; give it its own visual root in the tab bar.
                    let stack = destination == .home && tab == .liveTv
                        ? Array(stored.drop(while: { !($0 is RouteLiveTv) })) : stored
                    VStack(spacing: 0) {
                        ShellNoticeLine(app: app)
                        RouteStack(app: app, stack: stack.isEmpty ? [destination.route] : stack,
                                   toasts: shown == destination ? toasts : nil,
                                   acceptsBack: shown == destination && destination == current)
                    }
                    .environment(\.touchBottomContentClearance, 82)
                    .opacity(shown == destination ? 1 : 0)
                    .allowsHitTesting(shown == destination)
                    .accessibilityHidden(shown != destination)
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            touchBar(destinations: destinations, liveTv: shell.liveTv, selected: tab)
        }
        .onChange(of: shown, initial: true) { _, destination in
            if let destination { visitedTouchTabs.insert(destination) }
        }
    }

    private func touchDestination(_ tab: ShellTab) -> TopLevelDestination? {
        if case .destination(let destination) = tab { return destination }
        return nil
    }

    private func touchBar(destinations: [TopLevelDestination], liveTv: Bool, selected: ShellTab) -> some View {
        let showSearch = destinations.contains(.search)
        return GeometryReader { geometry in
            let roomy = geometry.size.width >= 650
            touchBarRow(destinations: destinations, liveTv: liveTv, selected: selected, showSearch: showSearch,
                        searchSpace: roomy ? 68 : 53, maxBarWidth: roomy ? 580 : 370)
                .padding(.horizontal, 10)
                .frame(maxHeight: .infinity)
        }
        .frame(height: 62)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("nav.touch.bar")
    }

    private func touchBarRow(
        destinations: [TopLevelDestination], liveTv: Bool, selected: ShellTab, showSearch: Bool,
        searchSpace: CGFloat, maxBarWidth: CGFloat
    ) -> some View {
        let highlighted = showingNavigationPicker && navigationPicker == .libraries ? .destination(.libraries) : selected
        return ZStack(alignment: .trailing) {
            HStack(spacing: 2) {
                ForEach(destinations.filter { $0 != .search && $0 != .explore }, id: \.self) { destination in
                    touchBarDestination(destination, selected: highlighted)
                }
                if liveTv {
                    touchBarButton(T.shared.navigation.liveTv, symbol: "tv", id: "nav.liveTv", tab: .liveTv, selected: highlighted)
                }
                if destinations.contains(.explore) { touchBarDestination(.explore, selected: highlighted) }
            }
            .padding(7)
            .background { Palette.navigationPanel(in: Capsule()) }
            .frame(maxWidth: maxBarWidth)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("nav.touch.main")
            .padding(.horizontal, showSearch ? searchSpace : 0)
            .frame(maxWidth: .infinity)

            if showSearch {
                touchBarButton(T.shared.common.search, symbol: "magnifyingglass", id: "nav.search",
                               tab: .destination(.search), selected: highlighted, iconOnly: true)
                    .background { Palette.navigationPanel(in: Circle()) }
            }
        }
    }

    private func touchBarDestination(_ destination: TopLevelDestination, selected: ShellTab) -> some View {
        touchBarButton(destination.label, symbol: destination.systemImage, id: destination.accessibilityId,
                       tab: .destination(destination), selected: selected)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: {
                if destination == .libraries { touchLibraryAnchor = $0 }
            }
    }

    private func touchBarButton(
        _ title: String, symbol: String, id: String, tab: ShellTab, selected: ShellTab, iconOnly: Bool = false
    ) -> some View {
        Button {
            switch tab {
            case .destination(.libraries):
                navigationPicker = .libraries
                showingNavigationPicker = true
            case .destination(let destination):
                if destination == .home, app.stacks.state.stack(destination: .home)?.contains(where: { $0 is RouteLiveTv }) == true {
                    app.session.shell.openAtRoot(destination: .home)
                } else {
                    app.session.shell.select(destination: destination)
                }
            case .liveTv:
                app.session.shell.openLiveTv()
            default:
                break
            }
        } label: {
            VStack(spacing: 3) {
                Image(systemName: symbol).font(.system(size: iconOnly ? 20 : 17, weight: .semibold))
                if !iconOnly {
                    Text(title)
                        .font(.caption2.weight(.semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.65)
                }
            }
            .frame(maxWidth: iconOnly ? nil : .infinity)
            .frame(width: iconOnly ? 44 : nil, height: 44)
            .foregroundStyle(.white)
            .opacity(selected == tab ? 1 : 0.8)
            .background(selected == tab ? Color.white.opacity(0.16) : .clear,
                        in: Capsule())
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityIdentifier(id)
        .accessibilityAddTraits(selected == tab ? .isSelected : [])
    }
    #endif

    /// The chrome's selection: the shown destination (More while it is one More holds, `moreHeld`), or in a sidebar the
    /// row the screen on top belongs to (`highlightedTab`), else the library selected in Libraries while it shows. A pick
    /// (the selected one too) goes through the shell (`ShellStore.select`); a library picks Libraries with it selected;
    /// More opens its picker and leaves the selection as it was. The picked tab holds until the shell's state follows
    /// (`pickedTab`): handed the old selection meanwhile, Apple TV's tab bar switched back and forth and its focus fell
    /// into the new tab's screen.
    private func selectionBinding(_ shell: ShellUiState, screens: [any Route]) -> Binding<ShellTab> {
        Binding(
            get: {
                if let pickedTab { return pickedTab }
                if showsLiveTv(shell, screens: screens) { return .liveTv }
                #if os(iOS)
                let sidebar = false
                #elseif os(macOS)
                let sidebar = true
                #else
                let sidebar = false
                #endif
                if sidebar, let highlighted = highlightedTab(shell, screens: screens) { return highlighted }
                if sidebar, shell.selected == .libraries,
                   let key = libraries?.state.state.selected?.globalKey {
                    return .library(key)
                }
                #if os(iOS)
                if moreHeld(shell).contains(shell.selected) { return lastMainTab }
                #endif
                return .destination(shell.selected)
            },
            set: { tab in
                switch tab {
                case .destination(let destination):
                    #if !os(macOS)
                    if destination == .libraries {
                        navigationPicker = .libraries
                        showingNavigationPicker = true
                        return
                    }
                    #endif
                    if destination == .home, app.stacks.state.stack(destination: .home)?.contains(where: { $0 is RouteLiveTv }) == true {
                        pickedTab = nil
                        app.session.shell.openAtRoot(destination: .home)
                        return
                    }
                    pickedTab = tab
                    app.session.shell.select(destination: destination)
                case .library(let key):
                    pickedTab = tab
                    app.session.pickLibrary(globalKey: key)
                case .more:
                    #if !os(macOS)
                    navigationPicker = .more
                    showingNavigationPicker = true
                    #endif
                case .liveTv:
                    pickedTab = nil
                    app.session.shell.openLiveTv()
                case .nowPlaying, .casting:
                    break
                }
            }
        )
    }

    #if !os(macOS)
    #if os(iOS)
    private func openManageLibraries() {
        touchStandaloneLibraries = true
        app.navigator.select(destination: .settings, screen: RouteSettingsPage(page: .manageLibraries, arg: nil))
    }
    #endif

    private func pickFromNavigation(_ action: @escaping () -> Void) {
        #if os(iOS)
        showingNavigationPicker = false
        app.session.serverTasks.close()
        action()
        #else
        afterNavigationPicker = action
        showingNavigationPicker = false
        #endif
    }

    #if os(tvOS)
    private func navigationPickerPage(_ picker: NavigationPicker, shell: ShellUiState) -> some View {
        let title = picker == .libraries ? TopLevelDestination.libraries.label : T.shared.navigation.more
        return SheetPage(id: picker == .libraries ? "nav.libraries.picker" : "nav.more.picker", title: title, close: SheetAction(title: T.shared.common.close, id: "nav.picker.close") {
            showingNavigationPicker = false
        }) {
            navigationPickerList(picker, shell: shell)
        }
    }

    #endif

    #if os(iOS)
    private func openTouchProfilePanel() {
        navigationPicker = .more
        showingNavigationPicker = true
    }

    private func returnToMainTab() {
        if case .destination(let destination) = lastMainTab {
            app.session.shell.select(destination: destination)
        } else {
            app.session.shell.openLiveTv()
        }
    }

    private func touchSecondaryPage(shell: ShellUiState) -> some View {
        let destination = shell.selected
        let stack = app.stacks.state.stack(destination: destination) ?? []
        let standaloneLibraries = touchStandaloneLibraries && (stack.last as? RouteSettingsPage)?.page == .manageLibraries && stack.count == 2
        return VStack(spacing: 0) {
            if destination != .settings && stack.count <= 1 {
                touchPageHeader(destination.label)
            }
            RouteStack(app: app, stack: standaloneLibraries ? Array(stack.suffix(1)) : (stack.isEmpty ? [destination.route] : stack),
                       toasts: toasts)
        }
        .environment(\.touchSettingsPresented, destination == .settings)
        .environment(\.isInSheet, true)
        .preferredColorScheme(destination == .settings ? .dark : nil)
        .presentationBackground {
            if destination == .settings {
                Palette.navigationPanel(in: Rectangle())
            } else {
                Rectangle().fill(.regularMaterial)
            }
        }
    }

    private func touchPageHeader(_ title: String) -> some View {
        Text(title)
            .font(.headline)
            .accessibilityAddTraits(.isHeader)
            .accessibilityAction(.escape) { showingTouchSecondaryPage = false }
            .frame(maxWidth: .infinity, minHeight: 45)
            .contentShape(Rectangle())
            .accessibilityIdentifier("settings.sheet.heading")
            .simultaneousGesture(DragGesture(minimumDistance: 14).onEnded { drag in
                if drag.translation.height > 45 && drag.translation.height > abs(drag.translation.width) {
                    showingTouchSecondaryPage = false
                }
            })
            .padding(.top, 12)
    }

    private func touchNavigationPanel(_ picker: NavigationPicker, shell: ShellUiState) -> some View {
        let libraryPanel = picker == .libraries
        let profile = app.userMenu.state
        let name = profile.active?.name ?? T.shared.profiles.sectionTitle
        let close = { pickFromNavigation {} }
        let libraryRows = libraries?.state.state.railEntries(hiddenOnes: false).compactMap(\.libraryRow) ?? []
        let profileActions = profile.actions.filter { $0 != .logout }
        let secondary = moreHeld(shell).filter { $0 != .settings }
        let profileRows = secondary.count + profileActions.count + (profile.actions.contains(.logout) ? 4 : 3)
        let panelHeight = libraryPanel ? CGFloat(libraryRows.count + 1) * 45 + 12 : CGFloat(profileRows) * 45 + 68
        return GeometryReader { geometry in
            let origin = geometry.frame(in: .global).origin
            let width = min(libraryPanel ? 228.0 : 250.0, geometry.size.width - 24)
            let anchorX = touchLibraryAnchor.isEmpty ? geometry.size.width / 2 : touchLibraryAnchor.midX - origin.x
            let libraryCenter = max(width / 2 + 12, min(geometry.size.width - width / 2 - 12, anchorX))
            let libraryInset = min(100, max(72, geometry.size.height - touchLibraryAnchor.minY + origin.y + 13))
            ZStack(alignment: libraryPanel ? .bottomLeading : .topTrailing) {
                Button(action: close) { Color.clear.ignoresSafeArea().contentShape(Rectangle()) }
                    .buttonStyle(.plain)
                    .accessibilityHidden(true)

                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 1) {
                        if libraryPanel {
                            ForEach(libraryRows, id: \.library.globalKey) { row in
                                let library = row.library
                                touchPanelRow(library.title, symbol: library.kind.librarySymbol,
                                    id: "nav.library.\(library.globalKey)") {
                                    pickFromNavigation { app.session.pickLibrary(globalKey: library.globalKey) }
                                }
                            }
                            touchPanelRow(T.shared.libraries.manageLibraries, symbol: "slider.horizontal.3", id: "nav.library.manage") {
                                pickFromNavigation(openManageLibraries)
                            }
                        } else {
                            HStack(spacing: 10) {
                                ProfileAvatar(name: name, url: profile.active?.avatarUrl, size: 34)
                                Text(name).font(.headline).foregroundStyle(.white)
                            }
                            .padding(10)
                            touchPanelRow(T.shared.discover.editHomeSections, symbol: "slider.horizontal.3", id: "home.sections.edit") {
                                pickFromNavigation { editingTouchHome = true }
                            }
                            ForEach(secondary, id: \.self) { destination in
                                touchPanelRow(destination.label, symbol: destination.systemImage, id: "nav.more.\(destination.accessibilityId)") {
                                    pickFromNavigation { app.session.shell.select(destination: destination) }
                                }
                            }
                            let room = app.watchToolbar.state
                            touchPanelRow(room.label, symbol: room.inSession ? "person.2.fill" : "person.2", id: "nav.more.watchTogether") {
                                pickFromNavigation { app.navigator.navigate(route: RouteWatchTogether.shared) }
                            }
                            ForEach(profileActions, id: \.self) { action in
                                let settings = action == .settings
                                touchPanelRow(action.label, symbol: settings ? "gearshape" : "person.2", id: settings ? "nav.more.nav.settings" : "home.userMenu.manage") {
                                    pickFromNavigation { app.session.userMenu.act(action: action) }
                                }
                            }
                            touchPanelRow(T.shared.screens.switchProfile, symbol: "arrow.left.arrow.right", id: "home.userMenu.switch") {
                                pickFromNavigation { app.navigator.navigate(route: RouteProfilePicker(required: false, manage: false)) }
                            }
                            if profile.actions.contains(.logout) {
                                touchPanelRow(UserMenuAction.logout.label, symbol: "rectangle.portrait.and.arrow.right", id: "home.userMenu.logout") {
                                    pickFromNavigation { app.session.userMenu.act(action: .logout) }
                                }
                            }
                        }
                    }
                    .padding(6)
                }
                .frame(width: width, height: min(panelHeight, max(100, geometry.size.height - 86)))
                .background {
                    Palette.navigationPanel(in: RoundedRectangle(cornerRadius: 14))
                }
                .clipShape(RoundedRectangle(cornerRadius: 14))
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier(libraryPanel ? "nav.libraries.picker" : "nav.more.picker")
                .accessibilityAction(.escape, close)
                .simultaneousGesture(DragGesture(minimumDistance: 18).onEnded { drag in
                    let movement = drag.translation
                    if movement.width > 48 && movement.width > abs(movement.height) { close() }
                })
                .padding(.leading, libraryPanel ? libraryCenter - width / 2 : 0)
                .padding(.bottom, libraryPanel ? libraryInset : 0)
                .padding(.trailing, libraryPanel ? 0 : 14)
                .padding(.top, libraryPanel ? 0 : 46)
                .transition(.opacity)
            }
        }
    }

    private func touchPanelRow(
        _ title: String, subtitle: String? = nil, symbol: String, id: String, action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: symbol)
                    .font(.subheadline)
                    .foregroundStyle(.white)
                    .frame(width: 24)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.subheadline.weight(.medium)).foregroundStyle(.white)
                    if let subtitle {
                        Text(subtitle).font(.caption).foregroundStyle(.white.opacity(0.7))
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
    #endif

    #if os(tvOS)
    private func navigationPickerList(_ picker: NavigationPicker, shell: ShellUiState) -> some View {
        List {
            if picker == .libraries {
                if let state = libraries?.state.state {
                    let sections = state.railSections(hiddenOnes: false)
                    ForEach(Array(sections.enumerated()), id: \.offset) { _, section in
                        Section {
                            ForEach(section.rows, id: \.library.globalKey) { row in
                                Button {
                                    pickFromNavigation { app.session.pickLibrary(globalKey: row.library.globalKey) }
                                } label: {
                                    Label(row.library.title, systemImage: row.library.kind.librarySymbol)
                                }
                                .accessibilityIdentifier("nav.library.\(row.library.globalKey)")
                            }
                        } header: {
                            if let heading = section.heading { Text(heading) }
                        }
                    }
                }
                #if os(iOS)
                Button {
                    pickFromNavigation(openManageLibraries)
                } label: {
                    Label(T.shared.libraries.manageLibraries, systemImage: "pencil")
                }
                .accessibilityIdentifier("nav.library.manage")
                #else
                Button(TopLevelDestination.libraries.label) {
                    pickFromNavigation { app.session.shell.openAtRoot(destination: .libraries) }
                }
                .accessibilityIdentifier("nav.library.browse")
                #endif
            } else {
                ForEach(moreHeld(shell), id: \.self) { destination in
                    Button {
                        pickFromNavigation { app.session.shell.select(destination: destination) }
                    } label: {
                        Label(destination.label, systemImage: destination.systemImage)
                    }
                    .accessibilityAddTraits(destination == shell.selected ? .isSelected : [])
                    .accessibilityIdentifier("nav.more.\(destination.accessibilityId)")
                }
                let room = app.watchToolbar.state
                Button {
                    pickFromNavigation { app.navigator.navigate(route: RouteWatchTogether.shared) }
                } label: {
                    Label(room.label, systemImage: room.inSession ? "person.2.fill" : "person.2")
                }
                .accessibilityIdentifier("nav.more.watchTogether")
                ServerTasksButton(app: app)
                HomeUserMenu(app: app)
                #if os(tvOS)
                Button(T.shared.common.refresh, systemImage: "arrow.clockwise") {
                    pickFromNavigation { app.session.home(route: RouteHome.shared)?.refresh() }
                }
                .accessibilityIdentifier("home.refresh")
                #endif
            }
        }
    }

    #endif

    private enum NavigationPicker: Equatable {
        case libraries, more
    }
    #endif

    /// The row the screen on top of `screens` belongs to (`TopLevelDestination.highlightedIn`): under Libraries the
    /// library it stands for (`highlightedLibrary`: the library a title was opened under or belongs to, an artist's,
    /// album's or playlist's music library, Libraries' selected one), else its destination where that isn't the shown
    /// one; nil where the shown destination's row is the one, and on Apple TV, whose tab bar shows only over a
    /// destination's root.
    private func highlightedTab(_ shell: ShellUiState, screens: [any Route]) -> ShellTab? {
        #if os(tvOS)
        return nil
        #else
        let companion = TopLevelDestination.companion
        guard let destination = companion.highlightedIn(screens: screens, shown: shell.destinations) else { return nil }
        if destination == .libraries,
           let library = companion.highlightedLibrary(
               screens: screens,
               shown: shell.destinations,
               libraries: libraries?.state.state.libraries ?? [],
               placed: app.stacks.state.libraries,
               selected: libraries?.state.state.selected
           ) {
            return .library(library.globalKey)
        }
        return destination == shell.selected ? nil : .destination(destination)
        #endif
    }

    /// Now Playing's cover (the Mac's sheet) while it is the top screen; dismissing it pops it.
    private func nowPlayingBinding(_ shown: Bool) -> Binding<Bool> {
        Binding(get: { shown }, set: { if !$0 { _ = app.navigator.pop(route: RouteNowPlaying.shared) } })
    }

    #if !os(macOS)
    /// The player's cover: dismissed by the system (a swipe, the remote's Menu), it pops the player's route.
    private var playerBinding: Binding<Bool> {
        Binding(get: { coverShown }, set: { shown in
            guard !shown else { return }
            coverShown = false
            _ = app.navigator.pop(route: RoutePlayer.shared)
        })
    }

    /// Puts the player's cover up: on tvOS at once, as the system player comes up.
    private func showCover() {
        #if os(tvOS)
        withTransaction(\.disablesAnimations, true) { coverShown = true }
        #else
        coverShown = true
        #endif
    }

    /// Puts the player's cover up once no sheet is over the shell: a presentation can't come from a view that is
    /// already presenting, and SwiftUI drops it rather than waiting (the play queue's loading sheet is still up as its
    /// playback starts).
    private func showCoverAfterSheets() async {
        while Self.sheetUp {
            try? await Task.sleep(for: .milliseconds(50))
            if Task.isCancelled { return }
        }
        showCover()
    }

    /// A sheet, alert or cover is presented over the app's window.
    private static var sheetUp: Bool {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }
            .contains { $0.rootViewController?.presentedViewController != nil }
    }
    #endif
}

/// A row of the chrome: a destination, or in iPad's and the Mac's sidebars a library of Libraries (its global key).
enum ShellTab: Hashable {
    case destination(TopLevelDestination)
    case library(String)
    /// More shows a destination picked from its sheet.
    case more
    case liveTv
    /// Apple TV's Now Playing tab, while music plays.
    case nowPlaying
    /// Apple TV's Casting tab, while this device casts (`CastTabPage`).
    case casting
}

/// The rating sheet an item menu's Rate opened, and the PIN the profiles ask for, over every screen and the sign-in's;
/// over the player's cover the picker there asks it itself (`pinElsewhere`, `pickerOverPlayer`). Their own view, so a
/// prompt coming or going doesn't rebuild the shell.
private struct ShellPrompts: ViewModifier {
    let app: AppModel
    let pinElsewhere: Bool

    func body(content: Content) -> some View {
        content
            .ratingSheet(store: app.ratingSheet.state?.store, backend: app.ratingSheet.state?.backend ?? .plex) {
                app.session.closeRatingSheet()
            }
            .metadataMenuOverlays(app.session.metadata)
            .pinPrompt(pinElsewhere ? nil : app.pin.state, prompter: app.session.onboarding.pin)
    }
}

/// A message from a sheet that closed itself, or from the session (an edit saved or failed), and a link's message, over
/// the screen they were on. Their own view, so a message doesn't rebuild the shell.
private struct ShellNotices: ViewModifier {
    let app: AppModel
    let toasts: ToastRelay

    func body(content: Content) -> some View {
        content
            .toast(app.notice?.text, id: "app.notice", isError: app.notice?.isError == true, in: toasts) {
                app.notice = nil
                app.session.noticeShown()
            }
            .toast(app.linkMessage, id: "app.linkMessage", in: toasts) {
                if let shown = app.linkMessage { app.session.links.dismissMessage(shown: shown) }
            }
    }
}

/// The menus', the reconnection's and the music's messages; the menus' while no cover is up (`covered`: Now Playing's
/// shows its own). Their own view, so a message doesn't rebuild the shell.
private struct ShellMessages: ViewModifier {
    let app: AppModel
    let music: MusicChromeModel
    let toasts: ToastRelay
    let covered: Bool

    func body(content: Content) -> some View {
        content
            .toast(
                covered ? nil : app.menu.message?.text, id: "menu.message", isError: app.menu.message?.isError == true, in: toasts,
                onShown: app.menu.menu.messageShown
            )
            .toast(app.reconnect.state.message, id: "shell.reconnect.message", in: toasts) { app.session.reconnect.messageShown() }
            .toast(music.message?.text, id: "music.message", isError: music.message?.error == true, in: toasts) { music.message = nil }
    }
}

/// Calls `changed` as the library selected in Libraries changes, reading the selection in a view of its own.
private struct LibrarySelectionWatch: ViewModifier {
    let libraries: StoreModel<LibrariesScreenStore, LibrariesUiState>?
    let changed: () -> Void

    func body(content: Content) -> some View {
        content.onChange(of: libraries?.state.state.selected?.globalKey) { changed() }
    }
}

extension LibraryListEntry {
    var libraryRow: LibraryListEntryRow? { self as? LibraryListEntryRow }
}

extension LibrariesUiState {
    /// The sidebars' sections of the rail's libraries (`railEntries`, the libraries menu's grouping): a server's name
    /// over its libraries where the list groups them by server (several servers), else one section without a name.
    func railSections(hiddenOnes: Bool) -> [(heading: String?, rows: [LibraryListEntryRow])] {
        var sections: [(heading: String?, rows: [LibraryListEntryRow])] = []
        for entry in railEntries(hiddenOnes: hiddenOnes) {
            if let header = entry as? LibraryListEntryHeader {
                sections.append((header.serverName, []))
            } else if let row = entry.libraryRow {
                if sections.isEmpty { sections.append((nil, [])) }
                sections[sections.count - 1].rows.append(row)
            }
        }
        return sections
    }
}

extension TopLevelDestination {
    /// This destination's SF Symbol in the tab bar and the sidebar.
    var systemImage: String {
        switch self {
        case .home: "house"
        case .libraries: "books.vertical"
        case .downloads: "arrow.down.circle"
        case .explore: "safari"
        case .search: "magnifyingglass"
        case .settings: "gearshape"
        }
    }

    /// This destination's accessibility identifier in the tab bar and the sidebar (`nav.home`).
    var accessibilityId: String { "nav.\(name.lowercased())" }
}
