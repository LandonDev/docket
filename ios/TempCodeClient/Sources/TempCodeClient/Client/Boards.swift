import Foundation
import TempCodeContract

// A master's board on this host: `batch.board` when the board shows, then
// the `batch-delta`, `board`, `board-status`, `board-eta` and `board-seen`
// pushes a watching socket hears (boardWatch.ts). What is held and how a delta folds are
// Rendering/BoardHeld.swift.

extension EnvironmentClient {
    /// How often a board on screen asks again: the host keeps a socket
    /// watching a master for a minute after its `batch.board`, and the
    /// answer settles anything a push missed (the desktop's BOARD_RENEW_MS).
    public static let boardRenewSeconds = 45

    /// The master's board as last heard; nil until `batch.board` or a push.
    public func board(_ masterId: String) -> BoardHeld? { boards[masterId] }

    /// `batch.board` once: the batch's whole state, the master's status and
    /// each child's digest, and this socket hears the master's pushes for the
    /// next minute. The board calls it when it shows, on every socket open
    /// and every 45 s while it shows. A host from before `batch.board`
    /// answers `batch.get` alone: the board then draws from the metas.
    /// `far`: a host that holds some of the batch's threads but not the
    /// master answers for its own; only its digests are kept. True when the
    /// host answered (the board, or `batch.get` in its place).
    @discardableResult
    public func loadBoard(_ masterId: String, far: Bool = false) async -> Bool {
        guard await socket.isOpen else { return false }
        do {
            let answer = try await request(Methods.BatchBoard.self, .init(masterId: masterId))
            if !far { publishBatch(answer.state) }
            // The answer is what stands now: pushes still waiting for their window are older.
            boardPending[masterId] = nil
            var next = boards[masterId] ?? BoardHeld()
            next.digests = answer.digests
            if !far {
                next.status = answer.status
                next.children = answer.children
                // The times and the seen mark are the master's host's alone. A host with no times says none.
                next.eta = answer.eta
                next.take(seen: answer.seen)
                next.past = answer.past ?? false
            }
            next.loaded = true
            next.failed = false
            publishBoard(masterId, next)
            return true
        } catch {
            // A far host that does not know the master has nothing to say of it.
            if far { return false }
            let read = await loadBatch(masterId)
            guard boards[masterId]?.loaded != true else { return read }
            var next = boards[masterId] ?? BoardHeld()
            next.failed = true
            publishBoard(masterId, next)
            return read
        }
    }

    /// The `batch-delta` push: folded onto the newest state this client
    /// holds (one waiting for its window, else the landed one), then landed
    /// as the `batch` push is. A gap asks the whole state again.
    func applyBatchDelta(_ push: BatchDeltaPush.State) {
        let id = push.masterId
        let folded = BatchDelta.fold(batchPending[id] ?? batches[id], push)
        applyBatch(folded.state)
        // One read repairs a gap: the deltas that arrive while it is out would each start past the log held too.
        guard folded.gap, !gapReads.contains(id) else { return }
        gapReads.insert(id)
        Task { [weak self] in
            await self?.loadBatch(id)
            self?.gapReads.remove(id)
        }
    }

    /// A change to a board from a push, coalesced as the batch push is: a
    /// fleet's digests move four times a second each, and the board redraws
    /// at most twice a second, the newest of a burst always landing. `now`
    /// lands the change at once with whatever waits for the window (the
    /// master's status: its dot and the board's header must not lag half a second).
    func changeBoard(_ masterId: String, now atOnce: Bool = false, _ change: (inout BoardHeld) -> Void) {
        var next = boardPending[masterId] ?? boards[masterId] ?? BoardHeld()
        change(&next)
        let now = clock.now
        guard !atOnce, let last = boardLanded[masterId], now - last < Self.batchWindowMs else {
            publishBoard(masterId, next)
            return
        }
        boardPending[masterId] = next
        guard boardTimers[masterId] == nil else { return }
        let delay = min(Self.batchWindowMs, Self.batchWindowMs - (now - last))
        let clock = clock
        boardTimers[masterId] = Task { [weak self] in
            try? await clock.sleep(ms: delay)
            guard let self else { return }
            self.boardTimers[masterId] = nil
            if let pending = self.boardPending.removeValue(forKey: masterId) { self.publishBoard(masterId, pending) }
        }
    }

