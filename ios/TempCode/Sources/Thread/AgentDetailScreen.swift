import SwiftUI
import TempCodeClient
import TempCodeContract

/// A subagent's detail (the desktop's AgentDetail): its identity under the
/// bar, its own transcript, and one line at the bottom that steers it while
/// it runs or sends when it is idle. A waiting agent's approval or question
/// card sits at the end of its transcript, where the screen opens. Pushed
/// from any fleet row. `client` is the agent's own host's client, so an
/// agent on the Mac reads from the Mac and the field carries the Mac key's
/// standing; its meta line carries that host's glyph.
struct AgentDetailScreen: View {
    let client: EnvironmentClient
    let agentId: String
    var parentCwd: String?
    @Environment(NavigationRouter.self) private var router
    @Environment(AppModel.self) private var app
    /// iPad: the window's frame; in the desk the detail draws its root's panel and reads at the chat's measure. Read
    /// through `frame` alone.
    @Environment(\.shellFrame) private var shellFrame
    /// DEBUG proof: the launch action ran once on this screen.
    @State private var acted = false
    /// iPad: the shell's stack, where a diff its root's Changes opens is pushed (resolved by the thread screen under it).
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?

    /// The agent's thread as it is now, with nothing tracked: for code that acts (the proof's task). The body
    /// reads the model's flags, the strip's parts read what each draws, and a watch reads the newest seq, so a
    /// row landing runs none of this screen. Never kept past the call (the views below take the thread's model).
    private var current: ThreadState {
        client.thread(agentId)?.value ?? ThreadState()
    }

    /// The frame as this screen reads it: the window's on an iPad; on a phone and the Duo (fixed at launch) the
    /// environment is never read and the detail is master's.
    private var frame: ShellFrame { DeskDevice.pad ? shellFrame : .stack }

    var body: some View {
        let session = client.session(agentId)
        let held = client.thread(agentId)
        // The flags, never the state: this body runs when the thread loads or goes live, not at every row.
        let flags = held?.flags
        // The desk: the root's panel beside the detail, on Agents with this agent chosen as it comes in; the bar spans
        // both. The root is found in the panel's own leaf, so this body looks nothing up.
        VStack(spacing: 0) {
            StatusLine(client: client)
            if let session {
                if frame.isDesk {
                    // In the desk the strip reads on the chat's column with the rows under it.
                    AgentIdentity(agent: session, held: held, parentCwd: parentCwd, environmentId: client.environment.id)
                        .frame(maxWidth: PageMeasure.chat.columnFrame(width: .infinity, frame: frame))
                        .frame(maxWidth: .infinity)
                        #if DEBUG
                        .padRowFoot("identity.bottom") // Frame's probe: a row of chrome under the bar
                        #endif
                    AgentFileRow(client: client, agentId: agentId, working: session.working)
                        .frame(maxWidth: PageMeasure.chat.columnFrame(width: .infinity, frame: frame))
                        .frame(maxWidth: .infinity)
                } else {
                    AgentIdentity(agent: session, held: held, parentCwd: parentCwd, environmentId: client.environment.id)
                        #if DEBUG
                        .padRowFoot("identity.bottom") // Frame's probe: a row of chrome under the bar
                        #endif
                    AgentFileRow(client: client, agentId: agentId, working: session.working)
                }
            }
            // A lone transcript: the reading measure (768 pt, centred) at any width, and the reader's place kept through a size change.
            if let held {
                TranscriptView(client: client, sessionId: agentId, thread: held, measured: true)
                    .padOnly { $0.pageMeasure(.chat) }
            } else {
                Color.clear
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .tcGround()
        .tcBottomBar(fade: false) {
            AgentSendBar(client: client, agentId: agentId, session: session)
                .frame(maxWidth: ReadingMeasure.cap + 2 * ReadingMeasure.edge)
                .frame(maxWidth: .infinity)
        }
        .panelBeside(client: client, sessionId: agentId)
        // The panel's Changes, in the desk within the shell's stack alone.
        .padOnly { $0.environment(\.panelOpenEdit, frame.isDesk && navigator != nil ? { openEdit(seq: $0) } : nil) }
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                // At the bar's leading edge beside Back, as every screen's title is (the principal slot centres
                // it); its ideal width up to the bar's measure, so a long name truncates.
                AgentTitle(agent: session)
                    .frame(maxWidth: Layout.barTitleMax, alignment: .leading)
                    .fixedSize(horizontal: true, vertical: false)
            }
            .sharedBackgroundVisibility(.hidden)
            if PanelBar.showsPanel(frame: frame) {
                ToolbarSpacer(.fixed, placement: .topBarTrailing)
                ToolbarItem(placement: .topBarTrailing) {
                    PanelButton(client: client, sessionId: agentId)
                }
            }
        }
        .tabBarChrome(hidden: true)
        .navigationBarTitleDisplayMode(.inline)
        .tcNavigationBar()
        .environment(\.markdownScope, MarkdownScope(environmentId: client.environment.id, sessionId: agentId))
        .opensLinks(client: client, sessionId: agentId)
        .onAppear {
            router.visible = ThreadKey(environmentId: client.environment.id, sessionId: agentId)
            Task { await client.openThread(agentId) }
            client.markSeen(agentId)
        }
        .onDisappear {
            if router.visible == ThreadKey(environmentId: client.environment.id, sessionId: agentId) { router.visible = nil }
            client.closeThread(agentId)
        }
        // Rows landing: read by a view of its own, so this body does not run for them.
        .background {
            AgentRowsWatch(thread: held) { client.markSeen(agentId) }
        }
        .task(id: "\(flags?.isLoading ?? false)|\(flags?.isLive ?? false)") {
            // DEBUG only: with the agent's detail pushed, the proof's action is the agent's. Once, through the calls the buttons make.
            guard let action = TestHooks.action, TestHooks.open == "agent" || TestHooks.open == "agent-detail",
                  let now = client.thread(agentId)?.flags, !now.isLoading, now.isLive, !acted, session != nil else { return }
            acted = true
            await perform(action)
        }
    }

