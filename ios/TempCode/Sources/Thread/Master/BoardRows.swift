import SwiftUI
import TempCodeClient
import TempCodeContract

/// One thread of the batch on the board (docs/IOS-DESIGN.md "Master: the
/// batch is the hero", "The rows, grounded"). Every text of a row stands on
/// an edge it shares with what is over and under it, in two sizes only: the
/// row's (its title, its line, its figures) and the caption's. Under Needs
/// you and Working: the type glyph and the title, and under the title on its
/// edge the row's line (the question, the failure, its own status, else what
/// it runs in the host's words), then on one quiet line when that status was
/// said, or what the command it runs last counted or printed, then how
/// far along it is (the percent, its bar, the tally of its tasks). On the
/// row's trailing edge, down one column: the model's mark and the finish
/// (under a heading that says "Done by"; `times`), under the finish how
/// late it is, under that the amber "no output for 11m" of a command gone
/// quiet. Its own status reads in `foreground` while it was written after
/// his last look. Under Waiting and Finished: the title, under it why it
/// waits, and its clock on the trailing edge with its lateness under it. A
/// plan and the build it started are one row under the plan's title; a child
/// on another host carries that host's glyph. The row drills into the
/// child's own thread screen; its context menu (the kit's, on every row whose host this phone reaches)
/// adds Clear Needs you (its cross at the row's end does the same), Start now and Remove from queue for a queued child, Pause and Stop
/// for a working one, Resume for a paused or stopped one, End review and
/// land for one in a review (his message to the master) and a limit's own
/// press for a thread a limit holds. While he selects (`tick`), a row on
/// this host wears a tick in its type's place and a tap ticks it; its menu
/// and its verb rest.
///
/// The row is drawn again only when what it draws from changed (`==`): the board passes while a batch works
/// come several a second, and most change nothing of most rows. Its presses go through one reference
/// (`BoardPresses`), never closures, which no two passes could find equal.
struct BoardThreadRow: View, Equatable {
    let placed: MasterBoard.Placed
    let dense: Bool
    /// Landed since his last look.
    let fresh: Bool
    /// The row's own host's client; nil for a remote row whose host is not paired.
    let client: EnvironmentClient?
    let hostName: String?
    /// The row's host where another linked host draws the same glyph (`MasterBoard.namedHost`); empty otherwise.
    var named = ""
    /// The thread's subagents that wait on him, then the ones at work (`MasterBoard.boardAgents`): the row draws
    /// the waiting ones and the working ones it has a time for (`MasterBoard.agentLines`).
    let agents: [MasterBoard.AgentLine]
    let now: Int
    /// He is selecting and this row takes a tick: whether it is ticked. nil at rest, and on a row with no tick.
    var tick: Bool?
    /// His key can word the master for this thread (End review and land), or an order for it is not confirmed
    /// and the press opens the chat; false for a key that cannot send it.
    var tells = false
    /// End review and land's receipt for this row (`EnvironmentClient.orders`), whichever order holds it: it rests
    /// while one goes out or was taken, and opens the chat while one is not confirmed.
    var reviewLook = OrderReceipts.Look()
    /// The row stands under a heading that says "Done by": its clock is its finish, or nothing.
    var times = false
    /// When he last looked at the board (the drawn mark's); nil on a host that keeps no mark.
    var lookedAt: Int?
    /// His presses on the row: its tick while he selects, End review and land, Remove from queue.
    let presses: BoardPresses
    @State private var failure: String?
    @Environment(\.boardMotion) private var board

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.placed == rhs.placed && lhs.dense == rhs.dense && lhs.fresh == rhs.fresh && lhs.client === rhs.client && lhs.hostName == rhs.hostName
            && lhs.named == rhs.named && lhs.agents == rhs.agents && lhs.now == rhs.now && lhs.tick == rhs.tick && lhs.tells == rhs.tells
            && lhs.reviewLook == rhs.reviewLook && lhs.times == rhs.times && lhs.lookedAt == rhs.lookedAt && lhs.presses === rhs.presses
    }

    var body: some View {
        let row = placed.row
        // A wait on the link says the host's one state where this phone finds it cannot take work ("Mac mini is asleep").
        let hostSaid = client.map(\.hostState).flatMap { $0.link.takesWork ? nil : $0.words().sentence } ?? ""
        let line = MasterBoard.line(placed, hostName: hostName, named: named, hostSaid: hostSaid) { MasterBoard.clockTime($0) }
        let due = times ? MasterBoard.due(placed.digest?.eta, now: now) : nil
        let clock = due ?? MasterBoard.clock(placed, now: now)
        // The quieter facts belong to the line of what it runs; a thread that posted a status has said where it stands.
        let busy = placed.group == .working && !line.own && line.detail == StatusDetail.text(row.meta?.busyWith?.line)
        // The row's host out of reach: what it printed since is not known, so no fact of life is said.
        let facts = placed.group == .landed ? .none : MasterBoard.facts(placed, now: now, busy: busy, timed: due?.isEmpty == false, heard: client?.status.transport == .open)
        let when = MasterBoard.statusWhen(of: placed, line: line, now: now)
        // A stopped thread under Needs you shows its one verb at rest; every other verb is in the row's menu.
        let verb = tick == nil && placed.group == .needs && client != nil && row.meta != nil ? MasterBoard.verb(row.status) : nil
        // What Clear puts away: its own need and its subagents'. Offered on every row under Needs you this phone can reach.
        let clear: (() -> Void)? = tick == nil && client != nil && !placed.clears.isEmpty ? { presses.send(.clear(placed.clears, environmentId: row.environmentId)) } : nil
        let press: (title: String, action: () -> Void)? = verb.map { verb in (title: verb.rawValue, action: { act(verb) }) }
        let tally = MasterBoard.tally(placed)
        // The tally is a press where the host sent the thread's own list: one from its count alone has no names
        // to show (`MasterBoard.taskLines`).
        let listed = !dense && placed.group == .working && tally != nil && !(placed.digest?.todos ?? []).isEmpty
        // The list is read only while he has it open: every task's name is searched for the estimate it ends
        // with, and a closed row draws none of them. While he selects, the row is one press and the list rests.
        // A host out of reach draws no time (`times`), so no percent and no task time either: they are made of it.
        let tasks = listed && tick == nil && board?.openTasks.contains(row.key) == true ? MasterBoard.taskLines(placed, now: times ? now : nil) : []
        // Its subagents' times are drawn where its own are: under "Done by", from a host in reach.
        let agentLines = MasterBoard.agentLines(agents, times: times ? placed.digest?.agents : nil, now: now)
        let label = Group {
            if dense {
                DenseRowLabel(row: row, group: placed.group, cause: MasterBoard.withHost(line.detail, line.place), clock: clock, due: due != nil, dueAt: placed.digest?.eta?.at ?? 0, late: facts.late, quiet: facts.quiet, fresh: fresh)
            } else {
                LiveRowLabel(
                    row: row,
                    line: line,
                    thumbs: placed.digest?.looks?.showing == true ? placed.digest?.looks?.thumbs ?? [] : [],
                    client: client,
                    clock: clock,
                    // A finish reads in `foreground`; one whose command has gone quiet stays muted, so two signals on a row do not disagree.
                    due: due != nil && facts.quiet.isEmpty,
                    dueAt: placed.digest?.eta?.at ?? 0,
                    timed: due != nil,
                    facts: facts,
                    percent: times ? MasterBoard.percent(placed, now: now) : nil,
                    ruled: placed.group == .working,
                    when: when,
                    newLine: MasterBoard.newLine(placed, line: line, lookedAt: lookedAt),
                    bare: line.restates(placed.group),
                    tally: tally,
                    tasks: tasks,
                    // The tally opens the task list in place; while he selects, the row is one press and it rests.
                    tasksPress: listed && tick == nil,
                    agents: agentLines,
                    agentsLinked: row.environmentId == nil || client != nil,
                    verb: press,
                    clear: clear,
                    block: client?.operateBlock,
                    clearBlock: client?.approveBlock
                )
            }
        }
        if let tick {
            Button(action: { presses.send(.tick(row.sessionId)) }) { label }
                .buttonStyle(.pressableStatic)
                .environment(\.boardTick, tick)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(tick ? .isSelected : [])
                .accessibilityIdentifier("master-row-\(row.key)")
        } else {
            linked(label)
                .modifier(RowActions(
                    row: row,
                    client: client,
                    clear: clear,
                    bringBack: placed.cleared ? { presses.send(.clear([NeedPress(sessionId: row.sessionId, own: row.meta?.status ?? row.status)], environmentId: row.environmentId, undo: true)) } : nil,
                    review: MasterBoard.inReview(placed.digest?.state) && tells ? { presses.send(.tell(batchKey: row.batchKey, words: $0)) } : nil,
                    reviewLook: reviewLook,
                    onUnqueue: { presses.onUnqueue($0, $1) }
                ))
                .alert("Couldn't do that", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
                    Button("OK", role: .cancel) {}
                } message: {
                    Text(failure ?? "")
                }
                // A row with a button of its own keeps it reachable; a plain row reads as one element.
                .accessibilityElement(children: verb == nil && clear == nil && agentLines.isEmpty && !listed ? .combine : .contain)
                .accessibilityIdentifier("master-row-\(row.key)")
        }
    }

    /// A local row pushes the thread screen; a remote row with a paired host
    /// pushes the thread on that host; a remote row with no paired host is
    /// read only. The link sits hidden behind the label so the List draws no
    /// chevron and a row's own button keeps its tap.
    @ViewBuilder
    private func linked(_ label: some View) -> some View {
        let row = placed.row
        if row.environmentId == nil {
            label.background(NavigationLink(value: ThreadScreenRoute(sessionId: row.sessionId)) { EmptyView() }.opacity(0))
        } else if client != nil, let env = row.environmentId {
            label.background(NavigationLink(value: Route.thread(environmentId: env, sessionId: row.sessionId, seq: nil)) { EmptyView() }.opacity(0))
        } else {
            label
        }
    }

    private func act(_ verb: MasterBoard.Verb) {
        guard let client else { return }
        let id = placed.row.sessionId
        Task {
            // What the answer changes is his own act: the row takes its new place at once.
            board?.asking()
            defer { board?.answered() }
            do {
                switch verb {
                case .start: try await client.start(id)
                case .resume, .revive: try await client.resume(id)
                }
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}

/// The mark a row's state takes in the mark column, by the line's state (a
/// settled thread the batch cannot end for reads as Needs you does). The
/// run plan's rows draw theirs by it too.
func markStatus(_ state: MasterBoard.RowState) -> SessionStatus {
    switch state {
    case .working: .running
    case .waiting: .waiting
    case .failed: .error
    case .watching: .watching
    case .queued: .queued
    case .paused: .paused
    case .stopped: .stopped
    case .done: .idle
    }
}

private struct BoardTickKey: EnvironmentKey {
    static let defaultValue: Bool? = nil
}

extension EnvironmentValues {
    /// While he selects on a master's board: whether the row is ticked; nil at rest and on a row that takes no tick.
    var boardTick: Bool? {
        get { self[BoardTickKey.self] }
        set { self[BoardTickKey.self] = newValue }
    }
}

/// A master in a batch is a sub-master: the crown in the type's column. Every
/// other row its type's glyph, in the type's tint; `quiet` (a landing he has
/// seen) draws it muted, so the rows that ask least carry no colour. While he
/// selects, the column holds the row's tick, the Outbox's (`OutboxTick`): a
/// `primary` disc with its check once ticked, the bare ring muted.
private struct RowKindGlyph: View {
    let row: MasterBoard.Row
    var weight: Font.Weight = .regular
    var quiet = false
    @Environment(\.boardTick) private var tick
    @ScaledMetric(relativeTo: .subheadline) private var width = Layout.glyphWidth

    var body: some View {
        if let tick {
            OutboxTick(on: tick)
                .frame(width: width)
        } else if row.meta?.isMaster == true {
            Glyph(.crown, weight: weight, label: "Master")
                .foregroundStyle(Ink.muted)
                .frame(width: width)
        } else if quiet {
            let type = row.threadType ?? .chat
            Glyph(type.icon, weight: weight, label: type.label)
                .foregroundStyle(Ink.muted)
                .frame(width: width)
        } else {
            TypeGlyph(type: row.threadType, weight: weight)
        }
    }
}

/// A row's leading column, the type glyph's width: a thread's glyph on its
/// first line and its status mark on its second, a step's or a request's
/// mark on its first. One column, so every title on the board stands on one
/// edge (the desktop's rows read the same way).
/// Working's two sort presses, on a row of their own under its heading, each on the edge of the figure it orders:
/// "Done" on the title's edge, where each row's percent stands, and "Done by" on the trailing edge over the finishes.
/// At an accessibility size the finish joins the row's one stack, so no column stands under either: the two are one
/// group of sort controls on the leading edge, named "Sort by".
struct WorkingSortRow: View {
    let sort: MasterBoard.WorkingSort
    let onSort: (MasterBoard.WorkingSort.By) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                    Text(MasterBoard.sortByWords).textStep(.stamp)
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: Layout.sectionGap) { presses }
                        VStack(alignment: .leading, spacing: MasterLayout.lineGap) { presses }
                    }
                }
            } else {
                HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                    Lead()
                    SortPress(by: .percent, sort: sort) { onSort(.percent) }
                    Spacer(minLength: Layout.rowGap)
                    SortPress(by: .finish, sort: sort) { onSort(.finish) }
                }
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.bottom, MasterLayout.lineGap)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var presses: some View {
        SortPress(by: .percent, sort: sort) { onSort(.percent) }
        SortPress(by: .finish, sort: sort) { onSort(.finish) }
    }
}

