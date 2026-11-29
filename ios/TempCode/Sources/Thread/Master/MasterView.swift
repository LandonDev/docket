import SwiftUI
import TempCodeClient
import TempCodeContract

/// A master's Board segment (docs/IOS-DESIGN.md "Master: the batch is the
/// hero"): the bar with + Thread and the batch's ⋯, then one plain list of
/// the batch's roots in four groups (Needs you, Running, Queued, Done) and,
/// as the list's last section, the foot: the summary, the rules as one
/// sentence with Edit, the blocked line and the steps with the running one's
/// console. A tap on a row pushes the child's own thread screen. The state is
/// the client's `batch(_:)`, loaded on appear, on every socket open and every
/// 5 s while the board shows; the push keeps it current between. Nothing
/// animates on the first paint.
struct MasterView: View {
    let client: EnvironmentClient
    let sessionId: String
    let session: SessionMeta?
    /// The thread's model (nil until the client holds it), never its state:
    /// a view that kept the state would share its arrays.
    let held: ThreadModel?
    /// The page is in view. Off screen (the pager's other page) the board
    /// draws the thread as it last read it and reads nothing (`HeroGate`).
    var onScreen = true
    @State private var gate = HeroGate()
    private var thread: ThreadState { gate.state(held, onScreen: onScreen) }
    @Environment(AppModel.self) private var app
    /// The person's own fold of each row's task list, by row key.
    @State private var tasksOpen: [String: Bool] = [:]
    /// Failed steps whose console the person hid.
    @State private var foldedSteps: Set<String> = []
    @State private var sheet: MasterSheet?
    @State private var pausing = false
    @State private var failure: String?
    /// The alert's title: "Couldn't pause 2 threads" for a batch switch, else "Couldn't do that".
    @State private var failureTitle = "Couldn't do that"
    /// The DEBUG open ran.
    @State private var opened = false