    /// The root's Changes opened a file: its whole diff, as the thread screen's `openEdit(seq:)` opens it, pushed on
    /// the shell's stack over this detail. The root is looked up here, at the tap, never in the body.
    private func openEdit(seq: Int) {
        let home = PanelHome.root(of: agentId, client: client, registry: app.registry)
        let rootClient = PanelHome.client(home, fallback: client, registry: app.registry)
        guard let navigator, let push = EditPush.file(of: seq, client: rootClient, sessionId: home.session) else { return }
        // The host-qualified value: the thread screen at the stack's root resolves its host (`besideHost`), so the diff
        // loads from the root's host, never this detail's.
        navigator.detailStack.append(push)
    }

    private func perform(_ action: String) async {
        let parts = action.split(separator: ":", maxSplits: 1).map(String.init)
        let argument = parts.count > 1 ? parts[1] : ""
        switch parts[0] {
        case "send":
            try? await client.send(agentId, text: argument)
        case "approve", "deny":
            if let approval = current.fold.items.lazy.compactMap({ entry -> ApprovalItem? in
                if case .approval(let a) = entry.item, a.allowed == nil { return a } else { return nil }
            }).last {
                try? await client.approve(agentId, requestId: approval.request.requestId, allow: parts[0] == "approve", choices: approval.request.choices)
            }
        case "answer":
            if let question = current.fold.items.lazy.compactMap({ entry -> QuestionItem? in
                if case .question(let q) = entry.item, !q.resolved { return q } else { return nil }
            }).last {
                try? await client.answer(agentId, requestId: question.request.requestId, answers: question.request.questions.map { _ in [argument] })
            }
        default:
            break
        }
    }
}

