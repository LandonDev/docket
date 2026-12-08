// The Summarize cases of the desktop's master/useTimeline.test.ts that judge an answer, as `SummaryHold` says them.

import Testing
import TempCodeContract
@testable import TempCodeClient

private let NOW = 1_800_000_000_000
private let WAIT = 60_000
private func sec(_ ago: Int) -> Int { NOW - ago * 1000 }
private func asking(_ at: Int = NOW, _ wait: Int = WAIT) -> FeedSummary.Asking { .init(at: at, until: at + wait) }

/// A hold that has heard `summary` once.
private func holding(_ summary: FeedSummary?, now: Int = NOW) -> SummaryHold {
    var hold = SummaryHold()
    _ = hold.take(summary, armed: false, now: now)
    return hold
}

@Suite struct BoardSummaryTests {
    @Test("is nil at start, then taken from each answer, the newest standing") func taken() {
        var hold = SummaryHold()
        #expect(hold.summary == nil)
        #expect(hold.take(FeedSummary(through: sec(100)), armed: false, now: NOW) == .drop)
        #expect(hold.summary == FeedSummary(through: sec(100)))
        #expect(hold.take(FeedSummary(through: sec(50)), armed: false, now: NOW) == .drop)
        #expect(hold.summary == FeedSummary(through: sec(50)))
    }

    @Test("an answer without it (an older host) leaves it as it was, and one that says the same again changes nothing") func absent() {
        var hold = holding(FeedSummary(through: sec(100)))
        #expect(hold.take(nil, armed: false, now: NOW) == .keep)
        #expect(hold.summary == FeedSummary(through: sec(100)))
        #expect(hold.take(FeedSummary(through: sec(100)), armed: false, now: NOW) == .keep)
        var none = SummaryHold()
        #expect(none.take(nil, armed: false, now: NOW) == .keep)
        #expect(none.summary == nil)
    }

    /// A press on a hold, as the reader makes it: judged against the order the host took. `held`: the edge as it
    /// stood when the order was sent, where a read landed while it was out.
    private func pressed(_ hold: inout SummaryHold, _ answer: FeedSummary, held: Int? = nil, now: Int = NOW) -> SummaryHold.Press {
        let press = hold.press(held: held ?? hold.summary?.through ?? 0, answer: answer)
        hold.pressed()
        _ = hold.take(answer, armed: false, now: now)
        return press
    }

    @Test("a press is decided when a later answer moves the edge, or says the wait is over with the edge unmoved") func decided() {
        var hold = holding(FeedSummary(through: sec(100)))
        let press = pressed(&hold, FeedSummary(through: sec(100), asking: asking()))
        #expect(hold.outcome(of: press) == nil)
        var landed = hold
        _ = landed.take(FeedSummary(through: sec(1)), armed: true, now: NOW)
        #expect(landed.outcome(of: press) == true)
        var over = hold
        _ = over.take(FeedSummary(through: sec(100)), armed: true, now: NOW)
        #expect(over.outcome(of: press) == false)
    }

    @Test("from a host that has not said yet, the edge stands at 0: any summary written moves it") func fromNothing() {
        var hold = SummaryHold()
        let press = pressed(&hold, FeedSummary(through: 0, asking: asking()))
        #expect(hold.outcome(of: press) == nil)
        _ = hold.take(FeedSummary(through: sec(1)), armed: true, now: NOW)
        #expect(hold.outcome(of: press) == true)
    }

    @Test("decides at once when the order's own answer already says: the edge moved, or no wait") func atOnce() {
        var moved = holding(FeedSummary(through: sec(100)))
        let landed = pressed(&moved, FeedSummary(through: sec(1)))
        #expect(moved.outcome(of: landed) == true)
        var none = holding(FeedSummary(through: sec(100)))
        let unasked = pressed(&none, FeedSummary(through: sec(100)))
        #expect(none.outcome(of: unasked) == false)
    }

