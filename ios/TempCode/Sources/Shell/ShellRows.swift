import SwiftUI
import TempCodeClient
import TempCodeContract

/// The rows the three Home levels share: the rail's status mark, the
/// working line, a thread row at its depth, and the project menu (the
/// workspace screen's project card is ProjectCardView.swift). The rules behind them are the client package's
/// `HomeSections`; nothing here decides what shows.

/// The desktop rail's one mark per workspace, from its status table: the
/// pause bars in muted ink, the needs-you ring in warning (the one loud
/// mark), the 6 pt unread dot in foreground. Working has no mark of its own:
/// the working line under the name leads with the spinner.
struct RailMark: View {
    let status: RailStatus
    @ScaledMetric(relativeTo: .subheadline) private var column = Layout.markWidth
    @ScaledMetric(relativeTo: .subheadline) private var dot = RailMark.unreadDot

    /// The desktop's unread dot.
    static let unreadDot: CGFloat = 6

    var body: some View {
        ZStack {
            switch status {
            case .paused:
                Glyph(.pause, size: .small)
                    .foregroundStyle(Ink.muted)
            case .needsYou:
                Glyph(.tcStatusNeedsYou, size: .small)
                    .foregroundStyle(Tint.warning)
            case .unread:
                Circle().fill(Ink.foreground).frame(width: dot, height: dot)
            case .busy:
                ProgressView().controlSize(.mini)
            }
        }
        .frame(width: column, height: column)
        .accessibilityLabel(label)
    }

    private var label: String {
        let threads = status.count == 1 ? "1 thread" : "\(status.count) threads"
        switch status {
        case .paused: return "Paused, \(threads)"
        case .needsYou: return "Needs you, \(threads)"
        case .busy: return "Working, \(threads)"
        case .unread: return "Unread, \(threads)"
        }
    }
}

/// What a busy workspace is doing, under its name: the spinner, the newest
/// working thread's title, and how many more work beside it.
struct WorkingLine: View {
    let running: [HostedSession]

