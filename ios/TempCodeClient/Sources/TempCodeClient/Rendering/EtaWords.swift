import Foundation
import TempCodeContract

// Mirrors the desktop's src/shared/etaWords.ts, function for function; the two are kept in step by
// Tests/TempCodeClientTests/EtaWordsTests.swift, which ports etaWords.test.ts case for case.

/// The times an expected time carries, so a board's finish (`Eta`) and a thread's (`ThreadEta`) are said alike.
public protocol EtaTimes {
    var at: Int { get }
    var low: Int { get }
    var high: Int { get }
    var slip: Int? { get }
    var basis: EtaBasis { get }
}

extension Eta: EtaTimes {}
extension ThreadEta: EtaTimes {}

/**
 How an expected time is said (docs/agents/etas.md "The words"): a 12-hour clock in the reader's timezone,
 "about 3:40 PM"; another day is said day first, "about Tue 9:15 AM", then the date, "about Dec 15, 9 AM".
 One function says a time something is due (`dueClock`), so every place says one instant in the same words.
 Times are epoch milliseconds. The words are built by hand from the calendar in `zone`, with plain spaces,
 so they never hang on the device's locale or its ICU (which puts a narrow no-break space before AM).
 With no zone named the words are in the device's own as it is at that call (`autoupdatingCurrent`; no calendar
 or formatter is kept between calls), so a phone carried to another zone says the new one at the next draw.
 */
public enum EtaWords {
    private static let min = 60_000
    private static let hour = 60 * min
    /// How long a time whose moment has passed still stands (`etaLive`): two minutes. The desktop's `ETA_GRACE_MS`.
    public static let graceMs = 2 * min

    private static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    // MARK: The clock in a zone

    private static func calendar(_ zone: TimeZone) -> Calendar {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        return cal
    }

    /// An instant to the second (a zone's offset is whole seconds), so a fraction never rounds into the next minute.
    private static func date(_ at: Int) -> Date {
        Date(timeIntervalSince1970: Double(floorDiv(at, 1000)))
    }

    private static func wall(_ at: Int, _ cal: Calendar) -> DateComponents {
        cal.dateComponents([.year, .month, .day, .hour, .minute, .weekday], from: date(at))
    }

    private static func floorDiv(_ a: Int, _ b: Int) -> Int {
        let q = a / b
        return (a % b != 0 && (a < 0) != (b < 0)) ? q - 1 : q
    }

    /// `Math.round(x / unit) * unit`: halves round up, as JavaScript's do.
    private static func round(_ x: Int, to unit: Int) -> Int {
        floorDiv(2 * x + unit, 2 * unit) * unit
    }

    /// The calendar day of `at` in the zone, as days since the epoch.
    private static func dayOf(_ at: Int, _ cal: Calendar) -> Int {
        let p = wall(at, cal)
        return daysFromCivil(p.year!, p.month!, p.day!)
    }

    /// Days since the epoch of a civil date (Howard Hinnant's algorithm), as `Date.UTC` counts them.
    private static func daysFromCivil(_ year: Int, _ month: Int, _ day: Int) -> Int {
        let y = month <= 2 ? year - 1 : year
        let era = floorDiv(y, 400)
        let yoe = y - era * 400
        let doy = (153 * ((month + 9) % 12) + 2) / 5 + day - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }

    /// The zone's offset from UTC at an instant, in ms: its wall clock to the minute less the instant's minute.
    private static func offsetOf(_ at: Int, _ cal: Calendar) -> Int {
        let p = wall(at, cal)
        return daysFromCivil(p.year!, p.month!, p.day!) * 86_400_000 + p.hour! * hour + p.minute! * min - (at - at % min)
    }

    private static func minuteOf(_ at: Int, _ cal: Calendar) -> Int { wall(at, cal).minute! }

