import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

// The desktop's src/shared/limitStrip.test.ts, case for case.

private let now = 1_796_587_200_000 // 2026-12-06 20:00 UTC
private let at = now + 70 * 60_000
private let later = at + 3_600_000
private func clock(_ ms: Int) -> String { ms == at ? "3:10 PM" : ms == later ? "4:10 PM" : "t\(ms)" }
/// The words as written here with `~` for the no-break spaces that keep "until", "about" and the time on one line.
private func w(_ words: String) -> String { words.replacingOccurrences(of: "~", with: "\u{00a0}") }

private let fable = LimitWindow.limitModel(LimitModel(model: "Fable"))
private let owed = Failure.Resume(made: 0, state: .owed)
private let spent = Failure.Resume(made: 3, state: .spent)

/// One thread stopped on Fable until `at`, read just now, with no room, its resume owed by the host.
private func stop(
    _ id: String, window: LimitWindow? = fable, resetsAt: Int? = at, asOf: Int? = now, room: Bool? = false, fallback: Bool? = nil,
    resume: Failure.Resume? = owed, kind: FailureKind = .rateLimited, provider: ProviderId = .claude, archived: Bool = false,
    canContinue: Bool? = nil, parentId: String? = nil
) -> LimitResume.Stopped {
    let limit = Failure.Limit(window: window, resetsAt: resetsAt.map(Double.init), asOf: asOf.map(Double.init), room: room, fallback: fallback)
    return LimitResume.Stopped(id: id, provider: provider, archived: archived, failure: Failure(kind: kind, account: "a@x.com", summary: "s", cause: "c.", limit: limit, resume: resume), canContinue: canContinue, parentId: parentId)
}

private func lines(_ sessions: [LimitResume.Stopped], clock print: (Int) -> String = clock) -> [LimitStrip.Line] {
    LimitStrip.lines(sessions, clock: print, now: now)
}

@Suite struct LimitStripTests {
    @Test("shows nothing while no thread is stopped on a limit") func nothing() {
        #expect(lines([]).isEmpty)
        #expect(lines([LimitResume.Stopped(id: "ok", provider: .claude)]).isEmpty)
        // A cut turn is no limit; an archived thread is nobody's stop.
        #expect(lines([LimitResume.Stopped(id: "cut", provider: .claude, failure: Failure(kind: .network, account: nil, summary: "s", cause: "c."))]).isEmpty)
        #expect(lines([stop("gone", archived: true)]).isEmpty)
    }

    @Test("offers no press for a thread whose root is paused, and still counts it on the line (R22-S2)") func pausedRoot() throws {
        var paused = stop("paused", fallback: true, resume: spent)
        paused.treeHasPaused = true
        let line = try #require(lines([paused, stop("other", fallback: true, resume: spent)]).first)
        #expect(line.ids == ["paused", "other"])
        #expect(line.fallback == ["other"])
        #expect(line.resume.isEmpty)
    }

    @Test("lets go of a thread a press has just continued, before its first new row") func continued() {
        #expect(lines([stop("a", resume: spent, canContinue: false)]).isEmpty)
        #expect(lines([stop("a", resume: spent, canContinue: true)]).count == 1)
    }

    @Test("says what is out, until when, and how many threads stopped") func says() throws {
        let all = lines([stop("a", resume: spent), stop("b", resume: spent), stop("c", resume: spent)])
        #expect(all.count == 1)
        let line = try #require(all.first)
        #expect(line.title == w("Fable is out until~3:10 PM"))
        #expect(line.detail == "3 threads stopped")
        #expect(line.key == "claude:Fable" && line.provider == .claude && line.name == "Fable")
        #expect(line.resetsAt == at && !line.about && line.accounts == ["a@x.com"] && line.ids == ["a", "b", "c"] && line.needsHim)
    }

