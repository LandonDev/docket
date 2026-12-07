import SwiftUI
import TempCodeClient
import TempCodeContract

/// One thread of the batch on the board (docs/IOS-DESIGN.md "Master: the
/// batch is the hero"). Under Needs you and Working a row is two lines: the
/// type glyph and the title with its clock, then the status mark and its
/// line (the question, the failure, its own status) with a task thread's
/// tally. Under Waiting and Landed it is one line, the title, its cause and its clock,
/// the cause going under the title only when both do not fit. A plan and the
/// build it started are one row under the plan's title; a child on another
/// host carries that host's glyph. The row drills into the child's own
/// thread screen; its context menu (the kit's, local rows only) adds Start
/// now and Remove from queue for a queued child, Pause and Stop for a working
/// one, Resume for a paused or stopped one, End review and land for one in a
/// review (his message to the master) and a limit's own press for a thread a
/// limit holds. While he selects (`tick`), a row on this host wears a tick in
/// its type's place and a tap ticks it; its menu and its verb rest.
struct BoardThreadRow: View {
    let placed: MasterBoard.Placed
    let dense: Bool
    /// Landed since his last look.
    let fresh: Bool
    /// The row's own host's client; nil for a remote row whose host is not paired.
    let client: EnvironmentClient?
    let hostName: String?
    /// The thread's subagents that wait on him.
    let agents: [MasterBoard.AgentLine]
    let now: Int
    /// He is selecting and this row takes a tick: whether it is ticked. nil at rest, and on a row with no tick.
    var tick: Bool?
    var onTick: () -> Void = {}
    /// His message to the master, as if typed (End review and land); nil for a key that cannot send it.
    var onTell: ((String) -> Void)?
    @State private var failure: String?

