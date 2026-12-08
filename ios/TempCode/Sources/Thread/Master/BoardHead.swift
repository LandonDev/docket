import SwiftUI
import TempCodeClient
import TempCodeContract

/// The board's head (docs/IOS-DESIGN.md "Master: the batch is the hero"):
/// the master's newest update in its own words, which leads the board
/// (Landon: the status line did "not look very good or commanding"): the
/// board's largest text, the title recipe (`TextStep.screen`), medium once
/// he has seen it and semibold while he has not, in `foreground` both ways,
/// whole at every width, with more room over it than under. No badge, no
/// colour and no "new" label: the weight is the cue. Then its quiet facts,
/// each on a line of its own on the sentence's edge: when the batch will be
/// done ("Done about 9:40 AM"; with no finish on a host that says why, what
/// holds it), under that how far the finish has slipped, then how old the
/// update is, then, while something he has not seen is folded or off
/// screen, one press that says since when it is new ("New since 3:50 AM")
/// and brings it into view. The batch's ⋯ stands at the trailing end of the
/// first of them. An old update is no call on him: its age stays
/// muted. At an accessibility text size the head is the list's first row
/// (`MasterView`), so a sentence four lines tall scrolls away with the rest
/// and nothing of it is cut. Bones before the first answer; "Couldn't load the batch" with
/// Retry when no read answered.
struct BoardHead<Menu: View>: View {
    let status: MasterStatus?
    let loading: Bool
    let failed: Bool
    /// He has not seen the update the head shows.
    let unseen: Bool
    /// When the batch is done and what holds it, as the host says it.
    let eta: BatchEta?
    /// The way to what he has not seen; nil when all of it is in view.
    let onShowUnseen: (() -> Void)?
    /// That press's words: since when the updates under it are new (`BoardAccount.unseenWords`).
    var unseenWords = "Show unseen"
    let onRetry: () -> Void
    @ViewBuilder let menu: Menu
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.boardMotion) private var board
    @Environment(\.accessibilityReduceMotion) private var reduced
    /// The updates that arrived while he looked: each raises the wash.
    @State private var arrivals = 0

    var body: some View {
        VStack(alignment: .leading, spacing: MasterLayout.leadGap) {
            sentence
            Tick(every: MasterLayout.tick) { tick in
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
                .textStep(.screen, weight: unseen ? .semibold : .medium)
                .multilineTextAlignment(.leading)
                // Its whole height, whatever the page has left: a squeezed sentence would end in an ellipsis.
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityLabel("\(unseen ? "\(BoardAccount.unseenLabel). " : "")\(summary ? "\(BoardAccount.summaryWord). " : "")\(line)")
                .accessibilityIdentifier("board-status")
                // Each update is a sentence of its own: a new one comes in on the row's entrance.
                .id(status?.at)
                .transition(Motion.arrive(reduced: reduced))
        } else {
            Text("No status yet")
                .textStep(.screen, weight: .regular, tint: Ink.muted)
        }
    }

    /// The update is a summary he asked for (`MasterStatus.summary`): it stands for the updates before it.
    private var summary: Bool { status?.summary == true }

    /// Under the sentence, the head's quiet facts, each on a line of its own on the sentence's edge (grounded:
    /// a fact goes under the one before it, never beside it): when the batch will be done, or what holds it;
    /// under that how far the finish has slipped; then how old the update is, where the finish says no more
    /// than a time, and always for a summary, whose "Summarized 2 min ago" is its one mark here; then the way
    /// to what he has not seen. The batch's menu stands at the trailing end of the first of them.
    private func facts(now: Int) -> some View {
        let finish = failed ? nil : MasterBoard.headFinish(eta, now: now)
        return HStack(alignment: .top, spacing: MasterLayout.headGap) {
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                finishText(finish)
                if case .due(_, let later)? = finish, !later.isEmpty {
                    // Said to a reader with the finish, as one sentence.
                    Text(later)
                        .textStep(.stamp)
                        .monospacedDigit()
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .liveFade(eta?.finish?.slip ?? 0)
                        .accessibilityHidden(true)
                }
                if summary || !says(finish) { age(now: now) }
                press()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            tucked
        }
    }

    /// The finish says more than a time: how far it has slipped, or why there is none.
    private func says(_ finish: MasterBoard.HeadFinish?) -> Bool {
        switch finish {
        case .due(_, let later)?: !later.isEmpty
        case .held?: true
        case nil: false
        }
    }

    /// The menu's 44 pt touch reaches past its line, so the line is as tall as its words and the head a line shorter.
    private var tucked: some View {
        menu.padding(.vertical, -MasterLayout.menuTuck)
    }

    /// When the batch will be done ("Done about 9:55 PM", the time in medium), or what holds it, whole.
    @ViewBuilder
    private func finishText(_ finish: MasterBoard.HeadFinish?) -> some View {
        switch finish {
        case .due(let time, _)?:
            Text("Done about \(Text(time).fontWeight(.medium))")
                .foregroundStyle(Ink.foreground)
                .font(TextStep.stamp.font)
                .monospacedDigit()
                // Never cut: at a large size it wraps beside the menu, its time whole (`MasterBoard.whole`).
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                // A finish that moved fades in place: by the host's time, never by the words a tick redraws.
                .liveFade(eta?.finish?.at ?? 0)
                .accessibilityLabel(finish?.plain ?? "")
                .accessibilityIdentifier("board-finish")
        case .held(let lead, let title, let tail)?:
            // What holds the batch, whole: a cut reason is no reason.
            Text("\(lead)\(title)\(tail)")
                .textStep(.stamp)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityLabel(finish?.plain ?? "")
                .accessibilityIdentifier("board-no-finish")
        case nil:
            EmptyView()
        }
    }

    /// The way to what he has not seen, while some of it is out of view: since when it is new, in the rule's words.
    @ViewBuilder
    private func press() -> some View {
        if let onShowUnseen {
            // Words of the line's own size, in `foreground` medium; the touch reaches past them, so the line is as
            // tall as its words and nothing under it is covered.
            Button(action: onShowUnseen) {
                Text(unseenWords)
                    .textStep(.stamp, weight: .medium, tint: Ink.foreground)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(MasterLayout.pressReach)
                    .contentShape(Rectangle())
                    .padding(-MasterLayout.pressReach)
            }
            .buttonStyle(.pressableStatic)
            .accessibilityHint("Shows the updates you have not seen")
            .accessibilityIdentifier("board-show-unseen")
        }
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

/// The bones' sample: a status of the usual length. (Outside `BoardHead`: a generic type holds no static stored value.)
private let boardHeadSample = "Three lanes are in review and two have landed; nothing needs you."
