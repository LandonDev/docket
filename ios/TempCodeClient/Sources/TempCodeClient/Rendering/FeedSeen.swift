import Foundation
import Observation
import TempCodeContract

/// What he has seen of a master's account, on this screen (docs/LAYOUT.md "Master", "Seen and unseen"). The host
/// keeps the mark (`FeedSeen`, `batch.seen`), so the desktop and the phone agree; this file decides when this screen
/// moves it and which mark the board draws from. Its twin is src/renderer/src/surfaces/threads/master/feedSeen.ts.
///
/// - The split holds still for a visit. A visit starts when the board's Updates are on screen with the app in front,
///   and the mark is taken then (`drawn`). Whatever the host's mark does after that, the board draws from the one
///   taken: what was new when he arrived stays new until he leaves for `SeenRules.visitGapMs` or presses Mark seen.
///   A key that may only read takes the split as any other and moves nothing.
/// - A visit's mark comes from a board read answered in that visit. One that begins on the mark held from before
///   (the app kept in memory for hours while he read the board on the desktop) takes the host's newer marks as they
///   come, and holds still from the moment the board's read answers (`read`).
/// - An update is seen when it was before him, and only then: its own row on screen for `SeenRules.dwellMs` during
///   a visit, with him active inside `SeenRules.activeMs` (`SeenDwell`). The host is told that update's time
///   (`also`), so one he did not reach stays unseen whatever was seen above it.
/// - The mark's `at` (everything up to it seen) moves up through an unbroken run of seen updates from the oldest
///   unseen one, when the pages held go back to it and the timeline has confirmed each.
/// - Mark seen marks everything up to the newest update known at the press. The split goes when the host has
///   answered, not before.
/// - A look of at least the dwell tells the host when he looked (the mark itself stays where it is).

extension FeedSeen {
    /// Whether the master's update of time `at` is unseen by this mark (`updateUnseen`).
    public func unseen(_ at: Int) -> Bool {
        at > self.at && !(also?.contains(at) ?? false)
    }

    /// Whether this is the newer of two answers about one master's mark (`newerSeen`). `at` only moves forward, and
    /// above one `at` the updates seen one by one only grow in number, so a mark with fewer is the older answer
    /// whatever its clock says (two calls can land in one millisecond).
    public func newer(than held: FeedSeen) -> Bool {
        if at != held.at { return at > held.at }
        let more = also?.count ?? 0, had = held.also?.count ?? 0
        return more != had ? more > had : lookedAt > held.lookedAt
    }
}

public enum SeenRules {
    /// How long an update must be on screen, in front, before it counts as seen.
    public static let dwellMs = 1_500
    /// How long he must be away from the board before the next look is a new visit.
    public static let visitGapMs = 60_000
    /// How recent a touch must be for what is on screen to count as read.
    public static let activeMs = 20_000
    /// The most updates one `batch.seen` names in `also` (`FEED_SEEN_CALL_MAX`).
    public static let callMax = 200
}

/// One master's visits on this screen. Pure but for its clock, so its tests need no view.
@MainActor @Observable
public final class SeenVisit {
    public struct Deps {
        /// The host's mark; nil before it said, and on a host that keeps none.
        public var host: @MainActor () -> FeedSeen?
        /// Tell the host his screens have shown every update of the master's up to `at`, and each of the ones in
        /// `also`; its answer is the mark it keeps.
        public var mark: @MainActor (_ at: Int, _ also: [Int]) async throws -> FeedSeen
        /// The times of the master's updates the timeline has confirmed.
        public var updates: @MainActor () -> [Int]
        /// The pages held go back to `mark`: no update newer than it is still on the host.
        public var whole: @MainActor (_ mark: Int) -> Bool
        public var now: @MainActor () -> Int

        public init(
            host: @escaping @MainActor () -> FeedSeen?,
            mark: @escaping @MainActor (_ at: Int, _ also: [Int]) async throws -> FeedSeen,
            updates: @escaping @MainActor () -> [Int],
            whole: @escaping @MainActor (_ mark: Int) -> Bool,
            now: @escaping @MainActor () -> Int
        ) {
            self.host = host
            self.mark = mark
            self.updates = updates
            self.whole = whole
            self.now = now
        }
    }

