import Foundation
import TempCodeContract

/// A master's board beyond its batch (docs/agents/master-threads.md "The
/// status, the timeline and Needs you"): the master's own status and one
/// digest a child, when the batch is done and what he has seen of the
/// master's account, as `batch.board` answers and the `board`,
/// `board-status`, `board-eta` and `board-seen` pushes keep them.
public struct BoardHeld: Hashable, Sendable {
    /// The master's status sentence with its two times; nil before it wrote one.
    public var status: MasterStatus?
    /// What each child's host says of it beyond its meta, by the child's id on that host.
    public var digests: [String: BoardDigest] = [:]
    /// The batch's children on the master's host as the answer listed them: a row for a child this device's
    /// session list does not hold (the list's own metas come first).
    public var children: [SessionMeta] = []
    /// A `batch.board` answer is in.
    public var loaded = false
    /// The last read failed, and none answered before it.
    public var failed = false
    /// When the batch is done and what has not started, as the host says it (`BatchBoard.eta`, the `board-eta`
    /// push); nil from a host that keeps no times.
    public var eta: BatchEta?
    /// What he has seen of the master's account, as the host keeps it (`batch.board`, `batch.timeline`,
    /// `batch.seen`'s answer and the `board-seen` push, the newest of them); nil from a host that keeps no mark.
    public var seen: FeedSeen?
    /// The master has run a batch: its account keeps the board once the last thread is gone.
    public var past = false

    public init(status: MasterStatus? = nil, digests: [String: BoardDigest] = [:], children: [SessionMeta] = [], loaded: Bool = false, failed: Bool = false, eta: BatchEta? = nil, seen: FeedSeen? = nil, past: Bool = false) {
        self.status = status
        self.digests = digests
        self.children = children
        self.loaded = loaded
        self.failed = failed
        self.eta = eta
        self.seen = seen
        self.past = past
    }

    /// The host's word on what he has seen, kept only when it is the newer of the two: an answer that left before
    /// a `batch.seen` of ours never lays an older mark over it.
    public mutating func take(seen next: FeedSeen?) {
        guard let next else { return }
        if let seen, !next.newer(than: seen) { return }
        seen = next
    }
}

/// The `batch-delta` push laid on the state held (the desktop's
/// `foldBatchPush`): each step's new lines appended to its log (numbered
/// from the step's start, so an overlap is dropped), the newest 200 kept. A
/// step that started again begins from its first line. `gap` when a push
/// starts past what is held (a push missed): the caller asks `batch.get`
/// for the whole state.
enum BatchDelta {
    /// The newest lines a step's log keeps (contract-batch.ts BATCH_STEP_LOG_LINES).
    static let logLines = 200

    static func fold(_ prev: BatchState?, _ next: BatchDeltaPush.State) -> (state: BatchState, gap: Bool) {
        var gap = false
        let steps = next.steps.map { step -> BatchStep in
            let before = prev?.steps.first { $0.id == step.id }
            let fresh = before == nil || before?.startedAt != step.startedAt
            let held = fresh ? [] : (before?.log ?? [])
            let count = fresh ? 0 : (before?.logCount ?? held.count)
            var log = held
            var logCount = count
            if step.log.from > count {
                gap = true
            } else {
                log = Array((held + step.log.lines.dropFirst(count - step.log.from)).suffix(logLines))
                logCount = max(count, step.log.from + step.log.lines.count)
            }
            return BatchStep(id: step.id, name: step.name, kind: step.kind, status: step.status, resolved: step.resolved, detail: step.detail, at: step.at, startedAt: step.startedAt, endedAt: step.endedAt, progress: step.progress.map { BatchStep.Progress(done: $0.done, total: $0.total, label: $0.label) }, log: log, logCount: logCount)
        }
        let state = BatchState(masterId: next.masterId, rules: next.rules, steps: steps, landed: next.landed, landedAt: next.landedAt, pending: next.pending, held: next.held, blocked: next.blocked, done: next.done, finishedAt: next.finishedAt, children: next.children, needs: next.needs, landedCount: next.landedCount)
        return (state, gap)
    }
}
