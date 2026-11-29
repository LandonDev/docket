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

/// One read of a revisioned list for every place that shows it (the panel's Results offer, its list): the stamp
/// asked for and the one the rows on screen were read at. A stamp is the list's revision and the link's generation
/// (how many times the host's link has come up), so a link coming up is a new stamp even at the same revision. A
/// second ask for a stamp already being read joins that read; an ask for a newer stamp while a read is out queues one
/// more, run when the first lands, whether the first read failed or not, so a read made before the link came up never
/// stands for the link that did. A failed read applies nothing; with nothing newer asked, the next ask reads again.
public struct ReadRevision: Equatable, Sendable {
    /// A list's revision and the host link's generation.
    public struct Stamp: Comparable, Hashable, Sendable {
        public var rev: Int
        public var link: Int

        public init(rev: Int, link: Int = 0) {
            self.rev = rev
            self.link = link
        }

        public static func < (a: Stamp, b: Stamp) -> Bool { (a.link, a.rev) < (b.link, b.rev) }
    }

    /// The newest stamp asked for.
    public private(set) var requested: Stamp?
    /// The stamp the rows shown were read at.
    public private(set) var applied: Stamp?
    /// The stamp the read out now asked for; nil with none out.
    public private(set) var reading: Stamp?

    public init() {}

    /// Asks for `stamp`: true when a read must start now; false when one is out (a newer stamp runs again when it
    /// lands) or the rows are already at it.
    public mutating func ask(_ stamp: Stamp) -> Bool {
        requested = max(requested ?? stamp, stamp)
        guard reading == nil, applied != requested else { return false }
        reading = requested
        return true
    }

    /// Asks for a revision alone, the link's generation 0.
    public mutating func ask(_ rev: Int) -> Bool { ask(Stamp(rev: rev)) }

    /// The read out landed (`ok`) or failed: true when another must start now, for a newer stamp asked since it began.
    public mutating func landed(ok: Bool) -> Bool {
        guard let read = reading else { return false }
        reading = nil
        if ok { applied = read }
        guard let wanted = requested, wanted > read else { return false }
        reading = wanted
        return true
    }
}

/// Only a key's latest ask may land: each ask takes a ticket from one serial that only grows, and a key's ticket is
/// kept only while its request can still publish (`finish` drops it), so a read made before the link came up that
/// answers late never lands over the one made after, and nothing is kept for a key with nothing in flight.
public struct LatestAsk<Key: Hashable & Sendable>: Sendable {
    private var serial = 0
    private var tickets: [Key: Int] = [:]

    public init() {}

    /// A new ask for `key`: its ticket.
    public mutating func next(_ key: Key) -> Int {
        serial &+= 1
        tickets[key] = serial
        return serial
    }

    /// Whether `ticket` is still the latest ask for `key`: only then does its answer land.
    public func isLatest(_ key: Key, _ ticket: Int) -> Bool {
        tickets[key] == ticket
    }

    /// The ask with `ticket` is over (landed, failed or cancelled): its key keeps nothing if it was the latest.
    public mutating func finish(_ key: Key, _ ticket: Int) {
        if tickets[key] == ticket { tickets[key] = nil }
    }

    /// The key was refused (a revoked host): nothing in flight lands.
    public mutating func clear() { tickets = [:] }

    /// The keys with an ask in flight.
    public var count: Int { tickets.count }
}
