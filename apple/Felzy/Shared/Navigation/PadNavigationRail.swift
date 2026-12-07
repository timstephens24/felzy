#if os(iOS)
import SwiftUI
import FelzyKit

struct PadNavigationRail: View {
    let app: AppModel
    let destinations: [TopLevelDestination]
    let liveTv: Bool
    let selected: ShellTab
    let libraries: LibrariesUiState?
    let onPick: (ShellTab) -> Void
    let onManage: () -> Void

    @State private var expanded = false
    @State private var librariesExpanded = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var pinned: Bool { app.appearance.state.alwaysKeepSidebarOpen }
    private var open: Bool { pinned || expanded }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !pinned {
                railButton(
                    open ? T.shared.common.close : T.shared.mediaMenu.showMenu,
                    symbol: open ? "chevron.backward" : "chevron.forward",
                    id: "nav.toggle", iconOnly: true
                ) {
                    if open { collapse() } else { expanded = true }
                }
            }
            GeometryReader { space in
                ScrollView {
                    VStack(spacing: 6) {
                        destinationRow(.home)
                        destinationRow(.libraries)
                        if open && librariesExpanded { libraryRows }
                        if liveTv {
                            railButton(T.shared.navigation.liveTv, symbol: "tv", id: "nav.liveTv", selected: selected == .liveTv) {
                                choose(.liveTv)
                            }
                        }
                        destinationRow(.explore)
                        destinationRow(.search)
                        destinationRow(.downloads)
                        if destinations.contains(.home) {
                            let room = app.watchToolbar.state
                            railButton(room.label, symbol: room.inSession ? "person.2.fill" : "person.2", id: "nav.watchTogether") {
                                collapse()
                                app.navigator.navigate(route: RouteWatchTogether.shared)
                            }
                            if open { ServerTasksButton(app: app) }
                        }
                        destinationRow(.settings)
                    }
                    .frame(minHeight: space.size.height)
                }
                .scrollIndicators(.hidden)
            }
            ProfileHeader(app: app, expanded: open)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: open ? .leading : .center)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 12)
        .frame(width: open ? 224 : 64)
        .background(Palette.background.ignoresSafeArea())
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: open)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("nav.ipad.rail")
    }

    @ViewBuilder
    private func destinationRow(_ destination: TopLevelDestination) -> some View {
        if destinations.contains(destination) {
            let tab = ShellTab.destination(destination)
            railButton(
                destination.label, symbol: destination.systemImage, id: destination.accessibilityId,
                selected: selected == tab || (destination == .libraries && hasSelectedLibrary),
                disclosure: destination == .libraries ? librariesExpanded : nil
            ) {
                if destination == .libraries {
                    expanded = true
                    librariesExpanded.toggle()
                } else {
                    choose(tab)
                }
            }
        }
    }

    private var hasSelectedLibrary: Bool {
        if case .library = selected { return true }
        return false
    }

    private var libraryRows: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let libraries {
                let sections = libraries.railSections(hiddenOnes: false)
                ForEach(Array(sections.enumerated()), id: \.offset) { _, section in
                    if let heading = section.heading {
                        Text(heading).font(.caption).foregroundStyle(.secondary).padding(.leading, 10)
                    }
                    ForEach(section.rows, id: \.library.globalKey) { row in
                        let key = row.library.globalKey
                        railButton(row.library.title, symbol: row.library.kind.librarySymbol,
                                   id: "nav.library.\(key)", selected: selected == .library(key)) {
                            choose(.library(key))
                        }
                    }
                }
            }
            railButton(T.shared.libraries.manageLibraries, symbol: "pencil", id: "nav.library.manage") {
                collapse()
                onManage()
            }
        }
        .padding(.leading, 14)
    }

    private func railButton(
        _ title: String, symbol: String, id: String, selected: Bool = false,
        iconOnly: Bool = false, disclosure: Bool? = nil, action: @escaping () -> Void
    ) -> some View {
        let showsLabel = open && !iconOnly
        return Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: symbol).font(.system(size: 20)).frame(width: 28)
                if showsLabel {
                    Text(title).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 0)
                    if let disclosure {
                        Image(systemName: disclosure ? "chevron.up" : "chevron.down").font(.caption2)
                    }
                }
            }
            .padding(.horizontal, 8)
            .frame(maxWidth: showsLabel ? .infinity : 48, minHeight: 44, alignment: showsLabel ? .leading : .center)
            .background(selected ? Palette.primary.opacity(0.15) : .clear, in: .rect(cornerRadius: 10))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(selected ? Palette.primary : Palette.onSurfaceVariant)
        .accessibilityLabel(title)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(id)
    }

    private func choose(_ tab: ShellTab) {
        collapse()
        onPick(tab)
    }

    private func collapse() {
        expanded = false
        librariesExpanded = false
    }
}
#endif