struct Lead<Mark: View>: View {
    @ScaledMetric(relativeTo: .subheadline) private var width = Layout.glyphWidth
    @ViewBuilder let mark: Mark

    var body: some View {
        mark.frame(width: width)
    }
}

extension Lead where Mark == Spacer {
    /// The column left empty: a second line under a title.
    init() {
        self.init { Spacer(minLength: 0) }
    }
}

/// A row's pill at an accessibility size, where it stands under the row's
/// words: on their edge, past the leading column, so it reads as the row's.
private struct UnderWords: ViewModifier {
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var lead = Layout.glyphWidth

    func body(content: Content) -> some View {
        content.padding(.leading, typeSize.isAccessibilitySize ? lead + Layout.rowGap : 0)
    }
}

/// Clear on a row under Needs you (the desktop's cross): it puts the need away and answers nothing. A small muted
/// cross at the row's end, its touch the whole 44 pt reaching over the row's words; at an accessibility size the
/// word itself, with the row's other press under its words.
private struct ClearPress: View {
    let action: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        if typeSize.isAccessibilitySize {
            PillButton("Clear", action: action)
                .accessibilityLabel(NeedCleared.clearWords)
        } else {
            Button(action: action) {
                Glyph(.xmark, size: .small)
                    .foregroundStyle(Ink.muted)
                    .opacity(enabled ? 1 : 0)
                    // The glyph ends on the text edge; the touch reaches in from it.
                    .frame(width: Layout.hitTarget, height: Layout.hitTarget, alignment: .trailing)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .padding(.leading, MasterLayout.crossReach - Layout.hitTarget)
            .padding(.vertical, (MasterLayout.crossReach - Layout.hitTarget) / 2)
            .accessibilityLabel(NeedCleared.clearWords)
            .accessibilityIdentifier("board-clear")
        }
    }
}