    var body: some View {
        if let first = running.first {
            HStack(spacing: 6) {
                ProgressView().controlSize(.mini)
                Text(first.meta.title.isEmpty ? "Untitled" : first.meta.title)
                    .textStep(.meta)
                    .lineLimit(1)
                if running.count > 1 {
                    // A count is a fact: muted, never faint.
                    CountText("+\(running.count - 1)", step: .meta)
                        .foregroundStyle(.secondary)
                        .fixedSize()
                }
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// One thread row of a level, or the dim row for the settled children left
/// out. A thread that needs the user reads its cue as the second line
/// ("Approve: run bun test") and its mark is the one loud thing on the row;
/// the row itself is bare. In the split the row the detail shows sits on the
/// selected step.
struct ShellRowView: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.shellPose) private var pose
    let row: ShellRow
    let cue: HomeModel.Cue?

    var body: some View {
        if let client = model.registry.client(row.environmentId) {
            switch row {
            case .thread(let env, let item, let depth):
                Button { navigator.open(.thread(environmentId: env, sessionId: item.id, seq: cue?.seq)) } label: {
                    ThreadRow(row: rowModel(item, depth: depth)) { HostGlyph(environmentId: env) }
                }
                .buttonStyle(.pressable)
                // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone.
                .deskRow(row.id, selected: isShown(env, item))
                .tcRow(.selected(isShown(env, item)))
                // Start now on a queued root, Resume on a stopped one (thread iOS 20).
                .threadRowActions(client: client, meta: item.meta) {
                    RowStateActions(client: client, meta: item.meta)
                    MasterPinButton(client: client, session: item.meta)
                }
            case .more(let env, let root, let hidden):
                Button { navigator.open(.thread(environmentId: env, sessionId: root.id, seq: nil)) } label: {
                    DimRow(hidden == 1 ? "1 more" : "\(hidden) more")
                        .padding(.leading, Layout.rowTextEdge + Layout.indent)
                }
                .buttonStyle(.pressable)
                .deskRow(row.id)
                .tcRow()
            }
        }
    }

    /// In the split, the row whose thread is the detail root sits on the
    /// selected step, so the sidebar says what the detail shows. Nothing in
    /// compact: there is no beside.
    private func isShown(_ environmentId: String, _ item: ThreadItem) -> Bool {
        pose.isSplit && navigator.isOpen(environmentId: environmentId, sessionId: item.id)
    }

    private func rowModel(_ item: ThreadItem, depth: Int) -> ThreadRowModel {
        var out: ThreadRowModel
        // The cue's line gives the reason; a cue with none ("Waiting for you", "Failed") only says again what the
        // status mark says, so the row keeps its own second line.
        if let cue, let needs = HomeModel.needsYou([item.meta]).first, cue.text != HomeModel.line(for: needs.kind, rows: []) {
            out = .needsYou(item: needs, cue: cue)
        } else {
            out = ThreadRowModel(session: item.meta, unseen: item.unseen)
        }
        out.depth = depth
        return out
    }
}

extension View {
    /// Loads the needs-you cue of every thread in `rows` that waits, failed
    /// or paused, from its newest rows (and a waiting thread's notes), into
    /// `cues` keyed by `ShellCues.key`.
    func needsYouCues(_ rows: [ShellRow], into cues: Binding<[String: HomeModel.Cue]>) -> some View {
        modifier(NeedsYouCues(rows: rows, cues: cues))
    }

    /// Marks this list screen as on screen while it is, so the clients
    /// publish list changes with motion.
    func listOnScreen(_ id: String) -> some View {
        modifier(ListOnScreen(id: id))
    }
}

enum ShellCues {
    static func key(_ environmentId: String, _ sessionId: String) -> String {
        "\(environmentId):\(sessionId)"
    }

    static func cue(for row: ShellRow, in cues: [String: HomeModel.Cue]) -> HomeModel.Cue? {
        guard case .thread(let env, let item, _) = row else { return nil }
        return cues[key(env, item.id)]
    }

    /// The needs-you threads among the rows, with their hosts.
    static func items(_ rows: [ShellRow]) -> [(String, NeedsYouItem)] {
        rows.compactMap { row in
            guard case .thread(let env, let item, _) = row, let needs = HomeModel.needsYou([item.meta]).first else { return nil }
            return (env, needs)
        }
    }
}

private struct NeedsYouCues: ViewModifier {
    @Environment(AppModel.self) private var model
    let rows: [ShellRow]
    @Binding var cues: [String: HomeModel.Cue]

    func body(content: Content) -> some View {
        let items = ShellCues.items(rows)
        content.task(id: items.map { "\($0.0):\($0.1.id):\($0.1.meta.updatedAt)" }.joined(separator: ",")) {
            for (env, item) in items {
                guard let client = model.registry.client(env) else { continue }
                let tail = item.kind == .paused ? [] : await client.peekTail(item.id)
                // iOS 18: a waiting thread's row reads its notes' State line (NeedsYouNotes.swift).
                let cue = await NeedsYouNotes.cue(HomeModel.cue(for: item, rows: tail), for: item, client: client)
                // The key changed under this task: a newer run owns the cues now.
                guard !Task.isCancelled else { return }
                let key = ShellCues.key(env, item.id)
                if cues[key] != cue { cues[key] = cue }
            }
        }
    }
}

/// A list on screen tells the router once its push or pop has settled: the catch-up publish it starts lands after
/// the gesture's first frames and without motion, so rows never move under his finger (audit #5). A pop he
/// cancels takes the list off screen again before the wait ends, and nothing is published.
private struct ListOnScreen: ViewModifier {
    @Environment(NavigationRouter.self) private var router
    let id: String
    @State private var arriving: Task<Void, Never>?

    func body(content: Content) -> some View {
        content
            .onAppear {
                arriving?.cancel()
                arriving = Task {
                    try? await Task.sleep(for: ShellNavigator.listSettle)
                    guard !Task.isCancelled else { return }
                    Motion.withoutAnimation { _ = router.lists.insert(id) }
                }
            }
            .onDisappear {
                arriving?.cancel()
                arriving = nil
                router.lists.remove(id)
            }
    }
}

/// A project's menu: New Thread, its settings, its plan, and the fleet switches per
/// host copy. The lead copy (the first host in registry order) takes the
/// plus and the settings entry; the settings find their home themselves.
struct ProjectMenuContent: View {
    @Environment(AppModel.self) private var model
    let project: HomeProject
    let slots: HomeSlots
    let newThread: (EnvironmentClient, WorkspaceMeta, ProjectMeta?) -> Void

    var body: some View {
        let meta = project.project
        if let client = model.registry.client(project.environmentId) {
            if let workspace = client.workspaces.first(where: { $0.id == meta.workspaceId }) {
                Button("New Thread", icon: .squareAndPencil) { newThread(client, workspace, meta) }
            }
            if let settings = slots.projectSettings {
                Divider()
                settings(client, meta)
            }
            slots.projectPlan?(client, meta)
            if let batch = slots.projectBatch {
                Divider()
                if project.isLinked {
                    // One set per host: each acts on that host's copy alone.
                    ForEach(project.members, id: \.environmentId) { member in
                        if let memberClient = model.registry.client(member.environmentId) {
                            Section(memberClient.environment.name) { batch(memberClient, member.group.project) }
                        }
                    }
                } else {
                    batch(client, meta)
                }
            }
        }
    }
}

/// New thread, shared by every screen: the one call is `start(in:)`, a scope
/// in and its draft out. It focuses the scope's one remembered draft (a
/// project's, a workspace's chats', Chats' or Work Chats') in its shell,
/// setting the type when one is asked for and keeping the text (RootView
/// supplies `openDraft`).
@MainActor @Observable
final class NewThreadPresenter {
    @ObservationIgnored var openDraft: ((String, ThreadType?, ProjectDraft.Filed?) -> Void)?
    /// Opens a scope's shell on its draft as it stands: a draft that just moved there.
    @ObservationIgnored var openShell: ((String) -> Void)?
    /// Every host's lists, for a workspace's scope; the root sets it.
    @ObservationIgnored var hosts: () -> [HomeHostInput] = { [] }

    /// `scope` is a `StripScope.key`: a project's key, a workspace's `loose:` key, `HomeSections.chatsKey` or
    /// `workChatsKey`.
    func start(in scope: String, type: ThreadType? = nil) {
        openDraft?(scope, type, nil)
    }

    /// The plus of a place on a job's or a repo's page: `tab` is the row of the one list (`WorkspaceTab.id`), `place`
    /// a place of it (`WorkspacePage.Place.id`), the job's own when nil. Chats' and Work Chats' keys are rows too.
    func start(tab: String, place: String?, type: ThreadType? = nil) {
        guard tab != HomeSections.chatsKey, tab != HomeSections.workChatsKey else { return start(in: place ?? tab, type: type) }
        guard let shell = shellOf(tab, place ?? tab) else { return }
        openDraft?(shell, type, .init(tab: tab, place: place ?? tab))
    }

    /// The shell a place's draft lives in; the root sets it.
    @ObservationIgnored var shellOf: (_ tab: String, _ place: String) -> String? = { _, _ in nil }

    func show(_ scope: String) { openShell?(scope) }

    func compose(_ client: EnvironmentClient, _ workspace: WorkspaceMeta, _ project: ProjectMeta?) {
        compose(client, workspace, project, type: nil)
    }

    func compose(_ client: EnvironmentClient, _ workspace: WorkspaceMeta, _ project: ProjectMeta?, type: ThreadType?) {
        let environmentId = client.environment.id
        guard let key = project.map({ ProjectPairs.key(environmentId, $0) })
            ?? ThreadStrip.scope(workspace: environmentId, workspaceId: workspace.id, hosts: hosts())?.key else { return }
        start(in: key, type: type)
    }
}


/// A failure said in words: the failure mark (`.exclamationmarkCircle` in
/// `Tint.destructive`) leading, the reason in `Tint.destructiveText`, in the
/// surrounding font. Every failure line in the shell's lists and sheets.
struct FailureWords: View {
    let text: String
    var lineLimit: Int? = nil

    init(_ text: String, lineLimit: Int? = nil) {
        self.text = text
        self.lineLimit = lineLimit
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
            Glyph(.exclamationmarkCircle, size: .small)
                .foregroundStyle(Tint.destructive)
                .accessibilityHidden(true)
            Text(text)
                .foregroundStyle(Tint.destructiveText)
                .lineLimit(lineLimit)
        }
    }
}
