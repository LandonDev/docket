import SwiftUI
import TempCodeClient
import TempCodeContract

/// A master's Board segment (docs/IOS-DESIGN.md "Master: the batch is the
/// hero"): the head (the master's status sentence, its age, Threads |
/// Timeline and the batch's ⋯), then one of two pages. Threads is one plain
/// list in four groups, Needs you, Working, Waiting and Landed, with the
/// batch's steps and what the master raised as rows among the threads;
/// Timeline is what happened, newest first. A tap on a row pushes the child's
/// own thread screen. The board is the client's `board(_:)` and `batch(_:)`:
/// `batch.board` when it shows, on every socket open and every 45 s while it
/// shows, the pushes between. Nothing animates on the first paint.
struct MasterView: View {
    let client: EnvironmentClient
    let sessionId: String
    let session: SessionMeta?
    /// The page is in view. Off screen (the pager's other page) the board asks nothing.
    var onScreen = true
    /// The answer to what the master asked goes in its chat: the thread screen brings it forward.
    var onReply: () -> Void = {}
    /// A notice opened the board at a row: the thread screen brings the board forward.
    var onShow: () -> Void = {}
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @State private var page: BoardPage
    @State private var opened: MasterBoard.Opened
    /// When he last looked at these rows: a landing after it is new to him.
    @State private var lookedAt: Int
    /// The steps whose console he opened.
    @State private var openSteps: Set<String> = []
    @State private var timeline = BoardTimelineReader()
    @State private var sheet: MasterSheet?
    @State private var pausing = false
    @State private var failure: String?
    /// The alert's title: "Couldn't pause 2 threads" for a batch switch, else "Couldn't do that".
    @State private var failureTitle = "Couldn't do that"
    /// The DEBUG open ran.
    @State private var debugOpened = false
    /// The row a needs-you notice opened the board at, washed for a moment.
    @State private var marked: String?

    init(client: EnvironmentClient, sessionId: String, session: SessionMeta?, onScreen: Bool = true, onReply: @escaping () -> Void = {}, onShow: @escaping () -> Void = {}) {
        self.client = client
        self.sessionId = sessionId
        self.session = session
        self.onScreen = onScreen
        self.onReply = onReply
        self.onShow = onShow
        let kept = BoardMemory.view(client.environment.id, sessionId)
        _page = State(initialValue: TestHooks.open == "timeline" ? .timeline : kept.page)
        _opened = State(initialValue: kept.opened)
        _lookedAt = State(initialValue: BoardLooks().read(environmentId: client.environment.id, masterId: sessionId) ?? Self.nowMs)
    }

    private static var nowMs: Int { Int(Date.now.timeIntervalSince1970 * 1000) }

    /// The Threads list is drawn and the app is not in the background: a look at the timeline or the chat sees no
    /// landing, so it marks none seen, and an app sent away has stopped looking.
    private var listShows: Bool { onScreen && page == .threads && scenePhase != .background }

