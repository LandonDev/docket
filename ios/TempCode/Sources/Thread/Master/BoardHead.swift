import SwiftUI
import TempCodeClient
import TempCodeContract

/// The board's head (docs/IOS-DESIGN.md "Master: the batch is the hero"):
/// the master's status in its own words, at most two lines (a tap shows a
/// longer one whole), then one line: how old the status is, the Threads |
/// Timeline switch and the batch's ⋯. Three lines at the default text size.
/// Once the batch has moved past a status older than ten minutes the age
/// reads amber and Ask sends the master for a fresh one. Bones before the
/// first answer; "Couldn't load the batch" with Retry when no read answered.
struct BoardHead<Menu: View>: View {
    let status: MasterStatus?
    let loading: Bool
    let failed: Bool
    @Binding var page: BoardPage
    let block: ActionBlock?
    let onAsk: () -> Void
    let onRetry: () -> Void
    @ViewBuilder let menu: Menu
    /// He opened a sentence longer than its two lines.
    @State private var whole = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: MasterLayout.headGap) {
            sentence
            controls
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.top, MasterLayout.headTop)
        .accessibilityIdentifier("board-head")
    }

    @ViewBuilder
    private var sentence: some View {
        if failed {
            HStack(spacing: Layout.rowGap) {
                Text("Couldn't load the batch")
                    .textStep(.title, tint: Tint.destructiveText)
                Spacer(minLength: Layout.rowGap)
                PillButton("Retry", icon: .arrowClockwise, action: onRetry)
            }
        } else if loading {
            Bones(label: "Loading the status") {
                Text(boardHeadSample)
                    .textStep(.title)
                    .lineLimit(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else if let line = status?.line, !line.isEmpty {
            Text(line)
                .textStep(.title)
                // At an accessibility size the sentence is never cut: three words a line would say nothing.
                .lineLimit(whole || typeSize.isAccessibilitySize ? nil : 2)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .onTapGesture {
                    withAnimation(reduceMotion ? nil : (whole ? Motion.collapse : Motion.expand)) { whole.toggle() }
                }
                .accessibilityIdentifier("board-status")
        } else {
            Text("No status yet")
                .textStep(.title, tint: Ink.muted)
        }
    }

    private var controls: some View {
        let switcher = TCSegmented("Board", selection: $page, options: [(.threads, "Threads"), (.timeline, "Timeline")])
            .fixedSize()
            .accessibilityIdentifier("board-page")
        // Side by side while they fit; at a large text size the age takes its own line over the switch.
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: MasterLayout.headGap) {
                age
                Spacer(minLength: MasterLayout.headGap)
                switcher
                menu
            }
            VStack(alignment: .leading, spacing: 0) {
                age
                HStack(spacing: MasterLayout.headGap) {
                    switcher
                    Spacer(minLength: MasterLayout.headGap)
                    menu
                }
            }
        }
    }

    @ViewBuilder
    private var age: some View {
        if let status, !failed, !status.line.isEmpty {
            StatusAge(status: status, block: block, onAsk: onAsk)
        }
    }
}

/// The bones' sample: a status of the usual length. (Outside `BoardHead`: a generic type holds no static stored value.)
private let boardHeadSample = "Three lanes are in review and two have landed; nothing needs you."

/// "12m ago" in the stamp step; stale, it reads amber and Ask stands beside
/// it. The rule is ticked here from the host's two times
/// (`MasterBoard.isStale`), so it turns with the clock, not with a push.
private struct StatusAge: View {
    let status: MasterStatus
    let block: ActionBlock?
    let onAsk: () -> Void

    var body: some View {
        Tick(every: MasterLayout.tick) { tick in
            let now = Int(tick.timeIntervalSince1970 * 1000)
            let stale = MasterBoard.isStale(status, now: now)
            let words = MasterBoard.ageWords(ms: now - status.at, coarse: stale)
            HStack(spacing: MasterLayout.headGap) {
                Text(words)
                    .textStep(.stamp, tint: stale ? Tint.warningText : nil)
                    .lineLimit(1)
                    .accessibilityLabel(stale ? "Status from \(words), out of date" : "Status from \(words)")
                if stale {
                    PillButton("Ask", action: onAsk)
                        .disabled(block != nil)
                        .accessibilityHint(block.map { $0.text(now: Double(now)) } ?? "Asks the master for a fresh status")
                        .accessibilityIdentifier("board-ask")
                }
            }
        }
    }
}
