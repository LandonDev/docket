import Foundation
import Observation
import Testing
import TempCodeContract
@testable import TempCodeClient

// The desktop's master/feedSeen.test.ts, the SeenVisit cases, case for case.

private let dwell = SeenRules.dwellMs
private let gap = SeenRules.visitGapMs

/// One ask of the host, as `[at, also]`.
private struct Ask: Equatable, CustomStringConvertible {
    let at: Int
    let also: [Int]
    init(_ at: Int, _ also: [Int]) {
        self.at = at
        self.also = also
    }
    var description: String { "[\(at), \(also)]" }
}

private struct NotConnected: Error {}

/// A visit over a host that takes each mark as the real one does (batchTimeline.ts `markSeen`): `at` forward only and
/// never past now, the times in `also` kept while newer than it. Each ask is kept in `marks`. With `held`, each ask
/// waits for the test to `answer` or `refuse` it; else the host answers on the next turn.
@MainActor
private final class World {
    private(set) var host: FeedSeen?
    private(set) var now = 1_000
    private var updates: [Int] = []
    private var isWhole = true
    private(set) var marks: [Ask] = []
    private var waiting: [(at: Int, also: [Int], answer: CheckedContinuation<FeedSeen, any Error>)] = []
    private(set) var visit: SeenVisit!

    init(_ start: FeedSeen? = FeedSeen(at: 100, lookedAt: 100), held: Bool = false) {
        host = start
        visit = SeenVisit(deps: .init(
            host: { [unowned self] in host },
            mark: { [unowned self] at, also in
                marks.append(Ask(at, also))
                if held {
                    return try await withCheckedThrowingContinuation { waiting.append((at, also, $0)) }
                }
                await Task.yield()
                return take(at, also)
            },
            updates: { [unowned self] in updates },
            whole: { [unowned self] _ in isWhole },
            now: { [unowned self] in now }
        ))
        // The board's read has answered before the first visit.
        visit.read()
    }

    private func take(_ at: Int, _ also: [Int]) -> FeedSeen {
        let upTo = max(host?.at ?? 0, min(at, now))
        let one = Set((host?.also ?? []) + also).filter { $0 > upTo && $0 <= now }.sorted()
        host = FeedSeen(at: upTo, lookedAt: now, also: one.isEmpty ? nil : one)
        visit.hostMoved()
        return host!
    }

    var draws: Int { visit.draws }
    func pass(_ ms: Int) { now += ms }
    func post(_ at: Int...) { updates += at }
    func whole(_ next: Bool) { isWhole = next }
    /// The client holds a new mark, with no push told yet.
    func setHost(_ seen: FeedSeen) { host = seen }
    func hostSays(_ seen: FeedSeen) {
        host = seen
        visit.hostMoved()
    }
    /// The host answers the oldest ask waiting, as `seen` (else as it would take it).
    func answer(_ seen: FeedSeen? = nil) {
        let ask = waiting.removeFirst()
        if let seen {
            host = seen
            visit.hostMoved()
        }
        ask.answer.resume(returning: seen ?? take(ask.at, ask.also))
    }
    func refuse() { waiting.removeFirst().answer.resume(throwing: NotConnected()) }

    /// The last call started has been answered.
    func flush() async { await visit.calls?.value }
    /// Every task waiting on this actor has run to where it waits (a held ask, an answer taken).
    func settle() async { for _ in 0..<10 { await Task.yield() } }

    /// These updates have been before him; then the host is asked.
    func see(_ at: Int...) async {
        for t in at { visit.shown(t) }
        visit.advance()
        await flush()
    }
}

private final class Flag: @unchecked Sendable { var hit = false }

@MainActor @Suite private struct FeedSeenTests {
    let w = World()

    @Test("draws from the host's mark until a visit takes one, then holds it still whatever the host's does")
    func holdsStill() async {
        #expect(w.visit.drawn == FeedSeen(at: 100, lookedAt: 100))
        // Between visits the board follows the host, and hears that it moved.
        w.hostSays(FeedSeen(at: 150, lookedAt: 150))
        #expect(w.visit.drawn == FeedSeen(at: 150, lookedAt: 150))
        #expect(w.draws == 1)
        w.post(500)
        w.visit.attend(true)
        // The update was before him for the dwell: the host's mark moves, the split on screen does not.
        w.pass(dwell)
        await w.see(500)
        #expect(w.marks == [Ask(500, [])])
        #expect(w.host?.at == 500)
        #expect(w.visit.drawn == FeedSeen(at: 150, lookedAt: 150))
        // The phone marks further on: still the mark taken when he arrived.
        w.hostSays(FeedSeen(at: 600, lookedAt: 2_000))
        #expect(w.visit.drawn == FeedSeen(at: 150, lookedAt: 150))
    }

