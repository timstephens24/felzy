import SwiftUI
import FelzyKit

/// Home: Continue Watching first, then the hubs, each a
/// shelf (`HubShelf`). Nothing sits above the first shelf: no header and no bar buttons on any device; Refresh is also
/// ⌘R and pull to refresh. While Home loads, a loading shelf in Continue Watching's place (titled, in its cards' shape,
/// as tall as its row) and loading shelves in the hubs'; the error with Retry or the empty state in the hubs' place.
/// A card opens its item
/// (Continue Watching's play directly, asking first which copy when the row merged several); its menu is the item's
/// (`MediaMenu`); a hub with more opens its View all from its heading's link or its last card (`HubShelf`). On Apple TV
/// and wide windows the focused item's backgrounds fade in and turn behind the top of the page (`Backdrop`).
///
/// Focus: on Apple TV the first card (Continue Watching's, else the first hub's) takes focus once Home has one, held
/// while Home loads, unless the user moved focus while Home was on top (the tab bar, a shortcut): a first focus asked
/// for while another screen is over Home (the profile picker after a switch) lands when that screen goes
/// (`ScreenFirstFocus`); Up from the top shelf reaches the tab bar. Off Apple TV nothing has focus under touch; Tab into
/// the page lands on that same first card, from where the arrows move along and between the shelves. A card's row changing under focus (Continue Watching moving
/// the card just played to its front) keeps focus on it (`followFocus`).
struct HomeView: View {
    let app: AppModel
    let route: any Route

    @State private var model: StoreModel<HomeStore, HomeUiState>?
    #if os(tvOS)
    @Environment(\.openTVNavigationRail) private var openTVNavigationRail
    @Environment(\.tvBrowseFocusRequest) private var tvBrowseFocusRequest
    @Environment(\.tvHomeResume) private var tvHomeResume
    @Environment(\.tvRailEngaged) private var tvRailEngaged
    #endif
    @State private var firstFocus = ScreenFirstFocus(pending: true)
    @FocusState private var focus: String?
    /// The card focus lost without a replacement in its row, still followed on the row's next change (`followFocus`).
    @State private var displaced: MediaCardUi?
    /// The card focus was last moved to by `follow`, not by the user, until the user moves it.
    @State private var followed: String?
    /// The card that last had focus: the one `follow` follows when the row changes while focus is away (the app in the
    /// background, the focused card gone before the change reached the view).
    @State private var lastFocus: String?
    /// The card focus is on, whose backgrounds the backdrop shows once focus rests.
    @State private var backdropCard: MediaCardUi?
    #if os(tvOS)
    @Environment(\.tvHomeBackdrop) private var updateTVHomeBackdrop
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var presentedSpotlight: MediaCardUi?
    @Environment(\.tvHomeContentReady) private var updateTVHomeContentReady
    @Environment(\.tvHomeHasPosters) private var updateTVHomeHasPosters
    #endif
    @Environment(\.formFactor) private var formFactor
    #if os(iOS)
    @Environment(\.touchBottomContentClearance) private var touchBottomContentClearance
    #endif
    @Environment(\.dimens) private var dimens

    #if !os(macOS)
    @AppStorage("homeSectionLayouts") private var storedLayouts = Data()
    @State private var editingSections = false
    @Environment(\.screenSides) private var sides

    private var sectionLayout: HomeSectionLayout {
        HomeSectionLayout.decode(storedLayouts)[app.userMenu.state.active?.id ?? ""] ?? HomeSectionLayout()
    }

    private func shownRows(_ state: HomeUiState) -> [HubUi] {
        let layout = sectionLayout
        return layout.sorted(state.rows).filter { !layout.hidden.contains($0.id) }
    }
    #endif

    init(app: AppModel, route: any Route) {
        self.app = app
        self.route = route
        _model = State(initialValue: StoreModel(app.session.home(route: route)) { $0.state })
    }