    @Test("names a window by its usage: it is the usage that runs out") func windows() {
        #expect(lines([stop("a", window: .limitBucket(.fiveHours), resume: spent)])[0].title == w("5-hour usage is out until~3:10 PM"))
        #expect(lines([stop("a", window: .limitBucket(.weekly), resetsAt: nil, resume: spent)])[0].title == "Weekly usage is out")
        #expect(lines([stop("a", window: .limitBucket(.credits), resetsAt: nil, resume: spent)])[0].title == "Credits are out")
        // A quota the provider named no window for.
        #expect(lines([stop("a", window: nil, resetsAt: nil, resume: spent, kind: .quota)])[0].title == "Usage is out")
    }

    @Test("says the threads resume then while the host owes every one a resume at that one time") func then() {
        let line = lines([stop("a"), stop("b")])[0]
        #expect(line.detail == "2 threads resume then")
        #expect(!line.needsHim)
        #expect(lines([stop("a")])[0].detail == "1 thread resumes then")
        let unknown = lines([stop("a", resetsAt: nil)])[0]
        #expect(unknown.title == "Fable is out" && unknown.detail == "1 thread resumes when it is back")
    }

    @Test("promises no \"then\" when a waiting thread has a later reset, or none") func noThen() {
        let mixed = lines([stop("a"), stop("b", resetsAt: later)])[0]
        #expect(mixed.title == w("Fable is out until~3:10 PM") && mixed.detail == "2 threads resume when it is back")
        #expect(lines([stop("a"), stop("b", resetsAt: nil)])[0].detail == "2 threads resume when it is back")
    }

    @Test("counts a thread the host no longer resumes, or never did, as waiting for him") func waitsForHim() {
        let one = lines([stop("a"), stop("b", resume: spent)])[0]
        #expect(one.detail == "2 threads stopped" && one.needsHim)
        // The computer's switch is off: the failure carries no stamp.
        let off = lines([stop("a", resume: nil)])[0]
        #expect(off.detail == "1 thread stopped" && off.needsHim)
    }

    @Test("names no time that has passed") func passed() {
        let line = lines([stop("a", resetsAt: now - 1, resume: spent)])[0]
        #expect(line.title == "Fable is out")
        #expect(line.resetsAt == nil)
        #expect(!line.about)
    }

    @Test("names the soonest reset among the threads that still wait: a thread with room keeps an old time that says nothing") func soonest() {
        let line = lines([stop("ready", resetsAt: now - 60_000, room: true, resume: spent), stop("waits", resetsAt: later, resume: spent)])[0]
        #expect(line.title == w("Fable is out until~4:10 PM"))
        #expect(line.resetsAt == later)
        #expect(line.resume == ["ready"])
        // And a waiting thread's sooner reset wins over a waiting thread's later one.
        #expect(lines([stop("a", resetsAt: later, resume: spent), stop("b", resume: spent)])[0].resetsAt == at)
    }

    @Test("says \"about\" when the read behind the time is old or undated") func about() {
        let fresh = lines([stop("a", asOf: now - LimitStrip.resetFreshMs)])[0]
        #expect(fresh.title == w("Fable is out until~3:10 PM") && !fresh.about)
        let old = lines([stop("a", asOf: now - LimitStrip.resetFreshMs - 1)])[0]
        #expect(old.title == w("Fable is out until~about~3:10 PM") && old.about)
        #expect(lines([stop("a", asOf: nil)])[0].title == w("Fable is out until~about~3:10 PM"))
        // One old read among fresh ones of the same time is enough.
        #expect(lines([stop("a"), stop("b", asOf: now - 2 * LimitStrip.resetFreshMs)])[0].about)
        // A later reset's old read says nothing about the time shown.
        #expect(!lines([stop("a"), stop("b", resetsAt: later, asOf: nil)])[0].about)
        // A cooldown the gateway set carries the time itself as its read: never old.
        #expect(!lines([stop("a", asOf: at)])[0].about)
    }

    @Test("offers Resume all for the threads whose model has room now") func resumeAll() {
        let line = lines([stop("a", room: true, resume: spent), stop("b", room: false, resume: spent), stop("c", room: nil, resume: spent)])[0]
        #expect(line.resume == ["a"])
        // One thread still has no room: the limit is not back.
        #expect(line.title == w("Fable is out until~3:10 PM"))
    }

