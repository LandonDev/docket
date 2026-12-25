import Foundation
import TempCodeContract

// Send to thread… and Report to Docket (docs/agents/send-to-thread.md): the
// message as the receiving thread stores it read back (src/shared/forward.ts),
// who a message may go to, what goes on the wire and the words after it
// (src/renderer/src/lib/forward.ts).

/// A stored message sent on from another thread, read back (`parseForward`).
public struct Forwarded: Sendable, Hashable {
    public enum Wrote: String, Sendable, Hashable {
        case person, thread, unknown
    }

    public struct From: Sendable, Hashable {
        /// The thread the message came from, by name.
        public var title: String
        public var wrote: Wrote
        /// The message, where the receiver may read that thread: `threadId` is what `app_read_thread` takes.
        public var ref: Ref?
        /// The computer that thread is on, when it is not the receiver's.
        public var host: String?

        public init(title: String, wrote: Wrote, ref: Ref? = nil, host: String? = nil) {
            self.title = title
            self.wrote = wrote
            self.ref = ref
            self.host = host
        }
    }

    public struct Ref: Sendable, Hashable {
        public var threadId: String
        public var seq: Int

        public init(threadId: String, seq: Int) {
            self.threadId = threadId
            self.seq = seq
        }
    }

    /// His own line; "" when he added none.
    public var words: String
    public var quote: String
    public var from: From
    public var report: Bool
    /// Where the quote came from when it is a Work thread's words.
    public var material: String?

    public init(words: String, quote: String, from: From, report: Bool, material: String? = nil) {
        self.words = words
        self.quote = quote
        self.from = from
        self.report = report
        self.material = material
    }

    /// The excerpt drops blank lines at its edges, while a copy keeps the stored quote.
    public var excerpt: String { quote.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Long previews save the blank paragraph separators for the expanded quote.
    public var collapsedExcerpt: String {
        let text = excerpt
        guard text.count > 200 || text.filter(\.isNewline).count >= Self.excerptLines else { return text }
        return text.split(whereSeparator: \.isNewline)
            .filter { !$0.allSatisfy(\.isWhitespace) }
            .joined(separator: "\n")
    }

    public static let excerptLines = 4

    /// The quote's control follows the rendered layout and can still close an expanded quote.
    public static func quoteControl(expanded: Bool, truncated: Bool) -> (title: String, accessibilityLabel: String)? {
        if expanded { return ("Show less", "Show less of the quote") }
        if truncated { return ("Show more", "Show more of the quote") }
        return nil
    }

    /// The muted line over the quote: "From" or "Reported from".
    public var lead: String { report ? "Reported from" : "From" }

    /// As plain words, for a copy and for sending it on again: his line, where it came from, the message; never the
    /// block's tags, its reference or the notes under it (`forwardedPlain`).
    public var plain: String {
        [words, "From \"\(from.title)\":", quote].filter { !$0.isEmpty }.joined(separator: "\n\n")
    }
}

public enum ForwardText {
    static let tag = "forwarded-message"
    /// The tags that bound a message as a harness reads it: this block, a steer's and a question's wrappers, and those a
    /// master's, a parent's or another thread's message goes in (the desktop's shared/forward.ts BOUNDS).
    private static let bounds = "\(tag)|user-steer|user-question|master-message|parent-message|batch-thread-message|thread-message"
    // `$` in the desktop's pattern is the end of the text (no `m` flag): `\z` here.
    private static let block = try! NSRegularExpression(pattern: "(?:^|\\n)<\(tag) ([^>\\n]*)>\\n([\\s\\S]*?)\\n</\(tag)>(?:\\n[^\\n]*)?\\z")
    private static let sealedTag = try! NSRegularExpression(pattern: "&lt;(/?(?:\(bounds)))")

    private static func unsealed(_ text: String) -> String {
        sealedTag.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: "<$1")
    }