    private var taken: FeedSeen?
    /// The mark taken came from what was held, not from a read answered in this visit: the host's next mark replaces it.
    @ObservationIgnored private var provisional = false
    /// No board read has answered since the last visit ended.
    @ObservationIgnored private var owed = true
    /// Bumped when the host's mark moves between visits, so a view drawing it redraws.
    private var hostMoves = 0
    @ObservationIgnored private let deps: Deps
    /// When the visit in flight began; nil between visits.
    @ObservationIgnored private var since: Int?
    /// When the last visit ended; nil before the first.
    @ObservationIgnored private var leftAt: Int?
    /// The updates that have been before him this visit, by their times.
    @ObservationIgnored private var shownAt = Set<Int>()
    /// What was last asked of the host, so the same rows ask once.
    @ObservationIgnored private var asked = ""
    @ObservationIgnored private var may = true
    /// How many times a view drawing `drawn` was told to redraw (the desktop's listeners).
    @ObservationIgnored private(set) var draws = 0
    /// The last call to the host started by `looked` or `advance`; tests await it.
    @ObservationIgnored private(set) var calls: Task<Void, Never>?

    public init(deps: Deps) {
        self.deps = deps
    }

    /// The mark the board draws from: the one taken for this visit (or the last), else the host's.
    public var drawn: FeedSeen? {
        _ = hostMoves
        return taken ?? deps.host()
    }

    /// Whether this screen's key may move the mark.
    public func allow(_ may: Bool) {
        self.may = may
    }

    private static func same(_ a: FeedSeen?, _ b: FeedSeen?) -> Bool {
        guard let a, let b else { return a == nil && b == nil }
        return a.at == b.at && a.lookedAt == b.lookedAt && (a.also ?? []) == (b.also ?? [])
    }

    private func take(_ next: FeedSeen?) {
        if Self.same(next, taken) { return }
        taken = next
        draws += 1
    }

    /// The Updates came on screen in front with him there (`true`), or stopped being so (`active`: he touched the
    /// screen inside `SeenRules.activeMs`). True when a new visit began.
    @discardableResult
    public func attend(_ on: Bool, active: Bool = true) -> Bool {
        let now = deps.now()
        if on {
            if since != nil { return false }
            since = now
            // Back within the gap: the same visit, and its split stands.
            if taken != nil, let leftAt, now - leftAt <= SeenRules.visitGapMs { return false }
            shownAt.removeAll()
            take(deps.host())
            provisional = owed
            return true
        }
        if since == nil { return false }
        // He leaves active: the look ends now. Still hands were told when they went still.
        if active { looked() }
        since = nil
        leftAt = now
        owed = true
        return false
    }

    /// The board's read answered: the host's mark now is the one this visit draws from, and it holds still.
    public func read() {
        owed = false
        guard provisional else { return }
        provisional = false
        take(deps.host())
    }

    /// He has looked at the board: the host hears when, and its mark stays where it is. A glance tells nothing.
    public func looked() {
        guard let since, may, let host = deps.host(), deps.now() - since >= SeenRules.dwellMs else { return }
        let mark = deps.mark
        calls = Task { _ = try? await mark(host.at, []) }
    }

    /// The host's mark moved or first arrived: a visit that began before it knew takes it now.
    public func hostMoved() {
        let host = deps.host()
        if since != nil, taken == nil || provisional {
            take(host)
        } else if taken == nil {
            hostMoves &+= 1
            draws += 1
        }
    }

    /// The update of time `at` has been before him for the dwell.
    public func shown(_ at: Int) {
        if since != nil, may { shownAt.insert(at) }
    }

    /// The update of time `at` has been before him by his own act (he pressed it to go to that moment): seen, as
    /// one that dwelt, and told to the host at once with no wait for the dwell (feedSeen.ts `see`).
    public func see(_ at: Int) {
        shown(at)
        advance()
    }

