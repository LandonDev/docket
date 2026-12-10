import SwiftUI
import TempCodeClient
import TempCodeContract

/// The desktop's implementation board in one column, Reminders meets a build
/// log: the goal with a thin progress line under it (and the plan it came
/// from), one heading per pass once there are two, the todos with the
/// running row bright and open, the changes grouped by todo, what
/// needs the user inline, the host's landing lines, the closing report, and
/// the fleet when the thread spawned agents. A queued build draws the goal
/// and the host's one line, nothing else.
struct ImplementationBoardView: View {
    let client: EnvironmentClient
    let sessionId: String
    let session: SessionMeta?
    /// The thread's model (nil until the client holds it), never its state:
    /// a view that kept the state would share its arrays.
    let held: ThreadModel?
    /// The page is in view. Off screen (the pager's other page) the board
    /// draws the thread as it last read it and reads nothing (`HeroGate`):
    /// building the board walks the whole thread, and it ran at every row.
    let onScreen: Bool
    @State private var gate = HeroGate()
    private var thread: ThreadState { gate.state(held, onScreen: onScreen) }
    let document: String?
    @State private var choice: TodoChoice

    init(client: EnvironmentClient, sessionId: String, session: SessionMeta?, held: ThreadModel?, onScreen: Bool = true, document: String?) {
        self.client = client
        self.sessionId = sessionId
        self.session = session
        self.held = held
        self.onScreen = onScreen
        self.document = document
        // The proof's `TC_TEST_OPEN=todo` shoots a row with its trace open.
        _choice = State(initialValue: TestHooks.open == "todo" ? .firstTrace : .auto)
    }

    var body: some View {
        let running = session?.status == .running || session?.status == .starting
        let board = ImplementationBoard.build(thread.fold, running: running)
        let agents = client.children(of: sessionId)
        let empty = board.rounds.allSatisfy { !$0.hasRow && $0.outcomes.isEmpty } && board.closing == nil && agents.isEmpty
        let plan = session?.planThreadId.flatMap { client.session($0) }
        // The launch hook names a row by what the board holds now.
        let pick = Binding<TodoChoice>(get: { choice == .firstTrace ? Self.firstTrace(in: board) : choice }, set: { choice = $0 })
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if session?.status == .queued {
                    GoalHeader(goal: summary(board), progress: nil, plan: plan)
                    QueuedRow(words: session.map(StatusWords.queuedLine) ?? StripWords(title: "Queued"))
                } else {
                    // With passes, the progress line sits under its own pass's heading, so the
                    // bar and the pass beside it never count different things in one place.
                    let progressRound = board.showsPasses ? board.rounds.lastIndex(where: { !$0.todos.isEmpty }) : nil
                    GoalHeader(goal: summary(board), progress: board.showsPasses ? nil : board.progress, plan: plan)
                    ForEach(board.rounds.indices, id: \.self) { index in
                        let round = board.rounds[index]
                        // A landing that arrived in a round of its own (a "land it" follow-up,
                        // a Merge anyway from the desktop) still earns its rows.
                        if round.hasRow || !round.outcomes.isEmpty || (round.isCurrent && !board.hasTodos) {
                            RoundSection(round: round, roundIndex: index, showsPass: board.showsPasses, progress: index == progressRound ? round.progress : nil, running: running && round.isCurrent, choice: pick, client: client, sessionId: sessionId)
                        }
                    }
                    if let closing = board.closing {
                        SectionHeader("Report")
                        MarkdownView(seq: closing.seq, text: closing.text)
                            .textSelection(.enabled)
                            .padding(.horizontal, Layout.textEdge)
                            .padding(.vertical, 12)
                    }
                    if !agents.isEmpty {
                        SectionHeader("Agents")
                        FleetRows(agents: agents, client: client)
                    }
                    if empty {
                        EmptyBoard(loading: thread.isLoading)
                    }
                }
            }
            .padding(.bottom, 16)
        }
        // The running task is the hero: when the harness moves on, the open row
        // follows it. The launch hook's pick stays until the person taps.
        .onChange(of: [board.currentRound, board.current.active ?? -1]) {
            if choice != .firstTrace { choice = .auto }
        }
    }

    /// The plan's heading when the thread was seeded from one, else the first request.
    private func goal(_ board: ImplementationBoard) -> String? {
        if let document, let heading = PlanDoc.heading(document) { return heading }
        return board.goal
    }

    /// The goal as the board's summary line, only when it adds to the thread's
    /// title (the strip and the bar already say the title).
    private func summary(_ board: ImplementationBoard) -> String? {
        BoardSummary.line(goal(board), title: session?.title)
    }

    /// The proof's pick: the first row with a trace in the newest pass that
    /// has one, else the running row as usual.
    private static func firstTrace(in board: ImplementationBoard) -> TodoChoice {
        for r in board.rounds.indices.reversed() {
            let round = board.rounds[r]
            let byTodo = Board.groupByTodo(round.items, todoCount: round.todos.count)
            if let t = round.todos.indices.first(where: { !Board.traceItems(byTodo[$0] ?? []).isEmpty }) {
                return .open(round: r, todo: t)
            }
        }
        return .auto
    }
}

