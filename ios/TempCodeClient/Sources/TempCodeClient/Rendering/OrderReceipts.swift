import Foundation
import TempCodeContract

/// His orders to a master from a press (Run again, End review and land, Ask for a status), one receipt per order, kept
/// by the client of the master's host (`EnvironmentClient.orders`): the board and the Masters page read the same one,
/// and it outlives a rebuilt view and a dropped link (docs/agents/ios-client.md "The board's orders"). Keyed by the
/// master and what the order asked (a failed step; a review; a fresh status), so a second press of the same ask is the
/// same receipt. An order to end several reviews holds each of its threads on its own: a press on any of them, alone or
/// in another selection, rests while it does, and one thread leaving review lets only its own go.
///
/// Four states, judged with what is true now (`asked`: the step still stands failed, the thread is still in review,
/// the status is still stale), so no timer frees anything:
/// - pending, "Sending": the press rests.
/// - taken, "Sent": rests until the ask is gone or `holdMs` has passed.
/// - refused: free at once; the host's words are said where he pressed (`Answer.refused`).
/// - not confirmed (the answer never came; it may be there): "Not confirmed: open the chat", spent until the ask is gone or a read
///   of the master identifies the order (`confirm`), which makes it taken for every screen. There is no retry from
///   the phone: the host cannot prove a repeat is the same order, so he opens the master to check.
public struct OrderReceipts: Hashable, Sendable {
    /// What an order asked.
    public enum Ask: Hashable, Sendable {
        /// Run again of the failed step of this name.
        case step(String)
        /// End review and land of these threads, by id.
        case review([String])
        /// Ask for a status: the master's newest update is stale.
        case status
    }

    public struct Key: Hashable, Sendable {
        public let masterId: String
        public let ask: Ask

        public init(masterId: String, ask: Ask) {
            self.masterId = masterId
            self.ask = ask
        }
    }

    public enum State: Hashable, Sendable {
        case pending(at: Int)
        case taken(at: Int)
        case unconfirmed(at: Int)

        /// Which of a review order's threads speaks for the order: one still going out, then one not confirmed, then
        /// one taken.
        fileprivate var rank: Int {
            switch self {
            case .pending: 2
            case .unconfirmed: 1
            case .taken: 0
            }
        }
    }

    /// What the host's answer said.
    public enum Answer: Hashable, Sendable {
        case taken
        /// In the host's words (`ORDER_WAITS_ON_QUESTION` while the master waits on a question; `OrderGate.needsUpdate`
        /// from a host that does not take orders: either way he opens the master).
        case refused(String)
        case unconfirmed
    }

    /// A press as it is drawn: its word (nil: its own), whether it rests, and the line said under it.
    public struct Look: Hashable, Sendable {
        public var title: String?
        public var rests: Bool
        public var line: String?

        public init(title: String? = nil, rests: Bool = false, line: String? = nil) {
            self.title = title
            self.rests = rests
            self.line = line
        }
    }

    /// The order's own id, made at the press and sent with it (`queue.add` `orderId`): the host carries it to the
    /// order's entry in the master's account, the one thing a later read knows the order by.
    private struct Sent: Hashable, Sendable {
        let id: String
    }

    /// How long a taken order holds its press when its ask still stands.
    public static let holdMs = 60_000
    public static let sendingWords = "Sending"
    public static let sentWords = "Sent"
    /// An order not confirmed, on a press: two words, so the pill never crowds its row or wraps. The press sends nothing
    /// and brings the master's chat forward (on Masters, the master with its chat).
    public static let unconfirmedWords = "Not confirmed"
    /// The same, said whole where there is room for what to do: the toast, the alert and the menus.
    public static let unconfirmedLine = "Not confirmed: open the chat"
    /// The same phrase where a menu row says it.
    public static let checkWords = unconfirmedLine
    /// Summarize's order whose answer never came: it may be with the master, and the next read will say.
    public static let summaryUnconfirmed = "Not confirmed: the summary may still come."
    /// The host's refusal while the master waits on a question (src/shared/batchWords.ts `ORDER_WAITS_ON_QUESTION`).
    public static let waitsOnQuestion = "The master is waiting on a question. Answer it, then press again."

    /// Whether a refusal opens the master: the host's "answer the question first", or a host that takes no orders.
    public static func opensMaster(_ words: String) -> Bool { words.contains(waitsOnQuestion) || words == OrderGate.needsUpdate }