    @Test("says the limit is back once every stopped thread has room") func back() {
        let back = lines([stop("a", room: true, resume: spent), stop("b", room: true, resume: spent)])[0]
        #expect(back.title == "Fable is back" && back.detail == "2 threads stopped" && back.resetsAt == nil && !back.about)
        #expect(back.resume == ["a", "b"])
        // The host owes it a resume and the model has room: it is on its way, and no press asks him to do the host's work.
        let onItsWay = lines([stop("a", room: true)])[0]
        #expect(onItsWay.detail == "1 thread resuming" && onItsWay.resume.isEmpty && onItsWay.fallback.isEmpty)
        // In a mixed block the press counts only the thread that waits for him.
        #expect(lines([stop("a", room: true), stop("b", room: true, resume: spent)])[0].resume == ["b"])
        #expect(lines([stop("a", window: .limitBucket(.fiveHours), room: true, resume: spent)])[0].title == "5-hour usage is back")
        #expect(lines([stop("a", window: .limitBucket(.credits), room: true, resume: spent)])[0].title == "Credits are back")
    }

    @Test("offers Resume as Opus for the Fable threads with no room while Opus 5.5 has some, never for one Fable can take") func asOpus() {
        let line = lines([stop("a", fallback: true), stop("b", fallback: false), stop("c"), stop("d", room: true, fallback: true, resume: spent)])[0]
        #expect(line.resume == ["d"] && line.fallback == ["a"])
        #expect(line.ids(for: .resume) == ["d"] && line.ids(for: .fallback) == ["a"])
        // Fable back for every thread: one press, as the host's own fallback would have it.
        let back = lines([stop("a", room: true, fallback: true, resume: spent)])[0]
        #expect(back.resume == ["a"] && back.fallback.isEmpty)
    }

    @Test("keeps one line a limit, most threads first") func order() {
        let all = lines([
            stop("w", window: .limitBucket(.weekly), resetsAt: at + 1, resume: spent),
            stop("f1", resume: spent),
            stop("f2", resume: spent),
            stop("c", window: .limitBucket(.fiveHours), resume: spent, provider: .codex)
        ])
        #expect(all.map(\.key) == ["claude:Fable", "codex:5-hour", "claude:weekly"])
        #expect(all.map(\.title) == [w("Fable is out until~3:10 PM"), w("5-hour usage is out until~3:10 PM"), w("Weekly usage is out until~t\(at + 1)")])
    }

    @Test("fits the board: a title of 60 and a detail of 80 at most") func fits() {
        let many = (0..<120).map { stop("t\($0)", window: .limitBucket(.weekly), asOf: nil) }
        let line = lines(many, clock: { _ in "Wed 12:59 PM" })[0]
        #expect(line.title == w("Weekly usage is out until~about~Wed 12:59 PM"))
        #expect(line.title.count <= 60)
        #expect(line.detail == "120 threads resume then")
        #expect(line.detail.count <= 80)
    }
}

@Suite struct LimitOnlyRootsTests {
    private func failed(_ id: String, _ parentId: String? = nil) -> LimitResume.Stopped {
        LimitResume.Stopped(id: id, provider: .claude, failure: Failure(kind: .network, account: nil, summary: "s", cause: "c."), canContinue: true, parentId: parentId)
    }

    private func limited(_ id: String, _ parentId: String? = nil) -> LimitResume.Stopped {
        stop(id, resume: spent, canContinue: true, parentId: parentId)
    }

    private func idle(_ id: String, _ parentId: String? = nil) -> LimitResume.Stopped {
        LimitResume.Stopped(id: id, provider: .claude, canContinue: false, parentId: parentId)
    }