/// Title over the role, as the thread header reads for a subagent.
private struct AgentTitle: View {
    let agent: SessionMeta?

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(agent.map { $0.title.isEmpty ? "Subagent" : $0.title } ?? "Subagent")
                .textStep(.screen)
                .lineLimit(1)
            if let agent {
                Text(agent.agentType.label)
                    .font(.caption)
                    .foregroundStyle(Ink.muted)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// The identity strip (the desktop detail's header): the mark, the meta
/// with its worktree and host, the figures (ticking only while live), the
/// activity line, the stats on their own line when there are any. A
/// hairline closes it.
///
/// It never reads the thread's state: that ran this body, and two walks of every item, at each streamed row.
/// The activity line reads the thread in a view of its own (`AgentLine`); the figures off the rows (the edit
/// totals, the tally, the cost) are counted when a row lands (`AgentRowsWatch`) and kept, so the strip runs when
/// a figure moves and not while words stream.
private struct AgentIdentity: View {
    let agent: SessionMeta
    /// The thread's model (nil until the client holds it), never its state:
    /// a view that kept the state would share its arrays.
    let held: ThreadModel?
    var parentCwd: String?
    let environmentId: String
    /// The figures off the agent's rows as last counted; nil until the first count.
    @State private var counted: Fleet.Stats?

    var body: some View {
        let live = Fleet.isLive(agent.status)
        let emphasized = live || agent.status == .waiting || agent.status == .error || agent.status == .stopped
        // Until the first count lands the strip counts in place, so its first frame has its figures.
        let stats = counted ?? count()
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: Layout.rowGap) {
                AgentStatusMark(status: agent.status, weight: emphasized ? .medium : .regular)
                    // Read with its line: a watching agent's line is the whole of what it does, never after "Watching".
                    .accessibilityHidden(agent.status == .watching)
                    .padding(.top, 1)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        AgentMetaLine(agent: agent, branch: Fleet.branch(cwd: agent.cwd, parentCwd: parentCwd), environmentId: environmentId)
                        Spacer(minLength: 8)
                        if live {
                            Tick(every: 1) { tick in
                                AgentFigures(elapsedMs: Fleet.elapsedMs(agent, now: Int(tick.timeIntervalSince1970 * 1000)), cost: stats.cost)
                            }
                        } else {
                            AgentFigures(elapsedMs: Fleet.elapsedMs(agent, now: Int(Date.now.timeIntervalSince1970 * 1000)), cost: stats.cost)
                        }
                    }
                    AgentLine(agent: agent, held: held, live: live)
                    if !stats.isEmpty {
                        AgentStatsLine(stats: stats)
                    }
                }
            }
            .padding(.horizontal, Layout.textEdge)
            .padding(.vertical, 10)
            Hairline(inset: FleetLayout.textInset)
        }
        .accessibilityElement(children: .combine)
        // A row landed, or the host's own tally or context reading moved: count again.
        .background {
            AgentRowsWatch(thread: held) { recount() }
        }
        .onChange(of: agent.tasks, initial: true) { recount() }
        .onChange(of: agent.context) { recount() }
    }

    /// The figures now, from the thread read with nothing tracked: one walk of its items.
    private func count() -> Fleet.Stats {
        let thread = held?.value ?? ThreadState()
        return Fleet.stats(items: thread.fold.items, tasks: agent.tasks, board: thread.fold.board, context: agent.context)
    }

    /// Kept only when a figure moved, so a row that changes none of them runs nothing.
    private func recount() {
        let next = count()
        if next != counted { counted = next }
    }
}

/// The strip's activity line, read by a view of its own: what the agent is doing is its newest tool or words, so
/// this runs at every write to its thread (a short walk back from the newest item), and the strip around it does not.
private struct AgentLine: View {
    let agent: SessionMeta
    let held: ThreadModel?
    let live: Bool

    var body: some View {
        // The content's marks move with every write to the rows; the rows themselves are then read with nothing tracked.
        let _ = held?.content
        let thread = held?.value ?? ThreadState()
        ActivityLine(line: Fleet.line(status: agent.status, items: thread.fold.items, compacting: thread.fold.board.compacting, activity: agent.activity, statusDetail: agent.statusDetail, busyWith: agent.busyWith), live: live)
    }
}

