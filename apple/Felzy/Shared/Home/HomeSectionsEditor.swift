#if os(iOS)
import SwiftUI
import FelzyKit

struct HomeSectionHeading: ViewModifier {
    let action: (() -> Void)?

    func body(content: Content) -> some View {
        if let action {
            content
                .contentShape(Rectangle())
                .onLongPressGesture(perform: action)
                .accessibilityAction(named: Text(T.shared.discover.editHomeSections), action)
        } else {
            content
        }
    }
}

struct HomeSectionLayout: Codable {
    var order: [String] = []
    var hidden: Set<String> = []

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
                        if sections.count > 1 {
                            moveButton(section, direction: -1, index: index, sections: sections)
                            moveButton(section, direction: 1, index: index, sections: sections)
                        }
                    }
                }
                .onMove { from, to in
                    var order = sections.map(\.id)
                    order.move(fromOffsets: from, toOffset: to)
                    layout.reorder(order)
                }
            }
            .navigationTitle(T.shared.discover.editHomeSections)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(T.shared.common.cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(T.shared.common.save) {
                        save(layout)
                        dismiss()
                    }
                }
            }
        }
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
        .buttonStyle(.borderless)
        .disabled(!sections.indices.contains(target))
        .accessibilityLabel(up ? T.shared.libraries.moveUpNamed(name: section.title) : T.shared.libraries.moveDownNamed(name: section.title))
        .accessibilityIdentifier("home.sections.\(up ? "up" : "down").\(section.id)")
    }
}
#endif