    /**
     A time something is due, rounded by how far off it is and never by the calendar: to the minute within half
     an hour, to five minutes beyond, to the hour only from twelve hours off (`hour`: said with no minutes).
     A later time never reads earlier than a nearer one: where the coarser rounding would fall behind the last
     time the finer one says (9:41:01 against 9:41 half an hour off; 9:20 PM against 9:19 PM twelve hours off),
     or run ahead of the first time said past twelve hours (11:38 PM as 11:40 against 11:39 PM kept to the
     minute), the finer one is kept. The rounding never leaves the time's own local day, and an hour that would
     (11:37 PM a day off, whose nearest hour is the next day's midnight) keeps its minutes as they are; so does
     one the zone's clock skips. A time that has just passed is said as it was for the two minutes it still stands
     (`etaLive`: 9:10 at 9:11 reads 9:10, never 9:11, a time nobody gave); past them, never earlier than now.
     */
    private static func rounded(_ at: Int, _ now: Int, _ cal: Calendar) -> (at: Int, hour: Bool) {
        let raw = at > now - graceMs ? at : max(at, now)
        let ahead = raw - now
        let day = dayOf(raw, cal)
        let floor = raw - raw % min
        func toMinute() -> Int {
            let one = round(raw, to: min)
            return dayOf(one, cal) == day ? one : floor
        }
        if ahead <= 30 * min { return (toMinute(), false) }
        func toFive() -> Int {
            let five = round(raw, to: 5 * min)
            return five >= round(now + 30 * min, to: min) && dayOf(five, cal) == day ? five : toMinute()
        }
        // Short of twelve hours a time is never said as one past them: what is said there may be to the minute.
        if ahead < 12 * hour {
            // Never said as a time past the first one said twelve hours off (which may be to the minute, short of midnight).
            let five = toFive()
            return (five <= now + 12 * hour || five <= rounded(now + 12 * hour, now, cal).at ? five : toMinute(), false)
        }
        // The whole hour of the zone's own clock (an offset of half an hour is no whole hour of the epoch's).
        let minutes = minuteOf(floor, cal)
        let whole = minutes >= 30 ? floor + (60 - minutes) * min : floor - minutes * min
        if minuteOf(whole, cal) != 0 || dayOf(whole, cal) != day { return (toMinute(), false) }
        return whole >= round(now + 12 * hour, to: 5 * min) ? (whole, true) : (toFive(), false)
    }

    /// The instant `dueClock` says for a time: the same rounding, for whoever sets one said time against another.
    public static func dueAt(_ at: Int, now: Int, zone: TimeZone = .autoupdatingCurrent) -> Int {
        rounded(at, now, calendar(zone)).at
    }

    /// "3:40 PM", or with `hour` "9 AM".
    private static func clock(_ at: Int, _ cal: Calendar, _ hour: Bool) -> String {
        let p = wall(at, cal)
        let h = p.hour! % 12 == 0 ? 12 : p.hour! % 12
        let half = p.hour! < 12 ? "AM" : "PM"
        if hour { return "\(h) \(half)" }
        let m = p.minute!
        return "\(h):\(m < 10 ? "0" : "")\(m) \(half)"
    }

    /// The zone's short name at an instant, "CDT" or "CST": the en-US name the desktop's Intl says (`timeZoneName:
    /// 'short'`), never the device locale's ("GMT-5" where `abbreviation(for:)` asks ICU, as on Linux).
    private static func zoneName(_ at: Int, _ zone: TimeZone) -> String {
        let style: NSTimeZone.NameStyle = zone.isDaylightSavingTime(for: date(at)) ? .shortDaylightSaving : .shortStandard
        return zone.localizedName(for: style, locale: Locale(identifier: "en_US")) ?? zone.abbreviation(for: date(at)) ?? ""
    }

