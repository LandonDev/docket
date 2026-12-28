import Foundation
import TempCodeContract

/// A notice as the phone kept it: what it opens, and what it told of.
public struct Notice: Sendable, Hashable {
    public var target: PushTarget
    /// `needs_you`, `finished`, `failed`, `stuck`, `host_down`, `host_up`.
    public var event: String
    public var kind: String?
    /// When the host sent it (ms).
    public var ts: Int

    public init(target: PushTarget, event: String, kind: String? = nil, ts: Int) {
        self.target = target
        self.event = event
        self.kind = kind
        self.ts = ts
    }

    public init?(userInfo: [AnyHashable: Any]) {
        guard let target = PushTarget(userInfo: userInfo), let tc = userInfo["tc"] as? [AnyHashable: Any] else { return nil }
        self.init(target: target, event: tc["event"] as? String ?? "", kind: tc["kind"] as? String, ts: (tc["ts"] as? NSNumber)?.intValue ?? 0)
    }
}

/// Whether a notice still tells the truth. One of a thing met on another device, or read there, leaves the lock screen
/// as soon as this phone hears of it; one that cannot be judged (its computer not in reach, its list not read yet)
/// stays.
public enum NoticeKeep {
    /// What one computer says now, as the rule reads it; nil in a field is "not read since the link came up".
    public struct Facts: Sendable {
        /// Its lists are the live ones.
        public var fresh: Bool
        public var threads: [SessionMeta]
        /// The keys of what the Outbox still holds for him (`OutboxModel.key`).
        public var held: Set<String>?
        /// The ids of the requests still open.
        public var requests: Set<String>?
        /// What each master still raises, by the master's id, and when that was read (ms).
        public var needs: [String: Set<String>]?
        public var needsReadAt: Int

        public init(fresh: Bool, threads: [SessionMeta], held: Set<String>? = nil, requests: Set<String>? = nil, needs: [String: Set<String>]? = nil, needsReadAt: Int = 0) {
            self.fresh = fresh
            self.threads = threads
            self.held = held
            self.requests = requests
            self.needs = needs
            self.needsReadAt = needsReadAt
        }
    }

    public static func over(_ notice: Notice, _ facts: Facts) -> Bool {
        guard facts.fresh else { return false }
        let target = notice.target
        if notice.event == "host_down" { return true }
        if let key = target.heldKey { return facts.held.map { !$0.contains(key) } ?? false }
        if let request = target.request { return facts.requests.map { !$0.contains(request) } ?? false }
        guard !target.sessionId.isEmpty, !target.work else { return false }
        guard let thread = facts.threads.first(where: { $0.id == target.sessionId }) else { return false }
        if thread.archived || clearedSince(thread, notice) { return true }
        if notice.event == "needs_you" {
            if target.serverAsk != nil { return moved(thread, notice) && thread.serverAsks != true }
            if let need = target.need?.id {
                // Read before the notice, the master's list could not have held it.
                guard let needs = facts.needs, facts.needsReadAt > notice.ts else { return false }
                return needs[thread.id].map { !$0.contains(need) } ?? true
            }
            // A master's word with no id says which of its things it means only in its text: it stays until he reads it.
            if thread.isMaster == true, notice.kind == "waiting", thread.status != .waiting { return read(thread, notice) }
            return moved(thread, notice) && !waits(thread, in: facts.threads)
        }
        if read(thread, notice) { return ["finished", "failed", "stuck"].contains(notice.event) }
        guard moved(thread, notice) else { return false }
        return switch notice.event {
        case "failed": ![.error, .stopped].contains(thread.status) && notice.kind != "batch"
        case "stuck": ![.starting, .running, .watching].contains(thread.status)
        default: false
        }
    }

    /// The phone's copy of the thread is from after the notice: one behind it would call a true notice met. The host
    /// writes the thread's time at every change of its state, before it tells of it.
    private static func moved(_ thread: SessionMeta, _ notice: Notice) -> Bool { thread.updatedAt > notice.ts }

    private static func clearedSince(_ thread: SessionMeta, _ notice: Notice) -> Bool {
        NeedsList.cleared(thread) && (thread.clearedNeed?.at ?? 0) >= notice.ts
    }

    /// The thread, or an agent under it, still waits on him.
    private static func waits(_ thread: SessionMeta, in threads: [SessionMeta]) -> Bool {
        if thread.status == .waiting || thread.agentAsks == true { return true }
        return threads.contains { $0.parentId == thread.id && $0.status == .waiting && !$0.archived }
    }

    /// He has read the thread since, on any device.
    private static func read(_ thread: SessionMeta, _ notice: Notice) -> Bool {
        thread.readAt.map { $0 >= notice.ts } ?? false
    }

    /// What he typed under a question's notice, as the answer the host takes: the option it names, whatever its case,
    /// else his own words.
    public static func answer(_ text: String, to question: QuestionRequestEvent) -> [[String]]? {
        let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !said.isEmpty, question.questions.count == 1, let asked = question.questions.first else { return nil }
        let option = asked.options.first { $0.label.compare(said, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame }
        return [[option?.label ?? said]]
    }

    /// The notice's own question among a thread's newest rows: its body is the first question, cut at 200 (notifier.ts
    /// `face`). A question asked since is not the one he read.
    public static func asks(_ ask: NeedAsk?, body: String) -> QuestionRequestEvent? {
        guard case .question(let event, _, _)? = ask else { return nil }
        let words = ask?.words ?? ""
        if body.hasSuffix("…") { return words.hasPrefix(body.dropLast()) ? event : nil }
        return words == body ? event : nil
    }
}

public extension PushTarget {
    /// The held act the notice is of, by `OutboxModel.key`: a thread's (`tc.held`), or a tell's.
    var heldKey: String? {
        if let held { return held }
        if case .outboxItem(_, let ref)? = tell { return ref }
        return nil
    }
}
