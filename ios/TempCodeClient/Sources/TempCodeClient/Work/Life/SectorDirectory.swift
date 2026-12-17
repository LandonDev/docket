import Foundation

/// String keys stay separate from LifeKit's six-case Sector.
public struct SectorDirectory: Codable, Hashable, Sendable {
    public struct Row: Codable, Hashable, Sendable {
        public let key: String
        public let label: String
        public let order: Int
        public let taskPrefix: String
        public let builtIn: Bool
        public let archivedAt: Int?
    }

    public let issuer: String
    public let ownerId: String
    public let session: String
    public let version: Int
    public let revision: Int?
    public let canManage: Bool
    public let rows: [Row]

    public static let legacy = ["cosmic", "hypixel", "purdue", "ref", "unify", "life"]
    public var active: [Row] { rows.filter { $0.archivedAt == nil } }

    public func verified(owner: String) -> Bool {
        guard version == 1, !issuer.isEmpty, !session.isEmpty, ownerId == owner, !owner.isEmpty,
              canManage == (revision != nil), (revision ?? 0) >= 0, rows.count <= 128,
              Set(rows.map(\.key)).count == rows.count else { return false }
        let count = active.count
        return rows.enumerated().allSatisfy { index, row in
            let valid = row.builtIn ? Self.legacy.contains(row.key) :
                row.key.hasPrefix("s_") && row.key.utf8.count == 26 &&
                row.key.dropFirst(2).allSatisfy { "0123456789abcdef".contains($0) }
            return valid && (1...80).contains(row.label.unicodeScalars.count) &&
                (index < count ? row.archivedAt == nil && row.order == index : !row.builtIn && canManage)
        }
    }

    /// The picker and the final read before create must agree on the account and the reviewed revision.
    public func accepts(_ key: String, from previous: Self) -> Bool {
        issuer == previous.issuer && ownerId == previous.ownerId && session == previous.session &&
            revision == previous.revision && verified(owner: previous.ownerId) &&
            active.contains { $0.key == key && ($0.builtIn || canManage) }
    }
}

public enum SectorRead: Equatable, Sendable {
    case legacy, offline, denied, ready(SectorDirectory)

    public static func resolve(_ value: SectorDirectory?, code: String?, owner: String) -> Self {
        if code == "unsupported-version" || code == "sector-version-required" { return .legacy }
        if code == "unreachable" { return .offline }
        guard code == nil, let value, value.verified(owner: owner) else { return .denied }
        return .ready(value)
    }
}
