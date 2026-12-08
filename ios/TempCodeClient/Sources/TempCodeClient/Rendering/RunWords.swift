import Foundation
import TempCodeContract

/// What a busy thread runs, in the words a person reads at a glance
/// (docs/agents/background-work-and-watching.md "The words"). The twin of
/// the desktop's src/shared/runWords.ts, the parts a client draws from,
/// word for word. The host composes a busy thread's line
/// (`SessionMeta.busyWith.line`); no client composes one of its own, and
/// none says "Watching". Times are epoch milliseconds.
public enum RunWords {
    public typealias Life = SessionMeta.Background.Task.Life
    public typealias Outcome = SessionMeta.Background.Ended.Outcome

    /// Output this young is "just now": longer than the minute the wire holds a last-output time for while a command
    /// prints without a stop, so such a command never reads "1m ago" between two refreshes.
    public static let freshMs = 90_000

    /// Whole minutes, as an Activity row counts: `minutes(30_000)` is "<1m", `minutes(125 * 60_000)` is "2h 5m".
    static func minutes(_ ms: Int) -> String {
        let m = max(0, ms) / 60_000
        if m < 1 { return "<1m" }
        if m < 60 { return "\(m)m" }
        let h = m / 60
        return m % 60 != 0 ? "\(h)h \(m % 60)m" : "\(h)h"
    }

    /// The age after a busy line: seconds for the first minute, whole minutes after (a second hand on a long wait is
    /// motion that says nothing). `lineAge(ms: 42_000)` is "42s", `lineAge(ms: 22 * 60_000 + 5_000)` is "22m".
    public static func lineAge(ms: Int) -> String {
        guard ms < 60_000 else { return minutes(ms) }
        let s = Int((Double(max(0, ms)) / 1000).rounded())
        return s < 60 ? "\(s)s" : "1m"
    }

