import ComputerCore
import ComputerProtocol
import Foundation
import Testing
#if canImport(InputPure)
@testable import InputPure
#else
@testable import Input
#endif

// The `front` hold's state machine (docs/computer-protocol.md §26.2–§26.5). Foundation only: the
// box runs this file from scripts/computer-text-test.sh, the Mac in InputTests.

/// A hold already active at `at`.
private func activeHold(at: Int = 1_000) -> FrontHoldPlan {
    var h = FrontHoldPlan(startedAt: at - 40, person: AppBrief(pid: 7, bundleId: "com.apple.Notes", name: "Notes"))
    #expect(h.activation(now: at, isFront: true) == .activated)
    return h
}

@Suite struct QuietWaitTests {
    @Test func goesOnceTheLastKeyIsOldAndNothingIsHeld() {
        #expect(QuietWait.decide(now: 5_000, startedAt: 5_000, lastKeyDownAt: nil, held: false) == .go)
        #expect(QuietWait.decide(now: 5_000, startedAt: 5_000, lastKeyDownAt: 4_200, held: false) == .go)
        // 300 ms old: wait the 500 ms left of the quiet
        #expect(QuietWait.decide(now: 5_000, startedAt: 5_000, lastKeyDownAt: 4_700, held: false) == .wait(ms: 500))
    }

    @Test func aHeldKeyOrModifierKeepsItWaiting() {
        #expect(QuietWait.decide(now: 5_000, startedAt: 5_000, lastKeyDownAt: 1_000, held: true) == .wait(ms: InputTiming.frontPollMs))
        #expect(QuietWait.decide(now: 5_000, startedAt: 5_000, lastKeyDownAt: nil, held: true) == .wait(ms: InputTiming.frontPollMs))
    }

    @Test func thePersonStillTypingAtTheCapGoesAnyway() {
        let start = 0
        let atCap = InputTiming.frontQuietMaxMs
        #expect(QuietWait.decide(now: atCap, startedAt: start, lastKeyDownAt: atCap - 10, held: false) == .goAnyway)
        #expect(QuietWait.decide(now: atCap, startedAt: start, lastKeyDownAt: nil, held: true) == .goAnyway)
        // never waits past the cap
        #expect(QuietWait.decide(now: atCap - 100, startedAt: start, lastKeyDownAt: atCap - 110, held: false) == .wait(ms: 100))
    }
}

@Suite struct FrontHoldPlanTests {
    @Test func activationPollsThenIsRefusedAtItsCap() {
        var h = FrontHoldPlan(startedAt: 0)
        #expect(h.activation(now: 0, isFront: false) == .poll(afterMs: InputTiming.frontPollMs))
        #expect(h.activation(now: InputTiming.frontActivateMaxMs - 1, isFront: false) == .poll(afterMs: InputTiming.frontPollMs))
        #expect(h.activation(now: InputTiming.frontActivateMaxMs, isFront: false) == .refused)
        // the restore still runs and the report says nothing was held
        #expect(h.phase == .restoring)
        #expect(h.restore(now: InputTiming.frontActivateMaxMs + 30, front: .personApp) == .done(.restored))
        #expect(h.report?.heldMs == 0)
        #expect(h.report?.activateMs == InputTiming.frontActivateMaxMs)
    }

    @Test func theHoldReportsItsSpans() {
        var h = FrontHoldPlan(startedAt: 960, person: AppBrief(pid: 7, bundleId: nil, name: "Notes"))
        h.armedAt = 1_700_000_000_000
        h.idleAtArmMs = 4_000
        #expect(h.activation(now: 1_000, isFront: true) == .activated)
        #expect(h.beforePost(now: 1_010) == .post(axTimeoutMs: min(Int(InputTiming.axTimeoutS * 1000), InputTiming.frontHoldMaxMs - 10)))
        h.acted(now: 1_020)
        #expect(h.settle(now: 1_040, changed: true, busy: false) == .release)
        h.beginRestore(now: 1_040)
        #expect(h.restore(now: 1_050, front: .agentApp) == .poll(afterMs: InputTiming.frontPollMs))
        #expect(h.restore(now: 1_090, front: .personApp) == .done(.restored))
        let r = h.report
        #expect(r == FrontHold(heldMs: 40, activateMs: 40, restoreMs: 50, restored: .restored, person: AppBrief(pid: 7, bundleId: nil, name: "Notes"), armedAt: 1_700_000_000_000, idleAtArmMs: 4_000, lastInputAt: 1_020))
    }

