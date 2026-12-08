import SwiftUI
import TempCodeClient
import TempCodeContract

/// One thread of the batch on the board (docs/IOS-DESIGN.md "Master: the
/// batch is the hero"). Under Needs you and Working a row is two lines: the
/// type glyph and the title with its clock, then the status mark and its
/// line (the question, the failure, its own status, else what it runs in the
/// host's words) with a task thread's tally. Under a heading that says "Done
/// by" (`times`) the clock is the row's finish, or nothing. A Working row's
/// line ends in one fact when it has one: the amber "no output for 11m" of a
/// command gone quiet, else how far its finish has slipped ("20 min late"),
/// else the command's count or last sign of life. Its own status reads in
/// `foreground` while it was written after his last look. Under Waiting and Landed it is one line, the title, its cause and its clock,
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
    /// The row stands under a heading that says "Done by": its clock is its finish, or nothing.
    var times = false
    /// When he last looked at the board (the drawn mark's); nil on a host that keeps no mark.
    var lookedAt: Int?
    @State private var failure: String?
    @Environment(\.boardMotion) private var board

    var body: some View {
        let row = placed.row
        let line = MasterBoard.line(placed, hostName: hostName) { MasterBoard.clockTime($0) }
        let due = times ? MasterBoard.due(placed.digest?.eta?.at, now: now) : nil
        let clock = due ?? MasterBoard.clock(placed, now: now)
        // The quieter facts belong to the line of what it runs; a thread that posted a status has said where it stands.
        let busy = placed.group == .working && !line.own && line.detail == StatusDetail.text(row.meta?.busyWith?.line)
        let fact = placed.group == .landed ? nil : MasterBoard.fact(placed, now: now, busy: busy, timed: due?.isEmpty == false)
        let when = MasterBoard.statusWhen(of: placed, line: line, now: now)
        // A stopped thread under Needs you shows its one verb at rest; every other verb is in the row's menu.
        let verb = tick == nil && placed.group == .needs && row.environmentId == nil ? MasterBoard.verb(row.status) : nil
        let press: (title: String, action: () -> Void)? = verb.map { verb in (title: verb.rawValue, action: { act(verb) }) }
        let label = Group {
            if dense {
                DenseRowLabel(row: row, group: placed.group, cause: [line.detail, fact?.text ?? ""].filter { !$0.isEmpty }.joined(separator: ", "), clock: clock, due: due != nil, dueAt: placed.digest?.eta?.at ?? 0, fresh: fresh)
            } else {
                LiveRowLabel(
                    row: row,
                    line: line,
                    thumbs: placed.digest?.looks?.showing == true ? placed.digest?.looks?.thumbs ?? [] : [],
                    client: client,
                    clock: clock,
                    // A finish reads in `foreground`; one whose command has gone quiet stays muted, so two signals on a row do not disagree.
                    due: due != nil && fact?.warn != true,
                    dueAt: placed.digest?.eta?.at ?? 0,
                    timed: due != nil,
                    fact: fact,
                    when: when,
                    newLine: MasterBoard.newLine(placed, line: line, lookedAt: lookedAt),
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

/// The phases of a status line's fade: at rest, clear for an instant, whole again.
private enum WordsPhase: CaseIterable {
    case rest, clear, whole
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
    /// The clock is the row's finish: said in `foreground`.
    var due = false
    /// The host's time for the row's finish, 0 with none, whether or not the clock shows it: what a fade of the
    /// clock answers to. A finish that only passed, or a tick that rounds it anew, is no change of it.
    var dueAt = 0
    /// The row stands under "Done by": its clock keeps its column even with no time, so the model never stands
    /// under that word.
    var timed = false
    /// The row's one fact: gone quiet (amber) or late, which stand apart from the line; or the command's sign of
    /// life (`run`), said with the line of what it runs.
    var fact: MasterBoard.RowFact?
    /// When the thread posted the status the line shows ("12 min ago", "3:40 AM"), which stands first on the
    /// line; nil for any other line.
    var when: String?
    /// The thread's own status was written after his last look.
    var newLine = false
    let tally: MasterBoard.Tally?
    let agents: [MasterBoard.AgentLine]
    let agentsLinked: Bool
    let verb: (title: String, action: () -> Void)?
    let block: ActionBlock?
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .caption) private var clockColumn = MasterLayout.clockColumn
    @ScaledMetric(relativeTo: .caption) private var whenColumn = MasterLayout.timeColumn
    @Environment(\.boardMotion) private var board
    /// Bumped when the line's words change by themselves while he looks: one fade of the words a bump.
    @State private var wordsPulse = 0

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
                // The status may take two lines and a fact under them: the mark stays on the first.
                HStack(alignment: .top, spacing: Layout.rowGap) {
                    Lead { AgentStatusMark(status: markStatus(line.state), weight: .medium) }
                        .padding(.top, MasterLayout.lineGap)
                    // The fade's phases stand above the line's layouts, so a line that changes its layout with its
                    // words (a first status, which gains its time column) fades as any other: clear at once, then
                    // whole over `crossFade`. Opacity is all a phase changes, and only the sentence takes it.
                    PhaseAnimator(WordsPhase.allCases, trigger: wordsPulse) { phase in
                        statusLine(wordsOpacity: phase == .clear ? 0 : 1)
                    } animation: { phase in
                        phase == .whole ? Motion.crossFade : nil
                    }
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
        // The line's words changed by themselves while he looks: one fade of the words (`statusLine`).
        .onChange(of: line.plain) {
            if board?.live() == true { wordsPulse &+= 1 }
        }
    }

    private var title: some View {
        Text(row.title.isEmpty ? "Untitled" : row.title)
            .textStep(.title, weight: .medium)
    }

    @ViewBuilder
    private var clockText: some View {
        if !clock.isEmpty {
            Text(clock)
                .textStep(.stamp, tint: due ? Ink.foreground : nil)
                .lineLimit(1)
                // A finish that moved fades in place, by the host's time for it; a tick that only rounds it again,
                // and an elapsed clock, never do.
                .liveFade(dueAt)
                .frame(minWidth: timed && !typeSize.isAccessibilitySize ? clockColumn : nil, alignment: .trailing)
                .accessibilityLabel(due ? "\(MasterBoard.doneBy) \(clock)" : clock)
        } else if timed, !typeSize.isAccessibilitySize {
            // No finish: the column stays, empty.
            Color.clear.frame(width: clockColumn, height: .zero)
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
            // The row's fact stands under its clock on whichever edge the clock takes here.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    title.lineLimit(1)
                    Spacer(minLength: Layout.rowGap)
                    VStack(alignment: .trailing, spacing: MasterLayout.lineGap) {
                        clockText
                        if let apartFact { factText(apartFact) }
                    }
                }
                VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                    title.lineLimit(2)
                    clockText
                    if let apartFact { factText(apartFact) }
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
    /// `destructive`, a status new to him in `foreground`, everything else
    /// muted: the mark is the one amber thing, but for the fact of a command
    /// gone quiet.
    ///
    /// **A status and when.** Where the line is the thread's own status, when
    /// it was posted stands first in a quiet column of its own (the Updates
    /// list's pattern: time, then words), then the sentence alone, whole on
    /// up to four lines, with nothing after it. **The row's fact** stands
    /// apart: amber "no output for 11m", else a muted "20 min late", at the
    /// line's trailing end under the row's clock while everything fits one
    /// line (a wide desk), and on a line of its own at that same edge where
    /// it does not (a phone). A count or a sign of life belongs to the line
    /// of what the thread runs and is one comma sentence with it; such a
    /// line has no time before it.
    private func statusLine(wordsOpacity: Double) -> some View {
        let ink: Color = line.toned ? (line.state == .failed ? Tint.destructiveText : Ink.foreground) : newLine ? Ink.foreground : Ink.muted
        let detail = Text(line.detail).font(TextStep.meta.font).foregroundStyle(ink)
        let lead = Text(line.word ?? line.state.word).font(TextStep.meta.font.weight(.medium)).foregroundStyle(line.state == .failed ? Tint.destructiveText : Ink.muted)
        let stated: Text = line.word != nil ? (line.detail.isEmpty ? lead : Text("\(lead) \(detail)")) : (line.detail.isEmpty ? lead : detail)
        let run = fact.flatMap { $0.run ? $0 : nil }
        // What it runs and its count are two facts of a kind: one sentence.
        let sentence: Text = run.map { Text("\(stated)\(Text(", \($0.text)").font(TextStep.meta.font).foregroundStyle(Ink.muted))") } ?? stated
        // A line that changed while he looks fades in place: its words alone, never the time, the tally or the
        // fact beside them.
        let words = sentence.opacity(wordsOpacity)
        let large = typeSize.isAccessibilitySize
        // At an accessibility size the fact stands under the row's clock, with the title (`titleLine`).
        let apart = large ? nil : apartFact
        let said = [line.detail.isEmpty ? (line.word ?? line.state.word) : line.plain, run?.text ?? ""].filter { !$0.isEmpty }.joined(separator: ", ")
        return Group {
            if let when {
                posted(words, when: when, apart: apart, large: large)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(([said, when, apart?.text ?? ""].filter { !$0.isEmpty }).joined(separator: ", "))
            } else if let apart {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                        words.lineLimit(1).fixedSize()
                        Spacer(minLength: Layout.rowGap)
                        // The fact ends the line, under the row's clock; a tally stands before it.
                        tallyText
                        factText(apart)
                    }
                    VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                        HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                            words.lineLimit(large ? nil : MasterLayout.statusLines)
                                .multilineTextAlignment(.leading)
                            Spacer(minLength: Layout.rowGap)
                            tallyText
                        }
                        factText(apart).frame(maxWidth: .infinity, alignment: .trailing)
                    }
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(said), \(apart.text)")
            } else {
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    // A thread's own words are whole on a phone, which has no hover: two lines hold a status of the cap.
                    words
                        .lineLimit(large ? nil : MasterLayout.statusLines)
                        .multilineTextAlignment(.leading)
                        .accessibilityLabel(said)
                    Spacer(minLength: Layout.rowGap)
                    tallyText
                }
            }
        }
    }

    /// The thread's own status: its time, then its sentence, and the row's fact apart from both.
    @ViewBuilder
    private func posted(_ words: some View, when: String, apart: MasterBoard.RowFact?, large: Bool) -> some View {
        // Muted whatever the sentence's ink, never wrapped: it is when, not what.
        let time = Text(when).textStep(.stamp).lineLimit(1)
        if large {
            // Large text stacks: the time over its sentence, as the Updates list has it, and the fact under them.
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                time
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    words.multilineTextAlignment(.leading)
                    Spacer(minLength: Layout.rowGap)
                    tallyText
                }
            }
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                    time.frame(width: whenColumn, alignment: .leading)
                    words.lineLimit(1).fixedSize()
                    Spacer(minLength: Layout.rowGap)
                    tallyText
                    if let apart { factText(apart) }
                }
                VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                    HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                        time.frame(width: whenColumn, alignment: .leading)
                        words
                            .lineLimit(MasterLayout.postedLines)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        tallyText
                    }
                    if let apart { factText(apart).frame(maxWidth: .infinity, alignment: .trailing) }
                }
            }
        }
    }

    /// The row's fact that stands apart from its line (gone quiet, or late); nil for a count, which is the line's.
    private var apartFact: MasterBoard.RowFact? { fact.flatMap { $0.run ? nil : $0 } }

    /// The fact that stands apart from the line: amber once the command has gone quiet, else muted.
    private func factText(_ fact: MasterBoard.RowFact) -> some View {
        Text(fact.text)
            .textStep(.stamp, tint: fact.warn ? Tint.warningText : nil)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
            .multilineTextAlignment(.leading)
    }

    @ViewBuilder
    private var tallyText: some View {
        if let tally {
            CountText(tally.text)
                .accessibilityLabel("\(tally.done) of \(tally.total) tasks done")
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
    /// The clock is the row's finish, under "Done by": said in `foreground`.
    var due = false
    /// The host's time for that finish, 0 with none.
    var dueAt = 0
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
                .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
        }
    }

    private var clockText: some View {
        Text(clock)
            .textStep(.stamp, tint: due ? Ink.foreground : nil)
            .lineLimit(1)
            .liveFade(dueAt)
            .accessibilityLabel(due && !clock.isEmpty ? "\(MasterBoard.doneBy) \(clock)" : clock)
    }
}

