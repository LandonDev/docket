import Foundation
import TempCodeContract

/// What a thread's running things say (the desktop's src/shared/runningWords.ts, case for case), so both apps
/// read the same: one detail line for a thing that runs, one line for a thing that ended, and the words a Stop
/// asks with. Pure, in the host's clock milliseconds.
public enum RunningWords {
    /// How long a thing has been up: "<1m", "42m", "3h", "2d".
    public static func up(since: Double, now: Double) -> String {
        let minutes = Int(max(0, now - since) / 60_000)
        if minutes < 1 { return "<1m" }
        if minutes < 60 { return "\(minutes)m" }
        if minutes < 48 * 60 { return "\(minutes / 60)h" }
        return "\(minutes / (24 * 60))d"
    }

    /// Where or what it is, then how long it has been up: "localhost:5173, 42m", "bun run build, 3m", "2 pages, 12m".
    /// A part that only repeats the name is left out; an ended thing says no age.
    public static func detail(_ thing: RunningThing, now: Double) -> String {
        let detail = thing.detail
        var parts: [String] = []
        if let port = detail.port { parts.append("localhost:\(port)") }
        if let what = detail.what ?? (detail.port == nil ? detail.head : nil), !what.isEmpty, what.lowercased() != thing.name.lowercased() {
            parts.append(what)
        } else if parts.isEmpty, let said = thing.said, !said.isEmpty, thing.callSure != false {
            // A wait or a search says what it is for in the model's words for the call; never a guessed tie's.
            parts.append(said)
        }
        if let of = detail.of { parts.append(of) }
        if let pages = detail.pages, pages > 0 { parts.append(count(pages, "page")) }
        if let helpers = detail.helpers, helpers > 0 { parts.append(count(helpers, "MCP server")) }
        if thing.state != .ended, thing.kind != .agent { parts.append(up(since: thing.since, now: now)) }
        return parts.joined(separator: ", ")
    }

    /// An ended thing's line, when it ended and why: "Ended 2m ago: port 5173 is taken by Vite dev server in Lodge
    /// booking", "Failed 2m ago" where no reason is known. Empty for one that runs.
    public static func ended(_ thing: RunningThing, now: Double) -> String {
        guard let ended = thing.ended else { return "" }
        let span = up(since: ended.at, now: now)
        let ago = span == "<1m" ? "just now" : "\(span) ago"
        if let reason = ended.reason {
            switch reason.kind {
            case .lostParent: return "Swept \(ago): it lost its parent"
            case .memoryCap: return "Stopped by the host \(ago): over the memory cap for one command"
            default: if let why = why(reason) { return "Ended \(ago): \(why)" }
            }
        }
        let how = switch ended.how {
        case .finished: "Finished"
        case .failed: "Failed"
        case .stopped: "Stopped"
        case .swept: "Swept"
        case .capped: "Stopped by the host"
        case .gone, .unknown: "Ended"
        }
        return "\(how) \(ago)"
    }

    /// A reason's words inside a line; nil for one this build does not know.
    private static func why(_ reason: RunningThing.Ended.Reason) -> String? {
        switch reason.kind {
        case .portTaken:
            let port = reason.port.map { "port \($0)" } ?? "its port"
            return reason.heldBy.map { "\(port) is taken by \($0.name) in \($0.threadTitle)" } ?? "\(port) is taken"
        case .outOfMemory: return "ran out of memory"
        case .diskFull: return "the disk is full"
        case .notFound: return "a command it needs was not found"
        case .signal: return reason.signal.map { "killed by \($0)" } ?? "killed"
        case .lostParent, .memoryCap, .unknown: return nil
        }
    }

    /// The line under a thing's name: why it ended, that it is stopping, else its detail.
    public static func under(_ thing: RunningThing, now: Double) -> String {
        switch thing.state {
        case .ended: ended(thing, now: now)
        case .stopping: "Stopping"
        case .running, .unknown: detail(thing, now: now)
        }
    }

    /// What a Stop ends, as the question says it: "Stop Vite dev server on Studio?", then its detail and processes.
    public static func stopAsk(_ thing: RunningThing, host: String, now: Double) -> (title: String, body: String) {
        let ends = thing.processes == 1 ? "Its process ends now." : "Its \(thing.processes) processes end now."
        let detail = detail(thing, now: now)
        return ("Stop \(thing.name) on \(host)?", detail.isEmpty ? ends : "\(detail). \(ends)")
    }

    private static func count(_ n: Int, _ one: String) -> String { "\(n) \(one)\(n == 1 ? "" : "s")" }
}
