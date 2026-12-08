import ComputerProtocol
@testable import ComputerServiceKit
import Testing

/// §7.1: a `wait` with `until`, looked at every 25 ms as the runner looks; `reads` says what each look read.
private func run(_ until: ComputerAction.Until, maxMs: Int = 5_000, baseline: UntilRule.Baseline = base, reads: (Int, inout UntilRule.Sample, UntilRule) -> Void) -> UntilRule.Verdict {
    var rule = UntilRule(until: until, maxMs: maxMs, baseline: baseline)
    var at = 0
    while at <= maxMs + 100 {
        var sample = UntilRule.Sample(at: at)
        reads(at, &sample, rule)
        let verdict = rule.take(sample)
        if verdict != .waiting { return verdict }
        at += 25
    }
    Issue.record("the wait never ended")
    return .waiting
}

private let base = UntilRule.Baseline(signature: 7, title: "Sign in", address: "https://a.example/login", windows: [10])

@Suite struct UntilRuleTests {
    @Test func changeEndsAtTheFirstChangeOfAnyKind() {
        #expect(run(.change) { at, s, _ in if at >= 400 { s.axLastChange = 390 } } == .met(at: 400, opened: nil))
        #expect(run(.change) { at, s, _ in if at >= 300 { s.pixelLastChange = 290 } } == .met(at: 300, opened: nil))
        #expect(run(.change) { at, s, _ in if at % 100 == 0 { s.signature = at >= 600 ? 8 : 7 } } == .met(at: 600, opened: nil))
    }

    @Test func titleEndsOnANewTitleOrANewAddress() {
        #expect(run(.title) { at, s, _ in if at % 100 == 0 { s.title = at >= 1_200 ? "Inbox" : "Sign in" } } == .met(at: 1_200, opened: nil))
        #expect(run(.title) { at, s, _ in
            if at % 100 == 0 { s.title = "Sign in" }
            if at % 500 == 0 { s.address = at >= 1_000 ? "https://a.example/home" : "https://a.example/login" }
        } == .met(at: 1_000, opened: nil))
        // a window with no address never ends on one
        let noAddress = UntilRule.Baseline(signature: 7, title: "Doc", address: nil, windows: [10])
        #expect(run(.title, maxMs: 500, baseline: noAddress) { _, s, _ in s.title = "Doc"; s.address = "x" } == .timedOut(at: 500))
    }

    @Test func windowEndsWithTheNewWindowsId() {
        #expect(run(.window) { at, s, _ in if at % 250 == 0 { s.windows = at >= 750 ? [10, 42] : [10] } } == .met(at: 750, opened: 42))
        // one that closed is no new window
        #expect(run(.window, maxMs: 500) { _, s, _ in s.windows = [] } == .timedOut(at: 500))
    }

    @Test func shownEndsWhenTheNameShowsAndReadsNamesOnlyAsOftenAsItMust() {
        var reads = 0
        let verdict = run(.shown, maxMs: 10_000) { at, s, rule in
            if rule.wantsNames(at: at) {
                reads += 1
                s.present = at >= 3_000
            }
        }
        #expect(verdict == .met(at: 3_000, opened: nil))
        // at once, then once a second while nothing changes
        #expect(reads == 4)
    }

    @Test func aChangeBringsTheNextNameReadSooner() {
        var at250 = false
        _ = run(.shown, maxMs: 600) { at, s, rule in
            if at == 100 { s.axLastChange = 100 }
            if at == 250, rule.wantsNames(at: at) { at250 = true }
            if rule.wantsNames(at: at) { s.present = false }
        }
        #expect(at250)
    }

    @Test func goneEndsWhenTheNameIsGoneOrTheWindowIs() {
        #expect(run(.gone) { at, s, rule in if rule.wantsNames(at: at) { s.present = at < 2_000 } } == .met(at: 2_000, opened: nil))
        #expect(run(.gone) { at, s, _ in s.gone = at >= 500 } == .met(at: 500, opened: nil))
    }

    @Test func aWindowThatGoesEndsChangeAndLosesTheOthers() {
        #expect(run(.change) { _, s, _ in s.gone = true } == .met(at: 0, opened: nil))
        #expect(run(.shown) { _, s, _ in s.gone = true } == .lost(at: 0))
        #expect(run(.title) { _, s, _ in s.gone = true } == .lost(at: 0))
    }

    @Test func theTimeLimitEndsItNotThere() {
        let verdict = run(.shown, maxMs: 2_000) { at, s, rule in if rule.wantsNames(at: at) { s.present = false } }
        #expect(verdict == .timedOut(at: 2_000))
        #expect(UntilRule.report(verdict) == WaitReport(waitedMs: 2_000, settled: false, busy: false, reason: .max))
        #expect(UntilRule.report(.met(at: 420, opened: nil)) == WaitReport(waitedMs: 420, settled: false, busy: false, reason: .met))
    }

    @Test func anUnknownConditionIsRefused() {
        #expect(!UntilRule.known(.unknown("soon")))
        #expect(UntilRule.known(.gone))
    }
}