/// A thing that has not started, on a waiting row's columns (the desktop's
/// `ComingRowView`): a thread the master said it will start (a dashed
/// circle) or one of the batch's own steps (the step's glyph), why it waits,
/// and at the row's end when it is expected done. It opens nothing, so it
/// takes no press.
struct BoardComingRow: View {
    let coming: MasterBoard.ComingRow
    let now: Int
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let due = MasterBoard.due(coming.eta?.at, now: now)
        Group {
            if typeSize.isAccessibilitySize {
                stacked(due, titleLines: 2, alignment: .top)
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .center, spacing: Layout.rowGap) {
                        glyph
                        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                            title.lineLimit(1)
                                .frame(minWidth: MasterLayout.causeEdge, alignment: .leading)
                            causeText
                            Spacer(minLength: Layout.rowGap)
                            clock(due)
                        }
                    }
                    stacked(due, titleLines: 1, alignment: .center)
                }
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight, alignment: .top)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("board-coming-\(coming.id)")
    }

    private func stacked(_ due: String, titleLines: Int, alignment: VerticalAlignment) -> some View {
        VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
            HStack(alignment: alignment, spacing: Layout.rowGap) {
                glyph
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    title.lineLimit(titleLines)
                    Spacer(minLength: Layout.rowGap)
                    clock(due)
                }
            }
            HStack(spacing: Layout.rowGap) {
                Lead()
                causeText
            }
        }
    }

    private var glyph: some View {
        Lead {
            Glyph(coming.kind == .step ? .terminal : .circleDashed, label: coming.kind == .step ? "Step" : "Not started")
                .foregroundStyle(Ink.muted)
        }
    }

    private var title: some View {
        Text(coming.title.isEmpty ? "Untitled" : coming.title)
            .textStep(.title)
    }

    private var causeText: some View {
        Text(coming.cause)
            .textStep(.meta)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
    }

    @ViewBuilder
    private func clock(_ due: String) -> some View {
        if !due.isEmpty {
            Text(due)
                .textStep(.stamp, tint: Ink.foreground)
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
    /// Under a heading that says "Done by": the step's finish ("" with none), in place of how long it has run.
    var due: String?
    /// The host's time for that finish: what a fade of it answers to.
    var dueAt: Int?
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

/// The kit's swipes and context menu on a local row, with the batch's own
/// rows in its slot; a remote row carries none (its host acts on it).
private struct RowActions: ViewModifier {
    let row: MasterBoard.Row
    let client: EnvironmentClient?
    /// The thread is in a review and his key may tell the master: End review and land sends these words.
    var review: ((String) -> Void)?
    @Environment(AppModel.self) private var app
    @Environment(\.boardMotion) private var board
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
