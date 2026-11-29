import SwiftUI
import TempCodeClient
import TempCodeContract

/// What leads a thread row, in a 14 pt column: the desktop's status table
/// (`StatusMark` in the client package). Working and starting show the
/// spinner in `foreground`; needs you is a dot in a ring in `warning`; failed
/// a ring with a bang in `destructive`; paused, queued, stopped, watching and
/// plan ready their quiet marks in `muted`; done and idle nothing. Marks
/// cross-fade over 120 ms in one mounted view; the column never moves and scales with the
/// title's Dynamic Type. VoiceOver reads the state, and an empty column is
/// hidden from it.
struct StatusDot: View {
    let status: SessionStatus
    /// The row is live: the spinner leads whatever the status says.
    var running = false
    /// The weight of the title beside it, kept for the call's sake (one stroke everywhere).
    var weight: Font.Weight = .regular
    /// A plan written and not yet built: the page, short of a live thread, a question or a failure.
    var planReady = false
    @ScaledMetric(relativeTo: .subheadline) private var column = Layout.markWidth

    var body: some View {
        let mark = StatusMark.of(status: status, running: running, planReady: planReady)
        let still = StatusDot.icon(of: mark)
        ZStack {
            // The still marks are one mounted view: a status push changes its drawing and ink on a
            // cross-fade, never inserts or removes it. Only the spinner comes and goes.
            Image(icon: still ?? .circle)
                .resizable()
                .scaledToFit()
                .foregroundStyle(StatusDot.ink(of: mark.tone))
                .contentTransition(.opacity)
                .opacity(still == nil ? 0 : 1)
            if mark == .spinner {
                ProgressView()
                    .controlSize(.mini)
                    .tint(Ink.foreground)
                    .transition(.opacity)
            }
        }
        .frame(width: column, height: column)
        .centredOnFirstLine(side: column, base: Layout.markWidth)
        .animation(Motion.crossFade, value: mark)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(StatusMark.label(status: status, running: running, planReady: planReady))
        .accessibilityHidden(mark == .none)
    }

    /// The desktop's drawing for each still mark.
    static func icon(of mark: StatusMark) -> Icon? {
        switch mark {
        case .needsYou: .tcStatusNeedsYou
        case .failed: .exclamationmarkCircle
        case .paused: .pause
        case .queued: .circleDashed
        case .stopped: .square
        case .watching: .circle
        case .planReady: .tcStatusPlanReady
        case .spinner, .none: nil
        }
    }

    static func ink(of tone: StatusMark.Tone) -> Color {
        switch tone {
        case .foreground: Ink.foreground
        case .warning: Tint.warning
        case .destructive: Tint.destructive
        case .muted: Ink.muted
        }
    }
}
