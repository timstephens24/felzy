#if !os(macOS)
import SwiftUI
import FelzyKit

struct HomeSectionHeading: ViewModifier {
    let action: (() -> Void)?

    func body(content: Content) -> some View {
        if let action {
            #if os(tvOS)
            Button(action: action) { content }
                .buttonStyle(.plain)
                .onLongPressGesture(perform: action)
            #else
            content
                .contentShape(Rectangle())
                .onLongPressGesture(perform: action)
                .accessibilityAction(named: Text(T.shared.discover.editHomeSections), action)
            #endif
        } else {
            content
        }
    }
}

struct HomeSectionLayout: Codable {
    var order: [String] = []
    var hidden: Set<String> = []

    static func decode(_ data: Data) -> [String: HomeSectionLayout] {
        (try? JSONDecoder().decode([String: HomeSectionLayout].self, from: data)) ?? [:]
    }

    func sorted(_ rows: [HubUi]) -> [HubUi] {
        let remaining = rows.filter { !order.contains($0.id) }
        return order.compactMap { id in rows.first { $0.id == id } } + remaining
    }

    mutating func reorder(_ visibleOrder: [String]) {
        // Keep slots for sections that are temporarily unavailable, such as an empty Continue Watching.
        let visibleIDs = Set(visibleOrder)
        var replacements = visibleOrder.makeIterator()
        order = order + visibleOrder.filter { !order.contains($0) }
        order = order.map { visibleIDs.contains($0) ? replacements.next() ?? $0 : $0 }
    }
}

struct HomeSectionsEditor: View {
    let rows: [HubUi]
    @State var layout: HomeSectionLayout
    let save: (HomeSectionLayout) -> Void

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            let sections = layout.sorted(rows)
            List {
                ForEach(Array(sections.enumerated()), id: \.element.id) { index, section in
                    HStack(spacing: 8) {
                        #if os(iOS)
                        let visible = !layout.hidden.contains(section.id)
                        Button {
                            if visible { layout.hidden.insert(section.id) } else { layout.hidden.remove(section.id) }
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(section.title).foregroundStyle(Palette.onBackground)
                                    if let server = section.serverName {
                                        Text(server).font(.caption).foregroundStyle(Palette.onSurfaceVariant)
                                    }
                                }
                                Spacer()
                                Image(systemName: visible ? "eye" : "eye.slash")
                                    .foregroundStyle(visible ? Palette.primary : Palette.onSurfaceVariant)
                            }
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.borderless)
                        .accessibilityAddTraits(visible ? .isSelected : [])
                        .accessibilityIdentifier("home.sections.visibility.\(section.id)")
                        #else
                        SettingsToggleRow(
                            title: section.title, subtitle: section.serverName,
                            checked: !layout.hidden.contains(section.id),
                            id: "home.sections.visibility.\(section.id)"
                        ) { shown in
                            if shown {
                                layout.hidden.remove(section.id)
                            } else {
                                layout.hidden.insert(section.id)
                            }
                        }
                        #endif
                        if sections.count > 1 {
                            moveButton(section, direction: -1, index: index, sections: sections)
                            moveButton(section, direction: 1, index: index, sections: sections)
                        }
                    }
                }
                #if os(iOS)
                .onMove { from, to in
                    var order = sections.map(\.id)
                    order.move(fromOffsets: from, toOffset: to)
                    layout.reorder(order)
                }
                #endif
                #if os(tvOS)
                SheetActionsSection(actions: [
                    SheetAction(title: T.shared.common.save, id: "home.sections.save", action: saveLayout),
                    SheetAction(title: T.shared.common.cancel, id: "home.sections.cancel", action: { dismiss() })
                ])
                #endif
            }
            .navigationTitle(T.shared.discover.editHomeSections)
            #if os(iOS)
            .environment(\.editMode, .constant(.active))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {

                ToolbarItem(placement: .cancellationAction) {
                    Button(T.shared.common.cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(T.shared.common.save, action: saveLayout)
                }
            }
            #endif
        }
    }

    private func saveLayout() {
        save(layout)
        dismiss()
    }

    private func moveButton(_ section: HubUi, direction: Int, index: Int, sections: [HubUi]) -> some View {
        let up = direction < 0
        let target = index + direction
        return Button {
            var order = sections.map(\.id)
            order.swapAt(index, target)
            layout.reorder(order)
        } label: {
            Image(systemName: up ? "arrow.up" : "arrow.down")
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        #if os(iOS)
        .buttonStyle(.borderless)
        #endif
        .disabled(!sections.indices.contains(target))
        .accessibilityLabel(up ? T.shared.libraries.moveUpNamed(name: section.title) : T.shared.libraries.moveDownNamed(name: section.title))
        .accessibilityIdentifier("home.sections.\(up ? "up" : "down").\(section.id)")
    }
}

/// Both Home and Settings edit the same profile's section layout on this device.
struct HomeSectionsSheet: View {
    let app: AppModel
    @Binding var storedLayouts: Data
    @State private var model: StoreModel<HomeStore, HomeUiState>?

    init(app: AppModel, storedLayouts: Binding<Data>) {
        self.app = app
        _storedLayouts = storedLayouts
        _model = State(initialValue: StoreModel(app.session.home(route: RouteHome.shared)) { $0.state })
    }

    var body: some View {
        if let model {
            let profile = app.userMenu.state.active?.id ?? ""
            let layouts = HomeSectionLayout.decode(storedLayouts)
            let layout = layouts[profile] ?? HomeSectionLayout()
            HomeSectionsEditor(rows: model.state.state.rows, layout: layout) { replacement in
                var updated = HomeSectionLayout.decode(storedLayouts)
                updated[profile] = replacement
                if let encoded = try? JSONEncoder().encode(updated) { storedLayouts = encoded }
            }
            .id(profile)
            .task { await model.state.observe() }
        }
    }
}
#endif