    var body: some View {
        let row = placed.row
        let line = MasterBoard.line(placed, hostName: hostName) { MasterBoard.clockTime($0) }
        let clock = MasterBoard.clock(placed, now: now)
        // A stopped thread under Needs you shows its one verb at rest; every other verb is in the row's menu.
        let verb = tick == nil && placed.group == .needs && row.environmentId == nil ? MasterBoard.verb(row.status) : nil
        let press: (title: String, action: () -> Void)? = verb.map { verb in (title: verb.rawValue, action: { act(verb) }) }
        let label = Group {
            if dense {
                DenseRowLabel(row: row, group: placed.group, cause: line.detail, clock: clock, fresh: fresh)
            } else {
                LiveRowLabel(
                    row: row,
                    line: line,
                    thumbs: placed.digest?.looks?.showing == true ? placed.digest?.looks?.thumbs ?? [] : [],
                    client: client,
                    clock: clock,
                    tally: MasterBoard.tally(placed),
                    agents: agents,
                    agentsLinked: row.environmentId == nil || client != nil,
                    verb: press,
                    block: client?.operateBlock
                )
            }
        }
        if let tick {
            Button(action: onTick) { label }
                .buttonStyle(.pressableStatic)
                .environment(\.boardTick, tick)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(tick ? .isSelected : [])
                .accessibilityIdentifier("master-row-\(row.key)")
        } else {
            linked(label)
                .modifier(RowActions(row: row, client: client, review: MasterBoard.inReview(placed.digest?.state) ? onTell : nil))
                .alert("Couldn't do that", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
                    Button("OK", role: .cancel) {}
                } message: {
                    Text(failure ?? "")
                }
                // A row with a button of its own keeps it reachable; a plain row reads as one element.
                .accessibilityElement(children: verb == nil && agents.isEmpty ? .combine : .contain)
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
/// settled thread the batch cannot end for reads as Needs you does).
private func markStatus(_ state: MasterBoard.RowState) -> SessionStatus {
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
private struct Lead<Mark: View>: View {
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

/// A live row: the type glyph and the title with its clock, then the status
/// mark and its line, and its one verb at the row's end.
private struct LiveRowLabel: View {
    let row: MasterBoard.Row
    let line: MasterBoard.BoardLine
    /// A prototype showing looks: up to four of them as small pictures under its line.
    let thumbs: [BoardDigest.Looks.Thumb]
    let client: EnvironmentClient?
    let clock: String
    let tally: MasterBoard.Tally?
    let agents: [MasterBoard.AgentLine]
    let agentsLinked: Bool
    let verb: (title: String, action: () -> Void)?
    let block: ActionBlock?
    @Environment(\.dynamicTypeSize) private var typeSize

    /// A line's glyph sits on its one line of text; where the text may wrap (an accessibility size), at its top.
    private var lineAlignment: VerticalAlignment { typeSize.isAccessibilitySize ? .top : .center }

    var body: some View {
        // The row's one verb stands at its end; at an accessibility size, under its words.
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowVertical)) : AnyLayout(HStackLayout(alignment: .center, spacing: Layout.rowGap))
        layout {
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                HStack(alignment: lineAlignment, spacing: Layout.rowGap) {
                    RowKindGlyph(row: row, weight: .medium)
                    titleLine
                }
                HStack(alignment: lineAlignment, spacing: Layout.rowGap) {
                    Lead { AgentStatusMark(status: markStatus(line.state), weight: .medium) }
                    statusLine
                }
                if !thumbs.isEmpty, let client {
                    LookStrip(client: client, thumbs: thumbs)
                        .padding(.leading, LooksLayout.stripInset)
                        .padding(.top, Layout.rowVertical)
                }
                ForEach(agents) { agent in
                    HStack(spacing: Layout.rowGap) {
                        Lead { AgentStatusMark(status: agent.status) }
                        AgentAskLine(agent: agent, linked: agentsLinked)
                    }
                }
            }
            if let verb {
                PillButton(verb.title, action: verb.action)
                    .disabled(block != nil)
                    .modifier(UnderWords())
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
        .contentShape(Rectangle())
    }

    private var title: some View {
        Text(row.title.isEmpty ? "Untitled" : row.title)
            .textStep(.title, weight: .medium)
    }

    @ViewBuilder
    private var clockText: some View {
        if !clock.isEmpty {
            Text(clock)
                .textStep(.stamp)
                .lineLimit(1)
        }
    }

    @ViewBuilder
    private var hostGlyph: some View {
        if let env = row.environmentId { HostGlyph(environmentId: env) }
    }

    @ViewBuilder
    private var titleLine: some View {
        if typeSize.isAccessibilitySize {
            // Beside the title while both fit (a wide desk); stacked where the clock would leave it two letters.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    title.lineLimit(1)
                    Spacer(minLength: Layout.rowGap)
                    clockText
                }
                VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                    title.lineLimit(2)
                    clockText
                }
            }
        } else {
            // The model stands beside the title only while the whole title fits: the title's words come first.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    title.lineLimit(1)
                    hostGlyph
                    Spacer(minLength: Layout.rowGap)
                    ModelMark(provider: row.provider, model: row.model)
                    clockText
                }
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    title.lineLimit(1)
                    hostGlyph
                    Spacer(minLength: Layout.rowGap)
                    clockText
                }
            }
        }
    }

    /// The state's word where the heading does not say it, medium, then the
    /// detail; with neither, the state's own word, so the mark never stands
    /// alone. What he must answer reads in `foreground`, a failure in
    /// `destructive`, everything else muted: the mark is the one amber thing.
    private var statusLine: some View {
        let ink: Color = !line.toned ? Ink.muted : line.state == .failed ? Tint.destructiveText : Ink.foreground
        let detail = Text(line.detail).font(TextStep.meta.font).foregroundStyle(ink)
        let lead = Text(line.word ?? line.state.word).font(TextStep.meta.font.weight(.medium)).foregroundStyle(line.state == .failed ? Tint.destructiveText : Ink.muted)
        return HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
            Group {
                if line.word != nil {
                    line.detail.isEmpty ? lead : Text("\(lead) \(detail)")
                } else {
                    line.detail.isEmpty ? lead : detail
                }
            }
            .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
            .accessibilityLabel(line.detail.isEmpty ? (line.word ?? line.state.word) : line.plain)
            Spacer(minLength: Layout.rowGap)
            if let tally {
                CountText(tally.text)
                    .accessibilityLabel("\(tally.done) of \(tally.total) tasks done")
            }
        }
    }
}