/// Words whose number ticks ("9m", "no output for 11m") in a box that keeps its width while it does: they are
/// drawn over their own widest form (`MasterBoard.steady`), which is laid out and never shown, on the box's
/// `edge`. The column that holds them then changes width only when a fact comes or goes, never at a tick, so
/// the sentence beside it never wraps again with nobody acting, and a row off screen has the height it will
/// have when it comes back. `steady` false (a large text size, where the words wrap and take the row's own
/// width; a time the host said, which no tick changes): the words alone.
private struct TickingWords<Words: View>: View {
    let words: String
    var steady = true
    var edge: Alignment = .trailing
    @ViewBuilder let draw: (String) -> Words

    var body: some View {
        if steady {
            draw(MasterBoard.steady(words))
                .hidden()
                .overlay(alignment: edge) { draw(words) }
        } else {
            draw(words)
        }
    }
}

/// The phases of a status line's fade: at rest, clear for an instant, whole again.
private enum WordsPhase: CaseIterable {
    case rest, clear, whole
}

/// A live row, grounded (docs/IOS-DESIGN.md "The rows, grounded"): two
/// columns. The thread's: the type glyph and the title, and under the title
/// on its edge the status mark's line, when it was said, and how far along
/// the thread is. The trailing one, on the board's right edge: the model's
/// mark and the finish, under the finish how late, under that gone quiet.
/// Its one verb stands at the row's end.
private struct LiveRowLabel: View {
    let row: MasterBoard.Row
    let line: MasterBoard.BoardLine
    /// A prototype showing looks: up to four of them as small pictures under its line.
    let thumbs: [BoardDigest.Looks.Thumb]
    let client: EnvironmentClient?
    let clock: String
    /// The clock is the row's finish: the row's own size in semibold, `foreground`.
    var due = false
    /// The host's time for the row's finish, 0 with none, whether or not the clock shows it: what a fade of the
    /// clock answers to. A finish that only passed, or a tick that rounds it anew, is no change of it.
    var dueAt = 0
    /// The row stands under "Done by": its clock keeps its column even with no time, so the model never stands
    /// under that word.
    var timed = false
    /// What the row says beyond its line, each in its own place: how late and gone quiet under the finish, the
    /// command's sign of life with the line of what it runs.
    var facts = MasterBoard.RowFacts.none
    /// How far along the thread is, 0 to 99; nil where nothing says.
    var percent: Int?
    /// A Working row is one object: a hairline over it parts it from the row above.
    var ruled = false
    /// When the thread posted the status the line shows ("12 min ago", "3:40 AM"), which stands under the
    /// sentence on its edge; nil for any other line.
    var when: String?
    /// The thread's own status was written after his last look.
    var newLine = false
    /// The line would only say what the heading over the row says ("Needs you" under Needs you): the mark alone.
    var bare = false
    let tally: MasterBoard.Tally?
    /// The thread's tasks while he has their list open; none while it is closed.
    var tasks: [MasterBoard.TaskLine] = []
    /// The tally is the press that opens the task list in place (the host sent the list, and he is not selecting).
    var tasksPress = false
    let agents: [MasterBoard.TimedAgent]
    let agentsLinked: Bool
    let verb: (title: String, action: () -> Void)?
    /// Clear, on a row under Needs you; nil elsewhere.
    var clear: (() -> Void)?
    let block: ActionBlock?
    var clearBlock: ActionBlock?
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var reduced
    @ScaledMetric(relativeTo: .subheadline) private var clockColumn = MasterLayout.finishColumn
    @Environment(\.boardMotion) private var board
    /// Bumped when the line's words change by themselves while he looks: one fade of the words a bump.
    @State private var wordsPulse = 0

    /// A line's glyph sits on its one line of text; where the text may wrap (an accessibility size), at its top.
    private var lineAlignment: VerticalAlignment { typeSize.isAccessibilitySize ? .top : .center }

