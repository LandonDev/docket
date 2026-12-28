import SwiftUI
import UIKit
import Observation
import TempCodeClient
import TempCodeContract

/// The transcript: the newest 75 rows, one page more each time the top is
/// reached, pinned to the bottom while the user is there, a "Jump to
/// latest" pill once they scroll up. The rows are the row model's rows
/// (`TranscriptModel`, the view's own: built once per change and only from
/// the turn that changed; a pass that finds the thread as it was reads the
/// rows it has): an entry on its own, a fold of settled tool chips, a
/// settled turn's closing line. Rows keep their identity by the model's
/// stable ids and compare by value, so a streaming row updates its own text
/// and nothing above it is laid out again. Nothing animates on first paint:
/// every scroll the view makes on its own runs in a transaction with
/// animations off, and the only animated changes are the ones a tap starts.
///
/// A width change (a fold, an unfold, the shell's sidebar, the pager
/// becoming two panes) keeps the end when the reader is there and the row
/// at the top edge otherwise (`TranscriptReflow`): the anchor is captured
/// once, `atBottom` is held at that value while the geometry flickers, and
/// the anchor is restored without animation at each of the reflow's delays,
/// each new width step restarting the run. With `measured` the rows read at
/// the measure (`ReadingMeasure`: 768 pt, centred; a lone transcript).
struct TranscriptView: View {
    let client: EnvironmentClient
    let sessionId: String
    /// The thread's model, never its state: a view that held the state would
    /// share its arrays, and every push would copy them. The body waits on
    /// two of its projections: `content` (what the rows are built from
    /// moved) and `flags` (loading, older rows, gone).
    let thread: ThreadModel
    var targetSeq: Int?
    /// The reading measure applies: a chat, a subagent, the agent detail.
    var measured = false
    /// Beside: the board line's ask for `targetSeq` (`BesideRules.ChatLanding`): a new ask lands again on the same row,
    /// and the newest ask's landing alone runs. In the landing task's key on an iPad alone: a phone's key is master's.
    var landingAsk = 0
    @State private var window = TranscriptView.page
    /// The row the window starts at, once shown: rows arriving below never push it out.
    @State private var windowTop: TranscriptRowID?
    @State private var scrollState = TranscriptScrollState()
    /// A search hit's landing: out (a spinner; the window holds still) or missed ("Not in this thread", gone after 2 s or the first scroll).
    @State private var landing: SearchLanding?
    /// Groups opened by the view itself (a search landing inside one, the
    /// proof's `group` hook); a tap toggles the row's own state.
    @State private var openGroups: Set<TranscriptRowID> = []
    /// The thread's working directory, read once: phase lines read paths relative to it.
    @State private var cwd: String?
    @Environment(AppModel.self) private var app
    /// The rows, kept between passes with the group key each step was drawn
    /// under, so history joining above never renames a group (a plain
    /// class, read and written outside observation).
    @State private var model = TranscriptModel()
    /// Which rows were born live (read and written outside observation).
    @State private var bornRows = BornRows()
    /// The rows stand still from the app's leaving until iOS's picture of it is gone.
    @State private var returnHold = ReturnHold<Marks>()
    /// Bumped when the hold gives way, so the rows are drawn again.
    @State private var gaveWay = 0
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.markdownScope) private var markdownScope
    /// Which turns still reveal text (A6's closing line waits on it).
    @State private var revealDrain = RevealDrain()
    /// The pin a revealing row asks for at each step (one reference; set in the body, read by rows).
    @State private var follow = TranscriptFollow()
    /// The statuses of the agents the omitted waits still need (`watchWaits`).
    @State private var waitRead = WaitStatuses()

    /// Rows a cold open shows (`TranscriptWindow.cold`), and one page back at the sentinel.
    static let page = TranscriptWindow.cold

    var body: some View {
        let _ = PerfCounters.bump(.transcriptBody)
        let _ = gaveWay
        let marks = returnHold.draws(Marks(content: thread.content, flags: thread.flags, pages: thread.value.pages),
                                     away: scenePhase == .background, hasRows: !model.rows.isEmpty)
        let content = marks.content
        let flags = marks.flags
        let held = returnHold.holding
        let built = held ? false : model.update(thread.value, waits: waitRead, statusOf: waitStatus)
        let _ = PerfCounters.bump(.rowBuilds, by: built ? 1 : 0)
        let _ = PerfCounters.bump(.rowsBuilt, by: model.built)
        #if DEBUG
        let _ = shadowCheck(built)
        #endif
        // Read here and never held by a closure below: a closure that kept the
        // rows would make the model's next build copy every one of them.
        let count = model.rows.count
        let empty = count == 0
        // The agents whose status the omitted waits still need, after this pass kept what it read.
        let waitIds = model.waitIds
        let start = model.windowStart(top: windowTop, count: window)
        let shown = Array(model.rows[start...])
        // The rows' edge, once per pass (never per row): 16 pt, plus what centres the measure. The rows carry it on every
        // device, and the list has no margin of its own: a row with insets of its own loses the list's `contentMargins`
        // on one side, so an unfolded Duo's text ran past the composer's edge.
        let edge = ReadingMeasure.edge + TranscriptMeasure.rowExtra(measured: measured, width: listWidth)
        let moreAbove = start > 0 || flags.moreBefore
        let gaps = model.gaps(from: start)
        let _ = listScroll.note(window: shown, lead: moreAbove || empty ? 1 : 0)
        let _ = listScroll.state = scrollState
        let _ = listScroll.follows = { followsTail(inPass: true) && !scrollState.offBottomWrite }
        let _ = listScroll.reflowsToEnd = { scrollState.reflowHeld && scrollState.reflowAnchor == .end && !scrollState.readerMoving && landing != .loading }
        let _ = listScroll.joined = { regrow() }
        let _ = bornRows.open(loading: flags.isLoading, live: flags.isLive, hasRows: flags.hasRows, lastSeq: content.lastSeq)
        // What was missed while away stands at once: its rows are not born, its text is not written out again.
        let landings = marks.pages + returnHold.releases
        let _ = bornRows.landed(pages: landings, lastSeq: content.lastSeq, rows: model.rows)
        let _ = follow.pages = landings
        let _ = follow.away = held || scenePhase != .active
        #if DEBUG
        let _ = LayoutProbe.note("bornOpenedAt", bornRows.openedAt.map(String.init) ?? "waiting")
        #endif
        ScrollViewReader { proxy in
            let _ = follow.pin = {
                listScroll.remeasure()
                pinTail(proxy: proxy)
            }
            let _ = follow.resize = { change in handResize(proxy: proxy, change) }
            List {
                if moreAbove {
                    TopSentinel(loading: flags.isLoadingOlder, asks: "\(flags.isLive)|\(shown.count)") {
                        await extend(proxy: proxy, shown: shown)
                    } again: {
                        // The list lays the new rows out first.
                        try? await Task.sleep(for: .milliseconds(100))
                        guard let list = listScroll.scroll, list.contentSize.height <= list.bounds.height else { return }
                        await extend(proxy: proxy, shown: shown)
                    }
                    .listRowInsets(rowInsets(edge))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                } else if empty {
                    EmptyTranscript(loading: flags.isLoading, gone: flags.goneReason)
                        .listRowInsets(rowInsets(edge))
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                }
                ForEach(shown) { row in
                    TranscriptRow(row: row, client: client, sessionId: sessionId, forceOpen: openGroups.contains(row.id), born: bornRows.isUnclaimed(row))
                        .equatable()
                        .modifier(BornMotion(born: bornRows.isUnclaimed(row), rises: row.isUserTurn))
                        .id(row.id)
                        .onAppear {
                            bornRows.claim(row)
                            noteOnScreen(row.id, true, from: start)
                        }
                        .onDisappear { noteOnScreen(row.id, false, from: start) }
                        .environment(\.revealTurn, model.turnKey(of: row.id))
                        .rowInitProbe(row.id)
                        .drawnRowProbe(row.id)
                        .accessibilityIdentifier("transcript-item")
                        // The gap above each row is the boundary's (`RowGap`); the end
                        // row carries its own inside its fold, so a folded line takes none.
                        .listRowInsets(gapInsets(row.id.end ? 0 : gaps[row.id].map { CGFloat($0) } ?? TranscriptMetrics.Gap.block, edge: edge))
                }
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                // The room under the last row, and the anchor the pins scroll to.
                Color.clear
                    .frame(height: TranscriptMetrics.Gap.last)
                    .id(TranscriptAnchor.bottom)
                    .background {
                        // The list's own scroll view: a restore reads a row's frame from its layout.
                        ScrollProofProbe { scroll in
                            listScroll.scroll = scroll
                            if (TestHooks.scroll || TestHooks.scrollUp || TestHooks.stream || TestHooks.groupGlide != nil), proofScrollView !== scroll { proofScrollView = scroll }
                        }
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
            // No floor under a row: a 28 pt line is 28 pt. Set below `tcList`, whose own 44 pt
            // floor would win over one set outside it (the nearest write to the list is the one it reads).
            .environment(\.defaultMinListRowHeight, 0)
            // The column's ground, no rules; each row keeps its own gap insets (`RowGap`) in place of
            // `tcRow`'s text edge, so a row does no more than it did.
            .tcList()
            // Rows that join or leave take their places at once. An animated change anywhere above (a bar, a banner, the
            // composer's strip) in the same update as a new row reached the list, and it slid the rows it had while the
            // new one was drawn in its place already: one over the other. A row's own motion is set below this and stays.
            .transaction(value: RowsMoved(top: shown.first?.id, last: shown.last?.id, count: shown.count, seq: content.lastSeq)) { $0.animation = nil }
            // An opening transcript is unseen until it rests where it lands (`LandingCover`): rows only, never the bones.
            .opacity(LandingCover.covers(rows: count, landed: landed) ? 0 : 1)
            .environment(scrollState)
            .environment(\.revealDrain, revealDrain)
            .environment(\.transcriptFollow, follow)
            .environment(\.transcriptHeld, held)
            #if DEBUG
            .environment(\.proofGroupTap, proofTap)
            #endif
            .environment(\.transcriptCwd, cwd)
            .environment(\.transcriptThread, ThreadRef(environmentId: client.environment.id, sessionId: sessionId))
            .task(id: sessionId) { cwd = client.session(sessionId)?.cwd }
            .task(id: waitIds) { await watchWaits(waitIds) }
            // The window keeps the row it starts at; a resize clears it and the next pass records the new one.
            .onChange(of: shown.first?.id, initial: true) { _, top in
                windowTop = top
                // The client keeps the window's rows through its trim.
                client.keepRows(sessionId, from: shown.lazy.compactMap(\.anchorSeq).first { $0 > 0 })
            }
            // The window's settled replies parse off the main actor before their rows mount, newest first:
            // asked again when the window moves or a reply settles, never at a batch that only streams.
            .onChange(of: PrefetchKey(top: shown.first?.id, count: shown.count, settled: model.newestSettledReply(from: start)), initial: true) { prefetch(from: start) }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { was, now in
                listWidth = now
                if was > 0, was != now { listScroll.rewrapped = true }
                if TranscriptReflow.widthChanged(was, now) { reflow(proxy: proxy) }
            }
            .navigationLinkIndicatorVisibility(.hidden)
            .buttonStyle(.plain)
            .scrollBounceBehavior(.basedOnSize)
            .defaultScrollAnchor(.bottom, for: .initialOffset)
            .defaultScrollAnchor(.bottom, for: .alignment)
            .defaultScrollAnchor(.bottom, for: .sizeChanges)
            .scrollDismissesKeyboard(.interactively)
            .onScrollGeometryChange(for: Bool.self) { geometry in
                // Content shorter than the screen is "at the bottom" too.
                geometry.contentSize.height <= geometry.containerSize.height || geometry.visibleRect.maxY >= geometry.contentSize.height - 64
            } action: { _, now in
                // Held at the captured value while a reflow is open: the geometry flickers mid-fold.
                guard !scrollState.reflowHeld else { return }
                // A deliberate scroll away counts until the reader is back at the bottom, by any road.
                if now { scrollState.offBottomWrite = false }
                let verdict = FollowRule.atBottom(was: scrollState.atBottom, geometry: now, readerMoving: scrollState.readerMoving,
                                                  offBottomWrite: scrollState.offBottomWrite, gliding: scrollState.glide.active(at: TranscriptView.now))
                if scrollState.atBottom != verdict.atBottom { scrollState.atBottom = verdict.atBottom }
                if verdict.pin { pinTail(proxy: proxy) }
                #if DEBUG
                // The transcript proof: the reader leaving the bottom on its own is a jerk.
                LayoutProbe.note("atBottom", verdict.atBottom ? "1" : "0")
                #endif
            }
            .scrollHoldTrace { noteHold($0) }
            .transcriptTrace(topRow: { scrollState.topRow })
            // The reader's own scroll: the one road off the bottom besides a deliberate scroll to a row.
            .onScrollPhaseChange { _, phase in
                let moving = phase == .tracking || phase == .interacting || phase == .decelerating
                if scrollState.readerMoving != moving { scrollState.readerMoving = moving }
                if moving { scrollState.offBottomWrite = false }
                // A finger on the list ends a hand's glide where the list's layout stands (`ListGlide.stop`).
                if phase == .tracking || phase == .interacting { listScroll.touched() }
            }
            .overlay(alignment: .bottom) {
                TranscriptScrollControls(state: scrollState) {
                    TranscriptTrace.write("jumpPill", moving: scrollState.readerMoving); scrollState.offBottomWrite = false; withAnimation(Motion.base) { proxy.scrollTo(TranscriptAnchor.bottom, anchor: .bottom) }
                }
            }
            .overlay(alignment: .top) {
                LandingPill(landing: landing)
                    .padding(.top, TranscriptMetrics.Gap.block)
                    .animation(Motion.jump, value: landing)
            }
            .onChange(of: scrollState.readerMoving) {
                // The reader moved on: a missed hit's line has said its piece.
                if scrollState.readerMoving, landing == .missed { landing = nil }
            }
            .onChange(of: content.lastSeq) {
                listScroll.remeasure()
                pinTail(proxy: proxy)
                if hold != nil { noteHold(nil) }
            }
            // A fresh tail after a long time away asks where the reader is: up in the thread they keep their row.
            .onAppear {
                client.readerPlace(sessionId) { readerRow } lost: { snapToBottom(proxy: proxy) }
            }
            .onChange(of: scenePhase) { _, phase in
                // The picture iOS takes is of rows at rest: a glide under way is over.
                if phase != .active { listScroll.touched() }
                #if DEBUG
                if phase == .active { TestHooks.recordTranscript(sessionId: sessionId, state: scrollState) }
                #endif
            }
            .givesWay(returnHold, phase: scenePhase) { gaveWay += 1 }
            .onChange(of: count, initial: true) {
                if !empty, !initializedScroll, FollowRule.write(for: .opened, atBottom: true, landing: targetSeq != nil) == .snap {
                    initializedScroll = true
                    Task { @MainActor in
                        await Task.yield()
                        // A thread always opens at its newest row, with no motion (TranscriptLanding).
                        snapToBottom(proxy: proxy)
                        #if DEBUG
                        TestHooks.recordTranscript(sessionId: sessionId, state: scrollState)
                        #endif
                        await uncover()
                    }
                } else { pinTail(proxy: proxy) }
                openFirstGroupForProof(proxy: proxy)
            }
            // Keyed by the target too: a new row named to an open transcript lands again. And by
            // whether rows are held: a row named before the thread's first page has landed is looked
            // for when the page arrives, not in an empty thread.
            .task(id: "\(flags.isLoading)|\(flags.hasRows)|\(flags.isLive)|\(targetSeq ?? -1)|\(landingAsk)") {
                guard !flags.isLoading, flags.hasRows || flags.isLive else { return }
                await land(proxy: proxy)
            }
            // The cover's last word: rows are never unseen longer than a landing on a row may take.
            .task(id: empty) {
                guard !empty, !landed else { return }
                try? await Task.sleep(for: .seconds(LandingCover.rowPatience))
                if !Task.isCancelled, !landed { landed = true }
            }
            .task(id: flags.isLoading) {
                guard TestHooks.scroll, !flags.isLoading, !empty, !scrollRan else { return }
                scrollRan = true
                await scrollProof(proxy: proxy)
            }
            #if DEBUG
            .task(id: TestHooks.drawnRows) {
                guard TestHooks.drawnRows else { return }
                await DrawnRows.shared.run(list: { listScroll.scroll }, window: { listScroll.window }, atBottom: { scrollState.atBottom })
            }
            .task(id: TestHooks.groupGlide == nil ? "" : "\(flags.isLoading)|\(empty)") {
                guard TestHooks.groupGlide != nil, !flags.isLoading, !empty, !scrollRan else { return }
                scrollRan = true
                await groupGlideProof()
            }
            #endif
            // A performance run asked of this thread (the proof's launch, the Diagnostics screen).
            .task(id: PerfSession.shared.taskKey(loading: flags.isLoading, empty: empty)) {
                guard !flags.isLoading, !empty else { return }
                await perfRun()
            }
            .task(id: TestHooks.scrollUp || TestHooks.stream ? "\(flags.isLoading)|\(empty)" : "") {
                guard TestHooks.scrollUp || TestHooks.stream, !flags.isLoading, !empty, !scrollRan else { return }
                scrollRan = true
                if TestHooks.scrollUp { await scrollUpProof() } else { await streamProof() }
            }
        }
    }

    /// The sentinel's and the empty state's room.
    private func rowInsets(_ edge: CGFloat) -> EdgeInsets { EdgeInsets(top: TranscriptMetrics.Gap.line, leading: edge, bottom: TranscriptMetrics.Gap.line, trailing: edge) }
    /// A row's gap above it (0 for the end row, which carries its own inside its fold).
    private func gapInsets(_ top: CGFloat, edge: CGFloat) -> EdgeInsets { EdgeInsets(top: top, leading: edge, bottom: 0, trailing: edge) }

    @State private var initializedScroll = false
    /// The open has landed: its rows show (`LandingCover`).
    @State private var landed = false
    /// The pin the turn's asks coalesce into (plain storage).
    @State private var pins = PinQueue()
    #if DEBUG
    /// The glide proof's current tap.
    @State private var proofTap: ProofGroupTap?
    #endif
    /// The keys of the rows on screen (plain storage: an appear re-renders nothing).
    @State private var onScreen = OnScreenRows()
    @State private var proofScrollView: UIScrollView?
    /// The list's scroll view and the reader's place a restore keeps (plain storage).
    @State private var listScroll = ListScroll()
    /// What the last prefetch pass asked for (`PrefetchLedger`), outside observation.
    @State private var prefetched = PrefetchBox()
    @State private var scrollRan = false
    @State private var recorder: FrameRecorder?
    /// The scrolled-up run's held offsets (DEBUG proof only), outside observation so a sample re-renders nothing.
    @State private var holdBox = HoldBox()
    private var hold: TestHooks.ScrollHold? {
        get { holdBox.hold }
        nonmutating set { holdBox.hold = newValue }
    }
    @State private var proofGroupOpened = false
    #if DEBUG
    /// How many builds the shadow check has seen (plain storage).
    @State private var shadow = ShadowCount()
    #endif
    /// The list's own width, for the measure.
    @State private var listWidth: CGFloat = 0
    /// The reflow's restore run; a new width step cancels and restarts it.
    @State private var reflowTask: Task<Void, Never>?
    /// An `extend` in flight: no reflow runs over it.
    @State private var extending = false

    /// The seq of the row at the top edge for a reader up in the thread; nil at the bottom.
    private var readerRow: Int? {
        guard !scrollState.atBottom, let top = scrollState.topRow, let at = model.index(of: top) else { return nil }
        return model.rows[at].anchorSeq
    }

    /// The rows on screen, by their appear and disappear (no geometry, nothing
    /// per frame); the earliest in list order is the top row, the reflow's
    /// anchor for a reader off the bottom. Never moved while a reflow is open.
    private func noteOnScreen(_ id: TranscriptRowID, _ on: Bool, from start: Int) {
        if on { onScreen.ids.insert(id) } else { onScreen.ids.remove(id) }
        if on { listScroll.clipRows() }
        // A row near the window's top came on screen, or the top is within reach of the screen at the
        // reader's speed: the window grows above while the reader is still screens away.
        if on, reachesTop(id, from: start) { grow() }
        guard !scrollState.reflowHeld else { return }
        // The model knows each row's place: no list of the window's ids is made per row that appears.
        let top = model.topRow(onScreen: onScreen.ids, from: start)
        guard scrollState.topRow != top else { return }
        scrollState.topRow = top
        #if DEBUG
        LayoutProbe.note("topRow", top.map(RowInitLedger.key) ?? "none")
        #endif
    }

    /// Whether the window should grow now that `id` is on screen: the row is
    /// within `lookAhead` rows of the window's top, or the top is within
    /// reach by distance and speed (`TranscriptWindow.reaches`). Read at a
    /// row's appear only, never per frame.
    private func reachesTop(_ id: TranscriptRowID, from start: Int) -> Bool {
        let near = listScroll.reachesTop(at: Self.now)
        if let at = model.index(of: id), TranscriptWindow.reaches(index: at, start: start) { return true }
        return near
    }

    /// A join ended: a growth it held back is asked again, if the reader is still near the window's top.
    private func regrow() {
        guard let top = scrollState.topRow, reachesTop(top, from: model.windowStart(top: windowTop, count: window)) else { return }
        grow()
    }

    /// The window grows by a page of rows the thread already holds, and older
    /// rows are asked for while under a page of held rows would be left
    /// above it (`TranscriptWindow`). It is asked when a row near the
    /// window's top comes on screen, so the join lands screens above the
    /// reader, and runs a turn later: the row that just appeared has taken
    /// its own height by then, so the place held is the one the reader
    /// sees. The rows on screen keep their place by the list's own bounds
    /// (`holdPlace`), and nothing writes the offset. No growth starts while
    /// a join is in flight or past four back to back (`GrowthChain`); the
    /// join's end asks again. A reader at the bottom with nothing moving
    /// grows nothing above them (`SentinelReach`).
    private func grow() {
        guard !listScroll.growthQueued else { return }
        listScroll.growthQueued = true
        Task { @MainActor in
            listScroll.growthQueued = false
            growNow()
        }
    }

    private func growNow() {
        guard landing != .loading, !extending, !listScroll.joining else { return }
        let fills = listScroll.scroll.map { $0.contentSize.height > $0.bounds.height } ?? true
        guard SentinelReach.of(atBottom: scrollState.atBottom, readerMoving: scrollState.readerMoving, contentFills: fills) != .pin else { return }
        let start = model.windowStart(top: windowTop, count: window)
        let shownCount = model.rows.count - start
        var grown = TranscriptWindow.grown(shown: shownCount, above: start)
        if grown > shownCount, grown > window || windowTop != nil, listScroll.chain.grows(at: Self.now) {
            holdPlace()
            resize(grown)
        } else {
            grown = shownCount
        }
        let state = thread.value
        if TranscriptWindow.asksOlder(above: start - (grown - shownCount), moreBefore: state.moreBefore, loading: state.isLoadingOlder) {
            Task { await client.loadOlder(sessionId) }
        }
    }

    /// Rows are about to join above the ones on screen. The row at the top
    /// edge is noted with where it sits in the list, and when the list has
    /// laid the new rows out its bounds move by as far as that row moved on
    /// screen (`WindowJoin`, read inside the list's own layout passes for
    /// the 0.3 s the rows above take to find their heights): the same rows
    /// under the reader's eye, and a fling that goes on, since no offset is set.
    private func holdPlace() {
        guard let anchor = scrollState.topRow, let (_, frame) = frame(of: anchor) else { return }
        listScroll.hold(anchor, top: frame.minY)
    }

    /// Starts the parse of every settled reply in the window and in the page
    /// above it that has none, newest first, so each row draws styled from
    /// its first frame and a reader scrolling back meets rows already parsed.
    /// A pass asks only for a reply that entered that range or changed since the
    /// last one (`PrefetchLedger`), with the hash the fold took of its text, and
    /// the cache lets nothing go until the pass ends (`prefetchPass`).
    private func prefetch(from start: Int) {
        let rows = model.rows[max(0, start - TranscriptWindow.page)...]
        let replies = rows.reversed().lazy.compactMap { row -> TextBlock? in
            guard case .item(let entry) = row, case .assistant(let block) = entry.item else { return nil }
            return block
        }
        let scope = markdownScope
        ThreadCaches.markdown.prefetchPass {
            prefetched.ledger.pass(replies) { block, hash in
                ThreadCaches.markdown.prefetch(scope: scope, seq: block.seq, text: block.text, hash: hash)
            }
        }
    }

    /// The width changed: capture the anchor once (or keep the one a step
    /// already captured), hold `atBottom`, and restore at each delay with
    /// no animation. Nothing runs while a landing or an extend is in flight.
    private func reflow(proxy: ScrollViewProxy) {
        guard landing != .loading, !extending else { return }
        let anchor: TranscriptReflow.Anchor
        if scrollState.reflowHeld, let held = scrollState.reflowAnchor {
            anchor = held
        } else {
            guard let fresh = TranscriptReflow.anchor(atBottom: scrollState.atBottom, topRow: scrollState.topRow) else { return }
            anchor = fresh
            scrollState.reflowAnchor = fresh
            if case .row(let id) = fresh { listScroll.place = place(of: id) }
            #if DEBUG
            TestHooks.recordTranscript(sessionId: sessionId, state: scrollState)
            #endif
        }
        reflowTask?.cancel()
        scrollState.reflowHeld = true
        if let list = listScroll.scroll { ListGlide.still(list) }
        reflowTask = Task { @MainActor in
            var elapsed = 0
            for delay in TranscriptReflow.restoreDelaysMs {
                if delay > elapsed {
                    try? await Task.sleep(for: .milliseconds(delay - elapsed))
                    elapsed = delay
                }
                guard !Task.isCancelled else { return }
                restore(anchor, proxy: proxy)
            }
            scrollState.reflowHeld = false
            reflowTask = nil
            #if DEBUG
            TestHooks.recordTranscript(sessionId: sessionId, state: scrollState)
            #endif
        }
    }

    private func restore(_ anchor: TranscriptReflow.Anchor, proxy: ScrollViewProxy) {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            switch anchor {
            case .end: TranscriptTrace.write("reflow.end", moving: scrollState.readerMoving); proxy.scrollTo(TranscriptAnchor.bottom, anchor: .bottom)
            case .row(let id): TranscriptTrace.write("reflow.row \(id.key)", moving: scrollState.readerMoving); scrollState.offBottomWrite = true; proxy.scrollTo(id, anchor: .top)
            }
        }
        // The row is at the top edge, laid out at the new width: the reader's place inside it.
        if case .row(let id) = anchor, let held = listScroll.place {
            Task { @MainActor in
                await Task.yield()
                settle(id, at: held, rewrapped: true)
            }
        }
    }

    /// The rows as the thread stands now: the model brought up to the client's
    /// state, for a step that runs between two passes of the body.
    private func currentRows() -> [TranscriptRowModel] {
        model.update(thread.value, waits: waitRead, statusOf: waitStatus)
        return model.rows
    }

    /// The row's frame in the list's own layout: where its top sits against
    /// the top edge. The list's item comes from the window the last pass drew
    /// (`ListScroll`), which is what the list holds.
    private func frame(of id: TranscriptRowID) -> (UICollectionView, CGRect)? {
        guard let list = listScroll.scroll as? UICollectionView, list.numberOfSections == 1,
              let item = listScroll.item(of: id, items: list.numberOfItems(inSection: 0)),
              let frame = list.layoutAttributesForItem(at: IndexPath(item: item, section: 0))?.frame else { return nil }
        return (list, frame)
    }

    /// Where the reader is inside the row, read before a restore moves anything.
    private func place(of id: TranscriptRowID) -> TranscriptReflow.Place? {
        guard let (list, frame) = frame(of: id) else { return nil }
        return TranscriptReflow.Place(rowTop: frame.minY, rowHeight: frame.height, edge: list.contentOffset.y + list.adjustedContentInset.top)
    }

    /// Puts the reader back at `place` inside the row, which a scroll to its
    /// top has laid out: the same share of a re-wrapped row above the edge,
    /// else the same points. No motion; a row the layout cannot find stays at its top.
    private func settle(_ id: TranscriptRowID, at place: TranscriptReflow.Place, rewrapped: Bool) {
        guard let (list, frame) = frame(of: id) else { return }
        let inset = list.adjustedContentInset
        let lowest = -inset.top
        let highest = max(lowest, list.contentSize.height + inset.bottom - list.bounds.height)
        let y = min(highest, max(lowest, place.edge(rowTop: frame.minY, rowHeight: frame.height, rewrapped: rewrapped) - inset.top))
        guard abs(y - list.contentOffset.y) > 0.5 else { return }
        TranscriptTrace.write("place \(id.key)", moving: scrollState.readerMoving)
        scrollState.offBottomWrite = true
        list.setContentOffset(CGPoint(x: list.contentOffset.x, y: y), animated: false)
    }

    /// DEBUG only: `TC_TEST_OPEN=group` opens the first group and lands on it, once; `last-group` the last.
    private func openFirstGroupForProof(proxy: ScrollViewProxy) {
        let isGroup: (TranscriptRowModel) -> Bool = { if case .group = $0 { return true } else { return false } }
        guard TestHooks.open == "group" || TestHooks.open == "last-group", !proofGroupOpened, !thread.value.isLoading else { return }
        let rows = model.rows
        guard let first = TestHooks.open == "group" ? rows.first(where: isGroup) : rows.last(where: isGroup) else { return }
        proofGroupOpened = true
        Motion.withoutAnimation { openGroups.insert(first.id) }
        resize(max(window, rows.count))
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(60))
            var transaction = Transaction()
            transaction.disablesAnimations = true
            TranscriptTrace.write("openGroup", moving: scrollState.readerMoving); scrollState.offBottomWrite = true; withTransaction(transaction) { proxy.scrollTo(first.id, anchor: .center) }
        }
    }

    /// Every row in the window, then a 25 s glide to the top and back while
    /// the frames are recorded.
    private func scrollProof(proxy: ScrollViewProxy) async {
        // Load the fixture before timing: hitting the top must not fetch a
        // page and refold while the display link measures the scroll.
        for _ in 0..<100 {
            guard !Task.isCancelled, case let state = thread.value, state.moreBefore,
                  let first = state.rows.first?.seq else { break }
            if state.isLoadingOlder {
                try? await Task.sleep(for: .milliseconds(20))
                continue
            }
            await client.loadOlder(sessionId)
            guard let now = thread.value.rows.first?.seq, now < first else { break }
        }
        guard case let state = thread.value, !state.moreBefore, !state.entries.isEmpty else { return }
        let rows = currentRows()
        resize(rows.count)
        try? await Task.sleep(for: .seconds(2))
        var setup = Transaction()
        setup.disablesAnimations = true
        withTransaction(setup) { proxy.scrollTo(TranscriptAnchor.bottom, anchor: .bottom) }
        try? await Task.sleep(for: .seconds(2))
        guard let proofScrollView else { return }
        let recorder = FrameRecorder()
        self.recorder = recorder
        recorder.start(sourceRows: state.rows.count, items: rows.count, scrollView: proofScrollView)
        // List uses UIKit's fixed-duration scrollTo animation. Drive its
        // native offset continuously for two measured 25-second glides.
        try? await Task.sleep(for: .seconds(52))
        _ = recorder.stop()
        self.recorder = nil
    }

    #if DEBUG
    /// The model's rows held to a whole build, once in sixteen builds (never
    /// in a performance run): the whole build reads a copy of the keys the
    /// model drew under, so the two can differ only where the model left a
    /// row stale. A difference is a `rowsMismatch` note, which fails the
    /// transcript proof.
    private func shadowCheck(_ built: Bool) {
        guard built, !LayoutProbe.off else { return }
        shadow.builds += 1
        guard shadow.builds % 16 == 0 else { return }
        let state = thread.value
        let whole = TranscriptRows.rows(state.entries, turnOpen: state.fold.board.turnOpen, memory: model.memory.copy(), waits: state.fold.waitOutcomes, statusOf: waitStatus)
        guard whole != model.rows else { return }
        let at = zip(whole, model.rows).enumerated().first { $0.element.0 != $0.element.1 }?.offset ?? min(whole.count, model.rows.count)
        LayoutProbe.note("rowsMismatch", "row \(at) of \(model.rows.count) (a whole build has \(whole.count))")
    }
    #endif

    /// A performance run on this transcript (`PerfSession`): the drivers, the
    /// recorder and the report are `PerfRunner`'s. The scroll driver stands
    /// in for the reader's finger, as `dragHoldProof` does.
    private func perfRun() async {
        guard let run = PerfSession.shared.claim(sessionId) else { return }
        let state = scrollState
        let list = listScroll
        let context = PerfContext(client: client, sessionId: sessionId, scroll: { list.scroll }, rowAt: { list.row(at: $0, of: $1) }) { moving in
            state.readerMoving = moving
            if moving { state.offBottomWrite = false }
        }
        PerfSession.shared.finish(await PerfRunner().run(run, context))
    }

    /// DEBUG proof (`TC_TEST_SCROLL_UP`): 700 pt up from the bottom once the
    /// thread has landed, then every offset is held against the one left.
    private func scrollUpProof() async {
        try? await Task.sleep(for: .seconds(2))
        guard let proofScrollView = await proofScroller() else { return }
        let top = -proofScrollView.adjustedContentInset.top
        // The proof stands in for the reader's drag.
        scrollState.offBottomWrite = true
        proofScrollView.setContentOffset(CGPoint(x: proofScrollView.contentOffset.x, y: max(top, proofScrollView.contentOffset.y - 700)), animated: false)
        try? await Task.sleep(for: .milliseconds(500))
        let y = Double(proofScrollView.contentOffset.y)
        let rows = currentRows().count
        #if DEBUG
        LayoutProbe.note("proof", "scrolled-up")
        // The reader's row once up: the fold run holds every later stop to it.
        TestHooks.recordTranscript(sessionId: sessionId, state: scrollState)
        #endif
        hold = TestHooks.ScrollHold(startOffset: y, minOffset: y, maxOffset: y, samples: 0, rowsAtStart: rows, rows: rows,
                                    seqAtStart: thread.value.fold.lastSeq, seq: thread.value.fold.lastSeq, atBottom: scrollState.atBottom)
        noteHold(nil)
    }

    #if DEBUG
    /// The glide proof (`TestHooks.groupGlide`): a tool group on screen (the
    /// lowest at the bottom, the highest up reading) tapped open and shut
    /// three times through the line's own path,
    /// the list's offset and content height sampled every 8 ms for 0.9 s after
    /// each tap; Documents/group-glide.json.
    private func groupGlideProof() async {
        try? await Task.sleep(for: .seconds(2))
        guard let scroll = await proofScroller() else { return }
        if TestHooks.groupGlide == "up" {
            // The proof stands in for the reader's drag.
            scrollState.offBottomWrite = true
            scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: max(-scroll.adjustedContentInset.top, scroll.contentOffset.y - 700)), animated: false)
            try? await Task.sleep(for: .milliseconds(800))
        }
        let rows = currentRows()
        // At the bottom the lowest group, so the follow shows; up reading the
        // highest, so the rows sliding under it are on screen and not behind the dock.
        let multiStep = { (row: TranscriptRowModel) -> Bool in
            guard onScreen.ids.contains(row.id), case .group(let group) = row else { return false }
            return !group.lone
        }
        let target = TestHooks.groupGlide == "up" ? rows.first(where: multiStep) : rows.last(where: multiStep)
        guard let target, case .group(let group) = target else {
            LayoutProbe.note("proof", "no-group-on-screen")
            return
        }
        // The taps start here: the check counts no jumpUp before (the proof's own 700 pt above).
        LayoutProbe.note("proof", "glide-taps")
        var phases: [[String: Any]] = []
        for index in 0..<6 {
            let started = Date()
            let atBottom = scrollState.atBottom
            let before = [Double(scroll.contentOffset.y), Double(scroll.contentSize.height)]
            proofTap = ProofGroupTap(key: group.key, tick: index + 1)
            var samples: [[Double]] = []
            // What is on screen: the presentation bounds and each visible cell's presentation frame (item, top, height).
            var shown: [[String: Any]] = []
            while Date().timeIntervalSince(started) < 0.9 {
                let t = Date().timeIntervalSince(started)
                samples.append([t, Double(scroll.contentOffset.y), Double(scroll.contentSize.height)])
                shown.append(Self.onScreen(scroll, at: t))
                try? await Task.sleep(for: .milliseconds(8))
            }
            phases.append(["opening": index % 2 == 0, "atBottom": atBottom, "before": before, "samples": samples, "shown": shown])
            try? await Task.sleep(for: .milliseconds(600))
        }
        let report: [String: Any] = ["mode": TestHooks.groupGlide ?? "", "group": group.key, "phases": phases]
        if let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
           let data = try? JSONSerialization.data(withJSONObject: report) {
            try? data.write(to: documents.appending(path: "group-glide.json"), options: .atomic)
        }
        LayoutProbe.note("proof", "group-glide")
    }

    /// The glide proof's frame of what is drawn: the scroll view's presentation
    /// offset and, per visible cell, its item and its presentation top and
    /// height on screen (the model values jump to the end of an animation).
    private static func onScreen(_ scroll: UIScrollView, at t: Double) -> [String: Any] {
        let offset = Double(scroll.layer.presentation()?.bounds.origin.y ?? scroll.contentOffset.y)
        var cells: [[Double]] = []
        if let list = scroll as? UICollectionView {
            for cell in list.visibleCells {
                guard let item = list.indexPath(for: cell)?.item else { continue }
                let frame = (cell.layer.presentation() ?? cell.layer).frame
                cells.append([Double(item), Double(frame.minY) - offset, Double(frame.height)])
            }
            // A row leaving the screen is drawn by its still image while it glides out.
            for still in list.subviews where still.accessibilityIdentifier == ListGlide.stillID {
                let frame = (still.layer.presentation() ?? still.layer).frame
                cells.append([Double(still.tag), Double(frame.minY) - offset, Double(frame.height)])
            }
        }
        return ["t": t, "offset": offset, "height": Double(scroll.bounds.height), "cells": cells]
    }
    #endif

    /// The list's scroll view once the probe has found it (10 s at most); the proof notes a miss.
    private func proofScroller() async -> UIScrollView? {
        for _ in 0..<100 {
            if let proofScrollView { return proofScrollView }
            try? await Task.sleep(for: .milliseconds(100))
        }
        #if DEBUG
        LayoutProbe.note("proof", "no-scroll-view")
        #endif
        return nil
    }

    /// A content offset (or, with nil, a change of rows) during the scrolled-up run.
    private func noteHold(_ y: CGFloat?) {
        guard var next = hold else { return }
        if let y {
            next.samples += 1
            next.minOffset = min(next.minOffset, Double(y))
            next.maxOffset = max(next.maxOffset, Double(y))
        }
        next.rows = model.rows.count
        next.seq = thread.value.fold.lastSeq
        next.atBottom = scrollState.atBottom
        hold = next
        TestHooks.recordScrollHold(next)
    }

    /// DEBUG proof (`TC_TEST_STREAM`): frames recorded with the reader pinned
    /// at the bottom while the proof's `POST /stream` plays into the thread.
    private func streamProof() async {
        try? await Task.sleep(for: .seconds(2))
        guard let proofScrollView = await proofScroller() else { return }
        #if DEBUG
        LayoutProbe.note("proof", "stream-recording")
        #endif
        let recorder = FrameRecorder()
        self.recorder = recorder
        let state = scrollState
        let thread = thread
        // The model's state as it is at each call. Rows, partials included, show the stream landing.
        recorder.start(sourceRows: thread.value.rows.count, items: model.rows.count,
                       scrollView: proofScrollView, driver: .stream(pinned: { state.atBottom }, seq: { thread.value.rows.count }))
        if TestHooks.streamDrag {
            try? await Task.sleep(for: .seconds(4))
            await dragHoldProof(proofScrollView)
            try? await Task.sleep(for: .seconds(max(0, TestHooks.streamSeconds - 9)))
        } else {
            try? await Task.sleep(for: .seconds(TestHooks.streamSeconds))
        }
        _ = recorder.stop()
        self.recorder = nil
    }

    /// DEBUG proof (`TC_TEST_STREAM_DRAG`): a finger stands in for a slow
    /// drag 40 pt up mid-stream, inside the bottom's 64 pt slack, and holds
    /// 3 s while the reply keeps streaming. Every offset of the hold is kept
    /// against the one the drag left, and the pins that ran are counted:
    /// nothing may pull the reader back while the finger is down.
    private func dragHoldProof(_ scroll: UIScrollView) async {
        let state = scrollState
        state.readerMoving = true
        for _ in 0..<20 {
            scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: scroll.contentOffset.y - 2), animated: false)
            try? await Task.sleep(for: .milliseconds(50))
        }
        let held = scroll.contentOffset.y
        let pinsBefore = pins.ran
        var low = held, high = held, samples = 0
        let rowsBefore = thread.value.rows.count
        for _ in 0..<180 {
            try? await Task.sleep(for: .milliseconds(16))
            low = min(low, scroll.contentOffset.y)
            high = max(high, scroll.contentOffset.y)
            samples += 1
        }
        let tenths = { (y: CGFloat) in Int((y * 10).rounded()) }
        TestHooks.recordDragHold(["held": tenths(held), "min": tenths(low), "max": tenths(high), "samples": samples,
                                  "pins": pins.ran - pinsBefore, "rowsLanded": thread.value.rows.count - rowsBefore,
                                  "atBottom": state.atBottom ? 1 : 0])
        // The finger lifts inside the slack: the reader is at the bottom again, and the next step pins.
        state.readerMoving = false
    }

    /// The window holds the newest `count` rows from here on.
    private func resize(_ count: Int) {
        window = count
        windowTop = nil
    }

    /// The bottom, at once and with no motion: the window back to one page
    /// (the rows above are dropped, not scrolled past) and the reader pinned
    /// there as if they had never scrolled up.
    private func snapToBottom(proxy: ScrollViewProxy) {
        Motion.withoutAnimation {
            resize(Self.page)
            scrollState.atBottom = true
        }
        var transaction = Transaction()
        transaction.disablesAnimations = true
        TranscriptTrace.write("snapToBottom window=\(window)", moving: scrollState.readerMoving); scrollState.offBottomWrite = false; withTransaction(transaction) { proxy.scrollTo(TranscriptAnchor.bottom, anchor: .bottom) }
    }

    /// An agent's session status wherever it lives: a wait whose body the
    /// host left behind reads its agents by this (`WaitSteps.resolved`).
    private var agentStatus: (String) -> String? {
        { [client, app] id in agentSession(id, home: client, registry: app.registry)?.session.status.rawValue }
    }

    /// What the rows read an agent's status through: the map `watchWaits`
    /// keeps, and the sessions themselves only for an agent it has not
    /// read yet (the first pass, a wait that just returned).
    private var waitStatus: (String) -> String? {
        { [waitRead, agentStatus] id in waitRead.status(id, unread: agentStatus) }
    }

    /// Keeps `waitRead` to the statuses of `ids` (the agents the omitted
    /// waits still need), read outside the body: it is written only when a
    /// named agent's status moves, so no other meta push re-runs the body.
    /// With no such agent nothing is read at all.
    private func watchWaits(_ ids: Set<String>) async {
        let status = agentStatus
        while !Task.isCancelled {
            let (changed, signal) = AsyncStream<Void>.makeStream()
            let next = ids.isEmpty ? WaitStatuses() : withObservationTracking {
                WaitStatuses.read(ids, statusOf: status)
            } onChange: {
                signal.yield()
                signal.finish()
            }
            if next != waitRead { waitRead = next }
            if ids.isEmpty { return }
            for await _ in changed { break }
        }
    }

    /// Pin on data changes, not on scroll geometry changes. Replacing the
    /// scroll view's size anchor at an edge forces a full layout pass, so
    /// the asks of one main-queue turn (each reveal step, each push, each
    /// change in the row count) coalesce into one pin on the next turn
    /// (`PinQueue`), and that pin scrolls only when the list is not at its
    /// end already: content that grew under a followed reader was pinned
    /// inside the pass that grew it (`ListScroll.pinEnd`), so the scroll
    /// here is the first open's, a jump's and the fallback's. Never while
    /// the reader's finger is down or the list still decelerates (`FollowRule`).
    private func pinTail(proxy: ScrollViewProxy) {
        guard followsTail(), pins.ask() else { return }
        Task { @MainActor in
            await Task.yield()
            pins.run({ followsTail() }) {
                // The list kept its own bottom as its content grew (`ListScroll.pinEnd`): nothing to write, no second layout.
                guard !listScroll.atEnd else { return }
                var transaction = Transaction()
                transaction.disablesAnimations = true
                TranscriptTrace.write("pinTail", moving: scrollState.readerMoving); withTransaction(transaction) { proxy.scrollTo(TranscriptAnchor.bottom, anchor: .bottom) }
            }
        }
    }

    /// Whether rows changing pin the bottom now (`FollowRule`): asked by a pin, and by the list inside its own layout pass.
    /// A hand's glide holds a pin back, since `scrollTo` would throw the rows; the list's own pass goes on (`inPass`):
    /// it moves the end the glide is on its way to, and a reply that grew meanwhile ran under the composer.
    private func followsTail(inPass: Bool = false) -> Bool {
        FollowRule.write(for: .rowsChanged, atBottom: scrollState.atBottom, landing: landing == .loading,
                         reflowHeld: scrollState.reflowHeld, readerMoving: scrollState.readerMoving,
                         gliding: !inPass && scrollState.glide.active(at: TranscriptView.now)) == .pin
    }

    /// Shows an opened transcript once it rests at its bottom, with no
    /// motion: read each frame until the list is within two points of its
    /// end, 0.8 s at most (`LandingCover`).
    private func uncover() async {
        let began = Self.now
        while !landed, !LandingCover.landed(gap: listScroll.gap, waited: Self.now - began) {
            try? await Task.sleep(for: .milliseconds(16))
        }
        if !landed { Motion.withoutAnimation { landed = true } }
    }

    /// A person's tap that resizes its row in place (a tool group opening
    /// or folding), the desktop's height glide: the row's height and the
    /// rows under it move on the layout spring as one motion, nothing above
    /// moves, and a reader at the bottom is followed on that same spring.
    /// UIKit runs it (`ListGlide`: a `List` animates no cell frame from a
    /// SwiftUI transaction). Pins and the bottom's verdict wait while it
    /// glides (`HandGlide`); its end asks for one pin. Reduced motion
    /// changes it at once and pins.
    private func handResize(proxy: ScrollViewProxy, _ change: () -> Void) {
        let write = FollowRule.write(for: .handResize, atBottom: scrollState.atBottom, landing: landing == .loading,
                                     reflowHeld: scrollState.reflowHeld, readerMoving: scrollState.readerMoving)
        if reduceMotion {
            Motion.withoutAnimation { change() }
            pinTail(proxy: proxy)
            return
        }
        scrollState.glide.begin(at: Self.now)
        TranscriptTrace.write("handResize")
        if let list = listScroll.scroll {
            listScroll.runGlide(list, follow: write == .glide, change: change)
        } else {
            withAnimation(Motion.layout) { change() }
        }
        let wait = scrollState.glide.remaining(at: Self.now)
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(wait))
            guard !scrollState.glide.active(at: Self.now) else { return }
            pinTail(proxy: proxy)
        }
    }

    static var now: Double { Date().timeIntervalSinceReferenceDate }

    /// Opens on the asked row once it is in the loaded rows: the window
    /// widens to hold it, a group holding it is opened first (no animation),
    /// and the row lands centred.
    private func land(proxy: ScrollViewProxy) async {
        guard let targetSeq else { return }
        // The rows show when the landing is over, on the row or missed (`LandingCover`).
        defer { if !landed, !Task.isCancelled { Motion.withoutAnimation { landed = true } } }
        landing = .loading
        guard let seq = await client.reveal(sessionId, seq: targetSeq),
              case let rows = currentRows(),
              let id = model.rowID(containing: seq),
              let index = model.index(of: id) else {
            if !Task.isCancelled {
                landing = .missed
                TestHooks.recordNavigation(target: targetSeq, item: nil, oldest: thread.value.rows.first?.seq)
                try? await Task.sleep(for: SearchLanding.missedHold)
                if landing == .missed { landing = nil }
            }
            return
        }
        guard !Task.isCancelled else { return }
        landing = nil
        TestHooks.recordNavigation(target: targetSeq, item: seq, oldest: thread.value.rows.first?.seq)
        resize(max(window, rows.count - index + 8))
        if case .group = rows[index] { Motion.withoutAnimation { openGroups.insert(id) } }
        try? await Task.sleep(for: .milliseconds(60))
        guard !Task.isCancelled else { return }
        var transaction = Transaction()
        transaction.disablesAnimations = true
        TranscriptTrace.write("land \(id.key)", moving: scrollState.readerMoving); scrollState.offBottomWrite = true; withTransaction(transaction) { proxy.scrollTo(id, anchor: .center) }
        #if DEBUG
        TestHooks.recordTranscript(sessionId: sessionId, state: scrollState)
        #endif
    }

    /// One page back: rows already held, then older ones from the cache or
    /// the host. The row that was at the top stays where it is: it is found
    /// again by the seq it showed, since an older chip joining a group at
    /// the top changes that group's id.
    private func extend(proxy: ScrollViewProxy, shown: [TranscriptRowModel]) async {
        guard let top = shown.first else { return }
        let fills = listScroll.scroll.map { $0.contentSize.height > $0.bounds.height } ?? true
        let reach = SentinelReach.of(atBottom: scrollState.atBottom, readerMoving: scrollState.readerMoving, contentFills: fills)
        // At the bottom with nothing moving the list threw its offset: pin, and grow nothing above the reader.
        if reach == .pin {
            TranscriptTrace.write("sentinel pinned")
            pinTail(proxy: proxy)
            return
        }
        let deliberate = reach == .page
        // Under a moving reader nothing writes the offset: the rows on screen
        // keep their place by the list's bounds (`holdPlace`), and the fling goes on.
        // Read again after every wait: a reader who takes the list while the page loads is a moving reader.
        var moving = scrollState.readerMoving
        // Where the reader is against the window's first row, before the page joins above it.
        let held = deliberate && !moving ? place(of: top.id) : nil
        if deliberate, moving { holdPlace() }
        extending = true
        defer { extending = false }
        let anchorSeq = top.anchorSeq
        if model.rows.count > shown.count {
            resize(shown.count + Self.page)
        } else {
            await client.loadOlder(sessionId)
            // The reader took the list during the load: the page joins by the bounds, as under any moving reader.
            if deliberate, !moving, scrollState.readerMoving {
                moving = true
                holdPlace()
            }
            resize(shown.count + olderPage)
        }
        var anchor = top.id
        if case .group = top, let anchorSeq, case _ = currentRows(), let found = model.rowID(containing: anchorSeq) {
            anchor = found
        }
        try? await Task.sleep(for: .milliseconds(16))
        guard deliberate else {
            TranscriptTrace.write("extend kept bottom")
            pinTail(proxy: proxy)
            return
        }
        moving = moving || scrollState.readerMoving
        guard !moving else {
            TranscriptTrace.write("extend held")
            return
        }
        var transaction = Transaction()
        transaction.disablesAnimations = true
        TranscriptTrace.write("extend \(anchor.key)", moving: scrollState.readerMoving); scrollState.offBottomWrite = true; withTransaction(transaction) { proxy.scrollTo(anchor, anchor: .top) }
        if let held {
            await Task.yield()
            // A finger that came down in that turn keeps the list: no offset is set under it.
            guard !scrollState.readerMoving else {
                TranscriptTrace.write("extend held")
                return
            }
            settle(anchor, at: held, rewrapped: false)
        }
    }
}

