import Foundation
import TempCodeContract

/// One thread about a LifeOS item, as LifeOS keeps it (`workLinks:byEntity`, src/main/server/work/lifeos/links.ts): the
/// host that runs the thread writes the link when a thread starts from the item.
public nonisolated struct ItemLink: Codable, Hashable, Sendable {
    public var threadId: String
    /// The computer the thread lives on, by its environment id.
    public var host: String
    public var title: String
    /// `open`, or `done` once the thread finished the item's work.
    public var state: String
    public var at: Double

    public init(threadId: String, host: String, title: String, state: String = "open", at: Double) {
        self.threadId = threadId
        self.host = host
        self.title = title
        self.state = state
        self.at = at
    }
}

/// The threads about an item, as its New Thread sheet lists them.
public nonisolated enum ItemThreads {
    public static let query = "workLinks:byEntity"

    /// The LifeOS row a chip names, for the kinds LifeOS links threads to (the host's `entityOf`); nil for the rest
    /// (a person, a file, a selection).
    public struct Entity: Hashable, Sendable {
        public var table: String
        public var id: String
    }

    public struct Row: Hashable, Sendable, Identifiable {
        public var environmentId: String
        public var sessionId: String
        public var title: String
        public var at: Double
        public var done: Bool
        public var id: String { "\(environmentId)|\(sessionId)" }
    }

    /// What this device knows of a linked thread now.
    public enum Known: Hashable, Sendable {
        /// Its computer holds it, under this title.
        case here(title: String)
        /// Its computer has listed its threads and has no such one: deleted, its link left behind.
        case gone
        /// Its computer is paired but has not said (asleep, still connecting): the link's own title stands.
        case unheard
        /// Its computer is not paired here: nothing could open it.
        case unpaired
    }

    public static func entity(_ chip: ContextChip) -> Entity? {
        guard case .object(let ref) = chip.ref, ref.at == "lifeos", !ref.id.isEmpty else { return nil }
        switch ref.table {
        case .tasks, .mailThreads, .events, .chats: return Entity(table: ref.table.rawValue, id: ref.id)
        default: return nil
        }
    }

    /// The rows to show: open ones first, then the newest, each thread once, less those that nothing here can open.
    public static func rows(_ links: [ItemLink], known: (_ host: String, _ threadId: String) -> Known) -> [Row] {
        var seen = Set<String>()
        return links
            .sorted { ($0.state == "open" ? 0 : 1, -$0.at) < ($1.state == "open" ? 0 : 1, -$1.at) }
            .compactMap { link in
                guard seen.insert("\(link.host)|\(link.threadId)").inserted else { return nil }
                let title: String
                switch known(link.host, link.threadId) {
                case .here(let now): title = now.isEmpty ? link.title : now
                case .unheard: title = link.title
                case .gone, .unpaired: return nil
                }
                return Row(environmentId: link.host, sessionId: link.threadId, title: title.isEmpty ? "Untitled" : title, at: link.at, done: link.state != "open")
            }
    }
}