    func publishBoard(_ masterId: String, _ board: BoardHeld) {
        boardLanded[masterId] = clock.now
        boardPending[masterId] = nil
        if boards[masterId] != board { boards[masterId] = board }
    }

    /// Threads left this host (removed, or moved to another): no board's answer stands in for them any more,
    /// in what is held or in what waits for its window. The next answer lists who is left.
    func forgetBoardChildren(_ gone: Set<String>) {
        func without(_ held: BoardHeld) -> BoardHeld? {
            guard held.children.contains(where: { gone.contains($0.id) }) || held.digests.keys.contains(where: gone.contains) else { return nil }
            var next = held
            next.children.removeAll { gone.contains($0.id) }
            next.digests = next.digests.filter { !gone.contains($0.key) }
            return next
        }
        for (masterId, held) in boards { if let next = without(held) { boards[masterId] = next } }
        for (masterId, held) in boardPending { if let next = without(held) { boardPending[masterId] = next } }
    }

    /// The host's word on what he has seen of a master's account (a `batch.timeline` page, the `board-seen`
    /// push): kept when it is the newer mark, at once, since the split is drawn from it.
    func takeSeen(_ masterId: String, _ seen: FeedSeen?) {
        guard let seen else { return }
        var next = boardPending[masterId] ?? boards[masterId] ?? BoardHeld()
        let was = next.seen
        next.take(seen: seen)
        guard next.seen != was else { return }
        if boardPending[masterId] != nil { boardPending[masterId] = next }
        var held = boards[masterId] ?? BoardHeld()
        held.take(seen: seen)
        if boards[masterId] != held { boards[masterId] = held }
    }

    /// `batch.seen`: his screens have shown every update of the master's up to `at`, and each of the ones in
    /// `also` (the desktop's feedSeen.ts `mark`). The answer is the mark the host keeps, and it is held here
    /// before the call returns. A key that may only read is refused by the host.
    @discardableResult
    public func markSeen(_ masterId: String, at: Int, also: [Int] = []) async throws -> FeedSeen {
        let seen = try await request(Methods.BatchSeen.self, .init(masterId: masterId, at: at, also: also.isEmpty ? nil : also))
        takeSeen(masterId, seen)
        return seen
    }

    /// Why Summarize is off right now, or nil. The host takes the order only from a key it reads as his own:
    /// one that may operate and approve (the host's userTextBy.ts `owner`); any other it refuses every time, so
    /// the press is not offered to one. The key's standing is read before the socket's state, whichever of the
    /// two it lacks: such a key has no Summarize while its host is out of reach either.
    public var summarizeBlock: ActionBlock? {
        environment.allows(.operate) ? approveBlock ?? operateBlock : operateBlock
    }

    /// `batch.summarize`: his press on Summarize, his order to the master to sum its past updates up in one. The
    /// host answers at once with what is asked (`asking`); the summary arrives as the master's next status, and
    /// the timeline's next answer says what it archived. Thrown: the host's refusal in his words (the master is
    /// stopped, paused or waiting on a question; there are not yet two updates).
    public func summarize(_ masterId: String) async throws -> FeedSummary {
        if let block = summarizeBlock { throw ActionError.blocked(block) }
        return try await request(Methods.BatchSummarize.self, .init(masterId: masterId))
    }

    /// A running item's output from `from` on (`session.taskLog`), and the offset to ask from next: the source the
    /// host opens first (a log its command names, else its own output); with `own`, the item's own output, which is
    /// what a reader follows once the host has answered from it in a log's place (an offset means one source).
    public func taskLog(_ sessionId: String, taskId: String, from: Int? = nil, own: Bool = false) async throws -> Methods.SessionTaskLog.Output {
        let params: Methods.SessionTaskLog.Params = own
            ? .init(sessionId: sessionId, taskId: taskId, from: from)
            : .init(sessionId: sessionId, taskId: taskId, from: from, source: 0, first: true)
        return try await request(Methods.SessionTaskLog.self, params)
    }

    /// A thread's own expected finish (`eta.get`); nil from a host with no basis for one.
    public func threadEta(_ sessionId: String) async throws -> ThreadEta? {
        try await request(Methods.EtaGet.self, .init(sessionId: sessionId)).eta
    }

    /// One page of the master's timeline (`batch.timeline`), newest first; `before` asks for the next older one.
    public func timeline(_ masterId: String, before: Int? = nil) async throws -> BatchTimeline {
        try await request(Methods.BatchTimeline.self, .init(masterId: masterId, before: before))
    }
}