/// The list's scroll view, found once, and what is done inside its own
/// passes with nothing per frame: the reader's place a reflow keeps, a page
/// joining above (`WindowJoin`), the bottom kept as the content grows
/// (`FollowRule.bottomOffset`), and the reader's drag (it ends a glide, and
/// 16 pt of it toward older rows puts the keyboard away). With the keyboard
/// up a list shorter than the screen still takes that drag, and a tap on its
/// words or empty space puts the keyboard away as iMessage's does. Plain
/// storage, outside observation.
@MainActor
final class ListScroll: NSObject, UIGestureRecognizerDelegate {
    weak var scroll: UIScrollView? {
        didSet {
            guard scroll !== oldValue else { return }
            oldValue?.panGestureRecognizer.removeTarget(self, action: #selector(panned(_:)))
            scroll?.panGestureRecognizer.addTarget(self, action: #selector(panned(_:)))
            oldValue?.removeGestureRecognizer(awayTap)
            scroll?.addGestureRecognizer(awayTap)
            keyboardMoved()
            // The list's content size moves inside its layout pass: a held place is put back there, and the bottom kept.
            sizeWatch = scroll?.observe(\.contentSize) { [weak self] _, _ in
                MainActor.assumeIsolated { self?.laidOut() }
            }
        }
    }
    var place: TranscriptReflow.Place?
    /// The reader's place and motion as the view keeps them; a touch ends a glide in it.
    weak var state: TranscriptScrollState?
    /// Whether the transcript follows its newest row now (the view's rule, `FollowRule`).
    var follows: () -> Bool = { false }
    /// A width change is open for a reader at the end: the end is theirs whichever way the content moves.
    var reflowsToEnd: () -> Bool = { false }
    /// A join ended: a growth it held back is asked again.
    var joined: () -> Void = {}
    /// A hand's resize gliding (`ListGlide`), kept so the reader's touch can end it.
    private var glide: UIViewPropertyAnimator?
    /// The rows the glide began with: once they change, the spring's frames are no longer the list's.
    private var glided: [TranscriptRowID] = []
    /// Growths back to back (`GrowthChain`), and one waiting for the turn after a row's appear.
    var chain = GrowthChain()
    var growthQueued = false
    private var sizeWatch: NSKeyValueObservation?
    /// A join in flight: the row at the top edge, how many rows the window showed then, and its readings.
    private var join: (anchor: TranscriptRowID, shown: Int, readings: WindowJoin)?
    private var wakeWatched = false
    private var speed = ScrollSpeed()
    private var keyboardUp = false
    private var keyboardDismissed = false
    /// A tap on the list with the keyboard up: beside every other touch, taking none of them.
    private lazy var awayTap: UITapGestureRecognizer = {
        let tap = UITapGestureRecognizer(target: self, action: #selector(tappedAway))
        tap.cancelsTouchesInView = false
        tap.delaysTouchesBegan = false
        tap.delaysTouchesEnded = false
        tap.isEnabled = false
        tap.delegate = self
        return tap
    }()

    override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardShown), name: UIResponder.keyboardWillShowNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardHidden), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    @objc private func keyboardShown() {
        keyboardUp = true
        keyboardMoved()
    }

    @objc private func keyboardHidden() {
        keyboardUp = false
        keyboardMoved()
    }

    /// With the keyboard up the list bounces whatever its length, so a thread of a few rows still takes the drag
    /// that puts the keyboard away (`.basedOnSize` gave it none, and the keyboard stayed); with it down, back to
    /// the list's own rule. The tap that puts it away listens only while it is up.
    private func keyboardMoved() {
        guard let scroll else { return }
        if scroll.alwaysBounceVertical != keyboardUp { scroll.alwaysBounceVertical = keyboardUp }
        awayTap.isEnabled = keyboardUp
    }

    @objc private func tappedAway() {
        guard keyboardUp else { return }
        scroll?.window?.endEditing(true)
    }

    /// A tap on a control, a field, a text view's words (its links and selection) or a bar is that thing's own.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var view = touch.view
        while let current = view, current !== scroll {
            if current is UIControl || current is UITextView || current is UITextField || current is UINavigationBar || current is UIToolbar { return false }
            view = current.superview
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }

    /// The reader's drag. Its start ends a glide under way; 16 pt of it
    /// toward older rows with the keyboard up puts the keyboard away, once
    /// a drag (`KeyboardDrag`). The list's own recognizer calls this beside
    /// its scroll: nothing here takes the touch or moves the list.
    @objc private func panned(_ pan: UIPanGestureRecognizer) {
        switch pan.state {
        case .began:
            keyboardDismissed = false
            touched()
        case .changed:
            guard KeyboardDrag.dismisses(translation: Double(pan.translation(in: pan.view).y), keyboardUp: keyboardUp, dismissed: keyboardDismissed) else { return }
            keyboardDismissed = true
            scroll?.window?.endEditing(true)
        default: break
        }
    }

    /// The reader took the list, or the app leaves: a glide under way ends at once (`ListGlide.stop`), and the follow rule hears it is over.
    func touched() {
        guard let animator = glide else { return }
        glide = nil
        ListGlide.stop(animator)
        state?.glide.end()
    }

    /// Runs a hand's resize as one glide. Rows that joined in the same update end it before it is seen.
    func runGlide(_ list: UIScrollView, follow: Bool, change: () -> Void) {
        glided = shown.map(\.id)
        glide = ListGlide.run(list, follow: follow, change: change)
        rowsMoved()
    }

    /// Rows joined or left under a glide: a new row stands in its place at once while the ones round it are still on
    /// their way, so they were drawn over each other. The glide is over, and every row is where the list has it.
    private func rowsMoved() {
        guard glide != nil, let scroll, shown.map(\.id) != glided else { return }
        glide = nil
        ListGlide.cut(scroll)
        state?.glide.end()
    }

    /// The list's width has changed since its first rows were drawn: from then on their heights are checked (`remeasure`).
    var rewrapped = false
    private var remeasuring = false

    /// Gives every row on screen the height it asks for, on the next turn. After a change of width a `List` measures a
    /// row again only when the row's height at its OLD width changes: on a Duo folded after its thread was opened, a
    /// reply that streamed stood one to three lines short for up to two seconds, its last words cut. The heights go
    /// in by the road the list's own measuring takes. A list that kept its width (every phone held one way) does nothing.
    func remeasure() {
        guard rewrapped, !remeasuring else { return }
        remeasuring = true
        Task { @MainActor in
            remeasuring = false
            guard let list = scroll as? UICollectionView else { return }
            let layout = list.collectionViewLayout
            UIView.performWithoutAnimation {
                var stale = false
                for cell in list.visibleCells {
                    guard let path = list.indexPath(for: cell), let held = list.layoutAttributesForItem(at: path),
                          let own = held.copy() as? UICollectionViewLayoutAttributes else { continue }
                    let asked = cell.preferredLayoutAttributesFitting(own)
                    guard abs(asked.size.height - held.size.height) > 0.5,
                          layout.shouldInvalidateLayout(forPreferredLayoutAttributes: asked, withOriginalAttributes: held) else { continue }
                    layout.invalidateLayout(with: layout.invalidationContext(forPreferredLayoutAttributes: asked, withOriginalAttributes: held))
                    stale = true
                }
                if stale { list.layoutIfNeeded() }
            }
        }
    }

    /// A join is in flight: the window grows no further until it has landed.
    var joining: Bool { join != nil }

    /// Rows are about to join above `anchor`, which sits at `top` in the list's layout.
    func hold(_ anchor: TranscriptRowID, top: CGFloat) {
        guard join == nil, let scroll else { return }
        join = (anchor, shown.count, WindowJoin(top: Double(top), offset: Double(scroll.bounds.origin.y), at: TranscriptView.now))
        watchWake()
    }

    /// The list laid out (its content size moved). A join in flight reads
    /// the anchor row and moves the bounds by what keeps it where it was on
    /// screen, in the same pass, with no offset set: a deceleration under
    /// way goes on. Else, for a reader the transcript follows, the bounds go
    /// to the content's new end in this same pass, so no second layout is
    /// asked for a turn later.
    private func laidOut() {
        guard let scroll else { return }
        clipRows()
        rowsMoved()
        // The system turns and folds the screen inside an animation, and the list's pass runs in it.
        if state?.reflowHeld == true { ListGlide.still(scroll) }
        guard var held = join else {
            pinEnd(scroll)
            return
        }
        let list = scroll as? UICollectionView
        let grown = shown.count > held.shown
        var top: Double?
        if grown, let list, list.numberOfSections == 1, let item = item(of: held.anchor, items: list.numberOfItems(inSection: 0)),
           let frame = list.layoutAttributesForItem(at: IndexPath(item: item, section: 0))?.frame {
            top = Double(frame.minY)
        }
        // A glide the app drives (the perf run's ScrollDriver) moves the list with UIKit's flags all false: the reader's motion counts too.
        let moving = scroll.isTracking || scroll.isDragging || scroll.isDecelerating || (state?.readerMoving ?? false)
        let pass = held.readings.laidOut(top: top, offset: Double(scroll.bounds.origin.y), grown: grown, moving: moving, at: TranscriptView.now)
        join = pass.over ? nil : held
        if let shift = pass.shift {
            var bounds = scroll.bounds
            bounds.origin.y += CGFloat(shift)
            scroll.bounds = bounds
            speed.shifted(by: shift)
        }
        if pass.over { joined() } else { watchWake() }
    }

    /// The second guard: no row draws past its cell. A card that closes on its own animation gives its cell the new
    /// height at once while what it drops still fades, and it stood over the rows under it. A cell that keeps a wrong
    /// height is a fault this hides, so the replies proof reads heights under it (`DrawnRows.want`). Cells are reused:
    /// each is told once.
    func clipRows() {
        for case let cell as UICollectionViewCell in scroll?.subviews ?? [] where !cell.clipsToBounds { cell.clipsToBounds = true }
    }

    /// The content's end at the list's bottom edge, for a reader at the
    /// bottom with no finger on the list and nothing decelerating
    /// (`FollowRule.passOffset`: which way it may go). The bounds are
    /// written, never `setContentOffset`: the pass under way lays the rows
    /// out at the new origin.
    private func pinEnd(_ scroll: UIScrollView) {
        let reflowing = reflowsToEnd()
        guard !scroll.isTracking, !scroll.isDragging, !scroll.isDecelerating, reflowing || follows() else { return }
        let inset = scroll.adjustedContentInset
        guard let y = FollowRule.passOffset(contentHeight: Double(scroll.contentSize.height), viewHeight: Double(scroll.bounds.height),
                                            insetTop: Double(inset.top), insetBottom: Double(inset.bottom), offset: Double(scroll.bounds.origin.y), reflowing: reflowing) else { return }
        TranscriptTrace.write("pinSize", moving: false)
        var bounds = scroll.bounds
        bounds.origin.y = CGFloat(y)
        scroll.bounds = bounds
    }

    /// How far the list's bottom edge is from its content's end; nil with no list. Zero is the bottom.
    var gap: Double? {
        guard let scroll else { return nil }
        let inset = scroll.adjustedContentInset
        let end = max(-inset.top, scroll.contentSize.height + inset.bottom - scroll.bounds.height)
        return Double(end - scroll.bounds.origin.y)
    }

    /// The list rests at its content's end: a pin has nothing to write.
    var atEnd: Bool { gap.map { abs($0) <= 0.5 } ?? false }

    /// Whether the window's top is within reach of the screen's top edge
    /// (`TranscriptWindow.reaches(distance:viewport:speed:)`), read as a
    /// row comes on screen; each read is a sample of the reader's speed.
    func reachesTop(at now: Double) -> Bool {
        guard let scroll else { return false }
        let offset = Double(scroll.bounds.origin.y)
        speed.note(offset: offset, at: now)
        return TranscriptWindow.reaches(distance: offset + Double(scroll.adjustedContentInset.top), viewport: Double(scroll.bounds.height), speed: speed.pointsPerSecond)
    }

    /// One wake of the run loop after a reading: from then on the offset may hold a step of the reader's fling (`WindowJoin.fresh`).
    private func watchWake() {
        guard !wakeWatched else { return }
        wakeWatched = true
        let observer = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.afterWaiting.rawValue, false, 0) { [weak self] _, _ in
            MainActor.assumeIsolated {
                self?.wakeWatched = false
                self?.join?.readings.turnEnded()
            }
        }
        CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
    }

