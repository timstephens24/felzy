#if os(tvOS)
import FelzyKit
import SwiftUI

struct TVNavigationRail: View {
    let app: AppModel
    let destinations: [TopLevelDestination]
    let liveTv: Bool
    let nowPlaying: Bool
    let casting: Bool
    let selected: ShellTab
    let libraries: LibrariesUiState?
    let onPick: (ShellTab) -> Void

    @FocusState private var focused: String?
    @State private var showingLibraries = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var expanded: Bool { focused != nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Spacer(minLength: 0)
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    destination(.home)
                    destination(.libraries)
                    if expanded && showingLibraries { libraryRows }
                    if liveTv { row(T.shared.navigation.liveTv, icon: "tv", id: "nav.liveTv", tab: .liveTv) }
                    if nowPlaying { row(T.shared.music.nowPlaying, icon: "waveform", id: "nav.nowPlaying", tab: .nowPlaying) }
                    if casting { row(T.shared.cast.title, icon: "airplay.video", id: "nav.casting", tab: .casting) }
                    destination(.explore)
                    destination(.search)
                    destination(.downloads)
                    if destinations.contains(.home) {
                        let watch = app.watchToolbar.state
                        railButton(watch.label, icon: watch.inSession ? "person.2.fill" : "person.2", id: "nav.watchTogether") {
                            app.navigator.navigate(route: RouteWatchTogether.shared)
                        }
                    }
                    destination(.settings)
                }
            }
            .scrollIndicators(.hidden)
            .defaultScrollAnchor(.center, for: .alignment)
            Spacer(minLength: 0)
            ProfileHeader(app: app, expanded: expanded)
                .focused($focused, equals: "nav.profile")
        }
        .padding(.vertical, 20)
        .padding(.horizontal, 14)
        .frame(width: expanded ? 380 : 100)
        .background(Palette.background)
        .focusSection()
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: expanded)
        .onChange(of: expanded) { if !expanded { showingLibraries = false } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("nav.tv.rail")
    }

    @ViewBuilder
    private func destination(_ destination: TopLevelDestination) -> some View {
        if destinations.contains(destination) {
            if destination == .libraries {
                railButton(destination.label, icon: destination.systemImage, id: destination.accessibilityId,
                           selected: selected == .destination(.libraries) || librarySelected, disclosure: showingLibraries) {
                    showingLibraries.toggle()
                }
            } else {
                row(destination.label, icon: destination.systemImage, id: destination.accessibilityId, tab: .destination(destination))
            }
        }
    }

    private var librarySelected: Bool {
        if case .library = selected { return true }
        return false
    }

    private var libraryRows: some View {
        VStack(alignment: .leading, spacing: 6) {
            let sections = libraries?.railSections(hiddenOnes: false) ?? []
            ForEach(Array(sections.enumerated()), id: \.offset) { _, section in
                if let heading = section.heading {
                    Text(heading).font(.caption).foregroundStyle(.secondary)
                }
                ForEach(section.rows, id: \.library.globalKey) { entry in
                    let library = entry.library
                    row(library.title, icon: library.kind.librarySymbol,
                        id: "nav.library.\(library.globalKey)", tab: .library(library.globalKey))
                }
            }
            railButton(T.shared.libraries.manageLibraries, icon: "pencil", id: "nav.library.manage") {
                app.navigator.select(destination: .settings, screen: RouteSettingsPage(page: .manageLibraries, arg: nil))
            }
        }
        .padding(.leading, 22)
    }

    private func row(_ title: String, icon: String, id: String, tab: ShellTab) -> some View {
        railButton(title, icon: icon, id: id, selected: selected == tab) { onPick(tab) }
    }

    private func railButton(
        _ title: String, icon: String, id: String, selected: Bool = false,
        disclosure: Bool? = nil, action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 16) {
                Image(systemName: icon).font(.system(size: 30)).frame(width: 48)
                if expanded {
                    Text(title).font(.callout.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 0)
                    if let disclosure {
                        Image(systemName: disclosure ? "chevron.up" : "chevron.down").font(.caption)
                    }
                }
            }
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)
            .foregroundStyle(focused == id ? Palette.onPrimary : selected ? Palette.primary : Palette.onSurfaceVariant)
            .background(focused == id ? Palette.primary : selected ? Palette.primary.opacity(0.14) : .clear,
                        in: RoundedRectangle(cornerRadius: 16))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .focused($focused, equals: id)
        .accessibilityLabel(title)
        .accessibilityIdentifier(id)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// On TV, Settings occupies the near side of the screen over the active profile's Home artwork.
struct TVSettingsPanel<Content: View>: View {
    @State private var home: StoreModel<HomeStore, HomeUiState>?
    @ViewBuilder let content: () -> Content

    init(app: AppModel, @ViewBuilder content: @escaping () -> Content) {
        _home = State(initialValue: StoreModel(app.session.home(route: RouteHome.shared)) { $0.state })
        self.content = content
    }

    var body: some View {
        GeometryReader { geometry in
            let card = home?.state.state.rows.first?.items.first
            let art = card.map { $0.backdrops.isEmpty ? [$0.blurred ? nil : $0.artwork].compactMap { $0 } : $0.backdrops } ?? []
            ZStack(alignment: .leading) {
                Backdrop(key: card?.id, backdrops: art)
                Color.black.opacity(0.35)
                content()
                    .frame(width: max(0, min(800, geometry.size.width - 72)))
                    .frame(maxHeight: .infinity)
                    .background(.black)
                    .clipShape(RoundedRectangle(cornerRadius: 24))
                    .overlay { RoundedRectangle(cornerRadius: 24).strokeBorder(.white.opacity(0.14)) }
                    .padding(.leading, 40)
                    .padding(.vertical, 22)
                    .focusSection()
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("settings.tvPanel")
            }
        }
        .task { await home?.state.observe() }
    }
}
#endif
