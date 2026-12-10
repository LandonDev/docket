import Foundation
import TempCodeContract

/// The master's timeline as the board holds it (the desktop's
/// surfaces/threads/master/timelineModel.ts): `batch.timeline`'s pages held
/// as one list, newest first. What the board draws from it, the master's
/// account with its seen and unseen sides, is Rendering/BoardAccount.swift;
/// the words the two share (a failure, a gate's failing part, a day's name)
/// are here. Pure, so the reader and its tests read the same rules.
public enum BoardTimeline {
    // MARK: the pages

    public struct Pages: Hashable, Sendable {
        /// Every entry held, newest first.
        public var entries: [TimelineEntry]
        /// What asks for the next older page; nil at the start of the timeline.
        public var before: Int?
        /// The first answer is in.
        public var read: Bool

        public init(entries: [TimelineEntry] = [], before: Int? = nil, read: Bool = false) {
            self.entries = entries
            self.before = before
            self.read = read
        }

        /// Older pages remain to ask for.
        public var hasOlder: Bool { read && before != nil }
    }

    /// The pages as a reader holds them, with a count of how many times they have changed. A view follows the
    /// count: comparing it is one number, where comparing the pages is every entry of up to a dozen of them at
    /// each pass of the view.
    public struct Held: Hashable, Sendable {
        public private(set) var pages = Pages()
        /// Moves when a page laid in changed what is held, and only then.
        public private(set) var revision = 0

        public init() {}

        /// `next` laid in. A page that changed nothing (a head read again with nothing new) gives back what
        /// was held, revision and all.
        public func laying(_ next: Pages) -> Held {
            guard next != pages else { return self }
            var out = self
            out.pages = next
            out.revision &+= 1
            return out
        }
    }

    /// One entry's identity across pages: a head page read again repeats what is held.
    public static func key(_ e: TimelineEntry) -> String {
        // His message is its row in the master's chat: two sent in one millisecond are two.
        if e.kind == .message, let seq = e.seq { return "message:\(seq)" }
        let on = e.on.map { $0 ? "on" : "off" } ?? ""
        return [e.kind.rawValue, String(e.at), e.sessionId ?? e.stepId ?? "", e.stepStatus?.rawValue ?? "", on].joined(separator: ":")
    }

    static func newestFirst(_ entries: [TimelineEntry]) -> [TimelineEntry] {
        // Stable: entries of one millisecond keep the host's order.
        entries.enumerated().sorted { ($1.element.at, $0.offset) < ($0.element.at, $1.offset) }.map(\.element)
    }

    /// The newest page laid over what is held (the first read, and each read
    /// again as the batch moves): new entries join at the top and the cursor
    /// for older pages stays. A page that shares nothing with a list already
    /// held came after a gap (more happened than one page holds), so it
    /// replaces the list and its own cursor pages back from there.
    public static func withHead(_ held: Pages, _ page: BatchTimeline) -> Pages {
        guard held.read, !held.entries.isEmpty else { return Pages(entries: newestFirst(page.entries), before: page.before, read: true) }
        let keys = Set(held.entries.map(key))
        let fresh = page.entries.filter { !keys.contains(key($0)) }
        if fresh.count == page.entries.count, !page.entries.isEmpty, page.before != nil {
            return Pages(entries: newestFirst(page.entries), before: page.before, read: true)
        }
        if fresh.isEmpty { return held }
        return Pages(entries: newestFirst(fresh + held.entries), before: held.before, read: true)
    }

    /// An older page joined at the end; its cursor is the next one.
    public static func withOlder(_ held: Pages, _ page: BatchTimeline) -> Pages {
        let keys = Set(held.entries.map(key))
        let fresh = page.entries.filter { !keys.contains(key($0)) }
        return Pages(entries: newestFirst(held.entries + fresh), before: page.before, read: true)
    }

    /// How many lines the first read tries to fill, and how many pages it may ask for to get there.
    public static let fill = 20
    public static let fillPages = 4

    /// Whether a read should go on to the next older page: too few lines
    /// drawn yet, more to ask for, and pages left to spend. A page may hold
    /// only what the timeline leaves out.
    public static func wantsMore(_ pages: Pages, lines: Int, asked: Int, fill: Int = fill, max: Int = fillPages) -> Bool {
        pages.hasOlder && lines < fill && asked < max
    }

    /// How many pages a read may ask for to reach the mark of what he has seen: a long absence's unseen updates are all read.
    public static let reachPages = 12
    /// How many lines one press of "Earlier updates" or "Load older updates" tries to add.
    public static let earlierLines = 10

