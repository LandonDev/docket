import SwiftUI
import TempCodeClient
import TempCodeContract

/// A master's Board segment (docs/IOS-DESIGN.md "Master: the batch is the
/// hero"): the head (the master's status sentence, its age, Threads |
/// Timeline and the batch's ⋯), then one of two pages. Threads is one plain
/// list in four groups, Needs you, Working, Waiting and Landed, with the
/// batch's steps and what the master raised as rows among the threads;
/// Timeline is what happened, newest first. A tap on a row pushes the child's
/// own thread screen. Select threads (the batch's ⋯) turns the list into ticks:
/// a tap ticks a thread on this host, and the foot's Actions run the fleet
/// switches over the ticked ones (Pause, Resume, Stop, Archive done) or tell
/// the master to end their reviews and land; Done leaves. The board is the
/// client's `board(_:)` and `batch(_:)`:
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
    /// He began or ended selecting: the select foot takes the dock's place, so the thread screen puts the dock away.
    var onSelecting: (Bool) -> Void = { _ in }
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
    /// The limit rows with a press out.
    @State private var pressing: Set<String> = []
    /// The threads he ticked while he selects; nil at rest.
    @State private var selection: MasterBoard.Selection?
    /// The reviews "End reviews and land" asked to end, waiting for his confirm.
    @State private var ending: [MasterBoard.OrderThread] = []

    init(client: EnvironmentClient, sessionId: String, session: SessionMeta?, onScreen: Bool = true, onReply: @escaping () -> Void = {}, onShow: @escaping () -> Void = {}, onSelecting: @escaping (Bool) -> Void = { _ in }) {
        self.client = client
        self.sessionId = sessionId
        self.session = session
        self.onScreen = onScreen
        self.onReply = onReply
        self.onShow = onShow
        self.onSelecting = onSelecting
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
                    onSelect: !rows.contains(where: MasterBoard.ticks) ? nil : {
                        page = .threads
                        selection = MasterBoard.Selection()
                    },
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
        .onChange(of: page) {
            BoardMemory.keep(client.environment.id, sessionId) { $0.page = page }
            // The ticks are the Threads list's: another page ends the selecting.
            if page != .threads { selection = nil }
        }
        .onChange(of: selection != nil, initial: true) { _, on in onSelecting(on) }
        .onDisappear { onSelecting(false) }
        .confirmationDialog(MasterBoard.endReviewsTitle(ending.count), isPresented: Binding(get: { !ending.isEmpty }, set: { if !$0 { ending = [] } }), titleVisibility: .visible) {
            Button("End \(ending.count)") { tell(MasterBoard.endReviewWords(ending)) }
        } message: {
            Text(MasterBoard.endReviewsBody(ending))
        }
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
            case "select":
                // The proof's select mode: the first two threads ticked.
                var picked = MasterBoard.Selection()
                for id in rows.filter(MasterBoard.ticks).map(\.sessionId).prefix(2) { picked.toggle(id) }
                selection = picked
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
            limits: MasterBoard.limitRows(placed, time: { MasterBoard.clockTime($0) }, clock: { LimitStrip.resetClock($0, now: now) }, now: now),
            steps: MasterBoard.stepRows(BatchSteps.liveSteps(state)),
            open: opened,
            lookedAt: lookedAt
        )
        let agents = MasterBoard.waitingAgents(rows) { env in env.map { app.registry.client($0)?.listedSessions ?? [] } ?? client.listedSessions }
        // The threads a tick can reach are the rows drawn: none folded away.
        let tickable = MasterBoard.tickable(sections)
        let scope = selection.map { MasterBoard.scope(of: $0, rows: rows, masterId: sessionId) }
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
            // A thread that leaves the list, or folds away, leaves the selection.
            .onChange(of: tickable) { _, shown in selection?.prune(shown) }
            .modifier(SelectFoot(
                selection: selection,
                tickable: tickable,
                counts: scope.map { ThreadBatch.counts(client.listedSessions, client.batchSelection($0, now: Date(timeIntervalSince1970: Double(now) / 1000))) } ?? [:],
                reviews: selection.map { MasterBoard.reviewing(placed, in: $0).count } ?? 0,
                block: client.operateBlock,
                onAll: { selection?.toggleAll(tickable) },
                onSwitch: { action in
                    guard let scope else { return }
                    FleetSwitches.shared.request(action, client: client, scope: scope)
                },
                onEndReviews: {
                    guard let selection else { return }
                    let threads = MasterBoard.reviewing(placed, in: selection)
                    // One thread's order goes as its row's would; several ask first, naming them.
                    if threads.count == 1 { tell(MasterBoard.endReviewWords(threads)) } else { ending = threads }
                },
                onDone: { selection = nil }
            ))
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
                now: now,
                tick: selection.flatMap { MasterBoard.ticks(placed.row) ? $0.contains(placed.row.sessionId) : nil },
                onTick: { selection?.toggle(placed.row.sessionId) },
                onTell: client.operateBlock == nil ? { tell($0) } : nil
            )
        case .need(let need):
            BoardNeedRow(need: need, block: client.operateBlock, onReply: onReply) { dismiss(need) }
        case .limit(let limit):
            BoardLimitRow(limit: limit, able: { clientFor($0)?.operateBlock == nil }, busy: pressing.contains(limit.id)) { press(limit, $0) }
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

    /// A limit's press, the limits strip's own (Shell/LimitStripRows.swift `LimitPresses`): the threads the press
    /// moves, each on its own host, and one line at the foot for how it went.
    private func press(_ limit: MasterBoard.LimitRow, _ press: MasterBoard.LimitRow.Press) {
        guard !pressing.contains(limit.id) else { return }
        pressing.insert(limit.id)
        let targets = press.rows.map { LimitStrip.Target(environmentId: $0.environmentId, sessionId: $0.sessionId, title: $0.title) }
        Task {
            await LimitPresses.run(press.press, targets, stamped: limit.targets != nil, home: client, registry: app.registry)
            pressing.remove(limit.id)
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

/// The list's foot while he selects, pinned over the rows, so glass: Done at
/// the leading edge, and Actions, the one primary, a menu of Select all and
/// what the ticked threads take: the fleet's four switches by the fleet's own
/// rule and confirm, and End review and land for the ones in a review. A
/// switch with nothing to act on is off, never hidden.
private struct SelectFoot: ViewModifier {
    let selection: MasterBoard.Selection?
    let tickable: [String]
    let counts: [BatchAction: Int]
    let reviews: Int
    let block: ActionBlock?
    let onAll: () -> Void
    let onSwitch: (BatchAction) -> Void
    let onEndReviews: () -> Void
    let onDone: () -> Void

    func body(content: Content) -> some View {
        if let selection {
            content.tcBottomBar {
                HStack(spacing: Layout.rowGap) {
                    Button("Done", action: onDone)
                        .tcButton(.floating(.plain))
                        .accessibilityIdentifier("master-select-done")
                    Spacer(minLength: 0)
                    Menu {
                        Button(action: onAll) { Label(selection.allTicked(tickable) ? "Deselect all" : "Select all", icon: .checkmarkCircle) }
                        Divider()
                        Button(action: onEndReviews) { Label(reviews > 1 ? "End reviews and land" : "End review and land", icon: .arrowTriangleMerge) }
                            .disabled(reviews == 0 || block != nil)
                        Divider()
                        ForEach(BatchAction.allCases, id: \.self) { action in
                            Button(role: action == .stop ? .destructive : nil) { onSwitch(action) } label: {
                                Label(SelectFoot.label(action), icon: Icon(named: ThreadBatch.symbol(action)))
                            }
                            .disabled(counts[action, default: 0] == 0 || block != nil)
                        }
                        if let block { Text(block.text(now: Date().timeIntervalSince1970 * 1000)) }
                    } label: {
                        Text("Actions")
                    }
                    .menuStyle(.button)
                    .tcButton(.floating(.primary))
                    .menuOrder(.fixed)
                    .accessibilityIdentifier("master-select-actions")
                }
                .padding(.horizontal, Layout.textEdge)
                .padding(.vertical, Layout.rowVertical)
            }
        } else {
            content
        }
    }

    /// The switches over a selection name no "all": he picked them.
    static func label(_ action: BatchAction) -> String {
        switch action {
        case .pause: "Pause"
        case .resume: "Resume"
        case .stop: "Stop"
        case .archiveDone: "Archive done"
        }
    }
}

/// The batch's ⋯ at the end of the head: New thread… and Add existing
/// thread…, Select threads, Pause all and Resume all, Archive done… and
/// Archive all…, then When done… (the rules sheet). The thread's own ⋯ stays in the navigation
/// bar. A row with nothing to act on is disabled, never hidden; a key that
/// cannot operate sees the reason as the menu's last line.
private struct BoardMenu: View {
    let block: ActionBlock?
    let rows: [MasterBoard.Row]
    let candidates: [SessionMeta]
    let onAdd: () -> Void
    let onAdopt: () -> Void
    /// nil while the board lists no thread this phone can act on.
    let onSelect: (() -> Void)?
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
            Button { onSelect?() } label: { Label("Select threads", icon: .checkmarkCircle) }
                .disabled(onSelect == nil)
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
