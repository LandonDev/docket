import SwiftUI
import TempCodeClient
import TempCodeContract

// The phone's one way in to what a thread has (docs/IOS-DESIGN.md "Header", "The thread's things"): one bar button
// and the sheet it opens. The iPad keeps its panel, and its own bar buttons outside the desk.

/// The bar's one button for the thread's things: the agents cue while any subagent is live (the loudest state's mark and
/// the live count, `AgentsButton`), else the panel's glyph, with the dot when the notes changed since this phone read
/// them. It reads the children and the notes itself, so a subagent's push runs it alone.
struct ThingsButton: View {
    let client: EnvironmentClient
    let sessionId: String
    let segments: [ThreadSegment]
    let action: () -> Void
    @AppStorage private var readAt: Double

    init(client: EnvironmentClient, sessionId: String, segments: [ThreadSegment], action: @escaping () -> Void) {
        self.client = client
        self.sessionId = sessionId
        self.segments = segments
        self.action = action
        _readAt = AppStorage(wrappedValue: 0, NotesRead.key(sessionId))
    }

    var body: some View {
        let cue = SegmentRules.showsAgents(children: client.children(of: sessionId).count, segments: segments) ? client.agentsCue(of: sessionId) : nil
        let unread = Notes.unread(updatedAt: client.notes[sessionId]?.doc?.updatedAt, readAt: readAt == 0 ? nil : readAt)
        AgentsButton(cue: cue, rest: .tcSidebarTrailing, dot: unread, name: unread ? "This thread, notes updated" : "This thread", identifier: "thread-things", action: action)
            .task(id: sessionId) { _ = await client.loadNotes(sessionId) }
            #if DEBUG
            // `TC_TEST_SHEET=things` (or one of its pages) opens the sheet.
            .onAppear { if TestHooks.sheet == "things" || TestHooks.thingsPage != nil, TestHooks.once("things-open") { action() } }
            #endif
    }
}

/// What the thread runs now with a Stop on each, then a row for each thing it has: its agents, the files it changed,
/// its review, what it wrote, its notes, what it made. A page opens inside the sheet and Back returns to the same
/// place; Agents leaves for the thread's own stack, where an agent's thread opens whole.
struct ThreadThingsSheet: View {
    let client: EnvironmentClient
    let sessionId: String
    let segments: [ThreadSegment]
    let onAgents: () -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var app
    @State private var path: [Page]
    @State private var runs = ThreadRuns()
    @State private var editor: NotesEditor
    @State private var slot = PanelSlot(chosen: nil)
    @State private var review: ReviewStory.Review?
    @State private var results: ResultsModel
    @State private var resourcesOpen = false
    /// What it made for him, counted with what it created on its computers: one row, one sheet.
    @State private var made = MadeList()
    /// The Stop he is asked about, and the thing whose output is up: held here, over the list, never on its rows.
    @State private var asking: ThreadRun?
    @State private var output: ThreadRun?
    /// The first answers are in, or a second has passed: rows never land under his finger as the sheet opens.
    @State private var ready = false

    enum Page: Hashable {
        case changes, review, results, notes
        case diff(DiffRoute)
    }

    init(client: EnvironmentClient, sessionId: String, segments: [ThreadSegment], page: Page? = nil, onAgents: @escaping () -> Void) {
        self.client = client
        self.sessionId = sessionId
        self.segments = segments
        self.onAgents = onAgents
        _path = State(initialValue: page.map { [$0] } ?? [])
        _editor = State(initialValue: NotesEditor { try await client.saveNotes(sessionId, text: $0) })
        _results = State(initialValue: ResultsModel.fresh(client, sessionId: sessionId))
    }

