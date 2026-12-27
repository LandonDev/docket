import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

/// A master's Board segment (docs/IOS-DESIGN.md "Master: the batch is the
/// hero"): the head (the master's newest update, when the batch will be
/// done, the update's age and the batch's ⋯), then one plain list: Needs
/// you, Updates (the master's account, what he has not seen above one rule),
/// then the work, Working, Waiting (with what has not started) and Finished,
/// with the batch's steps and what the master raised as rows among the
/// threads. A tap on a row pushes the child's own thread screen. Select
/// threads (the batch's ⋯) turns the list into ticks: a tap ticks a thread on
/// this host, and the foot's Actions run the fleet switches over the ticked
/// ones (Pause, Resume, Stop, Archive done) or tell the master to end their
/// reviews and land; Done leaves. The board is the client's `board(_:)` and
/// `batch(_:)`: `batch.board` when it shows, on every socket open and every
/// 45 s while it shows, the pushes between; its Updates are `batch.timeline`
/// read the same way (`BoardFeed`). The host keeps what he has seen
/// (`batch.seen`): the split is drawn from the mark as it stood when the
/// board came on screen, and an update is seen once it has been before him.
/// Nothing animates on the first paint.
///
/// What it costs. This view reads the host (`readBoard`) and holds the
/// board's own state, its sheets and its alerts; what is drawn is `BoardBody`,
/// from one value (`BoardSnapshot`). While its page is off screen the view
/// reads nothing that moves and draws the value it last read (`BoardGate`),
/// so the host's session list, published several times a second, costs the
/// page nothing. On screen a pass whose value is the one before draws
/// nothing again, and a row is drawn again only when its own part changed.
struct MasterView: View, Equatable {
    let client: EnvironmentClient
    let sessionId: String
    /// The page is in view. Off screen (the pager's other page) the board asks nothing and reads nothing that
    /// moves: it stays as it was last drawn.
    let onScreen: Bool
    /// The board is the page shown and the pager is at rest on it (`ThreadPose.pageAtRest`): part way through a
    /// swipe, nothing on it counts as read.
    let atRest: Bool
    /// The dock that lies under the board's list, whose top the thread screen keeps; nil where none does (Chat
    /// beside the board on an iPad), and the list is then readable to its own foot. Sampled by the feed when
    /// it judges what he can read (`BoardFeed.under`): no body reads it, so a line wrap in the composer or a
    /// frame of the keyboard draws nothing here.
    let dockEdge: DockEdge?
    /// What the board asks of the thread screen: the chat brought forward to answer or at a row, the board
    /// brought forward for a notice, the dock put away while he selects.
    let actions: MasterActions
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var typeSize
    #if DEBUG
    /// A proof opens a page over the board as his press on its row does.
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?
    #endif
    @State private var opened: MasterBoard.Opened
    /// The master's account: its pages, its seen and unseen split, its folds.
    @State private var feed: BoardFeed
    /// What the board last read of its host, held while its page is off screen.
    @State private var gate = BoardGate()
    /// His presses on the board's rows and head, which come back to `took`.
    @State private var presses = BoardPresses()
    /// The steps whose console he opened.
    @State private var openSteps: Set<String> = []
    @State private var sheet: MasterSheet?
    @State private var pausing = false
    @State private var failure: String?
    /// The alert's title: "Couldn't pause 2 threads" for a batch switch, else "Couldn't do that".
    @State private var failureTitle = "Couldn't do that"
    /// The DEBUG open ran.
    @State private var debugOpened = false
    /// The row a needs-you notice opened the board at, washed for a moment.
    @State private var marked: String?
    /// The row Show unseen, or a new visit, brings into view: an item's id and where in the window it lands.
    @State private var reveal: Reveal?
    /// The limit rows with a press out.
    @State private var pressing: Set<String> = []
    /// The threads he ticked while he selects; nil at rest.
    @State private var selection: MasterBoard.Selection?
    /// The reviews "End reviews and land" asked to end, waiting for his confirm.
    @State private var ending: [MasterBoard.OrderThread] = []

    init(client: EnvironmentClient, sessionId: String, onScreen: Bool, atRest: Bool, dockEdge: DockEdge?, actions: MasterActions) {
        self.client = client
        self.sessionId = sessionId
        self.onScreen = onScreen
        self.atRest = atRest
        self.dockEdge = dockEdge
        self.actions = actions
        _opened = State(initialValue: BoardMemory.view(client.environment.id, sessionId).opened)
        _feed = State(initialValue: BoardFeeds.of(client, sessionId))
    }

