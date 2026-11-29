import SwiftUI
import TempCodeClient

// ↑, ↓ and Return in a list (docs/IOS-DESIGN.md "Keyboard"): one helper for the sidebar's lists, the Inbox, Search's
// results and the panel's rows. The window binds the plain keys as key commands (`DeskListKeys`) and hands them to
// one list, the newest on screen or the one he last touched or pointed at; no list needs focus (a SwiftUI focus on a
// List never took the keys on iPadOS 27). ↑ and ↓ move a mark among its rows (`ListMove`), drawn as the kit's
// selected fill; Return opens the marked row as its tap does, with no motion. ⌘Return, ⇧↓ and the rest stay a window
// shortcut's or the system's; text input keeps its arrows and Return before any key command, and a field being
// edited, the search field and a mention list hold them by the rule (`ListMove.keysGoToList`).
//
// The iPad's alone (`DeskDevice.pad`, fixed for the launch): off it the list and its rows are returned untouched, with
// no reader, no ids, no focus and no handlers. On it, each row observes its own mark, so a move redraws the two rows
// that changed and no other.

/// One row's mark: a row reads only its own.
@MainActor @Observable
final class RowMark {
    var on = false
}

/// The marked row of one list, and each row's own mark. Not observed itself: the list reads `marked` at a key, and a
/// row reads its `RowMark`.
@MainActor
final class ListMark {
    private(set) var marked: AnyHashable?
    private var rows: [AnyHashable: RowMark] = [:]

    func row(_ id: AnyHashable) -> RowMark {
        if let row = rows[id] { return row }
        let row = RowMark()
        rows[id] = row
        return row
    }

    /// The mark moved: the row it left and the row it reached change, and no other.
    func mark(_ id: AnyHashable?) {
        guard id != marked else { return }
        if let marked { rows[marked]?.on = false }
        marked = id
        if let id { row(id).on = true }
    }
}

extension EnvironmentValues {
    /// The list a row belongs to (`listKeys`), read by `deskRow`; nil outside one, and always off the iPad.
    @Entry var listMark: ListMark? = nil
}

extension View {
    /// The list's keys over `ids`, its rows in order; `open` is the row's tap. `takesFocus`: the list is the window's
    /// first list (the sidebar's), and takes focus when it comes on screen with a keyboard attached.
    @ViewBuilder
    func listKeys<ID: Hashable>(_ ids: @autoclosure () -> [ID], takesFocus: Bool = false, open: @escaping (ID) -> Void) -> some View {
        if DeskDevice.pad { modifier(ListKeys(ids: ids(), takesFocus: takesFocus, open: open)) } else { self }
    }
}

private struct ListKeys<ID: Hashable>: ViewModifier {
    let ids: [ID]
    let takesFocus: Bool
    let open: (ID) -> Void
    @Environment(DeskKeyBoard.self) private var board: DeskKeyBoard?
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?
    @State private var mark = ListMark()
    @State private var target = ListKeyTarget()
    @State private var id = UUID()

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            // The window's key commands reach this list through the board (`DeskListKeys`): no focus of its own, so it
            // answers with no tap first. The target is refreshed as the list draws, so it walks today's rows.
            let _ = bind(proxy)
            content
                .environment(\.listMark, mark)
                // Only an arrow marks a row (`ListMove.marked`): the list appearing and the pointer never do; the mark
                // goes when another list takes the keys or he touches this one.
                .simultaneousGesture(TapGesture().onEnded {
                    apply(.touched)
                    board?.activate(list: id)
                })
                .onHover { if $0 { board?.activate(list: id) } }
                .onAppear {
                    apply(.appeared)
                    // The newest list on screen takes the keys (`takesFocus` or not: the sidebar's comes first, a panel's
                    // or a pushed list's after it).
                    board?.list(id, tab: navigator?.tab, target: target)
                }
                .onDisappear { board?.list(id, tab: nil, target: nil) }
        }
    }

    private func bind(_ proxy: ScrollViewProxy) {
        let ids = ids, mark = mark, open = open
        target.press = { key in
            switch key {
            case .step:
                guard let id = ListMove.marked(after: .key(key), marked: mark.marked?.base as? ID, in: ids) else { return }
                mark.mark(AnyHashable(id))
                // Into view at once: a key never animates what it moves.
                Motion.withoutAnimation { proxy.scrollTo(AnyHashable(id)) }
            case .open:
                guard let id = ListMove.open(mark.marked?.base as? ID, in: ids) else { return }
                // The row's own tap, with no motion: a push, a pane's push, the selection.
                Motion.withoutAnimation { open(id) }
            }
        }
        target.lost = { mark.mark(ListMove.marked(after: .focusLost, marked: mark.marked?.base as? ID, in: ids).map(AnyHashable.init)) }
    }
}

extension ListKeys {
    /// The mark after an event, by the one rule.
    private func apply(_ event: ListMove.Event) {
        let now = ListMove.marked(after: event, marked: mark.marked?.base as? ID, in: ids)
        mark.mark(now.map(AnyHashable.init))
    }
}
