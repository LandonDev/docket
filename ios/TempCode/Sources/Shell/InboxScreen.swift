import SwiftUI
import TempCodeClient
import TempCodeContract

/// Where the Inbox tab goes: an item, or a file's diff under it. The tab's
/// one path (`RootView.inboxPath`) holds these in both of the Inbox's
/// shapes; `InboxColumns.split` reads the selection off its first element
/// and the detail column's pushes off the rest.
enum InboxRoute: Hashable, Codable {
    case item(environmentId: String, item: GithubInboxItem)
    case diff(PatchDiffRoute)

    /// The item's host-qualified key, for the sidebar's selection.
    var key: String? {
        if case .item(let environmentId, let item) = self { return InboxModel.key(environmentId: environmentId, item: item) }
        return nil
    }

    /// What the launch memory keeps: the item alone (a patch is the host's to
    /// hand back, never a defaults key).
    static func remembered(_ path: [InboxRoute]) -> [InboxRoute] {
        path.filter { $0.key != nil }
    }
}

/// The Inbox in its two shapes (docs/IOS-DESIGN.md "Inbox"). Folded, or in a
/// compact column: today's stack, the list at the root, the item pushed, the
/// diff pushed under it. Unfolded with a regular column of its own: Mail's
/// shape inside the tab, the list in a 320 to 420 pt column and the selected
/// item beside it, a Changes row pushing the diff into the item's column.
/// Both read the tab's one path, so a fold mid-item keeps the item and an
/// unfold shows the list beside it with the diff still pushed.
struct InboxScreen: View {
    @Binding var path: [InboxRoute]
    @Environment(AppModel.self) private var model
    @Environment(\.windowClasses) private var window
    @Environment(\.horizontalSizeClass) private var column
    @Environment(\.tabChrome) private var tabChrome
    @Environment(\.shellFrame) private var frame
    @Environment(\.shellPose) private var pose
    /// The iPad's list put away by his press (`InboxSidebarButton`); never saved.
    @State private var listShown = true

    var body: some View {
        // An iPad: one adaptive split at every width, as the other tabs' (ShellSplit's shape), so a resize to compact
        // keeps the list's state, its scroll, the key mark and a pushed diff's model. A phone and the Duo keep their
        // two shapes as they were (`DeskDevice.pad` is fixed for the launch).
        if DeskDevice.pad {
            padSplit
        } else if InboxColumns.usesSplit(window, screen: WindowClassesPublisher.layoutClass(column)) {
            split
        } else {
            stack
        }
    }

    private var stack: some View {
        NavigationStack(path: $path) {
            InboxView(path: $path, split: false)
                .navigationDestination(for: InboxRoute.self) { destination($0) }
        }
        // Outside the stack, as Home's, Work's and Search's: a pushed item or diff shows them too.
        .fleetToastInset()
        .outboxUndoFallback()
    }

    private var split: some View {
        let columns = InboxColumns.split(path)
        return NavigationSplitView(columnVisibility: .constant(.all)) {
            InboxView(path: $path, split: true)
                .navigationSplitViewColumnWidth(min: 320, ideal: 360, max: 420)
                // The list stands beside the item: the sidebar's ground, where its open row keeps the selected step.
                .environment(\.columnGround, .sidebar)
        } detail: {
            NavigationStack(path: Binding(
                get: { columns.detail },
                set: { path = InboxColumns.path(selected: columns.selected, detail: $0) }
            )) {
                Group {
                    if let selected = columns.selected {
                        destination(selected)
                    } else {
                        EmptyState("Select an item", icon: .tray)
                    }
                }
                .navigationDestination(for: InboxRoute.self) { destination($0) }
            }
        }
        .navigationSplitViewStyle(.balanced)
        .fleetToastInset()
        .outboxUndoFallback()
    }

    /// The iPad's one split: collapsed in compact width, the item over the list while one is picked (a pick sets the
    /// path's first element), and Back from it clears the path, as the stack's Back did.
    private var padSplit: some View {
        let list = InboxList.column(frame: frame)
        return NavigationSplitView(columnVisibility: listVisibility, preferredCompactColumn: compactColumn) {
            // The list in a stack of its own, as every tab's sidebar (ShellSplit): the system's toggle is refused on a
            // stack's root page, but on the split's bare column it came back beside the shell's button (two glyphs).
            NavigationStack { listColumn }
                .navigationSplitViewColumnWidth(min: list.min, ideal: list.ideal, max: list.max)
        } detail: {
            detailColumn
                // The system's toggle is the split's: refused on the detail's stack as well as on each column's root
                // page, so an empty detail (no item yet) never brings it back beside the shell's own button.
                .toolbar(removing: .sidebarToggle)
        }
        .navigationSplitViewStyle(.balanced)
        .toolbar(removing: .sidebarToggle)
        .fleetToastInset()
        .outboxUndoFallback()
    }

    /// The iPad's list: shown or put away by his press on the shell's sidebar button alone, as every tab's; a write
    /// the split makes of its own (a resize, a collapse) is answered, never kept (`ShellFrame.keepsSplitWrite`'s rule).
    private var listVisibility: Binding<NavigationSplitViewVisibility> {
        Binding(get: { listShown ? .all : .detailOnly }, set: { _ in })
    }