    /// The window as the last body pass drew it, and the rows above it (the sentinel, the empty state).
    private var shown: [TranscriptRowModel] = []
    private var lead = 0

    #if DEBUG
    /// The same, for the drawn-rows proof.
    var window: (rows: [TranscriptRowModel], lead: Int) { (shown, lead) }
    #endif

    /// The list's item for a row of that window (`TranscriptReflow.item`): nil while the list holds another count.
    func item(of id: TranscriptRowID, items: Int) -> Int? {
        guard items == lead + shown.count + 1, let at = shown.firstIndex(where: { $0.id == id }) else { return nil }
        return lead + at
    }

    func note(window shown: [TranscriptRowModel], lead: Int) {
        self.shown = shown
        self.lead = lead
    }

    /// The row a list item draws; nil while the list holds another count than the window (`TranscriptReflow.item`).
    func row(at item: Int, of items: Int) -> TranscriptRowID? {
        guard items == lead + shown.count + 1, item >= lead, item - lead < shown.count else { return nil }
        return shown[item - lead].id
    }
}

/// The prefetch ledger, held outside observation: a pass writes it and no body reads it.
final class PrefetchBox {
    var ledger = PrefetchLedger()
}

extension View {
    /// Lets `hold` go once iOS's picture of the app is gone (`PictureClock`), and runs `then` to draw again. Covered and
    /// uncovered again meanwhile, the count goes on: only leaving the screen starts it anew.
    func givesWay<Marks>(_ hold: ReturnHold<Marks>, phase: ScenePhase, then: @escaping () -> Void) -> some View {
        task(id: phase == .background) {
            guard phase != .background, hold.holding else { return }
            let frames = ScreenFrames()
            defer { frames.stop() }
            var clock = PictureClock()
            for await now in frames.times {
                if clock.frame(at: now) { break }
            }
            guard !Task.isCancelled else { return }
            hold.giveWay()
            then()
        }
    }
}

