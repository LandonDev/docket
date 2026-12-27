import Foundation
import TempCodeContract

/// Needs You (docs/IOS-DESIGN.md "Needs You"): everything that waits on him, on every computer, in one list, newest
/// first. The desktop's rule in Swift (`ownNeedOf` and `needing`, src/renderer/src/oneDocket/features): a thread's
/// question, its failed or stopped turn, what a master raised, what the Outbox holds, and a limit that stopped
/// threads and will not lift by itself. Each thing is here once, under the thread that has it, and leaves when it is
/// met or when he clears it. The tab's count and the app's badge are this list's length and nothing else.
public enum NeedsList {
    /// One computer as the list reads it.
    public struct Host: Sendable {
        public var id: String
        public var sessions: [SessionMeta]
        public var masters: [HeldMaster]
        /// Each master's threads that landed, by thread id, where a batch is held (`BatchState.landedAt`).
        public var landed: [String: [String: Int]]

        public init(id: String, sessions: [SessionMeta], masters: [HeldMaster] = [], landed: [String: [String: Int]] = [:]) {
            self.id = id
            self.sessions = sessions
            self.masters = masters
            self.landed = landed
        }
    }

    /// Why a row is here, with what its press needs.
    public enum Kind: Sendable, Hashable {
        /// A question or an approval: its words come from the thread's newest rows (`NeedAsk`).
        case asks
        /// An agent under the thread asks, and this phone holds no row of that agent.
        case agentAsks
        /// An act on a server waits for his press.
        case server
        case failed(String)
        case stopped
        /// What a master raised.
        case item(id: String, detail: String?)
        /// A master's failed step.
        case step(String)
        /// A master's failed turn, with its own state no longer saying so.
        case turn(String)
        /// A thread of a master's batch on a computer this phone does not reach.
        case far(master: String)
        /// What the Outbox holds of one thread.
        case held([OutboxModel.Entry])
        /// A thread asked for his press on several acts at once.
        case request(OutboxModel.RequestEntry)
        case limit(LimitStrip.Line)
    }

    public struct Row: Sendable, Hashable, Identifiable {
        public var id: String
        /// The computer the row's thread is on; empty for a limit, which is every computer's.
        public var environmentId: String
        /// The thread a press opens; nil for a held act no thread wrote, and for a limit.
        public var sessionId: String?
        public var title: String
        public var kind: Kind
        /// When it began to wait (ms).
        public var at: Int

        public init(id: String, environmentId: String, sessionId: String?, title: String, kind: Kind, at: Int) {
            self.id = id
            self.environmentId = environmentId
            self.sessionId = sessionId
            self.title = title
            self.kind = kind
            self.at = at
        }

        /// It failed: the words take the destructive ink. Everything else waits in amber.
        public var failed: Bool {
            switch kind {
            case .failed, .step, .turn: true
            case .held(let entries): entries.contains { $0.item.state == .failed }
            default: false
            }
        }
    }

    /// Does the thread itself wait on him (`boardGroupOf` "needs", less what he cleared)? A limit's stop is the limit
    /// row's to say; a paused thread is his own doing.
    public static func own(_ meta: SessionMeta, ended: Bool = false) -> Kind? {
        guard !meta.archived, !cleared(meta) else { return nil }
        switch meta.status {
        case .waiting: return .asks
        case .error, .stopped:
            guard meta.parentId == nil, !ended, LimitResume.stopWhy(meta.failure) != .limit else { return nil }
            if meta.status == .stopped { return .stopped }
            return .failed(HomeModel.firstLine(meta.failure?.summary ?? ""))
        default: return nil
        }
    }

    /// He cleared this very need: the mark holds only while the status is the one he cleared (`needCleared.own`).
    public static func cleared(_ meta: SessionMeta) -> Bool {
        NeedCleared.own(meta)
    }

    /// A held act's name in a thread's cleared record (the desktop's `sendId`).
    public static func sendId(_ item: OutboxItem) -> String {
        switch item.ref {
        case .host(let r): "host:\(r.id)"
        case .lifeos(let r): "lifeos:\(r.id)"
        case .unknown: OutboxModel.key(item.ref)
        }
    }

    public static func rows(_ hosts: [Host], held: [OutboxModel.Entry] = [], requests: [OutboxModel.RequestEntry] = [], limits: [LimitStrip.Line] = [], now: Int) -> [Row] {
        var out: [Row] = []
        var metas: [String: [String: SessionMeta]] = [:]
        for host in hosts { metas[host.id] = Dictionary(host.sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }) }

        // When a master's batch finished, and when each of its threads landed: a failure from before is over.
        var finished: [String: Int] = [:]
        var landed: [String: [String: Int]] = [:]
        for host in hosts {
            for held in host.masters { if let at = held.brief.landed?.at { finished[held.id] = at } }
            landed.merge(host.landed) { a, _ in a }
        }

