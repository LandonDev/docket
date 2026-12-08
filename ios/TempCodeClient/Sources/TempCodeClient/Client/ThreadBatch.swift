import Foundation
import TempCodeContract

/// The fleet switches on the phone: the desktop's `threadBatch.ts` as pure
/// values. One action over every qualifying root of a scope; what qualifies
/// is `targets`, what the confirm says is `confirm`, what the toast says is
/// `toast`. Subagents follow their parent: only roots are selected, and the
/// host acts on trees. The phone has no "everywhere": each host's menu is
/// that host, so a scope is the host, one of its projects, or the threads he
/// selected on a master's board.
public enum BatchAction: String, CaseIterable, Sendable, Hashable {
    case pause, resume, stop, archiveDone

    /// The host's name for the action (`session.batch`'s `action`).
    public var wire: Methods.SessionBatch.Params.Action {
        switch self {
        case .pause: .pause
        case .resume: .resume
        case .stop: .stop
        case .archiveDone: .archive
        }
    }
}

public enum BatchScope: Sendable, Hashable {
    /// Every root on the host (the host's menu; one host per client).
    case host(name: String)
    /// Roots placed in the project.
    case project(id: String, name: String, cwd: String)
    /// The threads he selected on a master's board, by id, fixed at his
    /// press. Archive done takes the ones their host counts done
    /// (`BatchState.done` of `masterId`'s batch, read again each time the
    /// selection is made: `BatchSelection.done`), so a row that landed this
    /// minute goes and one that lands while the confirm shows is counted.
    case threads(ids: [String], masterId: String)
}

/// What a press over a selection named, as its confirm counted it: the
/// threads, and which of them it counted as waiting in the queue ("Stop 2
/// running threads and remove 1 from the queue?").
public struct BatchShown: Sendable, Hashable {
    public var ids: [String]
    public var queued: [String]

    public init(ids: [String], queued: [String] = []) {
        self.ids = ids
        self.queued = queued
    }

    /// The targets a confirm counted.
    public init(_ targets: [SessionMeta]) {
        self.init(ids: targets.map(\.id), queued: targets.filter(ThreadBatch.isQueued).map(\.id))
    }
}

/// What `targets` needs beside the metas: the scope and the seen marks the
/// Archive done rule reads.
public struct BatchSelection: Sendable, Hashable {
    public var scope: BatchScope
    /// `client.seen`: the person's last look per thread.
    public var seen: [String: SeenMark]
    /// Threads with no seen mark count as seen up to this time (the pairing).
    public var floor: Int
    /// Clock milliseconds.
    public var now: Int
    /// For a selection of threads: the ones their host counts done now. nil for every other scope.
    public var done: [String]?
    /// For a selection of threads: what his press named (what the confirm
    /// counted, or what the menu counted for a Resume). The press acts on no
    /// other thread, and on a named one only as the confirm said it would,
    /// whatever started or settled since. nil: no such bound.
    public var shown: BatchShown?

    public init(scope: BatchScope, seen: [String: SeenMark] = [:], floor: Int = 0, now: Int, done: [String]? = nil, shown: BatchShown? = nil) {
        self.scope = scope
        self.seen = seen
        self.floor = floor
        self.now = now
        self.done = done
        self.shown = shown
    }
}

/// The confirm sheet's words for a count computed live.
public struct BatchConfirmCopy: Sendable, Hashable {
    public var title: String
    /// What the count does not already say; nil when the title says it all.
    public var body: String?
    public var confirmLabel: String
    public var danger: Bool
    /// The Archive done clause with its switch; nil when there is nothing to release.
    public var cleanup: String?
}

public struct BatchFailure: Sendable, Hashable {
    public var sessionId: String
    public var title: String
    public var error: String

    public init(sessionId: String, title: String, error: String) {
        self.sessionId = sessionId
        self.title = title
        self.error = error
    }
}

/// One line for the toast; the failed threads come back for the links.
public struct BatchToast: Sendable, Hashable {
    /// "Paused 14": the line's head, semibold.
    public var headline: String
    /// "1 failed: Search (harness not responding)", its own line under the
    /// head in the destructive tint; nil when nothing failed.
    public var failureLine: String?
    public var succeeded: Int
    public var failed: [BatchFailure]

    public init(headline: String, failureLine: String? = nil, succeeded: Int, failed: [BatchFailure]) {
        self.headline = headline
        self.failureLine = failureLine
        self.succeeded = succeeded
        self.failed = failed
    }

    /// Both lines as sentences, for VoiceOver's announcement and label.
    public var summary: String {
        failureLine.map { "\(headline). \($0)" } ?? headline
    }
}