    var body: some View {
        let title = client.session(sessionId)?.title ?? "Thread"
        NavigationStack(path: $path) {
            root
                .navigationTitle(title)
                .tcTitle(title)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                }
                .navigationDestination(for: Page.self) { page(for: $0) }
        }
        .tcSheet(.document)
        .sheet(isPresented: $resourcesOpen) { ResourcesSheet(client: client, sessionId: sessionId) }
        .task { await load() }
        // The files come from the thread's own rows, which can land after the sheet, and grow at each turn's end.
        .onChange(of: rows, initial: true) {
            let files = ThreadChanges.files(in: client.thread(sessionId)?.value.fold ?? ThreadState().fold, root: client.session(sessionId)?.cwd)
            if slot.changes != files { slot.changes = files }
        }
        .task(id: client.status.transport == .open) { await runs.follow(client, sessionId: sessionId) }
        .accessibilityIdentifier("thread-things-sheet")
    }

    /// What moves when the thread's rows land and when a turn begins or ends, never with a streamed row.
    private var rows: [String] {
        ["\(client.thread(sessionId)?.value.isLoading ?? true)", client.session(sessionId)?.status.rawValue ?? ""]
    }

    private var facts: ThreadPlace.Facts {
        let session = client.session(sessionId)
        let children = client.children(of: sessionId).count
        return ThreadPlace.Facts(
            root: session?.parentId == nil,
            agents: SegmentRules.showsAgents(children: children, segments: segments) ? children : 0,
            changedFiles: slot.changes.count,
            boardListsChanges: ThreadKind(session) == .implementation,
            reviewed: review != nil,
            results: results.count ?? 0,
            resources: (client.resources.bySession[sessionId] ?? []).filter { $0.removedAt == nil }.count + (made.items?.count ?? 0))
    }

    @ViewBuilder private var root: some View {
        if ready {
            let facts = facts
            List {
                // What stands may be old, or missing: the computer's state in one sentence, or that it did not answer.
                if let words = client.status.transport != .open ? client.hostState.words().sentence : runs.silent ? "\(nameAtStart(client.environment.name)) did not answer." : nil {
                    FailedRead(words: words, retry: nil, identifier: "things-silent")
                }
                RunningSection(client: client, runs: runs, stop: { asking = $0 }, open: { output = $0 })
                Section {
                    ForEach(ThreadPlace.shown(facts), id: \.self) { place in
                        Button { open(place) } label: { PageRow(place.title, value: value(place, facts), chevron: true) }
                            .buttonStyle(.pressable)
                            .tcRow(.ruled)
                            .accessibilityIdentifier("thread-place-\(place.rawValue)")
                    }
                }
            }
            .tcList()
            .confirmationDialog(asking?.askTitle ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), titleVisibility: .visible, presenting: asking) { run in
                Button("Stop", role: .destructive) { Task { await runs.stop(run, client: client, sessionId: sessionId) } }
                Button("Cancel", role: .cancel) {}
            } message: { run in
                Text(run.askBody)
            }
            .sheet(item: $output) { run in
                TaskOutputSheet(client: client, sessionId: run.threadId, taskId: run.output ?? run.id, title: run.name)
            }
        } else {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    /// The one figure a row says at its end; nothing where the row's name says it all.
    private func value(_ place: ThreadPlace, _ facts: ThreadPlace.Facts) -> String? {
        switch place {
        case .agents: client.agentsCue(of: sessionId)?.waiting.nonzero.map { "\($0) \($0 == 1 ? "needs" : "need") you" } ?? "\(facts.agents)"
        case .changes: "\(facts.changedFiles)"
        case .review: review.map { ReviewStory.stands($0, clock: { TimeFormat.clock($0) }) }
        case .results: "\(facts.results)"
        case .notes: nil
        case .resources: "\(facts.resources)\(made.hasMore ? "+" : "")"
        }
    }

    private func open(_ place: ThreadPlace) {
        switch place {
        case .agents:
            dismiss()
            onAgents()
        case .changes: path.append(.changes)
        case .review: path.append(.review)
        case .results: path.append(.results)
        case .notes: path.append(.notes)
        case .resources: resourcesOpen = true
        }
    }

    @ViewBuilder private func page(for page: Page) -> some View {
        switch page {
        case .changes:
            ThreadChangesPage(client: client, sessionId: sessionId, slot: slot) { seq in
                if let push = EditPush.file(of: seq, client: client, sessionId: sessionId) { path.append(.diff(push.route)) }
            }
        case .review:
            ThreadReviewPage(client: client, sessionId: sessionId, review: $review)
        case .results:
            ResultsList(model: results, style: .sheet)
                .navigationTitle("Results")
                .tcTitle("Results")
        case .notes:
            NotesContent(client: client, sessionId: sessionId, editor: editor)
                .navigationTitle("Notes")
                .tcTitle("Notes")
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) { NotesCopyMenu(client: client, sessionId: sessionId, editor: editor) }
                    ToolbarItem(placement: .topBarTrailing) { NotesEditButton(client: client, sessionId: sessionId, editor: editor) }
                        .highVisibility()
                }
        case .diff(let route):
            DiffScreen(client: client, route: route)
        }
    }

    /// Everything the rows stand on, asked at once.
    private func load() async {
        guard client.currentSession(sessionId)?.parentId == nil else {
            await runs.first()
            ready = true
            return
        }
        let limit = Task {
            try? await Task.sleep(for: ThreadThingsSheet.patience)
            ready = true
        }
        async let reviewed = try? client.review(sessionId)
        async let created: Void = client.resources.load(client, sessionId: sessionId)
        async let listed: Void = made.load(MadeAsk.thread(sessionId, on: client, among: app.registry.ordered), from: app.registry.ordered)
        if client.work.isOn { await results.read(results.stamp) }
        review = await reviewed
        await created
        await listed
        await runs.first()
        limit.cancel()
        ready = true
    }

    private static let patience: Duration = .seconds(1)
}