    @Test("keeps the split through a short step away, and takes the host's mark again after a longer one")
    func shortStep() {
        w.visit.attend(true)
        w.hostSays(FeedSeen(at: 500, lookedAt: 1_200))
        w.visit.attend(false)
        w.pass(gap)
        w.visit.attend(true)
        #expect(w.visit.drawn?.at == 100)
        w.visit.attend(false)
        w.pass(gap + 1)
        w.visit.attend(true)
        #expect(w.visit.drawn == FeedSeen(at: 500, lookedAt: 1_200))
    }

    @Test("a host mark that differs only in the updates seen one by one is a new mark for a new visit, and the split holds within one")
    func alsoIsNew() {
        w.visit.attend(true)
        let drawn = w.draws
        w.hostSays(FeedSeen(at: 100, lookedAt: 100, also: [300]))
        #expect(w.visit.drawn == FeedSeen(at: 100, lookedAt: 100))
        #expect(w.draws == drawn)
        w.visit.attend(false)
        w.pass(gap + 1)
        w.visit.attend(true)
        #expect(w.visit.drawn == FeedSeen(at: 100, lookedAt: 100, also: [300]))
        #expect(w.draws == drawn + 1)
    }

    @Test("says a new visit began only when one did")
    func newVisit() {
        #expect(w.visit.attend(true) == true)
        #expect(w.visit.attend(true) == false)
        #expect(w.visit.attend(false) == false)
        #expect(w.visit.attend(false) == false)
        w.pass(gap)
        #expect(w.visit.attend(true) == false)
        w.visit.attend(false)
        w.pass(gap + 1)
        #expect(w.visit.attend(true) == true)
    }

    @Test("a visit that began before the host said its mark takes it when it comes")
    func lateHost() {
        let late = World(nil)
        #expect(late.visit.attend(true) == true)
        #expect(late.visit.drawn == nil)
        late.hostSays(FeedSeen(at: 300, lookedAt: 300))
        #expect(late.visit.drawn == FeedSeen(at: 300, lookedAt: 300))
        #expect(late.draws == 1)
        late.hostSays(FeedSeen(at: 400, lookedAt: 400))
        #expect(late.visit.drawn?.at == 300)
        #expect(late.draws == 1)
    }

    @Test("a visit that begins on a mark held from before takes the host's newer answer, and holds still once the board's read answers")
    func staleHeld() {
        w.visit.attend(true)
        w.visit.attend(false)
        w.pass(gap + 1)
        // He read the board on the desktop since; the phone still holds the mark of its last read.
        #expect(w.visit.attend(true) == true)
        #expect(w.visit.drawn?.at == 100)
        // The board's read answers with the host's newer mark: the visit takes it.
        w.hostSays(FeedSeen(at: 500, lookedAt: 500))
        #expect(w.visit.drawn == FeedSeen(at: 500, lookedAt: 500))
        w.visit.read()
        // From then on the split holds still.
        w.hostSays(FeedSeen(at: 600, lookedAt: 600))
        #expect(w.visit.drawn?.at == 500)
    }

    @Test("a board read answered after the visit began takes the host's mark even when no push told of it; one answered before holds the split")
    func readLocks() {
        w.visit.attend(true)
        w.visit.attend(false)
        w.pass(gap + 1)
        w.visit.attend(true)
        // The read's answer reached the client before its push did: the read alone takes it.
        w.setHost(FeedSeen(at: 400, lookedAt: 400))
        w.visit.read()
        #expect(w.visit.drawn?.at == 400)
        w.visit.attend(false)
        w.pass(gap + 1)
        // The read answered while the board was coming back, before the visit began: the mark it took holds.
        w.visit.read()
        w.visit.attend(true)
        w.hostSays(FeedSeen(at: 600, lookedAt: 600))
        #expect(w.visit.drawn?.at == 400)
    }

