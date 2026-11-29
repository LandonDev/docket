import Foundation

/// The iPad desk's memory of which projects had a shelf the last time their strip was drawn, so the strip's second row
/// is there at first paint where it will be, and absent where it will not (`ThreadStripRules.shelfRow`). Keyed by the
/// shell's project key, which names the host and the project (or their link). It holds the projects that had one,
/// newest last, at most `limit`; a project not held had none, or was never seen.
public struct StripShelfMemory: Sendable, Hashable {
    public static let key = "desk.strip.shelf"
    public static let limit = 200

    /// Oldest first, newest last. A walk of at most `limit` keys per call.
    private var keys: [String] = []

    public init() {}

    /// What `data()` wrote; anything else is an empty memory.
    public init(data: Data?) {
        guard let data, let keys = try? JSONDecoder().decode([String].self, from: data) else { return }
        self.keys = Array(keys.suffix(Self.limit))
    }

    public func data() -> Data? { try? JSONEncoder().encode(keys) }

    public var count: Int { keys.count }

    public func had(_ project: String) -> Bool { keys.contains(project) }

    /// The project's shelf as last drawn: one with chips becomes the newest entry (past the bound the oldest goes); one
    /// without is dropped.
    public mutating func drew(_ project: String, shelf: Bool) {
        keys.removeAll { $0 == project }
        guard shelf else { return }
        keys.append(project)
        if keys.count > Self.limit { keys.removeFirst(keys.count - Self.limit) }
    }
}

/// One desk visit of a project's strip, as `StripShelfMemory` hears it. A project's roots come with each host's
/// catch-up, a linked project's from several, so a pass with one host's chips alone says nothing of the shelf. The
/// authoritative empty shelf is a desk pass with no shelf chip while every paired host has had a complete thread list
/// (`answered`: each client's `completeLists` past 0), so every host the project spans has supplied its roots. The
/// visit never clears a remembered yes while it lasts; at its end it writes no only if it saw that pass and the shelf
/// never had a chip. A pass outside the desk (compact, the split under the desk) writes nothing: that strip could not
/// draw the shelf row.
public struct StripShelfVisit: Sendable, Hashable {
    public let project: String
    /// The memory's answer when the visit began.
    public let remembered: Bool
    /// The desk drew a chip on the shelf this visit.
    public private(set) var shown = false
    /// The desk drew the strip with no shelf chip while every host had answered, this visit.
    public private(set) var answeredEmpty = false

    public init(project: String, remembered: Bool) {
        self.project = project
        self.remembered = remembered
    }

    /// Whether the desk holds the row for `project` on this pass. This visit's answer applies when it is the
    /// project's. Otherwise, on a strip's first pass for a project before any callback has begun its visit, the
    /// memory's applies, never another project's latch.
    public static func held(_ visit: StripShelfVisit?, project: String, remembered: () -> Bool) -> Bool {
        guard let visit, visit.project == project else { return remembered() }
        return visit.shown || visit.remembered
    }

    /// A pass of the strip. True when the memory should hear yes now: the first pass of the visit whose desk shelf
    /// has a chip.
    public mutating func saw(desk: Bool, shelf: Bool, answered: Bool) -> Bool {
        guard desk else { return false }
        if answered, !shelf { answeredEmpty = true }
        guard shelf, !shown else { return false }
        shown = true
        return true
    }

    /// What the visit's end writes. Yes if the shelf showed. No if the shelf never showed and the desk drew it empty
    /// after every host had answered. Nothing otherwise (a host still to answer, or the visit never in the desk).
    public var ending: Bool? { shown ? true : answeredEmpty ? false : nil }
}