    var body: some View {
        let state = client.batchState(sessionId) ?? .empty(masterId: sessionId)
        let hostNames = Dictionary(app.registry.ordered.map { ($0.environment.id, $0.environment.name) }, uniquingKeysWith: { first, _ in first })
        let paired = farMetas(state)
        let remote = MasterBoard.remoteChildren(state, localHost: client.environment.id) { env, id in paired["\(env):\(id)"] }
        let rows = MasterBoard.foldRows(children: MasterBoard.children(of: sessionId, in: client.listedSessions), all: client.listedSessions, masterId: sessionId, remote: remote)
        let sections = MasterBoard.sections(rows)
        let agents = MasterBoard.rowAgentLines(rows) { env in env.map { app.registry.client($0)?.listedSessions ?? [] } ?? client.listedSessions }
        let landed = Set(state.landed)
        let steps = BatchSteps.liveSteps(state)
        let titleOf = { (id: String) -> String? in
            rows.first { $0.sessionId == id || $0.batchKey == id }?.title
                ?? state.children?.first { $0.sessionId == id || "\($0.environmentId):\($0.sessionId)" == id }?.title
        }
        VStack(spacing: 0) {
            MasterBar(
                block: client.operateBlock,
                rows: rows,
                candidates: session.map { BoardActions.adoptCandidates(client.listedSessions, master: $0) } ?? [],
                onAdd: { sheet = .add },
                onAdopt: { sheet = .adopt },
                onPause: { pausing = true },
                onResume: { switchRows(.resume, BoardActions.pausedRows(rows)) },
                onArchive: { sheet = .archive($0) }
            )
            // No rule and no ground under the bar: the first heading's own 24 pt sit under its controls.
            List {
                if rows.isEmpty {
                    EmptyState("No threads yet", icon: .bubbleLeft)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 40)
                        .listRowInsets(EdgeInsets())
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                }
                ForEach(sections) { section in
                    Section {
                        ForEach(section.rows) { row in
                            MasterRowView(
                                row: row,
                                client: clientFor(row),
                                landed: landed.contains(row.batchKey),
                                hostName: row.environmentId.flatMap { hostNames[$0] },
                                agents: agents[row.key],
                                tasksOpen: $tasksOpen,
                                fleetSize: rows.count
                            )
                            // Rows of navigation have no rules between them, and a waiting row
                            // no wash: its mark is the one loud thing.
                            .listRowInsets(EdgeInsets())
                            .listRowSeparator(.hidden)
                            .listRowBackground(Color.clear)
                        }
                    } header: {
                        SectionHeader(section.id.label) { CountText(section.rows.count) }
                            .listRowInsets(EdgeInsets())
                    }
                }
                Section {
                    BatchFoot(
                        state: state,
                        steps: steps,
                        folded: $foldedSteps,
                        titleOf: titleOf,
                        hostName: { hostNames[$0] },
                        block: client.operateBlock,
                        onStop: stop
                    )
                } header: {
                    SectionHeader("When the threads are done") {
                        Button { sheet = .rules } label: {
                            // The header keeps its height; the word's touch reaches 44 pt around it.
                            Text("Edit")
                                .font(.footnote)
                                .frame(minWidth: Layout.rowHeight)
                                .touchOutset(top: Layout.rowVertical * 2, bottom: Layout.rowVertical * 2)
                        }
                        .buttonStyle(.pressableStatic)
                        .accessibilityIdentifier("batch-edit")
                    }
                    .listRowInsets(EdgeInsets())
                }
            }
            .tcList()
            .listSectionSpacing(0)
            // A plain list adds its own top margin over the first section; the heading brings its 24.
            .contentMargins(.top, 0, for: .scrollContent)
        }
        .tcGround()
        .task(id: client.status.transport == .open) { await client.loadBatch(sessionId) }
        .task {
            // The desktop's floor under the push while the board shows.
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(5))
                if Task.isCancelled { return }
                await client.loadBatch(sessionId)
            }
        }
        .sheet(item: $sheet) { which in
            sheetView(which, state: state, rows: rows)
        }
        .confirmationDialog(pauseCopy(rows).title, isPresented: $pausing, titleVisibility: .visible) {
            Button(pauseCopy(rows).confirmLabel) { switchRows(.pause, BoardActions.pausableRows(rows)) }
        } message: {
            Text(pauseCopy(rows).body)
        }
        .alert(failureTitle, isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil; failureTitle = "Couldn't do that" } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
        .onChange(of: client.batchState(sessionId) != nil, initial: true) {
            // DEBUG proof: open one sheet once the batch has landed.
            guard !opened, client.batchState(sessionId) != nil, let open = TestHooks.open else { return }
            opened = true
            switch open {
            case "rules": sheet = .rules
            case "add-thread": sheet = .add
            case "adopt": sheet = .adopt
            case "archive-done": sheet = .archive(.done)
            default: break
            }
        }
    }

    @ViewBuilder
    private func sheetView(_ which: MasterSheet, state: BatchState, rows: [MasterBoard.Row]) -> some View {
        if let session {
            switch which {
            case .rules:
                RulesSheet(client: client, master: session, rules: state.rules)
            case .add:
                AddThreadSheet(client: client, master: session, rows: rows)
            case .adopt:
                AdoptThreadSheet(client: client, master: session)
            case .archive(let which):
                ArchiveBatchSheet(client: client, master: session, which: which, count: which == .done ? BoardActions.doneRows(rows).count : rows.count)
            }
        }
    }

    /// The far children's metas from their own hosts' clients, keyed `<env>:<id>`, read on the main actor.
    private func farMetas(_ state: BatchState) -> [String: SessionMeta] {
        var out: [String: SessionMeta] = [:]
        for far in state.children ?? [] where far.environmentId != client.environment.id {
            if let meta = app.registry.client(far.environmentId)?.session(far.sessionId) { out["\(far.environmentId):\(far.sessionId)"] = meta }
        }
        return out
    }

    private func pauseCopy(_ rows: [MasterBoard.Row]) -> BoardActions.ConfirmCopy {
        BoardActions.pauseCopy(count: BoardActions.pausableRows(rows).count)
    }

    /// The row's own host's client: this one for a local row, the paired host's for a remote one, else nil.
    private func clientFor(_ row: MasterBoard.Row) -> EnvironmentClient? {
        guard let env = row.environmentId else { return client }
        return app.registry.client(env)
    }

    /// Pause all or Resume all: `session.batch` over the qualifying local
    /// rows, never the master's own pause (that would pause its turn too).
    private func switchRows(_ action: Methods.SessionBatch.Params.Action, _ rows: [MasterBoard.Row]) {
        let ids = BoardActions.localIds(rows)
        guard !ids.isEmpty else { return }
        Task {
            do {
                let result = try await client.sessionBatch(action, ids: ids)
                if let first = result.failed.first {
                    let title = rows.first { $0.sessionId == first.sessionId }?.title ?? "A thread"
                    let words = BoardActions.failureWords(action, failed: result.failed.count, firstTitle: title, firstError: first.error)
                    failureTitle = words.title
                    failure = words.message
                }
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }

    private func stop(_ stepId: String) {
        Task {
            do {
                try await client.stopBatchStep(sessionId, stepId: stepId)
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}

/// The board's sheets.
enum MasterSheet: Identifiable, Hashable {
    case rules
    case add
    case adopt
    case archive(BoardActions.Which)

    var id: String {
        switch self {
        case .rules: "rules"
        case .add: "add"
        case .adopt: "adopt"
        case .archive(let which): "archive-\(which.rawValue)"
        }
    }
}

/// The 44 pt bar under the segment control: + Thread (New thread…, Add
/// existing thread…) on the left, the batch's ⋯ (Pause all, Resume all,
/// Archive done…, Archive all…) on the right. The thread's own ⋯ stays in
/// the navigation bar. A row with nothing to act on is disabled, never
/// hidden; a key that cannot operate sees the reason as each menu's last line.
private struct MasterBar: View {
    let block: ActionBlock?
    let rows: [MasterBoard.Row]
    let candidates: [SessionMeta]
    let onAdd: () -> Void
    let onAdopt: () -> Void
    let onPause: () -> Void
    let onResume: () -> Void
    let onArchive: (BoardActions.Which) -> Void

    var body: some View {
        let now = Date().timeIntervalSince1970 * 1000
        let pausable = BoardActions.pausableRows(rows)
        let paused = BoardActions.pausedRows(rows)
        let done = BoardActions.doneRows(rows)
        HStack(spacing: 8) {
            Menu {
                Button(action: onAdd) { Label("New thread…", icon: .plusBubble) }
                    .disabled(block != nil)
                Button(action: onAdopt) { Label("Add existing thread…", icon: .trayAndArrowDown) }
                    .disabled(block != nil || candidates.isEmpty)
                if let block { Text(block.text(now: now)) }
            } label: {
                HStack(spacing: 6) {
                    Glyph(.plus, size: .small)
                    Text("Thread")
                }
            }
            .tcButton(.secondary, size: .small)
            .accessibilityLabel("Add a thread")
            .accessibilityIdentifier("master-add")
            Spacer(minLength: 8)
            Menu {
                Button(action: onPause) { Label("Pause all", icon: .pause) }
                    .disabled(pausable.isEmpty || block != nil)
                Button(action: onResume) { Label("Resume all", icon: .play) }
                    .disabled(paused.isEmpty || block != nil)
                Divider()
                Button { onArchive(.done) } label: { Label("Archive done…", icon: .archivebox) }
                    .disabled(done.isEmpty || block != nil)
                Button { onArchive(.all) } label: { Label("Archive all…", icon: .archivebox) }
                    .disabled(rows.isEmpty || block != nil)
                if let block { Text(block.text(now: now)) }
            } label: {
                // A quiet control in content: the glyph alone, flat, in a 44 pt touch.
                Glyph(.ellipsis, size: .large)
                    .foregroundStyle(Ink.foreground)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("Batch actions")
            .accessibilityIdentifier("master-menu")
        }
        .padding(.horizontal, Layout.textEdge)
        // A minimum: the pills grow with the text size, and the bar with them.
        .frame(minHeight: MasterLayout.barHeight)
    }
}