public enum ThreadBatch {
    /// Why Remove from queue did not take a thread out, in words: the host's own (one that started meanwhile is
    /// left running), or that its computer is too old to know the action, which a refusal naming it means.
    public static func unqueueWords(_ raw: String) -> String {
        raw.range(of: "unqueue", options: .caseInsensitive) != nil ? "Its computer needs an update to take a thread out of the queue." : raw
    }

    /// Idle for at least this long before Archive done takes a thread.
    public static let archiveDoneAgeMs = 10 * 60_000

    // A queued thread (created, not booted) is not live: Pause and Resume
    // leave it. Stop takes it as "remove from the queue" and Archive done
    // takes it too (it holds no turn); the host archives it on both.
    private static let live: Set<SessionStatus> = [.starting, .running, .waiting]

    public static func isQueued(_ m: SessionMeta) -> Bool { m.status == .queued }

    /// A thread with a turn in flight somewhere in its tree, not paused. A
    /// watching master is not live by itself.
    public static func hasRunningTurn(_ m: SessionMeta) -> Bool {
        if m.status == .paused { return false }
        return live.contains(m.status) || m.treeHasLiveWork == true
    }

    /// Paused anywhere in the tree, or stopped by a restart.
    static func isPausedOrStopped(_ m: SessionMeta) -> Bool {
        m.status == .paused || m.treeHasPaused == true || m.status == .stopped
    }

    /// Does one root qualify for the action, scope aside.
    public static func qualifies(_ action: BatchAction, _ m: SessionMeta, seenAt: Int, now: Int) -> Bool {
        switch action {
        case .pause:
            return hasRunningTurn(m)
        case .stop:
            return hasRunningTurn(m) || isQueued(m)
        case .resume:
            return isPausedOrStopped(m)
        case .archiveDone:
            if isQueued(m) { return true }
            return (m.status == .idle || m.status == .done)
                && m.treeHasLiveWork != true
                && m.treeHasPaused != true
                && m.treeCanContinue != true
                && m.canContinue != true
                && m.updatedAt <= seenAt
                && now - m.updatedAt >= archiveDoneAgeMs
        }
    }

    /// Host: every root. Project: by `projectId`, or the legacy placement
    /// (no project, no workspace, the cwd is the project's).
    public static func inScope(_ m: SessionMeta, _ scope: BatchScope) -> Bool {
        switch scope {
        case .host:
            return true
        case .project(let id, _, let cwd):
            if m.projectId == id { return true }
            return m.projectId == nil && m.workspaceId == nil && trim(m.cwd) == trim(cwd)
        case .threads(let ids, _):
            return ids.contains(m.id)
        }
    }

    /// The selected threads their host counts done (`BatchState.done`,
    /// batch.ts's rule: done, or idle on a completed turn with no failure).
    /// An older host sends no list: then done or idle, less the child the
    /// batch's `blocked` names. A stopped or errored thread stays either way.
    public static func done(ids: [String], metas: [SessionMeta], state: BatchState?) -> [String] {
        if let listed = state?.done { return ids.filter(listed.contains) }
        let blocked = state?.blocked?.sessionId
        let settled = Set(metas.filter { ($0.status == .idle || $0.status == .done) && $0.id != blocked }.map(\.id))
        return ids.filter(settled.contains)
    }

    /// Settled, with nothing live or held under it: what an archive may take without stopping anything.
    static func atRest(_ m: SessionMeta) -> Bool {
        (m.status == .idle || m.status == .done) && m.treeHasLiveWork != true && m.treeHasPaused != true
    }

    private static func trim(_ path: String) -> String {
        var out = Substring(path)
        while out.count > 1, out.hasSuffix("/") { out = out.dropLast() }
        return String(out)
    }

    /// The roots the action would touch right now, in the order given.
    public static func targets(_ action: BatchAction, _ metas: [SessionMeta], _ sel: BatchSelection) -> [SessionMeta] {
        // A selection archives the threads its host counts done: the host's word, not the list's guess.
        var done: [String]?
        if action == .archiveDone, case .threads = sel.scope { done = sel.done ?? [] }
        return metas.filter { m in
            guard m.parentId == nil, !m.archived, inScope(m, sel.scope) else { return false }
            if let shown = sel.shown {
                // A press reaches only what it named: a thread that came to qualify after the confirm counted is left.
                guard shown.ids.contains(m.id) else { return false }
                // Stop does to a thread what the confirm said: out of the queue, or its turn stopped. One the
                // confirm counted in the queue that has started since is not interrupted, and the other way round.
                if action == .stop, isQueued(m) != shown.queued.contains(m.id) { return false }
            }
            if let done { return done.contains(m.id) && atRest(m) }
            return qualifies(action, m, seenAt: sel.seen[m.id]?.at ?? sel.floor, now: sel.now)
        }
    }

