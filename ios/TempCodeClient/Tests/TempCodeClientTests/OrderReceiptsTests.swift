import Testing
import TempCodeContract
@testable import TempCodeClient

// r1/J-order-matrix.md as a table: each receipt state against each event, and what he sees after.

private let key = OrderReceipts.Key(masterId: "m1", ask: .step("Gate"))
private let words = "Run the batch's Gate step again."
private let t0 = 1_000_000
/// The press's own id, which the host carries to the order's entry in the master's account (R8-S2).
private let pressId = "o-1"

private enum Start: CaseIterable {
    case free, pending, taken, unconfirmed
}

private enum Event {
    case replyArrives, refused(String), replyLost
    /// The link drops and comes back, or the host restarts: nothing is told; the receipt is the client's.
    case linkCycles
    /// The board is rebuilt, or the other screen (Masters, the board) is opened: the same receipt is read.
    case viewRebuilt
    case stepLeavesFailed
    /// The master's next read: with this order's entry in it (its id), or without.
    case nextRead(shows: Bool)
    /// The next read shows his same words with another order's id, or with none (an older host): not this order.
    case readsSameWordsOnly
    /// A minute after the taken answer, the ask still standing.
    case minutePasses
    /// He presses again at once.
    case pressAgain
    /// He presses again ten minutes on (a host restart, a long wait).
    case pressLater
}

private struct Row {
    let start: Start
    let event: Event
    let sees: OrderReceipts.Look
    /// For a press: whether it sent.
    var sent: Bool? = nil
}

private let free = OrderReceipts.Look()
private let sending = OrderReceipts.Look(title: "Sending", rests: true)
private let sent = OrderReceipts.Look(title: "Sent", rests: true)
// R7-O1: the press says "Not confirmed"; the whole phrase, one on the board and on Masters, is its line (the toast, the
// alert, the menus).
private let unconfirmed = OrderReceipts.Look(title: "Not confirmed", rests: true, line: "Not confirmed: open the chat")

private let receiptCases: [Row] = [
    Row(start: .pending, event: .replyArrives, sees: sent),
    Row(start: .pending, event: .refused("unknown session: m1"), sees: free),
    Row(start: .pending, event: .refused(OrderReceipts.waitsOnQuestion), sees: free),
    Row(start: .pending, event: .replyLost, sees: unconfirmed),
    Row(start: .pending, event: .linkCycles, sees: sending),
    Row(start: .pending, event: .viewRebuilt, sees: sending),
    Row(start: .pending, event: .pressAgain, sees: sending, sent: false),
    Row(start: .taken, event: .linkCycles, sees: sent),
    Row(start: .taken, event: .viewRebuilt, sees: sent),
    Row(start: .taken, event: .stepLeavesFailed, sees: free),
    Row(start: .taken, event: .minutePasses, sees: free),
    Row(start: .taken, event: .pressAgain, sees: sent, sent: false),
    Row(start: .unconfirmed, event: .linkCycles, sees: unconfirmed),
    Row(start: .unconfirmed, event: .viewRebuilt, sees: unconfirmed),
    Row(start: .unconfirmed, event: .minutePasses, sees: unconfirmed),
    Row(start: .unconfirmed, event: .nextRead(shows: false), sees: unconfirmed),
    Row(start: .unconfirmed, event: .nextRead(shows: true), sees: sent),
    Row(start: .unconfirmed, event: .readsSameWordsOnly, sees: unconfirmed),
    Row(start: .unconfirmed, event: .stepLeavesFailed, sees: free),
    // No retry: a press while not confirmed sends nothing, a host restart or ten minutes on included.
    Row(start: .unconfirmed, event: .pressAgain, sees: unconfirmed, sent: false),
    Row(start: .unconfirmed, event: .pressLater, sees: unconfirmed, sent: false),
    // Taken ten minutes ago with the step still failed: the hold has run out, so the press is a new order.
    Row(start: .taken, event: .pressLater, sees: sending, sent: true),
    Row(start: .free, event: .pressAgain, sees: sending, sent: true),
    Row(start: .free, event: .stepLeavesFailed, sees: free),
]