    @Test func axTimeoutsShrinkToTheTimeLeft() {
        var h = activeHold(at: 0)
        #expect(h.beforePost(now: InputTiming.frontHoldMaxMs - 300) == .post(axTimeoutMs: 300))
        #expect(h.timeLeft(now: InputTiming.frontHoldMaxMs - 300) == 300)
    }

    @Test func theCapStopsPostingAndIsNeverReplayed() {
        var h = activeHold(at: 0)
        #expect(h.beforePost(now: InputTiming.frontHoldMaxMs) == .cap)
        #expect(h.stopped)
        #expect(!h.takesAnotherStep(now: InputTiming.frontHoldMaxMs))
        // the settle releases at once at the cap
        #expect(h.settle(now: InputTiming.frontHoldMaxMs, changed: false, busy: true) == .release)
        let fail = FrontFailure.timeout(app: "TextEdit")
        #expect(fail.kind == .timeout)
        #expect(fail.message == "TextEdit was in front for 2 s and the step may be part done; read the window before acting again.")
    }

    @Test func theSettleWaitsForAChangeOrItsTime() {
        var h = activeHold(at: 0)
        h.acted(now: 100)
        // nothing yet: poll, up to frontSettleMs
        #expect(h.settle(now: 150, changed: false, busy: false) == .hold(afterMs: InputTiming.frontPollMs))
        #expect(h.settle(now: 100 + InputTiming.frontSettleMs, changed: false, busy: false) == .release)
        // a change signal releases at once
        #expect(h.settle(now: 120, changed: true, busy: false) == .release)
        // the app still busy with keys it has not handled: up to frontSettleMaxMs
        #expect(h.settle(now: 100 + InputTiming.frontSettleMs, changed: true, busy: true) == .hold(afterMs: InputTiming.frontPollMs))
        #expect(h.settle(now: 100 + InputTiming.frontSettleMaxMs, changed: false, busy: true) == .release)
    }

    @Test func aBatchsFrontStepsShareAHoldWhileItHasTime() {
        let h = activeHold(at: 0)
        #expect(h.takesAnotherStep(now: 500))
        #expect(h.takesAnotherStep(now: InputTiming.frontHoldMaxMs - InputTiming.frontSettleMs))
        #expect(!h.takesAnotherStep(now: InputTiming.frontHoldMaxMs - InputTiming.frontSettleMs + 1))
        // a run per stretch of front steps; another tier between them ends the run
        #expect(frontRuns([.ax, .front, .front, .process, .front, nil, .front]) == [1 ..< 3, 4 ..< 5, 6 ..< 7])
        #expect(frontRuns([.front, .front]) == [0 ..< 2])
        #expect(frontRuns([.ax, .session]) == [])
    }

    @Test func escapeAlwaysStopsTheHold() {
        var guarded = activeHold()
        #expect(guarded.touched(.escape, guarded: true) == .stop)
        #expect(guarded.stopped)
        var bare = activeHold()
        #expect(bare.touched(.escape, guarded: false) == .stop)
    }

    @Test func withTheGuardThePersonsInputIsDropped() {
        var h = activeHold()
        for t in [PersonTouch.key, .click, .wheel, .pointerMove] {
            #expect(h.touched(t, guarded: true) == .ignore, "\(t)")
        }
        #expect(!h.stopped)
    }

    @Test func withoutTheGuardTheFirstKeyOrClickStopsIt() {
        for t in [PersonTouch.key, .click, .wheel] {
            var h = activeHold()
            #expect(h.touched(t, guarded: false) == .stop, "\(t)")
        }
        var moved = activeHold()
        #expect(moved.touched(.pointerMove, guarded: false) == .ignore)
        // once the restore runs nothing the person does stops anything
        var restoring = activeHold()
        restoring.beginRestore(now: 1_500)
        #expect(restoring.touched(.key, guarded: false) == .ignore)
    }