    @Test("the rule is on screen while its words' line is in the pane, its presses at the foot or not")
    func ruleVisible() {
        // A rule 60 pt tall whose foot runs 30 pt past the pane's visible foot: on screen (the dwell's test says no).
        #expect(SeenRules.visible(top: 950, bottom: 1_010, windowTop: 100, windowBottom: 980, covered: 32))
        #expect(!SeenRules.readable(top: 950, bottom: 1_010, windowTop: 100, windowBottom: 980, covered: 32))
        // Its words below the foot, or under the pinned heading: not on screen.
        #expect(!SeenRules.visible(top: 970, bottom: 1_030, windowTop: 100, windowBottom: 980, covered: 32))
        #expect(!SeenRules.visible(top: 110, bottom: 170, windowTop: 100, windowBottom: 980, covered: 32))
        #expect(SeenRules.visible(top: 132, bottom: 192, windowTop: 100, windowBottom: 980, covered: 32))
    }

    @Test("the iPad's rule with thread lines on, at the pane's foot, is on screen: judged against the pane's own foot")
    func ruleAtPaneFoot() {
        // pad/night-lines: the rule's words at about 982 pt of a 1,032 pt window, the list from 245 pt, nothing over
        // the board's foot. Judged to the pane's own foot, it is on screen; judged to the window's safe foot, which
        // holds the floating tab bar's inset (about 86 pt), it was not, and the head kept Show unseen beside it.
        #expect(SeenRules.visible(top: 968, bottom: 1_000, windowTop: 245, windowBottom: 1_032, covered: 32))
        #expect(!SeenRules.visible(top: 968, bottom: 1_000, windowTop: 245, windowBottom: 1_032 - 86, covered: 32))
    }

    @Test("the iPad's probe (rule 966-1010, window 256-1012, foot 894, cover 48): judged to the list's own foot, on screen")
    func ruleAtListFoot() {
        // The pager's foot (894) ends above the bottom bar's inset; the board's list runs on to 1,012 with nothing over it.
        #expect(!SeenRules.visible(top: 966, bottom: 1_010, windowTop: 256, windowBottom: min(1_012, 894), covered: 48))
        #expect(SeenRules.visible(top: 966, bottom: 1_010, windowTop: 256, windowBottom: min(1_012, .greatestFiniteMagnitude), covered: 48))
    }

    @Test("a rule drawn anew keeps its place when the view it replaced says it has gone")
    func ruleRedrawn() {
        var sight = SeenRules.RuleSight()
        let first = sight.report(1, CGRect(x: 0, y: 900, width: 400, height: 40))
        #expect(first)
        // Thread lines turned on: the new view reports first, then the old one goes.
        let moved = sight.report(2, CGRect(x: 0, y: 968, width: 400, height: 32))
        #expect(moved)
        let oldGone = sight.report(1, nil)
        #expect(!oldGone)
        #expect(sight.frame == CGRect(x: 0, y: 968, width: 400, height: 32))
        // Its own going clears it.
        let ownGone = sight.report(2, nil)
        #expect(ownGone)
        #expect(sight.frame == nil)
    }

    @Test("five listed rows shown over four older unseen ones tell the five one by one, and the mark stays")
    func fiveOverFour() async {
        w.post(200, 300, 400, 500, 600, 700, 800, 900, 1_000)
        w.visit.attend(true)
        await w.see(600, 700, 800, 900, 1_000)
        #expect(w.marks == [Ask(100, [600, 700, 800, 900, 1_000])])
        #expect(w.host == FeedSeen(at: 100, lookedAt: w.now, also: [600, 700, 800, 900, 1_000]))
    }

    @Test("an update he pressed is seen at once, as one that dwelt; outside a visit, or for a key that may not mark, it tells nothing")
    func pressed() async {
        w.post(200, 300, 400)
        // Before any visit: nothing is told.
        w.visit.see(300)
        await w.flush()
        #expect(w.marks.isEmpty)
        w.visit.attend(true)
        // The middle one pressed: told by its time, the mark staying under the one he has not read.
        w.visit.see(300)
        await w.flush()
        #expect(w.marks == [Ask(100, [300])])
        // The oldest pressed next: the mark moves through the unbroken run.
        w.visit.see(200)
        await w.flush()
        #expect(w.marks == [Ask(100, [300]), Ask(300, [])])
        #expect(w.host?.at == 300)
        // A key that may not move the mark tells nothing by a press.
        w.visit.allow(false)
        w.visit.see(400)
        await w.flush()
        #expect(w.marks.count == 2)
    }