    /// A stored message read back; nil for a message that is not a forward.
    public static func parse(_ text: String) -> Forwarded? {
        // A cheap look first: nearly every message holds no block.
        guard text.contains("</\(tag)>"),
              let m = block.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
              let whole = Range(m.range, in: text),
              let attrsRange = Range(m.range(at: 1), in: text),
              let quoteRange = Range(m.range(at: 2), in: text)
        else { return nil }
        let attrs = String(text[attrsRange])
        func value(_ name: String) -> String? {
            guard let re = try? NSRegularExpression(pattern: "(?:^| )\(name)=\"([^\"]*)\""),
                  let found = re.firstMatch(in: attrs, range: NSRange(attrs.startIndex..., in: attrs)),
                  let range = Range(found.range(at: 1), in: attrs)
            else { return nil }
            return String(attrs[range])
        }
        guard let title = value("from") else { return nil }
        let wrote: Forwarded.Wrote = value("wrote") == "person" ? .person : value("wrote") == "unknown" ? .unknown : .thread
        var ref: Forwarded.Ref?
        if let threadId = value("thread"), !threadId.isEmpty, let seq = value("seq").flatMap(Int.init), seq >= 0 {
            ref = Forwarded.Ref(threadId: threadId, seq: seq)
        }
        let host = value("host").flatMap { $0.isEmpty ? nil : $0 }
        let material = value("material").flatMap { $0.isEmpty ? nil : $0 }
        return Forwarded(
            words: unsealed(String(text[..<whole.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)),
            quote: unsealed(String(text[quoteRange])),
            from: Forwarded.From(title: title, wrote: wrote, ref: ref, host: host),
            report: " \(attrs)".hasSuffix(" report"),
            // From the block's own tag, which the host writes: a quote cannot.
            material: material
        )
    }

    /// A stored message as plain words: a forward by `Forwarded.plain`, any other as it is (`forwardPlain`).
    public static func plain(_ text: String) -> String {
        parse(text)?.plain ?? text
    }
}

// MARK: - who a message may go to

/// A thread anywhere the phone reaches: its host and its id.
public struct ThreadRef: Hashable, Sendable {
    public var environmentId: String
    public var sessionId: String

    public init(environmentId: String, sessionId: String) {
        self.environmentId = environmentId
        self.sessionId = sessionId
    }
}

/// One row of the picker: a thread and where it is.
public struct ForwardRow: Hashable, Sendable, Identifiable {
    public var ref: ThreadRef
    public var meta: SessionMeta
    public var id: ThreadRef { ref }

    public var kind: ThreadChoices.Pick {
        // A thread already pinned as a master can have any type.
        meta.isMaster == true ? ThreadChoices.master : ThreadChoices.Pick(type: meta.threadType ?? .chat)
    }

    public init(ref: ThreadRef, meta: SessionMeta) {
        self.ref = ref
        self.meta = meta
    }
}

/// The message that goes: its thread, its row in that thread's log when the phone knows it, its words and who wrote
/// it there (nil: not recorded). `whole`: a whole reply of several rows (a closing line's), `seq` its last.
public struct ForwardSource: Hashable, Sendable {
    public var thread: ThreadRef
    public var seq: Int?
    public var text: String
    public var wrote: Forwarded.Wrote?
    public var whole: Bool
    /// The row's own forward mark (`UserTurn.forward`): carried with its words to another computer, so text of his
    /// shaped like a forward stays his words there too.
    public var forward: Bool?

    public init(thread: ThreadRef, seq: Int?, text: String, wrote: Forwarded.Wrote?, whole: Bool = false, forward: Bool? = nil) {
        self.thread = thread
        self.seq = seq
        self.text = text
        self.wrote = wrote
        self.whole = whole
        self.forward = forward
    }

    /// The row's stamp as the source's writer (`Block.wroteBy`): the owner, or a key that may approve, is his.
    public static func wrote(_ by: UserTextEvent.By?) -> Forwarded.Wrote? {
        switch by {
        case nil: nil
        case .owner: .person
        case .key(let key): key.owner ? .person : .thread
        default: .thread
        }
    }
}

public enum ForwardTargets {
    /// The report setup instruction applies while choosing a master. Otherwise the bar names the action.
    public static func sheetTitle(report: Bool, pickingReportMaster: Bool) -> String {
        if pickingReportMaster { return "Pick a master for reports" }
        return report ? "Report to thread" : "Send to thread"
    }

    /// How many threads the list holds past the masters: the newest, and a search reaches the rest.
    public static let threadsShown = 40

    /// A thread a message may go to: a root thread, not archived, not the message's own.
    static func takes(_ meta: SessionMeta, _ ref: ThreadRef, source: ThreadRef?) -> Bool {
        !meta.archived && meta.parentId == nil && ref != source
    }

