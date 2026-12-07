import Foundation
import TempCodeContract

// The orders he types most as one press each, and the rows he ticks to act on
// several (the desktop's surfaces/threads/master/boardOrders.ts and
// boardSelection.ts, docs/LAYOUT.md "Master": "The orders", "Selection"). An
// order sends the master one message in his name, as if typed: the master is
// the one that acts, with its own tools and by its own rules. No press here
// starts, stops or lands a thread itself. The words are the desktop's, so a
// master reads the same order from either client.

extension MasterBoard {
    /// A thread as an order names it: its title, and its id on the master's host.
    public struct OrderThread: Hashable, Sendable {
        public let id: String
        public let title: String

        public init(id: String, title: String) {
            self.id = id
            self.title = title
        }

        /// A board's row: the id the master's tools take (`<env>:<id>` on another host, `<env>` that host's own id).
        public init(_ row: Row) {
            self.init(id: row.batchKey, title: row.title)
        }

        var plainTitle: String {
            let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? "Untitled" : trimmed
        }

        var named: String { "\"\(plainTitle)\" (\(id))" }
    }

    /// A thread in a review: /council and /sol-loop post "In review: …" as
    /// its status while a review runs; a thread started before 2026-12-07
    /// says "Review round 2 of 2: …". A review that ended says something else.
    public static func inReview(_ state: String?) -> Bool {
        let said = (state ?? "").drop { $0.isWhitespace }.lowercased()
        for lead in ["in review", "review round"] where said.hasPrefix(lead) {
            // A whole word: "review rounds parser" is no review.
            guard let next = said.dropFirst(lead.count).first else { return true }
            return !(next.isLetter || next.isNumber || next == "_")
        }
        return false
    }

    /// "End review and land" for one thread or several: no more rounds, what
    /// is left said as the standing review rule has a thread say it (its
    /// final message), then the landing.
    public static func endReviewWords(_ threads: [OrderThread]) -> String {
        if threads.count == 1 { return "Tell \(threads[0].named) to end its review now: run no more rounds, say what is left in its final message, then land." }
        return (["Tell these \(threads.count) threads to end their reviews now. Each runs no more rounds, says what is left in its final message, then lands."] + threads.map { "- \($0.named)" }).joined(separator: "\n")
    }

    /// How many threads the confirm names before it counts the rest.
    public static let reviewsNamed = 3

    /// The confirm before several reviews end: "End 3 reviews and land?".
    public static func endReviewsTitle(_ count: Int) -> String {
        "End \(count) reviews and land?"
    }

    /// Its body names the threads that will land ("Home screen, Inbox swipe
    /// and Search plan stop reviewing, say what is left, and land."), the
    /// first three and a count past four.
    public static func endReviewsBody(_ threads: [OrderThread]) -> String {
        let titles = threads.map(\.plainTitle)
        let named = titles.count > reviewsNamed + 1 ? Array(titles.prefix(reviewsNamed)) + ["\(titles.count - reviewsNamed) more"] : titles
        let list = named.count > 1 ? "\(named.dropLast().joined(separator: ", ")) and \(named[named.count - 1])" : (named.first ?? "")
        return "\(list) stop reviewing, say what is left, and land."
    }

    // MARK: selection

    /// The rows he ticked on a master's board, by the id of the thread each
    /// shows (not the row's key: a plan's row is taken over by its build, and
    /// a build he never ticked is not selected). Only threads are ticked: a
    /// step, a limit and what the master raised have one press of their own.
    public struct Selection: Hashable, Sendable {
        public private(set) var ids: Set<String> = []

        public init() {}

        public var isEmpty: Bool { ids.isEmpty }
        public var count: Int { ids.count }
        public func contains(_ id: String) -> Bool { ids.contains(id) }

        /// A tap on a row's tick: in, or out again.
        public mutating func toggle(_ id: String) {
            if ids.remove(id) == nil { ids.insert(id) }
        }

        /// Every row the list can tick, or none once they all are.
        public mutating func toggleAll(_ order: [String]) {
            ids = allTicked(order) ? [] : Set(order)
        }

        public func allTicked(_ order: [String]) -> Bool {
            !order.isEmpty && order.allSatisfy(ids.contains)
        }

        public mutating func clear() {
            ids = []
        }

        /// The selection less the threads the list no longer shows (archived, a plan whose row its build took).
        public mutating func prune(_ order: [String]) {
            let shown = Set(order)
            if !ids.isSubset(of: shown) { ids.formIntersection(shown) }
        }
    }

    /// Whether a row takes a tick from this phone: a thread on the master's
    /// own host the phone holds. A child on another host has no switch here:
    /// its host acts on it.
    public static func ticks(_ row: Row) -> Bool {
        row.environmentId == nil && row.meta != nil
    }

    /// The ids of the threads that take a tick, in the order the list draws
    /// them: only rows on screen, so Select all never reaches a thread
    /// folded away under "57 more in the queue" or "64 earlier", and a
    /// thread whose fold he closes leaves the selection (`Selection.prune`).
    public static func tickable(_ sections: [Section]) -> [String] {
        sections.flatMap(\.items).compactMap { item in
            guard case .thread(let placed, _, _, _) = item, ticks(placed.row) else { return nil }
            return placed.row.sessionId
        }
    }

    /// The ticked threads whose status says a review is running, as an order names them, in the list's order.
    public static func reviewing(_ placed: [Placed], in selection: Selection) -> [OrderThread] {
        placed.filter { selection.contains($0.row.sessionId) && inReview($0.digest?.state) }.map { OrderThread($0.row) }
    }

    /// The fleet switches' scope over the ticked threads
    /// (`BatchScope.threads`): the threads by id, fixed at his press, in the
    /// list's order, with the master whose batch says which are done
    /// (`ThreadBatch.done`, read again when the confirm counts and runs).
    public static func scope(of selection: Selection, rows: [Row], masterId: String) -> BatchScope {
        .threads(ids: rows.filter { ticks($0) && selection.contains($0.sessionId) }.map(\.sessionId), masterId: masterId)
    }
}
