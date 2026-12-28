import Foundation
import TempCodeContract

/// What the thread's sheet asks of the host. Each call a host from before it refuses as unknown answers nil, and
/// the sheet falls back or leaves the row out; any other failure is thrown.
extension EnvironmentClient {
    /// What the thread and its subagents run now, thing by thing; nil from a host with no running book.
    public func running(_ sessionId: String) async throws -> Methods.RunningGet.Output? {
        try await known { try await self.request(Methods.RunningGet.self, .init(scope: .object(.init(thread: sessionId)))) }
    }

    /// His Stop on one thing. Thrown: the host's own reason when it did not stop.
    public func stop(_ stop: ThreadRun.Stop, in sessionId: String) async throws {
        if let block = operateBlock { throw ActionError.blocked(block) }
        switch stop {
        case .thing(let id):
            let answer = try await request(Methods.RunningStop.self, .init(thing: id, scope: .object(.init(thread: sessionId))))
            if !answer.stopped { throw ActionError.refused(message: answer.why ?? "It is still running", forbidden: false) }
        case .task(let id):
            _ = try await request(Methods.SessionStopTask.self, .init(sessionId: sessionId, taskId: id))
        }
    }

    /// Compact the thread's context now (the composer's meter).
    public func compact(_ sessionId: String) async throws {
        if let block = operateBlock { throw ActionError.blocked(block) }
        _ = try await request(Methods.SessionCompact.self, .init(sessionId: sessionId))
    }

    /// The thread's newest review with its rounds; nil with none, or from a host that keeps none.
    public func review(_ sessionId: String) async throws -> Methods.ReviewsView.Value? {
        try await known { try await self.request(Methods.ReviewsView.self, .init(sessionId: sessionId)) } ?? nil
    }

    /// The files the thread changed since he last kept them: what Undo would take back.
    public func undoable(_ sessionId: String) async throws -> Methods.CheckpointStatus.Output? {
        try await known { try await self.request(Methods.CheckpointStatus.self, .init(sessionId: sessionId, repos: true)) }
    }

    public func undoChanges(_ sessionId: String) async throws -> Methods.CheckpointUndo.Output {
        if let block = operateBlock { throw ActionError.blocked(block) }
        return try await request(Methods.CheckpointUndo.self, .init(sessionId: sessionId, repos: true))
    }

    public func keepChanges(_ sessionId: String) async throws {
        if let block = operateBlock { throw ActionError.blocked(block) }
        _ = try await request(Methods.CheckpointKeep.self, .init(sessionId: sessionId, repos: true))
    }

    private func known<T>(_ call: () async throws -> T) async throws -> T? {
        do {
            return try await call()
        } catch {
            if HostCan.saysUnknown(error) { return nil }
            throw error
        }
    }
}