    /// The masters first, newest first, then the other threads, newest first; any project, any computer. Taken once,
    /// as the sheet opens, so a busy thread's pushes move no row under his finger (`forwardOrder`).
    public static func order(_ hosts: [(environmentId: String, metas: [SessionMeta])], source: ThreadRef?) -> [ThreadRef] {
        let rows = hosts.flatMap { host in
            host.metas.compactMap { meta -> ForwardRow? in
                let ref = ThreadRef(environmentId: host.environmentId, sessionId: meta.id)
                return takes(meta, ref, source: source) ? ForwardRow(ref: ref, meta: meta) : nil
            }
        }
        .sorted { a, b in
            if a.meta.updatedAt != b.meta.updatedAt { return a.meta.updatedAt > b.meta.updatedAt }
            if a.meta.id != b.meta.id { return a.meta.id < b.meta.id }
            return a.ref.environmentId < b.ref.environmentId
        }
        return (rows.filter { $0.meta.isMaster == true } + rows.filter { $0.meta.isMaster != true }).map(\.ref)
    }

    /// The rows in `order` as they stand now, narrowed to the titles that hold every word of `query`. `mastersOnly`:
    /// the masters alone (the pick of the one that takes reports) (`forwardRows`).
    public static func rows(_ order: [ThreadRef], source: ThreadRef?, query: String, mastersOnly: Bool = false, meta: (ThreadRef) -> SessionMeta?) -> (masters: [ForwardRow], threads: [ForwardRow]) {
        let words = query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        let kept = order.compactMap { ref -> ForwardRow? in
            guard let meta = meta(ref), takes(meta, ref, source: source) else { return nil }
            let title = meta.title.lowercased()
            return words.allSatisfy(title.contains) ? ForwardRow(ref: ref, meta: meta) : nil
        }
        let others = mastersOnly ? [] : kept.filter { $0.meta.isMaster != true }
        return (kept.filter { $0.meta.isMaster == true }, Array(others.prefix(threadsShown)))
    }

    /// Where a thread lives, by name: its project (else its workspace), then its computer when that is not the
    /// message's: "temp-code, on the box" (`whereOf`, `threadPlace`).
    public static func place(_ project: String?, host: String?) -> String {
        [project, host.map { "on \(nameInLine($0))" }].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: ", ")
    }

    /// The step 1 note where no row stands.
    public static func none(query: String, keeps: Bool) -> String {
        if !query.trimmingCharacters(in: .whitespaces).isEmpty { return keeps ? "No master matches" : "No thread matches" }
        return keeps ? "No master yet" : "No other thread to send to"
    }

    /// The master that takes reports: the pick kept on the global defaults (`reportTo`) while the phone knows that
    /// thread and it is a master, not archived (`reportTarget`). Nil: the next report asks.
    public static func reportTarget(_ to: ThreadDefaults.ReportTo?, meta: (ThreadRef) -> SessionMeta?) -> ThreadRef? {
        guard let to else { return nil }
        let ref = ThreadRef(environmentId: to.environmentId, sessionId: to.sessionId)
        guard let found = meta(ref), found.isMaster == true, !found.archived else { return nil }
        return ref
    }

    /// At Send, whether a report still goes where the sheet points: one to the kept master (Settings' pick, or the one
    /// just picked to keep) goes only while that thread is still a master, not archived; one unpinned, archived or
    /// gone since reads as none picked, and the sheet asks again. A one-off pick (a report from inside the kept master)
    /// goes as picked.
    public static func reportGoes(toKept: Bool, meta: SessionMeta?) -> Bool {
        guard toKept else { return true }
        guard let meta else { return false }
        return meta.isMaster == true && !meta.archived
    }

    /// `pick` kept as the master reports go to, laid on the set as it stands (`saveReportTarget`).
    public static func keeping(_ pick: ThreadRef, on set: ThreadDefaults) -> ThreadDefaults {
        ThreadDefaults(provider: set.provider, model: set.model, reasoning: set.reasoning, permission: set.permission, startOn: set.startOn,
                       reportTo: ThreadDefaults.ReportTo(environmentId: pick.environmentId, sessionId: pick.sessionId))
    }
}

// MARK: - the send

public enum ForwardSend {
    /// Why a message did not go to a thread whose computer does not yet take one.
    public static let needsUpdate = "Couldn't send. Its computer needs an update first."
    public static let gone = "Couldn't send. That thread is gone."