/// The app's frames as they are drawn: none come while it is off the screen.
@MainActor
private final class ScreenFrames: NSObject {
    let times: AsyncStream<Double>
    private let drawn: AsyncStream<Double>.Continuation
    private var link: CADisplayLink?

    override init() {
        (times, drawn) = AsyncStream.makeStream(of: Double.self)
        super.init()
        link = CADisplayLink(target: self, selector: #selector(frame))
        link?.add(to: .main, forMode: .common)
    }

    /// The link holds its target: whoever starts the frames ends them.
    func stop() {
        link?.invalidate()
        drawn.finish()
    }

    @objc private func frame() { drawn.yield(CACurrentMediaTime()) }
}

/// What a pass reads of the thread: held together while the app is away (`ReturnHold`).
private struct Marks {
    var content: ThreadModel.Content
    var flags: ThreadModel.Flags
    var pages: Int
}

/// The window's rows as an update sees them: a change of any is rows joining, leaving or growing.
private struct RowsMoved: Equatable {
    var top: TranscriptRowID?
    var last: TranscriptRowID?
    var count: Int
    var seq: Int
}

/// What a prefetch pass follows from: the window's first row and length, and the newest settled reply in it.
private struct PrefetchKey: Equatable {
    var top: TranscriptRowID?
    var count: Int
    var settled: Int?
}

/// The rows on screen, kept outside observation.
final class OnScreenRows {
    var ids: Set<TranscriptRowID> = []
}

/// Plain storage for the scrolled-up proof's samples.
final class HoldBox {
    var hold: TestHooks.ScrollHold?
}

#if DEBUG
final class ShadowCount {
    var builds = 0
}
#endif

/// Whether the reader is at the bottom. Only the jump pill reads it in a
/// body; a group row reads it once, inside the change that settles it, to
/// decide whether its close may move content. Reaching an edge must not
/// rebuild the scroll view and its lazy layout.
@MainActor @Observable
final class TranscriptScrollState {
    var atBottom = true
    /// The row at the top edge: the earliest row on screen (`noteOnScreen`); read by the reflow and the trace, never in a
    /// body, so no write of it is tracked.
    @ObservationIgnored var topRow: TranscriptRowID?
    /// A reflow is open: `atBottom` holds its captured value.
    var reflowHeld = false
    /// The reader's finger is on the list or it is still decelerating from one.
    @ObservationIgnored var readerMoving = false
    /// A person's tap resizing a row glides until this ends (`HandGlide`).
    @ObservationIgnored var glide = HandGlide()
    /// The view scrolled to a row away from the bottom on purpose (a landing,
    /// a page above, a reflow's row); cleared by the reader's scroll or a write to the bottom.
    @ObservationIgnored var offBottomWrite = false
    /// The anchor the last reflow restored (the proof reads it, never a body).
    @ObservationIgnored var reflowAnchor: TranscriptReflow.Anchor?
}

/// Only this control reads the position flag in its body. The pill rises in
/// and sinks out on `Motion.jump` (`fast`, 4 pt of travel; a fade under
/// reduced motion).
private struct TranscriptScrollControls: View {
    let state: TranscriptScrollState
    let jump: () -> Void