    @Test("once the ones missing are shown too, the mark moves to the newest and tells none one by one")
    func missingShown() async {
        w.post(200, 300, 400, 500, 600, 700, 800, 900, 1_000)
        w.visit.attend(true)
        await w.see(600, 700, 800, 900, 1_000)
        await w.see(200, 300, 400, 500)
        #expect(w.marks == [Ask(100, [600, 700, 800, 900, 1_000]), Ask(1_000, [])])
        #expect(w.host == FeedSeen(at: 1_000, lookedAt: w.now))
    }

    @Test("a row skipped in the middle stops the mark there and does not hold back the ones above it")
    func skipped() async {
        w.post(200, 300, 400)
        w.visit.attend(true)
        await w.see(200, 400)
        #expect(w.marks == [Ask(200, [400])])
        // The skipped one is shown later: the mark goes through the one the host already holds.
        await w.see(300)
        #expect(w.marks == [Ask(200, [400]), Ask(400, [])])
    }

    @Test("while the pages held do not reach the host's mark, the mark stays and what was shown is told one by one")
    func notWhole() async {
        w.post(200)
        w.whole(false)
        w.visit.attend(true)
        await w.see(200)
        #expect(w.marks == [Ask(100, [200])])
        // The older page arrived: the mark goes through what the host holds.
        w.whole(true)
        w.visit.advance()
        await w.flush()
        #expect(w.marks == [Ask(100, [200]), Ask(200, [])])
    }

    @Test("an update the timeline has not confirmed is told one by one and never moves the mark")
    func unconfirmed() async {
        w.post(200)
        w.visit.attend(true)
        // The head shows 300 before the timeline holds it.
        await w.see(200, 300)
        #expect(w.marks == [Ask(200, [300])])
        #expect(w.host?.at == 200)
        w.post(300)
        w.visit.advance()
        await w.flush()
        #expect(w.marks == [Ask(200, [300]), Ask(300, [])])
    }

    @Test("asks once for the same rows, and again after the host did not take them")
    func asksOnce() async {
        let h = World(FeedSeen(at: 100, lookedAt: 100), held: true)
        h.post(200, 300)
        h.visit.attend(true)
        h.visit.shown(300)
        h.visit.advance()
        h.visit.advance()
        await h.settle()
        #expect(h.marks == [Ask(100, [300])])
        h.refuse()
        await h.settle()
        h.visit.advance()
        await h.settle()
        #expect(h.marks == [Ask(100, [300]), Ask(100, [300])])
        h.answer()
        await h.settle()
        #expect(h.host?.also == [300])
        h.visit.advance()
        await h.settle()
        #expect(h.marks.count == 2)
    }

    @Test("Mark seen tells no update one by one, draws the host's answer once it comes, and keeps the split when it does not")
    func markSeen() async throws {
        let h = World(FeedSeen(at: 100, lookedAt: 100), held: true)
        h.post(500)
        h.visit.attend(true)
        let press = Task { try await h.visit.markSeen(500) }
        await h.settle()
        #expect(h.marks == [Ask(500, [])])
        #expect(h.visit.drawn?.at == 100)
        h.answer(FeedSeen(at: 450, lookedAt: 1_000))
        try await press.value
        #expect(h.visit.drawn == FeedSeen(at: 450, lookedAt: 1_000))
        // A press below what the host holds asks for the host's own mark.
        let low = Task { try await h.visit.markSeen(300) }
        await h.settle()
        #expect(h.marks == [Ask(500, []), Ask(450, [])])
        h.refuse()
        await #expect(throws: NotConnected.self) { try await low.value }
        #expect(h.visit.drawn == FeedSeen(at: 450, lookedAt: 1_000))
    }