        for host in hosts {
            // A parent whose waiting agent has its own row is not said again.
            let asking = Set(host.sessions.lazy.filter { $0.status == .waiting && !$0.archived }.compactMap(\.parentId))
            for meta in host.sessions where !meta.archived {
                let at = meta.failure?.at ?? meta.updatedAt
                let ended = meta.masterId.map { master in
                    (landed[master]?[meta.id] ?? landed[master]?["\(host.id):\(meta.id)"]).map { at <= $0 } == true || finished[master].map { at <= $0 } == true
                } ?? false
                let kind: Kind? = if meta.serverAsks == true { .server }
                    else if let own = own(meta, ended: ended) { own }
                    else if meta.agentAsks == true, !asking.contains(meta.id), !cleared(meta) { .agentAsks }
                    else { nil }
                guard let kind else { continue }
                out.append(Row(id: "thread:\(host.id):\(meta.id)", environmentId: host.id, sessionId: meta.id, title: name(meta.title), kind: kind, at: meta.status == .waiting ? meta.updatedAt : at))
            }
            for master in host.masters {
                let id = master.id
                for need in MastersPage.needsOf(master, now: now) {
                    let row: Row? = switch need {
                    case .item(let item, let title, let detail, let at):
                        Row(id: "item:\(host.id):\(id):\(item)", environmentId: host.id, sessionId: id, title: title, kind: .item(id: item, detail: detail), at: at)
                    case .step(let step, let at):
                        Row(id: "step:\(host.id):\(id):\(step)", environmentId: host.id, sessionId: id, title: name(master.brief.title), kind: .step(step), at: at)
                    case .failure(let summary):
                        // The master's own row says it while its status does, and so does his clearing of it.
                        metas[host.id]?[id].map { $0.status == .error || $0.status == .stopped } == true ? nil
                            : Row(id: "turn:\(host.id):\(id)", environmentId: host.id, sessionId: id, title: name(master.brief.title), kind: .turn(HomeModel.firstLine(summary)), at: master.brief.failure?.at ?? master.brief.updatedAt)
                    case .thread(let thread, let at, let title):
                        // Its own row stands where this phone holds the thread; a brief can lag it.
                        metas[at]?[thread] != nil ? nil
                            : Row(id: "far:\(at):\(thread)", environmentId: at, sessionId: thread, title: name(title), kind: .far(master: name(master.brief.title)), at: master.brief.updatedAt)
                    case .ask: nil
                    }
                    if let row { out.append(row) }
                }
            }
        }

        // The Outbox: one row a thread, less what a request already asks for and what he cleared.
        let asked = OutboxModel.askedKeys(requests)
        var groups: [String: [OutboxModel.Entry]] = [:]
        for entry in held where OutboxModel.needsHim(entry.item) && !asked.contains(entry.id) {
            let sends = entry.item.sessionId.flatMap { metas[entry.environmentId]?[$0]?.clearedNeed?.sends } ?? []
            guard !sends.contains(sendId(entry.item)) else { continue }
            groups[entry.item.sessionId.map { "\(entry.environmentId):\($0)" } ?? entry.id, default: []].append(entry)
        }
        for (key, entries) in groups {
            let sorted = entries.sorted { ($0.item.createdAt, $0.id) > ($1.item.createdAt, $1.id) }
            guard let first = sorted.first else { continue }
            let title = sorted.count == 1 ? OutboxModel.rowWords(first.item).title : OutboxModel.summaryHead(sorted.map(\.item))
            out.append(Row(id: "held:\(key)", environmentId: first.environmentId, sessionId: first.item.sessionId, title: title, kind: .held(sorted), at: first.item.createdAt))
        }
        for entry in requests where entry.request.state == .open {
            out.append(Row(id: "request:\(entry.id)", environmentId: entry.environmentId, sessionId: entry.request.sessionId, title: RequestSheetModel.askedHead(entry.request), kind: .request(entry), at: entry.request.createdAt))
        }
        out.sort { ($0.at, $0.id) > ($1.at, $1.id) }
        // A limit holds several threads and lifts by a press: first, and there are never many. With nothing to press it
        // asks nothing of him, and Settings → Usage has it.
        return limits.filter { $0.needsHim && !($0.resume.isEmpty && $0.fallback.isEmpty) }.map { Row(id: "limit:\($0.key)", environmentId: "", sessionId: nil, title: $0.title, kind: .limit($0), at: now) } + out
    }

    /// What the screen draws of `all`: the rows that stand stay, and the new ones come together once none of them waits
    /// for its question (`unread`), so nothing slides under his thumb as the questions land.
    public static func shown(_ all: [Row], before: [Row], unread: Set<String>) -> [Row] {
        let standing = Set(before.map(\.id))
        let waits = all.contains { !standing.contains($0.id) && unread.contains($0.id) }
        return waits ? all.filter { standing.contains($0.id) } : all
    }

    static func name(_ title: String) -> String { title.isEmpty ? "Untitled" : title }

    // MARK: - clearing

    /// What Clear writes for a row (`session.clearNeed`), at its own computer; nil where Clear is another call or none.
    public static func clear(_ row: Row) -> [Methods.SessionClearNeed.Params.Item]? {
        switch row.kind {
        case .asks: row.sessionId.map { [.init(sessionId: $0, own: .waiting)] }
        case .failed: row.sessionId.map { [.init(sessionId: $0, own: .error)] }
        case .stopped: row.sessionId.map { [.init(sessionId: $0, own: .stopped)] }
        case .held(let entries):
            row.sessionId.map { id in [.init(sessionId: id, sends: entries.map { sendId($0.item) })] }
        default: nil
        }
    }

    /// Can the row be put away at all? A server's act, a request and a limit end only by being answered.
    public static func clears(_ row: Row) -> Bool {
        switch row.kind {
        case .item, .step, .turn: true
        default: clear(row) != nil
        }
    }

    // MARK: - words

    /// What the row needs, under its title. `ask` is the thread's own question once its rows are read.
    public static func words(_ row: Row, ask: NeedAsk?) -> String {
        switch row.kind {
        case .asks: ask?.words ?? "Needs your answer"
        case .agentAsks: "One of its agents needs your answer"
        case .server: "Wants to act on a server"
        case .failed(let why): why.isEmpty ? "Failed" : why
        case .stopped: "Stopped"
        case .item(_, let detail): detail ?? ""
        case .step(let step): "\(BoardAccount.stepWord(step)) failed"
        case .turn(let why): why.isEmpty ? "Failed" : why
        case .far: "Needs your answer"
        case .held(let entries): entries.count == 1 ? OutboxModel.rowWords(entries[0].item).line ?? "" : ""
        case .request: ""
        case .limit(let line): line.detail
        }
    }
}