private extension Int {
    var nonzero: Int? { self == 0 ? nil : self }
}

/// What the thread runs, read again every five seconds while the sheet is up (the desktop's pace), and the Stops on
/// their way.
@MainActor @Observable
final class ThreadRuns {
    private(set) var rows: [ThreadRun] = []
    /// The host did not answer the last read: what stands is from before.
    private(set) var silent = false
    private(set) var stopping: Set<String> = []
    private(set) var failure: String?
    @ObservationIgnored private var answered = false
    @ObservationIgnored private var waiters: [CheckedContinuation<Void, Never>] = []

    func follow(_ client: EnvironmentClient, sessionId: String) async {
        guard client.status.transport == .open else { return settle() }
        while !Task.isCancelled {
            await read(client, sessionId: sessionId)
            try? await Task.sleep(for: .seconds(5))
        }
    }

    /// Returns once the first read answered or failed.
    func first() async {
        guard !answered else { return }
        await withCheckedContinuation { waiters.append($0) }
    }

    func stop(_ run: ThreadRun, client: EnvironmentClient, sessionId: String) async {
        guard let stop = run.stop, stopping.insert(run.id).inserted else { return }
        failure = nil
        defer { stopping.remove(run.id) }
        do {
            try await client.stop(stop, in: sessionId)
            await read(client, sessionId: sessionId)
        } catch {
            failure = ActionError.wrap(error).message
        }
    }

    private func read(_ client: EnvironmentClient, sessionId: String) async {
        let host = client.environment.name
        do {
            if let report = try await client.running(sessionId) {
                rows = ThreadRun.rows(report.things, host: host, now: report.at)
            } else {
                rows = ThreadRun.rows(background: client.currentSession(sessionId)?.background, threadId: sessionId, host: host, now: Date().timeIntervalSince1970 * 1000)
            }
            silent = false
        } catch {
            if !Task.isCancelled { silent = true }
        }
        settle()
    }

    private func settle() {
        answered = true
        for waiter in waiters { waiter.resume() }
        waiters = []
    }
}

/// The Running rows: each thing's glyph, name and one line, its output on a tap where it has some, and Stop, which asks
/// first. Gone when nothing runs.
private struct RunningSection: View {
    let client: EnvironmentClient
    let runs: ThreadRuns
    let stop: (ThreadRun) -> Void
    let open: (ThreadRun) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var glyphWidth = Layout.glyphWidth