    /// The day word and the time of an instant: no day today, the short weekday for the six days after, then the
    /// date; a day gone by is its date.
    private static func parts(_ at: Int, _ now: Int, _ cal: Calendar, hour: Bool = false) -> (day: String, time: String) {
        let said = clock(at, cal, hour)
        // The night the clocks go back, a stretch of the clock comes twice: a time in it says which ("1:10 AM CST"), or
        // 1:55 before the change would read later than 1:10 after it. By the zone's own change, which is not an hour
        // everywhere (Lord Howe's is half of one): the instant that far off, across the change, reads the same.
        let here = offsetOf(at, cal)
        let twice = [at - 3 * Self.hour, at + 3 * Self.hour].contains { near in
            let shift = here - offsetOf(near, cal)
            return shift != 0 && said == clock(at + shift, cal, hour)
        }
        let time = twice ? "\(said) \(zoneName(at, cal.timeZone))".trimmingCharacters(in: .whitespaces) : said
        let days = dayOf(at, cal) - dayOf(now, cal)
        let p = wall(at, cal)
        // A day gone by is said too, by its date: just past midnight, last night's 11:59 PM still stands for its two
        // minutes, and bare it would read as tonight's (and by its weekday, as next week's).
        let day = days == 0 ? "" : days > 0 && days < 7 ? weekdays[p.weekday! - 1] : "\(months[p.month! - 1]) \(p.day!)"
        return (day, time)
    }

    /// "Tue 9:15 AM"; a date takes a comma, "Dec 15, 10 AM".
    private static func lead(_ day: String) -> String {
        day.isEmpty ? "" : "\(day)\(day.last!.isNumber ? "," : "") "
    }

    private static func joined(_ p: (day: String, time: String)) -> String { "\(lead(p.day))\(p.time)" }

    /// An instant as it is, to the minute: "3:40 PM"; another day "Tue 9:15 AM", past six days "Dec 14, 9:15 AM".
    public static func clockWords(_ at: Int, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        joined(parts(at, now, calendar(zone)))
    }

    /**
     The time something is due, bare: "8:20 AM" today, "Tue 12:20 AM" on another day, "Wed 11 AM" from twelve
     hours off, "Dec 15, 9 AM" past six days. The one way a finish is said: a column says it as it is (its heading
     says what the times are), a line says "Done about " before it.
     */
    public static func dueClock(_ at: Int, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        let cal = calendar(zone)
        let r = rounded(at, now, cal)
        return joined(parts(r.at, now, cal, hour: r.hour))
    }

    /// "about 3:40 PM" (the desktop's `etaWords`).
    public static func about(_ at: Int, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        "about \(dueClock(at, now: now, zone: zone))"
    }

    /**
     Whether a time still stands. One whose moment passed two minutes ago has outlived what it was worked out
     from (a sleep, a link that fell silent): a host at work says a new one within half a minute, so nothing is
     drawn for it until the host answers. Short of that a time just passed is said as it was (`dueClock`), which a
     clock a little ahead of its host's also needs.
     */
    public static func etaLive(at: Int?, now: Int) -> Bool {
        guard let at else { return false }
        return at > now - graceMs
    }

    /// "8 min", "1 hr 20 min", "3 hr"; under a minute, "1 min".
    public static func durationWords(_ ms: Int) -> String {
        let minutes = max(1, round(ms, to: min) / min)
        if minutes < 60 { return "\(minutes) min" }
        let rounded = minutes >= 180 ? round(minutes, to: 15) : round(minutes, to: 5)
        let h = rounded / 60
        let m = rounded % 60
        return m != 0 ? "\(h) hr \(m) min" : "\(h) hr"
    }

    /// How far a finish has slipped, beside the new time: "45 min later than planned". The number is the new time
    /// less the first one promised (`Eta.slip`), so the reader can take it from the time shown and have the plan.
    /// "" when it has not slipped.
    public static func laterWords(slip: Int?) -> String {
        guard let slip, slip >= min else { return "" }
        return "\(durationWords(slip)) later than planned"
    }

    /// The same slip as a row's one fact: "20 min late". "" when it has not slipped.
    public static func lateFact(slip: Int?) -> String {
        guard let slip, slip >= min else { return "" }
        return "\(durationWords(slip)) late"
    }