    /// How many roots each action would touch: the menu rows' disabled state.
    public static func counts(_ metas: [SessionMeta], _ sel: BatchSelection) -> [BatchAction: Int] {
        var out: [BatchAction: Int] = [:]
        for action in BatchAction.allCases { out[action] = targets(action, metas, sel).count }
        return out
    }

    /// Resume needs no confirm: nothing is lost by resuming.
    public static func needsConfirm(_ action: BatchAction) -> Bool { action != .resume }

    public static func label(_ action: BatchAction) -> String {
        switch action {
        case .pause: "Pause all"
        case .resume: "Resume all"
        case .stop: "Stop all"
        case .archiveDone: "Archive done"
        }
    }

    public static func symbol(_ action: BatchAction) -> String {
        switch action {
        case .pause: "pause"
        case .resume: "play"
        case .stop: "stop"
        case .archiveDone: "archivebox"
        }
    }

    /// Where the action reaches, as the confirm's clause: "on the box", "in temp-code".
    public static func scopePhrase(_ scope: BatchScope) -> String {
        switch scope {
        case .host(let name): "on \(name)"
        case .project(_, let name, _): "in \(name)"
        // He picked them himself: the count says which.
        case .threads: ""
        }
    }

    private struct Verb {
        let imperative: String
        let past: String
        let noun: String
    }

    private static func verb(_ action: BatchAction) -> Verb {
        switch action {
        case .pause: Verb(imperative: "Pause", past: "Paused", noun: "running")
        case .resume: Verb(imperative: "Resume", past: "Resumed", noun: "paused")
        case .stop: Verb(imperative: "Stop", past: "Stopped", noun: "running")
        case .archiveDone: Verb(imperative: "Archive", past: "Archived", noun: "finished")
        }
    }

    private static func threads(_ n: Int) -> String { n == 1 ? "thread" : "threads" }

    /// "Pause 15 running threads on the box?". `resources` is how many
    /// worktrees and simulators Archive done could release, nil when the host
    /// cannot say. `queued` is how many of the count are queued threads, which
    /// Stop and Archive done remove from the queue rather than stop or archive.
    public static func confirm(_ action: BatchAction, count: Int, scope: BatchScope, resources: Int? = nil, queued: Int = 0) -> BatchConfirmCopy {
        let v = verb(action)
        let phrase = scopePhrase(scope)
        // A scope with no words of its own leaves no space before the question mark.
        let whereClause = phrase.isEmpty ? "" : " \(phrase)"
        var picked = false
        if case .threads = scope { picked = true }
        // The board's own word for a thread its host counts done.
        let noun = picked && action == .archiveDone ? "done" : v.noun
        if count == 0 {
            return BatchConfirmCopy(
                title: "Nothing to \(v.imperative.lowercased())\(whereClause)",
                body: nil,
                confirmLabel: v.imperative,
                danger: false,
                cleanup: nil
            )
        }
        let acting = count - queued
        let removal: String? = queued > 0 ? "remove \(queued) from the queue" : nil
        let title: String
        if removal != nil, acting == 0 {
            title = "Remove \(queued) \(threads(queued)) from the queue\(whereClause)?"
        } else if let removal {
            title = "\(v.imperative) \(acting) \(noun) \(threads(acting)) and \(removal)\(whereClause)?"
        } else {
            title = "\(v.imperative) \(count) \(noun) \(threads(count))\(whereClause)?"
        }
        let body: String?
        if removal != nil, acting == 0 {
            body = "They have not started, so nothing is lost. Removed threads stay in the archive list."
        } else {
            switch action {
            case .pause:
                body = nil
            case .stop:
                body = "Their turns end now. A stopped thread keeps its history and takes a new message." + (removal != nil ? " A queued thread leaves the queue for the archive list." : "")
            case .archiveDone, .resume:
                body = (picked ? "The master stays." : "Idle 10 minutes, read, waiting on nothing.") + (removal != nil ? " A queued thread leaves the queue with them." : "")
            }
        }
        var cleanup: String?
        if action == .archiveDone, let resources, resources > 0 {
            cleanup = "and remove their \(resources) \(resources == 1 ? "worktree or simulator" : "worktrees and simulators")"
        }
        return BatchConfirmCopy(
            title: title,
            body: body,
            confirmLabel: "\(removal != nil && acting == 0 ? "Remove" : v.imperative) \(count)",
            danger: action == .stop || action == .archiveDone,
            cleanup: cleanup
        )
    }

