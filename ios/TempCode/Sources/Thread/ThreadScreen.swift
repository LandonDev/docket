import SwiftUI
import TempCodeClient
import TempCodeContract

/// Where every thread opens. One header for every type (Frame/); below it
/// the kind decides the body: a transcript for chats and subagents, two
/// segments for the board types, swiped between on the phone and side by
/// side (the hero left, the chat right) when the screen's own column is
/// regular and at least 600 pt wide (the unfolded iPhone Duo). At the
/// bottom the chat bar floats over the content (Composer.swift,
/// WorkingStrip.swift), under the chat column alone in two-pane. The rules
/// (which segments, which shows, the dot, the pill, the subtitle) are the
/// client package's `ThreadFrame`, the pose (`ThreadPose`: the mode, the
/// columns, the segment bar, the measure) its sibling; this file routes
/// and wires. One view tree serves the pager and the two panes, so a fold
/// moves frames and never a view's place: the streaming reveal, the live
/// cards' decisions, the composer's draft and focus, and the pager's
/// segment all live in `@State` that survives.
struct ThreadScreen: View {
    let client: EnvironmentClient
    let sessionId: String
    var targetSeq: Int?
    /// DEBUG proof: only the screen the launch route opened performs `TC_TEST_ACTION`; a screen this one pushed never does.
    var performsLaunchAction = true
    /// The project's name when the screen sits in its project's shell (`ProjectShell`): the bar
    /// names the project and the subtitle goes. Nil for a bare chat and a pushed subagent.
    var shellTitle: String?
    @Environment(NavigationRouter.self) private var router
    @Environment(AppModel.self) private var app
    @Environment(\.shellPose) private var pose
    /// The shell's navigator, where the screen sits in one: a Work thread with an item is a wide route (`ShellPaths.wide`).
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    // The shell's split pose. Planner 1's `\.shellPose` (`isSplit`, `.stack(short: true)`)
    // replaces these two reads when it lands; the detail column's own size class
    // is the system's and not promised, so nothing else here reads one.
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @Environment(\.displayScale) private var displayScale
    /// The window's frame (iPad): changes only when the window crosses the desk's width, never per row or push. Read
    /// through `frame` alone.
    @Environment(\.shellFrame) private var shellFrame
    /// The window's desk state, read by actions alone (a cue, a press): the body observes none of it.
    @Environment(DeskState.self) private var desk: DeskState?
    @State private var model: ThreadScreenModel
    /// The row this screen opens on (`TranscriptLanding`), else nil for the bottom.
    @State private var landingSeq: Int?
    /// Beside: the board line's ask for that row (`BesideRules.ChatLanding`), so each tap is one landing and the newest wins.
    @State private var landingAsk = 0
    /// His taps on the board's Updates: each is an ask of its own, so a second tap on the same update lands again.
    @State private var jumpAsk = 0
    @State private var page: ThreadSegment?
    @State private var launchPush: LaunchPush?
    /// A thread this screen created (a build from the plan), pushed over it.
    @State private var pushed: ThreadScreenRoute?
    @State private var starting = false
    /// New master from this… (the menu's row on a pinned master): its sheet is up.
    @State private var newMaster = false
    /// The proof's `TC_TEST_OPEN=new-master` opened the sheet once.
    @State private var newMasterOpened = false
    @State private var acted = false
    /// The pager's offset in pages, for the segment bar's pill: written on every frame of a swipe and read by
    /// the pill and the labels alone (`PagerProgress`), never by this screen.
    @State private var pagerProgress = PagerProgress()
    /// What the pages read of that offset (`PagerPages`): the pages a swipe has any part of on screen, and the
    /// one the pager rests on. Each is written only when it flips, twice a swipe.
    @State private var pagesInView: Set<Int> = []
    @State private var pageAtRest: Int?
    /// The segments the pager was last laid out for: a new list lands on its segment with nothing moving.
    @State private var pagedSegments: [ThreadSegment] = []
    @State private var showAgents = false
    /// The sheet of the thread's things is up (ThreadThingsSheet.swift), on a phone and the Duo.
    @State private var showThings = false
    /// The title is a field in the header while this is on.
    @State private var renaming = false
    @State private var draftTitle = ""
    @State private var failure: String?
    /// The composer's focus, owned here: in compact height the segment bar leaves while the field has it. The
    /// field is a UIKit text view, which `FocusState` cannot move, so it is plain state the field reads and writes.
    @State private var composerFocused = false
    /// He is ticking threads on the master's board: its select foot stands where the dock does.
    @State private var boardSelecting = false
    /// What the master's board asks of this screen (`MasterActions`): one reference for the screen's life, so the
    /// board's inputs compare equal through every pass. Its closures are set on each pass (`wire`).
    @State private var masterActions = MasterActions()
    /// The working line's way to the agents list, one closure for the screen's life (`AgentsOpener`).
    @State private var agentsOpener = AgentsOpener()
    /// A hinge move re-reads the division band (effects only, per Apple: this counter is the effect).
    @State private var hingeMoves = 0
    /// What the bar probe reports: the inset a bar floating inside the window's bar region adds under the dock,
    /// and the window's bottom safe area (`BarRegion`).
    @State private var bar = BarRegion()
    /// The pager is settling after a width change: position reports are the resize's, not a swipe.
    @State private var pagerSettling = false
    /// Both segments are on screen: the scroll view's position names the hero and is never a choice.
    @State private var twoPaneShown = false
    /// DEBUG proof: the `draft:` text, typed into the composer once.
    @State private var draftSeed: String?
    /// DEBUG proof: the pager's scroll container width, which must equal the body's.
    @State private var pagerContainer: CGFloat = 0
    /// The pager's leading content inset: the sidebar's safe area in a split, zero otherwise.
    @State private var pagerInset: CGFloat = 0
    /// DEBUG proof: the pager's content offset.
    @State private var pagerOffset: CGFloat = 0
    /// Two-pane: the body's bottom (the dock's top) and the pager's bottom once it runs to the
    /// window's edge, in global points; the chat page pads the difference back.
    @State private var bodyBottom: CGFloat = 0
    @State private var pagerBottom: CGFloat = 0
    /// The dock's top on screen: the board in the pager reads only down to this edge. Plain storage the board
    /// samples (`DockEdge`); no body reads it, so a line wrap or a keyboard frame runs nothing.
    @State private var dockEdge = DockEdge()
    /// The segment a screen opened on a row shows, chosen once (`LandingChoice`).
    @State private var landingChoice: LandingChoice
    /// The screen's width, for the room the title has in the bar (`ThreadTitleRoom`).
    @State private var barWidth: CGFloat = 0
    /// The bar stands (the Duo's vertical bar), as its own item says: two buttons in one item would lie side by side
    /// across it, so there each is an item.
    @State private var barStands = Duo.barStood
    /// The desk's coalesced settle of the pager (`DeskSettle`), on an iPad alone: nil on a phone and the Duo, which
    /// settle as master does.
    @State private var deskSettle: DeskSettle? = DeskDevice.pad ? DeskSettle() : nil
    /// The phone's settle of a page laid out late (its initial non-leading page): his tap on a segment asks anew, so
    /// a write still pending finds its ticket no longer current and writes nothing (R9-S2).
    @State private var phoneSettle = DeskSettle()
    /// Beside (Desk/DiffBeside.swift): the diff in the pane beside the chat, the diff pushed when there is no room,
    /// and the row a board's line brings the chat to. The thread's passing state, never the saved segment.
    /// nil off the iPad (`DeskDevice.pad`, fixed at launch): a phone or a Duo allocates, reads and attaches none of it.
    @State private var beside: BesideState? = DeskDevice.pad ? BesideState() : nil
    /// Notes, on an iPad alone: the thread's one notes keeper, which the panel and this screen's Notes sheet share
    /// (`NotesHandoff`), and the sheet's editor while it is up. There the sheet hangs off this screen, which stays in
    /// the desk, not off the bar's button, which leaves it. On a phone and the Duo neither exists: the Notes button
    /// presents its own sheet with a fresh editor, as it always did.
    @State private var notesKeeper: PanelNotesKeeper?
    @State private var notesEditor: NotesEditor?

    /// The frame as this screen's rules read it: the window's on an iPad; on a phone and the Duo (fixed at launch) the
    /// environment is never read and every rule takes a frame that is not the desk, so each answers as on master.
    private var frame: ShellFrame { DeskDevice.pad ? shellFrame : .stack }

    /// The shell's pose, as the rules read it.
    private var regularWidth: Bool { horizontalSizeClass == .regular }
    private var compactHeight: Bool { verticalSizeClass == .compact }

    init(client: EnvironmentClient, sessionId: String, targetSeq: Int? = nil, performsLaunchAction: Bool = true, shellTitle: String? = nil) {
        self.client = client
        self.shellTitle = shellTitle
        self.sessionId = sessionId
        // Decided once: a screen the launch restored from the saved stacks opens at the bottom
        // even when its route named a row; a later re-init never brings the row back.
        let opensOn = TranscriptLanding.onOpen(targetSeq: targetSeq, restoredAtLaunch: LaunchRestore.active).seq
        _landingSeq = State(initialValue: opensOn)
        _landingChoice = State(initialValue: LandingChoice(landing: opensOn != nil))
        self.targetSeq = targetSeq
        self.performsLaunchAction = performsLaunchAction
        // The session as it is now, read with nothing tracked: the first pass frames the thread it opens on.
        _model = State(initialValue: ThreadScreenModel(sessionId: sessionId, session: client.currentSession(sessionId)))
        _notesKeeper = State(initialValue: DeskDevice.pad ? PanelNotesKeeper() : nil)
    }