    /// Why a batch with work left has no finish, where the finish would stand: "No finish yet: iPad layout has no estimate".
    public static func noFinishWords(_ by: BatchEta.HeldBy) -> String {
        let p = noFinishParts(by)
        return "\(p.lead)\(p.title)\(p.tail)"
    }

    /// `noFinishWords` in its parts.
    public struct NoFinishParts: Equatable, Sendable {
        public let lead: String
        public let title: String
        public let tail: String
    }

    /// The same phrase in its parts, for a line short of room: the name gives way, what happened to it stays.
    public static func noFinishParts(_ by: BatchEta.HeldBy) -> NoFinishParts {
        switch by.why {
        // A planned thread waits for a name that is no thread of the batch and no other planned one.
        case .missing: NoFinishParts(lead: "No finish yet: no thread is called ", title: by.title, tail: by.more > 0 ? " or \(by.more) more" : "")
        case .failed: NoFinishParts(lead: "No finish yet: ", title: by.title, tail: " failed")
        default: NoFinishParts(lead: "No finish yet: ", title: by.title, tail: by.more > 0 ? " and \(by.more) more have no estimate" : " has no estimate")
        }
    }

    /// "3:20 to 4:15 PM", "11:40 AM to 1:10 PM", across days "9:15 PM to Tue 12:30 AM", on another day "Tue 9:15 to 11:30 AM", "Dec 15, 9:15 to 11:30 AM".
    public static func rangeWords(_ low: Int, _ high: Int, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        let cal = calendar(zone)
        let from = rounded(low, now, cal)
        let to = rounded(high, now, cal)
        let a = parts(from.at, now, cal, hour: from.hour)
        let b = parts(to.at, now, cal, hour: to.hour)
        // Two ends that round to one instant are that instant, said once (8:59 and 9:00 PM twelve hours off are
        // "9 PM", never "9:00 to 9 PM").
        if from.at == to.at { return joined(b) }
        if joined(a) == joined(b) { return joined(a) }
        // A time that says its zone (the hour that comes twice) is said whole.
        func plain(_ time: String) -> Bool { time.hasSuffix("AM") || time.hasSuffix("PM") }
        if a.day != b.day || !plain(a.time) || !plain(b.time) { return "\(joined(a)) to \(joined(b))" }
        let sameHalf = a.time.suffix(2) == b.time.suffix(2)
        return "\(lead(a.day))\(sameHalf ? String(a.time.dropLast(3)) : a.time) to \(b.time)"
    }

    /// A weak forecast as its range, "2:10 to 2:50 PM" (etaWords.ts `weakRange`); "" while the forecast is firm,
    /// and where both ends read as one time: then the one time is said as ever.
    public static func weakRange(low: Int, high: Int, weak: Bool?, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        guard weak == true else { return "" }
        let range = rangeWords(low, high, now: now, zone: zone)
        return range.contains(" to ") ? range : ""
    }

    /// A job's stage as a row's one fact (etaWords.ts `stageWords`): "In review", "Fixing", "Landing". "" while it
    /// builds, with no stage (an older host), and for a stage this build does not know.
    public static func stageWords(_ stage: String?) -> String {
        switch stage {
        case "review": "In review"
        case "fixes": "Fixing"
        case "landing": "Landing"
        default: ""
        }
    }

    /// A time for a row's end: "about 3:40 PM", or once it has slipped "about 4:10 PM, 30 min later than planned":
    /// the board's own words.
    public static func etaLine(at: Int, slip: Int?, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        let later = laterWords(slip: slip)
        return "\(about(at, now: now, zone: zone))\(later.isEmpty ? "" : ", \(later)")"
    }