    // This phone had not read for a while: a summary landed before the press, and the host's answer to the press
    // is the first it hears of that edge. It is not this press's summary.
    @Test("an order taken at an edge this phone had not heard of is measured from that edge, not from the one it held") func staleEdge() {
        var hold = holding(FeedSummary(through: sec(100)))
        let press = pressed(&hold, FeedSummary(through: sec(50), asking: asking()))
        #expect(press.was == sec(50))
        #expect(hold.outcome(of: press) == nil)
        // Its own wait ends with nothing written: he is told so.
        var over = hold
        _ = over.take(FeedSummary(through: sec(50)), armed: true, now: NOW)
        #expect(over.outcome(of: press) == false)
        // Or its own summary lands.
        _ = hold.take(FeedSummary(through: sec(1)), armed: true, now: NOW)
        #expect(hold.outcome(of: press) == true)
    }

    // The master was quick: a read of the timeline brought the landing while the order's own answer was still
    // on its way, and that answer then says the same edge with nothing asked.
    @Test("a landing read while the order was out is the press's own: measured from the edge at the press, it landed") func landedFirst() {
        var hold = holding(FeedSummary(through: sec(100)))
        let atPress = hold.summary?.through ?? 0
        _ = hold.take(FeedSummary(through: sec(1)), armed: false, now: NOW)
        let press = pressed(&hold, FeedSummary(through: sec(1)), held: atPress)
        #expect(hold.outcome(of: press) == true)
        // And with the order still standing at that newer edge (another's summary landed, his own is asked):
        // not landed yet.
        var standing = holding(FeedSummary(through: sec(100)))
        _ = standing.take(FeedSummary(through: sec(50)), armed: false, now: NOW)
        let waits = pressed(&standing, FeedSummary(through: sec(50), asking: asking()), held: sec(100))
        #expect(standing.outcome(of: waits) == nil)
    }

    @Test("an order that ended unread, with another standing at the same edge, ended with nothing; a press that joined an order waits with it") func anotherOrder() {
        var hold = holding(FeedSummary(through: sec(100)))
        let press = pressed(&hold, FeedSummary(through: sec(100), asking: asking(NOW)))
        // The board off screen through the end of the wait; the next read finds an order made elsewhere.
        _ = hold.take(FeedSummary(through: sec(100), asking: asking(NOW + 5 * WAIT)), armed: false, now: NOW + 5 * WAIT)
        #expect(hold.outcome(of: press) == false)
        // A press while an order stands is answered with that order: the two wait as one.
        var joined = holding(FeedSummary(through: sec(100), asking: asking(NOW - 10_000)))
        let second = pressed(&joined, FeedSummary(through: sec(100), asking: asking(NOW - 10_000)))
        #expect(joined.outcome(of: second) == nil)
        _ = joined.take(FeedSummary(through: sec(1)), armed: true, now: NOW)
        #expect(joined.outcome(of: second) == true)
    }

    @Test("a read asked before the press and answered after it decides nothing") func staleRead() {
        var hold = holding(FeedSummary(through: sec(100)))
        let sent = hold.presses
        let press = pressed(&hold, FeedSummary(through: sec(100), asking: asking()))
        #expect(hold.take(FeedSummary(through: sec(100)), stale: sent != hold.presses, armed: true, now: NOW) == .keep)
        #expect(hold.outcome(of: press) == nil)
        #expect(hold.summary?.asking == asking())
    }

    @Test("a read out at the press may still move the edge on, and that decides the press") func staleMoves() {
        var hold = holding(FeedSummary(through: sec(100)))
        let press = pressed(&hold, FeedSummary(through: sec(100), asking: asking()))
        #expect(hold.take(FeedSummary(through: sec(1)), stale: true, armed: true, now: NOW) == .drop)
        #expect(hold.outcome(of: press) == true)
        #expect(hold.summary == FeedSummary(through: sec(1)))
    }