    @Test("a look of the dwell tells the host when he looked as it ends with his hands on the machine, unseen updates or not; a glance or still hands do not")
    func lookEnds() async {
        func look(_ stay: Int, active: Bool = true, setup: (World) -> Void = { _ in }) async -> [Ask] {
            let v = World(FeedSeen(at: 500, lookedAt: 900))
            v.post(400, 500)
            setup(v)
            v.visit.attend(true)
            v.pass(stay)
            v.visit.attend(false, active: active)
            await v.flush()
            return v.marks
        }
        // The host's own mark, never this screen's clock, and no update one by one.
        #expect(await look(dwell) == [Ask(500, [])])
        #expect(await look(dwell - 1) == [])
        #expect(await look(dwell) { $0.post(700) } == [Ask(500, [])])
        #expect(await look(dwell) { $0.whole(false) } == [Ask(500, [])])
        // Hands still when he left: they were told when they went still.
        #expect(await look(dwell, active: false) == [])
    }

    @Test("a look tells the host its own mark during a visit of the dwell, and the mark stays; a glance, a key that may only read, no host mark or no visit tell nothing")
    func lookDuring() async {
        w.post(700)
        w.visit.looked()
        w.visit.attend(true)
        w.visit.looked()
        w.pass(dwell)
        w.visit.allow(false)
        w.visit.looked()
        w.visit.allow(true)
        await w.flush()
        #expect(w.marks == [])
        w.visit.looked()
        await w.flush()
        #expect(w.marks == [Ask(100, [])])
        #expect(w.host == FeedSeen(at: 100, lookedAt: w.now))
        #expect(w.visit.drawn == FeedSeen(at: 100, lookedAt: 100))
        let none = World(nil)
        none.visit.attend(true)
        none.pass(dwell)
        none.visit.looked()
        await none.flush()
        #expect(none.marks == [])
    }

    @Test("a key that may only read takes the split and moves nothing")
    func readOnly() async {
        w.post(200)
        w.visit.allow(false)
        #expect(w.visit.attend(true) == true)
        w.hostSays(FeedSeen(at: 150, lookedAt: 1_100))
        #expect(w.visit.drawn?.at == 100)
        w.visit.shown(200)
        w.visit.advance()
        w.pass(dwell)
        w.visit.attend(false)
        let r = World(FeedSeen(at: 500, lookedAt: 900))
        r.post(500)
        r.visit.allow(false)
        r.visit.attend(true)
        r.pass(dwell)
        r.visit.attend(false)
        await w.settle()
        #expect(w.marks == [])
        #expect(r.marks == [])
    }

    @Test("an update shown outside a visit counts for nothing")
    func outsideVisit() async {
        w.post(200)
        w.visit.shown(200)
        w.visit.attend(true)
        w.visit.advance()
        await w.settle()
        #expect(w.marks == [])
        w.visit.attend(false)
        w.visit.shown(200)
        w.visit.advance()
        await w.settle()
        #expect(w.marks == [])
    }

    // The phone's own.

    @Test("a view reading the drawn mark hears when the host's moves between visits, and when a visit takes one")
    func observed() {
        let between = Flag()
        withObservationTracking { _ = w.visit.drawn } onChange: { between.hit = true }
        w.hostSays(FeedSeen(at: 150, lookedAt: 150))
        #expect(between.hit)
        let taken = Flag()
        withObservationTracking { _ = w.visit.drawn } onChange: { taken.hit = true }
        w.visit.attend(true)
        #expect(taken.hit)
        // Within the visit the split holds: nothing to redraw.
        let within = Flag()
        withObservationTracking { _ = w.visit.drawn } onChange: { within.hit = true }
        w.hostSays(FeedSeen(at: 300, lookedAt: 300))
        #expect(!within.hit)
    }

    @Test("an update is unseen above the mark unless it was seen one by one; the newer answer is the one further on")
    func markRules() {
        let mark = FeedSeen(at: 100, lookedAt: 100, also: [300])
        #expect(!mark.unseen(100))
        #expect(mark.unseen(200))
        #expect(!mark.unseen(300))
        #expect(FeedSeen(at: 200, lookedAt: 1).newer(than: mark))
        #expect(!FeedSeen(at: 50, lookedAt: 9_999).newer(than: mark))
        // Same `at`: more seen one by one is newer whatever the clock says; then the later look.
        #expect(FeedSeen(at: 100, lookedAt: 1, also: [300, 400]).newer(than: mark))
        #expect(!FeedSeen(at: 100, lookedAt: 9_999).newer(than: mark))
        #expect(FeedSeen(at: 100, lookedAt: 101, also: [300]).newer(than: mark))
        #expect(!mark.newer(than: mark))
    }

