import Foundation
import Observation
import TempCodeContract

/// The messages his threads hold for their next turns (the host's queue), by thread: read as the thread shows
/// (`EnvironmentClient.loadQueue`), kept by the queue push, which carries a thread's whole list.
@MainActor @Observable
public final class WaitingMessages {
    private var bySession: [String: [QueuedMessage]] = [:]

    public init() {}

    public func items(_ sessionId: String) -> [QueuedMessage] { bySession[sessionId] ?? [] }

    func take(_ items: [QueuedMessage], of sessionId: String) {
        let next = items.isEmpty ? nil : items
        if bySession[sessionId] != next { bySession[sessionId] = next }
    }
}

/// What the phone's list of waiting messages shows and offers (the desktop's chrome/MessageQueue.tsx, rule for rule).
public enum QueueRules {
    /// On a queued thread its stored first message is the transcript's row; anywhere else every item shows.
    public static func shown(_ items: [QueuedMessage], status: SessionStatus?) -> [QueuedMessage] {
        status == .queued ? items.filter { $0.stored != true } : items
    }

    /// A message that is the /compact command: it runs between turns, never as words inside one.
    static func isCompact(_ item: QueuedMessage) -> Bool {
        guard item.forward != true else { return false }
        return item.text.trimmingCharacters(in: .whitespacesAndNewlines).split(whereSeparator: \.isWhitespace).first == "/compact"
    }

    /// The rows Send now cannot move, by the host's rule: a `/compact` while a turn is live, anything behind one, and
    /// a board's order while the thread waits on his answer. A paused thread's all wait for Continue.
    public static func held(_ items: [QueuedMessage], status: SessionStatus?) -> Set<String> {
        if status == .paused { return Set(items.map(\.id)) }
        let live = status == .running || status == .starting || status == .waiting
        var held: Set<String> = []
        var behind = false
        for item in items {
            let compact = isCompact(item)
            if behind || (compact && live) || (status == .waiting && item.order == true) { held.insert(item.id) }
            behind = behind || compact
        }
        return held
    }

    /// The whole queue's order after the shown rows moved: a hidden one keeps its place, the shown fill the rest (the
    /// host puts an id left out at the end).
    public static func order(_ items: [QueuedMessage], shown: [String]) -> [String] {
        let moved = Set(shown)
        var next = shown.makeIterator()
        return items.map { moved.contains($0.id) ? next.next() ?? $0.id : $0.id }
    }

    /// What a message carries besides its words: "2 files", and the model it was sent with when it is not the thread's.
    public static func carries(_ item: QueuedMessage, model: (String) -> String) -> String? {
        let files = item.attachments?.count ?? 0
        let parts = [item.model.map(model), files > 0 ? "\(files) file\(files == 1 ? "" : "s")" : nil].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

extension EnvironmentClient {
    /// Reads the thread's waiting messages; what stands is kept when the read fails.
    public func loadQueue(_ sessionId: String) async {
        guard let items = try? await request(Methods.QueueList.self, .init(sessionId: sessionId)) else { return }
        waiting.take(items, of: sessionId)
    }

    /// Into the running turn now, or next where the agent app cannot be steered.
    public func sendNow(_ messageId: String, in sessionId: String) async throws {
        try await changeQueue { try await self.request(Methods.QueueSteer.self, .init(sessionId: sessionId, messageId: messageId)) }
    }

    public func removeQueued(_ messageId: String, in sessionId: String) async throws {
        try await changeQueue { try await self.request(Methods.QueueRemove.self, .init(sessionId: sessionId, messageId: messageId)) }
        waiting.take(waiting.items(sessionId).filter { $0.id != messageId }, of: sessionId)
    }

    public func editQueued(_ messageId: String, text: String, in sessionId: String) async throws {
        try await changeQueue { try await self.request(Methods.QueueUpdate.self, .init(sessionId: sessionId, messageId: messageId, text: text)) }
    }

    /// The new order shows at once; a refusal puts the host's back.
    public func orderQueue(_ order: [String], in sessionId: String) async throws {
        let before = waiting.items(sessionId)
        let place = Dictionary(uniqueKeysWithValues: order.enumerated().map { ($1, $0) })
        waiting.take(before.sorted { (place[$0.id] ?? .max) < (place[$1.id] ?? .max) }, of: sessionId)
        do {
            try await changeQueue { try await self.request(Methods.QueueReorder.self, .init(sessionId: sessionId, order: order)) }
        } catch {
            waiting.take(before, of: sessionId)
            throw error
        }
    }

    private func changeQueue<T>(_ call: () async throws -> T) async throws {
        if let block = operateBlock { throw ActionError.blocked(block) }
        do {
            _ = try await call()
        } catch {
            throw ActionError.wrap(error)
        }
    }
}