@Suite struct OrderReceiptsTests {
    @Test("each receipt state against each event", arguments: receiptCases.indices)
    func matrix(_ index: Int) {
        let row = receiptCases[index]
        var book = OrderReceipts()
        var now = t0
        switch row.start {
        case .free: break
        case .pending: _ = book.press(key, asked: true, id: pressId, now: now)
        case .taken:
            _ = book.press(key, asked: true, id: pressId, now: now)
            book.answered(key, .taken, now: now)
        case .unconfirmed:
            _ = book.press(key, asked: true, id: pressId, now: now)
            book.answered(key, .unconfirmed, now: now)
        }
        var asked = true
        var didSend: Bool?
        switch row.event {
        case .replyArrives: book.answered(key, .taken, now: now)
        case .refused(let words): book.answered(key, .refused(words), now: now)
        case .replyLost: book.answered(key, .unconfirmed, now: now)
        case .linkCycles, .viewRebuilt: break
        case .stepLeavesFailed:
            asked = false
            book.settle(masterId: "m1", steps: [], reviews: nil)
        case .nextRead(let show): book.confirm(masterId: "m1", ids: show ? [pressId] : ["o-other"], now: now)
        case .readsSameWordsOnly: book.confirm(masterId: "m1", ids: ["o-desktop"], now: now)
        case .minutePasses: now += OrderReceipts.holdMs
        case .pressAgain:
            didSend = book.press(key, asked: true, now: now)
        case .pressLater:
            now += 10 * OrderReceipts.holdMs
            didSend = book.press(key, asked: true, now: now)
        }
        #expect(book.look(key, asked: asked, now: now) == row.sees, "\(row.start) then \(row.event)")
        if let expected = row.sent { #expect(didSend == expected, "\(row.start) then \(row.event): sent") }
    }

    @Test("opening a board that has yet to read its batch keeps the order from Masters")
    func boardLoading() {
        var book = OrderReceipts()
        _ = book.press(key, asked: true, now: t0)
        book.answered(key, .unconfirmed, now: t0)
        book.settle(masterId: key.masterId, steps: OrderReceipts.failedBoardSteps(nil), reviews: nil)
        #expect(book.look(key, asked: true, now: t0 + 1) == unconfirmed)
        let sentAgain = book.press(key, asked: true, now: t0 + 1)
        #expect(!sentAgain)
        book.settle(masterId: key.masterId, steps: OrderReceipts.failedBoardSteps(.empty(masterId: key.masterId)), reviews: nil)
        #expect(book.state(key) == nil)
    }

    @Test("the host's question refusal opens the master; the step failing again later is a new order")
    func questionAndAgain() {
        #expect(OrderReceipts.opensMaster(OrderReceipts.waitsOnQuestion))
        #expect(!OrderReceipts.opensMaster("unknown session: m1"))
        var book = OrderReceipts()
        _ = book.press(key, asked: true, now: t0)
        book.answered(key, .unconfirmed, now: t0)
        book.settle(masterId: "m1", steps: [], reviews: nil)
        #expect(book.state(key) == nil)
        let again = book.press(key, asked: true, now: t0 + 1)
        #expect(again)
        // A review's receipt is left alone by a settle that knows only the steps.
        let review = OrderReceipts.Key(masterId: "m1", ask: .review(["t1"]))
        _ = book.press(review, asked: true, now: t0)
        book.settle(masterId: "m1", steps: ["Gate"], reviews: nil)
        #expect(book.state(review) == .pending(at: t0))
        book.settle(masterId: "m1", steps: nil, reviews: [])
        #expect(book.state(review) == nil)
    }

    // R4-S3: End 2 on A and B whose reply is lost. Each of A and B is held by that order: a press on A alone, or on a
    // selection with A in it, sends nothing; the foot and each row read the same "Not confirmed". C leaving review lets
    // nothing go; A leaving lets only A go, and B still holds.
    @Test("an order to end several reviews holds each of its threads until its own review ends")
    func reviewSubset() {
        let pair = OrderReceipts.Key(masterId: "m1", ask: .review(["A", "B"]))
        let a = OrderReceipts.Key(masterId: "m1", ask: .review(["A"]))
        let b = OrderReceipts.Key(masterId: "m1", ask: .review(["B"]))
        let ac = OrderReceipts.Key(masterId: "m1", ask: .review(["A", "C"]))
        let c = OrderReceipts.Key(masterId: "m1", ask: .review(["C"]))
        var book = OrderReceipts()
        let pressedPair = book.press(pair, asked: true, id: "o-pair", now: t0)
        #expect(pressedPair)
        book.answered(pair, .unconfirmed, now: t0)
        for key in [pair, a, b, ac] { #expect(book.look(key, asked: true, now: t0 + 1) == unconfirmed) }
        #expect(book.look(c, asked: true, now: t0 + 1) == free)
        for key in [pair, a, b, ac] {
            let pressedAgain = book.press(key, asked: true, now: t0 + 1)
            #expect(!pressedAgain)
        }
        // C leaves review: A and B still held.
        book.settle(masterId: "m1", steps: nil, reviews: ["A", "B", "D"])
        #expect(book.look(pair, asked: true, now: t0 + 2) == unconfirmed)
        // A leaves review: B alone holds.
        book.settle(masterId: "m1", steps: nil, reviews: ["B", "D"])
        #expect(book.state(a) == nil)
        #expect(book.look(b, asked: true, now: t0 + 3) == unconfirmed)
        // A selection still holding B rests; one of only free threads sends.
        let mixed = OrderReceipts.Key(masterId: "m1", ask: .review(["B", "D"]))
        let freeOnly = OrderReceipts.Key(masterId: "m1", ask: .review(["D"]))
        let pressedMixed = book.press(mixed, asked: true, now: t0 + 3)
        let pressedFree = book.press(freeOnly, asked: true, now: t0 + 3)
        #expect(!pressedMixed)
        #expect(pressedFree)
        // A read showing the pair's entry confirms B too.
        book.confirm(masterId: "m1", ids: ["o-pair"], now: t0 + 4)
        #expect(book.look(b, asked: true, now: t0 + 5) == sent)
    }

    // R4-S4, R8-S2: a read that identifies the order settles the receipt itself, so the Masters page and a rebuilt board
    // read "Sent" with no read of their own. It identifies it by the press's own id on its entry, never by its words: an
    // End review and land of several threads reaches the account clipped to one line, and an earlier identical order
    // (from the desktop, say) is another order. With no id from the host (an older one) it stays not confirmed.
    @Test("a read confirms a lost order only by its id: a clipped entry with it does, the same words without it do not")
    func confirmedOnce() {
        var book = OrderReceipts()
        _ = book.press(key, asked: true, id: pressId, now: t0)
        book.answered(key, .unconfirmed, now: t0)
        // An earlier identical order, newly visible on the phone: another id, or none from an older host.
        book.confirm(masterId: "m1", ids: ["o-desktop"], now: t0 + 1)
        book.confirm(masterId: "m1", ids: [], now: t0 + 1)
        #expect(book.state(key) == .unconfirmed(at: t0))
        book.confirm(masterId: "m1", ids: ["o-desktop", pressId], now: t0 + 2)
        #expect(book.state(key) == .taken(at: t0 + 2))
        // Another screen, with no read of its own, reads it as the board does.
        #expect(book.look(key, asked: true, now: t0 + 3) == sent)
        // A clipped multi-review order: its one-line entry carries the id, and that alone confirms every thread of it.
        let pair = OrderReceipts.Key(masterId: "m1", ask: .review(["t1", "t2"]))
        let pressed = book.press(pair, asked: true, id: "o-pair", now: t0)
        #expect(pressed)
        book.answered(pair, .unconfirmed, now: t0)
        book.confirm(masterId: "m1", ids: ["o-pair"], now: t0 + 4)
        #expect(book.look(OrderReceipts.Key(masterId: "m1", ask: .review(["t2"])), asked: true, now: t0 + 5) == sent)
    }

    // R5-O1: a master with Tests and Deploy failed, Deploy the newer. Run again on Tests is not confirmed. The Masters
    // page knows only the newest failed step (`brief.failedStep`), so its read keeps every step receipt; only a read
    // saying no step stands failed lets them go.
    @Test("a Masters read with two steps failed keeps the older step's receipt; one with none failed lets it go")
    func mastersSettle() {
        let tests = OrderReceipts.Key(masterId: "m1", ask: .step("Tests"))
        var book = OrderReceipts()
        let pressed = book.press(tests, asked: true, id: "o-tests", now: t0)
        #expect(pressed)
        book.answered(tests, .unconfirmed, now: t0)
        book.settle(masterId: "m1", steps: OrderReceipts.mastersSteps(failedStep: "Deploy"), reviews: nil)
        #expect(book.look(tests, asked: true, now: t0 + 1) == unconfirmed)
        let again = book.press(tests, asked: true, now: t0 + 1)
        #expect(!again)
        book.settle(masterId: "m1", steps: OrderReceipts.mastersSteps(failedStep: nil), reviews: nil)
        #expect(book.state(tests) == nil)
    }

    @Test("a status ask holds while the status is stale and lets go once it is fresh")
    func statusAsk() {
        let status = OrderReceipts.Key(masterId: "m1", ask: .status)
        var book = OrderReceipts()
        _ = book.press(status, asked: true, now: t0)
        book.answered(status, .unconfirmed, now: t0)
        book.settle(masterId: "m1", steps: [], reviews: [], stale: nil)
        #expect(book.state(status) == .unconfirmed(at: t0))
        book.settle(masterId: "m1", steps: nil, reviews: nil, stale: false)
        #expect(book.state(status) == nil)
    }

    @Test("a host that takes no orders opens the master, as the question refusal does")
    func needsUpdateOpens() {
        #expect(OrderReceipts.opensMaster(OrderGate.needsUpdate))
    }
}
