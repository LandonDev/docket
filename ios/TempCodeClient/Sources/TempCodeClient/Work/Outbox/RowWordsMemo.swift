import Foundation
import Synchronization
import TempCodeContract

/// An Outbox row's two lines, kept per item: a row's body, Select's summary, a held page's title and the request
/// sheet all ask for them on every pass. Keyed by the item's ref and checked against the whole item, so an edit or a
/// state change made without a new `updatedAt` is never read stale. Bounded: past `limit` refs it starts over.
enum RowWordsMemo {
    typealias Words = (title: String, line: String?)

    private struct Kept { var item: OutboxItem; var title: String; var line: String? }

    static let limit = 256
    private static let kept = Mutex<[String: Kept]>([:])

    nonisolated static func words(_ item: OutboxItem, _ make: () -> Words) -> Words {
        let key = OutboxModel.key(item.ref)
        if let hit = kept.withLock({ $0[key] }), hit.item == item { return (hit.title, hit.line) }
        let words = make()
        kept.withLock { kept in
            if kept.count >= limit, kept[key] == nil { kept.removeAll(keepingCapacity: true) }
            kept[key] = Kept(item: item, title: words.title, line: words.line)
        }
        return words
    }

    /// How many items are kept (tests).
    nonisolated static var count: Int { kept.withLock { $0.count } }
}