    var body: some View {
        if let model {
            let state = model.state.state
            let store = model.store
            page(state: state, store: store)
                #if !os(tvOS)
                .background(alignment: .top) {
                    if formFactor != .compact {
                        // Its backgrounds, else its own artwork unless blurred (a spoiler), else none.
                        Backdrop(key: backdropCard?.id, backdrops: backdropCard.map { $0.backdrops.isEmpty ? [$0.blurred ? nil : $0.artwork].compactMap { $0 } : $0.backdrops } ?? [])
                    }
                }
                .background {
                    // ⌘R wherever Home shows.
                    Button(T.shared.common.refresh, action: store.refresh)
                        .keyboardShortcut("r", modifiers: .command)
                        .opacity(0)
                        .accessibilityHidden(true)
                }
                #endif
                .toast(state.message, id: "home.message", isError: true) { store.messageShown() }
                .copyPicker(app: app)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("home.screen")
                .onChange(of: focus) {
                    guard let focus else { return }
                    if focus != followed {
                        displaced = nil
                        followed = nil
                    }
                    lastFocus = focus
                    #if !os(tvOS)
                    if let card = card(focus, in: state.rows) { backdropCard = card }
                    #endif
                }
                .onChange(of: state.rows) { old, new in follow(from: old, to: new) }
                .task(id: followed) {
                    // Held there: the system can drop or move focus as the card under it goes.
                    await FocusRestore.restore($focus, to: followed, hold: 1, replacing: true)
                }
                #if os(tvOS)
                .onChange(of: state.load != .loading, initial: true) { _, ready in updateTVHomeContentReady?(ready) }
                .onChange(of: firstCard(shownRows(state)) != nil, initial: true) { _, hasPosters in
                    updateTVHomeHasPosters?(hasPosters)
                }
                .task(id: tvSpotlight(state)) {
                    let card = tvSpotlight(state)
                    // Skip artwork and ratings work for posters passed during a quick swipe.
                    if let presentedSpotlight, let card, presentedSpotlight.id != card.id {
                        try? await Task.sleep(for: .milliseconds(100))
                    }
                    guard !Task.isCancelled else { return }
                    presentedSpotlight = card
                    updateTVHomeBackdrop?(card)
                }
                .task(id: highlightedID(state)) {
                    if let id = highlightedID(state) {
                        store.focus(cardId: id)
                    } else {
                        store.clearFocus()
                    }
                }
                .onDisappear { store.clearFocus() }
                .firstFocus(firstFocus, to: tvRailEngaged ? nil : firstCard(shownRows(state)), isTop: app.isTop(route), focus: $focus, hold: 1.5)
                .task(id: tvHomeResume) {
                    guard tvHomeResume > 0, app.isTop(route) else { return }
                    let target = firstCard(shownRows(state))
                    lastFocus = target
                    await FocusRestore.restore($focus, to: target, hold: 1.5, replacing: true)
                }
                .onChange(of: tvBrowseFocusRequest) {
                    guard app.isTop(route) else { return }
                    let rows = shownRows(state)
                    focus = lastFocus.flatMap { card($0, in: rows) == nil ? nil : $0 } ?? firstCard(rows)
                }
                .background {
                    TVRailArrowPress(
                        direction: .leftArrow,
                        active: !tvRailEngaged && app.isTop(route) && focus != nil && shownRows(state).contains { hub in
                            hub.items.first.map { HubShelf.focusKey(hub: hub, card: $0) } == focus
                        },
                        followsSwipe: true,
                        acceptsShortSwipe: true,
                        action: { openTVNavigationRail?() }
                    )
                    .frame(width: 0, height: 0)
                }
                #endif
                .task { await model.state.observe() }
                // Home leaving closes the Server Tasks panel. Here, not on its chip: the shelves' lazy stack can make the
                // chips' row anew as Home settles, and the old chip's going would close a panel just opened from the new
                // one.
                .onDisappear { app.session.serverTasks.close() }
        }
    }