    var body: some View {
        let large = typeSize.isAccessibilitySize
        // The row's one verb stands at its end; at an accessibility size, under its words.
        let layout = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowVertical)) : AnyLayout(HStackLayout(alignment: .center, spacing: Layout.rowGap))
        layout {
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                HStack(alignment: .top, spacing: Layout.rowGap) {
                    VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                        HStack(alignment: lineAlignment, spacing: Layout.rowGap) {
                            RowKindGlyph(row: row, weight: .medium)
                            HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                                title
                                hostGlyph
                                // Large text stacks the finish under the title: the model's mark stays up here.
                                if large { model }
                            }
                        }
                        // Everything under the title stands on the title's edge; the status mark keeps the lead column.
                        HStack(alignment: .top, spacing: Layout.rowGap) {
                            Lead { AgentStatusMark(status: markStatus(line.state), weight: .medium) }
                                .padding(.top, MasterLayout.lineGap)
                            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                                // Large text has no room for a second column: the finish and its facts stand first
                                // under the title, on its edge.
                                if large { finish(alignment: .leading) }
                                // The fade's phases stand above the line's words: clear at once, then whole over
                                // `crossFade`. Opacity is all a phase changes, and only the sentence takes it.
                                if !bare {
                                    PhaseAnimator(WordsPhase.allCases, trigger: wordsPulse) { phase in
                                        statusWords(opacity: phase == .clear ? 0 : 1)
                                    } animation: { phase in
                                        phase == .whole ? Motion.crossFade : nil
                                    }
                                }
                                if let when {
                                    // When the status was said: muted whatever the sentence's ink, never wrapped.
                                    Text(when)
                                        .textStep(.stamp)
                                        .monospacedDigit()
                                        .lineLimit(1)
                                        .accessibilityLabel("Said \(when)")
                                } else if !facts.run.isEmpty {
                                    // What the command it runs last counted or printed ("428 of 1471", "last
                                    // output 4m ago"), on this line of its own: one line whatever it says, so a
                                    // count or a minute that moves never wraps the sentence over it again.
                                    Text(facts.run)
                                        .textStep(.stamp)
                                        .monospacedDigit()
                                        .lineLimit(large ? nil : 1)
                                }
                                done
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if !large { finish(alignment: .trailing) }
                }
                // The open task list, on the row's own edges: each task's mark in the lead column, its words on
                // the title's edge.
                if !tasks.isEmpty {
                    VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                        ForEach(tasks) { task in
                            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                                // The task in hand is a ring in the foreground: the row's own mark is the one spinner.
                                TodoStatusGlyph(status: task.status, live: false)
                                VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                                    Text(task.text)
                                        .textStep(.stamp, tint: task.status == .completed ? Ink.muted : Ink.foreground)
                                        .multilineTextAlignment(.leading)
                                        // Its whole height: a squeezed name would end in an ellipsis.
                                        .fixedSize(horizontal: false, vertical: true)
                                    // At an accessibility size the time stands under the words, as the row's finish does.
                                    if large, let due = task.due { taskDue(due) }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                // When the task is expected done, on the row's trailing edge, where every finish ends.
                                if !large, let due = task.due { taskDue(due) }
                            }
                            .accessibilityElement(children: .combine)
                            .accessibilityLabel("\(task.text), \(task.status == .completed ? "done" : task.status == .inProgress ? "in progress" : "not started")\(task.due.map { ", \(MasterBoard.doneBy.lowercased()) \($0)" } ?? "")")
                        }
                    }
                    .padding(.top, Layout.rowVertical)
                    .accessibilityIdentifier("board-tasks-\(row.key)")
                }
                if !thumbs.isEmpty, let client {
                    LookStrip(client: client, thumbs: thumbs)
                        .padding(.leading, LooksLayout.stripInset)
                        .padding(.top, Layout.rowVertical)
                }
                ForEach(agents) { line in
                    if let time = line.time {
                        AgentTimeLine(agent: line.agent, time: time, linked: agentsLinked)
                    } else {
                        HStack(spacing: Layout.rowGap) {
                            Lead { AgentStatusMark(status: line.agent.status) }
                            AgentAskLine(agent: line.agent, linked: agentsLinked)
                        }
                    }
                }
            }
            if verb != nil || clear != nil {
                HStack(spacing: Layout.rowGap) {
                    if let verb {
                        PillButton(verb.title, action: verb.action)
                            .disabled(block != nil)
                    }
                    if let clear { ClearPress(action: clear).disabled(clearBlock != nil) }
                }
                .modifier(UnderWords())
            }
        }
        .padding(.horizontal, Layout.textEdge)
        // More room between rows than inside one: a Working row is one object.
        .padding(.vertical, ruled ? MasterLayout.rowAir : Layout.rowVertical)
        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
        .overlay(alignment: .top) {
            if ruled { Hairline().padding(.horizontal, Layout.textEdge) }
        }
        .contentShape(Rectangle())
        // The line's words changed by themselves while he looks: one fade of the words (`statusWords`).
        .onChange(of: line.plain) {
            if board?.live() == true { wordsPulse &+= 1 }
        }
    }

    /// Whole: a title cut short names another thread.
    private var title: some View {
        Text(row.title.isEmpty ? "Untitled" : row.title)
            .textStep(.title, weight: .medium)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
            .multilineTextAlignment(.leading)
    }

    @ViewBuilder
    private var hostGlyph: some View {
        if let env = row.environmentId { HostGlyph(environmentId: env) }
    }

    /// When a task of the open list is expected done.
    private func taskDue(_ due: String) -> some View {
        Text(due)
            .textStep(.stamp)
            .monospacedDigit()
            .lineLimit(1)
            .fixedSize()
    }

    /// The row's trailing column, every text of it on one edge: the model's mark and the clock on line one (a
    /// finish in the row's size, semibold; any other clock a caption), under the finish how late it is, in
    /// `foreground` medium and never amber, under that the one amber fact, a command gone quiet. Beside a quiet
    /// command the finish and its lateness read muted: two signals on a row do not disagree. Where the model's
    /// name stands with its mark (an iPad) the two take the column's last line, in their own step: a caption
    /// beside the larger finish would float at whatever x the finish's width left it.
    ///
    /// The column is as wide as its words ask and no wider, and no tick changes what they ask: a finish and its
    /// lateness are times the host said, and the two that count minutes (an elapsed clock, gone quiet) keep the
    /// width of their widest minute (`TickingWords`). So the column takes its own height and leaves its width
    /// to the row, which gives it all it asks beside a sentence that takes the rest.
    private func finish(alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: MasterLayout.lineGap) {
            // The mark on the time's first line, the title's: a range on two lines never drops it between them.
            // Under the title (large text) the time stands alone and the mark stays with the title.
            HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                if alignment == .trailing, !modelNamed { model }
                clockText(alignment: alignment)
            }
            if !facts.stage.isEmpty {
                Text(facts.stage)
                    .textStep(.stamp)
                    .lineLimit(1)
            }
            if !facts.late.isEmpty {
                Text(facts.late)
                    .textStep(.stamp, weight: .medium, tint: facts.quiet.isEmpty ? Ink.foreground : Ink.muted)
                    .monospacedDigit()
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    // Its whole height at a large size: a squeezed fact would end in an ellipsis.
                    .fixedSize(horizontal: false, vertical: typeSize.isAccessibilitySize)
            }
            if !facts.quiet.isEmpty {
                // Its minutes tick: in the trailing column it keeps the width of its widest minute.
                TickingWords(words: facts.quiet, steady: alignment == .trailing) { words in
                    // Whole at a large size: "no output for 1…" would hide the one number that matters.
                    Text(words)
                        .textStep(.stamp, tint: Tint.warningText)
                        .monospacedDigit()
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                        // Its whole height at a large size: a squeezed fact would end in an ellipsis.
                        .fixedSize(horizontal: false, vertical: typeSize.isAccessibilitySize)
                }
            }
            if modelNamed { model }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    /// The model's name stands with its mark: where the board is wide (an iPad), at the usual sizes.
    private var modelNamed: Bool { sizeClass == .regular && !typeSize.isAccessibilitySize }

    /// The model keeps its mark on every row; its name stands with it where the board is wide (an iPad) and is
    /// said to a reader everywhere.
    @ViewBuilder
    private var model: some View {
        if modelNamed {
            ModelMark(provider: row.provider, model: row.model)
        } else {
            // The mark alone to the eye; a reader hears the provider and the model, as beside the name.
            ProviderGlyph(provider: row.provider, beside: timed ? .row : .card)
                .foregroundStyle(Ink.muted)
                .accessibilityElement(children: .combine)
                .accessibilityValue(ModelName.short(row.model))
        }
    }

    @ViewBuilder
    private func clockText(alignment: HorizontalAlignment) -> some View {
        let column: CGFloat? = timed && alignment == .trailing ? clockColumn : nil
        if !clock.isEmpty {
            // A clock that counts ("9m") keeps one width through its minutes; a finish is a time the host said.
            TickingWords(words: clock, steady: !timed && alignment == .trailing) { words in
                Group {
                    if timed {
                        // The finish: the row's own size in semibold, muted beside a command gone quiet.
                        Text(words).textStep(.title, weight: .semibold, tint: due ? Ink.foreground : Ink.muted)
                    } else {
                        Text(words).textStep(.stamp)
                    }
                }
                .monospacedDigit()
                // A weak forecast's range stands on two lines, broken where `MasterBoard.due` says.
                .lineLimit(timed ? 2 : 1)
                .multilineTextAlignment(alignment == .trailing ? .trailing : .leading)
                .accessibilityLabel(timed ? "\(MasterBoard.doneBy) \(clock)" : clock)
            }
            // A finish that moved fades in place, by the host's time for it; a tick that only rounds it again,
            // and an elapsed clock, never do.
            .liveFade(dueAt)
            .frame(minWidth: column, alignment: .trailing)
        } else if let column {
            // No finish: the column stays, empty.
            Color.clear.frame(width: column, height: .zero)
        }
    }

    /// The row's line: the state's word where the heading does not say it, medium, then the detail; with
    /// neither, the state's own word, unless the heading over the row says that word: then the mark stands alone
    /// (`bare`, `BoardLine.restates`). In the row's own size, whole (a thread's
    /// status of the cap's hundred characters fits four lines beside the trailing column). What he must answer
    /// reads in `foreground`, a failure in `destructive`, a status new to him in `foreground`, everything else
    /// muted. A count or a sign of life of what the thread runs stands on the quiet line under the sentence
    /// (`facts.run`), never inside it: it moves at every tick, and inside the sentence it wrapped the row anew.
    private func statusWords(opacity: Double) -> some View {
        let ink: Color = line.toned ? (line.state == .failed ? Tint.destructiveText : Ink.foreground) : newLine ? Ink.foreground : Ink.muted
        let detail = Text(line.detail).font(TextStep.title.font).foregroundStyle(ink)
        let lead = Text(line.word ?? line.state.word).font(TextStep.title.font.weight(.medium)).foregroundStyle(line.state == .failed ? Tint.destructiveText : Ink.muted)
        let stated: Text = line.word != nil ? (line.detail.isEmpty ? lead : Text("\(lead) \(detail)")) : (line.detail.isEmpty ? lead : detail)
        // The host, where its glyph alone is ambiguous, ends the sentence (`BoardLine.place`).
        let after = line.place
        let sentence: Text = after.isEmpty ? stated : Text("\(stated)\(Text(", \(after)").font(TextStep.title.font).foregroundStyle(Ink.muted))")
        let said = [line.detail.isEmpty ? (line.word ?? line.state.word) : line.plain, after].filter { !$0.isEmpty }.joined(separator: ", ")
        // A line that changed while he looks fades in place: its words alone.
        return sentence
            .opacity(opacity)
            .lineLimit(typeSize.isAccessibilitySize ? nil : MasterLayout.postedLines)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityLabel(said)
    }

    /// How far along the thread is, stacked on the title's edge: the percent in the row's size, semibold; under
    /// it the bar, whose fill is the percent; under the bar the tally of its tasks in words. The figure never
    /// animates; the fill slides to its new length.
    @ViewBuilder
    private var done: some View {
        if percent != nil || tally != nil {
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                if let percent {
                    Text(EtaPercent.words(percent))
                        .textStep(.title, weight: .semibold)
                        .monospacedDigit()
                        .lineLimit(1)
                        .accessibilityLabel("\(percent) percent done")
                    // The fill wears a band by how far along while the thread is at work; one that is not keeps
                    // the muted fill. The figure keeps its ink at every percent.
                    RowBar(fraction: Double(percent) / Double(EtaPercent.most + 1), band: line.state == .working ? MasterBoard.DoneBand.of(percent) : nil)
                        .animation(reduced ? nil : Motion.boardTravel, value: percent)
                        .accessibilityHidden(true)
                }
                if let tally {
                    let words = Text(MasterBoard.tallyWords(tally))
                        .textStep(.stamp)
                        .monospacedDigit()
                        .lineLimit(1)
                    if !tasksPress {
                        words.accessibilityLabel("\(tally.done) of \(tally.total) tasks done")
                    } else {
                        // The tally is the press that opens the task list in place.
                        let open = board?.openTasks.contains(row.key) == true
                        Button {
                            withAnimation(reduced ? nil : (open ? Motion.collapse : Motion.expand)) { board?.toggleTasks(row.key) }
                        } label: {
                            HStack(spacing: Layout.tagGap) {
                                words
                                Glyph(.chevronRight, size: .small)
                                    .foregroundStyle(Ink.muted)
                                    .rotationEffect(.degrees(open ? 90 : 0))
                            }
                            .padding(MasterLayout.pressReach)
                            .contentShape(Rectangle())
                            .padding(-MasterLayout.pressReach)
                        }
                        .buttonStyle(.pressableStatic)
                        .accessibilityLabel(MasterBoard.tallySpoken(tally))
                        .accessibilityValue(open ? "Open" : "Closed")
                        .accessibilityIdentifier("board-tally-\(row.key)")
                    }
                }
            }
            .padding(.top, MasterLayout.lineGap)
        }
    }
}

