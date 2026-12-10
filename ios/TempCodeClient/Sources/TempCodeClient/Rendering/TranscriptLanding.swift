import Foundation

/// Where a thread's transcript lands. The person's last scroll position is
/// never restored: a thread opens at its newest row, and leaving the app with
/// a thread on screen puts it back at the bottom, so coming back always shows
/// the latest. The one exception is a launch or a tap that names a row (a
/// search hit, a notification, any `targetSeq`): that lands on the row.
public enum TranscriptLanding: Hashable, Sendable {
    case bottom
    case row(Int)

    /// The landing of a transcript that is opening. A route the app restored
    /// from its saved stacks at a cold launch never lands on a row, even when
    /// the search hit that first pushed it named one.
    public static func onOpen(targetSeq: Int?, restoredAtLaunch: Bool) -> TranscriptLanding {
        guard let targetSeq, !restoredAtLaunch else { return .bottom }
        return .row(targetSeq)
    }

    /// A transcript already open is named a row again (a second search hit
    /// in the same thread, which keeps its screen): a new row lands on it;
    /// nil, or the row it already landed on, changes nothing.
    public static func onRetarget(from old: Int?, to new: Int?) -> TranscriptLanding? {
        guard let new, new != old else { return nil }
        return .row(new)
    }

    /// The row to land on, nil for the bottom.
    public var seq: Int? {
        if case .row(let seq) = self { return seq }
        return nil
    }

    /// Whether a transcript snaps to its bottom on a scene change: when the
    /// app goes to the background with the reader scrolled up. Snapping then,
    /// before the system takes its snapshot, means neither the switcher nor
    /// the return ever shows the old position or a scroll.
    public static func snapsToBottom(enteringBackground: Bool, atBottom: Bool) -> Bool {
        enteringBackground && !atBottom
    }
}

/// An opening transcript stays unseen until it has landed. A list lays its
/// rows out from the top and the first scroll to the bottom comes a turn
/// later, then settles as the rows on screen take their real heights, so
/// an open once showed the top of the window, then a jump, then a nudge.
/// The rows are drawn at no opacity until the list rests where it lands,
/// then shown with no motion. Nothing but rows is ever covered: the bones
/// and the empty state show at once.
public enum LandingCover {
    /// The list rests at its bottom when this close to it.
    public static let slack: Double = 2
    /// The longest a landing at the bottom stays covered.
    public static let bottomPatience: Double = 0.8
    /// The longest a landing on a named row stays covered.
    public static let rowPatience: Double = 1

    /// Whether the rows are covered: there are rows and the open has not landed.
    public static func covers(rows: Int, landed: Bool) -> Bool {
        rows > 0 && !landed
    }

    /// Whether an open at the bottom has landed: `gap` is how far the
    /// list's bottom edge is from its content's end (nil while the list
    /// is not known), `waited` the seconds since the first scroll.
    public static func landed(gap: Double?, waited: Double) -> Bool {
        if waited >= bottomPatience { return true }
        guard let gap else { return false }
        return abs(gap) <= slack
    }
}