    /// Tell the host which updates have been before him: each by its time, and the mark itself moved up through an
    /// unbroken run of seen ones from the oldest unseen. The split stays.
    public func advance() {
        guard since != nil, may, let host = deps.host(), !shownAt.isEmpty else { return }
        let seen = { (at: Int) in self.shownAt.contains(at) || !host.unseen(at) }
        var to = host.at
        if deps.whole(host.at) {
            for at in deps.updates().filter({ $0 > host.at }).sorted() {
                if !seen(at) { break }
                to = at
            }
        }
        let also = Array(shownAt.filter { $0 > to && host.unseen($0) }.sorted().suffix(SeenRules.callMax))
        if to <= host.at && also.isEmpty { return }
        let key = "\(to):" + also.map(String.init).joined(separator: ",")
        if key == asked { return }
        asked = key
        let mark = deps.mark
        calls = Task {
            do {
                _ = try await mark(to, also)
            } catch {
                // Not told: the next row seen asks again.
                if self.asked == key { self.asked = "" }
            }
        }
    }

    /// His press on Mark seen: seen up to the newest update known at the press. The split goes once the host has
    /// answered.
    public func markSeen(_ newest: Int) async throws {
        let seen = try await deps.mark(max(newest, deps.host()?.at ?? 0), [])
        shownAt.removeAll()
        provisional = false
        take(seen)
    }
}

/// Which update rows are readable on screen and since when, for the view to tell `SeenVisit.shown`. It keeps no
/// timers: the view asks `next` when to look again and `due` what has been read.
public struct SeenDwell: Equatable, Sendable {
    /// The rows timing, by their times, with when each came readable.
    private var since: [Int: Int] = [:]
    /// The rows told this visit.
    private var done = Set<Int>()

    public init() {}

    /// A row came readable: its dwell starts, unless it is already timing or was told.
    public mutating func visible(_ at: Int, now: Int) {
        if since[at] == nil, !done.contains(at) { since[at] = now }
    }

    /// A row stopped being readable: its dwell stops, and starts over when it comes back.
    public mutating func hidden(_ at: Int) {
        since[at] = nil
    }

    /// A new visit: every row is forgotten, so what is on screen is told afresh once the view says it is visible.
    public mutating func reset() {
        since.removeAll()
        done.removeAll()
    }

    /// The rows whose dwell has run with him active, oldest first, each once. While he is not active none is
    /// returned and the rows wait.
    public mutating func due(now: Int, active: Bool) -> [Int] {
        guard active else { return [] }
        let ripe = since.filter { now - $0.value >= SeenRules.dwellMs }.map(\.key).sorted()
        for at in ripe {
            since[at] = nil
            done.insert(at)
        }
        return ripe
    }

    /// Milliseconds until the next row's dwell ends (0 when one already has); nil with none timing.
    public func next(now: Int) -> Int? {
        since.values.map { max(0, $0 + SeenRules.dwellMs - now) }.min()
    }
}

/// What of a master's unseen updates can be read on screen now, from the two places that show one: the board's
/// head (its newest update) and the rows of its list. One update can be in both for a moment, as a newer update
/// arrives and the old head becomes a row: whichever view reports first, that update's dwell starts over, since
/// a second and a half in the head is not a second and a half as a row. Pure: the view gives the clock.
public struct SeenSight: Equatable, Sendable {
    private var dwell = SeenDwell()
    /// The unseen updates whose rows in the list can be read, by their times.
    private var rows = Set<Int>()
    /// The unseen update the head shows where it can be read.
    private var head: Int?
    /// A visit is under way: only then does a dwell run.
    private var visiting = false

    public init() {}

    private func readable(_ at: Int) -> Bool { rows.contains(at) || head == at }

    /// A visit began (`true`: everything readable starts its dwell now) or ended (every dwell stops).
    public mutating func visit(_ on: Bool, now: Int) {
        visiting = on
        restart(now: now)
    }

    /// Every dwell starts over: a new visit, his first touch after still hands, his key now able to mark.
    public mutating func restart(now: Int) {
        dwell.reset()
        guard visiting else { return }
        for at in rows.union(head.map { [$0] } ?? []) { dwell.visible(at, now: now) }
    }

    /// An unseen update's row in the list can be read, or no longer can.
    public mutating func row(_ at: Int, _ on: Bool, now: Int) {
        let was = readable(at)
        if on { rows.insert(at) } else { rows.remove(at) }
        moved(at, was: was, now: now)
    }