    var body: some View {
        if !runs.rows.isEmpty {
            Section {
                ForEach(runs.rows) { run in
                    row(run)
                }
                if let line = runs.failure {
                    Text(line)
                        .textStep(.meta, tint: Tint.destructiveText)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.vertical, Layout.rowVertical)
                        .tcRow()
                }
            } header: {
                SectionHeader("Running")
            }
        }
    }

    private func row(_ run: ThreadRun) -> some View {
        let stopping = runs.stopping.contains(run.id)
        // At accessibility sizes Stop stands under the words, on their edge: beside them it left a word a line.
        let big = typeSize.isAccessibilitySize
        let layout = big ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: Layout.rowGap))
        return layout {
            Button { open(run) } label: {
                HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                    Glyph(Self.glyph(run.kind))
                        .foregroundStyle(Ink.muted)
                        .frame(width: glyphWidth)
                    VStack(alignment: .leading, spacing: CardMetrics.branchGap) {
                        Text(run.name)
                            .textStep(.title, tint: run.ended ? Ink.muted : nil)
                            .lineLimit(2)
                        if !run.under.isEmpty {
                            Text(run.under)
                                .textStep(.meta, tint: run.bad ? Tint.destructiveText : nil)
                                .lineLimit(run.bad ? nil : 2)
                                .monospacedDigit()
                        }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, Layout.rowVertical)
                .frame(minHeight: Layout.rowHeight)
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .disabled(run.output == nil)
            .accessibilityHint(run.output == nil ? "" : "Opens its output")
            Group {
                if stopping {
                    ProgressView()
                        .controlSize(.small)
                        .frame(width: Layout.hitTarget, height: Layout.hitTarget, alignment: big ? .leading : .trailing)
                } else if run.stop != nil, client.operateBlock == nil {
                    // The word: the glyph alone, an empty square at a row's end, read as a box to tick.
                    PillButton("Stop") { stop(run) }
                        .accessibilityLabel("Stop \(run.name)")
                }
            }
            .padding(.leading, big ? glyphWidth + Layout.rowGap : 0)
            .padding(.bottom, big ? Layout.rowVertical : 0)
        }
        .tcRow(.ruled)
        .accessibilityIdentifier("thread-run")
    }

    private static func glyph(_ kind: RunningThing.Kind) -> Icon {
        switch kind {
        case .server: .globe
        case .command: .command
        case .window: .macwindow
        case .browser: .safari
        case .simulator: .iphone
        case .vm: .serverRack
        case .computer: .desktopcomputer
        case .agent: .tcAgentBot
        case .unknown: .circle
        }
    }
}

enum ThingsMetrics {
    /// Between two seats' columns, and a seat's rows.
    static let seatGap: CGFloat = 16
    static let page: CGFloat = 20
}

/// The files the thread changed, each opening its whole diff, with Undo and Keep over what changed since he last kept it.
private struct ThreadChangesPage: View {
    let client: EnvironmentClient
    let sessionId: String
    let slot: PanelSlot
    let open: (Int) -> Void
    @State private var undoable: Methods.CheckpointStatus.Output?
    @State private var asking = false
    @State private var acting = false

    var body: some View {
        let session = client.session(sessionId)
        let busy = session.map { $0.status == .running || $0.status == .starting } ?? true
        PanelChanges(client: client, rootSessionId: sessionId, slot: slot)
            .environment(\.panelOpenEdit, open)
            .navigationTitle("Changes")
            .tcTitle("Changes")
            .toolbar {
                // Undo and Keep act between turns, as on the desktop: a running turn is still writing.
                if let files = undoable?.files, !files.isEmpty, !busy, client.operateBlock == nil {
                    ToolbarItem(placement: .topBarTrailing) { Button("Undo") { asking = true }.disabled(acting) }
                    ToolbarItem(placement: .topBarTrailing) { Button("Keep") { act(undo: false) }.disabled(acting) }
                }
            }
            .overlay {
                if slot.changes.isEmpty {
                    if client.thread(sessionId)?.value.isLoading ?? true {
                        ProgressView()
                    } else {
                        EmptyState("No changes")
                    }
                }
            }
            .task(id: busy) { if !busy { undoable = try? await client.undoable(sessionId) } }
            .confirmationDialog(ask.title, isPresented: $asking, titleVisibility: .visible) {
                Button("Undo", role: .destructive) { act(undo: true) }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(ask.body)
            }
    }

    private var ask: (title: String, body: String) {
        let files = undoable?.files ?? []
        return ChangesUndo.ask(names: files.map { ($0.relative as NSString).lastPathComponent }, left: undoable?.left ?? 0)
    }

    private func act(undo: Bool) {
        let asked = undoable?.files.count ?? 0
        acting = true
        Task {
            defer { acting = false }
            do {
                if undo {
                    let answer = try await client.undoChanges(sessionId)
                    FleetToastCenter.shared.post(note: ChangesUndo.done(asked: asked, left: answer.left ?? 0, kept: answer.kept != nil))
                } else {
                    try await client.keepChanges(sessionId)
                }
                undoable = try? await client.undoable(sessionId)
            } catch {
                FleetToastCenter.shared.post(message: ActionError.wrap(error).message)
            }
        }
    }
}

