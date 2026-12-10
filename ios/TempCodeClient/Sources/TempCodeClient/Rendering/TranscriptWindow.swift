import Foundation

/// The numbers of the transcript's window: how many rows a cold open
/// shows, when the window grows as the reader scrolls back, by how much,
/// and when older rows are asked of the cache or the host.
///
/// The window once grew when its very top came on screen: the page joined
/// above the row the reader was looking at, in the middle of their fling,
/// and the view wrote the offset to hold their place. Now it grows while
/// the reader is still `lookAhead` rows from its top, by `page` rows the
/// thread already holds, so the join lands screens above what is on screen;
/// and older rows are fetched while a page of held rows still lies above
/// the window, so the next growth finds its rows waiting.
public enum TranscriptWindow {
    /// Rows a cold open shows.
    public static let cold = 75
    /// A row this close to the window's top coming on screen grows the window.
    public static let lookAhead = 25
    /// Rows the window grows by, and the held rows above it under which older ones are asked for.
    public static let page = 150

    /// The row at `index` (in the whole list) is near enough to the window's top (`start`) to grow it.
    public static func reaches(index: Int, start: Int) -> Bool {
        index >= start && index - start < lookAhead
    }

    /// How many rows the window shows once it has grown: a page more, or every row held above when fewer are.
    public static func grown(shown: Int, above: Int) -> Int {
        shown + min(page, max(0, above))
    }

    /// Whether older rows are asked for now: fewer than a page of held rows
    /// would lie above the window, the thread has more, and no page is on its way.
    public static func asksOlder(above: Int, moreBefore: Bool, loading: Bool) -> Bool {
        above < page && moreBefore && !loading
    }

    /// How far the rows on screen moved when rows joined above them: the
    /// anchor row's top before and after. The list's bounds move by this
    /// much, and only when it is more than half a point: a write that
    /// changes nothing is no write.
    public static func correction(anchorTopBefore: Double, after: Double) -> Double? {
        let shift = after - anchorTopBefore
        return abs(shift) > 0.5 ? shift : nil
    }

    /// The reach by distance, beside the reach by rows: the window grows
    /// while its top is still this far above the screen's top edge, and
    /// further the faster the reader scrolls (`speed`, points a second), so
    /// a fling finds its rows laid out before it arrives. A screen and a
    /// quarter, never under 700 pt; 0.6 s of travel more; 2,400 pt at most.
    public static func reaches(distance: Double, viewport: Double, speed: Double) -> Bool {
        distance <= min(2400, max(1.25 * viewport, 700) + 0.6 * max(0, speed))
    }
}

/// A page joining above the reader, from the hold to the list's settled
/// layout. The list's content grows above the anchor row; the list may
/// move its own offset for that, wholly, partly or not at all, and may lay
/// the new rows out in more than one pass. So the join reads the anchor's
/// top in the content and the list's offset at the hold and at every
/// layout pass, and asks for the one shift that keeps the anchor where it
/// was on screen: what the anchor moved, less what the offset already
/// moved. The old rule shifted by the anchor's move alone, so a list that
/// had moved its offset itself was moved twice, a jump the height of the
/// page.
///
/// The offset between two readings is the list's own doing only when the
/// reader's scroll cannot have moved it: the reader is still, or the run
/// loop has not slept since the last reading (`fresh`, a fling's step
/// comes on a wake). A pass that fails both ends the join and writes
/// nothing; before the landing it falls back to the anchor's move alone.
public struct WindowJoin: Sendable, Equatable {
    /// How long after the landing later passes are still the join's.
    public static let window: Double = 0.3
    /// How long a hold waits for its rows before it is dropped.
    public static let patience: Double = 1

    public private(set) var top: Double
    public private(set) var offset: Double
    public private(set) var landedAt: Double?
    public private(set) var fresh = true
    let heldAt: Double

    /// The hold: the anchor's top in the content and the list's offset, at `now`.
    public init(top: Double, offset: Double, at now: Double) {
        self.top = top
        self.offset = offset
        heldAt = now
    }

    /// The run loop slept: the next offset read may hold a step of the reader's scroll.
    public mutating func turnEnded() { fresh = false }

    /// A layout pass. `top` is the anchor's top now (nil when the list has
    /// no frame for it), `grown` whether the list holds the joined rows,
    /// `moving` the reader's own scroll. `shift` moves the list's bounds;
    /// `over` ends the join.
    public mutating func laidOut(top: Double?, offset: Double, grown: Bool, moving: Bool, at now: Double) -> (shift: Double?, over: Bool) {
        let known = fresh || !moving
        guard let landedAt else {
            guard grown, let top else { return (nil, now - heldAt > Self.patience) }
            let shift = TranscriptWindow.correction(anchorTopBefore: self.top, after: top - (known ? offset - self.offset : 0))
            read(top: top, offset: offset + (shift ?? 0))
            self.landedAt = now
            return (shift, false)
        }
        guard now - landedAt <= Self.window, known, let top else { return (nil, true) }
        let shift = TranscriptWindow.correction(anchorTopBefore: self.top, after: top - (offset - self.offset))
        read(top: top, offset: offset + (shift ?? 0))
        return (shift, false)
    }

    private mutating func read(top: Double, offset: Double) {
        self.top = top
        self.offset = offset
        fresh = true
    }
}

/// How fast the reader scrolls, from the offsets read as rows come on
/// screen. A reading older than a quarter second is a new start: the
/// reader stopped in between.
public struct ScrollSpeed: Sendable, Equatable {
    public private(set) var pointsPerSecond: Double = 0
    private var last: (offset: Double, at: Double)?

    public init() {}

    public mutating func note(offset: Double, at now: Double) {
        defer { last = (offset, now) }
        guard let last, now - last.at <= 0.25 else { pointsPerSecond = 0; return }
        guard now - last.at >= 0.004 else { return }
        pointsPerSecond = abs(offset - last.offset) / (now - last.at)
    }

    /// The view moved the offset itself (a join's shift): not the reader's travel.
    public mutating func shifted(by shift: Double) {
        if let last { self.last = (last.offset + shift, last.at) }
    }

    public static func == (a: ScrollSpeed, b: ScrollSpeed) -> Bool {
        a.pointsPerSecond == b.pointsPerSecond && a.last?.offset == b.last?.offset && a.last?.at == b.last?.at
    }
}

/// Growths in a row: a fling to the top may grow the window `most` times
/// back to back, each after the one before has settled in the list; then
/// it waits `settle` seconds with no growth before the next.
public struct GrowthChain: Sendable, Equatable {
    public static let most = 4
    public static let settle: Double = 0.3
    public private(set) var count = 0
    private var lastAt: Double?

    public init() {}

    /// Whether the window may grow at `now`; a yes counts the growth.
    public mutating func grows(at now: Double) -> Bool {
        if let lastAt, now - lastAt >= Self.settle { count = 0 }
        guard count < Self.most else { return false }
        count += 1
        lastAt = now
        return true
    }
}

/// A drag toward older rows puts the keyboard away: 16 pt of the finger
/// moving down with the keyboard up, once a drag. The list's own
/// interactive dismissal waits for the finger to reach the keyboard, far
/// below where a reader starts a scroll back.
public enum KeyboardDrag {
    public static let distance: Double = 16

    /// `translation` is the finger's travel down the screen since the drag
    /// began; `dismissed` whether this drag already put the keyboard away.
    public static func dismisses(translation: Double, keyboardUp: Bool, dismissed: Bool) -> Bool {
        keyboardUp && !dismissed && translation >= distance
    }
}
