import SwiftUI
import TempCodeClient
import TempCodeContract

/// The implementation board's own pieces: the metrics the kit's lengths
/// derive, the progress line under the goal and the todo status glyph. Motion, text steps, radii and tints are the
/// kit's (Design/); nothing here names a duration or a colour of its own.
enum BoardMetrics {
    /// The running row's field: the text edge less its own padding, so the
    /// glyph column still starts at `Layout.textEdge` (8 of margin + 8 of padding).
    static let fieldPadding: CGFloat = 8
    static let fieldInset: CGFloat = Layout.textEdge - fieldPadding
    /// A trace's leading edge: the text column, less a chip's own 8 pt so the
    /// chip's glyph lands on the column.
    static let traceInset: CGFloat = Layout.textEdge + Layout.glyphWidth + Layout.rowGap - 8
    /// A pass's heading sits as a section's does: 24 above, 8 below.
    static let headingAbove: CGFloat = 24
    static let headingBelow: CGFloat = 8
}

/// The thin line under the goal: a 3 pt track on the muted step and the done
/// share in `foreground`, as the desktop's task donut fills in its ink. It
/// shows the same fraction as the "2 of 5" beside it and nothing more: the
/// task under way is the spinner on its row, not a second segment. Reads as a shape at a glance; the count beside it is the
/// only number. The fill moves on the row-expand spring (a value change of
/// a bar: no bounce).
struct ProgressLine: View {
    let progress: BoardProgress
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width
            ZStack(alignment: .leading) {
                Capsule().fill(Surface.muted)
                Capsule()
                    .fill(Ink.foreground)
                    .frame(width: max(0, width * progress.fraction))
            }
            .animation(reduceMotion ? nil : Motion.expand, value: progress.fraction)
        }
        .frame(height: 3)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(progress.label) tasks done")
    }
}

/// A todo's state in one glyph, the desktop's task mark: a dashed ring
/// pending, the spinner in `foreground` while the harness works on it (a
/// ring in `foreground` when it is in progress but the thread is not
/// running), a ring with a check once done, in `faint` as the desktop's done
/// task. A state change swaps the glyph with the kit's icon swap: scale
/// 0.25→1, opacity 0→1, blur 4→0 on a 300 ms spring with no bounce, a
/// cross-fade under reduced motion.
struct TodoStatusGlyph: View {
    let status: TodoStatus
    let live: Bool
    @ScaledMetric(relativeTo: .subheadline) private var width = Layout.glyphWidth

    private var key: String { live ? "live" : status.rawValue }

    var body: some View {
        ZStack {
            glyph
                .id(key)
                .iconSwapTransition()
        }
        .animation(Motion.iconSwap, value: key)
        .frame(width: width)
        .accessibilityHidden(true)
    }

    @ViewBuilder private var glyph: some View {
        switch status {
        case .pending:
            Glyph(.circleDashed)
                .foregroundStyle(Ink.muted)
        case .inProgress:
            if live {
                ProgressView()
                    .controlSize(.small)
            } else {
                Glyph(.circle)
                    .foregroundStyle(Ink.foreground)
            }
        case .completed:
            Glyph(.checkmarkCircle)
                .foregroundStyle(Ink.faint)
        }
    }
}

/// A board's summary line under the switcher: the goal, only when it adds to
/// the thread's title. The strip and the bar already say the title, so a goal
/// that only repeats it (case and the edges' spaces aside) draws nothing.
enum BoardSummary {
    static func line(_ goal: String?, title: String?) -> String? {
        guard let goal else { return nil }
        let said = goal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !said.isEmpty else { return nil }
        guard let title else { return said }
        return said.caseInsensitiveCompare(title.trimmingCharacters(in: .whitespacesAndNewlines)) == .orderedSame ? nil : said
    }
}