/// The thread's review: a big score for each reviewer of the round now, where it stands, then the rounds before it.
private struct ThreadReviewPage: View {
    let client: EnvironmentClient
    let sessionId: String
    @Binding var review: ReviewStory.Review?
    /// The first read answered, and why the last one did not.
    @State private var answered = false
    @State private var failure: String?
    @State private var attempt = 0
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Not laid over an empty scroll view: with nothing in it that has no width, and the words over it drew nothing.
        ZStack {
            if let review {
                ScrollView {
                    Tick(every: 60) { now in
                        page(review, now: Int(now.timeIntervalSince1970 * 1000))
                    }
                }
                .scrollBounceBehavior(.basedOnSize)
            } else {
                if let why = failure {
                    EmptyState("Couldn't load the review", icon: .exclamationmarkTriangle, detail: why) {
                        Button("Retry") {
                            failure = nil
                            attempt += 1
                        }
                        .tcButton(.secondary, size: .small)
                    }
                } else if answered {
                    EmptyState("No review")
                } else {
                    ProgressView()
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .tcGround()
        .navigationTitle("Review")
        .tcTitle("Review")
        .task(id: Ask(open: client.status.transport == .open, attempt: attempt)) {
            while !Task.isCancelled {
                do {
                    let read = try await client.review(sessionId)
                    if let read { review = read }
                    failure = nil
                    answered = true
                } catch {
                    if !Task.isCancelled { failure = ActionError.wrap(error).message }
                }
                try? await Task.sleep(for: .seconds(15))
            }
        }
    }

    private struct Ask: Hashable {
        let open: Bool
        let attempt: Int
    }

    private func page(_ review: ReviewStory.Review, now: Int) -> some View {
        let clock: (Int) -> String = { TimeFormat.clock($0) }
        let seats = ReviewStory.seats(review, now: now, clock: clock)
        let earlier = ReviewStory.earlier(review)
        let columns = Array(repeating: GridItem(.flexible(), spacing: ThingsMetrics.seatGap, alignment: .topLeading), count: typeSize.isAccessibilitySize ? 1 : 2)
        return VStack(alignment: .leading, spacing: 0) {
            LazyVGrid(columns: columns, alignment: .leading, spacing: ThingsMetrics.seatGap) {
                ForEach(Array(seats.enumerated()), id: \.offset) { _, seat in
                    VStack(alignment: .leading, spacing: 0) {
                        Text(seat.name).textStep(.meta)
                        Text(seat.figure ?? "–")
                            .font(.largeTitle.weight(seat.figure == nil ? .regular : .semibold))
                            .foregroundStyle(seat.figure == nil ? Ink.muted : Ink.foreground)
                            .monospacedDigit()
                        Text(seat.under).textStep(.meta)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(seat.spoken)
                }
            }
            .padding(.horizontal, Layout.textEdge)
            Text(ReviewStory.stands(review, clock: clock))
                .textStep(.title, weight: .medium, tint: review.state == .stopped ? Tint.warningText : nil)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, Layout.textEdge)
                .padding(.top, seats.isEmpty ? 0 : ThingsMetrics.seatGap)
            if !earlier.isEmpty {
                GroupHeader("Earlier rounds")
                ForEach(earlier, id: \.n) { round in
                    VStack(alignment: .leading, spacing: CardMetrics.branchGap) {
                        HStack(alignment: .firstTextBaseline) {
                            Text("Round \(round.n)").textStep(.title, weight: .medium)
                            Spacer(minLength: Layout.rowGap)
                            Text(TimeFormat.stamp(round.beganAt)).textStep(.stamp)
                        }
                        Text(ReviewStory.said(round)).textStep(.meta).fixedSize(horizontal: false, vertical: true)
                        Text(ReviewStory.kind(round)).textStep(.meta).fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.horizontal, Layout.textEdge)
                    .padding(.vertical, Layout.pageRowVertical)
                    if round.n != earlier.last?.n { Hairline(inset: Layout.textEdge) }
                }
            }
        }
        .padding(.vertical, ThingsMetrics.page)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