/// A Working row's bar: how far along it is, on a track of one length on every row, never wider than the room
/// the row has (a large text size). Its fill, and only its fill, wears a band by the percent (Landon: "colored
/// red orange yellow green based on amount done"; `MasterBoard.DoneBand`): bands, no gradient; nil (a thread not
/// at work) is the muted fill.
private struct RowBar: View {
    let fraction: Double
    var band: MasterBoard.DoneBand?
    @ScaledMetric private var width: CGFloat

    /// `length`: the track's, before Dynamic Type scales it; a subagent's line takes a short one.
    init(fraction: Double, band: MasterBoard.DoneBand? = nil, length: CGFloat = MasterLayout.barWidth) {
        self.fraction = fraction
        self.band = band
        _width = ScaledMetric(wrappedValue: length, relativeTo: .caption)
    }

    private var fill: Color {
        switch band {
        case .low?: Tint.doneLow
        case .some?: Tint.doneSome
        case .most?: Tint.doneMost
        case .near?: Tint.doneNear
        case nil: Ink.muted
        }
    }

    var body: some View {
        Capsule()
            .fill(Surface.muted)
            .frame(height: MasterLayout.barHeight)
            .frame(maxWidth: width)
            .overlay(alignment: .leading) {
                GeometryReader { track in
                    Capsule()
                        .fill(fill)
                        .frame(width: track.size.width * min(max(fraction, 0), 1))
                }
            }
    }
}

/// A row that waits or landed, on the board's own edges: the type glyph and
/// the title, under the title on its edge why it waits, and on the trailing
/// edge its clock (a finish under "Done by", in the row's size and semibold)
/// with how late it is under it. No mark: the heading says it waits or
/// landed. A landing he has seen reads muted, glyph and all; one new to him
/// in `foreground` medium.
private struct DenseRowLabel: View {
    let row: MasterBoard.Row
    let group: MasterBoard.Group
    let cause: String
    let clock: String
    /// The clock is the row's finish, under "Done by": said in `foreground`.
    var due = false
    /// The host's time for that finish, 0 with none.
    var dueAt = 0
    /// How far the finish has slipped ("20 min late"), under it; "" with none.
    var late = ""
    /// A command gone quiet past what is normal ("no output for 11m"), amber, under that; "" with none.
    var quiet = ""
    let fresh: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    private var seen: Bool { group == .landed && !fresh }

