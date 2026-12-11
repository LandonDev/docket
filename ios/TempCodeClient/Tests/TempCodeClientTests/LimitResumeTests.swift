import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

// The desktop's src/shared/limitResume.test.ts, case for case.

private func failure(kind: FailureKind = .rateLimited, account: String? = "a@x.com", limit: Failure.Limit? = nil) -> Failure {
    Failure(kind: kind, account: account, summary: "s", cause: "c.", limit: limit)
}

private let t0 = 1_000_000

private func view(
    why: LimitResume.StopWhy = .limit, made: Int = 0, failed: Bool = true, atRest: Bool = true, archived: Bool = false, paused: Bool = false,
    room: Bool? = true, fallback: Bool = false, liftsAt: Int? = nil, enabled: Bool = true
) -> LimitResume.StopView {
    LimitResume.StopView(why: why, stoppedAt: t0, made: made, failed: failed, atRest: atRest, archived: archived, paused: paused, room: room, fallback: fallback, liftsAt: liftsAt, enabled: enabled)
}

private func treeMeta(_ id: String, parentId: String? = nil, treeHasPaused: Bool? = nil) -> SessionMeta {
    SessionMeta(id: id, parentId: parentId, projectId: nil, workspaceId: nil, threadType: .chat, planPath: nil, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: id, cwd: "/r", status: .idle, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, treeHasPaused: treeHasPaused, createdAt: 1, updatedAt: 1)
}

@Suite struct LimitResumeTests {
    @Test("a thread's tree pause is read from its root's own meta, the child's copy only while the root is missing (R23-S5)") func rootPausedLookup() {
        let child = treeMeta("kid", parentId: "root", treeHasPaused: false)
        // The root alone was pushed paused: the settled child's copy still says not.
        var byId = ["root": treeMeta("root", treeHasPaused: true), "kid": child]
        #expect(LimitResume.rootPaused(child) { byId[$0] })
        #expect(FailureActions.actions(kind: .rateLimited, routed: .claude, treePaused: LimitResume.rootPaused(child) { byId[$0] }).isEmpty)
        // The pause lifts: the card offers its actions again.
        byId["root"] = treeMeta("root", treeHasPaused: false)
        #expect(!LimitResume.rootPaused(child) { byId[$0] })
        #expect(!FailureActions.actions(kind: .rateLimited, routed: .claude, treePaused: LimitResume.rootPaused(child) { byId[$0] }).isEmpty)
        // The root not loaded: the child's own copy.
        #expect(LimitResume.rootPaused(treeMeta("lost", parentId: "gone", treeHasPaused: true)) { _ in nil })
    }

    @Test("a spent window is a limit; a per-minute limiter, a dropped stream and a dead harness are cuts") func why() {
        #expect(LimitResume.stopWhy(failure(limit: .init(window: .limitBucket(.fiveHours), resetsAt: nil))) == .limit)
        #expect(LimitResume.stopWhy(failure(limit: .init(window: .limitModel(LimitModel(model: "Fable")), resetsAt: 5))) == .limit)
        #expect(LimitResume.stopWhy(failure(kind: .quota, limit: .init(window: .limitBucket(.credits), resetsAt: nil))) == .limit)
        #expect(LimitResume.stopWhy(failure(limit: .init(window: .limitBucket(.transient), resetsAt: nil))) == .cut)
        #expect(LimitResume.stopWhy(failure(limit: .init(resetsAt: nil))) == .cut)
        #expect(LimitResume.stopWhy(failure(kind: .network)) == .cut)
        #expect(LimitResume.stopWhy(failure(kind: .harnessCrashed)) == .cut)
    }

    @Test("nothing asking again would not change", arguments: [FailureKind.oauthExpired, .accountUnknown, .keyInvalid, .tokenExpired, .modelUnavailable, .turnEnded, .contextThrash, .contextOverflow, .unknown])
    func noResume(kind: FailureKind) {
        #expect(LimitResume.stopWhy(failure(kind: kind)) == nil)
        #expect(LimitResume.stopWhy(nil) == nil)
    }