    @Test func theRestoreKeepsThePersonsChoice() {
        var moved = activeHold()
        moved.beginRestore(now: 1_200)
        #expect(moved.restore(now: 1_210, front: .thirdApp) == .done(.personMoved))
        var gone = activeHold()
        gone.beginRestore(now: 1_200)
        #expect(gone.restore(now: 1_210, front: .personAppGone) == .done(.appGone))
        var stuck = activeHold()
        stuck.beginRestore(now: 1_200)
        #expect(stuck.restore(now: 1_200 + InputTiming.frontRestoreMaxMs - 1, front: .agentApp) == .poll(afterMs: InputTiming.frontPollMs))
        #expect(stuck.restore(now: 1_200 + InputTiming.frontRestoreMaxMs, front: .agentApp) == .done(.failed))
        #expect(stuck.report?.restoreMs == InputTiming.frontRestoreMaxMs)
        // the restore begins once
        stuck.beginRestore(now: 9_000)
        #expect(stuck.phase == .done)
    }

    @Test func activationRefusedIsTheSessionTiersReason() {
        let e = FrontFailure.activationRefused(app: "Finder")
        #expect(e.kind == .sessionUnavailable)
        #expect(e.reason == .activationRefused)
    }
}

@Suite struct MenuValidationTests {
    @Test func anEnabledItemIsPressedAtOnce() {
        #expect(MenuValidation.decide(enabled: true, now: 0, startedAt: 0, openedAt: nil, pollEveryMs: 10) == .press)
        #expect(MenuValidation.decide(enabled: true, now: 350, startedAt: 0, openedAt: 100, pollEveryMs: 10) == .press)
    }

    @Test func aStaleItemOpensItsMenuAfterThePoll() {
        // TextEdit's File › Save As… with TextEdit just made active: AppKit has not validated it yet
        #expect(MenuValidation.decide(enabled: false, now: 50, startedAt: 0, openedAt: nil, pollEveryMs: 10) == .wait(ms: 10))
        #expect(MenuValidation.decide(enabled: false, now: MenuValidation.pollMs, startedAt: 0, openedAt: nil, pollEveryMs: 10) == .openMenu)
        #expect(MenuValidation.decide(enabled: false, now: 150, startedAt: 0, openedAt: 100, pollEveryMs: 10) == .wait(ms: 10))
    }

    @Test func anItemDisabledWithItsMenuOpenIsRefused() {
        #expect(MenuValidation.decide(enabled: false, now: 100 + MenuValidation.openedMs, startedAt: 0, openedAt: 100, pollEveryMs: 10) == .refuse)
    }

    @Test func theWholeWaitFitsInsideTheHoldsCap() {
        #expect(MenuValidation.pollMs + MenuValidation.openedMs < ComputerDefaults.Front.holdMaxMs / 2)
    }
}

/// The give-back of every restore (GiveFront): the Mac of 2026-11-22, where AXFrontmost on Finder with no
/// window answered success and did nothing, NSRunningApplication.activate brought it back, and both written
/// one after the other let the next background launch take the front.
@Suite struct GiveFrontTests {
    /// A Mac with the agent's app (9) in front; `windowless` apps ignore AXFrontmost, `refusing` ones refuse
    /// `activate`, `ignoring` ones accept it and stay behind.
    final class Mac {
        var front: Int32 = 9
        var windowless: Set<Int32> = []
        var refusing: Set<Int32> = []
        var ignoring: Set<Int32> = []
        /// apps whose `activate` takes only after this many ms
        var late: [Int32: Int] = [:]
        private var pending: (pid: Int32, at: Int)?
        var writes: [GiveFront.Write] = []
        var slept = 0

        func write(_ w: GiveFront.Write, _ pid: Int32) -> Bool {
            writes.append(w)
            switch w {
            case .activate:
                guard !refusing.contains(pid) else { return false }
                if let ms = late[pid] { pending = (pid, slept + ms) }
                else if !ignoring.contains(pid) { front = pid }
            case .axFrontmost:
                // accepted either way; it moves only an app with a window
                if !windowless.contains(pid) { front = pid }
            }
            return true
        }