    var body: some View {
        let large = typeSize.isAccessibilitySize
        HStack(alignment: .top, spacing: Layout.rowGap) {
            RowKindGlyph(row: row, quiet: seen)
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    title
                    hostGlyph
                }
                if large { clockStack(alignment: .leading) }
                if !cause.isEmpty {
                    Text(cause)
                        .textStep(.stamp)
                        .lineLimit(large ? nil : 2)
                        .multilineTextAlignment(.leading)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !large { clockStack(alignment: .trailing) }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        // The touch is a row's 44 pt; the words sit at its top, so a heading is as far from a one-line row's title
        // as from a two-line row's.
        .frame(minHeight: Layout.rowHeight, alignment: .top)
        .contentShape(Rectangle())
    }

    private var title: some View {
        Text(row.title.isEmpty ? "Untitled" : row.title)
            .textStep(.title, weight: fresh ? .medium : .regular, tint: seen ? Ink.muted : Ink.foreground)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
            .multilineTextAlignment(.leading)
    }

    @ViewBuilder
    private var hostGlyph: some View {
        if let env = row.environmentId { HostGlyph(environmentId: env) }
    }

    /// The clock, and under it on its edge how late the finish is.
    private func clockStack(alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: MasterLayout.lineGap) {
            // How long it has waited counts minutes: it keeps the width of its widest minute, so the title beside
            // it never wraps again at a tick. A finish, and when a row landed, are times: drawn as they are.
            TickingWords(words: clock, steady: !due && group != .landed && alignment == .trailing) { words in
                Group {
                    if due {
                        Text(words).textStep(.title, weight: .semibold)
                    } else {
                        Text(words).textStep(.stamp)
                    }
                }
                .monospacedDigit()
                .lineLimit(1)
                .accessibilityLabel(due && !clock.isEmpty ? "\(MasterBoard.doneBy) \(clock)" : clock)
            }
            .liveFade(dueAt)
            if !late.isEmpty {
                Text(late)
                    .textStep(.stamp, weight: .medium, tint: quiet.isEmpty ? Ink.foreground : Ink.muted)
                    .monospacedDigit()
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    // Its whole height at a large size: a squeezed fact would end in an ellipsis.
                    .fixedSize(horizontal: false, vertical: typeSize.isAccessibilitySize)
            }
            if !quiet.isEmpty {
                TickingWords(words: quiet, steady: alignment == .trailing) { words in
                    Text(words)
                        .textStep(.stamp, tint: Tint.warningText)
                        .monospacedDigit()
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                        // Its whole height at a large size: a squeezed fact would end in an ellipsis.
                        .fixedSize(horizontal: false, vertical: typeSize.isAccessibilitySize)
                }
            }
        }
        .fixedSize(horizontal: alignment == .trailing, vertical: false)
    }
}

/// A thing that has not started, on a waiting row's edges (the desktop's
/// `ComingRowView`): a thread the master said it will start (a dashed
/// circle) or one of the batch's own steps (the step's glyph), under its
/// title why it waits, and on the trailing edge when it is expected done. It
/// opens nothing, so it takes no press.
struct BoardComingRow: View {
    let coming: MasterBoard.ComingRow
    let now: Int
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let due = MasterBoard.due(coming.eta?.at, now: now)
        let large = typeSize.isAccessibilitySize
        HStack(alignment: .top, spacing: Layout.rowGap) {
            Lead {
                Glyph(coming.kind == .step ? .terminal : .circleDashed, label: coming.kind == .step ? "Step" : "Not started")
                    .foregroundStyle(Ink.muted)
            }
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                Text(coming.title.isEmpty ? "Untitled" : coming.title)
                    .textStep(.title)
                    .lineLimit(large ? nil : 2)
                    .multilineTextAlignment(.leading)
                if large { clock(due) }
                Text(coming.cause)
                    .textStep(.stamp)
                    .lineLimit(large ? nil : 2)
                    .multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !large { clock(due).fixedSize() }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight, alignment: .top)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("board-coming-\(coming.id)")
    }

    @ViewBuilder
    private func clock(_ due: String) -> some View {
        if !due.isEmpty {
            Text(due)
                .textStep(.title, weight: .semibold)
                .monospacedDigit()
                .lineLimit(1)
                .liveFade(coming.eta?.at ?? 0)
                .accessibilityLabel("\(MasterBoard.doneBy) \(due)")
        }
    }
}

/// A subagent that waits on him, under its thread's row beside its amber
/// mark: its title and what it asks. The line opens the agent's own thread
/// screen, where its approval or question is answered.
private struct AgentAskLine: View {
    let agent: MasterBoard.AgentLine
    let linked: Bool

    var body: some View {
        AgentOpens(agent: agent, linked: linked) {
            HStack(spacing: Layout.tagGap) {
                Text(agent.title.isEmpty ? "Subagent" : agent.title)
                    .textStep(.meta, tint: Ink.foreground)
                    .lineLimit(1)
                if let detail = agent.what?.detail {
                    Text(detail)
                        .textStep(.meta)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: ButtonMetrics.small)
            .contentShape(Rectangle())
        }
    }
}

/// A subagent at work that its host has a time for, under its thread's row on one line (rowBody.ts `agentTime`,
/// MasterRow.tsx `AgentLineRow`): the still working mark in the lead column, its title on the title's edge, and on
/// the trailing edge how far along it is, a short bar in the percent's band, and its finish, which ends where the
/// row's own finish ends. Every word in the meta step, the title alone in `foreground`; the percents keep one
/// column, so they and the bars line up down the lines. At an accessibility size the title takes the line and
/// the percent, the bar and the finish stand under it on its edge. The line opens the agent's own thread screen.
private struct AgentTimeLine: View {
    let agent: MasterBoard.AgentLine
    let time: MasterBoard.AgentTime
    let linked: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduced
    @ScaledMetric(relativeTo: .footnote) private var percentColumn = MasterLayout.agentPercentColumn
    @ScaledMetric(relativeTo: .footnote) private var dueColumn = MasterLayout.agentDueColumn

    var body: some View {
        let large = typeSize.isAccessibilitySize
        let title = agent.title.isEmpty ? "Subagent" : agent.title
        AgentOpens(agent: agent, linked: linked) {
            HStack(alignment: large ? .top : .center, spacing: Layout.rowGap) {
                Lead { StepStateMark(state: StepStateMark.of(agent.status)) }
                if large {
                    VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                        titleText(title)
                        HStack(spacing: Layout.rowGap) {
                            done(edge: .leading)
                            Text(time.due)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    titleText(title)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    done(edge: .trailing)
                    Text(time.due)
                        .frame(minWidth: dueColumn, alignment: .trailing)
                }
            }
            .textStep(.meta)
            .monospacedDigit()
            .lineLimit(1)
            .frame(minHeight: ButtonMetrics.small)
            .contentShape(Rectangle())
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken(title))
        }
    }

    /// The title: whole at an accessibility size, else one line cut at its end.
    private func titleText(_ title: String) -> some View {
        Text(title)
            .foregroundStyle(Ink.foreground)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
            .truncationMode(.tail)
            .fixedSize(horizontal: false, vertical: typeSize.isAccessibilitySize)
    }

    /// The percent in its own column, then the short bar in the percent's band; nothing where the host sends no
    /// progress, and the finish keeps its place. Stacked (an accessibility size) nothing stands over the percent
    /// to line up with, so it takes its own width: a column would cut it.
    @ViewBuilder
    private func done(edge: Alignment) -> some View {
        if let percent = time.percent {
            HStack(spacing: Layout.tagGap) {
                Text(EtaPercent.words(percent))
                    .frame(width: typeSize.isAccessibilitySize ? nil : percentColumn, alignment: edge)
                    .fixedSize()
                RowBar(fraction: Double(percent) / Double(EtaPercent.most + 1), band: MasterBoard.DoneBand.of(percent), length: MasterLayout.agentBarWidth)
                    .animation(reduced ? nil : Motion.boardTravel, value: percent)
            }
        }
    }

    /// "Read the sync code, working, 62 percent done, done by 7:19 AM".
    private func spoken(_ title: String) -> String {
        let percent = time.percent.map { ", \($0) percent done" } ?? ""
        return "\(title), \(StatusWord.working.lowercased())\(percent), \(MasterBoard.doneBy.lowercased()) \(time.due)"
    }
}

/// A subagent's line as a press that opens the agent's own thread screen, on its host; read only where that
/// host is not paired. No disclosure chevron: the line's last word ends on the row's own edge.
private struct AgentOpens<Label: View>: View {
    let agent: MasterBoard.AgentLine
    let linked: Bool
    @ViewBuilder let label: Label