/// A row that waits or landed: one line, read down the list as columns. No
/// mark: the heading says it waits or landed. The cause follows its title,
/// on one edge down the list where the row is wide enough (`causeEdge`), and
/// under the title where it is not; the clock ends the row. A landing he has seen reads muted, glyph and all;
/// one new to him in `foreground` medium.
private struct DenseRowLabel: View {
    let row: MasterBoard.Row
    let group: MasterBoard.Group
    let cause: String
    let clock: String
    let fresh: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    private var seen: Bool { group == .landed && !fresh }

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                stacked(titleLines: 2, alignment: .top)
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .center, spacing: Layout.rowGap) {
                        RowKindGlyph(row: row, quiet: seen)
                        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                            if cause.isEmpty {
                                title.lineLimit(1)
                                hostGlyph
                            } else {
                                // The causes start on one edge down a wide list; a title past it pushes its own.
                                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                                    title.lineLimit(1)
                                    hostGlyph
                                }
                                .frame(minWidth: MasterLayout.causeEdge, alignment: .leading)
                                causeText
                            }
                            Spacer(minLength: Layout.rowGap)
                            clockText
                        }
                    }
                    stacked(titleLines: 1, alignment: .center)
                }
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        // The touch is a row's 44 pt; the words sit at its top, so a heading is as far from a one-line row's title
        // as from a two-line row's.
        .frame(minHeight: Layout.rowHeight, alignment: .top)
        .contentShape(Rectangle())
    }

    /// The cause under the title, on the title's edge.
    private func stacked(titleLines: Int, alignment: VerticalAlignment) -> some View {
        VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
            HStack(alignment: alignment, spacing: Layout.rowGap) {
                RowKindGlyph(row: row, quiet: seen)
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    title.lineLimit(titleLines)
                    hostGlyph
                    Spacer(minLength: Layout.rowGap)
                    clockText
                }
            }
            if !cause.isEmpty {
                HStack(spacing: Layout.rowGap) {
                    Lead()
                    causeText
                }
            }
        }
    }

    private var title: some View {
        Text(row.title.isEmpty ? "Untitled" : row.title)
            .textStep(.title, weight: fresh ? .medium : .regular, tint: seen ? Ink.muted : Ink.foreground)
    }

    @ViewBuilder
    private var hostGlyph: some View {
        if let env = row.environmentId { HostGlyph(environmentId: env) }
    }

    @ViewBuilder
    private var causeText: some View {
        if !cause.isEmpty {
            Text(cause)
                .textStep(.meta)
                .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
        }
    }

    private var clockText: some View {
        Text(clock)
            .textStep(.stamp)
            .lineLimit(1)
    }
}

/// A subagent that waits on him, under its thread's row beside its amber
/// mark: its title and what it asks. The line opens the agent's own thread
/// screen, where its approval or question is answered.
private struct AgentAskLine: View {
    let agent: MasterBoard.AgentLine
    let linked: Bool