    var body: some View {
        VStack {
            if !state.atBottom {
                JumpPill(jump: jump)
                    .jumpTransition()
            }
        }
        .padding(.bottom, 12)
        .animation(Motion.jump, value: state.atBottom)
    }
}

enum TranscriptAnchor: Hashable {
    case bottom
}

/// The line above the oldest row shown: it asks for the page above when it comes on screen, and `again` when `asks`
/// moves, since a thread that opens from its cache asks before it is live, and one page may not fill the screen.
private struct TopSentinel: View {
    let loading: Bool
    let asks: String
    let reach: () async -> Void
    let again: () async -> Void

    var body: some View {
        HStack {
            Spacer()
            ProgressView()
                .controlSize(.small)
                .opacity(loading ? 1 : 0)
            Spacer()
        }
        .frame(height: 24)
        .onAppear { Task { await reach() } }
        .onChange(of: asks) { Task { await again() } }
    }
}

private struct EmptyTranscript: View {
    let loading: Bool
    let gone: String?

    var body: some View {
        HStack {
            Spacer()
            if loading {
                ProgressView()
            } else if let gone {
                Text(gone)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            } else {
                EmptyState("No Messages Yet", icon: .bubbleLeftAndBubbleRight)
            }
            Spacer()
        }
        .padding(.top, 40)
    }
}

/// The one floating control in the transcript: a glass capsule (36 pt, its
/// hit area 44) over the rows, the arrow 2 pt closer to its edge than the
/// text is to the other, so the pair reads centered.
/// A search hit's landing over the top of the list: a spinner while the
/// row is fetched, "Not in this thread" when it never came, on the jump
/// pill's glass and motion.
private struct LandingPill: View {
    let landing: SearchLanding?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack {
            if let landing {
                Group {
                    switch landing {
                    case .loading:
                        ProgressView()
                            .controlSize(.small)
                            .accessibilityLabel("Finding the result")
                    case .missed:
                        Text("Not in this thread")
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .tcGlass(in: Capsule())
                .transition(Motion.jump(reduced: reduceMotion))
                .accessibilityIdentifier("search-target-status")
            }
        }
    }
}

/// Where a search hit's landing stands (`LandingPill`).
enum SearchLanding: Equatable {
    case loading
    case missed