    /// What `session.forward` carries to the receiving thread's host, or why nothing goes. A message of a thread on
    /// the same host goes by its row, which the host reads itself; one from another host, a whole reply, or a row the
    /// phone cannot name goes with its words (`forwardMessage`). `features`: the target host's hello, nil before one.
    public static func params(target: ThreadRef, targetMeta: SessionMeta?, features: [String]?, source: ForwardSource, sourceMeta: SessionMeta?, words: String, report: Bool) -> Result<Methods.SessionForward.Params, ForwardRefusal> {
        guard let targetMeta, !targetMeta.archived else { return .failure(ForwardRefusal(gone)) }
        if let features, !features.contains("forward") { return .failure(ForwardRefusal(needsUpdate)) }
        let far = source.thread.environmentId != target.environmentId
        let carriesText = far || source.seq == nil || source.whole
        let from = Methods.SessionForward.Params.From(
            sessionId: source.thread.sessionId,
            seq: source.seq,
            environmentId: far ? source.thread.environmentId : nil,
            text: carriesText ? source.text : nil,
            title: far ? (sourceMeta?.title ?? "") : nil,
            wrote: carriesText ? source.wrote.flatMap(wire) : nil,
            work: far ? sourceMeta?.scope == .work : nil,
            forward: carriesText ? source.forward : nil
        )
        return .success(Methods.SessionForward.Params(sessionId: target.sessionId, words: words.trimmingCharacters(in: .whitespacesAndNewlines), from: from, report: report ? true : nil))
    }

    private static func wire(_ wrote: Forwarded.Wrote) -> Methods.SessionForward.Params.From.Wrote? {
        switch wrote {
        case .person: .person
        case .thread: .thread
        case .unknown: nil
        }
    }

    /// "Sent to TempCode Core", "Reported to TempCode Core"; where the host queued it, why it waits: a paused thread
    /// until he continues it, a busy one (a compaction ahead of it) until its turn ends (`forwardedWords`, `queuedWords`).
    public static func sentWords(_ kind: Methods.SessionForward.Output.Kind, title: String, report: Bool, paused: Bool = false) -> String {
        if kind == .queued { return "\(title): \(paused ? "Queued until it continues" : "Queued for its next turn")" }
        return "\(report ? "Reported" : "Sent") to \(title)"
    }

    /// A send whose answer never came: it may be there, so he is sent to look, never to send again.
    public static func unconfirmedWords(title: String, report: Bool) -> String {
        "Couldn't confirm the \(report ? "report" : "send") to \(title.isEmpty ? "Untitled" : title). Open it to check."
    }

    /// Why a message did not go, worded once, never the host's raw line (`steerFailureWords(error, false)`).
    public static func failureWords(_ raw: String) -> String {
        let verb = "Couldn't send"
        func matches(_ pattern: String) -> Bool { raw.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil }
        if matches("not connected|connection closed|socket closed|^closed\\.?$|did not answer|timed out|no answer") { return "\(verb). Its computer isn't answering." }
        if matches("^forbidden\\b|not allowed|may not|permission") { return "\(verb). This computer may not message it." }
        if matches("not running|no live harness|no (active |running )?turn|already (ended|finished|stopped)|has ended|unknown (session|thread)|no such (session|thread)|not found") { return "\(verb). This agent is gone." }
        return "\(verb). Try again."
    }
}

/// A press that may have done its work: the request left and no answer came (`TransportError.mayHaveReached`). A
/// forward, or an order to a master, that throws it is never offered again as if nothing went.
public struct Unconfirmed: Error, Hashable, Sendable {
    public init() {}
}

/// One press of Send (or Report) in Send to thread…, kept with the thread, title and words it went with, so whatever
/// the sheet does after, what it says of the send is of that one. Pending: the sheet holds its target and line and
/// cannot be swiped away. Taken: the sheet goes. Refused: the press is free again (`nil`). Unconfirmed: spent, its
/// warning and Open are of the thread it went to, never one picked since.
public struct ForwardPress: Hashable, Sendable {
    public enum State: Hashable, Sendable {
        case pending
        case unconfirmed
    }

    public let target: ThreadRef
    public let title: String
    public let words: String
    public let report: Bool
    public private(set) var state = State.pending

    public init(target: ThreadRef, title: String, words: String, report: Bool) {
        self.target = target
        self.title = title
        self.words = words
        self.report = report
    }

    /// The answer never came: it may be there.
    public mutating func lost() { state = .unconfirmed }

    /// Said under the message once the send is unconfirmed; nil while it is out.
    public var warning: String? { state == .unconfirmed ? ForwardSend.unconfirmedWords(title: title, report: report) : nil }

    /// Whether the sheet may change its target or line: only while no press is out or spent.
    public static func free(_ press: ForwardPress?) -> Bool { press == nil }
}

public struct ForwardRefusal: Error, Hashable, Sendable {
    public var words: String
    public init(_ words: String) { self.words = words }
}
