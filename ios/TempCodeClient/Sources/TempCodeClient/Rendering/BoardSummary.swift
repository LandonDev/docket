import Foundation
import TempCodeContract

/// What the board holds of Summarize (the desktop's master/useTimeline.ts
/// `took` and `summarize`; docs/IOS-DESIGN.md "Summarize"): the host's word
/// on what a summary has archived and whether one is being written, as each
/// `batch.timeline` answer and the press's own answer say it. The newest
/// answer stands, the archive's edge never moves back, and a read sent
/// before his press cannot say that nothing is asked. Pure: the reader keeps
/// the timer and the waiting presses, this says what each answer means.
public struct SummaryHold: Sendable {
    /// How long after the host's wait for a summary ends the timeline is read again, so a press nobody answered
    /// stops reading busy.
    public static let askSlackMs = 1_500
    /// How long until the next such read when that one still says a summary is asked (this clock runs ahead of
    /// the host's).
    public static let askAgainMs = 10_000

    /// As the host last said; nil before it said, and on a host that has no Summarize.
    public private(set) var summary: FeedSummary?
    /// How many presses on Summarize the host has answered: a read sent before one is stale after it.
    public private(set) var presses = 0

    /// What an answer does to the read that follows the end of the host's wait.
    public enum Wake: Hashable, Sendable {
        /// Nothing: the timer stands as it is, set or not.
        case keep
        /// No summary is asked now: the timer is dropped.
        case drop
        /// Read the newest page again in this many milliseconds, in place of any read already set.
        case after(ms: Int)
    }

    public init() {}

    /// The host has answered a press of his.
    public mutating func pressed() { presses += 1 }

    /// The host's word, from a page or from the press's own answer. `stale`: the answer is of a read sent before
    /// his press. `armed`: a read after the wait is already set. Says what becomes of that read.
    public mutating func take(_ next: FeedSummary?, stale: Bool = false, armed: Bool, now: Int) -> Wake {
        guard let next else { return .keep }
        // An answer that left the host before a summary landed can arrive after one that saw it: the edge never
        // moves back. A read that was out when he pressed says what stood before the press: it may move the edge
        // on, and must not say that nothing is asked.
        if let summary, next.through < summary.through || (stale && next.through == summary.through) { return .keep }
        let same = summary == next
        summary = next
        guard let asking = next.asking else { return same ? .keep : .drop }
        if same, armed { return .keep }
        // The wait ends on the host's clock: read again just after it. A read that still says it is asked (the
        // host's clock is behind this one) sets the next, further apart, so a clock that is far ahead asks a
        // handful of times and no more.
        return .after(ms: same ? Self.askAgainMs : min(asking.until - asking.at, max(0, asking.until - now)) + Self.askSlackMs)
    }

    /// A press the host has answered: the archive's edge its summary must move, and the order it stands for.
    public struct Press: Hashable, Sendable {
        public let was: Int
        /// When the host took the order (`asking.at`); nil when its answer named none.
        public let ask: Int?
    }

    /// The press the host just answered with `answer`, made while this phone held the edge at `held` (as it
    /// stood when the order was sent: a read can land while the order is out). An order that stands is measured
    /// from the edge the host held when it took it: a phone that had not read for a while may hold an older
    /// one, and a summary that landed before the press is not this press's.
    public func press(held: Int, answer: FeedSummary) -> Press {
        Press(was: answer.asking == nil ? held : max(held, answer.through), ask: answer.asking?.at)
    }

    /// What became of a press: true once a summary has landed (the edge moved past the one its order was taken
    /// at), false when the host's wait ended with none (nothing is asked, or what is asked now is another order:
    /// his own ended while this phone was not reading), nil while the master may still write.
    public func outcome(of press: Press) -> Bool? {
        if (summary?.through ?? 0) > press.was { return true }
        guard let asking = summary?.asking else { return false }
        if let ask = press.ask, asking.at != ask { return false }
        return nil
    }
}