    var body: some View {
        let label = HStack(spacing: Layout.tagGap) {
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
        if !linked {
            label
        } else if let env = agent.environmentId {
            NavigationLink(value: Route.thread(environmentId: env, sessionId: agent.id, seq: nil)) { label }
                .buttonStyle(.pressableStatic)
        } else {
            NavigationLink(value: ThreadScreenRoute(sessionId: agent.id)) { label }
                .buttonStyle(.pressableStatic)
        }
    }
}

// MARK: - the rows that are not threads

/// What the master raised that only he can do: the amber mark, the title (what
/// he must do) and its detail while the title fits one line, and a quiet
/// reply glyph at its end: a tap brings the master's chat forward to answer.
/// A swipe or a long press dismisses it (`batch.clearNeed`). At an
/// accessibility size nothing is cut: the title and the detail both wrap.
struct BoardNeedRow: View {
    let need: NeedsYou
    let block: ActionBlock?
    let onReply: () -> Void
    let onDismiss: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: onReply) {
            HStack(alignment: .top, spacing: Layout.rowGap) {
                Lead { AgentStatusMark(status: .waiting, weight: .medium) }
                    .padding(.top, MasterLayout.lineGap)
                words
                Spacer(minLength: 0)
                Glyph(.arrowshapeTurnUpLeft, size: .small)
                    .foregroundStyle(Ink.muted)
                    .padding(.top, MasterLayout.lineGap)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, Layout.textEdge)
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableStatic)
        .swipeActions(edge: .trailing) {
            Button("Dismiss", icon: .xmark, action: onDismiss)
                .tcSwipe()
                .disabled(block != nil)
        }
        .contextMenu {
            Button("Reply", icon: .arrowshapeTurnUpLeft, action: onReply)
            Button("Dismiss", icon: .xmark, action: onDismiss)
                .disabled(block != nil)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel([need.title, StatusDetail.text(need.detail)].compactMap { $0 }.joined(separator: ". "))
        .accessibilityHint("Opens the chat to answer")
        .accessibilityAction(named: "Dismiss", onDismiss)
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
            // Two lines at most: the title with its detail under it, or a long title alone on two.
            ViewThatFits(in: .horizontal) {
                VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                    title.lineLimit(1)
                    if let detail {
                        Text(detail)
                            .textStep(.meta)
                            .lineLimit(1)
                    }
                }
                title.lineLimit(2)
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
struct BoardLimitRow: View {
    let limit: MasterBoard.LimitRow
    /// Whether a thread's own host takes a press from this phone now.
    let able: (MasterBoard.Row) -> Bool
    /// A press of this row is out: both wait for its answer.
    let busy: Bool
    let onPress: (MasterBoard.LimitRow.Press) -> Void

    var body: some View {
        // A press names and moves only the threads this phone can reach.
        let presses = limit.presses(able: able)
        LimitRowLabel(
            title: limit.title,
            detail: limit.detail,
            quiet: limit.quiet,
            presses: presses.map { LimitRowPress(id: $0.press, label: $0.label, off: $0.off) },
            busy: busy
        ) { picked in
            if let press = presses.first(where: { $0.press == picked }) { onPress(press) }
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
struct BoardStepRow: View {
    let step: BatchSteps.LiveStep
    let failed: Bool
    let open: Bool
    let block: ActionBlock?
    let onToggle: () -> Void
    let onStop: () -> Void
    let onRunAgain: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var markHeight = Layout.markWidth

    var body: some View {
        let large = typeSize.isAccessibilitySize
        let stopVertical = max(ButtonMetrics.smallVertical, (ButtonMetrics.small - markHeight) / 2)
        // Run again stands at the row's end; at an accessibility size, under its words.
        let layout = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowVertical)) : AnyLayout(HStackLayout(alignment: .center, spacing: Layout.rowGap))
        VStack(alignment: .leading, spacing: 0) {
            layout {
                VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                    Button(action: onToggle) {
                        HStack(alignment: large ? .top : .center, spacing: Layout.rowGap) {
                            Lead {
                                Glyph(.terminal, weight: .medium, label: "Step")
                                    .foregroundStyle(Ink.muted)
                            }
                            HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                                Text(step.name)
                                    .textStep(.title, weight: .medium)
                                    .lineLimit(large ? 2 : 1)
                                Glyph(.chevronRight, size: .small)
                                    .foregroundStyle(Ink.muted)
                                    .rotationEffect(.degrees(open ? 90 : 0))
                                    .accessibilityHidden(true)
                                Spacer(minLength: Layout.rowGap)
                                if !failed, let since = step.startedAt {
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
                            Button("Stop", action: onStop)
                                .tcButton(.ghost, size: .small)
                                .padding(.vertical, -stopVertical)
                                .padding(.trailing, -ButtonMetrics.smallPadding)
                                .disabled(block != nil)
                        }
                    }
                }
                if failed {
                    PillButton("Run again", action: onRunAgain)
                        .disabled(block != nil)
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

/// The kit's swipes and context menu on a local row, with the batch's own
/// rows in its slot; a remote row carries none (its host acts on it).
private struct RowActions: ViewModifier {
    let row: MasterBoard.Row
    let client: EnvironmentClient?
    /// The thread is in a review and his key may tell the master: End review and land sends these words.
    var review: ((String) -> Void)?
    @Environment(AppModel.self) private var app
    @State private var failure: String?

    func body(content: Content) -> some View {
        if row.environmentId == nil, let client, let meta = row.meta {
            let block = client.operateBlock
            content
                .threadRowActions(client: client, meta: meta) {
                    if meta.status == .queued {
                        Button { act { try await client.start(meta.id) } } label: { Label("Start now", icon: .play) }
                            .disabled(block != nil)
                        Button { act { try await client.setArchived(meta.id, true) } } label: { Label("Remove from queue", icon: .xmark) }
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
                                Task { await LimitPresses.run(press, [LimitStrip.Target(environmentId: nil, sessionId: meta.id, title: meta.title)], home: client, registry: app.registry) }
                            } label: {
                                Label(LimitStrip.pressLabel(press, count: 1), icon: .play)
                            }
                            .disabled(block != nil)
                        }
                    }
                    if let review {
                        Button { review(MasterBoard.endReviewWords([MasterBoard.OrderThread(row)])) } label: { Label("End review and land", icon: .arrowTriangleMerge) }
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
            do {
                try await body()
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}