    @Test("a row is told once its dwell has run, and once only")
    func dwellOnce() {
        var d = SeenDwell()
        #expect(d.next(now: 0) == nil)
        d.visible(200, now: 0)
        d.visible(200, now: 1_000)
        #expect(d.next(now: 1_000) == 500)
        #expect(d.due(now: 1_499, active: true) == [])
        #expect(d.due(now: 1_500, active: true) == [200])
        #expect(d.due(now: 9_000, active: true) == [])
        d.hidden(200)
        d.visible(200, now: 9_000)
        #expect(d.next(now: 9_000) == nil)
        #expect(d.due(now: 20_000, active: true) == [])
    }

    @Test("a row hidden at 1.4 s and shown again starts over")
    func dwellStartsOver() {
        var d = SeenDwell()
        d.visible(200, now: 0)
        d.visible(300, now: 0)
        d.hidden(200)
        d.visible(200, now: 1_400)
        #expect(d.due(now: 1_500, active: true) == [300])
        #expect(d.next(now: 1_500) == 1_400)
        #expect(d.due(now: 2_899, active: true) == [])
        #expect(d.due(now: 2_900, active: true) == [200])
    }

    @Test("with him not active the rows wait, and are told when he is")
    func dwellInactive() {
        var d = SeenDwell()
        d.visible(200, now: 0)
        d.visible(100, now: 0)
        #expect(d.due(now: 5_000, active: false) == [])
        #expect(d.next(now: 5_000) == 0)
        #expect(d.due(now: 6_000, active: true) == [100, 200])
    }

    @Test("a new visit tells every row again")
    func dwellReset() {
        var d = SeenDwell()
        d.visible(200, now: 0)
        d.visible(300, now: 1_000)
        #expect(d.due(now: 1_500, active: true) == [200])
        d.reset()
        #expect(d.next(now: 1_500) == nil)
        d.visible(200, now: 2_000)
        #expect(d.due(now: 3_500, active: true) == [200])
    }

    // MARK: what can be read, from the head and the list

    @Test("an update that moves from the head to a row starts its dwell over, whichever view reports first")
    func sightHandoff() {
        // The head's clears first, then the row reports.
        var a = SeenSight()
        a.visit(true, now: 0)
        a.head(100, now: 0)
        a.head(200, now: 1_400)
        a.row(100, true, now: 1_450)
        #expect(a.due(now: 1_500, active: true) == [])
        #expect(a.due(now: 2_949, active: true) == [200])
        #expect(a.due(now: 2_950, active: true) == [100])
        // The row reports first, while the head still shows it: the 1.4 s in the head is not kept.
        var b = SeenSight()
        b.visit(true, now: 0)
        b.head(100, now: 0)
        b.row(100, true, now: 1_390)
        b.head(200, now: 1_400)
        #expect(b.due(now: 1_500, active: true) == [])
        #expect(b.next(now: 1_500) == 1_400)
        #expect(b.due(now: 2_900, active: true) == [100, 200])
    }

    @Test("an update that moves from a row to the head starts its dwell over, whichever view reports first")
    func sightPromotion() {
        // The timeline listed it as a row before the status push made it the head: the row's 1.4 s is not the head's.
        var a = SeenSight()
        a.visit(true, now: 0)
        a.row(300, true, now: 0)
        a.head(300, now: 1_400)
        #expect(a.due(now: 1_500, active: true) == [])
        #expect(a.due(now: 2_899, active: true) == [])
        #expect(a.due(now: 2_900, active: true) == [300])
        // The head takes it first, and the row leaves after: the head's own dwell runs on from when it took it.
        var b = SeenSight()
        b.visit(true, now: 0)
        b.row(300, true, now: 0)
        b.head(300, now: 1_000)
        b.row(300, false, now: 1_100)
        #expect(b.due(now: 2_499, active: true) == [])
        #expect(b.due(now: 2_500, active: true) == [300])
    }