    /// One wait a time counts: "16 min in the test queue behind 2"; "" for a kind this build does not know.
    private static func waitWords(_ w: EtaWait, _ now: Int, _ zone: TimeZone) -> String {
        switch w.kind {
        case .gateQueue: "\(durationWords(w.ms)) in the test queue\((w.ahead ?? 0) != 0 ? " behind \(w.ahead!)" : "")"
        case .limit: (w.until ?? 0) != 0 ? "a usage limit until \(clockWords(w.until!, now: now, zone: zone))" : "a usage limit"
        case .sibling: "\(durationWords(w.ms)) for the thread it waits on"
        case .slot: "\(durationWords(w.ms)) for a free slot"
        case .steps: "\(durationWords(w.ms)) for the steps before it"
        case .unknown: ""
        }
    }

    /// What a persistent turn's time rests on where the thread gave no minutes inside its day.
    public static let persistentBasis = "A persistent turn may run a day: this is when that day ends."

    /// What a time rests on, in one or two plain sentences for the hover: "From its last 12 runs."
    public static func basisWords(_ basis: EtaBasis, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        let n = basis.samples
        var first: String
        switch basis.from {
        case .estimates:
            let r = basis.ratio ?? 1
            let off = Int((abs(r - 1) * 100).rounded(.toNearestOrAwayFromZero))
            let ran = off < 8 ? "which have run close" : r > 1 ? "which have run \(off)% over" : "which have run \(off)% under"
            first = n > 0 ? "From its own estimates, \(ran) (\(n) judged)." : "From its own estimates, not yet judged against a finished step."
        case .measured:
            first = n > 0 ? "From its last \(n == 1 ? "run" : "\(Swift.min(n, 99)) runs")." : "From what such a step usually takes."
        default:
            first = n > 0 ? "From \(n >= 100 ? "hundreds of" : "\(n)") finished \(n == 1 ? "step" : "steps and threads") like it, and its pace so far." : "From its pace so far."
        }
        // The end of the day a persistent turn may run, not a reading of the work left (the desktop's PERSISTENT_BASIS).
        if basis.budget == true { first = persistentBasis }
        let waits = (basis.waits ?? []).filter { $0.ms >= min || ($0.until ?? 0) != 0 }.map { waitWords($0, now, zone) }.filter { !$0.isEmpty }
        let counted = waits.isEmpty ? first : "\(first) Counts \(waits.joined(separator: ", "))."
        return (basis.noLimit ?? 0) != 0 ? "\(counted) Its review has no round limit, so it may run well past this." : counted
    }

    /// The hover's whole text, the range then what it rests on: "Likely 3:20 to 4:15 PM. From its last 4 runs."
    public static func etaTitle(_ eta: some EtaTimes, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        "Likely \(rangeWords(eta.low, eta.high, now: now, zone: zone)). \(basisWords(eta.basis, now: now, zone: zone))"
    }

    /// The hover of a time that may have slipped: "20 min later than planned. Likely 3:20 to 4:15 PM. From …".
    public static func etaHover(_ eta: some EtaTimes, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        let later = laterWords(slip: eta.slip)
        return "\(later.isEmpty ? "" : "\(later). ")\(etaTitle(eta, now: now, zone: zone))"
    }

    /// Why a time moved, in plain words with no time in them: what the host writes as a timeline entry's `text`.
    /// `step` names the step where one is the cause: "\"Review\" is taking longer than expected".
    public static func moveCause(_ why: TimelineEntry.Why, step: String? = nil) -> String {
        switch why {
        case .stepLate: step.map { "\"\($0)\" is taking longer than expected" } ?? "a step is taking longer than expected"
        case .stepEarly: step.map { "\"\($0)\" finished sooner than expected" } ?? "a step finished sooner than expected"
        case .moreWork: "work was added"
        case .lessWork: "there is less left than there was"
        case .gateFailed: "a check failed before merge"
        case .reviewRound: "the review asked for another round"
        case .limit: "it is stopped on a usage limit"
        case .queue: "the test queue is longer"
        case .late: "it has run past its time"
        case .estimate: "it gave a new estimate"
        case .threadStarted: step.map { "\"\($0)\" started" } ?? "a thread started"
        case .other, .unknown: "the expected time moved"
        }
    }

