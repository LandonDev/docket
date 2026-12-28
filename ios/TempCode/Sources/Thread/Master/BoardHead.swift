import SwiftUI
import TempCodeClient
import TempCodeContract

/// The board's head (docs/IOS-DESIGN.md "Master: the batch is the hero"):
/// the master's newest update in its own words, which leads the board
/// (Landon: the status line did "not look very good or commanding"): the
/// board's largest text, the title recipe (`TextStep.screen`), medium once
/// he has seen it and semibold while he has not, in `foreground` both ways,
/// whole at every width, with more room over it than under. No badge, no
/// colour and no "new" label: the weight is the cue. Under it on its edge
/// what the master does this moment in the host's words (`HeadLiveLine`), how old the update is ("Updated 20 min ago", "Summarized …") and, while
/// something he has not seen is folded or off screen, one press, "Show
/// unseen" (no time: the rule below says since when), the batch's ⋯ at the trailing
/// end of the first of them. Then the batch's two figures, each a quiet word
/// over its figure: "Done" over the percent on the leading edge, "Done
/// about" over the finish on the trailing edge with how late under it, and
/// "needs you first" while something on the board waits on him (with
/// no finish on a host that says why, what holds it, on the sentence's
/// edge). An old update is no call on him: its age stays
/// muted. At an accessibility text size the head is the list's first row
/// (`MasterView`), so a sentence four lines tall scrolls away with the rest
/// and nothing of it is cut. Bones before the first answer; "Couldn't load the batch" with
/// Retry when no read answered.
///
/// The head keeps its height through what happens by itself or under his scroll: the press's line is laid out
/// whether or not it shows, the two figures stand side by side or stacked by the text size alone, and a
/// sentence that a summary has archived stays in its place until the summary's own update is here (`holding`).
struct BoardHead<Menu: View>: View {
    let status: MasterStatus?
    let loading: Bool
    let failed: Bool
    /// The host has answered for this board. While it is offline before that, the head claims nothing.
    let answered: Bool
    /// He has not seen the update the head shows.
    let unseen: Bool
    /// The update shown is one a summary has archived, and the summary's own update is being read: the sentence
    /// stays as it was, at its height and still, read as one he has seen. Never bones: bones are for a first
    /// load, and they stand blank for their first moment.
    var holding = false
    /// When the batch is done and what holds it, as the host says it.
    let eta: BatchEta?
    /// The way to what he has not seen; nil when all of it is in view.
    let onShowUnseen: (() -> Void)?
    /// Where the sentence is on screen, for the seen dwell: the update is the sentence, not the figures under it.
    var onSentence: ((CGRect?) -> Void)?
    /// The board's page is in view: off it the head's clock rests.
    var onScreen = true
    /// What the master does this moment is read off its own meta by a view of its own (`HeadLiveLine`), so a tool
    /// call of the master's draws one line again and never the board. nil: no such line (no read of the batch).
    var live: (client: EnvironmentClient, masterId: String)?
    /// Something on the board waits on him: the finish holds only once he has acted, and says so.
    var needsHim = false
    let onRetry: () -> Void
    @ViewBuilder let menu: Menu
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.boardMotion) private var board
    @Environment(\.accessibilityReduceMotion) private var reduced
    /// The updates that arrived while he looked: each raises the wash.
    @State private var arrivals = 0

    var body: some View {
        VStack(alignment: .leading, spacing: MasterLayout.leadGap) {
            // One sentence takes another's place in the same spot: laid over each other, the one that leaves never
            // stands a line over the one that arrives, so the list under the head does not move for the swap.
            ZStack(alignment: .topLeading) { sentence }
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { onSentence?($0) }
                .onDisappear { onSentence?(nil) }
            Tick(every: MasterLayout.tick, ticking: onScreen) { tick in
                facts(now: Int(tick.timeIntervalSince1970 * 1000))
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.top, MasterLayout.leadTop)
        // The list starts under the head's last line, never against it.
        .padding(.bottom, MasterLayout.leadFoot)
        // A new update that arrives while he looks: the sentence fades up, and the head wears a soft wash that
        // stands a moment and fades by itself. Nothing moves at the board's first appearance or for an act of his.
        .animation(board?.live() == true ? Motion.rowAppear : nil, value: status?.at)
        .modifier(ArrivalWash(arrivals: arrivals))
        .onChange(of: status?.at) { old, new in
            // A master's first post arrives as any other: the gate, not an older post, says the head had been drawn.
            guard board?.live() == true, let new, new > (old ?? 0) else { return }
            arrivals &+= 1
        }
        .accessibilityIdentifier("board-head")
    }

    @ViewBuilder
    private var sentence: some View {
        if failed {
            HStack(spacing: Layout.rowGap) {
                Text("Couldn't load the batch")
                    .textStep(.screen, weight: .medium, tint: Tint.destructiveText)
                Spacer(minLength: Layout.rowGap)
                PillButton("Retry", icon: .arrowClockwise, action: onRetry)
            }
        } else if loading {
            Bones(label: "Loading the status") {
                Text(boardHeadSample)
                    .textStep(.screen, weight: .medium)
                    .lineLimit(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else if let line = status?.line, !line.isEmpty {
            // Never cut: a cut sentence can say the opposite of the whole one, and a phone has no hover.
            Text(line)
                // A sentence kept while its successor is read has no weight cue: a summary covers it.
                .textStep(.screen, weight: unseen && !holding ? .semibold : .medium)
                .multilineTextAlignment(.leading)
                // Its whole height, whatever the page has left: a squeezed sentence would end in an ellipsis.
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityLabel("\(unseen ? "\(BoardAccount.unseenLabel). " : "")\(summary ? "\(BoardAccount.summaryWord). " : "")\(line)")
                .accessibilityIdentifier("board-status")
                // Each update is a sentence of its own: a new one comes in on the row's entrance.
                .id(status?.at)
                .transition(Motion.arrive(reduced: reduced))
        } else if answered {
            Text("No status yet")
                .textStep(.screen, weight: .regular, tint: Ink.muted)
        }
    }

    /// The update is a summary he asked for (`MasterStatus.summary`): it stands for the updates before it.
    private var summary: Bool { status?.summary == true }

    /// Under the sentence, the head's quiet facts, each on an edge it shares (docs/IOS-DESIGN.md "The head";
    /// the desktop's `HeadCells` at its narrow width): on the sentence's edge how old the update is ("Updated 20
    /// min ago", "Summarized …") and the way to what he has not seen, with the batch's menu at the trailing end
    /// of the first of them; then the batch's two figures as stacks of their own, each a quiet word over its
    /// figure in the row's size, semibold: "Done" over the percent on the leading edge, "Done about" over the
    /// finish on the trailing edge, the edge every row's finish keeps, with how late it is under the time. With
    /// no finish on a host that says why, what holds the batch stands whole on the sentence's edge.
    private func facts(now: Int) -> some View {
        let finish = failed ? nil : MasterBoard.headFinish(eta, now: now)
        let percent = failed ? nil : MasterBoard.batchPercent(eta, now: now)
        return VStack(alignment: .leading, spacing: MasterLayout.leadGap) {
            HStack(alignment: .top, spacing: MasterLayout.headGap) {
                VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                    if let live, !failed, !loading {
                        HeadLiveLine(client: live.client, masterId: live.masterId, said: status?.line, now: now, onScreen: onScreen)
                            .id(live.masterId)
                    }
                    age(now: now)
                    if case .held? = finish { finishText(finish) }
                    press()
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                tucked
            }
            if case .due(let time, _)? = finish {
                // Side by side on the rows' two edges; stacked on the sentence's edge at an accessibility size.
                // By the text size alone, never by what fits: a finish whose words grew at a tick would stack
                // the pair and move the whole list under it.
                if typeSize.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: MasterLayout.leadGap) {
                        if let percent { done(percent) }
                        doneAbout(time, finish: finish, alignment: .leading)
                    }
                } else {
                    HStack(alignment: .top, spacing: MasterLayout.headGap) {
                        if let percent { done(percent) }
                        Spacer(minLength: MasterLayout.headGap)
                        doneAbout(time, finish: finish, alignment: .trailing)
                    }
                }
            }
        }
    }

    /// "Done" over the batch's percent.
    private func done(_ percent: Int) -> some View {
        VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
            Text(MasterBoard.doneWord).textStep(.stamp).lineLimit(1)
            Text(EtaPercent.words(percent))
                .textStep(.title, weight: .semibold)
                .monospacedDigit()
                .lineLimit(1)
        }
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(percent) percent done")
        .accessibilityIdentifier("board-percent")
    }

    /// "Done about" over the finish, how late it is under the time; each whole on one line, or the stack wraps.
    private func doneAbout(_ time: String, finish: MasterBoard.HeadFinish?, alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: MasterLayout.lineGap) {
            Text(MasterBoard.doneAbout).textStep(.stamp).lineLimit(1)
            Text(time)
                .textStep(.title, weight: .semibold)
                .monospacedDigit()
                // A finish that moved fades in place: by the host's time, never by the words a tick redraws.
                .liveFade(eta?.finish?.at ?? 0)
            let late = EtaWords.lateFact(slip: eta?.finish?.slip)
            if !late.isEmpty {
                Text(late)
                    .textStep(.stamp, weight: .medium, tint: Ink.foreground)
                    .monospacedDigit()
                    .liveFade(eta?.finish?.slip ?? 0)
            }
            if needsHim {
                Text(MasterBoard.needsFirst)
                    .textStep(.stamp, tint: Tint.warningText)
            }
        }
        // Whole: side by side the stack takes the width its words ask, and is never cut.
        .fixedSize(horizontal: alignment == .trailing, vertical: true)
        .multilineTextAlignment(alignment == .trailing ? .trailing : .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([finish?.plain ?? "", needsHim ? MasterBoard.needsFirst : ""].filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityIdentifier("board-finish")
    }

    /// The menu's 44 pt touch reaches past its line, so the line is as tall as its words and the head a line shorter.
    private var tucked: some View {
        menu.padding(.vertical, -MasterLayout.menuTuck)
    }

    /// What holds a batch with no finish, whole: a cut reason is no reason.
    @ViewBuilder
    private func finishText(_ finish: MasterBoard.HeadFinish?) -> some View {
        if case .held(let lead, let title, let tail)? = finish {
            Text("\(lead)\(title)\(tail)")
                .textStep(.stamp)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityLabel(finish?.plain ?? "")
                .accessibilityIdentifier("board-no-finish")
        }
    }

    /// The way to what he has not seen, while some of it is out of view: since when it is new, in the rule's words.
    /// Its line is laid out whether or not the press is on offer: the offer comes and goes as the rule under the
    /// unseen updates scrolls out of the list's window and back, and a head that grew a line each time would
    /// move the list under his finger. Off, it is clear, takes no touch and is not read.
    private func press() -> some View {
        let off = onShowUnseen == nil
        // Words of the line's own size, in `foreground` medium; the touch reaches past them, so the line is as
        // tall as its words and nothing under it is covered.
        return Button(action: { onShowUnseen?() }) {
            Text(BoardAccount.showUnseenWords)
                .textStep(.stamp, weight: .medium, tint: Ink.foreground)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .padding(MasterLayout.pressReach)
                .contentShape(Rectangle())
                .padding(-MasterLayout.pressReach)
        }
        .buttonStyle(.pressableStatic)
        .opacity(off ? 0 : 1)
        .disabled(off)
        .accessibilityHidden(off)
        .accessibilityHint("Shows the updates you have not seen")
        .accessibilityIdentifier("board-show-unseen")
    }

    /// How old the update is.
    @ViewBuilder
    private func age(now: Int) -> some View {
        if let status, !failed, !status.line.isEmpty {
            Text(MasterBoard.updatedWords(ms: now - status.at, summary: summary))
                .textStep(.stamp)
                .monospacedDigit()
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// What the master does this moment, under its sentence (`MasterLiveLine`; the desktop's `LiveLine`): the head says
/// why in the master's words, this line says what in the host's. It reads the master's meta itself, which moves at
/// every tool call, so nothing else of the board is drawn for one. A line stays `hold` once drawn, so a call of a
/// moment never flashes past him; while the line only repeats the sentence its room stays empty, and the head
/// keeps its height.
private struct HeadLiveLine: View {
    let client: EnvironmentClient
    let masterId: String
    let said: String?
    let now: Int
    let onScreen: Bool
    @State private var drawn: Drawn?

    private struct Drawn {
        let line: String?
        let at: ContinuousClock.Instant
    }

    var body: some View {
        // Off screen the meta is not read: the line stays as it was drawn.
        let meta = onScreen ? client.session(masterId) : nil
        let line = meta.flatMap { MasterLiveLine.line($0, said: said, now: now) }
        let lives = onScreen ? meta.map { MasterLiveLine.lives(on: $0.status) } ?? false : drawn != nil
        ZStack(alignment: .leading) {
            if lives {
                Text((drawn == nil ? line : drawn?.line) ?? " ")
                    .textStep(.stamp, tint: Ink.foreground)
                    .monospacedDigit()
                    .lineLimit(1)
                    .accessibilityIdentifier("board-live")
            }
        }
        .task(id: LiveAsk(line: line, onScreen: onScreen)) {
            guard onScreen else { return }
            if let drawn {
                guard drawn.line != line else { return }
                try? await Task.sleep(until: drawn.at + MasterLiveLine.hold)
                if Task.isCancelled { return }
            }
            drawn = Drawn(line: line, at: .now)
        }
    }

    private struct LiveAsk: Hashable {
        let line: String?
        let onScreen: Bool
    }
}

/// The bones' sample: a status of the usual length. (Outside `BoardHead`: a generic type holds no static stored value.)
private let boardHeadSample = "Three lanes are in review and two have landed; nothing needs you."