    var body: some View {
        let _ = PerfCounters.bump(.threadScreenBody)
        let _ = wire()
        // What frames the screen of its session (`SessionFacts`), never the meta: this body runs when one of those
        // facts moves, not at every push of the activity line, the context or the time. What draws the whole meta
        // (the header, the menu, a hero page, the dock) reads it itself, in a view of its own.
        let session = model.session
        let kind = session.kind
        // The thread's open items, whichever repo or job it runs in: with one, the item is the hero beside Chat.
        let items = client.work.canvas.items(sessionId)
        let segments = DeskDevice.pad ? ThreadSegment.segments(for: kind, hasItems: !items.isEmpty, frame: frame) : ThreadSegment.segments(for: kind, hasItems: !items.isEmpty)
        // A kind with a hero outside the desk keeps the pager's tree in it too (an orchestration's log alone in the
        // desk): its keyed log page is the same view across the 1,000 pt crossing, whichever pages stand around it.
        // On an iPad a Work chat is the pager's tree too, item or none (`BesideRules.paged`): a host push that opens its
        // first item or closes its last never moves the transcript to another subtree.
        let paged = BesideRules.paged(kindSegments: ThreadSegment.segments(for: kind, hasItems: !items.isEmpty).count,
                                      work: session.work, pad: DeskDevice.pad)
        let held = client.thread(sessionId)
        // The frame's facts and the flags, never the state: this body runs when one of them moves, not at every row.
        let facts = held?.frame ?? FrameFacts()
        let flags = held?.flags
        // The file's facts were worked out as it landed (`ThreadScreenModel.poll`): no pass parses the report.
        let phase = ThreadPhase(kind: kind, status: session.status, facts: facts, document: model.documentFacts, hasLooks: kind == .prototype && client.looks[sessionId]?.doc?.looks.isEmpty == false)
        let segment = model.segment(in: segments, phase: phase)
        let gone = goneReason(flags: flags)
        let hostName = app.registry.ordered.count > 1 ? client.environment.name : nil
        // In the desk the thread's root's panel beside it (a subagent's screen draws its root's); the root is found in
        // a leaf of the panel's own, so this body looks nothing up.
        // Three statements, so the type checker takes the chain in parts (one chain ran past its limit).
        let framed = VStack(spacing: 0) {
            StatusLine(client: client)
            if let moved = client.moved[sessionId] {
                // The host said where it went: one line that opens it there.
                VStack {
                    MovedLine(moved: moved)
                        .padding(.top, Layout.rowHeight)
                    Spacer(minLength: 0)
                }
            } else if let gone {
                GoneLine(reason: gone)
            } else {
                // The body's own width decides the pose with the size class; the size is known in the
                // first layout pass, so the first frame has the right pane widths.
                GeometryReader { proxy in
                    let _ = hingeMoves
                    let width = proxy.size.width
                    let hairline = Hairline.thickness(scale: displayScale)
                    // Beside: a diff open beside the chat is drawn where the desk's body holds it (`BesideRules`);
                    // it lays a pager out as two panes. `BesideWatch` decides what a pane with no room becomes.
                    let paneColumns = BesideRules.paneColumns(frame: frame, open: beside?.pane != nil, body: width, hairline: hairline)
                    let mode = BesideRules.mode(ThreadPose.mode(segments: segments.count, regularWidth: regularWidth, width: width, frame: frame), paneDrawn: paneColumns != nil)
                    let division = mode == .twoPane ? Duo.divisionBand(proxy) : nil
                    // An implementation board asks for its widest task; other heroes start at half.
                    let fit = kind == .implementation ? ThreadPose.boardFit(labels: facts.todoLabels) : nil
                    // In the desk a file beside its chat takes the desktop's share; the pane's columns win.
                    let columns = BesideRules.columns(frame: frame, hero: segments.first, mode: mode, pane: paneColumns, width: width, hairline: hairline, division: division, fit: fit)
                    let barShown = ThreadPose.segmentBarShown(mode: mode, compactHeight: compactHeight, composerFocused: composerFocused, accessibilityText: typeSize.isAccessibilitySize)
                    posed(width: width, mode: mode, columns: columns, division: division, barShown: barShown, pane: paneColumns == nil ? nil : beside?.pane,
                          segments: segments, segment: segment, kind: kind, phase: phase, paged: paged)
                }
                .onDuoHingeChange { hingeMoves += 1 }
            }
        }
        .background(Surface.background)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { barWidth = $0 }
        .panelBeside(client: client, sessionId: sessionId, notes: notesKeeper)
        .padOnly { $0.environment(\.panelOpenEdit, frame.isDesk ? { openEdit(seq: $0) } : nil) }
        // The iPad's keys: this thread on screen, its pane beside for Close (Desk/DeskCommands.swift).
        .besideKeys(beside)
        // Beside's parts (the one action, the push an open diff becomes, an agent's Changes, the board line's landing),
        // on an iPad alone: off it this screen is what it was.
        .besideHost(beside, frame: frame, registry: app.registry) { landing in
            landingSeq = landing.seq
            landingAsk = landing.ask
        }
        .animation(Motion.rowAppear, value: gone)
        .toolbar {
            // The title at the bar's leading edge, after Back, in every state, as the kit's `tcTitle` sets
            // every screen's: the principal slot centred a short title whenever the trailing side was narrow.
            ToolbarItem(placement: .topBarLeading) {
                // The header reads the meta itself (`ThreadHeaderHost`): a title, a status mark or an account that moves runs it alone.
                ThreadHeaderHost(client: client, sessionId: sessionId, hostName: hostName, shellTitle: shellTitle, renaming: $renaming, draft: $draftTitle, onCommit: commitRename, onBeginRename: { beginRename() })
                    .modifier(ThreadTitleRoom(barWidth: barWidth, renaming: renaming, reserve: titleReserve(session)))
            }
            .sharedBackgroundVisibility(.hidden)
            planItem(session, there: gone == nil)
            if barStands, !DeskDevice.pad, session.exists, !renaming, gone == nil {
                ToolbarItem(placement: .topBarTrailing) {
                    thingsButton(segments).threadVerticalBar()
                }
                .highVisibility()
            }
            ToolbarItem(placement: .topBarTrailing) {
                // The field takes the whole bar while renaming; nothing acts on a thread that is gone.
                HStack(spacing: 0) {
                    if session.exists, !renaming, gone == nil {
                        trailing(session: session, segments: segments)
                            .transition(.opacity)
                    }
                }
                .animation(Motion.crossFade, value: renaming)
                // A vertical bar (the Duo's inner display in landscape): the agents button draws its glyph alone.
                // Read as the one key it is (`threadVerticalBar`), never the whole environment.
                .threadVerticalBar(stands: $barStands)
            }
            // Short of room, the bar puts the plan's flag away first, never these.
            .highVisibility()
            // The desk: the Panel button at the bar's trailing edge, apart from the group (the sidebar button's mirror).
            if PanelBar.showsPanel(frame: frame) {
                ToolbarSpacer(.fixed, placement: .topBarTrailing)
                ToolbarItem(placement: .topBarTrailing) {
                    if !renaming, gone == nil {
                        PanelButton(client: client, sessionId: sessionId)
                    }
                }
            }
        }
        // In its shell the bar has the project's plan: read here, since its item stands only once there is one.
        let planned = shellTitle == nil ? nil : session.projectId.flatMap { id in client.projects.first { $0.id == id } }
        let routed = AnyView(framed.projectPlanRead(client, planned))
        .alert("Couldn't do that", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
        .navigationDestination(isPresented: $showAgents) {
            // ⌘[ pops what is in front, this push before any stack (Desk/DeskCommands.swift `deskBack`); so below.
            SubagentListScreen(client: client, rootSessionId: sessionId).sidebarButtonPage().deskBack { showAgents = false }
        }
        // The iPad's Notes sheet, owned by this screen (NotesSheet.swift `threadNotesSheet`); nothing on a phone or the Duo.
        .threadNotesSheet(client: client, sessionId: sessionId, editor: $notesEditor, keeper: notesKeeper)
        .sheet(isPresented: $showThings) {
            ThreadThingsSheet(client: client, sessionId: sessionId, segments: segments, page: TestHooks.thingsPage) { showAgents = true }
        }
        .sheet(isPresented: $starting) {
            WithSession(client: client, sessionId: sessionId) { plan in
                if let plan {
                    StartBuildSheet(client: client, plan: plan) { built in
                        pushed = ThreadScreenRoute(sessionId: built.id)
                    }
                }
            }
        }
        .sheet(isPresented: $newMaster) {
            WithSession(client: client, sessionId: sessionId) { master in
                if let master {
                    // The new master is a root of its own: it opens as a notice's thread does, not pushed over the old one.
                    NewMasterSheet(client: client, master: master) { created in
                        router.pending = .thread(environmentId: client.environment.id, sessionId: created.id, seq: nil)
                    }
                }
            }
        }
        .navigationDestination(item: $pushed) { route in ThreadScreen(client: client, sessionId: route.sessionId, performsLaunchAction: false).sidebarButtonPage().deskBack { pushed = nil } }
        // Return flow (thread 14): the Start sheet survives a kill.
        .onChange(of: starting) { NavigationMemory.rememberSheet(starting ? .startBuild(environmentId: client.environment.id, sessionId: sessionId) : nil) }
        #if DEBUG
        // iPad proof: the sheet up through a live cycle (`sheet`), in the desk alone.
        .padOnly { $0.onChange(of: starting) { _, now in if frame.isDesk { LayoutProbe.note("sheet", now ? "start" : "none") } } }
        #endif
        .onChange(of: router.restoredSheet, initial: true) {
            guard case .startBuild(let environmentId, let id)? = router.restoredSheet, environmentId == client.environment.id, id == sessionId else { return }
            router.restoredSheet = nil
            starting = true
        }
        .environment(\.markdownScope, MarkdownScope(environmentId: client.environment.id, sessionId: sessionId))
        .opensLinks(client: client, sessionId: sessionId)
        // A prototype's looks: read as its screen shows, so the frame opens on Looks once it has one.
        .task(id: kind == .prototype && client.status.transport == .open) {
            guard kind == .prototype, client.status.transport == .open else { return }
            await client.loadLooks(sessionId)
        }
        // The thread's items, then each open the host announces shows its item. Any thread on a computer with Work on is
        // asked: one in a job's repo has that job's tools and opens items as any other does.
        .task(id: session.exists && client.work.isOn) {
            guard session.exists, client.work.isOn else { return }
            await client.work.canvas.load(sessionId)
            // A document or sheet among them: its web view is made ready before he opens it (HostedItemView.swift).
            if client.work.canvas.items(sessionId).contains(where: { if case .hosted = ItemBody.of($0) { true } else { false } }) { HostedWebPool.shared.warm() }
        }
        // The first item open or the last closed makes this thread a wide route or an ordinary one again: the split
        // hears it here, since the shell reads `hasItem` without observing the canvas.
        .onChange(of: items.isEmpty) { navigator?.itemsMoved() }
        .onChange(of: client.work.canvas.opened[sessionId], initial: true) {
            guard let opened = client.work.canvas.opened[sessionId] else { return }
            client.work.canvas.tookOpened(sessionId)
            model.itemId = opened
            select(.item)
        }
        // Compact: the composer docks where the tab bar would float, the tabs wait behind the back
        // button. Split: the bar stays, since hiding it would hide the vertical rail for every tab.
        .tabBarChrome(hidden: !pose.isSplit)
        .navigationBarTitleDisplayMode(.inline)
        .tcNavigationBar()
        .navigationDestination(for: DiffRoute.self) { route in DiffScreen(client: client, route: route).sidebarButtonPage() }
        .navigationDestination(for: HtmlRenderRoute.self) { route in HtmlRenderScreen(render: route.render, client: client).sidebarButtonPage() }
        .navigationDestination(for: ReportRoute.self) { route in
            ReportScreen(route: route)
                .environment(\.markdownScope, MarkdownScope(environmentId: client.environment.id, sessionId: route.sessionId))
                .opensLinks(client: client, sessionId: route.sessionId)
                .sidebarButtonPage()
        }
        .navigationDestination(for: ThreadScreenRoute.self) { route in
            ThreadScreen(client: route.environmentId.flatMap { app.registry.client($0) } ?? client, sessionId: route.sessionId, targetSeq: route.targetSeq)
                .sidebarButtonPage()
        }
        .navigationDestination(item: $launchPush) { push in
            Group {
                switch push {
                case .diff(let route): DiffScreen(client: client, route: route)
                case .page(let route): HtmlRenderScreen(render: route.render, client: client)
                case .agent(let route): ThreadScreen(client: client, sessionId: route.sessionId, targetSeq: route.targetSeq)
                }
            }
            .sidebarButtonPage()
            .deskBack { launchPush = nil }
        }
        // Erased here and above: the whole chain as one generic type cost the runtime's metadata lookup seconds to
        // minutes at the first open (the measured thread never showed).
        AnyView(routed)
        // The proof's launch hook alone reads the rows and the children here; with no hook, neither is read.
        .onChange(of: TestHooks.open == nil ? "" : "\(watched.fold.lastSeq)|\(watched.rows.count)|\(watched.isLoading)|\(client.children(of: sessionId).count)", initial: true) {
            guard launchPush == nil, let open = TestHooks.open, targetSeq == nil else { return }
            let thread = current
            let children = client.children(of: sessionId)
            if open == "diff", let edit = thread.fold.items.lazy.compactMap({ entry -> ChangeCard? in
                guard case .tool(let tool) = entry.item, let path = Board.editPath(tool) else { return nil }
                return Board.wholeChange(path: path, edits: [tool])
            }).first {
                launchPush = .diff(DiffRoute(sessionId: sessionId, card: edit))
            } else if open == "page", let page = thread.fold.items.lazy.compactMap({ entry -> HtmlRender? in
                guard case .tool(let tool) = entry.item else { return nil }
                return tool.htmlRender
            }).first {
                launchPush = .page(HtmlRenderRoute(render: page))
            } else if open == "agent", let child = children.first {
                launchPush = .agent(ThreadScreenRoute(sessionId: child.id))
            } else if open == "agents", !children.isEmpty, !showAgents {
                if DeskDevice.pad { cue(.agents) } else { showAgents = true }
            } else if open == "rename", session.exists, !thread.isLoading, !renaming {
                beginRename()
            } else if ["send-picker", "send-line", "message-menu"].contains(open), !thread.isLoading,
                      let reply = thread.fold.items.last(where: { if case .assistant(let block) = $0.item { block.seq >= 0 } else { false } }),
                      case .assistant(let block) = reply.item, TestHooks.once("send-open") {
                // The send set: the last settled reply's menu, or the picker over it, on step 1 or on step 2 to the
                // newest master with a line typed.
                let source = ForwardSource(thread: ThreadRef(environmentId: client.environment.id, sessionId: sessionId), seq: block.seq, text: block.text, wrote: .thread)
                let master = app.registry.ordered.flatMap { host in host.listedSessions.filter { $0.isMaster == true && !$0.archived }.map { (host.environment.id, $0) } }
                    .max { $0.1.updatedAt < $1.1.updatedAt }
                switch open {
                case "send-picker": ForwardCenter.shared.open(.send, source)
                case "send-line": ForwardCenter.shared.open(.send, source, start: master.map { ThreadRef(environmentId: $0.0, sessionId: $0.1.id) }, words: "Worth fixing before the backfill?")
                default: TestHooks.presentMessageMenu()
                }
            } else if open == "new-master", !newMasterOpened, !thread.isLoading, let live = client.currentSession(sessionId), MasterSuccessor.offered(live, mayCreate: client.environment.allows(.operate)) {
                newMasterOpened = true
                newMaster = true
            }
        }
        #if DEBUG
        // The pad proof's `TC_TEST_BESIDE=diff|file`: the thread's first edit, or its asked item, beside the chat. Its one
        // owner and its clock are `BesideLaunch`; the hook is an iPad-only modifier (Desk/DiffBeside.swift), so a phone and
        // the Duo have none of it.
        .besideLaunchHook(client: client, sessionId: sessionId, performsLaunchAction: performsLaunchAction, visible: model.visible, frame: frame,
                          open: { path, tool in
                              guard let beside, let desk else { return false }
                              // Through the one action a tap takes. The trigger can fire before `onAppear`: attached first.
                              beside.attach(client: client, sessionId: sessionId, clientOf: { [registry = app.registry] in registry.client($0) }, desk: desk, navigator: navigator, onScreen: true)
                              beside.open(EditPush(environmentId: client.environment.id, route: DiffRoute(sessionId: sessionId, card: Board.wholeChange(path: path, edits: [tool]))))
                              return beside.slot.open != nil
                          },
                          select: { model.itemId = $0 })
        #endif
        .onAppear {
            model.visible = true
            beside?.attach(client: client, sessionId: sessionId, clientOf: { [registry = app.registry] in registry.client($0) }, desk: desk, navigator: navigator, onScreen: true)
            router.visible = ThreadKey(environmentId: client.environment.id, sessionId: sessionId)
            PerfSession.shared.noteOpened(ThreadKey(environmentId: client.environment.id, sessionId: sessionId))
            Task { await client.openThread(sessionId) }
            client.markSeen(sessionId)
        }
        .onDisappear {
            model.visible = false
            beside?.attach(client: client, sessionId: sessionId, clientOf: { [registry = app.registry] in registry.client($0) }, desk: desk, navigator: navigator, onScreen: false)
            #if DEBUG
            LayoutProbe.route(thread: nil, segment: nil)
            #endif
            if router.visible == ThreadKey(environmentId: client.environment.id, sessionId: sessionId) { router.visible = nil }
            client.closeThread(sessionId)
        }
        // Rows landing: read by a view of its own, so this body does not run for them.
        .background {
            SeqWatch(thread: held) { lastSeq in
                client.markSeen(sessionId)
                // A card that lands on the segment in view is seen as it lands; the dot is for the other one.
                model.saw(segment, lastSeq: lastSeq)
            }
        }
        // The session's meta, read the same way: the watch runs at every push and hands this screen its facts
        // only when one of them moved.
        .background {
            SessionWatch(client: client, sessionId: sessionId) { model.take($0) }
        }
        // A running thread the person is watching gets the Live Activity.
        .onChange(of: session.status, initial: true) {
            if session.root, let live = client.currentSession(sessionId) { app.activities.watch(client, live, registry: app.registry) }
        }
        // The history proof's report (`TC_TEST_HISTORY`); no other run reads the rows here.
        .task(id: TestHooks.history ? "\(watched.isLoading)|\(watched.isLoadingHistory)|\(watched.moreBefore)|\(watched.rows.count)" : "") {
            TestHooks.recordHistory(current)
        }
        .onChange(of: segment, initial: true) { _, now in
            model.saw(now, lastSeq: current.fold.lastSeq)
            #if DEBUG
            LayoutProbe.route(thread: sessionId, segment: now.rawValue)
            #endif
            let fresh = pagedSegments != segments
            pagedSegments = segments
            guard page != now else { return }
            if fresh {
                // On a phone the initial scroll can miss a page laid out after the selection arrives.
                // Give a non-leading page the same silent reassertion as a resize.
                if !DeskDevice.pad, segments.first != now {
                    settlePager(on: now)
                } else {
                    Motion.withoutAnimation { page = now }
                }
            } else {
                withAnimation(reduceMotion ? nil : Motion.drawer) { page = now }
            }
        }
        .onChange(of: segments, initial: true) { old, new in
            // A screen opened on a row shows the row's segment, once: a later change of the list leaves his choice.
            applyLanding(in: new, known: session.exists)
            // A page added before the one shown (a Work thread's first item) moves the pager's content under it: what
            // it reports then is the layout's, not his, and the page he chose is put back.
            if !old.isEmpty, old != new { settlePager(onChosenIn: new) }
        }
        // The host named the thread after the screen opened on a row: the list is now its own, and the row's segment is asked once more.
        .onChange(of: session.exists) { _, known in applyLanding(in: segments, known: known) }
        // A second search hit in this thread keeps the screen (the shell keys it by thread) and lands on its row.
        .onChange(of: targetSeq) { old, new in
            guard let landing = TranscriptLanding.onRetarget(from: old, to: new) else { return }
            landingSeq = landing.seq
            model.choose(segments.contains(.log) ? .log : .chat)
        }
        .onChange(of: page) { _, now in
            // A report while the pager settles after a resize, or from two-pane, is the layout's, not the person's.
            if let now, now != segment, !pagerSettling, !twoPaneShown {
                leaveComposer(for: now)
                model.choose(now)
            }
        }
        .task(id: "\(session.planPath ?? "")|\(phase.running)") {
            await model.poll(client: client, path: session.planPath, running: phase.running)
        }
        .task(id: "\(flags?.isLoading ?? false)|\(flags?.isLive ?? false)") {
            // DEBUG only: the proof asks for one action once the thread is loaded and live (a fresh thread has no rows yet).
            let thread = current
            guard performsLaunchAction, let action = TestHooks.action, !thread.isLoading, thread.isLive, !acted, let live = client.currentSession(sessionId) else { return }
            // With the agent detail pushed, the action is the agent's, not the root's.
            guard TestHooks.open != "agent" || live.parentId != nil else { return }
            acted = true
            await perform(action, session: live, thread: thread)
        }
        .onChange(of: flags?.isLoading ?? false, initial: true) {
            if TestHooks.sheet == "start", client.currentSession(sessionId)?.threadType == .planning, !current.isLoading, !starting { starting = true }
        }
        // A typing check types into this thread's composer (`PerfSession`).
        .onChange(of: PerfSession.shared.focus == sessionId) { _, wanted in
            if wanted { composerFocused = true }
        }
    }

    /// The project's plan chip in its shell, a bar item of its own and only for a project that has a plan: in one item with
    /// the buttons beside it the bar kept the width it first measured and cut the row, and an item with nothing in it
    /// keeps its room.
    @ToolbarContentBuilder
    private func planItem(_ session: SessionFacts, there: Bool) -> some ToolbarContent {
        if there, !renaming, let project = plannedProject(session) {
            ToolbarItem(placement: .topBarTrailing) {
                ProjectPlanChip(client: client, project: project)
                    .environment(\.inBar, true)
                    .threadVerticalBar()
            }
        }
    }

    /// The project whose plan the bar shows: in its shell, once there is a plan.
    private func plannedProject(_ session: SessionFacts) -> ProjectMeta? {
        guard shellTitle != nil, session.exists, let id = session.projectId, ProjectPlanChip.shows(client, id) else { return nil }
        return client.projects.first { $0.id == id }
    }

    /// The room the title leaves to more than the trailing group (`ThreadTitleRoom.reserve`).
    private func titleReserve(_ session: SessionFacts) -> CGFloat {
        if frame.isDesk { return ThreadTitleRoom.deskReserve }
        return !DeskDevice.pad && !barStands && plannedProject(session) != nil ? ThreadTitleRoom.planReserve : 0
    }

    private func thingsButton(_ segments: [ThreadSegment]) -> some View {
        ThingsButton(client: client, sessionId: sessionId, segments: segments) { showThings = true }
    }

    /// The trailing group: the thread's things (`ThingsButton`; on an iPad
    /// outside the desk the agents button and Notes), the menu last. In a bar
    /// that stands the things button is an item of its own, over this one. A planning root's Start and Build live
    /// in the plan page's header row (PlanFlow.swift), not here.
    @ViewBuilder
    private func trailing(session: SessionFacts, segments: [ThreadSegment]) -> some View {
        // In the desk the panel's head holds Agents and Notes (`PanelBar`): their bar buttons go.
        // On a phone and the Duo both, and all else the thread has, are behind one button (`ThingsButton`).
        let notes = DeskDevice.pad && PanelBar.showsNotes(frame: frame, root: session.root)
        if shellTitle != nil {
            // In the shell: the agents button (the agents cue's place), Notes, the menu, after the plan chip (`planItem`).
            if DeskDevice.pad { agentsSlot(segments) } else if !barStands { thingsButton(segments) }
            if notes { NotesButton(client: client, sessionId: sessionId, open: notesKeeper == nil ? nil : { openNotes() }) }
        } else {
            // iOS 18: a root thread's notes (NotesSheet.swift), before the agents button.
            if notes { NotesButton(client: client, sessionId: sessionId, open: notesKeeper == nil ? nil : { openNotes() }) }
            if DeskDevice.pad { agentsSlot(segments) } else if !barStands { thingsButton(segments) }
        }
        // The menu draws the whole meta (the pin, the archive, the type): it is handed it by a view that reads it.
        WithSession(client: client, sessionId: sessionId) { live in
            if let live {
                ThreadMenu(client: client, session: live, inShell: shellTitle != nil, onRename: { beginRename() }, onFailure: { failure = $0 }, onCue: DeskDevice.pad ? { cue($0) } : nil, onNewMaster: { newMaster = true })
            }
        }
    }

    /// The iPad's Notes sheet, from the bar's button: its editor is asked of the keeper once, as it opens.
    private func openNotes() {
        guard notesEditor == nil, let notesKeeper else { return }
        notesEditor = notesKeeper.sheetEditor(for: PanelStore.Thread(client, sessionId), client: client)
    }

    /// The agents button, shown by its own read of the thread's children (`AgentsSlot`): a subagent's meta moves
    /// while it works, and this screen reads none of it.
    private func agentsSlot(_ segments: [ThreadSegment]) -> some View {
        AgentsSlot(client: client, sessionId: sessionId, segments: segments, frame: frame) { if DeskDevice.pad { cue(.agents) } else { showAgents = true } }
    }

    /// The closures two holders keep for this screen (`MasterActions`, `AgentsOpener`), set again on each pass so
    /// each closes over this pass's state. Nothing observes either holder, so setting them runs no body.
    private func wire() {
        masterActions.reply = { select(.chat) }
        masterActions.show = { select(.board) }
        masterActions.selecting = { boardSelecting = $0 }
        // His own message or one of the master's updates in the board's account: the chat comes forward at that row.
        masterActions.jump = { seq in
            landingSeq = seq
            jumpAsk &+= 1
            select(.chat)
        }
        agentsOpener.run = { if DeskDevice.pad { cue(.agents) } else { showAgents = true } }
    }

    /// The segment a screen opened on a row shows (`LandingChoice`): chosen once, and once more when the host
    /// first names the thread. A later change of the segment list never chooses again.
    private func applyLanding(in segments: [ThreadSegment], known: Bool) {
        if let choice = landingChoice.take(in: segments, known: known) { model.choose(choice) }
    }

    /// The root whose panel this screen draws, on the host that holds it: read by actions alone (a cue, a Changes
    /// tap), never by the body. Outside the desk nothing is looked up.
    private var panelHome: (client: EnvironmentClient, id: String) {
        guard frame.isDesk else { return (client, sessionId) }
        let home = PanelHome.root(of: sessionId, client: client, registry: app.registry)
        return (PanelHome.client(home, fallback: client, registry: app.registry), home.session)
    }

    /// A way into a section (`PanelCue`): in the desk the panel opens on it, and the section becomes his choice for
    /// the thread; elsewhere the push or the sheet it opens today. True when the panel took it.
    @discardableResult
    private func cue(_ way: PanelCue.Way) -> Bool {
        let home = panelHome
        let thread = PanelStore.Thread(home.client, home.id)
        // Outside the desk the store is never asked: the answer is today's whatever the panel would hold.
        let listed = frame.isDesk ? PanelStore.shared.slot(thread).sections : []
        switch PanelCue.answer(way, frame: frame, listed: listed) {
        case .panel(let section):
            PanelStore.shared.choose(section, for: thread)
            // Shown already, nothing moves; a guest list standing in its place goes back: never a toggle that shuts it.
            desk?.revealPanel()
            return true
        case .push:
            showAgents = true
            return false
        case .sheet:
            return false
        }
    }

    /// The panel's Changes opens an edit's diff: the whole file the edit at `seq` changed, summed over the thread's
    /// edits of it as Changes counts them, through the one action an edit row and the board's Changes take
    /// (`BesideState.open`): beside the chat when the desk has room, else pushed as before.
    func openEdit(seq: Int) {
        let home = panelHome
        if let push = EditPush.file(of: seq, client: home.client, sessionId: home.id) { beside?.open(push) }
    }

    /// Close the diff beside the chat (Escape, the Keys piece; the pane's own close): the hero, or the centred chat,
    /// comes back. Nothing when no pane is open.
    func closeBeside() {
        beside?.close()
    }

    /// The thread is no longer on this host: the subscription was refused,
    /// or a full listing came back without it. Nothing is shown until the
    /// first listing and the thread's first page, so a cold open never
    /// flashes the line.
    ///
    /// Whether the host lists it is asked of the sessions as they are now, with nothing tracked: the screen's
    /// facts trail a push by one pass, and a thread that arrives with the shell must never read as gone for it
    /// (the pager would leave and come back). The facts, the shell and the flags are what run this again.
    private func goneReason(flags: ThreadModel.Flags?) -> String? {
        if flags?.goneReason != nil { return "This thread was moved or deleted" }
        if client.currentSession(sessionId) == nil, client.hasShell, let flags, !flags.isLoading { return "This thread was moved or deleted" }
        return nil
    }

    /// The thread's state as it is now, with nothing tracked: for code that
    /// acts (a tap, a task, a launch hook). The body reads the model's
    /// `frame` and `flags` instead, so a row landing does not run it. Never
    /// kept past the call, nor handed to a view: a state that outlives it
    /// shares the thread's arrays, and the next push would copy every row.
    private var current: ThreadState {
        client.thread(sessionId)?.value ?? ThreadState()
    }

    /// The whole state, tracked: a body that reads it runs at every write
    /// to this thread. Only a launch hook's proof reads it.
    private var watched: ThreadState {
        client.thread(sessionId)?.state ?? ThreadState()
    }

    /// A tap on the segment bar: the page moves with the drawer curve (a jump under reduced motion) and the pill rides with it.
    /// The item the Item segment shows: the one chosen, else the first open.
    private var shownItem: CanvasItem? {
        let items = client.work.canvas.items(sessionId)
        return items.first { $0.id == model.itemId } ?? items.first
    }

    private func select(_ segment: ThreadSegment) {
        leaveComposer(for: segment)
        model.choose(segment)
        supersedePhoneSettle()
        withAnimation(reduceMotion ? nil : Motion.drawer) { page = segment }
    }

    /// His move to a page that is not the transcript, outside two panes (where the chat stays beside it): the
    /// keyboard goes, as it does when he leaves an iMessage conversation.
    private func leaveComposer(for segment: ThreadSegment) {
        guard composerFocused, !segment.isTranscript, !twoPaneShown else { return }
        composerFocused = false
        KeyboardAway.now()
    }

    /// His own move of the pager, a tap on a segment or a swipe, supersedes a settle the phone has pending (the initial
    /// Chat landing's second write): its task stops, its ticket is no longer the newest, and the page he lands on is his.
    private func supersedePhoneSettle() {
        guard !frame.isDesk else { return }
        phoneSettle.task?.cancel()
        _ = phoneSettle.settle.ask()
        pagerSettling = false
    }

    /// Rename from the title's long-press or the menu: the title becomes a
    /// field in place. A key that cannot act sees the reason instead.
    private func beginRename() {
        guard let session = client.currentSession(sessionId) else { return }
        if let block = client.operateBlock {
            failure = block.text(now: Date().timeIntervalSince1970 * 1000)
            return
        }
        draftTitle = session.title
        renaming = true
    }

    /// Done on the keyboard or the field losing focus with a changed, non-empty draft.
    private func commitRename() {
        let title = draftTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        renaming = false
        guard !title.isEmpty else { return }
        Task {
            do {
                try await client.rename(sessionId, title: title)
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }

    /// The proof's action through the same calls the buttons make.
    private func perform(_ action: String, session: SessionMeta, thread: ThreadState) async {
        let parts = action.split(separator: ":", maxSplits: 1).map(String.init)
        let argument = parts.count > 1 ? parts[1] : ""
        switch parts[0] {
        case "send":
            try? await client.send(sessionId, text: argument)
        case "steer":
            try? await client.steer(sessionId, text: argument)
        case "stop":
            try? await client.stop(sessionId)
        case "pause":
            try? await client.pause(sessionId)
        case "queue":
            _ = try? await client.queue(sessionId, text: argument)
        case "start-now":
            try? await client.start(sessionId)
        case "resume":
            try? await client.resume(sessionId)
        case "approve", "deny":
            if let approval = current.fold.items.lazy.compactMap({ entry -> ApprovalItem? in
                if case .approval(let a) = entry.item, a.allowed == nil { return a } else { return nil }
            }).last {
                try? await client.approve(sessionId, requestId: approval.request.requestId, allow: parts[0] == "approve", choices: approval.request.choices)
            }
        case "answer":
            if let question = current.fold.items.lazy.compactMap({ entry -> QuestionItem? in
                if case .question(let q) = entry.item, !q.resolved { return q } else { return nil }
            }).last {
                try? await client.answer(sessionId, requestId: question.request.requestId, answers: question.request.questions.map { _ in [argument] })
            }
        case "start-build" where session.threadType == .planning:
            if let built = try? await client.implementPlan(sessionId, type: .implementation, provider: session.provider, model: session.model, reasoning: session.reasoning) { pushed = ThreadScreenRoute(sessionId: built.id) }
        case "rename":
            try? await client.rename(sessionId, title: argument)
        case "pin":
            try? await client.setPinned(sessionId, true)
        case "archive", "archive-remove":
            try? await client.setArchived(sessionId, true)
        case "remove-resources":
            _ = try? await client.removeResources(sessionId)
        case "stop-step":
            if let step = client.batchState(sessionId).map(BatchSteps.liveSteps)?.first(where: { $0.status == .running }) {
                _ = try? await client.stopBatchStep(sessionId, stepId: step.id)
            }
        case "set-master":
            try? await client.setMaster(sessionId, session.isMaster != true)
        case "draft":
            draftSeed = argument
        default:
            break
        }
    }

    /// The body in its pose, below the status line: the history line, the
    /// segment bar when the rule shows it, then the transcript alone or the
    /// pager; the dock hangs off this view in every mode, so a fold never
    /// re-creates the field.
    ///
    /// Beside: `pane` is the diff drawn beside the chat (nil: none drawn). In one segment the body is one row, the
    /// optional pane leading and the transcript after it, so the transcript keeps its place in the tree when the
    /// pane comes or goes; over a pager the pane lies on the hero's page (`pager`). Either way the dock is the same
    /// view, under the chat's column.
    ///
    /// `paged`: the kind pages somewhere (a hero beside its chat). Its body is the pager whatever this frame's segments
    /// are, so an orchestration's log, alone in the desk, is the same keyed page it is beside the fleet elsewhere.
    private func posed(width: CGFloat, mode: ThreadLayoutMode, columns: TwoPaneColumns, division: CGRect?, barShown: Bool, pane: EditPush?,
                       segments: [ThreadSegment], segment: ThreadSegment, kind: ThreadKind, phase: ThreadPhase, paged: Bool) -> some View {
        let flags = client.thread(sessionId)?.flags
        let hidesDock = boardSelecting && segment == .board && mode != .twoPane
        return VStack(spacing: 0) {
            if flags?.isLoadingHistory == true || flags?.historyError != nil {
                Text(flags?.historyError ?? "Loading earlier board history…")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, Layout.textEdge)
                    .padding(.vertical, 8)
                    .accessibilityIdentifier("board-history-status")
            }
            if barShown {
                // Leaves on the collapse curve and returns the way a row appears (folded landscape, the field focused).
                // The dot is the model's one published answer (`dotSegment`), and the pager's offset is the bar's own
                // read (`PagerProgress`): neither a row landing nor a swipe's frame runs this pass.
                SegmentBar(segments: segments, selected: segment, dot: model.dotSegment, pager: pagerProgress, itemTitle: shownItem?.title) { select($0) }
                    #if DEBUG
                    .padRowFoot("segments.bottom")
                    #endif
                    .transition(Motion.appear(reduced: reduceMotion))
            }
            if mode == .single, !paged {
                if DeskDevice.pad {
                    HStack(spacing: 0) {
                        if let pane {
                            besidePane(pane, width: columns.hero)
                            Hairline(axis: .vertical)
                                .ignoresSafeArea([.container, .keyboard], edges: .bottom)
                        }
                        // The lone transcript reads at the chat's measure: centred in the desk, its rows on the column.
                        transcript(measured: true)
                            .pageMeasure(.chat)
                            #if DEBUG
                            // Its measure notes in the detail's space: past the pane when one stands beside it.
                            .environment(\.pageMeasureOrigin, pane == nil ? 0 : columns.hero + columns.gap)
                            #endif
                    }
                } else {
                    // Off the iPad (fixed at launch): the lone transcript exactly as it is on master.
                    transcript(measured: true)
                }
            } else {
                pager(segments: segments, shown: segment, kind: kind, phase: phase, width: width, mode: mode, columns: columns, pane: pane)
            }
        }
        .animation(reduceMotion ? Motion.crossFade : Motion.collapse, value: barShown)
        // Measured inside the bar's inset: where the dock (and a keyboard under it) begins.
        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { bodyBottom = $0 }
        .tcBottomBar(fade: false) {
            // The dock stays mounted so the field keeps its words. Its fade can reach past the
            // frame while the dock is visible.
            dock(session: sessionId, width: width, mode: mode, columns: columns, paneShown: pane != nil)
                .frame(height: hidesDock ? 0 : nil, alignment: .top)
                .opacity(hidesDock ? 0 : 1)
                .allowsHitTesting(!hidesDock)
                .accessibilityHidden(hidesDock)
                // Where the dock starts, for the board: plain storage it samples, so the edge moving (a line wrap, each
                // frame of the keyboard) runs no body. Written whichever page shows: the board reads it as it comes into view.
                .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minY } action: { dockEdge.top = $0 }
        }
        // The board's own select foot supplies the bottom fade while it has the page.
        .scrollEdgeEffectHidden(hidesDock, for: .bottom)
        // The dock leaves and the keys with it: the flag reaches the field now that the dock compares it (`BottomDock.==`).
        .onChange(of: hidesDock) { _, hidden in if hidden { composerFocused = false } }
        // A paging scroll view's offset does not follow a container resize on its own: the page is re-asserted.
        .onChange(of: width) { settlePager(on: segment) }
        .onChange(of: mode) { settlePager(on: segment) }
        // The split's sidebar arrives as an inset after the width: the offset it leaves is no page.
        .onChange(of: pagerInset) { settlePager(on: segment) }
        // The dot's frame: the model works the dot out when this moves or a row is seen, and this pass reads its answer alone.
        .onChange(of: SegmentDot.Frame(segments: segments, undecidedSeq: phase.undecidedSeq, shown: segment, mode: mode), initial: true) { _, now in
            model.place(now)
        }
        // Both segments are on screen in two-pane: everything that lands is seen, and the dot has nothing to mark.
        .onChange(of: mode, initial: true) {
            twoPaneShown = mode == .twoPane
            if mode == .twoPane { for each in segments { model.saw(each, lastSeq: current.fold.lastSeq) } }
        }
        .background {
            SeqWatch(thread: client.thread(sessionId)) { lastSeq in
                if mode == .twoPane { for each in segments { model.saw(each, lastSeq: lastSeq) } }
            }
        }
        // An open pane's watch, on an iPad alone: the desk's width and panel are read there, never in this body.
        .besideWatch(beside, bodyWidth: width, hairline: Hairline.thickness(scale: displayScale))
        #if DEBUG
        .onChange(of: poseRecord(width: width, mode: mode, columns: columns, division: division, barShown: barShown), initial: true) { _, record in
            TestHooks.recordPose(sessionId: sessionId, record)
            // The Duo proof's notes: the panes, and the transcript's text column.
            LayoutProbe.note("columns", mode == .twoPane ? "\(Int(columns.hero)),\(Int(columns.gap)),\(Int(columns.chat))" : "\(mode)")
            let read = pane != nil ? columns.chat : width
            let measure = mode == .single ? min(read - 2 * ReadingMeasure.edge, ReadingMeasure.cap(for: segment)) : (mode == .twoPane ? columns.chat : width) - 2 * ReadingMeasure.edge
            LayoutProbe.note("measure", String(Int(measure.rounded())))
        }
        // The pad proof's Beside notes (pad_check.py --explain), owned while this screen is on screen in the desk and
        // gone when it leaves, the desk goes or the pane closes (Frame's `padNotes`).
        // Written by the screen on screen alone, so a hidden screen of the same thread never overwrites them.
        .padNotes(frame.isDesk && model.visible ? besideNotes(hero: segments.first, paneOpen: beside?.pane != nil, paneDrawn: pane != nil, mode: mode, columns: columns) : nil)
        // Where the body starts on screen: the composer's edges are checked against the column from here.
        .layoutProbeFrame("body.frame")
        #endif
    }

    /// The dock: under the chat column in two-pane (the hero's width is left
    /// clear and untouchable), at most the measure's width and centred in
    /// single, the whole width in the pager; lifted by `barInset` when a
    /// system bar floats inside the window's bar region.
    ///
    /// It takes the session's id and nothing of its meta: what the dock draws of the session is read by its own
    /// host (`DockHost`), so a meta push or a change of the thread's dock state runs that and never this screen.
    private func dock(session id: String, width: CGFloat, mode: ThreadLayoutMode, columns: TwoPaneColumns, paneShown: Bool) -> some View {
        HStack(spacing: 0) {
            // Beside the hero, or beside a diff's pane: the dock stays under the chat's column.
            if mode == .twoPane || paneShown {
                // A fixed height: a flexible one would grow the bar to the whole screen and leave the body nothing.
                Color.clear
                    .frame(width: columns.hero + columns.gap, height: 1)
                    .allowsHitTesting(false)
            }
            DockHost(client: client, sessionId: id, focused: $composerFocused, regularWidth: regularWidth, seed: draftSeed) { pushed = $0 }
                // Frame's: on an iPad the dock's ground and fade reach the chat column's sides; only its content is capped.
                .padOnly { $0.environment(\.bottomFadeReach, max(0, ((mode == .twoPane || paneShown ? columns.chat : width) - dockCap(width: width, mode: mode, columns: columns, paneShown: paneShown)) / 2)) }
                .frame(maxWidth: DeskDevice.pad ? dockCap(width: width, mode: mode, columns: columns, paneShown: paneShown) : mode == .single ? ReadingMeasure.columnFrame(width: width) : .infinity)
                #if DEBUG
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { TestHooks.recordDock(height: $0, focused: TestHooks.open == "composer") }
                #endif
                // On an iPad, centred in the chat's own column; a phone's dock is master's.
                .padOnly { $0.frame(maxWidth: .infinity) }
        }
        .frame(maxWidth: .infinity)
        .padding(.bottom, bar.inset)
        #if DEBUG
        // The whole bar the scroll edge effect spans: the dock and the inset a floating bar adds.
        .layoutProbeFrame("dock.bar.frame")
        #endif
        .background {
            // The probe's first report lands a run loop after the screen mounts, in the middle of its push. It goes to
            // `BarRegion`, which writes a value only when it differs and is read only by what draws it.
            BarRegionProbe { region, safeArea in bar.report(region: region, safeArea: safeArea) }
        }
    }

    /// The dock's widest: the chat's column and its edges under a lone chat; in the desk a chat page's too, beside its
    /// hero or across the pager; elsewhere the whole width, as it was.
    private func dockCap(width: CGFloat, mode: ThreadLayoutMode, columns: TwoPaneColumns, paneShown: Bool) -> CGFloat {
        let chat = mode == .twoPane || paneShown ? columns.chat : width
        if mode == .single { return ReadingMeasure.columnFrame(width: chat) }
        return frame.isDesk ? ReadingMeasure.columnFrame(width: chat) : .infinity
    }

    /// After a width or mode change the page is re-asserted with no
    /// animation, now and once the fold's steps are over; position reports
    /// in between are the resize's and never choose a segment. Outside the
    /// desk each change runs its own settle, as it always did; in the desk
    /// the asks are coalesced (`PagerSettle`).
    private func settlePager(on segment: ThreadSegment) {
        guard frame.isDesk, let deskSettle else {
            // Each write checks the ask is still the newest, after the frame's delay too: his tap between them wins.
            phoneSettle.task?.cancel()
            pagerSettling = true
            let ticket = phoneSettle.settle.ask()
            let settle = phoneSettle
            settle.task = Task { @MainActor in
                await reassert(segment, ticket: ticket, in: settle)
                try? await Task.sleep(for: .milliseconds(Self.pagerSettleMs))
                await reassert(segment, ticket: ticket, in: settle)
                if settle.settle.current(ticket) { pagerSettling = false }
            }
            return
        }
        let ticket = beginSettle(deskSettle, hold: Double(Self.pagerSettleMs) / 1000)
        deskSettle.task = Task { @MainActor in
            await reassert(segment, ticket: ticket, in: deskSettle)
            try? await Task.sleep(for: .milliseconds(Self.pagerSettleMs))
            await reassert(segment, ticket: ticket, in: deskSettle)
            await endSettle(ticket, in: deskSettle)
        }
    }

    /// One settle at a time in the desk: a width, a mode and an inset change in one pass (a panel's open, a turn) each
    /// ask, only the newest ask's task writes the page, and the settle holds to the latest deadline any ask set, so a
    /// segment list's quick ask never ends a width's 650 ms early.
    private func beginSettle(_ desk: DeskSettle, hold: Double) -> Int {
        desk.task?.cancel()
        pagerSettling = true
        return desk.settle.ask(now: ProcessInfo.processInfo.systemUptime, hold: hold)
    }

    /// The newest ask ends the settle once the hold is over.
    private func endSettle(_ ticket: Int, in desk: DeskSettle) async {
        let wait = desk.settle.remaining(now: ProcessInfo.processInfo.systemUptime)
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        if desk.settle.current(ticket) { pagerSettling = false }
    }

    /// As `settlePager(on:)`, on the segment chosen when the reassert runs (an item an agent just opened, or Chat
    /// for words just sent here), else the page shown.
    private func settlePager(onChosenIn segments: [ThreadSegment]) {
        guard frame.isDesk, let deskSettle else {
            pagerSettling = true
            Task { @MainActor in
                let chosen = model.chosen.flatMap { segments.contains($0) ? $0 : nil }
                if let target = chosen ?? page { await reassert(target) }
                pagerSettling = false
            }
            return
        }
        let shown = page
        let ticket = beginSettle(deskSettle, hold: 0)
        deskSettle.task = Task { @MainActor in
            let chosen = model.chosen.flatMap { segments.contains($0) ? $0 : nil }
            if let target = chosen ?? shown ?? deskSettle.asserting ?? page { await reassert(target, ticket: ticket, in: deskSettle) }
            await endSettle(ticket, in: deskSettle)
        }
    }

    /// Outside the desk: the re-assertion as it always was, one per change.
    private func reassert(_ segment: ThreadSegment) async {
        Motion.withoutAnimation { page = nil }
        try? await Task.sleep(for: .milliseconds(16))
        Motion.withoutAnimation { page = segment }
    }

    /// `scrollPosition(id:)` scrolls only when the id changes, so the page goes to nil for a frame and back. A
    /// superseded ask writes nothing; one superseded between its two writes leaves the page to the newer ask.
    private func reassert(_ segment: ThreadSegment, ticket: Int, in desk: DeskSettle) async {
        guard desk.settle.current(ticket) else { return }
        desk.asserting = segment
        Motion.withoutAnimation { page = nil }
        try? await Task.sleep(for: .milliseconds(16))
        guard desk.settle.current(ticket) else { return }
        Motion.withoutAnimation { page = segment }
    }

    /// A fold resizes in steps about 200 ms apart (the transcript's reflow holds 600 ms past the last).
    private static let pagerSettleMs = 650

    #if DEBUG
    /// The Beside notes in the desk: which pane stands, and its and the chat's widths while one does.
    private func besideNotes(hero: ThreadSegment?, paneOpen: Bool, paneDrawn: Bool, mode: ThreadLayoutMode, columns: TwoPaneColumns) -> [String: String] {
        // Terminal once decided (`BesideRules.note`): `pending` while the launch hook still waits, `pushed` while the open
        // diff is the push (the pushed screen keeps saying so, `BesidePushedNote`).
        let note = BesideRules.note(frame: frame, hookWaiting: BesideLaunch.shared.waiting, pushed: beside?.slot.pushed != nil,
                                    paneOpen: paneOpen, paneDrawn: paneDrawn, hero: hero, mode: mode)
        // The widths only once something stands beside the chat: `pending` has none.
        guard note == "diff" || note == "file" else { return ["beside": note] }
        return ["beside": note, "beside.width": String(Int(columns.hero.rounded())), "chat.width": String(Int(columns.chat.rounded()))]
    }

    private func poseRecord(width: CGFloat, mode: ThreadLayoutMode, columns: TwoPaneColumns, division: CGRect?, barShown: Bool) -> TestHooks.PoseRecord {
        typealias Record = TestHooks.PoseRecord
        let name = switch mode {
        case .single: "single"
        case .pager: "pager"
        case .twoPane: "twoPane"
        }
        return Record(
            mode: name, width: Record.tenths(width), regularWidth: regularWidth, compactHeight: compactHeight,
            columns: mode == .twoPane ? Record.Columns(hero: Record.tenths(columns.hero), gap: Record.tenths(columns.gap), chat: Record.tenths(columns.chat)) : nil,
            division: division.map { Record.Band(x: Record.tenths($0.minX), y: Record.tenths($0.minY), width: Record.tenths($0.width), height: Record.tenths($0.height)) },
            segmentBarShown: barShown,
            dockWidth: Record.tenths(mode == .single ? ReadingMeasure.columnFrame(width: width) : mode == .twoPane ? columns.chat : width),
            barInset: Record.tenths(bar.inset),
            pagerContainer: Record.tenths(pagerContainer), pagerInset: Record.tenths(pagerInset), pagerOffset: Record.tenths(pagerOffset))
    }
    #endif

    /// The segments in one horizontal scroll view in both modes (the same
    /// `ForEach` and ids, so nothing re-mounts on a fold): the pager pages
    /// each the body's width, swiped; two-pane gives the hero and the chat
    /// their columns with the hairline (or the fold's band, drawn as nothing)
    /// between them and the scroll disabled. In two-pane the hero runs to
    /// the screen's bottom under the dock's clear half and ignores the
    /// keyboard, like a desktop board beside its chat: in two-pane the pager
    /// runs to the window's bottom edge, the hero keeps the home indicator
    /// as a content margin, and the chat page pads back the dock and the
    /// keyboard it would have been inset by. Every one of these is a value
    /// that is zero in the pager, never a branch, so a fold changes no
    /// view's identity.
    ///
    /// Beside: a diff's pane (`pane`) lies over the hero's page at the hero's column; the hero under it reads nothing
    /// (`HeroGate`), takes no touch and is hidden from VoiceOver, and comes back as it was when the pane closes. In
    /// two panes in the desk a board draws a waiting card as one line (`\.boardCardLine`).
    private func pager(segments: [ThreadSegment], shown: ThreadSegment, kind: ThreadKind, phase: ThreadPhase,
                       width: CGFloat, mode: ThreadLayoutMode, columns: TwoPaneColumns, pane: EditPush?) -> some View {
        let twoPane = mode == .twoPane
        let chatInset = twoPane ? max(0, pagerBottom - bodyBottom) : 0
        // iPad, two panes: the pager runs past the home indicator and `chatInset` can read 0 (the body's foot measured
        // there too), so the chat page lost the window's bottom inset the lone chat keeps and its last row sat under
        // the dock's fade (council 5a). It pads back at least that.
        // The window's safe area is read in two panes alone here and below, so its first report runs no pager's pass.
        let chatFoot = DeskDevice.pad && twoPane ? max(chatInset, bar.safeBottom) : chatInset
        let cardLine = BesideRules.cardIsLine(frame: frame, mode: mode) ? beside : nil
        // One page alone (an orchestration's log in the desk): a pane stands beside it, never over it.
        let lone = segments.count == 1
        let shownIndex = segments.firstIndex(of: shown)
        #if DEBUG
        let _ = LayoutProbe.note("chatInset", String(Int(chatInset.rounded())))
        let _ = DeskDevice.pad ? LayoutProbe.note("chatFoot", String(Int(chatFoot.rounded()))) : ()
        #endif
        return ScrollView(.horizontal) {
            // Top-aligned: in two-pane the hero runs under the dock, and the chat must not centre against it.
            HStack(alignment: .top, spacing: 0) {
                ForEach(Array(segments.enumerated()), id: \.element) { index, segment in
                    let hero = index == 0
                    // A page shows in two-pane, at rest on it, and while a swipe has any of it in view. The two facts of
                    // the pager's offset (`PagerPages`) answer, each written only when it flips: the offset itself is never read here.
                    let onScreen = twoPane || PagerPages.onScreen(index, shown: shownIndex, inView: pagesInView)
                    // A pane beside the chat covers the hero: its reads rest until the pane closes.
                    let covered = hero && pane != nil && !lone
                    // At rest on this page (always, in two panes): what a board counts as read is judged only then.
                    let atRest = twoPane || PagerPages.atRest(index, shown: shownIndex, inView: pagesInView, rest: pageAtRest)
                    // In two panes the dock sits under Chat alone and nothing covers the board's foot: it is handed no
                    // dock edge and reads to its own list's foot. The pager's foot is no measure of it: the pager ends
                    // above the bottom bar's inset (894 pt on the 13-inch iPad) while the board's list runs on to
                    // 1,012 pt, which hid a rule in plain view (R3-S6).
                    let page = body(for: segment, kind: kind, phase: phase, onScreen: onScreen && !covered, atRest: atRest, edge: twoPane ? nil : dockEdge, lone: lone)
                        // A page that is not the transcript (the list does this itself, `ListScroll`): with the composer
                        // open, its scroll's drag down and a tap on its space put the keyboard away.
                        .modifier(PageKeysAway(on: composerFocused && !segment.isTranscript))
                    if DeskDevice.pad {
                        page
                            .environment(\.boardCardLine, cardLine)
                            // Where this page starts in the detail, for its measure notes (`BesideRules.pageOrigin`).
                            #if DEBUG
                            .environment(\.pageMeasureOrigin, BesideRules.pageOrigin(index: index, twoPane: twoPane, lone: lone, paneDrawn: pane != nil, columns: columns))
                            #endif
                            .accessibilityHidden(covered)
                            .allowsHitTesting(!covered)
                            // A hero beside the chat runs to the window's foot under the dock's clear side: it stops at
                            // the home indicator (its scroll and anything pinned to its foot, a deck's page count), and
                            // the dock's soft edge is the chat's alone, never laid over the hero.
                            .safeAreaPadding(.bottom, hero ? (twoPane ? bar.safeBottom : 0) : chatFoot)
                            .scrollEdgeEffectHidden(twoPane && hero, for: .bottom)
                            // A UIKit scroller inside the hero (PDFKit's, a web view's) does the same (`hidesFootEdge`).
                            .environment(\.besideColumn, twoPane && hero)
                            // A lone page gives the pane its column and reads beside it.
                            .padding(.leading, lone && pane != nil ? columns.hero + columns.gap : 0)
                            .overlay(alignment: .leading) {
                                if hero, let pane {
                                    HStack(spacing: 0) {
                                        besidePane(pane, width: columns.hero)
                                        if lone {
                                            Hairline(axis: .vertical)
                                                .ignoresSafeArea([.container, .keyboard], edges: .bottom)
                                        }
                                    }
                                }
                            }
                            .frame(width: twoPane ? (hero ? columns.hero : columns.chat) : width)
                            .id(segment)
                    } else {
                        // Off the iPad (fixed at launch): each page exactly as it was.
                        page
                            .contentMargins(.bottom, twoPane && hero ? bar.safeBottom : 0, for: .scrollContent)
                            .safeAreaPadding(.bottom, hero ? 0 : chatInset)
                            .frame(width: twoPane ? (hero ? columns.hero : columns.chat) : width)
                            .id(segment)
                    }
                    if twoPane, hero {
                        if columns.gapIsDivision {
                            Color.clear.frame(width: columns.gap)
                        } else {
                            Hairline(axis: .vertical)
                        }
                    }
                }
            }
            .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging)
        .scrollPosition(id: $page)
        // His finger on the pager (a swipe, not a scroll the code made) supersedes a pending settle, as a tap does.
        .onScrollPhaseChange { _, phase in
            if phase == .tracking || phase == .interacting { supersedePhoneSettle() }
        }
        .scrollDisabled(twoPane)
        .scrollIndicators(.hidden)
        .frame(width: width)
        // A scroll view shows its content under the safe area: in the Duo's split the next page peeked
        // into the trailing column beside the detail. Clip the sides only; the transcript still runs
        // under the bars above and below. A clip to a rectangle, where a mask drew the whole pager
        // into an offscreen pass each frame for the same pixels.
        .clipShape(SideClip())
        .ignoresSafeArea(twoPane ? [.container, .keyboard] : [], edges: .bottom)
        // iPad: the pager's own bottom edge would lie over the hero, its paper and its page count; each chat page keeps
        // its transcript's.
        .besidePagerEdge(hidden: twoPane || pane != nil)
        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { pagerBottom = $0 }
        // The segment bar's pill rides on this: the offset in pages, every frame of a swipe. In a split the
        // sidebar's safe area reaches the scroll view as a leading content inset, so page 0 sits at -inset.
        // The offset goes to the pill's own holder; the pages get the two facts they read of it, written only when
        // one flips (a page enters or leaves, the pager comes to rest or leaves it), so a swipe's frame runs no pass here.
        .onScrollGeometryChange(for: CGFloat.self) { geometry in
            geometry.containerSize.width > 0
                ? (geometry.contentOffset.x + geometry.contentInsets.leading) / geometry.containerSize.width : 0
        } action: { _, progress in
            pagerProgress.pages = progress
            let inView = PagerPages.inView(progress: Double(progress))
            if inView != pagesInView { pagesInView = inView }
            let rest = PagerPages.atRest(progress: Double(progress))
            if rest != pageAtRest { pageAtRest = rest }
        }
        .onScrollGeometryChange(for: CGFloat.self) { $0.contentInsets.leading } action: { _, now in pagerInset = now }
        #if DEBUG
        .onScrollGeometryChange(for: CGFloat.self) { $0.containerSize.width } action: { _, now in pagerContainer = now }
        .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.x } action: { _, now in pagerOffset = now }
        #endif
    }