    private var compactColumn: Binding<NavigationSplitViewColumn> {
        Binding(
            get: { InboxColumns.compactColumn(path) == .detail ? .detail : .sidebar },
            set: { column in
                let moved = InboxColumns.moved(path, to: column == .detail ? .detail : .list)
                if moved != path { path = moved }
            }
        )
    }

    private var listColumn: some View {
        // The column's width (the desk's 320, as every tab's sidebar; elsewhere its own 320 to 420) is set on its stack.
        return InboxView(path: $path, split: true)
            #if DEBUG
            .modifier(InboxSidesNote(frame: frame))
            #endif
            // The list stands beside the item: the sidebar's ground, where its open row keeps the selected step; a
            // page's in compact width, where the item covers it (ShellSplit's rule for every tab's list).
            .environment(\.columnGround, pose.isSplit ? .sidebar : .page)
            // The tabs in the sidebar's foot, on that ground: this column never pushes, so an inset on its list holds
            // (spike §3).
            .sidebarFoot(tabChrome == .foot)
            .modifier(InboxSidebarButton(column: .sidebar, shown: $listShown))
    }

    private var detailColumn: some View {
        let columns = InboxColumns.split(path)
        return NavigationStack(path: Binding(
            get: { columns.detail },
            set: { path = InboxColumns.path(selected: columns.selected, detail: $0) }
        )) {
            Group {
                if let selected = columns.selected {
                    destination(selected)
                } else {
                    // On the page's ground, as every detail's: with none of its own the window's black showed in dark.
                    EmptyState("Select an item", icon: .tray)
                        .tcGround()
                }
            }
            .modifier(InboxSidebarButton(column: .detail, shown: $listShown))
            .navigationDestination(for: InboxRoute.self) { destination($0).modifier(InboxSidebarButton(column: .detail, shown: $listShown)) }
        }
    }

    @ViewBuilder
    private func destination(_ route: InboxRoute) -> some View {
        switch route {
        case .item(let environmentId, let item):
            if let client = model.registry.client(environmentId) {
                InboxItemView(client: client, item: item, path: $path)
            }
        case .diff(let route):
            DiffScreen(route: route)
        }
    }
}

/// The shell's sidebar button on a page of the Inbox's own split (an iPad's alone: `padSplit`), in place of the system's
/// toggle and where every tab's stands (`SidebarButtonPlace`): in the desk at the detail bar's leading end in both states;
/// in a narrower split in the list's bar while it shows, the detail's while it does not.
private struct InboxSidebarButton: ViewModifier {
    let column: SidebarButtonPlace.Column
    @Binding var shown: Bool
    @Environment(\.shellPose) private var pose
    @Environment(\.shellFrame) private var frame

    private var shows: Bool { SidebarButtonPlace.shows(in: column, pose: pose, sidebarShown: shown, frame: frame) }

    func body(content: Content) -> some View {
        content
            .toolbar(removing: .sidebarToggle)
            #if DEBUG
            // Where the shell's own button stands on this page (`inbox.button.<column>`), so a second glyph in a shot
            // reads as ours or the system's.
            .onAppear { LayoutProbe.note("inbox.button.\(column.rawValue)", shows ? "1" : "0") }
            .onChange(of: shows) { _, now in LayoutProbe.note("inbox.button.\(column.rawValue)", now ? "1" : "0") }
            #endif
            .toolbar {
                if shows {
                    ToolbarItem(placement: SidebarButtonPlace.edge(of: column) == .trailing ? .topBarTrailing : .topBarLeading) {
                        Button(shown ? "Hide Sidebar" : "Show Sidebar", icon: .sidebarLeading) { shown.toggle() }
                            .deskHelp(shown ? "Hide Sidebar" : "Show Sidebar")
                            .accessibilityIdentifier("shell-sidebar-button")
                    }
                }
            }
    }
}

#if DEBUG
/// The pad proof's notes for the Inbox's own split (iPad, in the desk): its list always shows (`.all`) and is never a
/// guest, and says so while the split is on screen (`PadOwnedNotes`), so nothing Home's split said is judged here. Its
/// columns' widths are read from UIKit with every report (`DeskColumnsProbe`, the split on screen).
private struct InboxSidesNote: ViewModifier {
    let frame: ShellFrame
    @State private var owner = UUID()
    private static let flags = [("sidebar.shown", "1"), ("sidebar.wanted", "1"), ("sidebar.guest", "0"), ("sidebar.over", "0")]

    func body(content: Content) -> some View {
        if DeskDevice.pad, !LayoutProbe.off {
            content
                .onChange(of: frame, initial: true) { noted() }
                .onAppear { noted() }
                .onDisappear { for (key, _) in Self.flags { PadOwnedNotes.release(key, owner: owner) } }
        } else {
            content
        }
    }

    private func noted() {
        for (key, value) in Self.flags {
            if frame.isDesk { PadOwnedNotes.note(key, value, owner: owner) } else { PadOwnedNotes.release(key, owner: owner) }
        }
    }
}
#endif
