import Foundation
import TempCodeContract

/// The desktop's `StatusMark` table (docs/IOS-DESIGN.md "Visual system",
/// rule 8): which mark leads a thread, in which tone, and what VoiceOver
/// reads. Only Needs you and Failed are loud; the quiet states are muted;
/// done and idle show nothing at rest. The app's `StatusDot` draws it.
public enum StatusMark: Sendable, Hashable {
    /// Working and starting: the spinner.
    case spinner
    /// A dot in a ring.
    case needsYou
    /// A ring with a bang.
    case failed
    /// Two bars.
    case paused
    /// A dashed ring.
    case queued
    /// A square.
    case stopped
    /// A ring.
    case watching
    /// A page.
    case planReady
    /// Nothing at rest.
    case none

    /// The ink a mark takes.
    public enum Tone: Sendable, Hashable {
        case foreground
        case warning
        case destructive
        case muted
    }

    /// The rule, the desktop's `threadStateOf`. `running` (a live row, or a
    /// settled root whose subagents still work) shows the spinner whatever the
    /// status; `planReady` (a plan written and not yet built) shows the page
    /// whatever the status short of a live one, a question or a failure.
    public static func of(status: SessionStatus, running: Bool = false, planReady: Bool = false) -> StatusMark {
        if running { return .spinner }
        if planReady, ![.starting, .running, .waiting, .error].contains(status) { return .planReady }
        switch status {
        case .running, .starting: return .spinner
        case .waiting: return .needsYou
        case .error: return .failed
        case .paused: return .paused
        case .queued: return .queued
        case .stopped: return .stopped
        case .watching: return .watching
        case .idle, .done, .unknown: return .none
        }
    }

    public var tone: Tone {
        switch self {
        case .spinner, .none: .foreground
        case .needsYou: .warning
        case .failed: .destructive
        case .paused, .queued, .stopped, .watching, .planReady: .muted
        }
    }

    /// What VoiceOver reads for the mark; the words are the phone's as they
    /// were (a starting thread still reads "Starting" under the spinner).
    public static func label(status: SessionStatus, running: Bool = false, planReady: Bool = false) -> String {
        switch of(status: status, running: running, planReady: planReady) {
        case .spinner: (!running && status == .starting) ? StatusWord.starting : StatusWord.working
        case .needsYou: StatusWord.needsYou
        case .failed: StatusWord.failed
        case .paused: StatusWord.paused
        case .queued: StatusWord.queued
        case .stopped: StatusWord.stopped
        case .watching: StatusWord.watching
        case .planReady: StatusMark.planReadyWord
        case .none: ""
        }
    }

    /// The plan-ready mark's word, the desktop's.
    public static let planReadyWord = "Plan ready"
}