    /// The diff's pane (Desk/DiffBeside.swift) over the open diff's one model (`BesideState`), which the push it may
    /// become draws too; keyed by that model, so another file starts from its own load. It runs to the window's foot
    /// under the dock's clear side, as a hero beside the chat does.
    @ViewBuilder
    private func besidePane(_ pane: EditPush, width: CGFloat) -> some View {
        if let beside, let model = beside.paneModel {
            DiffBeside(model: model, path: pane.route.card.path, footInset: bar.safeBottom) { beside.close() }
                .frame(width: width)
                .ignoresSafeArea([.container, .keyboard], edges: .bottom)
                // The dock's soft edge is the chat's alone: none over the diff under the dock's clear side.
                .scrollEdgeEffectHidden(true, for: .bottom)
                .id(ObjectIdentifier(model))
        }
    }

    /// One segment's page. A hero that draws the session's meta (a board, the plan, the fleet, the looks, the
    /// sources) is handed it by a view that reads it (`WithSession`), with the polled file read there too: a meta
    /// push or a new poll runs that page and never the pager. `edge` is the dock's top where a dock lies under
    /// the master's board, nil in two panes.
    @ViewBuilder
    private func body(for segment: ThreadSegment, kind: ThreadKind, phase: ThreadPhase, onScreen: Bool, atRest: Bool = true, edge: DockEdge?, lone: Bool = false) -> some View {
        let held = client.thread(sessionId)
        let running = phase.running
        switch segment {
        case .item:
            ItemPage(client: client, sessionId: sessionId, selected: Bindable(model).itemId, onAsk: { select(.chat) })
        case .chat, .log:
            if DeskDevice.pad {
                // In the desk a chat page reads at the chat's measure too, beside its hero or alone in the pager; a lone
                // page (a Work chat with no item open) reads at it at every width, as the lone chat does. One view for
                // both, so an item opening or closing keeps the transcript where it is.
                transcript(measured: frame.isDesk || lone)
                    .pageMeasure(.chat)
            } else {
                // Off the iPad (fixed at launch): the chat page as it is on master.
                transcript()
            }
        case .board:
            if kind == .master {
                // The board reads its session itself and asks this screen through one reference (`MasterActions`, set
                // in `wire`): its inputs compare equal through every pass here, so SwiftUI skips it.
                MasterView(client: client, sessionId: sessionId, onScreen: onScreen, atRest: atRest, dockEdge: edge, actions: masterActions)
            } else {
                WithSession(client: client, sessionId: sessionId) { session in
                    ImplementationBoardView(client: client, sessionId: sessionId, session: session, held: held, onScreen: onScreen, document: model.document)
                }
            }
        case .plan:
            if kind == .projectPlan {
                WithSession(client: client, sessionId: sessionId) { session in
                    ProjectPlanView(client: client, sessionId: sessionId, session: session, document: model.document, running: running)
                }
            } else {
                WithSession(client: client, sessionId: sessionId) { session in
                    planPage(session: session, running: running)
                }
            }
        case .fleet:
            WithSession(client: client, sessionId: sessionId) { session in
                FleetView(client: client, sessionId: sessionId, session: session, held: held, onScreen: onScreen)
            }
        case .looks:
            WithSession(client: client, sessionId: sessionId) { session in
                LooksPage(client: client, sessionId: sessionId, session: session)
            }
        case .sources:
            WithSession(client: client, sessionId: sessionId) { session in
                SourcesView(client: client, sessionId: sessionId, session: session, held: held, onScreen: onScreen, document: model.document)
            }
        }
    }