/// Which todo row is open: the running one until the user says otherwise.
/// `firstTrace` is the proof's launch pick, resolved to a row by the screen
/// from what the board holds (the first row with a trace, newest pass first).
enum TodoChoice: Equatable {
    case auto
    case closed
    case open(round: Int, todo: Int)
    case firstTrace
}

/// The goal line, dim, the plan it was built from under it when the host
/// linked one, then the progress line and its count once a pass has tasks:
/// how far the build is, visible before a single row is read.
private struct GoalHeader: View {
    let goal: String?
    let progress: BoardProgress?
    let plan: SessionMeta?

    var body: some View {
        if goal != nil || progress != nil || plan != nil {
            VStack(alignment: .leading, spacing: 10) {
                if let goal {
                    Text(goal)
                        .font(.subheadline)
                        .foregroundStyle(Ink.muted)
                        .lineLimit(3)
                }
                if let plan {
                    PlanLine(plan: plan)
                }
                if let progress, progress.total > 0 {
                    ProgressRow(progress: progress)
                }
            }
            .padding(.horizontal, Layout.textEdge)
            .padding(.top, 12)
            .padding(.bottom, 14)
        }
    }
}

/// The progress line and its count, one fraction of one pass's tasks: the
/// bar's done share is the stamp's "2 of 5".
private struct ProgressRow: View {
    let progress: BoardProgress

    var body: some View {
        HStack(spacing: 10) {
            ProgressLine(progress: progress)
            Text(progress.label)
                .textStep(.stamp, tint: progress.complete ? Ink.foreground : nil)
                .numeric(progress.label)
                .layoutPriority(1)
        }
    }
}

/// "Planned in <title>": where the build came from; tap pushes the planning
/// thread. Drawn only for a thread this host knows, never a bare "a thread".
/// The line takes 30 pt of the header; its hit area is the full 44.
private struct PlanLine: View {
    let plan: SessionMeta

    var body: some View {
        let title = plan.title.isEmpty ? "a plan" : plan.title
        NavigationLink(value: ThreadScreenRoute(sessionId: plan.id)) {
            HStack(spacing: 6) {
                Glyph(.map, size: .small)
                    .foregroundStyle(TypeTint.plan)
                Text("Planned in \(title)")
                    .textStep(.meta)
                    .lineLimit(1)
                if plan.archived {
                    Text("Archived")
                        .textStep(.meta)
                }
            }
            .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableControl)
        .padding(.vertical, (30 - Layout.rowHeight) / 2)
        .accessibilityLabel("Planned in \(title)")
        .accessibilityHint("Opens the planning thread")
    }
}

/// A queued build: the host's one line ("Queued  waiting for <sibling>")
/// behind the quiet dot. The thread has not booted, so there is nothing else
/// to draw and no "No tasks yet" to say.
/// A queued build's one row: the dot, "Queued" medium, then the host's
/// reason regular and secondary ("Waiting for memory"), two texts.
private struct QueuedRow: View {
    let words: StripWords

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            StatusDot(status: .queued)
                .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(words.title)
                    .textStep(.meta, weight: .medium)
                if let detail = words.detail {
                    Text(detail)
                        .textStep(.meta)
                        .lineLimit(2)
                }
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

private struct EmptyBoard: View {
    let loading: Bool

    var body: some View {
        HStack {
            Spacer()
            if loading {
                ProgressView()
            } else {
                EmptyState("No Tasks Yet", icon: .checklist)
            }
            Spacer()
        }
        .padding(.top, 40)
    }
}

private struct RoundSection: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let round: RoundData
    let roundIndex: Int
    let showsPass: Bool
    /// The progress line, on the pass it counts (with passes shown); nil elsewhere.
    let progress: BoardProgress?
    let running: Bool
    @Binding var choice: TodoChoice
    let client: EnvironmentClient
    let sessionId: String