    /// How long a missed hit's line stays when the reader does not scroll.
    static let missedHold: Duration = .seconds(2)
}

private struct JumpPill: View {
    let jump: () -> Void

    var body: some View {
        Button(action: jump) {
            HStack(spacing: 5) {
                Glyph(.arrowDown, size: .small)
                Text("Jump to latest")
                    .font(.footnote.weight(.medium))
            }
            .foregroundStyle(Ink.foreground)
            .padding(.leading, 12)
            .padding(.trailing, 14)
            .padding(.vertical, 8)
            .frame(minHeight: 36)
            .tcGlass(in: Capsule(), interactive: true)
            .padding(.vertical, 4)
            .contentShape(Capsule())
        }
        .buttonStyle(.pressable)
    }
}

/// DEBUG: the transcript proof's trace of what moves the offset. Every
/// scroll the view makes is a numbered `write` event in the layout events;
/// an offset that drops more than 200 pt and stays dropped for two frames
/// (34 ms) is a `jumpUp` event with the content height and the top row, so
/// a jump no write explains stands out. A drop the next pin puts right
/// sooner (a List re-estimating mid-update) never reaches the screen.
@MainActor
enum TranscriptTrace {
    #if DEBUG
    private static var writes = 0
    #endif

    /// `moving` is the reader's own scroll at a write of the offset (nil for
    /// a line that writes nothing): each such write is counted, and one
    /// under a moving reader on its own (`PerfCounters`), in every configuration.
    static func write(_ cause: String, moving: Bool? = nil) {
        if let moving {
            PerfCounters.bump(.offsetWrites)
            if moving { PerfCounters.bump(.offsetWritesMoving) }
        }
        #if DEBUG
        writes += 1
        LayoutProbe.note("write", "\(writes) \(cause)")
        #endif
    }
}

#if DEBUG
private struct TranscriptTraceModifier: ViewModifier {
    let topRow: () -> TranscriptRowID?
    @State private var last: CGPoint?
    /// A drop seen and not yet put right: from where, when, what it read.
    @State private var drop: (from: CGFloat, at: Date, words: String)?