    private let after = t0 + LimitResume.backoffMs[0]

    @Test("a limit stop resumes the moment the model has room") func room() {
        #expect(LimitResume.decide(view(), now: t0) == .resume(fallback: false))
    }

    @Test("a limit stop with no room, or room the host cannot judge, waits for room") func noRoom() {
        #expect(LimitResume.decide(view(room: false), now: after) == .wait(until: nil))
        #expect(LimitResume.decide(view(room: nil), now: after) == .wait(until: nil))
    }

    @Test("a cut turn resumes on the clock alone, after the cooldown when the gateway knows one") func cut() {
        #expect(LimitResume.decide(view(why: .cut, room: nil), now: after - 1) == .wait(until: after))
        #expect(LimitResume.decide(view(why: .cut, room: nil), now: after) == .resume(fallback: false))
        let lift = after + 40_000
        #expect(LimitResume.decide(view(why: .cut, liftsAt: lift), now: after) == .wait(until: lift))
        #expect(LimitResume.decide(view(why: .cut, liftsAt: lift), now: lift) == .resume(fallback: false))
    }

    @Test("each resume of the night waits longer than the last") func backoff() {
        #expect(LimitResume.decide(view(made: 1), now: t0 + LimitResume.backoffMs[1] - 1) == .wait(until: t0 + LimitResume.backoffMs[1]))
        #expect(LimitResume.decide(view(made: 2), now: t0 + LimitResume.backoffMs[2]) == .resume(fallback: false))
    }

    @Test("the fourth resume of a night is refused") func capped() {
        #expect(LimitResume.decide(view(made: LimitResume.cap - 1), now: t0 + LimitResume.backoffMs[2]) == .resume(fallback: false))
        #expect(LimitResume.decide(view(made: LimitResume.cap), now: t0 + LimitResume.backoffMs[2]) == .giveUp(.cap))
        #expect(LimitResume.underCap(LimitResume.cap - 1) && !LimitResume.underCap(LimitResume.cap))
    }

    @Test("a stop older than a day is never resumed") func stale() {
        #expect(LimitResume.decide(view(), now: t0 + LimitResume.staleMs + 1) == .giveUp(.stale))
    }

    @Test("a thread that moved on or was archived is forgotten") func dropped() {
        #expect(LimitResume.decide(view(failed: false), now: after) == .drop)
        #expect(LimitResume.decide(view(archived: true), now: after) == .drop)
    }

    @Test("a paused thread, one still mid-turn, and a computer with the switch off resume nothing") func held() {
        #expect(LimitResume.decide(view(paused: true), now: after) == .wait(until: nil))
        #expect(LimitResume.decide(view(atRest: false), now: after) == .wait(until: nil))
        #expect(LimitResume.decide(view(enabled: false), now: after) == .off)
        #expect(LimitResume.decide(view(made: LimitResume.cap, enabled: false), now: after) == .off)
    }

    @Test("a Fable thread with no room goes on as Opus 5.5 where that switch is on, under the same cap") func fallback() {
        #expect(LimitResume.decide(view(room: false, fallback: true), now: t0) == .resume(fallback: true))
        #expect(LimitResume.decide(view(room: nil, fallback: true), now: t0) == .resume(fallback: true))
        // Fable has room again: it resumes as itself.
        #expect(LimitResume.decide(view(room: true, fallback: true), now: t0) == .resume(fallback: false))
        // The fallback has its own switch.
        #expect(LimitResume.decide(view(room: false, fallback: true, enabled: false), now: t0) == .resume(fallback: true))
        #expect(LimitResume.decide(view(room: true, fallback: true, enabled: false), now: t0) == .off)
        #expect(LimitResume.decide(view(made: LimitResume.cap, room: false, fallback: true), now: t0) == .giveUp(.cap))
        // Never for a cut turn: asking again is its fix.
        #expect(LimitResume.decide(view(why: .cut, room: false, fallback: true), now: after) == .resume(fallback: false))
    }