    var body: some View {
        let todos = round.todos
        let itemsByTodo = Board.groupByTodo(round.items, todoCount: todos.count)
        let workByTodo = Board.groupByTodo(round.work, todoCount: todos.count)
        let changes = round.changeGroups()
        let now = Date.now
        VStack(alignment: .leading, spacing: 0) {
            if showsPass && round.hasRow {
                // The first request is the goal line above; later passes name theirs.
                PassHeader(round: round, showsRequest: roundIndex > 0, showsCount: progress == nil)
                if let progress, progress.total > 0 {
                    ProgressRow(progress: progress)
                        .padding(.horizontal, Layout.textEdge)
                        .padding(.bottom, BoardMetrics.headingBelow)
                }
            }
            if todos.isEmpty {
                WorkCards(items: round.work, client: client, sessionId: sessionId)
            } else {
                // Always mounted, so the first card arrives through the container's animation.
                WorkCards(items: workByTodo[-1] ?? [], client: client, sessionId: sessionId)
                ForEach(todos.indices, id: \.self) { index in
                    let todo = todos[index]
                    let live = running && todo.status == .inProgress
                    let taskItems = itemsByTodo[index] ?? []
                    let trace = Board.traceItems(taskItems)
                    let open = isOpen(index, todos: todos)
                    TodoRowView(
                        todo: todo,
                        live: live,
                        open: open,
                        hasTrace: !trace.isEmpty,
                        ms: todo.status == .pending ? nil : Board.activeMs(taskItems, liveNow: live ? Int(now.timeIntervalSince1970 * 1_000) : nil),
                        renderedAt: now
                    ) {
                        withAnimation(open ? Motion.collapse : (reduceMotion ? Motion.crossFade : Motion.expand)) {
                            choice = open ? .closed : .open(round: roundIndex, todo: index)
                        }
                    }
                    if open && !trace.isEmpty {
                        TodoTrace(items: trace, client: client, sessionId: sessionId)
                            .transition(.asymmetric(insertion: .opacity.animation(Motion.expandContent), removal: .opacity.animation(Motion.collapse)))
                    }
                    WorkCards(items: workByTodo[index] ?? [], client: client, sessionId: sessionId)
                }
            }
            if !changes.isEmpty {
                ChangesSection(groups: changes, labelled: todos.count > 1, sessionId: sessionId)
            }
            if !round.outcomes.isEmpty {
                OutcomeRows(items: round.outcomes, client: client)
            }
        }
        .padding(.bottom, 8)
    }

    private func isOpen(_ index: Int, todos: [TodoItem]) -> Bool {
        switch choice {
        case .open(let r, let t): return r == roundIndex && t == index
        case .closed, .firstTrace: return false // firstTrace is resolved to a row by the screen
        case .auto:
            if round.isCurrent, let active = todos.firstIndex(where: { $0.status == .inProgress }) { return active == index }
            return false
        }
    }
}

