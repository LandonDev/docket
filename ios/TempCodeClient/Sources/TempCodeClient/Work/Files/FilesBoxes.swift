import Foundation
import Observation

/// One file's own value, observed alone: a tile's picture or a row's copy progress. A view holds its box, so a
/// write to one file's box redraws that file and no other; a write of the value it holds notifies no one.
@MainActor @Observable
public final class FileBox<Value: Equatable & Sendable> {
    public private(set) var value: Value?

    init(_ value: Value?) { self.value = value }

    func set(_ new: Value?) {
        if value != new { value = new }
    }
}

/// The keys used most lately, at most `cap`: a touch puts a key last and answers the keys it pushed out, oldest
/// first. What Files keeps of folders and pictures for a run stays this size.
public struct RecentKeys: Equatable, Sendable {
    public let cap: Int
    public private(set) var order: [String] = []

    public init(cap: Int) { self.cap = cap }

    @discardableResult
    public mutating func touch(_ key: String) -> [String] {
        if let at = order.firstIndex(of: key) { order.remove(at: at) }
        order.append(key)
        guard order.count > cap else { return [] }
        let out = Array(order.prefix(order.count - cap))
        order.removeFirst(out.count)
        return out
    }

    public mutating func remove(_ key: String) {
        order.removeAll { $0 == key }
    }

    public mutating func removeAll() {
        order = []
    }
}