    @Test("the words when the host stops resuming say why") func gaveUp() {
        #expect(LimitResume.gaveUpWords(.cap, made: 3) == "Stopped again after 3 resumes in 12 hours, waiting for you")
        #expect(LimitResume.gaveUpWords(.cap, made: 1) == "Stopped again after 1 resume in 12 hours, waiting for you")
        #expect(LimitResume.gaveUpWords(.stale, made: 0) == "Stopped more than a day ago, waiting for you")
    }

    @Test("each host resume is one line that says what it followed and how many the stretch has had") func resumed() {
        #expect(LimitResume.resumedWords(.limit, made: 2) == "Resumed after a usage limit, 2 of 3 in 12 hours")
        #expect(LimitResume.resumedWords(.cut, made: 1) == "Resumed after a dropped turn, 1 of 3 in 12 hours")
        #expect(LimitResume.resumedWords(.limit, fallback: true, made: 1) == "Resumed on Opus 5.5 after Fable ran out, 1 of 3 in 12 hours")
        #expect(LimitResume.capWords == "Up to 3 times in 12 hours")
    }

    @Test("the fallback is for Fable on the Claude harness alone") func fable() {
        #expect(LimitResume.isFableModel(provider: .claude, model: "claude-fable-5-2"))
        #expect(!LimitResume.isFableModel(provider: .claude, model: "claude-opus-5-5"))
        #expect(!LimitResume.isFableModel(provider: .cursor, model: "claude-fable-5-thinking"))
        #expect(!LimitResume.isFableModel(provider: .claude, model: nil))
    }

    private func stopped(_ id: String, _ window: LimitWindow, _ resetsAt: Int?, account: String = "a@x.com", archived: Bool = false) -> LimitResume.Stopped {
        LimitResume.Stopped(id: id, provider: .claude, archived: archived, failure: failure(account: account, limit: .init(window: window, resetsAt: resetsAt.map(Double.init))))
    }

    private let fableCap = LimitWindow.limitModel(LimitModel(model: "Fable"))
    private let fiveHours = LimitWindow.limitBucket(.fiveHours)

    @Test("groups by what is out, with the soonest reset and every account") func groups() {
        let groups = LimitResume.stops([
            stopped("1", fableCap, 900),
            stopped("2", fableCap, 500, account: "b@x.com"),
            stopped("3", fableCap, nil),
            stopped("4", fiveHours, 700),
            LimitResume.Stopped(id: "5", provider: .claude, failure: failure(kind: .network)),
            stopped("6", fiveHours, 100, archived: true),
            LimitResume.Stopped(id: "7", provider: .claude)
        ])
        #expect(groups == [
            LimitResume.StopGroup(provider: .claude, name: "Fable", resetsAt: 500, accounts: ["a@x.com", "b@x.com"], sessionIds: ["1", "2", "3"]),
            LimitResume.StopGroup(provider: .claude, name: "5-hour", resetsAt: 700, accounts: ["a@x.com"], sessionIds: ["4"])
        ])
    }

    @Test("says it in one line") func oneLine() {
        let groups = LimitResume.stops([stopped("1", fableCap, 900), stopped("2", fableCap, 500), stopped("3", fableCap, 700), stopped("4", fiveHours, nil)])
        let clock: (Int) -> String = { _ in "3:10 PM" }
        #expect(LimitResume.stopWords(groups[0], clock: clock, now: 400) == "Fable is out until 3:10 PM, 3 threads stopped on it")
        #expect(LimitResume.stopWords(groups[0], clock: clock, now: 600) == "Fable is out, 3 threads stopped on it")
        #expect(LimitResume.stopWords(groups[1], clock: clock, now: 400) == "5-hour usage is out, 1 thread stopped on it")
    }

    @Test("a window goes by its own word, a model's cap by the model's name") func names() {
        #expect(LimitResume.limitName(nil) == "usage")
        #expect(LimitResume.limitName(fableCap) == "Fable")
        #expect(LimitResume.limitName(.limitBucket(.weekly)) == "weekly")
        #expect(LimitResume.limitName(.limitBucket(.transient)) == "per-minute")
        #expect(LimitResume.limitSubject("per-minute") == "Per-minute usage")
        #expect(LimitResume.limitOutWords("credits") == "Credits are out")
    }
}