/// A pass's heading in the page's one heading step (`footnote` medium,
/// muted, as "Changes" beside it), the request that opened it muted, and a
/// settled pass's count trailing as a stamp. No band and no colour: the
/// number names the pass. A pass with the progress line under it leaves its
/// count to the line.
private struct PassHeader: View {
    let round: RoundData
    let showsRequest: Bool
    let showsCount: Bool

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text("Pass \(round.passNumber)")
                .textStep(.heading)
            if showsRequest {
                Text(round.headerText)
                    .textStep(.meta)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if showsCount, !round.todos.isEmpty {
                Text("\(round.done)/\(round.todos.count)")
                    .textStep(.stamp)
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.top, BoardMetrics.headingAbove)
        .padding(.bottom, BoardMetrics.headingBelow)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// The live todo's clock, as a measure.
private enum TodoClock {
    /// A minute: the first span the clock says in two parts ("1m 0s"), the widest form it takes under a day.
    static let minuteMs = 60_000
}

/// A todo: status glyph, the content, the duration once done, a chevron when
/// there is a trace to open. The running row is the bright one, medium in
/// `foreground` on the `muted` field; the rest read muted, so the eye lands
/// on the work under way. The colour change rides
/// the 150 ms cross-fade; the weight change stays a snap.
private struct TodoRowView: View {
    let todo: TodoItem
    let live: Bool
    let open: Bool
    let hasTrace: Bool
    let ms: Int?
    /// When `ms` was measured; the live row's clock ticks on from here.
    let renderedAt: Date
    let toggle: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .subheadline) private var baselineDrop: CGFloat = 5

    var body: some View {
        Button(action: toggle) {
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                TodoStatusGlyph(status: todo.status, live: live)
                    .alignmentGuide(.firstTextBaseline) { [baselineDrop] in $0[VerticalAlignment.center] + baselineDrop }
                Text(todo.content)
                    .font(.subheadline.weight(live ? .medium : .regular))
                    .foregroundStyle(live ? Ink.foreground : Ink.muted)
                    .animation(Motion.crossFade, value: todo.status)
                    .lineLimit(open ? nil : 2)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                if live {
                    Tick(every: 1) { tick in
                        let elapsed = (ms ?? 0) + Int(tick.timeIntervalSince(renderedAt) * 1_000)
                        let words = ToolTime.duration(ms: elapsed)
                        // The clock ticks in a box that keeps its width: the width of "00m 00s" from its first
                        // second, and of its own widest form after that. "59s" turning "1m 0s" would else take
                        // room from the task's words beside it and wrap their two lines anew, each minute.
                        ZStack(alignment: .trailing) {
                            Text(MasterBoard.steady(ToolTime.duration(ms: TodoClock.minuteMs)))
                                .textStep(.stamp)
                                .monospacedDigit()
                                .hidden()
                            Text(MasterBoard.steady(words))
                                .textStep(.stamp)
                                .monospacedDigit()
                                .hidden()
                            Text(words)
                                .textStep(.stamp)
                                .numeric(elapsed / 1_000)
                        }
                        .lineLimit(1)
                    }
                } else if let ms, ms > 1_500 {
                    Text(ToolTime.duration(ms: ms))
                        .textStep(.stamp)
                }
                if hasTrace {
                    Glyph(.chevronRight, size: .small)
                        .foregroundStyle(Ink.muted)
                        .rotationEffect(.degrees(open ? 90 : 0))
                        .animation(reduceMotion ? nil : Motion.expand, value: open)
                }
            }
            .padding(.horizontal, BoardMetrics.fieldPadding)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
            .background(live ? Surface.muted : .clear, in: RoundedRectangle.fieldCorner)
            .animation(Motion.crossFade, value: live)
            .padding(.horizontal, BoardMetrics.fieldInset)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableControl)
        .accessibilityLabel("\(todo.content), \(todo.status == .completed ? "done" : todo.status == .inProgress ? "in progress" : "pending")")
        .accessibilityHint(hasTrace ? (open ? "Hides what it did" : "Shows what it did") : "")
    }
}

/// What landed while the todo was in progress: tool chips and quiet notes,
/// inset to the text column. Edits sit in Changes and plan-tool calls are
/// mechanics, so neither shows here.
private struct TodoTrace: View {
    let items: [ThreadEntry]
    let client: EnvironmentClient
    let sessionId: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(items) { entry in
                switch entry.item {
                case .tool:
                    ActionStep(entry: entry, client: client, sessionId: sessionId)
                case .assistant(let block):
                    Text(Board.firstLine(block.text))
                        .textStep(.meta)
                        .lineLimit(3)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                case .system(let line):
                    SystemRow(line: line, client: client, sessionId: sessionId)
                default:
                    EmptyView()
                }
            }
        }
        .padding(.leading, BoardMetrics.traceInset)
        .padding(.trailing, 8)
        .padding(.top, 2)
        .padding(.bottom, 10)
    }
}

/// Needs-you cards and errors, inline in order, each arriving with the
/// row-appear transition on a container that animates the list. On an iPad
/// each card is a `DeskWorkCard`, which may draw it as one line beside its
/// chat; elsewhere the card is master's row, with no environment read.
private struct WorkCards: View {
    let items: [ThreadEntry]
    let client: EnvironmentClient
    let sessionId: String

    var body: some View {
        let cards = items.filter { $0.item.needsUser || $0.item.isError }
        VStack(alignment: .leading, spacing: 0) {
            ForEach(cards) { entry in
                if DeskDevice.pad {
                    DeskWorkCard(entry: entry, client: client, sessionId: sessionId)
                } else {
                    TranscriptRow(row: .item(entry), client: client, sessionId: sessionId)
                        .padding(.horizontal, Layout.textEdge)
                        .padding(.vertical, 6)
                        .rowAppearTransition()
                }
            }
        }
        .animation(Motion.rowAppear, value: cards.map(\.id))
    }
}