    private func page(state: HomeUiState, store: HomeStore) -> some View {
        let scroll = ScrollView(.vertical) {
            LazyVStack(alignment: .leading, spacing: dimens.sectionSpacing) {
                #if os(iOS)
                HStack(spacing: 10) {
                    Image("logo.felzy")
                        .resizable()
                        .scaledToFit()
                        .frame(width: 46, height: 46)
                        .accessibilityLabel(Text(verbatim: "Felzy"))
                    Spacer(minLength: 12)
                    CastButton(look: .header, id: "home.cast")
                    TouchProfileButton(app: app)
                }
                .padding(sides.insets)
                #endif
                #if !os(macOS)
                if state.load == .loading, state.continueWatching == nil {
                    #if os(tvOS)
                    LoadingShelf(title: T.shared.discover.continueWatching, shape: state.loadingShape)
                        .environment(\.tvHomeShelf, true)
                        .environment(\.dimens, tvShelfDimensions)
                        .accessibilityIdentifier("home.continueWatching.loading")
                    #else
                    LoadingShelf(title: T.shared.discover.continueWatching, shape: state.loadingShape)
                        .accessibilityIdentifier("home.continueWatching.loading")
                    #endif
                }
                ForEach(shownRows(state), id: \.id) { hub in
                    shelf(hub, store: store) { editingSections = true }
                    #if os(tvOS)
                    .id(hub.id)
                    .environment(\.tvContinueWatchingPoster, { id, image in
                        if hub.id == state.continueWatching?.id { saveShelfPoster(id, image) }
                    })
                    #endif
                }
                #if os(tvOS)
                if !state.rows.isEmpty {
                    Button {
                        editingSections = true
                    } label: {
                        Label(T.shared.discover.editHomeSections, systemImage: "slider.horizontal.3")
                    }
                    .padding(sides.insets)
                    .accessibilityIdentifier("home.sections.edit")
                }
                #endif
                #else
                if let continueWatching = state.continueWatching {
                    shelf(continueWatching, store: store)
                } else if state.load == .loading {
                    // Continue Watching's place, as tall as its row: the chips and the shelves under it stay put as it
                    // comes.
                    LoadingShelf(title: T.shared.discover.continueWatching, shape: state.loadingShape)
                        .accessibilityIdentifier("home.continueWatching.loading")
                }
                #if os(macOS)
                HomeShortcuts(
                    app: app, focus: $focus, libraries: state.libraries, settled: state.shortcutsSettled, onRefresh: store.refresh,
                    onOpenLibrary: store.openLibrary(globalKey:)
                )
                #endif
                #endif
                switch state.load {
                case .loading:
                    #if os(tvOS)
                    tvLoadingShelves(rows: 2)
                    #else
                    LoadingShelves()
                    #endif
                case .content:
                    #if os(macOS)
                    ForEach(state.hubs, id: \.id) { hub in shelf(hub, store: store) }
                    #endif
                    if state.hubsLoading {
                        #if os(tvOS)
                        tvLoadingShelves(rows: state.hubs.isEmpty ? 3 : 1)
                        #else
                        LoadingShelves(rows: state.hubs.isEmpty ? 3 : 1)
                        #endif
                    }
                default:
                    BrowsePlaceholder(load: state.load, error: state.error, onRetry: store.retry, emptyMessage: T.shared.discover.noContentAvailable)
                        .frame(maxWidth: .infinity, minHeight: 320)
                }
                #if os(tvOS)
                if let lastShelf = shownRows(state).last(where: { !$0.items.isEmpty }) {
                    let artworkHeight = tvShelfDimensions.cardWidth(lastShelf.shape) / CGFloat(lastShelf.shape.aspect)
                    Color.clear
                        .containerRelativeFrame(.vertical) { height, _ in max(0, height - artworkHeight) }
                        .accessibilityHidden(true)
                }
                #endif
            }
            #if os(tvOS)
            .padding(.bottom, dimens.sectionSpacing)
            #else
            .padding(.top, dimens.headingGap)
            .padding(.bottom, dimens.sectionSpacing)
            #endif
            #if os(iOS)
            .padding(.bottom, touchBottomContentClearance)
            #endif
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("home.rail")
        }
        .scrollIndicators(.hidden)

        return Group {
            #if os(tvOS)
            tvHomeLayout(state, shelves: scroll)
            #else
            scroll.scrollMemory(ScrollMemory.of(store))
            #endif
        }
        #if !os(macOS)
        .sheet(isPresented: $editingSections) {
            HomeSectionsSheet(app: app, storedLayouts: $storedLayouts)
            #if os(iOS)
            .presentationBackground(.ultraThinMaterial)
            #endif
        }
        #endif
        #if os(iOS)
        .environment(\.dimens, dimens.withShelfDensity(app.appearance.state.libraryDensity))
        .refreshable {
            // The spinner holds until the refresh's pass ends; the rows stay meanwhile.
            store.refresh()
            for await busy in store.refreshing where !busy.boolValue { break }
        }
        #endif
    }

