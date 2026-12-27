import Foundation
import TempCodeContract

/// A usage limit that stopped threads, as one line with its fix
/// (docs/agents/provider-traffic.md "The limits strip"): what is out, until
/// when, how many threads stopped on it, and the two presses. The desktop's
/// src/shared/limitStrip.ts word for word, so the rail's strip, a master's
/// board and the phone say one fact one way.
public enum LimitStrip {
    /// A reset read from the provider longer ago than this is "about": two missed polls of Claude's ten-minute usage cache.
    public static let resetFreshMs = 25 * 60_000

    public enum Press: String, Sendable, Hashable, CaseIterable {
        case resume, fallback
    }

    /// The thread's notice row when his press moved it and its continue went out: one line, no period, as every notice reads.
    public static let resumedOnOpusWords = "Resumed on Opus 5.6 after Fable ran out"

    /// The button's words. A press that reaches fewer threads than the line counts says how many ("Resume 2",
    /// "Resume 2 as Opus"): it never says "all" for a part. One thread needs no "all".
    public static func pressLabel(_ press: Press, count: Int, total: Int? = nil) -> String {
        let part = count < (total ?? count)
        if press == .fallback { return part ? "Resume \(count) as Opus" : "Resume as Opus" }
        return part ? "Resume \(count)" : count == 1 ? "Resume" : "Resume all"
    }

    public struct Line: Sendable, Hashable, Identifiable {
        public var id: String { key }
        /// Provider and what is out: stable while the limit lasts.
        public var key: String
        public var provider: ProviderId
        /// What is out: "Fable", "5-hour", "weekly", "credits".
        public var name: String
        /// "Fable is out until 3:10 PM"; "Fable is back" once every stopped thread has room. "until" and "about"
        /// are tied to the time by no-break spaces, so a narrow line wraps before "until".
        public var title: String
        /// "3 threads stopped", or "3 threads resume then" when the host resumes them all by itself at that one time.
        public var detail: String
        /// The reset the title names: the soonest still ahead among the threads that wait for room; nil when none is known or room is back.
        public var resetsAt: Int?
        /// The title says "about": the host's read of the reset is old or undated.
        public var about: Bool
        /// The accounts the threads stopped on.
        public var accounts: [String]
        /// Every thread stopped on it.
        public var ids: [String]
        /// The threads each press acts on; an empty list is a press not offered.
        public var resume: [String]
        public var fallback: [String]
        /// Some thread waits for him: the host resumes it no more, or never did. False when every one resumes by itself.
        public var needsHim: Bool

        public func ids(for press: Press) -> [String] {
            press == .resume ? resume : fallback
        }
    }

    /// A line he can press something for is Needs You's; Home says the others in one: "Fable is out until 3:10 PM, and
    /// 1 more".
    public static func homeLine(_ lines: [Line]) -> String? {
        let quiet = lines.filter { !$0.needsHim || ($0.resume.isEmpty && $0.fallback.isEmpty) }
        guard let first = quiet.first else { return nil }
        return quiet.count == 1 ? first.title : "\(first.title), and \(quiet.count - 1) more"
    }

    /// A thread a press moves, on the host that holds it; nil is the host the caller stands on (a master's own).
    public struct Target: Sendable, Hashable {
        public var environmentId: String?
        public var sessionId: String
        public var title: String

        public init(environmentId: String?, sessionId: String, title: String) {
            self.environmentId = environmentId
            self.sessionId = sessionId
            self.title = title
        }
    }

    /// A press's threads by host, the hosts in the order their first thread came: one `session.batch` a host
    /// (the desktop's `batchOver`).
    public static func byHost(_ targets: [Target]) -> [(environmentId: String?, targets: [Target])] {
        var order: [String?] = []
        var by: [String?: [Target]] = [:]
        for target in targets {
            if by[target.environmentId] == nil { order.append(target.environmentId) }
            by[target.environmentId, default: []].append(target)
        }
        return order.map { ($0, by[$0] ?? []) }
    }

    /// The host's action for a press (`session.batch`): it judges room again per thread, so a stale press is
    /// refused in words.
    public static func action(_ press: Press) -> Methods.SessionBatch.Params.Action {
        press == .fallback ? .continueAsFallback : .continueLimit
    }

    /// A press's outcome in the fleet's words (ThreadBatchToasts.tsx): "Resumed 3", "Resumed 2 as Opus".
    public static func outcome(_ press: Press, succeeded: Int) -> String {
        "Resumed \(succeeded)\(press == .fallback ? " as Opus" : "")"
    }

    /// Two times that name one reset (usageMeter.ts `sameReset`).
    public static func sameReset(_ a: Int?, _ b: Int?) -> Bool {
        guard let a, let b else { return false }
        return abs(a - b) < 60_000
    }

    /// A thread the strip counts: stopped on a usage limit, and not moving again. A thread a press has just
    /// continued keeps its failure until its first new row; `canContinue` is already false, and it has left.
    static func isLimitStop(_ s: LimitResume.Stopped) -> Bool {
        !s.archived && s.canContinue != false && s.failure?.limit != nil && LimitResume.stopWhy(s.failure) == .limit
    }

    static func threadsWord(_ n: Int) -> String { "\(n) \(n == 1 ? "thread" : "threads")" }

    /// "Fable is back", "5-hour usage is back", "Credits are back".
    static func backWords(_ name: String) -> String {
        "\(LimitResume.limitSubject(name)) \(name == "credits" ? "are" : "is") back"
    }

