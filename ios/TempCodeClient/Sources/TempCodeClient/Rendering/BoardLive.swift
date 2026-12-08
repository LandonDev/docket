import Foundation

/// When a change on the master board may move (docs/IOS-DESIGN.md "Master:
/// the batch is the hero", "Motion"; the desktop's master/boardMotion.ts
/// `liveChange` and lib/ease.ts `BOARD_LIVE`; Landon: "animate smoothly when
/// they change, something that catches my attention… smooth and live"). A
/// change moves only when it arrived by itself, on a board that has stood a
/// moment, in an app he has been looking at. So nothing moves at a board's
/// first appearance (he opens it many times a day), for a change he made
/// himself (a tap, a scroll: answered at once), for the answer to a request
/// of his own however late it comes (Mark seen), or for what arrived while
/// the app was in the back: the "You last looked" rule says that, and it is
/// not replayed as forty animations. Time alone is no proof the board has
/// caught up: a first read or a reconnect may take any length, so the gate
/// stays shut until the reads the board is drawn from have answered
/// (`caught`), and through the drawing of what they brought. Times are
/// epoch milliseconds.
public struct BoardLive: Sendable, Equatable {
    /// How long a board has stood before anything on it moves.
    public static let openMs = 1_200
    /// How long after a touch or a scroll of his a change is his own act.
    public static let inputMs = 400
    /// How long after the app comes forward what arrives is catching up.
    public static let catchUpMs = 1_500
    /// More new rows than this in one change is a page read, not an arrival: they come in still.
    public static let bulk = 3

    /// What the board is drawn from: the batch's board (its head, rows and times) and the timeline (its Updates).
    public enum Read: Sendable, Hashable, CaseIterable { case board, timeline }

    private var openedAt: Int?
    private var shownAt = 0
    private var inputAt = 0
    private var asks = 0
    /// The reads still owed since the board was made or its host came back in reach.
    private var owed = Set(Read.allCases)

    public init() {}

    /// The board came before him (drawn, in front, at rest).
    public mutating func opened(now: Int) { openedAt = now }
    /// It left him: behind the chat, a sheet, another app.
    public mutating func closed() { openedAt = nil }
    /// The app came to the front.
    public mutating func shown(now: Int) { shownAt = now }
    /// An act of his the touch clock does not hear (a scroll that goes on).
    public mutating func input(now: Int) { inputAt = max(inputAt, now) }
    /// A request of his own went to the host (Mark seen): what its answer changes is his act, however long it takes.
    public mutating func asked() { asks += 1 }
    public mutating func answered(now: Int) {
        asks = max(0, asks - 1)
        input(now: now)
    }

    /// This read must answer again before anything on the board is news: its host is back in reach, or the board is
    /// back in front. (A board just made owes both.)
    public mutating func owe(_ read: Read) { owed.insert(read) }
    /// A read answered and its answer was laid in. One that was owed brought the catching up, which is drawn now
    /// and is no news to move for; one that was not (the batch moved, a renewal) is the news itself and stamps
    /// nothing.
    public mutating func caught(_ read: Read, now: Int) {
        if owed.remove(read) != nil { input(now: now) }
    }

    /// Whether a change that has just arrived may move. `touchedAt`: his last touch on the app.
    public func live(now: Int, touchedAt: Int = 0) -> Bool {
        guard let openedAt, asks == 0, owed.isEmpty else { return false }
        return now - openedAt >= Self.openMs && now - shownAt >= Self.catchUpMs && now - max(inputAt, touchedAt) >= Self.inputMs
    }

    /// A row as the list places it: its id, and the section it stands in.
    public struct Place: Sendable, Hashable {
        public let section: String
        public let id: String

        public init(section: String, id: String) {
            self.section = section
            self.id = id
        }
    }

    /// The rows that change section from `old` to `new`. A list draws such a move as one copy leaving its section and
    /// another arriving in the next at once, two copies for a moment, one over its new neighbour: a change that holds
    /// one is drawn in place, with no travel, as under Reduce Motion; rows that stay in their section keep their motion.
    public static func crossers(old: [Place]?, new: [Place]) -> Set<String> {
        guard let old else { return [] }
        let was = Dictionary(old.map { ($0.id, $0.section) }, uniquingKeysWith: { first, _ in first })
        return Set(new.compactMap { place in was[place.id].flatMap { $0 == place.section ? nil : place.id } })
    }

    /// Whether two rows that stay in one section change their order from `old` to `new` (a sort by finish, a row that
    /// moves up). The list draws such a move as the rows sliding through each other, one over the other for part of the
    /// travel, so the change is drawn in place, as under Reduce Motion. A row that only comes or goes is no reorder.
    public static func reordered(old: [Place]?, new: [Place]) -> Bool {
        guard let old else { return false }
        let now = Dictionary(new.map { ($0.id, $0.section) }, uniquingKeysWith: { first, _ in first })
        let was = Dictionary(old.map { ($0.id, $0.section) }, uniquingKeysWith: { first, _ in first })
        let kept = old.filter { now[$0.id] == $0.section }.map(\.id)
        let still = new.filter { was[$0.id] == $0.section }.map(\.id)
        return kept != still
    }

    /// Whether a change is drawn in place, with no travel: a row changes section (`crossers`) or two rows of one section
    /// change order (`reordered`); either would draw one row over another. Rows that only come or go still travel,
    /// their neighbours closing or opening the gap.
    public static func inPlace(old: [Place]?, new: [Place]) -> Bool {
        !crossers(old: old, new: new).isEmpty || reordered(old: old, new: new)
    }

    /// Whether the list's rows may travel for the change from `old` to `new` (in order): something was drawn
    /// before, a row came, left, or changed its place or its section (a thread that lands moves from Working to
    /// Landed though the list of ids reads the same), and no more than `bulk` rows are new by their ids.
    public static func arrival(old: [Place]?, new: [Place]) -> Bool {
        guard let old, !old.isEmpty, old != new else { return false }
        let known = Set(old.map(\.id))
        return new.count(where: { !known.contains($0.id) }) <= bulk
    }
}
