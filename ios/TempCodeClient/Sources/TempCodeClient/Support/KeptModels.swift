import Foundation

/// One model per key for every place that draws it (the desk's panel and the phone's sheet show one thread's
/// Results through the same read and the same Undo): the first ask makes it, every later ask for the key gets
/// that one. The last `cap` keys asked for are kept; the one asked for longest ago goes first. Not observed.
public struct KeptModels<Model: AnyObject> {
    public let cap: Int
    private var models: [String: Model] = [:]
    /// Oldest first.
    private var order: [String] = []

    public init(cap: Int) {
        self.cap = max(1, cap)
    }

    public var count: Int { models.count }

    /// The key's model, made by `make` the first time.
    public mutating func model(for key: String, make: () -> Model) -> Model {
        if let kept = models[key] {
            if order.last != key {
                order.removeAll { $0 == key }
                order.append(key)
            }
            return kept
        }
        let made = make()
        models[key] = made
        order.append(key)
        while order.count > cap { models[order.removeFirst()] = nil }
        return made
    }

    /// Drops every kept model `drop` answers true for (a client replaced by Pair Again, a key whose access was lost).
    public mutating func removeAll(where drop: (Model) -> Bool) {
        let gone = Set(models.filter { drop($0.value) }.map(\.key))
        guard !gone.isEmpty else { return }
        for key in gone { models[key] = nil }
        order.removeAll { gone.contains($0) }
    }

    /// The key of a host's thread: the host's id and the thread's, which are unique only together.
    public static func key(host: String, thread: String) -> String { "\(host)\u{1f}\(thread)" }

    /// The key of a thread on one client object: a client replaced under the same host id (Pair Again) is another
    /// key, so nothing read through the old one is served through the new. Unique while the model holds the object.
    public static func key(instance: AnyObject, thread: String) -> String {
        key(host: String(UInt(bitPattern: ObjectIdentifier(instance).hashValue), radix: 16), thread: thread)
    }
}

/// One read of a revisioned list for every place that shows it (the panel's Results offer, its list, the sheet): the
/// revision asked for and the one the rows on screen were read at. A second ask for a revision already being read
/// joins that read; a push while a read is out queues one more, run when the first lands, so rows read before the
/// push never stand for it. A failed read applies nothing, and the next ask reads again.
public struct ReadRevision: Equatable, Sendable {
    /// The newest revision asked for.
    public private(set) var requested: Int?
    /// The revision the rows shown were read at.
    public private(set) var applied: Int?
    /// The revision the read out now asked for; nil with none out.
    public private(set) var reading: Int?

    public init() {}

    /// Asks for `rev`: true when a read must start now; false when one is out (it runs again on landing if `rev` is
    /// newer) or the rows are already at it.
    public mutating func ask(_ rev: Int) -> Bool {
        requested = max(requested ?? rev, rev)
        guard reading == nil, applied != requested else { return false }
        reading = requested
        return true
    }

    /// The read out landed (`ok`) or failed: true when another must start now, for a revision asked since it began.
    public mutating func landed(ok: Bool) -> Bool {
        guard let read = reading else { return false }
        reading = nil
        if ok { applied = read }
        guard ok, let wanted = requested, wanted != read else { return false }
        reading = wanted
        return true
    }
}
