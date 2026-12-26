import Foundation

/// The unsent words of his threads, saved on this device by host and thread. Bounded at `limit`, the least recently
/// written dropped first; a save that does not read comes back empty.
public struct ThreadDrafts: Sendable, Equatable {
    public static let key = "thread.drafts.v1"
    public static let limit = 60

    private struct Entry: Codable, Sendable, Equatable {
        var key: String
        var words: String
    }

    /// Oldest first.
    private var entries: [Entry] = []

    public init(saved: Data? = nil) {
        entries = saved.flatMap { try? JSONDecoder().decode([Entry].self, from: $0) } ?? []
    }

    public var data: Data? { try? JSONEncoder().encode(entries) }

    public func words(_ key: String) -> String? { entries.last { $0.key == key }?.words }

    /// What a box holds now: the same words keep their place, new ones become the newest, white space alone leaves.
    public mutating func keep(_ words: String, for key: String) {
        guard words.unicodeScalars.contains(where: { !CharacterSet.whitespacesAndNewlines.contains($0) }) else { return entries.removeAll { $0.key == key } }
        guard self.words(key) != words else { return }
        entries.removeAll { $0.key == key }
        entries.append(Entry(key: key, words: words))
        if entries.count > Self.limit { entries.removeFirst(entries.count - Self.limit) }
    }
}