        func give(_ pid: Int32) -> Bool {
            GiveFront.give(pid: pid, write: write, isFront: { self.front == pid }, sleep: { ms in
                self.slept += ms
                if let p = self.pending, self.slept >= p.at { self.front = p.pid; self.pending = nil }
            })
        }
    }

    @Test func finderWithNoWindowComesBackByActivateAlone() {
        let mac = Mac()
        mac.windowless = [824]
        #expect(mac.give(824))
        #expect(mac.front == 824)
        #expect(mac.writes == [.activate])
        #expect(mac.slept == 0)
    }

    @Test func aRefusedActivateFallsBackToAXFrontmostAtOnce() {
        let mac = Mac()
        mac.refusing = [1]
        #expect(mac.give(1))
        #expect(mac.front == 1)
        #expect(mac.writes == [.activate, .axFrontmost])
        #expect(mac.slept == 0)
    }

    @Test func anActivateThatDoesNotTakeGetsAXFrontmostAfterTheFallbackTime() {
        let mac = Mac()
        mac.ignoring = [1]
        #expect(mac.give(1))
        #expect(mac.front == 1)
        #expect(mac.writes == [.activate, .axFrontmost])
        #expect(mac.slept == GiveFront.fallbackMs)
    }

    /// §26.17's give-back after a brief front: his app back by `activate` alone when it takes inside the
    /// fallback time, so the two writes back to back that let a later background launch take the front
    /// (thread YAL9dR7p9guV, 6 of 10) are never made for an app that is only slow to come back.
    @Test func anActivateThatTakesLateButInTimeWritesNoAXFrontmost() {
        let mac = Mac()
        mac.late = [1: 60]
        #expect(mac.give(1))
        #expect(mac.front == 1)
        #expect(mac.writes == [.activate])
        #expect(mac.slept == 60)
    }
}

/// The fall from the background to a brief front (§26.17): a drag and a page's scroll go to `front`
/// before `session`, and a drag's whole hold fits the cap.
@Suite struct FrontFallRouteTests {
    @Test func aDragFallsFromProcessToFrontBeforeSession() {
        let drag = ComputerAction(action: .leftClickDrag, coordinate: [9, 9], start_coordinate: [1, 1])
        #expect(hasFrontRoute(drag))
        #expect(hasFrontRoute(ComputerAction(action: .leftClickDrag, coordinate: [9, 9], start_coordinate: [1, 1], duration: 3)))
        let all: [Tier] = [.ax, .process, .front, .session]
        guard case .runs(let steps, _, _) = planRoutes(drag, element: nil, tiers: all, held: nil) else { Issue.record("no plan"); return }
        #expect(steps.map(\.tier) == [.process, .front, .session])
        // the host left process out after two misses (Aside's drag:2) and session is not his to give now:
        // the drag runs in front, where it once answered needs_tier { needed: 'process' }
        #expect(chooseRoute(drag, element: nil, tiers: [.ax, .front], held: nil) == .run(.front, .events, exact: true))
    }

    @Test func aPageScrollFallsToFrontBeforeSession() {
        let down = ComputerAction(action: .scroll, coordinate: [5, 5], scroll_direction: .down, scroll_amount: 5)
        let web = RouteFacts(webContent: { true })
        guard case .runs(let steps, _, _) = planRoutes(down, element: nil, facts: web, tiers: [.ax, .process, .front, .session], held: nil) else { Issue.record("no plan"); return }
        #expect(steps.map { "\($0.route) \($0.tier.rawValue)" } == ["scrollIntoView ax", "events process", "events front", "events session"])
        // Aside's scroll:front verdict leaves process out: in front, not "needs your pointer and keyboard"
        #expect(chooseRoute(down, element: nil, facts: RouteFacts(webContent: { true }), tiers: [.front], held: nil) == .run(.front, .events, exact: true))
    }

    @Test func aDragHoldFitsTheCap() {
        let worst = InputTiming.frontActivateMaxMs + InputTiming.dragMs + InputTiming.frontSettleMaxMs + InputTiming.frontRestoreMaxMs
        #expect(worst < InputTiming.frontHoldMaxMs)
    }
}