    /// What the thread screen hands the board, and nothing of what the board keeps: with one `MasterActions` and
    /// one `DockEdge` for the screen's life, a pass of the screen that moves neither flag finds the board equal.
    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.client === rhs.client && lhs.sessionId == rhs.sessionId && lhs.onScreen == rhs.onScreen && lhs.atRest == rhs.atRest
            && lhs.dockEdge === rhs.dockEdge && lhs.actions === rhs.actions
    }

    private static var nowMs: Int { Int(Date.now.timeIntervalSince1970 * 1000) }

    /// The board's rows are before him: drawn, the page at rest, the app in front, and nothing over them (the
    /// selection's foot, a sheet, a dialog, an alert, the keyboard: it can cover rows, beside the chat on an iPad
    /// in both panes, and he is typing, not reading; `KeyboardWatch` knows it from launch and until it is down whole). A look at the chat sees no update, and an app sent away has
    /// stopped looking; a notice is no look either.
    private var visiting: Bool {
        onScreen && atRest && scenePhase == .active && selection == nil && sheet == nil && !pausing && ending.isEmpty && failure == nil && !KeyboardWatch.shared.up
            // A menu of the board open over its rows: what it covers is not before him.
            && !feed.menuOpen
    }

    /// The board can say why a press on Summarize came to nothing: it is before him, with nothing over it.
    private var saysSummarizeFailure: Bool {
        onScreen && scenePhase == .active && selection == nil && sheet == nil && !pausing && ending.isEmpty && failure == nil
    }

    var body: some View {
        // What the board is drawn from: read now while its page shows, else what it last read. Off screen
        // nothing below reads what moves (the host's session list, the batch, the board, the timeline's pages).
        let read = gate.read(onScreen: onScreen, masterId: sessionId) { readBoard() }
        let snap = read.snap
        // A tapped notice is heard on any page, so the link and the notice are read on every pass; both are still
        // for minutes at a time.
        let open = client.status.transport == .open
        let pending = app.router.need(for: ThreadKey(environmentId: client.environment.id, sessionId: sessionId))
        let showing = onScreen && scenePhase == .active
        let _ = presses.bind(
            send: { took($0) },
            // The alert stays on the board if the thread starts and moves to another section.
            onUnqueue: { host, id in act { try await host.unqueue(id) } }
        )
        BoardBody(
            snap: snap,
            look: BoardLook(onScreen: onScreen, atRest: atRest, selection: selection, opened: opened, openSteps: openSteps, pressing: pressing, marked: marked, reveal: reveal),
            presses: presses,
            feed: feed,
            client: client
        )
        // Drawn again only for another value: a pass that read the same board (the host listed a thread that is
        // none of this batch's) leaves the head, the list and every row as they are.
        .equatable()
        // A change that arrives by itself while he looks may move; nothing else does (`BoardLive`).
        .environment(\.boardMotion, feed)
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { feed.cameForward() }
        }
        .tcGround()
        // Both reads run while the board is on screen in an app in front; coming forward again reads both anew.
        .task(id: BoardAsk(open: open, onScreen: showing, far: read.farOpen)) {
            // The host back in reach, the board back on screen or the app back in front: what the next read
            // brings is catching up, not news, and nothing moves until it has answered.
            feed.boardOwed()
            guard showing else { return }
            // The run plan and what her sister answered, beside the board's own read and never before it.
            async let _ = keepPages()
            while !Task.isCancelled {
                if await client.loadBoard(sessionId) { feed.boardRead() }
                for env in read.far { await app.registry.client(env)?.loadBoard(sessionId, far: true) }
                try? await Task.sleep(for: .seconds(EnvironmentClient.boardRenewSeconds))
            }
        }
        // The account's newest page at once, again a moment after the batch moves (a new status, a landing, a step
        // changing state; never a log line), and at the board's own renewal.
        .task(id: FeedAsk(open: open, onScreen: showing, moved: read.moved)) {
            // A read under a new reach is catching up; one because the batch moved is the news itself.
            feed.timelineOwed(reach: "\(open)|\(showing)")
            guard showing, open else {
                // The board left the screen: a read that is out ends, and no page is asked for after it.
                feed.reader.rest()
                return
            }
            if feed.reader.pages.read { try? await Task.sleep(for: MasterLayout.feedSettle) }
            while !Task.isCancelled {
                // The reader pays the gate's debt itself when a read asked after it answers (`onCaughtUp`).
                await feed.reader.refresh(client, masterId: sessionId)
                try? await Task.sleep(for: .seconds(EnvironmentClient.boardRenewSeconds))
            }
        }
        // A needs-you notice was tapped. The batch is read for that tap, even while the chat shows and never from
        // what was held before it; then a named item (`tc.need`) brings the board forward, at its row if it is
        // still open. A notice with no id is one only if its words are an open item's title: any other `waiting`
        // notice of this thread is the chat's and stays there. The master's own post brings the board forward
        // with no row named: its update is the head.
        .task(id: PendingAsk(need: pending, open: open)) {
            guard let pending else { return }
            // The master's own post names no row: the board comes forward at once, and its own read brings the update.
            if pending.board {
                app.router.took(pending)
                actions.show()
                return
            }
            guard open else { return }
            // No answer (the link dropped): the notice waits for the next socket.
            guard await client.loadBoard(sessionId), !Task.isCancelled else { return }
            let needs = MasterBoard.openNeeds(client.batchState(sessionId)?.needs, now: Self.nowMs)
            let target = MasterBoard.needRow(needs, id: pending.id, words: pending.words)
            app.router.took(pending)
            guard pending.id != nil || target != nil else { return }
            actions.show()
            marked = target
        }
        // A visit begins when the rows come before him and ends when they leave (the app going to the background is
        // a leaving too). A new visit with anything unseen opens at the list's top, where Needs you and Updates are.
        .onChange(of: visiting, initial: true) { _, on in
            let fresh = feed.attend(on)
            if fresh, feed.seen != nil { reveal = Reveal(id: BoardBody.topId, anchor: .top) }
        }
        // Pinned over the list the head is before him whenever the board is; as the list's first row (a large text
        // size) only while it is in the list's window.
        .onChange(of: typeSize.isAccessibilitySize, initial: true) { _, inList in feed.headInList(inList) }
        // The dock under the list, by reference: the feed reads where it stands when it judges a row.
        .onChange(of: dockEdge.map { ObjectIdentifier($0) }, initial: true) { feed.under(dockEdge) }
        // His key may move the mark only while it may operate here: a visit that began before the host answered
        // starts telling once it does.
        .onChange(of: snap.block == nil, initial: true) { _, may in feed.allow(may) }
        .onDisappear {
            feed.attend(false)
            feed.headReadable(nil)
            // Backing out of the thread: a read that is out ends, and no page is asked for after it.
            feed.reader.rest()
        }
        .onChange(of: read.hostSeen) { feed.hostMoved() }
        // An ask that is gone (the step no longer failed, the thread out of review) lets its order's receipt go.
        .onChange(of: read.asks, initial: true) { _, asks in
            client.settleOrders(masterId: sessionId, steps: asks.steps, reviews: asks.reviews, stale: asks.stale)
        }
        // A read whose entries carry the id of an order not confirmed settles it for every screen
        // (`confirmOrders`). By the pages' revision: one number says they changed, where comparing the pages was
        // every entry held, at every pass.
        .onChange(of: read.revision, initial: true) {
            client.confirmOrders(masterId: sessionId, ids: Self.orderIds(feed.reader.pages))
        }
        // A press on Summarize that came to nothing is said once, here, with the board before him and nothing
        // over it (a sheet, a dialog, another alert: it waits for that to go): the host's refusal at once, a
        // master that did not answer when its three minutes are over.
        .onChange(of: saysSummarizeFailure ? feed.summarizeFailure : nil, initial: true) { _, words in
            guard let words else { return }
            failureTitle = BoardAccount.summarizeTitle(words)
            failure = words
            feed.saidSummarizeFailure()
        }
        .onChange(of: read.revision) { feed.pagesMoved() }
        .onChange(of: read.confirmedThrough) { feed.pagesMoved() }
        // The head is outside the list: once its sentence is drawn, its update is before him whenever the board is.
        .onChange(of: read.headShown, initial: true) { _, at in feed.headReadable(at) }
        .onChange(of: selection != nil, initial: true) { _, on in actions.selecting(on) }
        .onDisappear { actions.selecting(false) }
        .confirmationDialog(MasterBoard.endReviewsTitle(ending.count), isPresented: Binding(get: { !ending.isEmpty }, set: { if !$0 { ending = [] } }), titleVisibility: .visible) {
            Button("End \(ending.count)") { pressOrder(.review(ending.map(\.id)), MasterBoard.endReviewWords(ending), say: true) }
        } message: {
            Text(MasterBoard.endReviewsBody(ending))
        }
        .onChange(of: opened) { BoardMemory.keep(client.environment.id, sessionId) { $0.opened = opened } }
        .sheet(item: $sheet) { which in
            sheetView(which, read: read)
        }
        .confirmationDialog(pauseCopy(snap.rows).title, isPresented: $pausing, titleVisibility: .visible) {
            Button(pauseCopy(snap.rows).confirmLabel) { switchRows(.pause, BoardActions.pausableRows(snap.rows)) }
        } message: {
            Text(pauseCopy(snap.rows).body)
        }
        .alert(failureTitle, isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil; failureTitle = "Couldn't do that" } })) {
            let showQuestion = failure.map(OrderReceipts.opensMaster) ?? false
            Button("OK", role: .cancel) { if showQuestion { actions.reply() } }
        } message: {
            Text(failure ?? "")
        }
        #if DEBUG
        .task(id: proofSeenAnchor(snap.account)) {
            guard let target = proofSeenAnchor(snap.account) else { return }
            await Task.yield()
            if !Task.isCancelled { reveal = Reveal(id: target, anchor: .top) }
        }
        // A proof reads when the head kept a sentence a summary had archived, and for which update.
        .onChange(of: snap.holding, initial: true) { _, holding in
            LayoutProbe.note("board.headHolding", holding ? "holding \(snap.headAt ?? 0)" : "clear")
        }
        #endif
        // A proof's hook reads the batch itself, on whichever page: no proof waits for the board to be shown.
        .onChange(of: TestHooks.open == nil ? snap.batchLoaded : client.batchState(sessionId) != nil, initial: true) {
            // DEBUG proof: open one sheet once the batch has landed.
            guard !debugOpened, client.batchState(sessionId) != nil, let open = TestHooks.open else { return }
            debugOpened = true
            switch open {
            case "rules": sheet = .rules
            case "add-thread": sheet = .add
            case "adopt": sheet = .adopt
            case "archive-done": sheet = .archive(.done)
            case "thread-lines": feed.lines = true
            case "seen-updates": feed.earlier = true
            #if DEBUG
            case "run-plan", "sister":
                // The proof's pages of a master: pushed over its board, as a press on the row does.
                navigator?.detailStack.append(Route.masterPage(environmentId: client.environment.id, masterId: sessionId, page: open == "sister" ? .sister : .plan))
            case "board-scroll":
                // The board of 200 threads, its folds open: a 25 s glide to its foot, each frame timed (Documents/scroll-report.json).
                opened = MasterBoard.Opened(queue: true, landed: true)
                Task {
                    try? await Task.sleep(for: .seconds(3))
                    await BoardScrollProof.run(rows: snap.placed.count)
                }
            #endif
            case "board-work":
                // The proof's second shot: the work (Working, Waiting, Finished) at the list's top, once its rows are drawn.
                Task {
                    try? await Task.sleep(for: MasterLayout.markHold)
                    reveal = Reveal(id: "h:\(MasterBoard.Group.working.rawValue)", anchor: .top)
                }
            case "board-agents":
                // The board set's accessibility shot: the first row whose subagents have times, at the list's top, so
                // its timed agent lines stand above the composer.
                Task {
                    try? await Task.sleep(for: MasterLayout.markHold)
                    if let row = snap.placed.first(where: { $0.group == .working && $0.digest?.agents?.isEmpty == false }) {
                        reveal = Reveal(id: MasterBoard.Item.thread(row, dense: false, fresh: false, times: true).id, anchor: .top)
                    }
                }
            case "select":
                // The proof's select mode: the first two threads ticked.
                var picked = MasterBoard.Selection()
                for id in snap.rows.filter(MasterBoard.ticks).map(\.sessionId).prefix(2) { picked.toggle(id) }
                selection = picked
            default: break
            }
        }
    }

    #if DEBUG
    /// The seen shot brings the rule and the opened history into view once the account is drawn.
    private func proofSeenAnchor(_ account: [BoardAccount.Item]) -> String? {
        guard TestHooks.open == "seen-updates", feed.earlier,
              let rule = account.firstIndex(where: { if case .rule = $0 { true } else { false } })
        else { return nil }
        return (account[..<rule].last ?? account[rule]).id
    }
    #endif

    // MARK: what the board is drawn from

    /// The board as the host has it now: every read of the client, the registry and the feed that a pass of the
    /// board needs, in one place, so the gate can leave all of them out while the page is off screen. What it
    /// folds (the rows, where each sits, the master's account) is what a pass costs; `BoardBody` draws from the
    /// value and reads none of this again.
    private func readBoard() -> BoardRead {
        let batch = client.batchState(sessionId)
        let state = batch ?? .empty(masterId: sessionId)
        let board = client.board(sessionId)
        let open = client.status.transport == .open
        let home = client.environment.id
        let hosts = app.registry.ordered.map { (id: $0.environment.id, name: $0.environment.name) }
        let hostNames = Dictionary(hosts.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        let listed = client.listedSessions
        let batchRows = BatchRows.read(client, app.registry, masterId: sessionId, hostNames: hostNames)
        let (rows, placed) = (batchRows.rows, batchRows.placed)
        let far = Array(Set(rows.compactMap(\.environmentId))).sorted()
        // A far host that connects after the master's own is read then, not at the next renewal.
        let farOpen = far.filter { app.registry.client($0)?.status.transport == .open }
        // The split is drawn from the visit's mark, held still while he reads.
        let seen = feed.seen
        let summary = feed.reader.summary
        // The head's update: the board's own, or a newer one the timeline already holds (`BoardAccount.head`).
        let (status, holding) = headStatus(board)
        // A status is posted when something happens, so an old one is no call on him; he may still ask.
        let stale = status.map { MasterBoard.isStale($0, now: Self.nowMs) } == true
        let headAt = status.flatMap { $0.line.isEmpty ? nil : $0.at }
        // Not one a summary has archived: the timeline can say the edge a moment before the board says the
        // summary that took the head.
        let headUnseen = BoardAccount.headUnseen(at: headAt, seen: seen, summary: summary)
        let input = accountInput(status, headAt: headAt, seen: seen)
        let account = feed.updates ? BoardAccount.items(input, moveWords: BoardFeed.moveWords) : []
        let session = client.session(sessionId)
        let failed = board?.failed == true && batch == nil
        // Each host a row runs on, named where another linked host draws the same glyph. A row with no host of
        // its own runs on the master's. A host that has said no platform yet is of no known kind, and names none.
        var named: [String: String] = [:]
        for env in Set(rows.map { $0.environmentId ?? home }) {
            let name = MasterBoard.namedHost(env, hosts: hosts) { MasterBoard.hostKind(platform: app.registry.platform($0)) }
            if !name.isEmpty { named[env] = name }
        }
        let block = client.operateBlock
        let snap = BoardSnapshot(
            masterId: sessionId,
            batchLoaded: batch != nil,
            state: state,
            eta: board?.eta,
            // Bones while the board's first answer is out and the timeline has brought no update either.
            loading: status == nil && board?.loaded != true && board?.failed != true && open,
            failed: failed,
            answered: board?.loaded == true,
            open: open,
            hostNames: hostNames,
            named: named,
            rows: rows,
            placed: placed,
            // The subagents that wait on him and the ones at work, from each row's own host's list: read here, never
            // in the list. Which working ones get a line is the row's, by their times at its tick.
            agents: batchRows.agents,
            needsHim: MasterBoard.needsHim(
                needs: MasterBoard.openNeeds(state.needs, now: Self.nowMs),
                placed: placed,
                limits: MasterBoard.limitRows(placed, time: { _ in "" }, clock: { _ in "" }, now: Self.nowMs),
                steps: BatchSteps.liveSteps(state)
            ),
            pages: MasterPageLink.links(client.pages(of: sessionId), placed: placed, home: home),
            seen: seen,
            status: status,
            holding: holding,
            stale: stale,
            headAt: headAt,
            headUnseen: headUnseen,
            updates: feed.updates,
            account: account,
            heldUpdates: Set(input.entries.filter { $0.kind == .status }.map(\.at)),
            hidden: BoardAccount.showUnseen(account, ruleShown: feed.ruleShown),
            canAdopt: session.map { !BoardActions.adoptCandidates(listed, master: $0).isEmpty } ?? false,
            askLook: client.orders.look(key(.status), asked: stale, now: Self.nowMs),
            block: block,
            // Offered on a host that knows the order (it says so in each timeline answer).
            summarizes: summary != nil,
            summarizeBlock: client.summarizeBlock
        )
        return BoardRead(
            snap: snap,
            session: session,
            input: input,
            far: far,
            farOpen: farOpen,
            moved: MasterView.movedKey(state: state, status: board?.status),
            hostSeen: board?.seen,
            asks: MasterView.asks(state: batch, placed: placed, digestsLoaded: board?.loaded == true, stale: status.map { MasterBoard.isStale($0, now: Self.nowMs) }),
            revision: feed.reader.revision,
            confirmedThrough: feed.reader.confirmedThrough,
            // The unseen update the head shows where it can be read: its sentence is drawn (not bones, not a failure).
            headShown: headUnseen && board?.loaded == true && !failed ? headAt : nil
        )
    }

    /// What the timeline can have a new line for (the desktop's `movedSig`): a status written, the batch moved (a
    /// thread failed or hit a limit), a landing, a step's turn.
    static func movedKey(state: BatchState, status: MasterStatus?) -> String {
        let steps = state.steps.map { "\($0.id):\($0.status.rawValue)" }.joined(separator: ",")
        return "\(status?.at ?? 0)|\(status?.movedAt ?? 0)|\(state.landed.count)|\(steps)"
    }

    /// The update the head shows: the board's own status, or a newer update the timeline already holds.
    /// `holding`: that update is one a summary has archived, so the summary's own update is on its way (the
    /// reader asks for it, `chase`). The head keeps the sentence it showed, still and read as seen, for that
    /// moment: bones in its place stood blank through their first 150 ms, which read as the head going empty.
    /// The reader gives the archive's edge out with the summary that moved it (`BoardTimeline.shownSummary`),
    /// so this is rare: the host's first word on a board just opened, or a summary too far back for the pages.
    /// With the host out of reach nothing is on its way.
    private func headStatus(_ board: BoardHeld?) -> (status: MasterStatus?, holding: Bool) {
        let told = BoardAccount.told(board, brief: board?.loaded == true ? nil : client.masters.briefs.first { $0.id == sessionId })
        let known = BoardAccount.head(told, entries: feed.reader.pages.entries)
        let holding = BoardAccount.headCovered(known, summary: feed.reader.summary) && client.status.transport == .open
        return (known, holding)
    }

    /// What the account is drawn from: the timeline's pages, the head's update, the visit's mark and his folds.
    private func accountInput(_ status: MasterStatus?, headAt: Int?, seen: FeedSeen?) -> BoardAccount.Input {
        let pages = feed.reader.pages
        return BoardAccount.Input(
            entries: pages.entries,
            headAt: headAt,
            headLine: status?.line.trimmingCharacters(in: .whitespacesAndNewlines),
            seen: seen,
            now: Self.nowMs,
            lines: feed.lines,
            earlier: feed.earlier,
            more: feed.more,
            hasOlder: pages.hasOlder,
            // What a summary covers is seen: the pages need reach back no further than its edge for the unseen
            // side to be whole.
            reached: seen.map { feed.reader.reaches(max($0.at, feed.reader.summary?.through ?? 0)) },
            busy: feed.reader.busy && pages.read,
            loading: !pages.read && !feed.reader.failed,
            failed: !pages.read && feed.reader.failed,
            messages: feed.messages,
            summary: feed.reader.summary,
            ordering: feed.reader.ordering || feed.reader.unconfirmed
        )
    }

    // MARK: his presses

    /// One press of his on the board, from the row or the head that took it (`BoardPresses`).
    private func took(_ press: BoardPress) {
        switch press {
        case .retryBoard:
            Task { if await client.loadBoard(sessionId) { feed.boardRead() } }
        case .showUnseen(let target):
            showUnseen(target)
        case .add:
            sheet = .add
        case .adopt:
            sheet = .adopt
        case .select:
            selection = MasterBoard.Selection()
        case .pause:
            pausing = true
        case .resume:
            switchRows(.resume, BoardActions.pausedRows(gate.kept?.snap.rows ?? []))
        case .archive(let which):
            sheet = .archive(which)
        case .rules:
            sheet = .rules
        case .askStatus:
            // A status is posted when something happens, so an old one is no call on him; he may still ask.
            pressOrder(.status, MasterBoard.askStatus)
        case .toggleLines:
            if let input = gate.kept?.input { feed.toggleLines(input) }
        case .fold(let fold):
            switch fold {
            case .queue: opened.queue.toggle()
            case .landed: opened.landed.toggle()
            }
        case .tick(let id):
            selection?.toggle(id)
        case .tell(let batchKey, let words):
            pressOrder(.review([batchKey]), words, say: true)
        case .reply:
            actions.reply()
        case .dismiss(let need):
            dismiss(need)
        case .clear(let needs, let environmentId, let undo):
            guard let host = environmentId.map({ app.registry.client($0) }) ?? client else { return }
            act { try await host.clearNeeds(needs.map(\.item), undo: undo) }
        case .limit(let limit, let which):
            pressLimit(limit, which)
        case .toggleStep(let id):
            toggle(id)
        case .stopStep(let id):
            stop(id)
        case .runAgain(let name):
            pressOrder(.step(name), MasterBoard.runAgainWords(name))
        case .jump(let seq):
            if let seq { actions.jump(seq) } else { actions.reply() }
        case .update(let at, let seq):
            // An update he pressed has been before him: seen, as one that dwelt.
            feed.see(at)
            actions.jump(seq)
        case .markSeen(let newest):
            markSeen(newest)
        case .summarize:
            feed.summarize()
        case .older(let retry):
            // The pages he asked for come in still, however long the read takes.
            Task {
                feed.asking()
                await feed.reader.older(client, masterId: sessionId, retry: retry)
                feed.answered()
            }
        case .retryFeed:
            Task {
                feed.asking()
                await feed.reader.refresh(client, masterId: sessionId)
                feed.answered()
            }
        case .selectAll(let tickable):
            selection?.toggleAll(tickable)
        case .endReviews:
            endReviews()
        case .doneSelecting:
            selection = nil
        case .prune(let shown):
            selection?.prune(shown)
        case .unmark:
            marked = nil
        case .revealed:
            reveal = nil
        }
    }

    /// Show unseen: what "N more" folds is opened, and the oldest unseen update comes to the list's foot with the
    /// rule under it; with older ones still on the host it lands on the press that reads them.
    private func showUnseen(_ target: String) {
        feed.more = true
        // The fold's rows exist a pass later: the landing is on the oldest row once it is drawn.
        Task { @MainActor in
            let status = headStatus(client.board(sessionId)).status
            let input = accountInput(status, headAt: status.flatMap { $0.line.isEmpty ? nil : $0.at }, seen: feed.seen)
            let items = BoardAccount.items(input, moveWords: BoardFeed.moveWords)
            let gap = items.first { if case .older(_, true) = $0 { true } else { false } }
            let oldest = items.last { if case .update(_, _, _, true, _, _) = $0 { true } else { false } }
            reveal = Reveal(id: gap?.id ?? oldest?.id ?? target, anchor: .center)
        }
    }

    /// End reviews and land, from the select foot: one thread's order goes as its row's would; several ask
    /// first, naming them. An order that holds any of them rests the press, or opens the chat while not confirmed.
    private func endReviews() {
        guard let selection else { return }
        let threads = MasterBoard.reviewing(gate.kept?.snap.placed ?? [], in: selection)
        let held = client.orders.look(key(.review(threads.map(\.id))), asked: true, now: Self.nowMs)
        if held.line != nil { return actions.reply() }
        if held.rests { return }
        if threads.count == 1 { pressOrder(.review(threads.map(\.id)), MasterBoard.endReviewWords(threads), say: true) } else { ending = threads }
    }

    /// Mark seen: everything up to the newest update known at the press. The press is busy until the host answers;
    /// a refusal says so and leaves the split.
    private func markSeen(_ newest: Int) {
        Task {
            do {
                try await feed.markSeen(newest)
                // What he has seen folds away; while his summary is being written the rule stays, busy, and is kept
                // in view (the least scroll that shows it, none when it already shows).
                if feed.reader.summary?.asking != nil || feed.reader.ordering || feed.reader.unconfirmed {
                    await Task.yield()
                    reveal = Reveal(id: BoardAccount.ruleId, anchor: nil)
                }
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }

    @ViewBuilder
    private func sheetView(_ which: MasterSheet, read: BoardRead) -> some View {
        if let session = read.session {
            switch which {
            case .rules:
                RulesSheet(client: client, master: session, rules: read.snap.state.rules)
            case .add:
                AddThreadSheet(client: client, master: session, rows: read.snap.rows)
            case .adopt:
                AdoptThreadSheet(client: client, master: session)
            case .archive(let which):
                // WHAT HE CONFIRMS IS WHAT IS DONE: the sheet counts the host's eligibility list and sends the ids
                // he saw; the host archives only their intersection with what is still eligible.
                let done = BoardActions.doneRows(read.snap.rows, listed: read.snap.state.done)
                ArchiveBatchSheet(client: client, master: session, which: which, count: which == .done ? done.count : read.snap.rows.count, ids: which == .done ? done.map(BoardActions.batchId) : nil)
            }
        }
    }

    /// The run plan and the sister's answers, read as the board shows and at its own renewal.
    private func keepPages() async {
        while !Task.isCancelled {
            await client.loadPages(sessionId)
            try? await Task.sleep(for: .seconds(EnvironmentClient.boardRenewSeconds))
        }
    }

    private func pauseCopy(_ rows: [MasterBoard.Row]) -> BoardActions.ConfirmCopy {
        BoardActions.pauseCopy(count: BoardActions.pausableRows(rows).count)
    }

    private func toggle(_ stepId: String) {
        withAnimation(openSteps.contains(stepId) ? Motion.collapse : Motion.expand) {
            if openSteps.contains(stepId) { openSteps.remove(stepId) } else { openSteps.insert(stepId) }
        }
    }

    private func act(_ body: @escaping () async throws -> Void) {
        Task {
            // What the answer changes is his own act: nothing moves for it.
            feed.asking()
            defer { feed.answered() }
            do {
                try await body()
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }

    private func key(_ ask: OrderReceipts.Ask) -> OrderReceipts.Key { OrderReceipts.Key(masterId: sessionId, ask: ask) }

    /// The ids of the orders the master's account as read shows (a host that carries none: none).
    private static func orderIds(_ pages: BoardTimeline.Pages) -> Set<String> {
        Set(pages.entries.compactMap { $0.kind == .message ? $0.orderId : nil })
    }

    /// A press that words the master: an order on its receipt. Not confirmed, it sends nothing and the chat comes
    /// forward, where he can see whether it went; while it is out or taken, nothing.
    private func pressOrder(_ ask: OrderReceipts.Ask, _ words: String, say: Bool = false) {
        if case .unconfirmed? = client.orders.state(key(ask)) { return actions.reply() }
        order(ask, words, say: say)
    }

    /// An order to the master from a press (Run again, End review and land, Ask for a status), on its one receipt in
    /// the client (`EnvironmentClient.order`, `OrderReceipts`): the Masters page reads the same one, and it outlives
    /// this view. A refusal is said, and the host's "answer the question first", or a host that takes no orders, brings
    /// the chat forward on OK; no answer leaves it not confirmed, with no retry. `say`: a press with no word of its own
    /// (a menu row) says it went.
    private func order(_ ask: OrderReceipts.Ask, _ words: String, say: Bool = false) {
        // What the answer changes is his own act: nothing moves for it while it is out, as with Stop.
        feed.asking()
        Task {
            defer { feed.answered() }
            switch await client.order(key(ask), text: words, asked: true) {
            case .taken?:
                if say { FleetToastCenter.shared.post(note: ForwardSend.sentWords(.sent, title: client.currentSession(sessionId)?.title ?? "the master", report: false)) }
            case .refused(let words)?:
                failure = words
            case .unconfirmed?:
                FleetToastCenter.shared.post(message: OrderReceipts.unconfirmedLine)
            case nil:
                break
            }
        }
    }

    private static func asks(state: BatchState?, placed: [MasterBoard.Placed], digestsLoaded: Bool, stale: Bool?) -> BoardAsks {
        let steps = OrderReceipts.failedBoardSteps(state)
        guard digestsLoaded else { return BoardAsks(steps: steps, reviews: nil, stale: stale) }
        let reviewing = placed.filter { MasterBoard.inReview($0.digest?.state) }.map(\.row.batchKey)
        return BoardAsks(steps: steps, reviews: Set(reviewing), stale: stale)
    }

    private func dismiss(_ need: NeedsYou) {
        act { try await client.clearNeed(sessionId, id: need.id) }
    }

    private func stop(_ stepId: String) {
        // The reply only says the signal went: the step's row moves when its process ends, and that is his act
        // too. Nothing moves until the step has left its running state, the host refused, or a minute has passed.
        feed.asking()
        Task {
            defer { feed.answered() }
            do {
                // false: the host had nothing to stop, and no row will move for this press.
                guard try await client.stopBatchStep(sessionId, stepId: stepId) else { return }
            } catch {
                failure = ActionError.wrap(error).message
                return
            }
            let until = ContinuousClock.now + MasterLayout.stopGrace
            while ContinuousClock.now < until, MasterBoard.stepRows(BatchSteps.liveSteps(client.batchState(sessionId) ?? .empty(masterId: sessionId))).working.contains(where: { $0.id == stepId }) {
                try? await Task.sleep(for: MasterLayout.orderSettle)
            }
        }
    }

    /// A limit's press, the limits strip's own (Shell/LimitStripRows.swift `LimitPresses`): the threads the press
    /// moves, each on its own host, and one line at the foot for how it went.
    private func pressLimit(_ limit: MasterBoard.LimitRow, _ press: MasterBoard.LimitRow.Press) {
        guard !pressing.contains(limit.id) else { return }
        pressing.insert(limit.id)
        let targets = press.rows.map { LimitStrip.Target(environmentId: $0.environmentId, sessionId: $0.sessionId, title: $0.title) }
        Task {
            feed.asking()
            await LimitPresses.run(press.press, targets, stamped: limit.targets != nil, home: client, registry: app.registry)
            pressing.remove(limit.id)
            feed.answered()
        }
    }

    /// One computer's part of Pause all or Resume all: what did not go there, each with why.
    private static func switched(_ action: Methods.SessionBatch.Params.Action, _ rows: [MasterBoard.Row], on there: EnvironmentClient) async -> [(title: String, error: String)] {
        do {
            let result = try await there.sessionBatch(action, ids: rows.map(\.sessionId))
            return result.failed.map { one in (rows.first { $0.sessionId == one.sessionId }?.title ?? "A thread", one.error) }
        } catch {
            let words = ActionError.wrap(error).message
            return rows.map { ($0.title, words) }
        }
    }

    /// Pause all or Resume all: `session.batch` over the qualifying rows on each one's own host, together, never the
    /// master's own pause (that would pause its turn too). One alert says what did not go, whichever host said it.
    private func switchRows(_ action: Methods.SessionBatch.Params.Action, _ rows: [MasterBoard.Row]) {
        let hosts = BoardActions.byHost(rows).compactMap { group in
            (group.environmentId.map { app.registry.client($0) } ?? client).map { (client: $0, rows: group.rows) }
        }
        guard !hosts.isEmpty else { return }
        Task {
            feed.asking()
            defer { feed.answered() }
            var failed: [(title: String, error: String)] = []
            await withTaskGroup(of: [(title: String, error: String)].self) { group in
                for host in hosts {
                    let (there, rows) = (host.client, host.rows)
                    group.addTask { await Self.switched(action, rows, on: there) }
                }
                for await one in group { failed += one }
            }
            guard let first = failed.first else { return }
            let words = BoardActions.failureWords(action, failed: failed.count, firstTitle: first.title, firstError: first.error)
            failureTitle = words.title
            failure = words.message
        }
    }
}

// MARK: - what the board is drawn from

/// The board as one value: every fold of the host's state that its head, its list and its rows are drawn
/// from. Two passes of `MasterView` that read the same board make two values that compare equal, and
/// `BoardBody` is then not drawn again; off screen the last one is held (`BoardGate`).
private struct BoardSnapshot: Equatable {
    var masterId: String
    /// The batch has been read: its rules are known (the rules sheet would else save the defaults over them).
    var batchLoaded = false
    var state: BatchState
    /// When the batch is done and what has not started, as the host says; its times are drawn only while the
    /// host is in reach (`open`).
    var eta: BatchEta?
    /// The board's first answer is out and nothing says the master's status yet: the head draws bones.
    var loading = false
    /// No read of the batch answered.
    var failed = false
    /// The host has answered for the board: only then can the head say there is no status.
    var answered = false
    /// The master's host is in reach.
    var open = false
    var hostNames: [String: String] = [:]
    /// By host: its name, where another linked host draws the same glyph (`MasterBoard.namedHost`).
    var named: [String: String] = [:]
    var rows: [MasterBoard.Row] = []
    var placed: [MasterBoard.Placed] = []
    /// By row key: the thread's subagents that wait on him, then the ones at work.
    var agents: [String: [MasterBoard.AgentLine]] = [:]
    /// Something on the board waits on him (`MasterBoard.needsHim`).
    var needsHim = false
    /// What the board leads to beyond its threads: its run plan, its sister's answers. Only what holds something.
    var pages: [MasterPageLink] = []
    /// The mark the split is drawn from: the visit's, held still while he reads.
    var seen: FeedSeen?
    /// The update the head shows.
    var status: MasterStatus?
    /// That update is one a summary has archived, kept in place while the summary's own update is read.
    var holding = false
    var stale = false
    var headAt: Int?
    var headUnseen = false
    var updates = true
    /// The master's account, as the list's Updates section draws it.
    var account: [BoardAccount.Item] = []
    /// The times of the master's updates the timeline holds.
    var heldUpdates: Set<Int> = []
    /// Where Show unseen lands, while the rule cannot be read (`BoardAccount.showUnseen`).
    var hidden: String?
    /// The project has a thread the batch could take in.
    var canAdopt = false
    /// The receipt of his order for a fresh status.
    var askLook = OrderReceipts.Look()
    /// Why his key cannot operate here now; nil when it can.
    var block: ActionBlock?
    /// The host has the order to sum the master's updates up.
    var summarizes = false
    var summarizeBlock: ActionBlock?
}

/// A read of the board: the value it is drawn from, and beside it what only the view's own tasks, watches and
/// sheets follow. Those are kept out of the value, so a change of one (the master's own meta moves at every
/// line it writes) draws nothing again.
private struct BoardRead {
    var snap: BoardSnapshot
    /// The master's own meta, for the sheets.
    var session: SessionMeta?
    /// What the account was drawn from: Show thread lines reads it at the press.
    var input: BoardAccount.Input
    /// The far hosts that hold rows, and those of them in reach.
    var far: [String] = []
    var farOpen: [String] = []
    /// What the timeline can have a new line for (`MasterView.movedKey`).
    var moved: String
    /// What he has seen, as the host keeps it.
    var hostSeen: FeedSeen?
    var asks = BoardAsks(steps: nil, reviews: nil, stale: nil)
    /// The timeline's pages, by how many times they have changed (`BoardTimelineReader.revision`).
    var revision = 0
    var confirmedThrough = 0
    /// The unseen update the head shows where it can be read.
    var headShown: Int?

    /// Before the board has been on screen once: nothing read, an empty board.
    static func none(masterId: String) -> BoardRead {
        let state = BatchState.empty(masterId: masterId)
        return BoardRead(
            snap: BoardSnapshot(masterId: masterId, state: state),
            input: BoardAccount.Input(entries: [], headAt: nil, seen: nil, now: 0),
            moved: MasterView.movedKey(state: state, status: nil)
        )
    }
}

/// What the board last read, kept through the time its page is off screen (`HeroGate`'s rule, for a board that
/// reads a whole host rather than one thread). On screen every pass reads anew. Off screen (the pager's other
/// page, or under a pane on an iPad) the read is not made at all: the board is drawn from what it last read,
/// and a pass that reads nothing is asked for by nothing. A board that has never been on screen draws empty.
@MainActor
private final class BoardGate {
    private(set) var kept: BoardRead?

    func read(onScreen: Bool, masterId: String, _ make: () -> BoardRead) -> BoardRead {
        guard onScreen else { return kept ?? .none(masterId: masterId) }
        let now = make()
        kept = now
        return now
    }
}

/// What the board's own view holds that its list is drawn from: where its page is, what he selected, opened and
/// pressed, and the row it was asked to wash or bring into view.
private struct BoardLook: Equatable {
    var onScreen: Bool
    var atRest: Bool
    /// The threads he ticked while he selects; nil at rest.
    var selection: MasterBoard.Selection?
    var opened: MasterBoard.Opened
    var openSteps: Set<String>
    /// The limit rows with a press out.
    var pressing: Set<String>
    var marked: String?
    var reveal: Reveal?
}

/// What the master's orders may still ask for: its failed steps by name, its threads in review by id, and whether
/// its status is stale (nil: not known yet).
private struct BoardAsks: Equatable {
    let steps: Set<String>?
    let reviews: Set<String>?
    let stale: Bool?
}

// MARK: - the board as drawn

/// The board as drawn: the head, then the one list. It is drawn from `snap` and `look` alone and compares by
/// them, so a pass of `MasterView` that changes neither stops here. What his presses change lives in
/// `MasterView`; they go there through `presses`.
private struct BoardBody: View, Equatable {
    let snap: BoardSnapshot
    let look: BoardLook
    let presses: BoardPresses
    let feed: BoardFeed
    let client: EnvironmentClient
    @Environment(AppModel.self) private var app
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reducedMotion
    /// The page's ground: a pinned heading stands on it, so rows pass under cleanly.
    @Environment(\.columnGround) private var ground
    /// The list moves, under his finger or after it: Working is not ordered again under rows in motion.
    @State private var fingerDown = false

    /// The list's top, for a new visit's scroll there: its first row, whichever that is (`target`).
    static let topId = "board-top"

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.snap == rhs.snap && lhs.look == rhs.look && lhs.presses === rhs.presses && lhs.feed === rhs.feed && lhs.client === rhs.client
    }

    var body: some View {
        // At an accessibility text size the head would take the screen from the list: it scrolls with the rows.
        let large = typeSize.isAccessibilitySize
        let head = boardHead(large: large)
        VStack(spacing: 0) {
            if !large {
                head
                    #if DEBUG
                    .padRowFoot("board.bottom") // the desk's probe: the head is a row of chrome under the segment bar
                    #endif
            }
            // The rows' clocks ("14m"), a finish that has passed and an item's expiry move with the minute.
            Tick(every: MasterLayout.tick, ticking: look.onScreen) { tick in
                list(now: Int(tick.timeIntervalSince1970 * 1000), head: large ? AnyView(head) : nil)
            }
        }
    }

    private func boardHead(large: Bool) -> some View {
        BoardHead(
            status: snap.status,
            loading: snap.loading,
            failed: snap.failed,
            answered: snap.answered,
            unseen: snap.headUnseen,
            holding: snap.holding,
            // The master's host out of reach: its times are from when it was last heard, so none is drawn.
            eta: snap.open ? snap.eta : nil,
            onShowUnseen: snap.hidden.map { target in { presses.send(.showUnseen(target)) } },
            // As the list's first row the update is before him only while its sentence is in the list's window.
            onSentence: large ? { feed.headFrame($0) } : nil,
            onScreen: look.onScreen,
            live: snap.batchLoaded ? (client, snap.masterId) : nil,
            needsHim: snap.needsHim,
            onRetry: { presses.send(.retryBoard) }
        ) {
            BoardMenu(
                block: snap.block,
                rows: snap.rows,
                done: snap.batchLoaded ? snap.state.done : nil,
                canAdopt: snap.canAdopt,
                onAdd: { presses.send(.add) },
                onAdopt: { presses.send(.adopt) },
                onSelect: !snap.rows.contains(where: MasterBoard.ticks) ? nil : { presses.send(.select) },
                onPause: { presses.send(.pause) },
                onResume: { presses.send(.resume) },
                onArchive: { presses.send(.archive($0)) },
                updates: snap.updates,
                onUpdates: { feed.toggleUpdates() },
                // The sheet edits the batch's own rules: before they are read it would save the defaults over them.
                onRules: snap.batchLoaded ? { presses.send(.rules) } : nil,
                // A status is posted when something happens, so an old one is no call on him; he may still ask.
                onAsk: snap.stale ? { presses.send(.askStatus) } : nil,
                askLook: snap.askLook,
                onOpen: { feed.menu($0) }
            )
        }
    }

    private func key(_ ask: OrderReceipts.Ask) -> OrderReceipts.Key { OrderReceipts.Key(masterId: snap.masterId, ask: ask) }

    /// The row's own host's client: this one for a local row, the paired host's for a remote one, else nil.
    private func clientFor(_ row: MasterBoard.Row) -> EnvironmentClient? {
        guard let env = row.environmentId else { return client }
        return app.registry.client(env)
    }

    /// The row the list scrolls to for `id`. The list's top is its first row: the head at a large text size, else
    /// the first section's heading, found as the scroll is made. A heading so keeps its own name whatever stands
    /// over it: one that took the top's name changed identity as Needs you came and went, and the pinned heading
    /// flickered and was measured again. (No row of this list can be shorter than its minimum row height, so a
    /// row of no height to carry the name would stand as a blank band over the first heading.)
    private func target(_ id: String, head: Bool, first: String?, pages: Bool) -> String {
        guard id == BoardBody.topId, !head else { return id }
        // The pages stand over every section but Needs you.
        if pages, first != MasterBoard.Group.needs.rawValue, let page = snap.pages.first { return page.id }
        return first.map { "h:\($0)" } ?? id
    }

    /// The one list: the groups and the master's account between them, or the empty board's way in.
    @ViewBuilder
    private func list(now: Int, head: AnyView?) -> some View {
        let rows = snap.rows
        let placed = snap.placed
        let state = snap.state
        let needs = MasterBoard.openNeeds(state.needs, now: now)
        let steps = BatchSteps.liveSteps(state)
        let untimed = !snap.open
        let lookedAt = MasterBoard.lookedAt(snap.seen)
        let away = { (row: MasterBoard.Row) in row.environmentId.map { app.registry.client($0)?.status.transport != .open } ?? false }
        // Working as he sorted it: by each row's finish in view, or by its percent done on this clock (the
        // figures tick between pushes, so the order is read again at each of the board's ticks); nil is the
        // board's own order.
        let valueOf = { (row: MasterBoard.Placed) in MasterBoard.sortValue(row, sort: feed.sort, untimed: untimed, away: away(row.row), now: now) }
        let wanted = MasterBoard.workingOrder(placed, sort: feed.sort, valueOf: valueOf)
        // What the settle waits on: the sort, every Working row's value under it, and whether the page is at rest.
        let orderKey = feed.sort == .board ? "board" : "\(feed.sort.rawValue)|\(look.onScreen && look.atRest)|" + placed.filter { $0.group == .working }.map { "\($0.id)=\(valueOf($0) ?? -1)" }.joined(separator: "\u{1f}")
        let sections = MasterBoard.sections(
            threads: placed,
            needs: needs,
            limits: MasterBoard.limitRows(placed, time: { MasterBoard.clockTime($0) }, clock: { LimitStrip.resetClock($0, now: now) }, now: now),
            steps: MasterBoard.stepRows(steps),
            open: look.opened,
            // A landing is new to him when it came after his last look; on a host that keeps no mark nothing is.
            lookedAt: lookedAt ?? .max,
            account: snap.account,
            eta: snap.eta,
            settled: MasterBoard.settledSteps(steps),
            untimed: untimed,
            away: away,
            now: now,
            order: feed.held(wanted)
        )
        let places = sections.flatMap { section in section.items.map { BoardLive.Place(section: section.id, id: $0.id) } }
        // An arrival: a live change of no more than three new rows. Reduce Motion drops the travel and keeps the
        // entrance's fade. A row that changes section, or two rows of a section that change order, the list draws one
        // over another for a moment: such a change switches in place, as under Reduce Motion (`BoardLive.inPlace`).
        let arrival = feed.travels(to: places)
        let travels = !reducedMotion && arrival && !BoardLive.inPlace(old: feed.drawnPlaces, new: places)
        // The update the head held, as a newer one arrives while he looks: its row comes in on the head's entrance.
        let rising = arrival ? feed.rising(headAt: snap.headAt) : []
        // The threads a tick can reach are the rows drawn: none folded away.
        let tickable = MasterBoard.tickable(sections)
        let scope = look.selection.map { MasterBoard.scope(of: $0, rows: rows, masterId: snap.masterId) }
        // A step's finish is its coming entry's, by its id.
        let stepDue = Dictionary((untimed ? [] : snap.eta?.coming ?? []).filter { $0.kind == .step }.map { ($0.id, $0.eta?.at) }, uniquingKeysWith: { first, _ in first })
        let first = sections.first?.id
        ScrollViewReader { proxy in
            List {
                if let head {
                    head
                        .listRowInsets(EdgeInsets())
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        .id(BoardBody.topId)
                }
                if sections.isEmpty {
                    EmptyState("No threads yet", icon: .bubbleLeft) {
                        PillButton("New thread", icon: .plus) { presses.send(.add) }
                            .disabled(snap.block != nil)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Layout.emptyPadding)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                }
                // The pages the board leads to stand under Needs you, over everything else.
                if first != MasterBoard.Group.needs.rawValue { pageRows(under: false) }
                ForEach(sections) { section in
                    Section {
                        if case .group(.working) = section.kind, section.times {
                            WorkingSortRow(sort: feed.sort) { feed.cycleSort($0) }
                                .listRowInsets(EdgeInsets())
                                .listRowSeparator(.hidden)
                                .listRowBackground(Color.clear)
                        }
                        ForEach(section.items) { item in
                            row(item, in: section, lookedAt: lookedAt, stepDue: stepDue, now: now, rising: rising)
                                // Rows of navigation have no rules between them; the one fill is the row a notice opened, neutral and brief.
                                .listRowInsets(EdgeInsets())
                                .listRowSeparator(.hidden)
                                .listRowBackground(look.marked == item.id ? Surface.muted : Color.clear)
                                .id(item.id)
                        }
                    } header: {
                        header(section)
                            .listRowInsets(EdgeInsets())
                            // Its own name, whatever stands over it (`target`).
                            .id("h:\(section.id)")
                    }
                    if case .group(.needs) = section.kind { pageRows(under: true) }
                }
            }
            // The account reads tighter than rows to press: a line is its text and the row's own padding.
            // (Inside `tcList`, whose own minimum is a row's 44 pt.)
            .environment(\.defaultMinListRowHeight, ButtonMetrics.small)
            .tcList()
            .listSectionSpacing(0)
            // A plain list adds its own top margin over the first section; the heading brings its own.
            .contentMargins(.top, 0, for: .scrollContent)
            // The list's window on screen: a row is before him while it can be read inside it (`BoardFeed`).
            .onGeometryChange(for: CGRect.self) { SeenWatch.window($0) } action: { feed.listWindow($0) }
            // A drag that goes on is his finger on the board still; a scroll the code made is no touch.
            .onScrollPhaseChange { _, phase in
                let finger = phase == .interacting || phase == .tracking
                if finger { TouchClock.shared.touched() }
                // After his finger lifts the list still glides, and a scroll of the board's own carries it too:
                // Working is ordered again only once the list is at rest, never under rows in motion.
                fingerDown = phase != .idle
                feed.scrolled(finger: finger)
            }
            // A row that changes group or place travels there, its neighbours closing the gap, as the list's own
            // animation and one motion for a burst; a fold he opens keeps its own. Reduce Motion drops the travel.
            .transaction(value: places) { transaction in
                if travels, transaction.animation == nil, !transaction.disablesAnimations { transaction.animation = Motion.boardTravel }
            }
            .onChange(of: places, initial: true) { feed.drew(places) }
            // An entrance owed to a displaced update is spent once the timeline holds its row, drawn or folded.
            .onChange(of: snap.heldUpdates, initial: true) { feed.rose(snap.heldUpdates) }
            .onChange(of: snap.headAt, initial: true) { feed.headDrew(snap.headAt, held: snap.heldUpdates) }
            // His own press on "Done by" or "Done", and the board's first draw, are ordered at once. A time or a
            // percent that moved re-orders Working once it has held still, and never under his finger.
            .task(id: orderKey) {
                if feed.orderSettled {
                    // With the board away (the Chat in front, a swipe under way) nothing is ordered and nothing
                    // wakes: its return changes the key and starts this wait again.
                    guard look.onScreen, look.atRest else { return }
                    // 400 ms after the last finish moved, and never while the list moves.
                    repeat {
                        try? await Task.sleep(for: MasterLayout.orderSettle)
                        if Task.isCancelled { return }
                    } while fingerDown
                }
                feed.settle(wanted)
            }
            // A thread that leaves the list, or folds away, leaves the selection.
            .onChange(of: tickable) { _, shown in presses.send(.prune(shown)) }
            .modifier(SelectFoot(
                selection: look.selection,
                tickable: tickable,
                // Counted only while the board shows: the count reads the host's whole session list.
                counts: look.onScreen ? scope.map { ThreadBatch.counts(client.listedSessions, client.batchSelection($0, now: Date(timeIntervalSince1970: Double(now) / 1000))) } ?? [:] : [:],
                reviews: look.selection.map { MasterBoard.reviewing(placed, in: $0).count } ?? 0,
                // The order that holds any selected thread, as its rows' menus say it too.
                reviewLook: look.selection.map { client.orders.look(key(.review(MasterBoard.reviewing(placed, in: $0).map(\.id))), asked: true, now: now) } ?? OrderReceipts.Look(),
                block: snap.block,
                onAll: { presses.send(.selectAll(tickable)) },
                onSwitch: { action in
                    guard let scope else { return }
                    FleetSwitches.shared.request(action, client: client, scope: scope)
                },
                onEndReviews: { presses.send(.endReviews) },
                onDone: { presses.send(.doneSelecting) }
            ))
            .animation(Motion.base, value: look.marked)
            // The wash says "here" and then lets go.
            .task(id: look.marked) {
                guard look.marked != nil else { return }
                #if DEBUG
                // The proof's tapped notice keeps its fill for the screenshot.
                if TestHooks.notification != nil { return }
                #endif
                try? await Task.sleep(for: MasterLayout.markHold)
                presses.send(.unmark)
            }
            // The row a notice opened the board at comes into view.
            .onChange(of: look.marked, initial: true) {
                guard let marked = look.marked else { return }
                Motion.withoutAnimation { proxy.scrollTo(marked, anchor: .center) }
            }
            // A new visit's top, and Show unseen's landing.
            .onChange(of: look.reveal) {
                guard let reveal = look.reveal else { return }
                Motion.withoutAnimation { proxy.scrollTo(target(reveal.id, head: head != nil, first: first, pages: !snap.pages.isEmpty), anchor: reveal.anchor) }
                presses.send(.revealed)
            }
            .accessibilityIdentifier("board-list")
        }
    }

    /// The run plan and the sister's answers, one row each, in a section with no heading: their names say what they
    /// are. `under`: Needs you stands over them, so they take a section's air, or they would read as things he must do.
    @ViewBuilder
    private func pageRows(under: Bool) -> some View {
        if !snap.pages.isEmpty {
            Section {
                ForEach(snap.pages) { link in
                    MasterPageRow(link: link, environmentId: client.environment.id, masterId: snap.masterId)
                        .padding(.top, under && link == snap.pages.first ? MasterLayout.sectionAir - Layout.rowVertical : 0)
                        .listRowInsets(EdgeInsets())
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        .id(link.id)
                }
            }
        }
    }

    /// A section's heading: the group's name, with "Done by" over the clock column once its rows show finish
    /// times; Updates with its two presses, Show thread lines and Show my messages.
    @ViewBuilder
    private func header(_ section: MasterBoard.Section) -> some View {
        switch section.kind {
        case .updates(let lines):
            let large = typeSize.isAccessibilitySize
            let lines = HeadingToggle(words: lines ? BoardAccount.hideLinesWords : BoardAccount.linesWords, changed: lines, id: "board-thread-lines", wraps: large) {
                withAnimation(lines ? Motion.collapse : Motion.expand) { presses.send(.toggleLines) }
            }
            // Beside it, the same control for his own messages: listed is how a board starts.
            let mine = HeadingToggle(words: feed.messages ? BoardAccount.hideMyMessagesWords : BoardAccount.myMessagesWords, changed: !feed.messages, id: "board-my-messages", wraps: large) {
                feed.toggleMessages()
            }
            // The two presses stand under the heading on its edge where they do not fit beside it (a phone).
            let under = VStack(alignment: .leading, spacing: 0) {
                SectionHeader(section.label) { EmptyView() }
                let stack = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowGap)) : AnyLayout(HStackLayout(spacing: Layout.sectionGap))
                stack {
                    lines
                    mine
                }
                .padding(.horizontal, Layout.textEdge)
                .padding(.bottom, Layout.headingBelow)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(ground.color)
            }
            Group {
                if large {
                    under
                } else {
                    ViewThatFits(in: .horizontal) {
                        SectionHeader(section.label) {
                            HStack(spacing: Layout.sectionGap) {
                                lines
                                mine
                            }
                        }
                        under
                    }
                }
            }
            .modifier(SectionAir(ground: ground.color))
            // What the heading covers of the list's top while it stays there, its air included (it is opaque):
            // a row under it cannot be read.
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { feed.heading($0) }
        case .group(let group):
            SectionHeader(section.label) {
                // Working sorts on a press of either word, on a row of their own under it (`WorkingSortRow`): each on
                // the edge of the figure it orders.
                if section.times, group != .working {
                    Text(MasterBoard.doneBy)
                        .textStep(.stamp)
                        .lineLimit(1)
                        .accessibilityHidden(true)
                }
            }
            .modifier(SectionAir(ground: ground.color))
        }
    }

    /// Where a thread line's thread opens, at the row of its post or its decision where the host names one; nil
    /// when the board no longer lists the thread, and for a row that is no thread line.
    private func route(of line: BoardAccount.Item) -> Route? {
        guard case .said(_, _, _, _, _, let id?, let seq) = line,
              let row = snap.rows.first(where: { $0.sessionId == id || $0.batchKey == id })
        else { return nil }
        return .thread(environmentId: row.environmentId ?? client.environment.id, sessionId: row.sessionId, seq: seq)
    }

    /// One row of the list. A row that takes presses is handed values it can compare and the one `presses`
    /// reference, and is marked `equatable`: a pass that changes nothing it draws leaves it as it is.
    @ViewBuilder
    private func row(_ item: MasterBoard.Item, in section: MasterBoard.Section, lookedAt: Int?, stepDue: [String: Int?], now: Int, rising: Set<Int>) -> some View {
        switch item {
        case .thread(let placed, let dense, let fresh, let times):
            let reviewLook = client.orders.look(key(.review([placed.row.batchKey])), asked: true, now: now)
            BoardThreadRow(
                placed: placed,
                dense: dense,
                fresh: fresh,
                client: clientFor(placed.row),
                hostName: placed.row.environmentId.flatMap { snap.hostNames[$0] },
                // A row with no host of its own runs on the master's.
                named: snap.named[placed.row.environmentId ?? client.environment.id] ?? "",
                agents: snap.agents[placed.row.key] ?? [],
                now: now,
                tick: look.selection.flatMap { MasterBoard.ticks(placed.row) ? $0.contains(placed.row.sessionId) : nil },
                // With the link down the row keeps its press only while its order is not confirmed: that opens the chat.
                tells: snap.block == nil || reviewLook.line != nil,
                reviewLook: reviewLook,
                // A row of a host out of reach says no finish.
                times: times && placed.row.environmentId.map { app.registry.client($0)?.status.transport == .open } != false,
                lookedAt: lookedAt,
                presses: presses
            )
            .equatable()
        case .need(let need):
            BoardNeedRow(need: need, block: snap.block, onReply: { presses.send(.reply) }) { presses.send(.dismiss(need)) }
        case .limit(let limit, _):
            // A press names and moves only the threads this phone can reach.
            BoardLimitRow(limit: limit, offered: limit.presses(able: { clientFor($0)?.operateBlock == nil }), busy: look.pressing.contains(limit.id), presses: presses)
                .equatable()
        case .step(let step, let times):
            BoardStepRow(
                step: step,
                failed: section.group == .needs,
                open: look.openSteps.contains(step.id),
                block: snap.block,
                press: client.orders.look(key(.step(step.name)), asked: true, now: now),
                due: times ? MasterBoard.due(stepDue[step.id] ?? nil, now: now) : nil,
                dueAt: stepDue[step.id] ?? nil,
                presses: presses
            )
            .equatable()
        case .coming(let coming):
            BoardComingRow(coming: coming, now: now)
        case .fold(let fold, let count, let open):
            BoardFoldRow(words: fold.words(count), open: open) {
                withAnimation(open ? Motion.collapse : Motion.expand) { presses.send(.fold(fold)) }
            }
        case .account(let line):
            BoardAccountRow(
                item: line,
                feed: feed,
                now: now,
                rising: line.at.map(rising.contains) ?? false,
                route: route(of: line),
                block: snap.block,
                summarizes: snap.summarizes,
                summarizeBlock: snap.summarizeBlock,
                presses: presses
            )
            .equatable()
        }
    }
}

/// What makes the board ask again: the socket, whether it shows, and the far hosts that hold rows and are connected.
private struct BoardAsk: Hashable {
    let open: Bool
    let onScreen: Bool
    let far: [String]
}

/// What makes the account's newest page be read again: the socket, whether the board shows, and the batch moving.
private struct FeedAsk: Hashable {
    let open: Bool
    let onScreen: Bool
    let moved: String
}

/// A row to bring into the list's window, and where in it.
private struct Reveal: Equatable {
    let id: String
    /// nil: the least scroll that shows the row.
    let anchor: UnitPoint?
}

/// What makes the board read for a tapped notice: the notice, once the socket is open.
private struct PendingAsk: Hashable {
    let need: PendingNeed?
    let open: Bool
}

/// How he left each master's board, for the app's run (the desktop's
/// `useBoardView`): which of the work's folds he opened. A relaunch starts
/// each board with its folds closed.
@MainActor
enum BoardMemory {
    struct Kept {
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
    /// The receipt of an order that holds any selected thread in review: Sending, Sent, or not confirmed (the press
    /// opens the chat).
    var reviewLook = OrderReceipts.Look()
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
                        Button(action: onEndReviews) {
                            Label(reviewLook.line != nil ? OrderReceipts.checkWords : reviewLook.title ?? (reviews > 1 ? "End reviews and land" : "End review and land"), icon: .arrowTriangleMerge)
                        }
                        .disabled(reviews == 0 || (reviewLook.line == nil && (block != nil || reviewLook.rests)))
                        Divider()
                        // Archive done is not here (I R15-S1), as on the desktop: the batch archive is the host's
                        // whole eligibility list, wider than any selection, and this route's plain `session.batch`
                        // bypassed the host's own board. It lives in the board's ... menu alone.
                        ForEach(SelectFoot.actions, id: \.self) { action in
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

    /// The switches a selection offers: Pause, Resume, Stop. Archive done is the batch's whole-list act and lives in
    /// the board's ... menu alone (I R15-S1).
    static let actions: [BatchAction] = [.pause, .resume, .stop]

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
/// Archive all…, then When done… (the rules sheet), and Ask for a status
/// once the master's own is out of date. The thread's own ⋯ stays in the navigation
/// bar. A row with nothing to act on is disabled, never hidden; a key that
/// cannot operate sees the reason as the menu's last line.
private struct BoardMenu: View {
    let block: ActionBlock?
    let rows: [MasterBoard.Row]
    /// The host's Archive done eligibility list (`BatchState.done`): an explicit empty list keeps Archive done
    /// disabled; nil (an older host) falls back to the rows' statuses.
    let done: [String]?
    /// The project has a thread the batch could take in: Add existing thread… has something to offer.
    let canAdopt: Bool
    let onAdd: () -> Void
    let onAdopt: () -> Void
    /// nil while the board lists no thread this phone can act on.
    let onSelect: (() -> Void)?
    let onPause: () -> Void
    let onResume: () -> Void
    let onArchive: (BoardActions.Which) -> Void
    let updates: Bool
    let onUpdates: () -> Void
    /// nil until the batch's rules are read.
    let onRules: (() -> Void)?
    /// His order to the master for a fresh status; nil while its status is current.
    var onAsk: (() -> Void)?
    /// That order's receipt (`OrderReceipts`): Sending, Sent, or not confirmed (the press opens the chat).
    var askLook = OrderReceipts.Look()
    /// The menu opened over the board's rows, or closed.
    var onOpen: (Bool) -> Void = { _ in }

    var body: some View {
        let pausable = BoardActions.pausableRows(rows)
        let paused = BoardActions.pausedRows(rows)
        let done = BoardActions.doneRows(rows, listed: self.done)
        let groups: [[MenuPress.Row]] = [
            [
                .init(title: "New thread…", icon: .plusBubble, disabled: block != nil, action: onAdd),
                .init(title: "Add existing thread…", icon: .trayAndArrowDown, disabled: block != nil || !canAdopt, action: onAdopt)
            ],
            [
                .init(title: "Select threads", icon: .checkmarkCircle, disabled: onSelect == nil, action: { onSelect?() }),
                .init(title: "Pause all", icon: .pause, disabled: pausable.isEmpty || block != nil, action: onPause),
                .init(title: "Resume all", icon: .play, disabled: paused.isEmpty || block != nil, action: onResume)
            ],
            [
                .init(title: "Archive done…", icon: .archivebox, disabled: done.isEmpty || block != nil, action: { onArchive(.done) }),
                .init(title: "Archive all…", icon: .archivebox, disabled: rows.isEmpty || block != nil, action: { onArchive(.all) })
            ],
            [
                .init(title: updates ? "Hide updates" : "Show updates", icon: updates ? .eyeSlashFill : .eye, action: onUpdates),
                .init(title: "When done…", icon: .checklist, disabled: onRules == nil, action: { onRules?() })
            ],
            onAsk.map { [MenuPress.Row(title: askLook.line != nil ? OrderReceipts.checkWords : askLook.title ?? "Ask for a status", icon: .arrowClockwise, disabled: askLook.line == nil && (block != nil || askLook.rests), id: "board-ask", action: $0)] } ?? [],
            // Why its rows are off, as the menu's last line.
            block.map { [MenuPress.Row(title: $0.text(now: Date().timeIntervalSince1970 * 1000))] } ?? []
        ]
        // A quiet control in content: the glyph alone, flat, in a 44 pt touch.
        Glyph(.ellipsis, size: .large)
            .foregroundStyle(Ink.foreground)
            .accessibilityHidden(true)
            // The glyph ends on the text edge, where every clock ends; its touch is still 44 pt.
            .frame(minWidth: Layout.hitTarget, minHeight: Layout.hitTarget, alignment: .trailing)
            // The menu is the system's; its press tells when it opens over the board's rows and when it has gone.
            // XCTest still reports the head's identifier for this button, though it is said here too: a proof
            // finds it by its name, "Batch actions".
            .overlay { MenuPress(name: "Batch actions", id: "master-menu", groups: groups, onOpen: onOpen).accessibilityIdentifier("master-menu") }
    }
}

/// Sections are parted by air alone: more over a heading than between any two of its rows, on the page's own
/// ground so rows pass under a pinned heading cleanly.
private struct SectionAir: ViewModifier {
    let ground: Color

    func body(content: Content) -> some View {
        content
            .padding(.top, MasterLayout.sectionAir - Layout.headingAbove)
            .background(ground)
    }
}

#if DEBUG
/// The proof's glide over a long board: the list under the key window, scrolled by the recorder and timed frame by frame.
@MainActor
private enum BoardScrollProof {
    static func run(rows: Int) async {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        guard let list = windows.lazy.compactMap({ find($0, rows: rows) }).first else { return LayoutProbe.note("board.scroll", "no list") }
        let recorder = FrameRecorder()
        recorder.start(sourceRows: rows, items: (0..<list.numberOfSections).reduce(0) { $0 + list.numberOfItems(inSection: $1) }, scrollView: list)
        try? await Task.sleep(for: .seconds(52))
        _ = recorder.stop()
    }

    private static func find(_ view: UIView, rows: Int) -> UICollectionView? {
        if let list = view as? UICollectionView, (0..<list.numberOfSections).reduce(0, { $0 + list.numberOfItems(inSection: $1) }) >= rows { return list }
        // A plain loop: a lazy `compactMap` asks its closure twice for the first answer, which doubles at each level of the tree.
        for child in view.subviews { if let list = find(child, rows: rows) { return list } }
        return nil
    }
}
#endif
