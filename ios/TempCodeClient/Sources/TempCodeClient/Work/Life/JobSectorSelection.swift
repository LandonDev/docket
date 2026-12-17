import Foundation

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

    public static func feedback(for tag: Tag, read: SectorRead?, host: HostState?) -> String? {
        if let host, !host.link.takesWork { return host.words().sentence }
        switch read {
        case nil: return "Loading sectors…"
        case .offline: return "Couldn’t load sectors."
        case .denied: return "LifeOS sectors are unavailable."
        case .ready, .legacy:
            return tag == .unavailable ? "Choose a sector or select None." : nil
        }
    }
}