    private func shelf(_ hub: HubUi, store: HomeStore, onEdit: (() -> Void)? = nil) -> some View {
        HubShelf(
            hub: hub, focus: $focus,
            onOpen: { card in store.open(hubId: hub.id, cardId: card.id) },
            onMenu: { card in store.menu(hubId: hub.id, cardId: card.id) },
            onViewAll: { store.openHub(hubId: hub.id) },
            onEditHomeSections: onEdit
        )
        #if os(tvOS)
        .environment(\.tvHomeShelf, true)
        .environment(\.dimens, tvShelfDimensions)
        #endif
    }

    #if os(tvOS)
    private static let tvSpotlightHeight: CGFloat = 415

    private func tvHomeLayout<Shelves: View>(_ state: HomeUiState, shelves: Shelves) -> some View {
        let rows = shownRows(state)
        let firstShelf = rows.first { !$0.items.isEmpty }?.id
        let focusedShelf = (focus ?? lastFocus).flatMap { key in
            rows.first { key.hasPrefix("\($0.id)|") }?.id
        } ?? firstShelf
        return VStack(alignment: .leading, spacing: 0) {
            if let card = presentedSpotlight ?? tvSpotlight(state) {
                tvMovieInfo(card)
                    .padding(sides.insets)
                    .padding(.leading, TVNavigationRail.homeShelfInset)
                    .padding(.top, dimens.headingGap)
                    .padding(.bottom, dimens.sectionSpacing)
            } else if state.load == .loading {
                Color.clear.frame(height: Self.tvSpotlightHeight + dimens.headingGap + dimens.sectionSpacing)
                    .accessibilityHidden(true)
            }
            ScrollViewReader { proxy in
                shelves
                    .onChange(of: focusedShelf, initial: true) { previous, current in
                        guard let current else { return }
                        if previous == current || reduceMotion {
                            proxy.scrollTo(current, anchor: .top)
                        } else {
                            withAnimation(.smooth(duration: 0.16, extraBounce: 0)) {
                                proxy.scrollTo(current, anchor: .top)
                            }
                        }
                    }
                    .onChange(of: tvHomeResume) {
                        if let firstShelf { proxy.scrollTo(firstShelf, anchor: .top) }
                    }
            }
        }
    }

    private func tvLoadingShelves(rows: Int) -> some View {
        LoadingShelves(rows: rows)
            .environment(\.tvHomeShelf, true)
            .environment(\.dimens, tvShelfDimensions)
    }

    private var tvShelfDimensions: Dimens {
        dimens.tvBrowseShelf(density: app.appearance.state.libraryDensity)
    }
    #endif

    #if os(tvOS)
    private func saveShelfPoster(_ cardID: String, _ image: UIImage) {
        guard let owner = app.userMenu.state.active?.id else { return }
        (app.platform.homeScreen as? TopShelfPublisher)?.useDisplayedPoster(image, cardID: cardID, owner: owner)
    }

    private func highlightedID(_ state: HomeUiState) -> String? {
        guard app.isTop(route), !tvRailEngaged, let focus else { return nil }
        return card(focus, in: shownRows(state))?.id
    }

    private func tvSpotlight(_ state: HomeUiState) -> MediaCardUi? {
        let rows = shownRows(state)
        return lastFocus.flatMap { card($0, in: rows) } ?? rows.first(where: { !$0.items.isEmpty })?.items.first
    }

