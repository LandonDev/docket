import Foundation

/// What the app does when the system moves a host's Live Activity (the app's `ActivityCoordinator` watching
/// `activityStateUpdates`), pure so the package tests it without ActivityKit.
public enum ActivityRenewal {
    /// ActivityKit's `ActivityState`, as far as the rule reads it.
    public enum Change: Sendable {
        case active, stale, ended, dismissed
    }

    public enum Next: Equatable, Sendable {
        /// Nothing to do: the activity runs, or the app ended it itself.
        case stay
        /// The system ended it (the 8 h cap) while a thread it covers still runs: a new one from the same state.
        case restart
        /// The system ended it and nothing it covers runs: the host's entry goes, as at an end of the app's own.
        case forget
        /// The person swiped it away: it stays gone until their next turn.
        case dismissed
    }

    /// `ours`: the app ended this activity itself (it is no longer the host's). `live`: a thread it covers works or is paused.
    public static func next(_ change: Change, ours: Bool, live: Bool) -> Next {
        guard !ours else { return .stay }
        switch change {
        case .active, .stale: return .stay
        case .ended: return live ? .restart : .forget
        case .dismissed: return .dismissed
        }
    }
}