/// The iPad's card: where the board stands beside its chat in the desk (`\.boardCardLine`), a card the chat already
/// shows (an approval, a question) is one line that brings the chat to it; an error stays the board's own card, and
/// every other place draws the card as master does.
private struct DeskWorkCard: View {
    let entry: ThreadEntry
    let client: EnvironmentClient
    let sessionId: String
    @Environment(\.boardCardLine) private var cardLine

    var body: some View {
        if let cardLine, entry.item.needsUser {
            WaitingLine(entry: entry) { cardLine.bringChat(to: entry.seq) }
                .rowAppearTransition()
        } else {
            TranscriptRow(row: .item(entry), client: client, sessionId: sessionId)
                .padding(.horizontal, Layout.textEdge)
                .padding(.vertical, 6)
                .rowAppearTransition()
        }
    }
}

/// A card the chat beside the board shows, as the board's one line: the waiting dot, "Needs you" and what it waits
/// on (the approval's title, the question), the fleet's words for a waiting row (`Fleet.line`). A tap brings the
/// chat to the card.
private struct WaitingLine: View {
    let entry: ThreadEntry
    let bring: () -> Void

    var body: some View {
        let line = Fleet.line(status: .waiting, items: [entry])
        Button(action: bring) {
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                StatusDot(status: .waiting)
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                    // The words say it; the dot would say "Needs you" twice.
                    .accessibilityHidden(true)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(line.text)
                        .textStep(.meta, weight: .medium)
                    if let detail = line.detail {
                        Text(detail)
                            .textStep(.meta)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Layout.textEdge)
            .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Shows it in the chat")
    }
}

/// File rows as edits land, grouped by the todo that made them; the count
/// in the header ticks as files join.
private struct ChangesSection: View {
    let groups: [ChangeGroup]
    let labelled: Bool
    let sessionId: String

    var body: some View {
        let total = groups.reduce(0) { $0 + $1.cards.count }
        SectionHeader("Changes") {
            CountText(total)
        }
        ForEach(groups) { group in
            if labelled || group.todo < 0 {
                Text(group.title)
                    .textStep(.meta)
                    .lineLimit(1)
                    .padding(.horizontal, Layout.textEdge)
                    .padding(.top, 10)
                    .padding(.bottom, 2)
            }
            ForEach(group.cards) { card in
                BoardChangeRow(sessionId: sessionId, card: card)
            }
        }
    }
}

/// A changed file as a bare row with the task rows' anatomy (no card: the
/// board is the container): the edit's glyph in the 20 pt glyph column on
/// the text edge, the file name, its folder and the edit count muted, and
/// the counts in the status inks. A tap opens the diff.
private struct BoardChangeRow: View {
    let sessionId: String
    let card: ChangeCard
    @ScaledMetric(relativeTo: .subheadline) private var glyphColumn = Layout.glyphWidth

    private var directory: String? {
        let parts = card.path.split(separator: "/")
        guard parts.count > 1 else { return nil }
        return ToolPhrase.displayPath(parts.dropLast().joined(separator: "/"))
    }

    private var removed: Bool {
        card.edits.contains { edit in
            let name = edit.name.lowercased()
            return name.contains("delete") || name.contains("remove")
        }
    }

    var body: some View {
        let written = card.edits.first.map { $0.name == "Write" } == true
        NavigationLink(value: DiffRoute(sessionId: sessionId, card: card)) {
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                Glyph(removed ? .trash : written ? .docBadgePlus : .pencilLine)
                    .foregroundStyle(Ink.muted)
                    .frame(width: glyphColumn)
                    .accessibilityHidden(true)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(card.fileName)
                        .textStep(.title, weight: .medium)
                        .strikethrough(removed)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .layoutPriority(1)
                    if let directory {
                        Text(directory)
                            .textStep(.meta)
                            .lineLimit(1)
                            .truncationMode(.head)
                    }
                    if card.editCount > 1 {
                        Text("×\(card.editCount)")
                            .textStep(.meta)
                            .monospacedDigit()
                    }
                }
                Spacer(minLength: 8)
                if removed {
                    Text("deleted")
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Tint.destructiveText)
                } else {
                    ChangeStat(adds: card.adds, dels: card.dels)
                }
            }
            .padding(.horizontal, Layout.textEdge)
            .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableControl)
        .accessibilityLabel("Edited \(card.fileName), \(card.adds) added, \(card.dels) removed")
    }
}
