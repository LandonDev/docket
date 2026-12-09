import Foundation
import TempCodeContract

/// A running item's output as the phone's follow-the-tail page holds it
/// (`session.taskLog`, the desktop's Activity console): the newest of what
/// the host read, joined across asks by the offset each answer gives for the
/// next. The page shows text, so colour codes are taken out and a line a
/// tool redraws in place (a carriage return) reads as its last drawing, even
/// when the redraw comes in the next answer. Only
/// the newest `keep` characters are held, cut at a line's start. A file that
/// became another (a log removed and made again), a source that gave way
/// to another or an offset that went back starts the text over and is read
/// again from its start at once, the old text kept on screen until that
/// answer replaces it, as does a file written over in place (the host's
/// `seam`, the bytes before the place asked from, is not the last answer's
/// `mark`), and the host's fall back from a log to the item's
/// own output is followed from then on. Pure, so the page and its tests read one rule.
public struct TaskTail: Hashable, Sendable {
    /// The text to draw, its lines ended by "\n".
    public private(set) var text = ""
    /// What the next ask sends as `from`; nil before the first answer.
    public private(set) var next: Int?
    /// When the source last grew, as the host said; nil where it says none.
    public private(set) var lastAt: Int?
    /// The named log the text was read from, by its name, as the host said; nil for the item's own output.
    public private(set) var name: String?
    /// An answer to draw is in: false before the first, and again once the text starts over, while the read of the
    /// new source from its start is due, so the page says it is reading rather than that there is no output.
    public private(set) var read = false
    /// The host has no output of the item to read (yet).
    public private(set) var none = false
    /// The text held is the old source's: it stays on screen until the read of the new source answers and replaces it.
    public private(set) var stale = false
    /// The host read the item's own output in place of the log it opens first: every later ask is for that, so
    /// one offset never runs over two sources.
    public private(set) var own = false
    /// The file's identity, for a file source.
    private var file: String?
    /// The host's mark of the bytes before `next` in that file: a later answer's seam that differs says the file was
    /// written over in place.
    private var mark: String?
    /// The last answer ended on a bare carriage return: the line it ended is being drawn again, and the next answer's
    /// first words replace it (`plain` drops a return that ends its text).
    private var carriage = false

    /// How much of the output the page keeps, in characters.
    public static let keep = 60_000

    public init() {}

    /// The source the text held was read from.
    private var source: Methods.SessionTaskLog.Output.Source?

    /// One answer laid on what is held. An answer read from another source than the text held (the log became
    /// another file, the host's keep gave way to the transcript, the offset went back) is not laid on: its offset
    /// was the old source's, so it may be the new one's tail alone. The text starts over and the next ask reads the
    /// new source from its start, the old text kept on screen until that answer replaces it (`stale`). The host's fall
    /// back to the item's own output is already from its start, and is kept. An answer of nothing, once there is text,
    /// changes nothing: output a command printed stays on screen.
    public mutating func take(_ log: Methods.SessionTaskLog.Output) {
        if log.source == .none {
            if !read {
                none = true
                // The new source has nothing: the old text was another source's, and goes.
                if stale { text = "" }
            }
            stale = false
            read = true
            return
        }
        let fell = log.own == true && !own
        let moved = read && source != nil && !fell
            && ((log.file != nil && file != nil && log.file != file) || log.source != source || (next.map { log.next < $0 } ?? false)
                || (log.source == .file && log.seam != nil && mark != nil && log.seam != mark))
        read = true
        none = false
        source = log.source
        file = log.file
        if moved {
            next = nil
            mark = nil
            read = false
            stale = true
            return
        }
        // The name and the write time go with the text they date: the old text keeps its own until the new source's
        // read from its start answers and replaces it.
        name = log.name
        if let at = log.lastAt { lastAt = at }
        mark = log.source == .file ? log.mark : nil
        if fell || stale {
            own = own || fell
            text = ""
            stale = false
            carriage = false
        }
        next = log.next
        guard !log.data.isEmpty else { return }
        // Over the held text joined with the new: a line redrawn across two answers, or a colour code cut between
        // them, reads as one. The held text is plain already, so this changes nothing else.
        let raw = (carriage ? "\r" : "") + log.data
        carriage = raw.hasSuffix("\r")
        text = TaskTail.trimmed(TaskTail.plain(text + raw))
    }

    /// The host's state over the console, whether it holds text or not: nil while the host answers; "<host> isn't
    /// answering" while it is out of reach (`heard` false: the link is down, or a read got no answer); else the words of
    /// a read it refused.
    public static func hostLine(heard: Bool, refusal: String?, host: String) -> String? {
        if !heard { return "\(host) isn't answering" }
        return refusal
    }

    /// A named log shown as itself, over its text: "gate.log, written 3:40 PM" (a later run may have written it since
    /// the item ran); nil for the item's own output.
    public func sourceLine(now: Int) -> String? {
        guard let name else { return nil }
        guard let lastAt else { return name }
        return "\(name), written \(EtaWords.clockWords(lastAt, now: now))"
    }

    /// The lines under the sheet's title: the host's state alone while it does not answer (`hostLine`). The busy
    /// line's warning, in amber, is the item's own: where its time is of the log on screen (`from`, the line's
    /// `lastFrom`), the log's name goes before it ("gate.log, no output for 11m"), or nothing where the line's title
    /// names that file already (a wait on it, `watches`); where it is of another source, or of one not known (an
    /// older host), it stands alone over the log's own line (`sourceLine`: its name and its own write). Without a
    /// warning, the log's line, else the busy line's fact. Each first letter is a capital.
    public static func sheetLines(
        host: String?, name: String?, source: String?, fact: (text: String, warn: Bool)?, from: String?, watches: String?
    ) -> [(text: String, warn: Bool)] {
        if let host { return [(host, false)] }
        if let fact, fact.warn {
            guard let name, from == name || watches == name else {
                return [(capital(fact.text), true)] + (source.map { [($0, false)] } ?? [])
            }
            return [(watches == name ? capital(fact.text) : "\(name), \(fact.text)", true)]
        }
        if let source { return [(source, false)] }
        return fact.map { [(capital($0.text), false)] } ?? []
    }

    private static func capital(_ text: String) -> String { text.prefix(1).uppercased() + text.dropFirst() }

    /// What an empty console says: the host's state first (`hostLine`), so an outage is never "No output yet"; else
    /// that it is being read (the first read, or the read again from the start), or, after a good empty read with the
    /// host in reach, that there is none yet.
    public func emptyWords(heard: Bool, refusal: String?, host: String) -> String {
        if let line = Self.hostLine(heard: heard, refusal: refusal, host: host) { return line }
        return read ? "No output yet" : "Reading the output…"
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