/// Watches the agent's rows from a view of its own: the body that reads the thread's marks runs at every write,
/// and the view that mounts it does not. `landed` runs when a row lands, and when the fold is made whole again
/// (older rows read in).
private struct AgentRowsWatch: View {
    let thread: ThreadModel?
    let landed: () -> Void

    var body: some View {
        let content = thread?.content
        Color.clear
            .onChange(of: content?.lastSeq ?? 0) { landed() }
            .onChange(of: content?.epoch ?? 0) { landed() }
    }
}

/// A Work subagent's file, one row under its identity (`AgentFile.item`): the kind's glyph and the file's name, as Files
/// draws a file. A tap pushes the reader on the stack this screen is in, so Back returns to the agent on a phone and
/// in the iPad's panel. The session row names an item by id alone, so the root's pane is read on the root's host
/// (walked up `parentId`, as the panel finds its home) when the newest thing names one; until it is found there open,
/// and once it is stale or closed, nothing draws.
private struct AgentFileRow: View {
    let client: EnvironmentClient
    let agentId: String
    let working: SessionMeta.Working?
    @Environment(AppModel.self) private var app
    /// The root and its host's client, found when the newest thing names an item; never looked up in the body.
    @State private var home: PanelHomeFound?

    var body: some View {
        let wanted = working?.things.first?.item
        Group {
            if let home, let item = AgentFile.item(working, in: home.client.work.canvas.items(home.thread.session)) {
                NavigationLink(value: Route.file(environmentId: home.client.environment.id, item: item, sessionId: item.sessionId)) {
                    FilesRowLabel(icon: Self.glyph(item.kind), tint: Self.tint(item.kind), title: ReaderVerbs.title(of: item), fact: "")
                        .padding(.horizontal, Layout.textEdge)
                }
                .buttonStyle(.pressableControl)
                .accessibilityIdentifier("agent-file")
                Hairline(inset: FleetLayout.textInset)
            }
        }
        .task(id: wanted) {
            guard wanted != nil else { return }
            let thread = PanelHome.root(of: agentId, client: client, registry: app.registry)
            let rootClient = PanelHome.client(thread, fallback: client, registry: app.registry)
            home = PanelHomeFound(thread: thread, client: rootClient)
            await rootClient.work.canvas.load(thread.session)
        }
    }

    /// The kind's glyph, Files' where the two share a kind (`FilesGlyph`).
    static func glyph(_ kind: CanvasItem.Kind) -> Icon {
        switch kind {
        case .mail: .envelope
        case .document: .docText
        case .sheet: .tablecells
        case .pdf: .docRichtext
        case .slides: .rectangleOnRectangle
        case .media: .film
        case .browser: .globe
        case .history: .clockArrowCirclepath
        case .meeting: .waveform
        case .form: .checklist
        case .dashboard: .chartBarDocHorizontal
        case .msform: .listBulletRectangle
        case .terminal: .terminal
        case .file, .unknown: .doc
        }
    }

    /// The kind's tint on the glyph alone, Files' (`FilesGlyph.tint`); a kind with none of its own stays muted.
    static func tint(_ kind: CanvasItem.Kind) -> Color {
        switch kind {
        case .document: KindTint.doc
        case .sheet: KindTint.sheet
        case .slides: KindTint.slides
        case .pdf: KindTint.pdf
        case .media: KindTint.video
        case .meeting: KindTint.audio
        case .mail, .browser, .history, .form, .dashboard, .msform, .terminal, .file, .unknown: Ink.muted
        }
    }
}

