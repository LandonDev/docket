import Foundation
import TempCodeContract

// What the master is doing this moment, from the host's own record of it
// (its `busyWith`, its activity), for the line under its status in the
// board's head (the desktop's surfaces/threads/master/liveLine.ts): what it
// runs or waits on, the tool in hand, else "Idle since 3:40 PM". The master
// writes the why in its status; the host fills the minutes between. Never a
// path, a command or an id. Pure, so the head and its tests read one rule.
public enum MasterLiveLine {
    /// How long a live line stays once drawn, so a tool call of a moment never flashes past him.
    public static let hold: Duration = .milliseconds(2_500)

    /// The object a verb takes when the name after it is a path, a command or an id.
    private static let plainObjects = ["Reading": "a file", "Editing": "a file", "Running": "a command", "Waiting": "on a thread", "Searching": ""]

    /// A word that is a path, a command's flag or setting, a file name or an id.
    private static let namesAThing = #"(?i)[/\\~`$|<>]|^-|=|\.[a-z0-9]{1,5}$|^[0-9a-f]{8,}$|^[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*\d"#
    /// A report the master reads: a hand-off, report or findings file, said as what it is.
    private static let report = #"(?i)(handoff|hand-off|report|findings)[^/\\]*\.md$"#

    private static func matches(_ text: String, _ pattern: String) -> Bool { text.range(of: pattern, options: .regularExpression) != nil }

    /// The host's line said without a path, command or id.
    public static func plain(_ line: String) -> String {
        let words = line.split(whereSeparator: \.isWhitespace).map(String.init)
        guard let verb = words.first else { return "" }
        let rest = words.dropFirst()
        if verb == "Reading", rest.count == 1, let about = rest.first, matches(about, report) { return "Reading a report" }
        let trailing: Set<Character> = [",", ".", ";", ":"]
        // One word after Running is the command itself.
        let named = rest.contains { word in matches(word.last.map(trailing.contains) == true ? String(word.dropLast()) : word, namesAThing) } || (verb == "Running" && rest.count == 1)
        guard named else { return words.joined(separator: " ") }
        guard let object = plainObjects[verb] else { return StatusWord.working }
        return object.isEmpty ? verb : "\(verb) \(object)"
    }

    /// Whether a master in this state has a live line at all: a stopped or failed one has none, and the head keeps no
    /// room for it. One that has keeps the room while its line repeats the status, so the head never jumps.
    public static func lives(on status: SessionStatus) -> Bool {
        [.running, .starting, .watching, .waiting, .paused, .idle, .done].contains(status)
    }

    /// Words too small to tell two sentences apart.
    private static let small: Set<String> = ["a", "an", "the", "on", "of", "to", "in", "for", "and", "its", "it", "is"]

    private static func words(of text: String) -> [String] {
        text.lowercased().split { !($0.isASCII && ($0.isLetter || $0.isNumber)) }.map(String.init).filter { !small.contains($0) }
    }

    /// The live line at `now`; `said` is the master's newest status. The line stays away while the status already holds
    /// every word of it ("Waiting on Phone fix" under "Waiting on the phone fix; the slow load is next.").
    public static func line(_ meta: SessionMeta, said: String?, now: Int, calendar: Calendar = .current) -> String? {
        guard let line = lineOf(meta, now: now, calendar: calendar) else { return nil }
        let status = Set(words(of: said ?? ""))
        let own = words(of: line)
        return !own.isEmpty && own.allSatisfy(status.contains) ? nil : line
    }

    private static func lineOf(_ meta: SessionMeta, now: Int, calendar: Calendar) -> String? {
        switch meta.status {
        case .running, .starting, .watching:
            let host = [meta.busyWith?.line, meta.statusDetail, meta.activity].compactMap { $0 }.first { !$0.isEmpty } ?? (meta.status == .watching ? "Watching its threads" : "Thinking")
            let words = plain(host)
            return words.isEmpty ? nil : words
        case .waiting: return "Waiting for your answer"
        case .paused: return StatusWord.paused
        case .idle, .done:
            let at = meta.lastEventAt ?? meta.updatedAt
            let date = Date(timeIntervalSince1970: Double(at) / 1000)
            let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: Date(timeIntervalSince1970: Double(now) / 1000))).day ?? 0
            return "Idle since \(days == 1 ? "yesterday" : MasterBoard.landedWhen(at, now: now, calendar: calendar))"
        default: return nil
        }
    }
}