    /// The head shows the unseen update `at` where it can be read; nil when it shows none he has not seen. The
    /// update it showed before starts over if a row still shows it, and the one it shows now starts over too if a
    /// row was already showing it: a dwell is one place's, never carried from the list to the head or back.
    public mutating func head(_ at: Int?, now: Int) {
        guard at != head else { return }
        let old = head
        head = at
        for moved in [old, at].compactMap({ $0 }) {
            dwell.hidden(moved)
            if visiting, readable(moved) { dwell.visible(moved, now: now) }
        }
    }

    private mutating func moved(_ at: Int, was: Bool, now: Int) {
        let on = readable(at)
        guard on != was else { return }
        if on {
            if visiting { dwell.visible(at, now: now) }
        } else {
            dwell.hidden(at)
        }
    }

    /// The updates whose dwell has run with him active, each once (`SeenDwell.due`).
    public mutating func due(now: Int, active: Bool) -> [Int] {
        visiting ? dwell.due(now: now, active: active) : []
    }

    /// Milliseconds until the next dwell ends; nil with none timing.
    public func next(now: Int) -> Int? {
        visiting ? dwell.next(now: now) : nil
    }
}

extension SeenRules {
    /// Whether a wait for still hands may be armed, and for how long: nil when he has not touched the app inside
    /// the active window, so a board left in front with nobody at it, or one a notice opened that he never
    /// touched, tells the host nothing. Asked when a visit begins and at each touch.
    public static func stillIn(lastTouch: Int, now: Int) -> Int? {
        guard lastTouch > 0, now - lastTouch <= activeMs else { return nil }
        return stillLeft(lastTouch: lastTouch, now: now)
    }

    /// For a wait already armed by a real touch: how much longer until his hands have been still the whole window,
    /// by the latest touch. 0 once they have, however late the waker is; more when a touch since moved it on.
    public static func stillLeft(lastTouch: Int, now: Int) -> Int {
        max(0, lastTouch + activeMs - now)
    }
}

extension SeenRules {
    /// How much of a row must be inside the list's window for it to count as before him.
    public static let readableShare = 0.8

    /// Whether a row that spans `top` to `bottom` can be read in a list whose window on screen spans `windowTop`
    /// to `windowBottom`, the first `covered` points of it under the heading that stays at the list's top. All in
    /// one coordinate space (the screen's): the view gives each row's frame as it moves, and the window's as it
    /// changes, and the rule is asked again of every row when either does.
    public static func readable(top: Double, bottom: Double, windowTop: Double, windowBottom: Double, covered: Double) -> Bool {
        let height = bottom - top
        guard height > 0, windowBottom > windowTop else { return false }
        let shown = min(bottom, windowBottom) - max(top, windowTop + covered)
        return shown >= height * readableShare
    }

    /// Where the rule is on screen, as the views that draw it report it. A rule drawn anew (thread lines turned on lay
    /// the account out again) can report its new place before the view it replaces says it has gone: the old view's
    /// going takes nothing from the new one. Views are told apart by a number each keeps for its life.
    public struct RuleSight: Equatable, Sendable {
        public private(set) var frame: CGRect?
        private var view: Int?

        public init() {}

        /// A view's report: its place, or nil as it goes. True when the place drawn from changed.
        @discardableResult
        public mutating func report(_ view: Int, _ frame: CGRect?) -> Bool {
            if frame == nil, self.view != view { return false }
            let was = self.frame
            self.view = frame == nil ? nil : view
            self.frame = frame
            return was != frame
        }
    }

    /// How much of the rule's top must be in view for it to count as on screen: its words' line.
    public static let ruleLine = 24.0

    /// Whether the rule under the unseen updates is on screen in the board's pane: its words' line (its first
    /// `ruleLine` points) lies inside the pane's visible area, below the pinned heading. Not the dwell's test, which
    /// asks four fifths of a row: the rule's presses and the space under them may stand at the pane's very foot, and
    /// the head's shortcut to it is for a rule he cannot see, not for one whose foot is cut.
    public static func visible(top: Double, bottom: Double, windowTop: Double, windowBottom: Double, covered: Double) -> Bool {
        guard bottom > top, windowBottom > windowTop else { return false }
        return top >= windowTop + covered && top + min(ruleLine, bottom - top) <= windowBottom
    }
}