    var body: some View {
        if !linked {
            label
        } else if let env = agent.environmentId {
            NavigationLink(value: Route.thread(environmentId: env, sessionId: agent.id, seq: nil)) { label }
                .buttonStyle(.pressableStatic)
                .navigationLinkIndicatorVisibility(.hidden)
        } else {
            NavigationLink(value: ThreadScreenRoute(sessionId: agent.id)) { label }
                .buttonStyle(.pressableStatic)
                .navigationLinkIndicatorVisibility(.hidden)
        }
    }
}

// MARK: - the rows that are not threads

/// What the master raised that only he can do: the amber mark, the title (what
/// he must do) and its detail, and Clear at its end (`batch.clearNeed`): a
/// tap on its words brings the master's chat forward to answer. A swipe and
/// VoiceOver's action clear it too; it has no menu, since one held open over the board would cover updates the visit's
/// dwell still counts as read. At an
/// accessibility size nothing is cut: the title and the detail both wrap.
struct BoardNeedRow: View {
    let need: NeedsYou
    let block: ActionBlock?
    let onReply: () -> Void
    let onDismiss: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowVertical)) : AnyLayout(HStackLayout(alignment: .center, spacing: Layout.rowGap))
        layout {
            Button(action: onReply) {
                HStack(alignment: .top, spacing: Layout.rowGap) {
                    Lead { AgentStatusMark(status: .waiting, weight: .medium) }
                        .padding(.top, MasterLayout.lineGap)
                    words
                    Spacer(minLength: 0)
                }
                .padding(.vertical, Layout.rowVertical)
                .frame(minHeight: Layout.rowHeight)
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressableStatic)
            ClearPress(action: onDismiss)
                .disabled(block != nil)
                .modifier(UnderWords())
        }
        .padding(.horizontal, Layout.textEdge)
        .swipeActions(edge: .trailing) {
            Button("Clear", icon: .xmark, action: onDismiss)
                .tcSwipe()
                .disabled(block != nil)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel([need.title, StatusDetail.text(need.detail)].compactMap { $0 }.joined(separator: ". "))
        .accessibilityHint("Opens the chat to answer")
        .accessibilityAction(named: NeedCleared.clearWords, onDismiss)
        .accessibilityIdentifier("board-need-\(need.id)")
    }

    @ViewBuilder
    private var words: some View {
        let detail = StatusDetail.text(need.detail)
        if typeSize.isAccessibilitySize {
            // Where to press is never dropped: both wrap.
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                title
                if let detail {
                    Text(detail)
                        .textStep(.meta)
                        .multilineTextAlignment(.leading)
                }
            }
        } else {
            // The title, then what it asks under it. Each takes a second line where it must, and the detail is
            // never dropped for want of room: it says what his answer is for.
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                title.lineLimit(2)
                if let detail {
                    Text(detail)
                        .textStep(.meta)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
            }
        }
    }

    private var title: some View {
        Text(need.title)
            .textStep(.title, weight: .medium)
            .multilineTextAlignment(.leading)
    }
}

/// A limit that is out, in the limits strip's words (`LimitRowLabel`,
/// Shell/LimitStripRows.swift): what is out and until when, over how many
/// threads it stopped, and its presses ("Resume all", "Resume as Opus"). A
/// limit its host clears by itself asks nothing: the queue's muted mark and
/// no press. The threads themselves sit under Waiting.
struct BoardLimitRow: View, Equatable {
    let limit: MasterBoard.LimitRow
    /// The row's presses as this phone can send them now (`LimitRow.presses(able:)`): each names and moves only
    /// the threads whose own host takes a press from here.
    let offered: [MasterBoard.LimitRow.Press]
    /// A press of this row is out: both wait for its answer.
    let busy: Bool
    let presses: BoardPresses

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.limit == rhs.limit && lhs.offered == rhs.offered && lhs.busy == rhs.busy && lhs.presses === rhs.presses
    }

    var body: some View {
        LimitRowLabel(
            title: limit.title,
            detail: limit.detail,
            quiet: limit.quiet,
            presses: offered.map { LimitRowPress(id: $0.press, label: $0.label, off: $0.off) },
            busy: busy
        ) { picked in
            if let press = offered.first(where: { $0.press == picked }) { presses.send(.limit(limit, press)) }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        .accessibilityIdentifier("board-\(limit.id)")
    }
}

/// A step of the batch as a row, drawn as a thread's is: the terminal glyph
/// and its name with its clock, then its mark and its line. Under Working
/// while it runs (how far it is; Stop, a quiet word at the line's end, on a
/// shell step or a publish), under Needs you once it failed (what failed in
/// red, and Run again). A tap opens its console under it; the chevron after
/// its name says so and turns.
struct BoardStepRow: View, Equatable {
    let step: BatchSteps.LiveStep
    let failed: Bool
    let open: Bool
    let block: ActionBlock?
    /// Run again's press as its receipt stands (`OrderReceipts`): Sending, Sent or Not confirmed.
    var press = OrderReceipts.Look()
    /// Under a heading that says "Done by": the step's finish ("" with none), in place of how long it has run.
    var due: String?
    /// The host's time for that finish: what a fade of it answers to.
    var dueAt: Int?
    /// His presses on the row: its console opened or closed, Stop, Run again.
    let presses: BoardPresses
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var markHeight = Layout.markWidth

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.step == rhs.step && lhs.failed == rhs.failed && lhs.open == rhs.open && lhs.block == rhs.block && lhs.press == rhs.press
            && lhs.due == rhs.due && lhs.dueAt == rhs.dueAt && lhs.presses === rhs.presses
    }

    var body: some View {
        let large = typeSize.isAccessibilitySize
        let stopVertical = max(ButtonMetrics.smallVertical, (ButtonMetrics.small - markHeight) / 2)
        // Run again stands at the row's end; at an accessibility size, under its words.
        let layout = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowVertical)) : AnyLayout(HStackLayout(alignment: .center, spacing: Layout.rowGap))
        VStack(alignment: .leading, spacing: 0) {
            layout {
                VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                    Button(action: { presses.send(.toggleStep(step.id)) }) {
                        HStack(alignment: large ? .top : .center, spacing: Layout.rowGap) {
                            Lead {
                                Glyph(.terminal, weight: .medium, label: "Step")
                                    .foregroundStyle(Ink.muted)
                            }
                            HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                                // The step stored as "Gate" is said as "Tests" wherever the board names it.
                                Text(BoardAccount.stepWord(step.name))
                                    .textStep(.title, weight: .medium)
                                    .lineLimit(large ? 2 : 1)
                                Glyph(.chevronRight, size: .small)
                                    .foregroundStyle(Ink.muted)
                                    .rotationEffect(.degrees(open ? 90 : 0))
                                    .accessibilityHidden(true)
                                Spacer(minLength: Layout.rowGap)
                                if let due {
                                    if !due.isEmpty {
                                        Text(due)
                                            .textStep(.stamp, tint: Ink.foreground)
                                            .lineLimit(1)
                                            .liveFade(dueAt ?? 0)
                                            .accessibilityLabel("\(MasterBoard.doneBy) \(due)")
                                    }
                                } else if !failed, let since = step.startedAt {
                                    ElapsedText(since: since)
                                }
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.pressableStatic)
                    .accessibilityValue(open ? "Log shown" : "Log hidden")
                    .accessibilityHint(open ? "Hides the log" : "Shows the log")
                    HStack(alignment: large ? .top : .center, spacing: Layout.rowGap) {
                        Lead { StepGlyph(status: step.status) }
                        line
                        Spacer(minLength: Layout.rowGap)
                        if !failed, BatchSteps.stoppable(step) {
                            // Let out the pad and any spare height from the button's minimum, so Stop ends at
                            // the clock's edge and the mark and words set the line's height.
                            Button("Stop") { presses.send(.stopStep(step.id)) }
                                .tcButton(.ghost, size: .small)
                                .padding(.vertical, -stopVertical)
                                .padding(.trailing, -ButtonMetrics.smallPadding)
                                .disabled(block != nil)
                        }
                    }
                }
                if failed {
                    // Not confirmed, the press opens the chat to check (the board's answer to `runAgain` knows): never a second order.
                    // Not confirmed it is live, link or no link: opening the chat needs no host.
                    PillButton(press.title ?? "Run again") { presses.send(.runAgain(step.name)) }
                        .disabled(press.line == nil && (block != nil || press.rests))
                        .modifier(UnderWords())
                }
            }
            .padding(.horizontal, Layout.textEdge)
            .padding(.vertical, Layout.rowVertical)
            .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
            if open {
                StepConsole(step: step)
                    .transition(AnyTransition.console(reduced: reduceMotion))
            }
        }
        .accessibilityIdentifier("step-\(step.id)")
    }

    /// Failed: what failed, in red, under "Failed" unless the words say it.
    /// Running: how far it is, else what the host says it is at, else the word.
    @ViewBuilder
    private var line: some View {
        if failed {
            let said = MasterBoard.stepFailureLine(step)
            let detail = Text(said.detail).font(TextStep.meta.font.weight(said.word == nil ? .medium : .regular)).foregroundStyle(Tint.destructiveText)
            Group {
                if let word = said.word {
                    let lead = Text(word).font(TextStep.meta.font.weight(.medium)).foregroundStyle(Tint.destructiveText)
                    said.detail.isEmpty ? lead : Text("\(lead) \(detail)")
                } else {
                    detail
                }
            }
            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
        } else {
            Text(running)
                .textStep(.meta)
                .monospacedDigit()
                .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
        }
    }

    private var running: String {
        // The tests step counts its checks (type check, guards, tests, build), not tests: "3 of 7 checks".
        if let progress = BatchSteps.progress(step), step.kind == .gate, progress.fraction != nil { return "\(progress.count) checks" }
        if let progress = BatchSteps.progress(step) { return [progress.count, progress.label].compactMap { $0 }.joined(separator: ", ") }
        return StatusDetail.sentenceStart(StatusDetail.text(step.detail)) ?? "Running"
    }
}