    /// Two frames at 60 Hz: a drop put right sooner never reaches the screen.
    private static let visible: TimeInterval = 0.034

    func body(content: Content) -> some View {
        content.onScrollGeometryChange(for: CGPoint.self) { CGPoint(x: $0.contentSize.height, y: $0.contentOffset.y) } action: { _, now in
            if let open = drop {
                if now.y >= open.from - 200 {
                    drop = nil
                } else if Date().timeIntervalSince(open.at) >= Self.visible {
                    LayoutProbe.note("jumpUp", open.words)
                    drop = nil
                }
            } else if let last, last.y - now.y > 200 {
                drop = (last.y, Date(), "\(Int(last.y))→\(Int(now.y)) h \(Int(last.x))→\(Int(now.x)) top \(topRow()?.key ?? -1)")
            }
            last = now
        }
        .task(id: drop?.at) {
            // A drop that stays past two frames with no further geometry change is on screen too.
            guard let open = drop else { return }
            try? await Task.sleep(for: .seconds(Self.visible))
            if drop?.at == open.at { LayoutProbe.note("jumpUp", open.words); drop = nil }
        }
    }
}
#endif

extension View {
    /// DEBUG: the scrolled-up proof's offsets (`TC_TEST_SCROLL_UP`), read in
    /// that run alone. No other run and no Release build has a handler on the
    /// offset: one ran every frame of a scroll. The recorder reads the
    /// offset in its own tick.
    @ViewBuilder
    func scrollHoldTrace(_ note: @escaping (CGFloat) -> Void) -> some View {
        #if DEBUG
        if TestHooks.scrollUp {
            onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y } action: { _, y in note(y) }
        } else {
            self
        }
        #else
        self
        #endif
    }

