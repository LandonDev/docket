import Foundation
import TempCodeContract

/// A master's board beyond its batch (docs/agents/master-threads.md "The
/// status, the timeline and Needs you"): the master's own status and one
/// digest a child, as `batch.board` answers and the `board` and
/// `board-status` pushes keep them.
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

    public init(status: MasterStatus? = nil, digests: [String: BoardDigest] = [:], children: [SessionMeta] = [], loaded: Bool = false, failed: Bool = false) {
        self.status = status
        self.digests = digests
        self.children = children
        self.loaded = loaded
        self.failed = failed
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
            return BatchStep(id: step.id, name: step.name, kind: step.kind, status: step.status, detail: step.detail, at: step.at, startedAt: step.startedAt, endedAt: step.endedAt, progress: step.progress.map { BatchStep.Progress(done: $0.done, total: $0.total, label: $0.label) }, log: log, logCount: logCount)
        }
        let state = BatchState(masterId: next.masterId, rules: next.rules, steps: steps, landed: next.landed, pending: next.pending, held: next.held, blocked: next.blocked, done: next.done, finishedAt: next.finishedAt, children: next.children, needs: next.needs, landedCount: next.landedCount)
        return (state, gap)
    }
}