    /// "Paused 14", and under it "1 failed: Search (harness not responding)
    /// and 2 more" when anything failed.
    public static func toast(_ action: BatchAction, succeeded: Int, failed: [BatchFailure]) -> BatchToast {
        var failureLine: String?
        if let first = failed.first {
            let rest = failed.count - 1
            failureLine = "\(failed.count) failed: \(first.title) (\(first.error))" + (rest > 0 ? " and \(rest) more" : "")
        }
        return BatchToast(headline: "\(verb(action).past) \(succeeded)", failureLine: failureLine, succeeded: succeeded, failed: failed)
    }
}

// MARK: - the action

extension EnvironmentClient {
    /// The fleet switch: one `session.batch` over what qualifies now; the
    /// answer folded into a toast. A call that fails as a whole names every
    /// target; a key that cannot act is refused before the wire.
    public func batch(_ action: BatchAction, selection: BatchSelection, cleanup: Bool = false, metas: [SessionMeta]? = nil) async throws -> BatchToast {
        if let block = operateBlock { throw ActionError.blocked(block) }
        let targets = ThreadBatch.targets(action, metas ?? currentSessions, selection)
        guard !targets.isEmpty else { return ThreadBatch.toast(action, succeeded: 0, failed: []) }
        let titleOf = Dictionary(targets.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
        // A Stop he confirmed over picked threads goes as two orders: `unqueue` for the threads the confirm
        // counted in the queue, which the host takes out only while each still waits (one that started in
        // between is left running and answered as failed), and `stop` for the rest. `unqueue` is an action
        // of its own, so a host or relay from before it refuses it and stops no turn.
        let waiting: [SessionMeta] = action == .stop ? selection.shown.map { shown in targets.filter { shown.queued.contains($0.id) } } ?? [] : []
        let rest = targets.filter { target in !waiting.contains { $0.id == target.id } }
        var succeeded = 0
        var failed: [BatchFailure] = []
        for (wire, part) in [(Methods.SessionBatch.Params.Action.unqueue, waiting), (action.wire, rest)] where !part.isEmpty {
            do {
                let result = try await request(Methods.SessionBatch.self, .init(action: wire, ids: part.map(\.id), cleanup: cleanup ? true : nil))
                succeeded += result.succeeded.count
                failed += result.failed.map { BatchFailure(sessionId: $0.sessionId, title: titleOf[$0.sessionId] ?? $0.sessionId, error: $0.error) }
            } catch {
                let wrapped = ActionError.wrap(error)
                failed += part.map { BatchFailure(sessionId: $0.id, title: $0.title, error: wrapped.message) }
            }
        }
        return ThreadBatch.toast(action, succeeded: succeeded, failed: failed)
    }

    /// The fleet switch over a scope. A selection of threads is acted on as
    /// its batch stands on THIS connection: the board is asked first
    /// (`batch.board` answers the batch's state and its unarchived threads'
    /// metas), and the targets are judged on that answer alone, never on
    /// what the phone held from before a reconnect: a thread that started a
    /// turn while the phone was away is not archived as done, and one the
    /// batch no longer answers (archived elsewhere) is not acted on from
    /// the list's old row. `shown` is what his press named (the confirm's
    /// count): the fresh answer can only take threads out of it, never add
    /// one, and a thread the confirm counted in the queue is not stopped
    /// mid-turn: the phone drops one that has started by this read, and
    /// sends the rest as `unqueue`, which the host takes out of the queue
    /// only while each still waits with no start in flight (one that
    /// started is answered as failed, left running). A read that does not
    /// come back acts on nothing.
    public func batch(_ action: BatchAction, scope: BatchScope, cleanup: Bool = false, shown: BatchShown? = nil) async throws -> BatchToast {
        guard case .threads(let ids, let masterId) = scope else { return try await batch(action, selection: batchSelection(scope), cleanup: cleanup) }
        if let block = operateBlock { throw ActionError.blocked(block) }
        do {
            let answer = try await request(Methods.BatchBoard.self, .init(masterId: masterId))
            let metas = answer.children
            var selection = batchSelection(scope)
            selection.done = ThreadBatch.done(ids: ids, metas: metas, state: answer.state)
            selection.shown = shown
            return try await batch(action, selection: selection, cleanup: cleanup, metas: metas)
        } catch {
            throw ActionError.wrap(error)
        }
    }

    /// The selection for a scope on this host, as the menus and the sheet
    /// read it. For a selection of threads the batch's done list is read
    /// here, so the confirm's count and its press both see the batch as it
    /// stands then.
    public func batchSelection(_ scope: BatchScope, now: Date = Date()) -> BatchSelection {
        var done: [String]?
        if case .threads(let ids, let masterId) = scope { done = ThreadBatch.done(ids: ids, metas: currentSessions, state: batchState(masterId)) }
        return BatchSelection(scope: scope, seen: seen, floor: Int(environment.addedAt), now: Int(now.timeIntervalSince1970 * 1000), done: done)
    }
}