    /// A busy line's lead and the rest. The lead's weight parts it, so its comma goes; a line with no lead of ours has
    /// none. `lead(of: "Landing, behind 2 in the queue")` is ("Landing", "behind 2 in the queue");
    /// `lead(of: "Blocked, A errored")` is (nil, "Blocked, A errored").
    public static func lead(of line: String?) -> (lead: String?, about: String) {
        let text = (line ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let match = text.prefixMatch(of: #/(Not started:?|[A-Z][a-z]+ing(?: on)?)(?=,?\s|$)/#) else { return (nil, text) }
        let lead = String(match.1)
        var about = Substring(text.dropFirst(lead.count))
        if let gap = about.prefixMatch(of: #/,?\s+/#) { about = about[gap.range.upperBound...] }
        return (lead, String(about))
    }

    /// The quiet fact as the status line adds it after the age, in amber, or nil while not quiet:
    /// `quietWords(Life(lastOutputAt: 0, quietSince: 0), now: 11 * 60_000)` is "no output for 11m".
    public static func quietWords(_ life: Life?, now: Int) -> String? {
        guard let quiet = life?.quietSince else { return nil }
        return life?.lastOutputAt == nil ? "no output in \(minutes(now - quiet))" : "no output for \(minutes(now - quiet))"
    }

    /// One fact about an item's life, for the line under its name: "Not started", "No output for 11m" (quiet), "Last
    /// output just now", "Last output 4m ago", "Watches gate.log" (a waiter whose file has not grown yet), "No output
    /// yet"; nil when there is nothing true to say (the host sees no file of its output: it sends no life at all).
    /// `lifeWords(Life(lastOutputAt: 0), now: 4 * 60_000 + 30_000)` is "Last output 4m ago".
    public static func lifeWords(_ life: Life?, now: Int) -> String? {
        guard let life else { return nil }
        if life.notStarted == true { return "Not started" }
        // A wait prints nothing of its own: its sign of life is the file it watches.
        if let watches = life.watches, !watches.isEmpty {
            if let quiet = life.quietSince { return "\(watches) not written for \(minutes(now - quiet))" }
            guard let last = life.lastOutputAt else { return "Watches \(watches)" }
            let ago = now - last
            return ago < freshMs ? "\(watches) written just now" : "\(watches) written \(minutes(ago)) ago"
        }
        if let quiet = life.quietSince {
            return life.lastOutputAt == nil ? "No output in \(minutes(now - quiet))" : "No output for \(minutes(now - quiet))"
        }
        if let last = life.lastOutputAt {
            let ago = now - last
            return ago < freshMs ? "Last output just now" : "Last output \(minutes(ago)) ago"
        }
        return "No output yet"
    }

    /// How an item ended, for its row: `endedWords(.failed, endedAt: 0, now: 20_000)` is "Failed just now",
    /// `endedWords(.stopped, endedAt: 0, now: 65 * 60_000)` is "Stopped 1h 5m ago". An outcome this build does not know
    /// reads "Finished".
    public static func endedWords(_ outcome: Outcome, endedAt: Int, now: Int) -> String {
        let word = outcome == .failed ? "Failed" : outcome == .stopped ? "Stopped" : "Finished"
        let ago = now - endedAt
        return ago < freshMs ? "\(word) just now" : "\(word) \(minutes(ago)) ago"
    }

    /// The one fact a thread's line says after its age, and whether it is the alarm.
    public struct LineFact: Hashable, Sendable {
        public let text: String
        /// Quiet past what is normal: the one amber thing on the line.
        public let warn: Bool

        public init(text: String, warn: Bool) {
            self.text = text
            self.warn = warn
        }
    }

    /// What a thread's line says after the age of the thing it names: whether it is alive, in one fact. Quiet past what
    /// is normal, in amber ("no output for 11m"; a wait's file "not written for 11m"). Else, with output in the last
    /// minute and a half, the count its tool printed ("428 of 1471") or "last output just now"; with older output, when
    /// ("last output 4m ago", a wait's "written 4m ago"). Nil when the host has seen no output of it (a wait on agents,
    /// a landing, a command whose file it cannot see), and for one that never started, whose lead says so.
    /// `lineFact(BusyWith(line: "Running x", lastOutputAt: 0), now: 6 * 60_000)` is "last output 6m ago", not a warning.
    /// Nil while the thread's host is not heard (`heard` false): what it printed since is not known, and a quiet that
    /// counts up from the last word heard would read as a stuck thread.
    public static func lineFact(_ busy: SessionMeta.BusyWith?, now: Int, heard: Bool = true) -> LineFact? {
        guard heard, let busy, busy.notStarted != true, now > 0 else { return nil }
        let watches = busy.watches.map { !$0.isEmpty } ?? false
        if let quiet = busy.quietSince {
            let span = minutes(now - quiet)
            if watches { return LineFact(text: "not written for \(span)", warn: true) }
            return LineFact(text: busy.neverPrinted == true ? "no output in \(span)" : "no output for \(span)", warn: true)
        }
        guard let last = busy.lastOutputAt else { return nil }
        let ago = now - last
        if ago < freshMs {
            // A wait's sign of life is the file it watches: the count in that file is another command's, not its own.
            if watches { return LineFact(text: "written just now", warn: false) }
            if let count = busy.count { return LineFact(text: "\(count.done) of \(count.total)", warn: false) }
            return LineFact(text: "last output just now", warn: false)
        }
        return LineFact(text: watches ? "written \(minutes(ago)) ago" : "last output \(minutes(ago)) ago", warn: false)
    }

    /// A watching thread's line from a host that sends only what it waits on: "Waiting on" in front, unless it is a
    /// sentence of its own (a master's "Blocked, A errored", "Gate running since 14:02") or already has a lead.
    /// `olderWatchLine("3 subagents")` is "Waiting on 3 subagents"; `olderWatchLine(nil)` is "Waiting on background work".
    public static func olderWatchLine(_ subject: String?) -> String {
        let text = (subject ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return "Waiting on background work" }
        let sentence = text.contains(#/^Blocked\b|\brunning\b/#.wordBoundaryKind(.simple))
        return sentence || lead(of: text).lead != nil ? text : "Waiting on \(text)"
    }
}
