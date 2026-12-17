import Foundation
import TempCodeContract

/// Keep the draft separate from its picker tag. A new account can offer the very same key,
/// but only choosing it again may bind the draft to the new directory.
public struct JobSectorSelection: Sendable {
    public enum Tag: Hashable, Sendable {
        case none, unavailable, sector(String)
    }

    public private(set) var key: String?
    public private(set) var directory: SectorDirectory?
    private var host: String?

    public init() {}

    public func tag(in read: SectorRead?, host: String) -> Tag {
        guard let key else { return .none }
        guard self.host == host else { return .unavailable }
        switch (read, directory) {
        case (.ready(let current), let previous?):
            return current.accepts(key, from: previous) ? .sector(key) : .unavailable
        case (.legacy, nil) where SectorDirectory.legacy.contains(key):
            return .sector(key)
        default:
            return .unavailable
        }
    }

    /// Only a picker action changes the draft. Ignore a tag that is no longer offered.
    @discardableResult
    public mutating func choose(_ tag: Tag, in read: SectorRead?, host: String) -> Bool {
        switch tag {
        case .unavailable: return false
        case .none: self = Self()
        case .sector(let key):
            var next = Self()
            next.key = key
            next.host = host
            if case .ready(let value) = read { next.directory = value }
            guard next.tag(in: read, host: host) == tag else { return false }
            self = next
        }
        return true
    }

    /// The host resolves legacy support before checking LifeOS. An older host may never send a status.
    public static func visibleRead(_ result: SectorRead?, lifeos: LifeosStatus.Lifeos?) -> SectorRead? {
        if result == .legacy { return .legacy }
        switch lifeos {
        case nil, .connecting: return nil
        default: return result
        }
    }

    public enum Feedback: Equatable, Sendable {
        case note(String)
        case failedRead
    }

    public static func feedback(for tag: Tag, read: SectorRead?, host: HostState?) -> Feedback? {
        if let host, !host.link.takesWork { return .note(host.words().sentence) }
        switch read {
        case nil: return .note("Loading sectors…")
        case .offline: return .failedRead
        case .denied: return .note("LifeOS sectors are unavailable.")
        case .ready, .legacy:
            return tag == .unavailable ? .note("Choose a sector or select None.") : nil
        }
    }

    /// Keep the failure through a reconnect, but never quote a former account's response.
    public struct CreateFailure: Sendable {
        private let detail: String
        private let owner: String?

        public init(_ detail: String, lifeos: LifeosStatus.Lifeos?) {
            self.detail = detail
            owner = Self.ownerID(lifeos)
        }

        public func message(for lifeos: LifeosStatus.Lifeos?) -> String {
            guard owner == Self.ownerID(lifeos) else {
                return "Couldn’t confirm creation. Check Jobs first."
            }
            return detail
        }

        private static func ownerID(_ lifeos: LifeosStatus.Lifeos?) -> String? {
            guard case .connected(let session) = lifeos else { return nil }
            return session.ownerId
        }
    }
}