// The box's own stop: the Pro plan's week ran out on Friday and is back Monday night, 80 hours on.
@Suite struct LimitResumeLongWaitTests {
    private let hour = 3_600_000
    private let fri3pm = 1_797_022_800_000 // Fri Dec 11 2026, 21:00 UTC
    private let mon11pm = 1_797_310_800_000 // Tue Dec 15 2026, 05:00 UTC

    private func stop(why: LimitResume.StopWhy = .limit, made: Int = 0, paused: Bool = false, room: Bool? = false, resetsAt: Int?? = .none, enabled: Bool = true) -> LimitResume.StopView {
        let reset: Int? = switch resetsAt {
        case .none: mon11pm
        case .some(let given): given
        }
        return LimitResume.StopView(why: why, stoppedAt: fri3pm, made: made, failed: true, atRest: true, archived: false, paused: paused, room: room, fallback: false, liftsAt: nil, resetsAt: reset, enabled: enabled)
    }

    private func staleAt(_ v: LimitResume.StopView) -> Int { LimitResume.staleAt(why: v.why, stoppedAt: v.stoppedAt, resetsAt: v.resetsAt) }

    @Test("it waits on Sunday afternoon, and resumes five minutes past the reset once room is vouched") func waits() {
        let sun4pm = fri3pm + 2 * 24 * hour + hour
        #expect(LimitResume.decide(stop(), now: sun4pm) == .wait(until: nil))
        #expect(LimitResume.decide(stop(), now: mon11pm - 1) == .wait(until: nil))
        // Past the reset with no room read yet: still waiting, never given up.
        #expect(LimitResume.decide(stop(), now: mon11pm + 5 * 60_000) == .wait(until: nil))
        #expect(LimitResume.decide(stop(room: true), now: mon11pm + 5 * 60_000) == .resume(fallback: false))
    }

    @Test("it is given up a night past the reset, and an unknown reset keeps the one day") func givenUp() {
        #expect(LimitResume.decide(stop(), now: mon11pm + LimitResume.resetMarginMs) == .wait(until: nil))
        #expect(LimitResume.decide(stop(), now: mon11pm + LimitResume.resetMarginMs + 1) == .giveUp(.stale))
        #expect(LimitResume.decide(stop(resetsAt: .some(nil)), now: fri3pm + LimitResume.staleMs + 1) == .giveUp(.stale))
        // A reset inside the day never shortens it.
        #expect(staleAt(stop(resetsAt: fri3pm + hour)) == fri3pm + LimitResume.staleMs)
        #expect(staleAt(stop()) == mon11pm + LimitResume.resetMarginMs)
    }

    @Test("a reset further from the stop than the longest wait is no better than unknown; a cut turn never waits on one") func far() {
        let far = fri3pm + LimitResume.longestMs + hour
        #expect(staleAt(stop(resetsAt: far)) == fri3pm + LimitResume.staleMs)
        #expect(LimitResume.decide(stop(resetsAt: far), now: fri3pm + LimitResume.staleMs + 1) == .giveUp(.stale))
        #expect(staleAt(stop(resetsAt: fri3pm + LimitResume.longestMs)) == fri3pm + LimitResume.longestMs + LimitResume.resetMarginMs)
        #expect(LimitResume.decide(stop(why: .cut, room: nil), now: fri3pm + LimitResume.staleMs + 1) == .giveUp(.stale))
    }

    @Test("the night's cap and his pause still hold over a long wait") func holds() {
        let sun = fri3pm + 2 * 24 * hour + hour
        #expect(LimitResume.decide(stop(made: LimitResume.cap), now: sun) == .giveUp(.cap))
        #expect(LimitResume.decide(stop(paused: true, room: true), now: sun) == .wait(until: nil))
        #expect(LimitResume.decide(stop(enabled: false), now: sun) == .off)
    }
}