/// The one-line field under the transcript (the desktop detail's footer):
/// "Steer this agent…" while it runs, "Send to this agent…" once it is idle,
/// one solid `primary` circle that sends, as the composer's: the field
/// solid on `card` with the `input` edge, pinned at the foot over the bar's
/// one backing. A stopped agent reads "Resume to send"
/// and a queued one "Starts when its turn comes", both off. While the key
/// cannot act or the host is away, the field carries the reason in place
/// of its placeholder: a read-only key or a halt at once, a dropped link
/// once it has stayed down past the composer's grace, so a blink of the
/// socket never flips the field. A failed send puts the text back with its
/// reason.
private struct AgentSendBar: View {
    let client: EnvironmentClient
    let agentId: String
    let session: SessionMeta?
    @State private var text = ""
    @State private var busy = false
    @State private var failure: String?
    @State private var sentCount = 0
    /// The block as the field shows it (see `settleBlock`).
    @State private var block: ActionBlock?
    @FocusState private var focused: Bool
    /// Around the send circle, toward a 44 pt touch.
    static let hitOutset: CGFloat = 8

    private var live: Bool { Fleet.isLive(session?.status) }
    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Why the field is off, in the field's own words, or nil when it may send.
    private var held: String? {
        if let block { return block.sendText(now: Date().timeIntervalSince1970 * 1000, host: client.environment.name) }
        switch session?.status {
        case .stopped?: return "Resume to send"
        case .queued?: return "Starts when its turn comes"
        case nil: return "Send to this agent…"
        default: return nil
        }
    }

    private var placeholder: String { held ?? (live ? "Steer this agent…" : "Send to this agent…") }
    private var enabled: Bool { held == nil && !busy && !trimmed.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .bottom, spacing: 8) {
                TextField(placeholder, text: $text, axis: .vertical)
                    .font(.body)
                    .lineLimit(1...4)
                    .focused($focused)
                    .disabled(held != nil)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .frame(minHeight: 36)
                    .background(Surface.card, in: RoundedRectangle.fieldCorner)
                    // The accent edge while it holds the caret, as every field.
                    .hairlineBorder(RoundedRectangle.fieldCorner, color: focused ? Tint.accent : Edge.input)
                    .onChange(of: text) { failure = nil }
                    .onSubmit { send() }
                    .accessibilityLabel(held ?? (live ? "Steer this agent" : "Send to this agent"))
                Button(action: send) {
                    ZStack {
                        Circle()
                            .fill(enabled ? Tint.primary : Surface.muted)
                        Glyph(.arrowUp)
                            .foregroundStyle(enabled ? Tint.primaryInk : Ink.muted)
                    }
                    .frame(width: TranscriptMetrics.composerControl, height: TranscriptMetrics.composerControl)
                    // The 28 pt circle's touch is the 44 pt square around it.
                    .padding(AgentSendBar.hitOutset)
                    .contentShape(Rectangle())
                    .padding(-AgentSendBar.hitOutset)
                }
                .buttonStyle(.pressable)
                .disabled(!enabled)
                .animation(Motion.crossFade, value: enabled)
                .padding(.bottom, 4)
                .accessibilityLabel(live ? "Steer" : "Send")
            }
            if let failure {
                Text(failure)
                    .font(TextStep.meta.font)
                    .foregroundStyle(Tint.destructiveText)
                    .padding(.horizontal, 12)
                    .transition(.opacity)
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 8)
        .animation(Motion.crossFade, value: failure)
        .sensoryFeedback(.impact(weight: .light), trigger: sentCount)
        .task(id: client.operateBlock) { await settleBlock() }
    }

    /// The composer's rule: a read-only key or a halt shows at once; a
    /// dropped link only once it has stayed down past the grace.
    private func settleBlock() async {
        let now = client.operateBlock
        if now == nil || now?.isTransient == false {
            block = now
            return
        }
        if block != nil {
            block = now
            return
        }
        try? await Task.sleep(for: .milliseconds(ComposerBar.blockGraceMs))
        guard !Task.isCancelled else { return }
        block = client.operateBlock
    }

    private func send() {
        let body = trimmed
        guard !body.isEmpty, enabled else { return }
        busy = true
        text = ""
        sentCount += 1
        Task {
            defer { busy = false }
            do {
                try await client.send(agentId, text: body)
            } catch {
                // The text comes back so nothing typed is lost.
                text = body
                failure = ActionError.wrap(error).message
            }
        }
    }
}