    @ViewBuilder
    func transcriptTrace(topRow: @escaping () -> TranscriptRowID?) -> some View {
        #if DEBUG
        if LayoutProbe.off {
            self
        } else {
            modifier(TranscriptTraceModifier(topRow: topRow))
        }
        #else
        self
        #endif
    }
}

/// A row born after the transcript opened arrives once: the person's
/// bubble rises 16 pt and fades in over `Motion.rise` (the drawer curve,
/// 0.24 s), any other row fades in over `fast`; under reduced motion both
/// fade over `fast`. A row seen before (first paint, scroll back, a remount
/// after its claim) is simply there.
private struct BornMotion: ViewModifier {
    let born: Bool
    let rises: Bool
    @State private var arrived: Bool
    /// Whether the row was born when it mounted, fixed for its life: a settled row (nearly all of them) carries
    /// no opacity, offset or appear hook, and a born row's branch never changes under its arrival.
    @State private var moves: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let rise: CGFloat = 16

    init(born: Bool, rises: Bool) {
        self.born = born
        self.rises = rises
        _arrived = State(initialValue: !born)
        _moves = State(initialValue: born)
    }

    func body(content: Content) -> some View {
        if moves {
            // The animation is these two values' own. An animated transaction here reached the list too, and it slid
            // its rows and its offset to their new places while other rows were already drawn at theirs.
            content
                .animation(rises && !reduceMotion ? Motion.rise : Motion.fast) {
                    $0.opacity(arrived ? 1 : 0)
                        .offset(y: arrived || reduceMotion || !rises ? 0 : Self.rise)
                }
                .onAppear { arrived = true }
        } else {
            content
        }
    }
}

private extension TranscriptRowModel {
    /// The person's own message.
    var isUserTurn: Bool {
        if case .item(let entry) = self, case .user = entry.item { return true }
        return false
    }
}
