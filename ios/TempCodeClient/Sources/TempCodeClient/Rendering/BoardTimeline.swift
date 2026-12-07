import Foundation
import TempCodeContract

/// The master's timeline as the board reads it (the desktop's
/// surfaces/threads/master/timelineModel.ts): `batch.timeline`'s pages held
/// as one list, newest first, and the lines drawn from it under day
/// headings. A status is the master's own sentence; a fact is one line:
/// Landed, a step that passed or failed, Failed, Limit, You. A thread
/// starting and a step beginning are left out, since the rows say what runs
/// now and a batch of three hundred would bury the rest. The newest time he
/// turned Away on is one mark, "You left", with what happened since above
/// it. Pure, so the page and its tests read the same rules.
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

    /// One entry's identity across pages: a head page read again repeats what is held.
    public static func key(_ e: TimelineEntry) -> String {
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

    // MARK: the lines

    /// A fact's tone: what landed or passed, what failed, and a limit, which
    /// is a wait he can end and so takes Needs you's amber.
    public enum Tone: Sendable, Hashable { case done, failed, waiting }

    public enum Line: Hashable, Sendable, Identifiable {
        case status(key: String, at: Int, text: String)
        /// `detail` follows the word on its line (a thread's title, "in 4m 12s", "in typecheck"); `note` is a
        /// reason that is a sentence of its own, drawn under them.
        case fact(key: String, at: Int, tone: Tone, word: String, detail: String, note: String?, sessionId: String?)
        case you(key: String, at: Int, text: String)
        /// The newest time he turned Away on: what is above it happened since.
        case left(at: Int)

        public var id: String {
            switch self {
            case .status(let key, _, _), .fact(let key, _, _, _, _, _, _), .you(let key, _, _): key
            case .left(let at): "left:\(at)"
            }
        }

        public var at: Int {
            switch self {
            case .status(_, let at, _), .fact(_, let at, _, _, _, _, _), .you(_, let at, _), .left(let at): at
            }
        }
    }

    /// How long after he is back the "You left" mark stays: the night he caught up on.
    public static let leftKeptMs = 12 * 60 * 60_000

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

    /// A thread's fact: its title after the word, the host's reason as a note. With no title the reason takes its place.
    static func threadFact(_ tone: Tone, _ word: String, _ e: TimelineEntry) -> (tone: Tone, word: String, detail: String, note: String?) {
        let title = trimmed(e.title)
        let reason = StatusDetail.text(e.text)
        return title.isEmpty ? (tone, word, reason ?? "", nil) : (tone, word, title, reason)
    }

    static func fact(_ e: TimelineEntry) -> (tone: Tone, word: String, detail: String, note: String?)? {
        switch e.kind {
        case .landed: return (.done, "Landed", trimmed(e.title), nil)
        case .errored: return threadFact(.failed, "Failed", e)
        // A limit is a wait he can end, so it takes Needs you's amber; only a failure is red.
        case .limited: return threadFact(.waiting, "Limit", e)
        case .step:
            let name = trimmed(e.title).isEmpty ? "Step" : trimmed(e.title)
            switch e.stepStatus {
            case .failed?:
                // A gate's failing part in words, on the line; any other failure is a sentence of its own. The path
                // and the test's name are the log's.
                if let place = gatePlace(e.text ?? "") { return (.failed, "\(name) failed", place, nil) }
                return (.failed, "\(name) failed", "", StatusDetail.sentenceStart(StatusDetail.text(failureWords(e.text ?? ""))))
            case .passed?:
                // The host writes "passed in 4m 12s"; the word already says passed.
                var text = e.text ?? ""
                if let lead = text.range(of: #"^passed\b\s*"#, options: [.regularExpression, .caseInsensitive]) { text.removeSubrange(lead) }
                return (.done, "\(name) passed", StatusDetail.text(text) ?? "", nil)
            default:
                return nil
            }
        default:
            return nil
        }
    }

    /// Where the "You left" mark goes: the newest Away-on, unless he came back more than `leftKeptMs` ago.
    public static func leftAt(_ entries: [TimelineEntry], now: Int) -> Int? {
        let flips = newestFirst(entries.filter { $0.kind == .away })
        guard let on = flips.first(where: { $0.on == true }) else { return nil }
        if let back = flips.first(where: { $0.on == false && $0.at > on.at }), now - back.at > leftKeptMs { return nil }
        return on.at
    }

    /// The lines, newest first. `shownAt` is the status the board's head
    /// shows now: it is said there, never again as the timeline's first
    /// line. The mark is drawn only with something above it.
    public static func lines(_ entries: [TimelineEntry], shownAt: Int? = nil, now: Int) -> [Line] {
        let left = leftAt(entries, now: now)
        var lines: [Line] = []
        var marked = false
        for e in newestFirst(entries) {
            if let left, !marked, e.at <= left {
                marked = true
                if !lines.isEmpty { lines.append(.left(at: left)) }
            }
            let key = key(e)
            switch e.kind {
            case .status:
                let text = trimmed(e.text)
                if !text.isEmpty, e.at != shownAt { lines.append(.status(key: key, at: e.at, text: text)) }
            case .message:
                let text = trimmed(e.text)
                if !text.isEmpty { lines.append(.you(key: key, at: e.at, text: text)) }
            default:
                if let fact = fact(e) { lines.append(.fact(key: key, at: e.at, tone: fact.tone, word: fact.word, detail: fact.detail, note: fact.note, sessionId: e.sessionId)) }
            }
        }
        return lines
    }

    // MARK: the days

    public struct Day: Hashable, Sendable, Identifiable {
        public var id: String { label }
        public let label: String
        public var lines: [Line]

        public init(label: String, lines: [Line]) {
            self.label = label
            self.lines = lines
        }
    }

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

    /// The lines under their day headings, newest day first.
    public static func days(_ lines: [Line], now: Int, calendar: Calendar = .current) -> [Day] {
        var days: [Day] = []
        for line in lines {
            let label = dayLabel(line.at, now: now, calendar: calendar)
            if days.last?.label == label {
                days[days.count - 1].lines.append(line)
            } else {
                days.append(Day(label: label, lines: [line]))
            }
        }
        return days
    }
}