    @Test("is the roots whose only failures are limit stops, a subagent's counted under its root") func roots() {
        let roots = LimitStrip.limitOnlyRoots([limited("a"), idle("b"), limited("b1", "b"), idle("c"), limited("c1", "c"), failed("c2", "c"), failed("d"), idle("e")])
        #expect(roots == ["a", "b"])
    }

    @Test("leaves out a stop that is moving again or archived") func moving() {
        var gone = limited("b")
        gone.archived = true
        var moving = limited("a")
        moving.canContinue = false
        #expect(LimitStrip.limitOnlyRoots([moving, gone]).isEmpty)
    }

    @Test("takes a thread whose parent it does not hold as its own root, and a caller's own walk when given one") func walk() {
        #expect(LimitStrip.limitOnlyRoots([limited("kid", "gone")]) == ["kid"])
        #expect(LimitStrip.limitOnlyRoots([limited("kid", "gone")], rootIdOf: { _ in "far-root" }) == ["far-root"])
    }
}

@Suite struct LimitPressLabelTests {
    @Test("drops \"all\" for one thread") func one() {
        #expect(LimitStrip.pressLabel(.resume, count: 1) == "Resume")
        #expect(LimitStrip.pressLabel(.resume, count: 3) == "Resume all")
        #expect(LimitStrip.pressLabel(.fallback, count: 1) == "Resume as Opus")
        #expect(LimitStrip.pressLabel(.fallback, count: 3) == "Resume as Opus")
    }

    @Test("says how many when the press reaches fewer threads than the line counts: never \"all\" for a part") func part() {
        #expect(LimitStrip.pressLabel(.resume, count: 2, total: 3) == "Resume 2")
        #expect(LimitStrip.pressLabel(.resume, count: 1, total: 3) == "Resume 1")
        #expect(LimitStrip.pressLabel(.fallback, count: 2, total: 3) == "Resume 2 as Opus")
        #expect(LimitStrip.pressLabel(.resume, count: 3, total: 3) == "Resume all")
        #expect(LimitStrip.pressLabel(.fallback, count: 3, total: 3) == "Resume as Opus")
    }

    @Test("a press goes out one call a host, in the order the hosts' first threads came, and says how it went") func press() {
        let targets = [
            LimitStrip.Target(environmentId: nil, sessionId: "a", title: "A"),
            LimitStrip.Target(environmentId: "env_mac", sessionId: "b", title: "B"),
            LimitStrip.Target(environmentId: nil, sessionId: "c", title: "C")
        ]
        let hosts = LimitStrip.byHost(targets)
        #expect(hosts.map(\.environmentId) == [nil, "env_mac"])
        #expect(hosts.map { $0.targets.map(\.sessionId) } == [["a", "c"], ["b"]])
        #expect(LimitStrip.byHost([]).isEmpty)
        #expect(LimitStrip.action(.resume) == .continueLimit)
        #expect(LimitStrip.action(.fallback) == .continueAsFallback)
        #expect(LimitStrip.outcome(.resume, succeeded: 3) == "Resumed 3")
        #expect(LimitStrip.outcome(.fallback, succeeded: 2) == "Resumed 2 as Opus")
    }

    @Test("is one reset inside a minute, and never with an unknown time") func sameReset() {
        #expect(LimitStrip.sameReset(at, at + 59_000))
        #expect(!LimitStrip.sameReset(at, at + 60_000))
        #expect(!LimitStrip.sameReset(nil, at))
        #expect(!LimitStrip.sameReset(nil, nil))
    }

    @Test("a reset reads as a time today, a weekday within six days, a date from a week out") func resetClock() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Chicago")!
        calendar.locale = Locale(identifier: "en_US")
        // 2026-12-06 is a Sunday; 20:00 UTC is 2:00 PM Central.
        let plain = { (text: String) in text.replacingOccurrences(of: "\u{202f}", with: " ") }
        #expect(plain(LimitStrip.resetClock(at, now: now, calendar: calendar)) == "3:10 PM")
        #expect(plain(LimitStrip.resetClock(at + 86_400_000, now: now, calendar: calendar)) == "Mon 3:10 PM")
        #expect(plain(LimitStrip.resetClock(at + 6 * 86_400_000, now: now, calendar: calendar)) == "Sat 3:10 PM")
        #expect(plain(LimitStrip.resetClock(at + 7 * 86_400_000, now: now, calendar: calendar)) == "Dec 13, 3:10 PM")
    }
}

