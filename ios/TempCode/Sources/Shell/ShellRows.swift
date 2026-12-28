import SwiftUI
import TempCodeClient
import TempCodeContract

/// The rows Home and a workspace's page share: the status mark, a thread's row and the project menu. The rules behind
/// them are the client package's; nothing here decides what shows.

/// The one list's marks: the needs-you ring in warning (the one loud mark), the 6 pt unread dot in foreground, the
/// spinner of threads at work.
struct RailMark: View {
    enum Kind { case needsYou, unread, working }

    let kind: Kind
    @ScaledMetric(relativeTo: .subheadline) private var column = Layout.markWidth
    @ScaledMetric(relativeTo: .subheadline) private var dot = RailMark.unreadDot

    /// The desktop's unread dot.
    static let unreadDot: CGFloat = 6

    var body: some View {
        ZStack {
            switch kind {
            case .needsYou:
                Glyph(.tcStatusNeedsYou, size: .small)
                    .foregroundStyle(Tint.warning)
            case .unread:
                Circle().fill(Ink.foreground).frame(width: dot, height: dot)
            case .working:
                ProgressView().controlSize(.mini)
            }
        }
        .frame(width: column, height: column)
    }
}

/// One thread of a workspace's page. A thread that needs him reads its cue as the second line ("Approve: run bun test")
/// and its mark is the one loud thing on the row; the row itself is bare. In the split the row the detail shows sits on
/// the selected step. Drawn again only when what it says changed: a push to another thread runs no row.
struct ThreadPageRow: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.shellPose) private var pose
    @Environment(\.openRoute) private var openRoute
    let row: WorkspacePage.Row
    let cue: HomeModel.Cue?

    var body: some View {
        if let client = model.registry.client(row.environmentId) {
            Button { (openRoute ?? navigator.open)(.thread(environmentId: row.environmentId, sessionId: row.meta.id, seq: cue?.seq)) } label: {
                ThreadRow(row: rowModel) { HostGlyph(environmentId: row.environmentId) }
            }
            .buttonStyle(.pressable)
            // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone.
            .deskRow(row.id, selected: isShown)
            .tcRow(.selected(isShown))
            // Start now on a queued root, Resume on a stopped one (thread iOS 20).
            .threadRowActions(client: client, meta: row.meta) {
                RowStateActions(client: client, meta: row.meta)
                MasterPinButton(client: client, session: row.meta)
            }
        }
    }

    /// Nothing in compact: there is no beside.
    private var isShown: Bool {
        pose.isSplit && navigator.isOpen(environmentId: row.environmentId, sessionId: row.meta.id)
    }

    private var rowModel: ThreadRowModel {
        var out: ThreadRowModel
        // The cue's line gives the reason; a cue with none ("Waiting for you", "Failed") only says again what the
        // status mark says, so the row keeps its own second line.
        if let cue, let needs = HomeModel.needsYou([row.meta]).first, cue.text != HomeModel.line(for: needs.kind, rows: []) {
            out = .needsYou(item: needs, cue: cue)
        } else {
            out = ThreadRowModel(session: row.meta, unseen: row.unread)
        }
        // The repo it runs in, where the row stands apart from that repo's heading: said in the model's place.
        if let repo = row.repo { out.model = repo }
        if row.needs {
            // Under "Needs you" the mark is the ring, and red for a failure; the second line says what it needs. Its batch
            // at work, or that it stopped, never takes the ring's place.
            if row.meta.status != .error { out.status = .waiting }
            out.running = false
            if cue == nil, let why = row.why {
                out.word = nil
                out.detail = why
            }
        } else if row.batch > 0, cue == nil {
            out.running = true
            out.word = nil
            out.detail = row.batch == 1 ? "1 thread at work" : "\(row.batch) threads at work"
        }
        return out
    }
}

extension View {
    /// Loads the needs-you cue of every thread in `rows` that waits, failed
    /// or paused, from its newest rows (and a waiting thread's notes), into
    /// `cues` by the row's id.
    func needsYouCues(_ rows: [WorkspacePage.Row], into cues: Binding<[String: HomeModel.Cue]>) -> some View {
        modifier(NeedsYouCues(rows: rows, cues: cues))
    }

    /// Marks this list screen as on screen while it is, so the clients
    /// publish list changes with motion.
    func listOnScreen(_ id: String) -> some View {
        modifier(ListOnScreen(id: id))
    }
}

private struct NeedsYouCues: ViewModifier {
    @Environment(AppModel.self) private var model
    let rows: [WorkspacePage.Row]
    @Binding var cues: [String: HomeModel.Cue]

    func body(content: Content) -> some View {
        let items = rows.compactMap { row in HomeModel.needsYou([row.meta]).first.map { (row.environmentId, $0) } }
        content.task(id: items.map { "\($0.0):\($0.1.id):\($0.1.meta.updatedAt)" }.joined(separator: ",")) {
            for (env, item) in items {
                guard let client = model.registry.client(env) else { continue }
                let tail = item.kind == .paused ? [] : await client.peekTail(item.id)
                // iOS 18: a waiting thread's row reads its notes' State line (NeedsYouNotes.swift).
                var cue = await NeedsYouNotes.cue(HomeModel.cue(for: item, rows: tail), for: item, client: client)
                // A reason reads as plain words, never markdown.
                cue.text = InlineMarkdown.plain(cue.text)
                // The key changed under this task: a newer run owns the cues now.
                guard !Task.isCancelled else { return }
                let key = "\(env):\(item.id)"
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

/// A repo's menu: its settings, its plan, and the fleet switches per
/// computer's copy. The settings find their home themselves.
struct ProjectMenuContent: View {
    @Environment(AppModel.self) private var model
    let project: HomeProject
    let slots: HomeSlots

    var body: some View {
        let meta = project.project
        if let client = model.registry.client(project.environmentId) {
            slots.projectSettings?(client, meta)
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
