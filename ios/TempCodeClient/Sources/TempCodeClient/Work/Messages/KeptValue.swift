import Foundation

/// One value worked out from its inputs and kept until they change: a screen holds it in `@State` and asks it in its
/// body, so a sort or a merge runs again only when what it is made from moved, not on every key, tick or selection.
/// Not observed: asking it tells no view anything, and a body that asks it writes no observed state.
public final class KeptValue<Key: Equatable, Value> {
    private var key: Key?
    private var value: Value?

    public init() {}

    /// The kept value when `key` equals the last one asked with; else `make`'s, kept in its place.
    public func value(for key: Key, _ make: () -> Value) -> Value {
        if let value, self.key == key { return value }
        let made = make()
        self.key = key
        value = made
        return made
    }
}

/// A message's shown words (`MessagesRules.shownWords`) by message id, while its words and files stay the same.
/// Shared by every conversation behind a lock; a bound keeps a long run from growing it without end.
enum ShownWords {
    private struct Entry {
        var text: String
        var names: [String]
        var words: String
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var entries: [String: Entry] = [:]

    static func kept(id: String, text: String, names: [String], _ make: () -> String) -> String {
        lock.lock()
        if let entry = entries[id], entry.text == text, entry.names == names {
            lock.unlock()
            return entry.words
        }
        lock.unlock()
        let words = make()
        lock.lock()
        if entries.count >= 2000 { entries.removeAll() }
        entries[id] = Entry(text: text, names: names, words: words)
        lock.unlock()
        return words
    }
}