    /// The lines a page count is judged by: the master's updates and his messages, which the account draws.
    /// `messages` false: he has hidden his own, so they fill no page, and a first read and Older go on past them
    /// (timelineModel.ts `accountLines`).
    public static func accountLines(_ entries: [TimelineEntry], messages: Bool = true) -> Int {
        entries.count { ($0.kind == .status || (messages && $0.kind == .message)) && !trimmed($0.text).isEmpty }
    }

    /// Whether a read should go on to reach `mark`, the time of the newest update he has seen: every entry newer
    /// than it is wanted, so the unseen side is whole. True while older pages remain, the oldest entry held is
    /// still newer than the mark, and pages are left to spend.
    public static func wantsReach(_ pages: Pages, mark: Int?, asked: Int, max: Int = reachPages) -> Bool {
        guard let mark, pages.hasOlder, asked < max else { return false }
        guard let oldest = pages.entries.last?.at else { return true }
        return oldest > mark
    }

    /// Whether the pages held go back to `mark`: every entry newer than it is here, none still on the host. False
    /// before the first answer.
    public static func reaches(_ pages: Pages, mark: Int) -> Bool {
        guard pages.read else { return false }
        guard pages.before != nil else { return true }
        guard let oldest = pages.entries.last?.at else { return false }
        return oldest <= mark
    }

    /// Whether the pages held lack the summary that archived up to `through`: a summary's own update is later
    /// than everything it covers, so an edge with no update of the master's after it means the answer that said
    /// the edge came without the row (an older page says the edge too, and the host can read a page's rows a
    /// moment before it reads the edge). The newest page is then read again.
    public static func lacksSummary(_ pages: Pages, through: Int) -> Bool {
        through > 0 && pages.read && !pages.entries.contains { $0.kind == .status && $0.at > through }
    }

    /// The host's word on Summarize as the board is given it. The archive's edge is given with the summary that
    /// moved it, never a moment before: while the edge the host says (`host.through`) is past the one the board
    /// shows and the pages lack that summary's own update (`lacksSummary`), the board keeps the edge it had, so
    /// its head keeps the sentence it showed and nothing blanks for the one round trip the update takes. The
    /// rest of the word (`asking`: a summary is being written) is given at once. The hold ends when the update
    /// is among the pages, and no later than the next answer of a read of the newest page asked after the edge
    /// was heard (`settled`: the newest edge such a read has answered for): a summary too far back for the
    /// pages to hold is no reason to keep an old edge. The host's first word is given as it is: there is no
    /// edge before it to keep.
    public static func shownSummary(_ host: FeedSummary?, shown: FeedSummary?, pages: Pages, settled: Int) -> FeedSummary? {
        guard let host, let shown, host.through > shown.through, host.through > settled, lacksSummary(pages, through: host.through) else { return host }
        return FeedSummary(through: shown.through, asking: host.asking)
    }

    // MARK: the words

    static func trimmed(_ text: String?) -> String {
        text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    /// A script that is not there reads as that, not as node's error (steps.ts `failureWords`).
    static func failureWords(_ text: String) -> String {
        var bare = text
        if let lead = bare.range(of: #"^error:\s*"#, options: [.regularExpression, .caseInsensitive]) { bare.removeSubrange(lead) }
        if bare.range(of: #"^(?:module not found|cannot find module)\b"#, options: [.regularExpression, .caseInsensitive]) != nil { return "The script is missing" }
        return bare
    }

    /// A gate's failing part as a place, in the words that follow "Gate failed" on its line.
    static let gatePartPlace = ["vitest": "in the tests", "typecheck": "in typecheck", "build": "in the build", "guards": "in the guards"]

    /// A gate's failing part from its detail alone ("typecheck: src/rail.ts" → "in typecheck"); nil when it names none.
    static func gatePlace(_ detail: String) -> String? {
        let text = trimmed(detail)
        guard let match = text.range(of: #"^[a-z0-9][a-z0-9-]*: \S"#, options: .regularExpression) else { return nil }
        let part = String(text[match].dropLast(3))
        return gatePartPlace[part]
    }

    // MARK: the days

    /// "Today", "Yesterday", then "Fri, Dec 4". `calendar` carries the zone and locale a test fixes.
    public static func dayLabel(_ at: Int, now: Int, calendar: Calendar = .current) -> String {
        let date = Date(timeIntervalSince1970: Double(at) / 1000)
        let today = calendar.startOfDay(for: Date(timeIntervalSince1970: Double(now) / 1000))
        let ago = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: today).day ?? 0
        if ago == 0 { return "Today" }
        if ago == 1 { return "Yesterday" }
        var style = Date.FormatStyle.dateTime.weekday(.abbreviated).month(.abbreviated).day()
        style.locale = calendar.locale ?? .current
        style.timeZone = calendar.timeZone
        style.calendar = calendar
        return date.formatted(style)
    }
}