    var body: some View {
        let state = client.batchState(sessionId) ?? .empty(masterId: sessionId)
        let board = client.board(sessionId)
        let hostNames = Dictionary(app.registry.ordered.map { ($0.environment.id, $0.environment.name) }, uniquingKeysWith: { first, _ in first })
        let paired = farMetas(state)
        let remote = MasterBoard.remoteChildren(state, localHost: client.environment.id) { env, id in paired["\(env):\(id)"] }
        let metas = MasterBoard.metas(listed: client.listedSessions, answered: board?.children ?? [])
        let rows = MasterBoard.foldRows(children: MasterBoard.children(of: sessionId, in: metas), all: metas, masterId: sessionId, remote: remote)
        let placed = MasterBoard.place(rows, state: state, digestOf: { digest($0, board) }, hostName: { hostNames[$0] })
        let far = Array(Set(rows.compactMap(\.environmentId))).sorted()
        // A far host that connects after the master's own is read then, not at the next renewal.
        let farOpen = far.filter { app.registry.client($0)?.status.transport == .open }
        let pending = app.router.need(for: ThreadKey(environmentId: client.environment.id, sessionId: sessionId))
        VStack(spacing: 0) {
            BoardHead(
                status: board?.status,
                loading: board?.loaded != true && board?.failed != true && client.status.transport == .open,
                failed: board?.failed == true && client.batchState(sessionId) == nil,
                page: $page,
                block: client.operateBlock,
                onAsk: { tell(MasterBoard.askStatus) },
                onRetry: { Task { await client.loadBoard(sessionId) } }
            ) {
                BoardMenu(
                    block: client.operateBlock,
                    rows: rows,
                    candidates: session.map { BoardActions.adoptCandidates(client.listedSessions, master: $0) } ?? [],
                    onAdd: { sheet = .add },
                    onAdopt: { sheet = .adopt },
                    onPause: { pausing = true },
                    onResume: { switchRows(.resume, BoardActions.pausedRows(rows)) },
                    onArchive: { sheet = .archive($0) },
                    // The sheet edits the batch's own rules: before they are read it would save the defaults over them.
                    onRules: client.batchState(sessionId) == nil ? nil : { sheet = .rules }
                )
            }
            #if DEBUG
            .padRowFoot("board.bottom") // the desk's probe: the head is a row of chrome under the segment bar
            #endif
            switch page {
            case .threads:
                // The rows' clocks ("14m") and an item's expiry move with the minute.
                Tick(every: MasterLayout.tick, ticking: onScreen) { tick in
                    threads(rows: rows, placed: placed, state: state, hostNames: hostNames, now: Int(tick.timeIntervalSince1970 * 1000))
                }
            case .timeline:
                BoardTimelineView(
                    client: client,
                    masterId: sessionId,
                    reader: timeline,
                    status: board?.status,
                    rows: rows,
                    moved: BoardTimelineView.movedKey(state: state, status: board?.status),
                    onScreen: onScreen
                )
            }
        }
        .tcGround()
        .task(id: BoardAsk(open: client.status.transport == .open, onScreen: onScreen, far: farOpen)) {
            guard onScreen else { return }
            while !Task.isCancelled {
                await client.loadBoard(sessionId)
                for env in far { await app.registry.client(env)?.loadBoard(sessionId, far: true) }
                try? await Task.sleep(for: .seconds(EnvironmentClient.boardRenewSeconds))
            }
        }
        // A needs-you notice was tapped. The batch is read for that tap, even while the chat shows and never from
        // what was held before it; then a named item (`tc.need`) brings the board forward on Threads, at its row
        // if it is still open. A notice with no id is one only if its words are an open item's title: any other
        // `waiting` notice of this thread is the chat's and stays there.
        .task(id: PendingAsk(need: pending, open: client.status.transport == .open)) {
            guard let pending, client.status.transport == .open else { return }
            // No answer (the link dropped): the notice waits for the next socket.
            guard await client.loadBoard(sessionId), !Task.isCancelled else { return }
            let needs = MasterBoard.openNeeds(client.batchState(sessionId)?.needs, now: Self.nowMs)
            let target = MasterBoard.needRow(needs, id: pending.id, words: pending.words)
            app.router.took(pending)
            guard pending.id != nil || target != nil else { return }
            onShow()
            page = .threads
            marked = target
        }
        .onChange(of: listShows) { _, shows in
            // Read when the rows come on screen and written when they leave (the app going to the background is a
            // leaving too): what lands while he watches stays new until he comes back.
            if shows { lookedAt = BoardLooks().read(environmentId: client.environment.id, masterId: sessionId) ?? Self.nowMs } else { keepLook() }
        }
        .onDisappear { if listShows { keepLook() } }
        .onChange(of: page) { BoardMemory.keep(client.environment.id, sessionId) { $0.page = page } }
        .onChange(of: opened) { BoardMemory.keep(client.environment.id, sessionId) { $0.opened = opened } }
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
            guard !debugOpened, client.batchState(sessionId) != nil, let open = TestHooks.open else { return }
            debugOpened = true
            switch open {
            case "rules": sheet = .rules
            case "add-thread": sheet = .add
            case "adopt": sheet = .adopt
            case "archive-done": sheet = .archive(.done)
            default: break
            }
        }
    }

    /// The Threads page: the four groups, or the empty board's way in.
    @ViewBuilder
    private func threads(rows: [MasterBoard.Row], placed: [MasterBoard.Placed], state: BatchState, hostNames: [String: String], now: Int) -> some View {
        let needs = MasterBoard.openNeeds(state.needs, now: now)
        let sections = MasterBoard.sections(
            threads: placed,
            needs: needs,
            limits: MasterBoard.limitRows(placed) { MasterBoard.clockTime($0) },
            steps: MasterBoard.stepRows(BatchSteps.liveSteps(state)),
            open: opened,
            lookedAt: lookedAt
        )
        let agents = MasterBoard.waitingAgents(rows) { env in env.map { app.registry.client($0)?.listedSessions ?? [] } ?? client.listedSessions }
        ScrollViewReader { proxy in
            List {
                if sections.isEmpty {
                    EmptyState("No threads yet", icon: .bubbleLeft) {
                        PillButton("New thread", icon: .plus) { sheet = .add }
                            .disabled(client.operateBlock != nil)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Layout.emptyPadding)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                }
                ForEach(sections) { section in
                    Section {
                        ForEach(section.items) { item in
                            row(item, in: section.id, agents: agents, hostNames: hostNames, now: now)
                                // Rows of navigation have no rules between them; the one fill is the row a notice opened, neutral and brief.
                                .listRowInsets(EdgeInsets())
                                .listRowSeparator(.hidden)
                                .listRowBackground(marked == item.id ? Surface.muted : Color.clear)
                                .id(item.id)
                        }
                    } header: {
                        SectionHeader(section.id.label)
                            .listRowInsets(EdgeInsets())
                    }
                }
            }
            .tcList()
            .listSectionSpacing(0)
            // A plain list adds its own top margin over the first section; the heading brings its own.
            .contentMargins(.top, 0, for: .scrollContent)
            .animation(Motion.base, value: marked)
            // The wash says "here" and then lets go.
            .task(id: marked) {
                guard marked != nil else { return }
                #if DEBUG
                // The proof's tapped notice keeps its fill for the screenshot.
                if TestHooks.notification != nil { return }
                #endif
                try? await Task.sleep(for: MasterLayout.markHold)
                marked = nil
            }
            // The row a notice opened the board at comes into view.
            .onChange(of: marked, initial: true) {
                guard let marked else { return }
                Motion.withoutAnimation { proxy.scrollTo(marked, anchor: .center) }
            }
        }
    }

    @ViewBuilder
    private func row(_ item: MasterBoard.Item, in group: MasterBoard.Group, agents: [String: [MasterBoard.AgentLine]], hostNames: [String: String], now: Int) -> some View {
        switch item {
        case .thread(let placed, let dense, let fresh):
            BoardThreadRow(
                placed: placed,
                dense: dense,
                fresh: fresh,
                client: clientFor(placed.row),
                hostName: placed.row.environmentId.flatMap { hostNames[$0] },
                agents: agents[placed.row.key] ?? [],
                now: now
            )
        case .need(let need):
            BoardNeedRow(need: need, block: client.operateBlock, onReply: onReply) { dismiss(need) }
        case .limit(let limit):
            BoardLimitRow(limit: limit, block: block(for: limit)) { resume(limit) }
        case .step(let step):
            BoardStepRow(
                step: step,
                failed: group == .needs,
                open: openSteps.contains(step.id),
                block: client.operateBlock,
                onToggle: { toggle(step.id) },
                onStop: { stop(step.id) },
                onRunAgain: { tell(MasterBoard.runAgainWords(step.name)) }
            )
        case .fold(let fold, let count, let open):
            BoardFoldRow(words: fold.words(count), open: open) {
                withAnimation(open ? Motion.collapse : Motion.expand) {
                    switch fold {
                    case .queue: opened.queue.toggle()
                    case .landed: opened.landed.toggle()
                    }
                }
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

    /// A row's digest from its own host's board: this client's for a local row, the paired host's for a far one.
    private func digest(_ row: MasterBoard.Row, _ board: BoardHeld?) -> BoardDigest? {
        guard let env = row.environmentId else { return board?.digests[row.sessionId] }
        return app.registry.client(env)?.board(sessionId)?.digests[row.sessionId]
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

    private func keepLook() {
        BoardLooks().write(environmentId: client.environment.id, masterId: sessionId, at: Self.nowMs)
    }

    private func toggle(_ stepId: String) {
        withAnimation(openSteps.contains(stepId) ? Motion.collapse : Motion.expand) {
            if openSteps.contains(stepId) { openSteps.remove(stepId) } else { openSteps.insert(stepId) }
        }
    }

    private func act(_ body: @escaping () async throws -> Void) {
        Task {
            do {
                try await body()
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }

    /// His message to the master, as if typed: Ask for a fresh status, Run again for a failed step. It goes into the
    /// master's live turn or waits for its next one (`queue.add`); no host call runs a step for the board.
    private func tell(_ words: String) {
        act { try await client.queue(sessionId, text: words) }
    }

    private func dismiss(_ need: NeedsYou) {
        act { try await client.clearNeed(sessionId, id: need.id) }
    }

    private func stop(_ stepId: String) {
        act { try await client.stopBatchStep(sessionId, stepId: stepId) }
    }

    /// Resume all is off only when no thread the limit holds can be resumed from this phone: the reason is its
    /// first host's.
    private func block(for limit: MasterBoard.LimitRow) -> ActionBlock? {
        let hosts = limit.rows.compactMap(clientFor)
        if hosts.contains(where: { $0.operateBlock == nil }) { return nil }
        return hosts.first?.operateBlock ?? client.operateBlock
    }

    /// Resume all: each thread a limit holds, on its own host. Every one is tried; the first refusal is said
    /// once they all have been, with its thread's title, and a thread on a host not paired here is said too.
    private func resume(_ limit: MasterBoard.LimitRow) {
        Task {
            var refusal: String?
            for row in limit.rows {
                do {
                    guard let host = clientFor(row) else { throw ActionError.refused(message: "its computer is not paired with this phone", forbidden: false) }
                    try await host.resume(row.sessionId)
                } catch {
                    if refusal == nil { refusal = "\(row.title.isEmpty ? "A thread" : row.title): \(ActionError.wrap(error).message)" }
                }
            }
            if let refusal { failure = refusal }
        }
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
}

/// What makes the board ask again: the socket, whether it shows, and the far hosts that hold rows and are connected.
private struct BoardAsk: Hashable {
    let open: Bool
    let onScreen: Bool
    let far: [String]
}

/// What makes the board read for a tapped notice: the notice, once the socket is open.
private struct PendingAsk: Hashable {
    let need: PendingNeed?
    let open: Bool
}

/// The board's two pages.
enum BoardPage: String, Hashable, Sendable {
    case threads, timeline
}

/// How he left each master's board, for the app's run (the desktop's
/// `useBoardView`): which page shows and which folds he opened. A relaunch
/// starts each board on Threads with its folds closed.
@MainActor
enum BoardMemory {
    struct Kept {
        var page = BoardPage.threads
        var opened = MasterBoard.Opened()
    }

    private static var views: [String: Kept] = [:]

    static func view(_ environmentId: String, _ masterId: String) -> Kept {
        views["\(environmentId):\(masterId)"] ?? Kept()
    }

    static func keep(_ environmentId: String, _ masterId: String, _ change: (inout Kept) -> Void) {
        var kept = view(environmentId, masterId)
        change(&kept)
        views["\(environmentId):\(masterId)"] = kept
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

/// The batch's ⋯ at the end of the head: New thread… and Add existing
/// thread…, Pause all and Resume all, Archive done… and Archive all…, then
/// When done… (the rules sheet). The thread's own ⋯ stays in the navigation
/// bar. A row with nothing to act on is disabled, never hidden; a key that
/// cannot operate sees the reason as the menu's last line.
private struct BoardMenu: View {
    let block: ActionBlock?
    let rows: [MasterBoard.Row]
    let candidates: [SessionMeta]
    let onAdd: () -> Void
    let onAdopt: () -> Void
    let onPause: () -> Void
    let onResume: () -> Void
    let onArchive: (BoardActions.Which) -> Void
    /// nil until the batch's rules are read.
    let onRules: (() -> Void)?

    var body: some View {
        let pausable = BoardActions.pausableRows(rows)
        let paused = BoardActions.pausedRows(rows)
        let done = BoardActions.doneRows(rows)
        Menu {
            Button(action: onAdd) { Label("New thread…", icon: .plusBubble) }
                .disabled(block != nil)
            Button(action: onAdopt) { Label("Add existing thread…", icon: .trayAndArrowDown) }
                .disabled(block != nil || candidates.isEmpty)
            Divider()
            Button(action: onPause) { Label("Pause all", icon: .pause) }
                .disabled(pausable.isEmpty || block != nil)
            Button(action: onResume) { Label("Resume all", icon: .play) }
                .disabled(paused.isEmpty || block != nil)
            Divider()
            Button { onArchive(.done) } label: { Label("Archive done…", icon: .archivebox) }
                .disabled(done.isEmpty || block != nil)
            Button { onArchive(.all) } label: { Label("Archive all…", icon: .archivebox) }
                .disabled(rows.isEmpty || block != nil)
            Divider()
            Button { onRules?() } label: { Label("When done…", icon: .checklist) }
                .disabled(onRules == nil)
            if let block { Text(block.text(now: Date().timeIntervalSince1970 * 1000)) }
        } label: {
            // A quiet control in content: the glyph alone, flat, in a 44 pt touch.
            Glyph(.ellipsis, size: .large)
                .foregroundStyle(Ink.foreground)
                // The glyph ends on the text edge, where every clock ends; its touch is still 44 pt.
                .frame(minWidth: Layout.hitTarget, minHeight: Layout.hitTarget, alignment: .trailing)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("Batch actions")
        .accessibilityIdentifier("master-menu")
    }
}