/// The question or the approval a waiting thread stands on, read from its newest rows.
public enum NeedAsk: Sendable, Hashable {
    case approval(ApprovalRequestEvent, seq: Int, ts: Int)
    case question(QuestionRequestEvent, seq: Int, ts: Int)

    public var seq: Int {
        switch self {
        case .approval(_, let seq, _), .question(_, let seq, _): seq
        }
    }

    /// The newest one not yet answered; nil when the rows hold none.
    public static func of(_ rows: [EventRow]) -> NeedAsk? {
        var done: Set<String> = []
        for row in rows.reversed() {
            switch row.event {
            case .approvalResolved(let event): done.insert(event.requestId)
            case .questionResolved(let event): done.insert(event.requestId)
            case .approvalRequest(let event) where !done.contains(event.requestId): return .approval(event, seq: row.seq, ts: row.ts)
            case .questionRequest(let event) where !done.contains(event.requestId): return .question(event, seq: row.seq, ts: row.ts)
            default: continue
            }
        }
        return nil
    }

    /// What it asks, in one line: the request's own title, or the first question.
    public var words: String {
        switch self {
        case .approval(let event, _, _):
            let title = HomeModel.firstLine(event.title ?? "")
            return title.isEmpty ? "Wants to use \(event.toolName)" : title
        case .question(let event, _, _):
            let asked = event.questions.first?.question ?? ""
            let line = asked.split(whereSeparator: \.isNewline).joined(separator: " ").trimmingCharacters(in: .whitespaces)
            return line.isEmpty ? "Needs your answer" : line
        }
    }

    /// The command or the file an approval is for, said whole; nil when the title says it all.
    public var exactly: String? {
        guard case .approval(let event, _, _) = self, !ApprovalShape.titleOnly(event.toolName) else { return nil }
        let input = event.input?.objectValue ?? [:]
        if let parts = input["command"]?.arrayValue { return parts.compactMap(\.stringValue).joined(separator: " ") }
        let text = ["command", "cmd", "file_path", "notebook_path", "path", "url"].lazy.compactMap { input[$0]?.stringValue }.first { !$0.isEmpty }
        return text
    }

    /// May Allow stand on the row? Only where the row shows all of what it would allow: a short command, a path, or a
    /// title that says everything. Anything longer, or with fields the row does not draw, is read in the thread first.
    public var decidesInRow: Bool {
        guard case .approval(let event, _, _) = self else { return false }
        if ApprovalShape.titleOnly(event.toolName) { return true }
        if let exactly { return exactly.count <= Self.shortest && exactly.filter(\.isNewline).count < Self.lines && !writes(event) }
        return (event.input?.objectValue ?? [:]).isEmpty
    }

    static let shortest = 200
    /// The most lines of a command a row draws.
    public static let lines = 4

    /// A file's new words are not on the row, only its path.
    private func writes(_ event: ApprovalRequestEvent) -> Bool {
        let input = event.input?.objectValue ?? [:]
        return ["content", "new_string", "new_source", "edits"].contains { input[$0] != nil }
    }
}