    /// One line per limit that has stopped threads, most threads first;
    /// empty when nothing is stopped, and then nothing shows. `clock` prints
    /// a time in the reader's zone. Resume all acts on the threads whose
    /// model has room now and that the host is not already resuming by
    /// itself; Resume as Opus on the Fable threads with no room while Opus
    /// 5.5 has some, as the host's own fallback does: never on a thread Fable
    /// can take.
    public static func lines(_ sessions: [LimitResume.Stopped], clock: (Int) -> String, now: Int) -> [Line] {
        let stopped = sessions.filter(isLimitStop)
        var byId: [String: LimitResume.Stopped] = [:]
        for s in stopped where byId[s.id] == nil { byId[s.id] = s }
        return LimitResume.stops(stopped).map { group in
            let stops = group.sessionIds.compactMap { byId[$0]?.failure }
            // A thread of a tree he paused is his Resume's, never a press's; it still counts on the line.
            func ids(_ keep: (Failure) -> Bool) -> [String] {
                zip(group.sessionIds, stops).filter { byId[$0.0]?.treeHasPaused != true && keep($0.1) }.map(\.0)
            }
            func reset(_ failure: Failure) -> Int? { failure.limit?.resetsAt.map { Int($0) } }
            let waiting = stops.filter { $0.limit?.room != true }
            let back = waiting.isEmpty
            // The soonest reset still ahead among the threads that wait: one with room keeps its last time, which says nothing now.
            let resetsAt = waiting.compactMap(reset).filter { $0 > now }.min()
            // The oldest read behind the time shown decides "about".
            let about = resetsAt != nil && waiting.filter { reset($0) == resetsAt }.contains { failure in
                guard let asOf = failure.limit?.asOf else { return true }
                return now - Int(asOf) > resetFreshMs
            }
            // "then" only when every waiting thread has that one reset: a later one would make it a promise not kept. And
            // only while the host will still be waiting then: its stamp says when it gives the stop up (`resume.until`;
            // an older host's stamp has none, and is taken at its word).
            let together = resetsAt.map { at in
                waiting.allSatisfy { sameReset(reset($0), at) && ($0.resume?.until.map { at <= Int($0) } ?? true) }
            } ?? false
            let needsHim = stops.contains { $0.resume?.state != .owed }
            let n = threadsWord(stops.count)
            let resume = stops.count == 1 ? "resumes" : "resume"
            let until = resetsAt.map { " until\u{00a0}\(about ? "about\u{00a0}" : "")\(clock($0))" } ?? ""
            return Line(
                key: "\(group.provider.rawValue):\(group.name)",
                provider: group.provider,
                name: group.name,
                title: back ? backWords(group.name) : "\(LimitResume.limitOutWords(group.name))\(until)",
                detail: needsHim ? "\(n) stopped" : back ? "\(n) resuming" : together ? "\(n) \(resume) then" : "\(n) \(resume) when it is back",
                resetsAt: resetsAt,
                about: about,
                accounts: group.accounts,
                ids: group.sessionIds,
                // A thread with room that the host still owes a resume is on its way already: no press for it, so a
                // line never says "resuming" over a button that asks him to.
                resume: ids { $0.limit?.room == true && $0.resume?.state != .owed },
                fallback: ids { $0.limit?.fallback == true && $0.limit?.room != true },
                needsHim: needsHim
            )
        }
    }

    /// The roots whose tree's every failed thread is a limit stop: the strip
    /// says them with their fix, so a list of failed threads leaves them out
    /// and nothing is said twice. A tree with any other failure stays that
    /// list's.
    public static func limitOnlyRoots(_ sessions: [LimitResume.Stopped], rootIdOf: ((String) -> String)? = nil) -> Set<String> {
        var byId: [String: LimitResume.Stopped] = [:]
        for s in sessions where byId[s.id] == nil { byId[s.id] = s }
        func rootOf(_ s: LimitResume.Stopped) -> String {
            if let rootIdOf { return rootIdOf(s.id) }
            var at = s
            // A parent the list does not hold ends the walk; so does a loop.
            var hops = 0
            while let parentId = at.parentId, hops < 64, let parent = byId[parentId] {
                at = parent
                hops += 1
            }
            return at.id
        }
        var limit = Set<String>()
        var other = Set<String>()
        for s in sessions where !s.archived && s.canContinue == true {
            if isLimitStop(s) { limit.insert(rootOf(s)) } else { other.insert(rootOf(s)) }
        }
        return limit.subtracting(other)
    }

    /// When a limit resets, as a line says it (the desktop's `resetClock`):
    /// "4:15 PM" inside today, "Thu 9:00 AM" within six days, "Nov 12, 9:00
    /// AM" from a week out, so a weekday never names today's. In the reader's
    /// own zone and clock; `calendar` carries the zone and locale a test fixes.
    public static func resetClock(_ ms: Int, now: Int, calendar: Calendar = .current) -> String {
        let date = Date(timeIntervalSince1970: Double(ms) / 1000)
        let today = Date(timeIntervalSince1970: Double(now) / 1000)
        func format(_ style: Date.FormatStyle) -> String {
            var style = style
            style.locale = calendar.locale ?? .current
            style.timeZone = calendar.timeZone
            style.calendar = calendar
            return date.formatted(style)
        }
        let time = format(.dateTime.hour().minute())
        if calendar.isDate(date, inSameDayAs: today) { return time }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: today), to: calendar.startOfDay(for: date)).day ?? 0
        return days >= 7 ? "\(format(.dateTime.month(.abbreviated).day())), \(time)" : "\(format(.dateTime.weekday(.abbreviated))) \(time)"
    }
}
