import Foundation
import TempCodeContract

/// A running item's output as the phone's follow-the-tail page holds it
/// (`session.taskLog`, the desktop's Activity console): the newest of what
/// the host read, joined across asks by the offset each answer gives for the
/// next. The page shows text, so colour codes are taken out and a line a
/// tool redraws in place (a carriage return) reads as its last drawing. Only
/// the newest `keep` characters are held, cut at a line's start. A file that
/// became another (a log removed and made again), a source that gave way
/// to another or an offset that went back starts the text over and is read
/// again from its start, and the host's fall back from a log to the item's
/// own output is followed from then on. Pure, so the page and its tests read one rule.
public struct TaskTail: Hashable, Sendable {
    /// The text to draw, its lines ended by "\n".
    public private(set) var text = ""
    /// What the next ask sends as `from`; nil before the first answer.
    public private(set) var next: Int?
    /// When the source last grew, as the host said; nil where it says none.
    public private(set) var lastAt: Int?
    /// The first answer is in.
    public private(set) var read = false
    /// The host has no output of the item to read (yet).
    public private(set) var none = false
    /// The host read the item's own output in place of the log it opens first: every later ask is for that, so
    /// one offset never runs over two sources.
    public private(set) var own = false
    /// The file's identity, for a file source.
    private var file: String?

    /// How much of the output the page keeps, in characters.
    public static let keep = 60_000

    public init() {}

    /// The source the text held was read from.
    private var source: Methods.SessionTaskLog.Output.Source?

    /// One answer laid on what is held. An answer read from another source than the text held (the log became
    /// another file, the host's keep gave way to the transcript, the offset went back) is not laid on: its offset
    /// was the old source's, so it may be the new one's tail alone. The text starts over and the next ask reads the
    /// new source from its start. The host's fall back to the item's own output is already from its start, and is
    /// kept. An answer of nothing, once there is text, changes nothing: output a command printed stays on screen.
    public mutating func take(_ log: Methods.SessionTaskLog.Output) {
        if log.source == .none {
            if !read { none = true }
            read = true
            return
        }
        let fell = log.own == true && !own
        let moved = read && source != nil && !fell
            && ((log.file != nil && file != nil && log.file != file) || log.source != source || (next.map { log.next < $0 } ?? false))
        read = true
        none = false
        source = log.source
        file = log.file
        if let at = log.lastAt { lastAt = at }
        if moved {
            text = ""
            next = nil
            return
        }
        if fell {
            own = true
            text = ""
        }
        next = log.next
        guard !log.data.isEmpty else { return }
        text = TaskTail.trimmed(text + TaskTail.plain(log.data))
    }

    /// Output as text a person reads: colour and cursor codes out, "\r\n" one line end, and a line redrawn in
    /// place (a bare carriage return) kept as its last drawing.
    static func plain(_ raw: String) -> String {
        // The escape itself is in the pattern as a character: a regex has no `\u{…}` of Swift's.
        var out = raw.replacingOccurrences(of: "\u{1B}\\[[0-9;?]*[ -/]*[@-~]", with: "", options: .regularExpression)
        out = out.replacingOccurrences(of: "\r\n", with: "\n")
        guard out.contains("\r") else { return out }
        return out.split(separator: "\n", omittingEmptySubsequences: false)
            .map { line in line.split(separator: "\r", omittingEmptySubsequences: true).last.map(String.init) ?? "" }
            .joined(separator: "\n")
    }

    /// The newest `keep` characters, from the start of a line.
    static func trimmed(_ text: String) -> String {
        guard text.count > keep else { return text }
        let tail = text.suffix(keep)
        guard let cut = tail.firstIndex(of: "\n") else { return String(tail) }
        return String(tail[tail.index(after: cut)...])
    }
}