    private var held: [Key: State] = [:]
    private var sent: [Key: Sent] = [:]

    public init() {}

    /// The receipts one order holds: a review order one per thread, every other order its own.
    private static func parts(_ key: Key) -> [Key] {
        guard case .review(let ids) = key.ask else { return [key] }
        return Set(ids).sorted().map { Key(masterId: key.masterId, ask: .review([$0])) }
    }

    private static func strongest(_ states: [State]) -> State? { states.max { $0.rank < $1.rank } }

    public func state(_ key: Key) -> State? { Self.strongest(Self.parts(key).compactMap { held[$0] }) }

    /// The receipt as it stands now: nil when the press is free.
    private func live(_ key: Key, asked: Bool, now: Int) -> State? {
        Self.strongest(Self.parts(key).compactMap { part in
            switch held[part] {
            case nil: nil
            case .pending(let at)?: .pending(at: at)
            case .taken(let at)?: asked && now - at < Self.holdMs ? .taken(at: at) : nil
            case .unconfirmed(let at)?: asked ? .unconfirmed(at: at) : nil
            }
        })
    }

    /// His press: true when the order goes now (the press is free); false while its receipt holds it. `id`: the
    /// order's own id, which it is sent with (nil: none, so no read can confirm it).
    public mutating func press(_ key: Key, asked: Bool, id: String? = nil, now: Int) -> Bool {
        guard live(key, asked: asked, now: now) == nil else { return false }
        for part in Self.parts(key) {
            held[part] = .pending(at: now)
            sent[part] = id.map(Sent.init(id:))
        }
        return true
    }

    /// The host's answer, or that none came.
    public mutating func answered(_ key: Key, _ answer: Answer, now: Int) {
        for part in Self.parts(key) {
            guard case .pending(let at)? = held[part] else { continue }
            switch answer {
            case .taken: held[part] = .taken(at: now)
            case .refused:
                held[part] = nil
                sent[part] = nil
            case .unconfirmed: held[part] = .unconfirmed(at: at)
            }
        }
    }

    /// A board opening from Masters has no batch answer yet. Its loading rows cannot settle a receipt.
    public static func failedBoardSteps(_ state: BatchState?) -> Set<String>? {
        state.map { Set(MasterBoard.stepRows(BatchSteps.liveSteps($0)).needs.map(\.name)) }
    }

    /// The failed steps a Masters read may settle by: that page knows only the newest failed step, so it settles step
    /// receipts only when it knows the whole set, none failed (`[]`), and else leaves them to the board (nil), which
    /// knows every failed step (`failedBoardSteps`).
    public static func mastersSteps(failedStep: String?) -> Set<String>? {
        failedStep == nil ? [] : nil
    }

    /// The master's asks as they stand: each receipt of an ask that is gone is let go, so the same ask later (the step
    /// failing again, the status going stale again) is a new order. `steps` (failed by name), `reviews` (threads in
    /// review by id) and `stale` (the status is stale) nil: not known here, left as they are.
    public mutating func settle(masterId: String, steps: Set<String>?, reviews: Set<String>?, stale: Bool? = nil) {
        for key in held.keys where key.masterId == masterId {
            let gone = switch key.ask {
            case .step(let name): steps.map { !$0.contains(name) } ?? false
            case .review(let ids): reviews.map { known in ids.contains { !known.contains($0) } } ?? false
            case .status: stale == false
            }
            if gone {
                held[key] = nil
                sent[key] = nil
            }
        }
    }

    /// A read of the master's account (the order ids its entries carry): an order not confirmed whose id it shows was
    /// taken, for every screen. Words are never matched: an entry is clipped to one line, and the same words may be
    /// another order's (the desktop's, an earlier one). A host that carries no id leaves it not confirmed.
    public mutating func confirm(masterId: String, ids: Set<String>, now: Int) {
        for (key, state) in held where key.masterId == masterId {
            guard case .unconfirmed = state, let order = sent[key], ids.contains(order.id) else { continue }
            held[key] = .taken(at: now)
        }
    }

    /// How the press is drawn now.
    public func look(_ key: Key, asked: Bool, now: Int) -> Look {
        switch live(key, asked: asked, now: now) {
        case nil: Look()
        case .pending?: Look(title: Self.sendingWords, rests: true)
        case .taken?: Look(title: Self.sentWords, rests: true)
        case .unconfirmed?: Look(title: Self.unconfirmedWords, rests: true, line: Self.unconfirmedLine)
        }
    }
}