    /// A planning thread's page: the plan, and once it is complete the plan flow's header row (the state line and
    /// Start or the build chip).
    @ViewBuilder
    private func planPage(session: SessionMeta?, running: Bool) -> some View {
        let flow = session.map { PlanFlowState.of($0, session: { client.session($0) }) } ?? .open
        if flow == .open {
            PlanView(sessionId: sessionId, document: model.document, running: running)
        } else {
            PlanView(sessionId: sessionId, document: model.document, running: running) {
                PlanStatusLine(state: flow)
            } action: {
                PlanAction(client: client, state: flow, onStart: { starting = true }, onOpen: { pushed = ThreadScreenRoute(sessionId: $0) })
            }
        }
    }

    /// The transcript once the client holds the thread (its cached tail is
    /// read first); until then its room is kept and nothing is drawn.
    @ViewBuilder
    private func transcript(measured: Bool = false) -> some View {
        if let held = client.thread(sessionId) {
            TranscriptView(client: client, sessionId: sessionId, thread: held, targetSeq: landingSeq, measured: measured, landingAsk: landingAsk &+ jumpAsk)
                // One closure for the screen's life (`AgentsOpener`): a fresh one on every pass compared unequal and
                // ran the working line, which reads it, again.
                .environment(\.openAgents, agentsOpener.open)
        } else {
            Color.clear
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

/// A diff the thread screen opened by its own action (`ThreadScreen.openEdit(seq:)`): the host its thread is on, so
/// a subagent's screen opens its root's file from the root's host.
struct EditPush: Hashable, Identifiable {
    let environmentId: String
    let route: DiffRoute

    var id: Self { self }

    /// The diff of the whole file the edit at `seq` changed in the thread, summed over its edits of that file as the
    /// panel's Changes counts them (`ThreadChanges.sameFile`). Read once, at the tap; nil when `seq` is no edit.
    @MainActor
    static func file(of seq: Int, client: EnvironmentClient, sessionId: String) -> EditPush? {
        guard let state = client.thread(sessionId)?.value else { return nil }
        let edits = ThreadChanges.edits(in: state.fold.items)
        let seqs = Set(ThreadChanges.sameFile(as: seq, in: edits, root: client.session(sessionId)?.cwd))
        let tools = state.fold.items.compactMap { entry -> ToolItem? in
            guard case .tool(let tool) = entry.item, seqs.contains(tool.seq) else { return nil }
            return tool
        }
        guard let newest = tools.last, let path = Board.editPath(newest) else { return nil }
        return EditPush(environmentId: client.environment.id, route: DiffRoute(sessionId: sessionId, card: Board.wholeChange(path: path, edits: tools)))
    }
}

/// The desk's settle of the pager on an iPad, and the phone's of a page laid out late: the coalescing rule
/// (`PagerSettle`), the newest ask's task, and the page that ask is putting back. Plain storage: nothing here is drawn.
@MainActor
final class DeskSettle {
    var settle = PagerSettle()
    var task: Task<Void, Never>?
    var asserting: ThreadSegment?
}

/// What the proof opens on launch (DEBUG, `TC_TEST_OPEN`).
enum LaunchPush: Hashable, Identifiable {
    case diff(DiffRoute)
    case page(HtmlRenderRoute)
    case agent(ThreadScreenRoute)

    var id: Self { self }
}

/// Routes the thread screens push. A subagent's detail is the same screen
/// over the child's own transcript.
struct ThreadScreenRoute: Hashable {
    let sessionId: String
    var targetSeq: Int? = nil
    /// The host the thread lives on when it is not this screen's (an agent
    /// spawned on the paired Mac); nil for this screen's host.
    var environmentId: String? = nil
}

/// Per-screen state: the segment chosen (remembered per thread), the plan or
/// report file polled while the screen shows, and what the user has seen on
/// each segment for the dot. Every rule is `SegmentRules`; this holds state.
///
/// What a body reads of it is narrow on purpose. `session` is the session's facts, assigned only when one moves;
/// `documentFacts` is what the frame reads of the file, worked out as it lands; `dotSegment` is the dot's
/// answer, written only when it differs. What moves at every row (what he has seen) is kept outside observation.
@Observable
final class ThreadScreenModel {
    let sessionId: String
    private(set) var chosen: ThreadSegment?
    /// The Work item the Item segment shows (milestone 47); nil is the first open.
    var itemId: String?
    var visible = false
    /// What the screen reads of its session (`SessionFacts`): the meta's every other field is read by the views that draw it.
    private(set) var session: SessionFacts
    private(set) var document: String?
    /// What the frame reads of `document`: whether it has words, whether the report is complete.
    private(set) var documentFacts = DocumentFacts()
    /// The inactive segment holding an undecided card he has not looked at; nil for none, and in two panes.
    private(set) var dotSegment: ThreadSegment?
    /// What he has seen on each segment and the frame the dot is judged in. A row landing on the segment in view
    /// moves this at every row, and nothing he can see: no body reads it.
    @ObservationIgnored private var dot = SegmentDot()

    /// `session`: the meta as the client holds it when the screen opens, so the first pass frames the right thread.
    init(sessionId: String, session: SessionMeta? = nil) {
        self.sessionId = sessionId
        self.session = SessionFacts(session)
        chosen = TestHooks.segment ?? UserDefaults.standard.string(forKey: Self.key(sessionId)).flatMap(ThreadSegment.init(rawValue:))
    }

    private static func key(_ id: String) -> String { "thread.segment.\(id)" }

    /// A thread his words were just sent to from elsewhere (Ask from a file) opens on its Chat, as if he had chosen it.
    static func land(_ sessionId: String, on segment: ThreadSegment) {
        UserDefaults.standard.set(segment.rawValue, forKey: key(sessionId))
    }

    func segment(in segments: [ThreadSegment], phase: ThreadPhase) -> ThreadSegment {
        SegmentRules.segment(chosen: chosen, in: segments, phase: phase)
    }

    func choose(_ segment: ThreadSegment) {
        guard chosen != segment else { return }
        chosen = segment
        UserDefaults.standard.set(segment.rawValue, forKey: Self.key(sessionId))
    }

    /// The session's facts as its meta moves (`SessionWatch`): assigned only when they differ.
    func take(_ facts: SessionFacts) {
        if facts != session { session = facts }
    }

    /// Everything on this segment so far is seen.
    func saw(_ segment: ThreadSegment, lastSeq: Int) {
        dot.saw(segment, lastSeq: lastSeq)
        publishDot()
    }

    /// The frame the dot is judged in moved: the segments, the newest undecided card, the segment shown, the layout.
    func place(_ frame: SegmentDot.Frame) {
        dot.place(frame)
        publishDot()
    }

    private func publishDot() {
        let now = dot.segment
        if now != dotSegment { dotSegment = now }
    }

    /// The plan or report file through `file.read`, polled like the desktop:
    /// 1.5 s while running, 8 s idle, only while the screen shows. A report
    /// that completes while the screen is open moves the user to Sources; one
    /// that was already complete when the screen opened leaves their choice.
    func poll(client: EnvironmentClient, path: String?, running: Bool) async {
        guard let path else {
            if document != nil { document = nil }
            if documentFacts != DocumentFacts() { documentFacts = DocumentFacts() }
            return
        }
        while !Task.isCancelled {
            if visible, let text = try? await client.request(Methods.FileRead.self, .init(path: path)), text != document {
                // The report is parsed here, once per file as it lands: the frame's phase asked on every pass of the screen.
                let wasComplete: Bool? = document == nil ? nil : documentFacts.reportComplete
                let facts = DocumentFacts(text)
                document = text
                if facts != documentFacts { documentFacts = facts }
                if wasComplete == false, facts.reportComplete { choose(.sources) }
            }
            try? await Task.sleep(for: .milliseconds(running ? 1_500 : 8_000))
        }
    }
}

/// Its frame's sides and no top or bottom: what peeks past the left and right
/// edges is cut, and the content still runs under the bars above and below.
private nonisolated struct SideClip: Shape {
    /// Past any screen's height.
    static let reach: CGFloat = 4_000

    func path(in rect: CGRect) -> Path {
        Path(rect.insetBy(dx: 0, dy: -Self.reach))
    }
}

/// The closure the transcript's environment holds for its working line's way to the agents list, made once.
/// A closure made on each pass of the screen compared unequal to the last, so the working line (which reads the
/// environment's) ran again at every pass. The screen sets `run` on each pass (`ThreadScreen.wire`); `open` is
/// the one value handed down, and nothing observes either.
private final class AgentsOpener {
    var run: () -> Void = {}
    private(set) lazy var open: () -> Void = { [weak self] in self?.run() }
}

/// What the bar probe reports (`BarRegionProbe`): what a bar floating inside the window's bar region adds under
/// the dock (`Duo.barInset`), and the window's bottom safe area (the home indicator). The probe's first report
/// lands a run loop after the screen mounts, in the middle of its push, and as two `@State` writes it ran the
/// whole screen there. Held here, each value is written only when it differs and runs only what reads it: the
/// inset the dock, the safe area two panes and a diff's pane. On a phone's pager that first report runs nothing.
@Observable
private final class BarRegion {
    private(set) var inset: CGFloat = 0
    private(set) var safeBottom: CGFloat = 0

    func report(region: CGFloat, safeArea: CGFloat) {
        let inset = Duo.barInset(region: region, safeArea: safeArea)
        if inset != self.inset { self.inset = inset }
        if safeArea != safeBottom { safeBottom = safeArea }
    }
}

/// A part of the screen that draws the session's whole meta (the menu, a hero page, a sheet): it reads the meta
/// here and hands it on, so the meta's every push runs this view and what it builds, and never the screen.
private struct WithSession<Content: View>: View {
    let client: EnvironmentClient
    let sessionId: String
    @ViewBuilder let content: (SessionMeta?) -> Content

    var body: some View {
        content(client.session(sessionId))
    }
}

/// A page beside the transcript with the composer open: its scroll's drag puts the keyboard away as the
/// transcript's does, and so does a tap on its space (`keysAway`). Off, the page is as it was.
private struct PageKeysAway: ViewModifier {
    let on: Bool

    func body(content: Content) -> some View {
        content
            .scrollDismissesKeyboard(on ? .interactively : .automatic)
            .keysAway(on)
    }
}

private extension ThreadSegment {
    /// The pages the transcript is: the composer belongs to them.
    var isTranscript: Bool { self == .chat || self == .log }
}

/// The dock with what it draws of the session read here: the chrome from the meta, the dock state from the
/// thread. The dock takes the chrome alone and compares equal through every other meta (`BottomDock`), so a
/// push that moves none of it ends in this body.
private struct DockHost: View {
    let client: EnvironmentClient
    let sessionId: String
    @Binding var focused: Bool
    let regularWidth: Bool
    let seed: String?
    /// Opens an agent of the thread that waits on him.
    let open: (ThreadScreenRoute) -> Void

    var body: some View {
        let (session, dock) = hold.draws((client.session(sessionId), client.thread(sessionId)?.dock ?? DockState()), away: scenePhase == .background, hasRows: true)
        let _ = gaveWay
        let work = client.serverWork(of: sessionId)
        VStack(spacing: 0) {
            // Each line over the one below: a dock ground starts with a fade above itself, which would lie on their words.
            ThreadNeedLine(client: client, sessionId: sessionId, open: open)
                .zIndex(2)
            WaitingLine(client: client, sessionId: sessionId)
                .zIndex(1)
            if !work.threads.isEmpty || session?.serverAsks == true {
                ThreadServers(client: client, sessionId: sessionId, work: work, asks: session?.serverAsks == true)
            }
            BottomDock(client: client, sessionId: sessionId, chrome: ComposerChrome(session, pausedBatch: session?.isMaster == true && session?.status == .paused ? client.pausedBatch(of: sessionId) : 0), dock: dock, focused: $focused, regularWidth: regularWidth, seed: seed)
                .equatable()
        }
        .givesWay(hold, phase: scenePhase) { gaveWay += 1 }
    }

    /// The dock stands still under iOS's picture of the app, as the rows over it do.
    @State private var hold = ReturnHold<(session: SessionMeta?, dock: DockState)>()
    @State private var gaveWay = 0
    @Environment(\.scenePhase) private var scenePhase
}

/// Watches the session's meta from a view of its own and hands on what the screen reads of it (`SessionFacts`)
/// when one of the facts moves: the body that reads the meta runs at every push, and the screen that mounts it does not.
private struct SessionWatch: View {
    let client: EnvironmentClient
    let sessionId: String
    let moved: (SessionFacts) -> Void

    var body: some View {
        Color.clear
            .onChange(of: SessionFacts(client.session(sessionId)), initial: true) { _, now in moved(now) }
    }
}

/// Watches the thread's newest seq from a view of its own: the body that
/// reads it runs per row, and the screen that mounts it does not.
private struct SeqWatch: View {
    let thread: ThreadModel?
    let landed: (Int) -> Void

    var body: some View {
        Color.clear
            .onChange(of: thread?.content.lastSeq ?? 0) { _, now in landed(now) }
    }
}

/// A hero's read of its thread (a board, the fleet, the sources). On screen
/// it reads the model's state, so it runs again at every write. Off screen,
/// on the pager's other page, it keeps the state it last read and reads
/// nothing tracked: rows landing in the thread cost it nothing until its
/// page shows again. The kept state shares the thread's arrays until the
/// next write, which copies them once.
@MainActor
final class HeroGate {
    private var kept: ThreadState?

    func state(_ held: ThreadModel?, onScreen: Bool) -> ThreadState {
        guard let held else { return ThreadState() }
        if onScreen {
            kept = nil
            return held.state
        }
        if let kept { return kept }
        let now = held.value
        kept = now
        return now
    }
}