    /// The cause a newer host names, in words (etaWords.ts `causeWords`): "" leaves the older reason in place.
    public static func causeWords(_ cause: TimelineEntry.Cause?) -> String {
        guard let cause else { return "" }
        let round = cause.round.flatMap { $0 > 0 ? "review round \($0)" : nil } ?? "the review"
        let score = cause.score.map { " (\(scoreWords($0))/10)" } ?? ""
        switch cause.kind {
        case "threads-added":
            guard let count = cause.count, count > 0 else { return "threads were added" }
            return count == 1 ? "1 thread was added" : "\(count) threads were added"
        case "round-failed": return "\(round) needs fixes\(score)"
        case "round-passed": return "\(round) passed\(score)"
        case "restated":
            switch cause.why {
            case "scope": return "the scope grew"
            case "harder": return "a step took more work than expected"
            case "findings": return "the review called for fixes"
            case "blocked": return "the thread was blocked"
            default: return "it gave a new estimate"
            }
        case "wait":
            switch cause.why {
            case "restart": return "the host is restarting"
            case "review": return "the thread is waiting for review"
            case "resume", "slot": return "the thread is waiting for a slot"
            case "gate-queue": return "the merge queue grew"
            case "limit": return "the thread reached a usage limit"
            default: return ""
            }
        default: return ""
        }
    }

    /// A known cause with the threads it names, where the host sent their titles: `"Search offline" was added`,
    /// `3 threads were added ("Search offline", "Outbox" and 1 more)`. "" for a cause this reader does not know.
    static func causeSaid(_ cause: TimelineEntry.Cause?) -> String {
        let said = causeWords(cause)
        guard let cause, !said.isEmpty, cause.kind == "threads-added" else { return said }
        let titles = (cause.titles ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard let first = titles.first else { return said }
        let count = Swift.max(cause.count ?? 0, titles.count)
        if count == 1 { return "\"\(first)\" was added" }
        let more = count - titles.count
        return "\(said) (\(titles.map { "\"\($0)\"" }.joined(separator: ", "))\(more > 0 ? " and \(more) more" : ""))"
    }

    /// A score as JavaScript prints a number: 7, 7.5.
    private static func scoreWords(_ score: Double) -> String {
        score == score.rounded() ? String(Int(score)) : String(score)
    }

    /**
     A moved time as the timeline says it, in the reader's zone: "Now about 4:10 PM: a check failed before merge". `text` is the cause the host wrote (`moveCause`); with no known cause the old time is
     said in its place, "Now about 4:10 PM (was 3:20 PM)".
     */
    public static func etaMoveWords(eta: Int, was: Int? = nil, why: TimelineEntry.Why? = nil, text: String? = nil, cause: TimelineEntry.Cause? = nil, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        let head = "Now \(about(eta, now: Swift.min(now, eta), zone: zone))"
        let said = causeSaid(cause)
        if !said.isEmpty { return "\(head): \(said)" }
        let why = why ?? .other
        if why != .other { return "\(head): \((text?.isEmpty ?? true) ? moveCause(why) : text!)" }
        guard let was else { return head }
        let cal = calendar(zone)
        let r = rounded(was, Swift.min(now, was), cal)
        return "\(head) (was \(joined(parts(r.at, now, cal, hour: r.hour))))"
    }

    /// "usually 8 min".
    public static func usualWords(_ usual: Usual) -> String { "usually \(durationWords(usual.median))" }

    /**
     What is left of a thing that usually takes `usual` once `elapsed` of it has passed: the usual length less
     what has passed, and past it a share of what has passed, so a time said from it is never in the past.
     */
    public static func usualLeft(_ usual: Usual, elapsed: Int) -> Int {
        if elapsed < usual.median { return usual.median - elapsed }
        if elapsed < usual.high { return max((usual.high - elapsed) / 2, min) }
        return max(elapsed / 5, min)
    }
}