/// A fold's line: "57 more in the queue", "64 earlier", with the chevron that turns as it opens.
struct BoardFoldRow: View {
    let words: String
    let open: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Layout.rowGap) {
                Lead {
                    Glyph(.chevronRight, size: .small)
                        .foregroundStyle(Ink.muted)
                        .rotationEffect(.degrees(open ? 90 : 0))
                }
                Text(words)
                    .textStep(.meta)
                    .monospacedDigit()
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Layout.textEdge)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableStatic)
        .accessibilityValue(open ? "Open" : "Closed")
    }
}

/// The kit's swipes and context menu on a row, with the batch's own rows in
/// its slot, each act on the row's own host; a row whose host this phone is
/// not paired with carries none.
private struct RowActions: ViewModifier {
    let row: MasterBoard.Row
    let client: EnvironmentClient?
    /// Clear, on a row under Needs you; the way back, on one whose need he put away.
    var clear: (() -> Void)?
    var bringBack: (() -> Void)?
    /// The thread is in a review and his key may tell the master: End review and land sends these words.
    var review: ((String) -> Void)?
    var reviewLook = OrderReceipts.Look()
    let onUnqueue: (EnvironmentClient, String) -> Void
    @Environment(AppModel.self) private var app
    @Environment(\.boardMotion) private var board
    @State private var failure: String?

    func body(content: Content) -> some View {
        if let client, let meta = row.meta {
            let block = client.operateBlock
            content
                // Its menu over the board rests the visit while it is up, as the board's other menus do.
                .threadRowActions(client: client, meta: meta, onMenu: { board?.menu($0) }) {
                    if let clear {
                        Button(action: clear) { Label(NeedCleared.clearWords, icon: .xmark) }
                            .disabled(client.approveBlock != nil)
                    } else if let bringBack {
                        Button(action: bringBack) { Label(NeedCleared.bringBackWords, icon: .arrowUturnBackward) }
                            .disabled(client.approveBlock != nil)
                    }
                    if meta.status == .queued {
                        Button { act { try await client.start(meta.id) } } label: { Label("Start now", icon: .play) }
                            .disabled(block != nil)
                        // Out of the queue only while it still waits: one that started meanwhile is left running.
                        Button { onUnqueue(client, meta.id) } label: { Label("Remove from queue", icon: .xmark) }
                            .disabled(block != nil)
                    } else {
                        if ThreadBatch.hasRunningTurn(meta) {
                            Button { act { _ = try await client.sessionBatch(.pause, ids: [meta.id]) } } label: { Label("Pause", icon: .pause) }
                                .disabled(block != nil)
                            Button { act { try await client.stop(meta.id) } } label: { Label("Stop", icon: .stop) }
                                .disabled(block != nil)
                        }
                        if meta.status == .paused || meta.status == .stopped {
                            Button { act { try await client.resume(meta.id) } } label: { Label("Resume", icon: .play) }
                                .disabled(block != nil)
                        }
                        // A thread a limit holds has that limit's press for itself: its host moves it, not the master.
                        ForEach(limitPresses(meta), id: \.self) { press in
                            Button {
                                Task {
                                    board?.asking()
                                    await LimitPresses.run(press, [LimitStrip.Target(environmentId: nil, sessionId: meta.id, title: meta.title)], home: client, registry: app.registry)
                                    board?.answered()
                                }
                            } label: {
                                Label(LimitStrip.pressLabel(press, count: 1), icon: .play)
                            }
                            .disabled(block != nil)
                        }
                    }
                    if let review {
                        let words = MasterBoard.endReviewWords([MasterBoard.OrderThread(row)])
                        Button { review(words) } label: {
                            Label(reviewLook.line != nil ? OrderReceipts.checkWords : reviewLook.title ?? "End review and land", icon: .arrowTriangleMerge)
                        }
                        .disabled(reviewLook.rests && reviewLook.line == nil)
                    }
                }
                .alert("Couldn't do that", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
                    Button("OK", role: .cancel) {}
                } message: {
                    Text(failure ?? "")
                }
        } else {
            content
        }
    }

    /// The limit presses this one thread takes now: Resume once its model has room again, Resume as Opus for a
    /// Fable thread while Opus 5.5 has some (the limits strip's rule over the thread alone).
    private func limitPresses(_ meta: SessionMeta) -> [LimitStrip.Press] {
        guard meta.failure?.limit != nil else { return [] }
        let now = Int(Date.now.timeIntervalSince1970 * 1000)
        guard let line = LimitStrip.lines([LimitResume.Stopped(meta)], clock: { _ in "" }, now: now).first else { return [] }
        return LimitStrip.Press.allCases.filter { !line.ids(for: $0).isEmpty }
    }

    private func act(_ body: @escaping () async throws -> Void) {
        Task {
            board?.asking()
            defer { board?.answered() }
            do {
                try await body()
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}
