import SwiftUI
import TempCodeClient
import TempCodeContract

/// What a thread row can do without opening it: swipe leading to pin,
/// swipe trailing to archive (or bring back), and a context menu with
/// Rename, Pin, the caller's own rows, and Archive. Every action goes out
/// as its RPC and the `sessions` push brings the row's new state; a key
/// that cannot act sees the actions disabled with the reason as the menu's
/// first line. Both swipes take the one neutral fill (`tcSwipe`) under the
/// system's white glyph; the glyphs are the desktop's outlines, in the swipes
/// and the menu alike.
///
/// `menu` is the slot for a sibling's rows (Start now on a queued thread,
/// Resume on a stopped one): they render after Pin and before the Divider
/// that sets Archive apart.
///
/// The rename sheet, the archive prompt and the failure alert are not the
/// row's: a row hands them to the `ThreadRowActionHost` its root mounted
/// (`rootLook`), so a list of a hundred rows carries no sheet or alert of
/// its own. A row with no host above it mounts one itself.
struct ThreadRowActions<Rows: View>: ViewModifier {
    let client: EnvironmentClient
    let meta: SessionMeta
    let menu: Rows
    /// Told when the menu opens and when it has gone (the master's board, whose visit rests while a menu covers rows).
    var onMenu: ((Bool) -> Void)? = nil
    @Environment(\.threadRowActionHost) private var host

    private var block: ActionBlock? { client.operateBlock }

    func body(content: Content) -> some View {
        content
            .swipeActions(edge: .leading, allowsFullSwipe: true) {
                Button {
                    act { try await client.setPinned(meta.id, !meta.pinned) }
                } label: {
                    Label(meta.pinned ? "Unpin" : "Pin", icon: meta.pinned ? .pinSlash : .pin)
                }
                .tcSwipe()
                .disabled(block != nil)
            }
            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                Button {
                    act { try await archive() }
                } label: {
                    Label(meta.archived ? "Unarchive" : "Archive", icon: meta.archived ? .trayAndArrowUp : .archivebox)
                }
                .tcSwipe()
                .disabled(block != nil)
            }
            .modifier(RowMenu(onMenu: onMenu) { items })
            // DEBUG proof: `TC_TEST_SHEET=rename` opens the sheet on the first row that appears.
            .onAppear { if TestHooks.sheet == "rename", TestHooks.once("rename") { rename() } }
    }

    private func rename() {
        host?.renaming = ThreadRowActionHost.Target(client: client, meta: meta)
    }

    private func act(_ body: @escaping () async throws -> Void) {
        let host = host
        Task {
            do {
                try await body()
            } catch {
                host?.failure = ActionError.wrap(error).message
            }
        }
    }

    /// The menu's rows: the block's reason first when the key cannot act, Rename, Pin, the caller's rows, Archive.
    @ViewBuilder
    private var items: some View {
            if let block {
                Text(block.text(now: Date().timeIntervalSince1970 * 1000))
            }
            Button {
                rename()
            } label: {
                Label("Rename…", icon: .pencil)
            }
            .disabled(block != nil)
            Button {
                act { try await client.setPinned(meta.id, !meta.pinned) }
            } label: {
                Label(meta.pinned ? "Unpin" : "Pin", icon: meta.pinned ? .pinSlash : .pin)
            }
            .disabled(block != nil)
            menu
            Divider()
            Button(role: meta.archived ? nil : .destructive) {
                act { try await archive() }
            } label: {
                Label(meta.archived ? "Unarchive" : "Archive", icon: meta.archived ? .trayAndArrowUp : .archivebox)
            }
            .disabled(block != nil)
    }

    /// Archive through the prompt when the thread holds resources; unarchive at once.
    private func archive() async throws {
        if meta.archived {
            try await client.setArchived(meta.id, false)
        } else {
            let host = host
            try await ArchivePrompt.archive(client, meta) { host?.archiving = $0 }
        }
    }
}

/// The row's context menu. With `onMenu` (the master's board) the menu's preview is the row itself, drawn at its
/// width, and its appearing and going tell `onMenu`: SwiftUI's menu says neither, and the board must know, since a
/// row under an open menu is not before him (`BoardFeed.menu`, as `MenuPress` tells it for the board's other menus).
private struct RowMenu<Items: View>: ViewModifier {
    let onMenu: ((Bool) -> Void)?
    @ViewBuilder let items: () -> Items
    /// The row's width, for the preview of it: measured only where the menu tells.
    @State private var width: CGFloat = 0

    func body(content: Content) -> some View {
        if let onMenu {
            content.contextMenu {
                items()
            } preview: {
                content
                    .frame(width: width > 0 ? width : nil)
                    .tcGround()
                    .onAppear { onMenu(true) }
                    .onDisappear { onMenu(false) }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        } else {
            content.contextMenu { items() }
        }
    }
}

/// Where every thread row's sheets and alert live: one rename sheet, one
/// archive prompt and one failure alert for everything under a root, in
/// place of a set per row. Rows reach it through the environment
/// (`threadRowActionHost`); `rootLook` mounts it, so each presentation that
/// sets the root look presents its own rows' sheets from itself.
@MainActor @Observable final class ThreadRowActionHost {
    /// A thread a sheet acts on, on its environment.
    struct Target: Identifiable {
        let client: EnvironmentClient
        let meta: SessionMeta

        var id: String { "\(client.environment.id):\(meta.id)" }
    }

    var renaming: Target?
    /// A thread that holds worktrees or simulators asks before archiving (thread iOS 20).
    var archiving: ArchiveWithResourcesSheet.Target?
    var failure: String?
}

extension EnvironmentValues {
    /// The nearest root's row action host; nil outside every root.
    @Entry var threadRowActionHost: ThreadRowActionHost? = nil
}

/// Mounts a `ThreadRowActionHost` and presents what its rows ask for.
private struct ThreadRowActionHostMount: ViewModifier {
    @State private var host = ThreadRowActionHost()

    func body(content: Content) -> some View {
        @Bindable var host = self.host
        content
            .environment(\.threadRowActionHost, host)
            .sheet(item: $host.renaming) { RenameSheet(client: $0.client, session: $0.meta) }
            .sheet(item: $host.archiving) { ArchiveWithResourcesSheet(target: $0) }
            .alert("Couldn't do that", isPresented: Binding(get: { host.failure != nil }, set: { if !$0 { host.failure = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(host.failure ?? "")
            }
    }
}

/// A row outside every root's host (a view no `rootLook` reaches) mounts its own, so its actions still present.
private struct EnsureRowHost: ViewModifier {
    @Environment(\.threadRowActionHost) private var host

    func body(content: Content) -> some View {
        if host == nil {
            content.modifier(ThreadRowActionHostMount())
        } else {
            content
        }
    }
}

extension View {
    /// The one host for every thread row's rename sheet, archive prompt and failure alert under this view.
    func threadRowActionHost() -> some View {
        modifier(ThreadRowActionHostMount())
    }

    /// Swipe, context menu and the rename and failure alerts for one thread row.
    func threadRowActions(client: EnvironmentClient, meta: SessionMeta) -> some View {
        modifier(ThreadRowActions(client: client, meta: meta, menu: EmptyView())).modifier(EnsureRowHost())
    }

    /// The same, with the caller's rows after Pin and before Archive.
    func threadRowActions<Rows: View>(client: EnvironmentClient, meta: SessionMeta, onMenu: ((Bool) -> Void)? = nil, @ViewBuilder menu: () -> Rows) -> some View {
        modifier(ThreadRowActions(client: client, meta: meta, menu: menu(), onMenu: onMenu)).modifier(EnsureRowHost())
    }
}