    @Test("nothing dwells outside a visit, and a visit's start times what is already on screen from then")
    func sightVisit() {
        var s = SeenSight()
        s.head(100, now: 0)
        s.row(90, true, now: 0)
        #expect(s.next(now: 5_000) == nil)
        #expect(s.due(now: 5_000, active: true) == [])
        s.visit(true, now: 5_000)
        #expect(s.due(now: 6_499, active: true) == [])
        #expect(s.due(now: 6_500, active: true) == [90, 100])
        // The visit ends: what was timing stops, and the next visit tells afresh.
        s.row(80, true, now: 6_600)
        s.visit(false, now: 7_000)
        #expect(s.due(now: 9_000, active: true) == [])
        s.visit(true, now: 10_000)
        #expect(s.due(now: 11_500, active: true) == [80, 90, 100])
    }

    @Test("a row that leaves the list and the head stops, and a restart after still hands times every row again")
    func sightRestart() {
        var s = SeenSight()
        s.visit(true, now: 0)
        s.row(100, true, now: 0)
        s.row(100, false, now: 1_000)
        #expect(s.due(now: 2_000, active: true) == [])
        s.row(100, true, now: 2_000)
        // Nobody at the glass: it waits. His touch starts it over.
        #expect(s.due(now: 30_000, active: false) == [])
        s.restart(now: 30_000)
        #expect(s.due(now: 31_499, active: true) == [])
        #expect(s.due(now: 31_500, active: true) == [100])
    }

    @Test("an untouched visit tells the host nothing: the look is told only after a real touch, twenty seconds on")
    func stillRule() {
        // Never touched, or touched long before the board came forward (a notice opened it): nothing.
        #expect(SeenRules.stillIn(lastTouch: 0, now: 50_000) == nil)
        #expect(SeenRules.stillIn(lastTouch: 10_000, now: 40_000) == nil)
        // Touched a moment ago: told once he has been still the whole window.
        #expect(SeenRules.stillIn(lastTouch: 40_000, now: 41_000) == 19_000)
        #expect(SeenRules.stillIn(lastTouch: 40_000, now: 60_000) == 0)
        // Once armed, a waker a moment late still tells (the window's end is not a millisecond to hit) ...
        #expect(SeenRules.stillLeft(lastTouch: 40_000, now: 60_001) == 0)
        #expect(SeenRules.stillLeft(lastTouch: 40_000, now: 75_000) == 0)
        // ... and a touch since the wait began moves it on by what is left.
        #expect(SeenRules.stillLeft(lastTouch: 55_000, now: 60_001) == 14_999)
    }

    @Test("a row can be read with four fifths of it in the list's window, clear of the pinned heading")
    func readableRule() {
        // The list's window on screen is 318 to 874, its first 32 points under the heading.
        func reads(_ top: Double, _ bottom: Double) -> Bool {
            SeenRules.readable(top: top, bottom: bottom, windowTop: 318, windowBottom: 874, covered: 32)
        }
        // Five rows 50 pt tall from 358 to 608, as the simulator drew them: every one can be read.
        for top in stride(from: 358.0, to: 608.0, by: 50.0) { #expect(reads(top, top + 50)) }
        // Under the heading, or half under it: not read. Four fifths clear of it: read.
        #expect(!reads(320, 370))
        #expect(!reads(330, 380))
        #expect(reads(340, 390))
        // Running off the window's foot.
        #expect(reads(830, 880))
        #expect(!reads(840, 890))
        #expect(!reads(900, 950))
        // Before the window is known, and for a row with no height, nothing is read.
        #expect(!SeenRules.readable(top: 358, bottom: 408, windowTop: 0, windowBottom: 0, covered: 32))
        #expect(!reads(400, 400))
    }

    @Test("the visible fold row is above the dock and the row under it is unreadable")
    func dockReadability() {
        let heading = 35.67
        let dockTop: Double = 754
        #expect(SeenRules.readable(top: 607, bottom: 657, windowTop: 290, windowBottom: dockTop, covered: heading))
        #expect(!SeenRules.readable(top: 730, bottom: 780, windowTop: 290, windowBottom: dockTop, covered: heading))
        #expect(!SeenRules.readable(top: 313, bottom: 363, windowTop: 290, windowBottom: dockTop, covered: heading))
    }

}