    @Test("the edge never moves back: an answer with a smaller edge is ignored, its wait too") func neverBack() {
        var hold = holding(FeedSummary(through: sec(10)))
        #expect(hold.take(FeedSummary(through: sec(100)), armed: false, now: NOW) == .keep)
        #expect(hold.take(FeedSummary(through: sec(100), asking: asking()), armed: false, now: NOW) == .keep)
        #expect(hold.summary == FeedSummary(through: sec(10)))
        // Nor does it decide a press: the next answer at the edge it held does.
        let press = pressed(&hold, FeedSummary(through: sec(10), asking: asking()))
        _ = hold.take(FeedSummary(through: sec(100)), armed: true, now: NOW)
        #expect(hold.outcome(of: press) == nil)
        _ = hold.take(FeedSummary(through: sec(10)), armed: true, now: NOW)
        #expect(hold.outcome(of: press) == false)
    }

    @Test("reads again just after the host's wait ends, measured on the host's clock and never longer than the wait") func theWait() {
        var hold = holding(FeedSummary(through: sec(100)))
        #expect(hold.take(FeedSummary(through: sec(100), asking: asking()), armed: false, now: NOW) == .after(ms: WAIT + SummaryHold.askSlackMs))
        // This clock ahead of the host's by fifty seconds: ten are left.
        var ahead = SummaryHold()
        #expect(ahead.take(FeedSummary(through: 0, asking: asking()), armed: false, now: NOW + 50_000) == .after(ms: 10_000 + SummaryHold.askSlackMs))
        // Behind it by thirty: the wait's own length, not ninety seconds.
        var behind = SummaryHold()
        #expect(behind.take(FeedSummary(through: 0, asking: asking()), armed: false, now: NOW - 30_000) == .after(ms: WAIT + SummaryHold.askSlackMs))
        // A wait already over: the slack alone.
        var over = SummaryHold()
        #expect(over.take(FeedSummary(through: 0, asking: asking()), armed: false, now: NOW + 2 * WAIT) == .after(ms: SummaryHold.askSlackMs))
    }

    @Test("a read that still says asked after the timer sets the next further apart, and one while it is set changes nothing") func again() {
        var hold = holding(FeedSummary(through: sec(100)))
        let said = FeedSummary(through: sec(100), asking: asking())
        _ = hold.take(said, armed: false, now: NOW)
        // The same word while the read is still set: a renewal's page, not the timer's.
        #expect(hold.take(said, armed: true, now: NOW + 5_000) == .keep)
        // The timer's own read, the host's clock behind this one: asked still.
        #expect(hold.take(said, armed: false, now: NOW + WAIT + SummaryHold.askSlackMs) == .after(ms: SummaryHold.askAgainMs))
        // Its wait over at last.
        #expect(hold.take(FeedSummary(through: sec(100)), armed: false, now: NOW + 2 * WAIT) == .drop)
        #expect(hold.outcome(of: .init(was: sec(100), ask: NOW)) == false)
    }

    @Test("a new answer moves the timer: one with no wait drops it, one with a new wait sets it anew") func newAnswer() {
        var hold = holding(FeedSummary(through: sec(100)))
        _ = hold.take(FeedSummary(through: sec(100), asking: asking()), armed: false, now: NOW)
        // The summary lands halfway through the wait.
        #expect(hold.take(FeedSummary(through: sec(1)), armed: true, now: NOW + WAIT / 2) == .drop)
        // A second press with a wait of its own.
        let now = NOW + WAIT
        #expect(hold.take(FeedSummary(through: sec(1), asking: asking(now - WAIT / 2)), armed: false, now: now) == .after(ms: WAIT / 2 + SummaryHold.askSlackMs))
        #expect(hold.take(FeedSummary(through: sec(1), asking: asking(now, 2 * WAIT)), armed: true, now: now) == .after(ms: 2 * WAIT + SummaryHold.askSlackMs))
    }
}