    private func tvMovieInfo(_ card: MediaCardUi) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let logo = card.logo {
                RemoteImage(artwork: logo, contentMode: .fit, alignment: .bottomLeading, logo: .title) { failed in
                    if failed { tvSpotlightTitle(card.title) }
                }
                .frame(width: 380, height: 106, alignment: .bottomLeading)
                .accessibilityLabel(card.title)
            } else {
                tvSpotlightTitle(card.title)
            }
            let facts = (card.spotlightMetadata ?? []).joined(separator: " · ")
            if let metadata = facts.isEmpty ? (card.metadata ?? card.caption) : facts {
                Text(metadata).font(.callout).foregroundStyle(Palette.onSurfaceVariant)
            }
            if !card.spotlightRatings.isEmpty {
                RatingsStrip(ratings: card.spotlightRatings, weight: .semibold)
            }
            if let summary = card.summary, !summary.isEmpty {
                Text(summary).font(.callout).lineLimit(3)
            }
        }
        .foregroundStyle(Palette.onBackground)
        .frame(maxWidth: 1120, minHeight: Self.tvSpotlightHeight, alignment: .topLeading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("home.tv.spotlight")
    }
    private func tvSpotlightTitle(_ title: String) -> some View {
        Text(title).font(.system(size: 54, weight: .bold)).lineLimit(2)
    }
    #endif

    /// The first card on the page: Continue Watching's, else the first hub's.
    private func firstCard(_ rows: [HubUi]) -> String? {
        guard let hub = rows.first(where: { !$0.items.isEmpty }), let card = hub.items.first else { return nil }
        return HubShelf.focusKey(hub: hub, card: card)
    }

    /// The card whose focus key is `key`.
    private func card(_ key: String, in rows: [HubUi]) -> MediaCardUi? {
        for hub in rows {
            if let card = hub.items.first(where: { HubShelf.focusKey(hub: hub, card: $0) == key }) { return card }
        }
        return nil
    }

    /// Keeps focus on the card it was on when its row changes under it (`followFocus`): the same card at its new place
    /// (Continue Watching moves the one just played to the front), or the next episode of its series that took its
    /// place, even when that comes a change later; without either, the card now at its place. On Apple TV a change while
    /// focus is away from Home's cards but Home is on top (the app coming back to the front) follows the card that last
    /// had it; a restore stops short of the tab bar (`FocusRestore`).
    private func follow(from old: [HubUi], to new: [HubUi]) {
        #if os(tvOS)
        guard let key = focus ?? (app.isTop(route) ? lastFocus : nil) else { return }
        #else
        guard let key = focus else { return }
        #endif
        let hubId = String(key.prefix { $0 != "|" })
        guard let before = old.first(where: { $0.id == hubId }), let after = new.first(where: { $0.id == hubId }),
              !after.items.isEmpty, let position = before.items.firstIndex(where: { HubShelf.focusKey(hub: before, card: $0) == key })
        else { return }
        let result = FocusFollowKt.followFocus(items: after.items, focused: before.items[position], displaced: displaced)
        let index = result.index >= 0 ? Int(result.index) : min(position, after.items.count - 1)
        let target = HubShelf.focusKey(hub: after, card: after.items[index])
        displaced = result.displaced
        guard target != focus else { return }
        followed = target
        lastFocus = target
        // Focus away (the app in the background, the card gone): the restore puts it back, never off the tab bar.
        if focus != nil { focus = target }
    }
}

extension View {
    /// Which copy a merged Continue Watching row opens (`MediaActions.picker`): a dialog of the copies, each saying what
    /// tells it apart. Identifiers `copyPicker.option.<i>`.
    func copyPicker(app: AppModel) -> some View {
        modifier(CopyPickerDialog(app: app))
    }
}

private struct CopyPickerDialog: ViewModifier {
    let app: AppModel

    @State private var picker: StoreObserver<CopyPicker>?

    func body(content: Content) -> some View {
        let actions = app.session.mediaActions
        let state = picker?.state ?? actions.picker.value
        content
            .confirmationDialog(
                state.title,
                isPresented: Binding(get: { state.shown }, set: { if !$0 { actions.dismiss() } }),
                titleVisibility: .visible
            ) {
                ForEach(Array(state.options.enumerated()), id: \.offset) { index, label in
                    Button(label) { actions.pick(index: Int32(index)) }
                        .accessibilityIdentifier("copyPicker.option.\(index)")
                }
            }
            .task {
                let observer = picker ?? StoreObserver(actions.picker)
                picker = observer
                await observer.observe()
            }
    }
}