// Fri Dec 11 2026, 3:00 PM Central; the week is back Mon Dec 14, 10:04 PM Central (the recorded refusal's resets_at).
@Suite struct LimitStripCodexTests {
    private let friday = 1_797_022_800_000
    private let reset = 1_797_307_464_000

    private func central(_ ms: Int) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Chicago")!
        calendar.locale = Locale(identifier: "en_US")
        return LimitStrip.resetClock(ms, now: friday, calendar: calendar).replacingOccurrences(of: "\u{202f}", with: " ")
    }

    private func codexStop(_ id: String, window: LimitWindow, resume: Failure.Resume = Failure.Resume(made: 0, state: .owed)) -> LimitResume.Stopped {
        let limit = Failure.Limit(window: window, resetsAt: Double(reset), asOf: Double(friday), room: false)
        return LimitResume.Stopped(id: id, provider: .codex, failure: Failure(kind: .rateLimited, account: "the one Codex account", summary: "s", cause: "c.", limit: limit, resume: resume))
    }

    private func line(_ sessions: [LimitResume.Stopped]) -> LimitStrip.Line? {
        LimitStrip.lines(sessions, clock: central, now: friday).first
    }

    @Test("reads weekly usage out until Mon 10:04 PM, and says the threads resume then: the host waits for a reset days off") func weekly() throws {
        let only = try #require(line(["a", "b", "c"].map { codexStop($0, window: .limitBucket(.weekly)) }))
        #expect(only.title == w("Weekly usage is out until~Mon 10:04 PM"))
        #expect(only.detail == "3 threads resume then")
        #expect(!only.needsHim)
    }

    @Test("a model's own bucket reads as the model") func bucket() throws {
        let only = try #require(line([codexStop("a", window: .limitModel(LimitModel(model: "gpt-6-3-astra:week")))]))
        #expect(only.key == "codex:GPT-6.3 Astra")
        #expect(only.title == w("GPT-6.3 Astra is out until~Mon 10:04 PM"))
        #expect(only.detail == "1 thread resumes then")
    }

    @Test("never says \"then\" of a reset past the time the host gives the stop up, nor of a stop it gave up") func until() {
        // The stamp of a stop whose reset is further off than the host waits: it is given up a day after the stop.
        let day = Double(friday + 24 * 3_600_000)
        #expect(line([codexStop("a", window: .limitBucket(.weekly), resume: Failure.Resume(made: 0, state: .owed, until: day))])?.detail == "1 thread resumes when it is back")
        // One that waits to the reset and a night past it.
        let night = Double(reset + 12 * 3_600_000)
        #expect(line([codexStop("a", window: .limitBucket(.weekly), resume: Failure.Resume(made: 0, state: .owed, until: night))])?.detail == "1 thread resumes then")
        #expect(line([codexStop("a", window: .limitBucket(.weekly), resume: Failure.Resume(made: 0, state: .spent, why: .stale))])?.detail == "1 thread stopped")
    }

    @Test("Home says in one line what he can press nothing for, and leaves the rest to Needs You") func homeLine() {
        #expect(LimitStrip.homeLine([]) == nil)
        let owed = lines([stop("a")]), pressed = lines([stop("b", room: true, resume: spent)])
        #expect(LimitStrip.homeLine(owed) == w("Fable is out until~3:10 PM"))
        #expect(pressed.first?.resume == ["b"])
        #expect(LimitStrip.homeLine(pressed) == nil)
        #expect(LimitStrip.homeLine(owed + pressed) == w("Fable is out until~3:10 PM"))
        #expect(LimitStrip.homeLine(owed + owed) == w("Fable is out until~3:10 PM") + ", and 1 more")
    }
}
