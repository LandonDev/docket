import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

// The desktop's src/shared/mastersPage.test.ts, case for case.

private let NOW = 1_800_000_000_000
private let MIN = 60_000
private let HOUR = 60 * MIN

fileprivate typealias Page = MastersPage

private func brief(
    id: String = "m1",
    title: String = "Docket Philosophy",
    status: String = "watching",
    asks: Bool? = nil,
    line: String? = "Landing the last three lanes, then the gate",
    lineAt: Int? = NOW - 4 * MIN,
    needs: [NeedsYou] = [],
    failedStep: MasterBrief.FailedStep? = nil,
    threads: [MasterBrief.Thread] = [],
    failure: MasterBrief.Failure? = nil,
    updatedAt: Int = NOW - MIN,
    readAt: Int? = NOW,
    parent: String? = nil,
    blocked: MasterBrief.Blocked? = nil,
    landed: MasterBrief.Landed? = nil,
    seen: HeldMaster.Seen = .init()
) -> HeldMaster {
    HeldMaster(MasterBrief(id: id, title: title, asks: asks, status: status, line: line, lineAt: lineAt, needs: needs, failedStep: failedStep, threads: threads, failure: failure, updatedAt: updatedAt, readAt: readAt, parent: parent, blocked: blocked, landed: landed), seen: seen)
}

private func thread(_ id: String, _ title: String, _ status: String, host: String = "box") -> MasterBrief.Thread {
    MasterBrief.Thread(id: id, title: title, status: status, host: host)
}

private func hostsOf(_ byHost: [(String, [HeldMaster])]) -> [HostMasters] {
    byHost.map { HostMasters(hostId: $0.0, masters: $0.1) }
}

private func box(_ briefs: HeldMaster...) -> [HostMasters] { hostsOf([("box", briefs)]) }

private let running = [thread("c1", "Lane A", "running")]

private func landed(_ titles: [String], _ count: Int? = nil, at: Int? = NOW - HOUR) -> MasterBrief.Landed {
    MasterBrief.Landed(titles: titles, count: count ?? titles.count, at: at)
}

/// At rest, its batch finished an hour ago, and he last looked two hours ago.
private func finished(id: String = "m1", title: String = "Docket Philosophy", line: String? = "Landing the last three lanes, then the gate", lineAt: Int? = NOW - 4 * MIN, threads: [MasterBrief.Thread] = [], updatedAt: Int = NOW - HOUR, readAt: Int? = NOW - 2 * HOUR, parent: String? = nil, landed batch: MasterBrief.Landed? = landed(["Settings sheet"])) -> HeldMaster {
    brief(id: id, title: title, status: "idle", line: line, lineAt: lineAt, threads: threads, updatedAt: updatedAt, readAt: readAt, parent: parent, landed: batch)
}

private func rows(_ hosts: [HostMasters]) -> [Page.PageRow] { Page.pageRows(hosts, now: NOW) }

private func need(_ key: String, _ kind: Page.PageNeed.Kind, _ title: String, detail: String? = nil, open: (String, String) = ("box", "m1"), step: String? = nil) -> Page.PageNeed {
    Page.PageNeed(key: key, kind: kind, title: title, detail: detail, open: .init(hostId: open.0, id: open.1), step: step)
}

@Suite struct MastersPageOrderTests {
    @Test("sorts by need: something only he can do, then working, then quiet, then finished") func order() {
        let listed = rows(box(
            finished(id: "f", title: "Alpha finished"),
            brief(id: "q", title: "Bravo paused", status: "paused"),
            brief(id: "w", title: "Charlie works"),
            brief(id: "n", title: "Zulu asks", needs: [NeedsYou(id: "n1", title: "Pick a board look", at: NOW)])
        ))
        #expect(listed.map(\.masterId) == ["n", "w", "q", "f"])
        #expect(listed.map(\.tier) == [.needs, .working, .quiet, .finished])
    }

    @Test("keeps a row its place inside a tier: by title, whatever the host order") func byTitle() {
        let listed = rows(hostsOf([("mac", [brief(id: "b", title: "beta")]), ("box", [brief(id: "c", title: "Gamma"), brief(id: "a", title: "Alpha")])]))
        #expect(listed.map(\.title) == ["Alpha", "beta", "Gamma"])
        #expect(listed.map(\.hostId) == ["box", "mac", "box"])
    }

    @Test("lists what the menu bar lists (needs him or at work), and a finished batch besides") func whatIsListed() {
        let hosts = box(brief(id: "w"), brief(id: "n", status: "waiting"), brief(id: "idle", status: "idle"), finished(id: "f"))
        #expect(rows(hosts).map(\.masterId).sorted() == ["f", "n", "w"])
    }

    @Test("a master at rest with nothing for him is not listed") func atRest() {
        #expect(rows(box(brief(status: "idle"), brief(id: "m2", status: "stopped"))).isEmpty)
    }

    @Test("working is a turn on or a thread at work; a master at rest counts a queued thread; paused threads alone are quiet") func working() {
        func tier(_ held: HeldMaster) -> Page.Tier? { rows(box(held)).first?.tier }
        let queued = [thread("c1", "Lane A", "queued")]
        #expect(tier(brief(status: "running")) == .working)
        #expect(tier(brief(status: "idle", threads: running)) == .working)
        #expect(tier(brief(status: "idle", threads: [thread("c1", "Lane A", "watching")])) == .working)
        #expect(tier(brief(status: "idle", threads: queued)) == .working)
        #expect(tier(brief(status: "paused")) == .quiet)
        // a master that watches, watches its batch: a queued thread is still to do, paused threads leave it still
        #expect(tier(brief(status: "watching", threads: queued + [thread("c2", "Lane B", "paused")])) == .working)
        #expect(tier(brief(status: "watching", threads: [thread("c2", "Lane B", "paused")])) == .quiet)
        // his Stop is not rest: a stopped master over queued threads stands still
        #expect(tier(brief(status: "stopped", threads: queued)) == .quiet)
        // with no thread out it watches work of its own
        #expect(tier(brief(status: "watching", threads: [])) == .working)
        // a thread on another host kept as that host's word that it is done is not out: the gate may be what it watches
        #expect(tier(brief(status: "watching", threads: [thread("far", "Render it", "done", host: "pc")])) == .working)
    }

    @Test("a master queued for its own turn is listed, standing still") func queuedTurn() {
        let row = rows(box(brief(status: "queued", threads: []))).first
        #expect(row?.tier == .quiet)
        #expect(row?.mark == .queued)
    }
}

@Suite struct MastersPageRowTests {
    @Test("a subagent can ask while the master or a batch thread runs") func subagentAsks() {
        let child = MasterBrief.Thread(id: "c", title: "Build", status: "running", host: "box", asks: true)
        let held = brief(status: "running", asks: true, threads: [child])
        #expect(Page.needsOf(held, now: NOW) == [.ask, .thread(id: "c", host: "box", title: "Build")])
        #expect(Page.needsOf(brief(status: "running"), now: NOW).isEmpty)
        #expect(Page.why(held, now: NOW) == "Needs your answer")
        #expect(Page.why(brief(status: "running"), now: NOW) == nil)
    }

    @Test("a master with nothing for him is its title and its status, with when it wrote it") func plainRow() throws {
        let row = try #require(rows(box(brief())).first)
        #expect(row.title == "Docket Philosophy")
        #expect(row.line == "Landing the last three lanes, then the gate")
        #expect(row.at == NOW - 4 * MIN)
        #expect(row.needs.isEmpty)
        #expect(row.subs.isEmpty)
    }

    @Test("with no status of its own it says its state's word, and carries no time") func stateWord() {
        let working = rows(box(brief(status: "running", line: nil, lineAt: nil))).first
        #expect(working?.line == "Working")
        #expect(working?.at == nil)
        // at rest over a batch at work it is at work (`masterRunning`)
        #expect(rows(box(brief(status: "idle", line: nil, lineAt: nil, threads: running))).first?.line == "Working")
        let waiting = rows(box(brief(status: "idle", line: nil, lineAt: nil, threads: [thread("c", "A", "paused")]))).first
        #expect(waiting?.line == "Waiting on its batch")
        #expect(waiting?.at == nil)
    }

    @Test("lists every thing only he can do, in the menu's order, each with the thread its press opens") func needsInOrder() throws {
        let row = try #require(rows(box(brief(
            status: "waiting",
            needs: [
                NeedsYou(id: "n1", title: "Enter the code Apple sent to your phone", detail: "Push notifications, on the Mac", at: NOW),
                NeedsYou(id: "old", title: "Gone", at: NOW - HOUR, expiresAt: NOW - 1),
            ],
            failedStep: .init(name: "Gate", at: NOW - MIN),
            threads: running + [thread("c2", "Pricing survey", "waiting", host: "mac")],
            failure: .init(summary: "The harness died mid-turn", cap: false)
        ))).first)
        #expect(row.tier == .needs)
        #expect(row.needs == [
            need("item:n1", .item, "Enter the code Apple sent to your phone", detail: "Push notifications, on the Mac"),
            need("ask", .ask, "Needs your answer"),
            need("thread:mac:c2", .thread, "Pricing survey", detail: "Needs your answer", open: ("mac", "c2")),
            need("step:Gate", .step, "Tests failed", step: "Gate"),
            need("failure", .failure, "The harness died mid-turn"),
        ])
        // the failure is an item under the row, so the line keeps the master's own words
        #expect(row.line == "Landing the last three lanes, then the gate")
    }

    @Test("a failure that only shows is the line: a usage cap, or one he has seen") func failureLine() {
        let cap = rows(box(brief(status: "error", threads: running, failure: .init(summary: "Fable limit reached", cap: true)))).first
        #expect(cap?.tier == .working)
        #expect(cap?.line == "Fable limit reached")
        #expect(cap?.at == nil)
        #expect(cap?.needs == [])
        let seen = rows(box(brief(status: "error", threads: running, failure: .init(summary: "The harness died", cap: false), seen: .init(turn: "The harness died")))).first
        #expect(seen?.line == "The harness died")
        #expect(seen?.needs == [])
    }

    @Test("a failed step he has seen on this phone (Run again sent) does not call him; the step failing again does") func seenStep() {
        let failed = MasterBrief.FailedStep(name: "Gate", at: NOW - MIN)
        #expect(Page.needsOf(brief(failedStep: failed, seen: .init(step: "Gate \(NOW - MIN)")), now: NOW).isEmpty)
        #expect(Page.needsOf(brief(failedStep: .init(name: "Gate", at: NOW), seen: .init(step: "Gate \(NOW - MIN)")), now: NOW) == [.step(name: "Gate", at: NOW)])
    }
}

@Suite struct MastersPageStuckTests {
    static let blocked = MasterBrief.Blocked(id: "c9", title: "Icon set", why: "interrupted", host: "box")

    /// At rest, its batch blocked, with news he has not looked at.
    func stuck(status: String = "stopped", updatedAt: Int = NOW - MIN, readAt: Int? = NOW - HOUR, blocked: MasterBrief.Blocked? = Self.blocked) -> HeldMaster {
        brief(status: status, threads: [], updatedAt: updatedAt, readAt: readAt, blocked: blocked)
    }

    @Test("keeps its master listed, standing still, and says what blocks it: nobody works on it and it cannot finish") func listed() throws {
        let row = try #require(rows(box(stuck())).first)
        #expect(row.tier == .quiet)
        #expect(row.mark == .stopped)
        #expect(row.line == "Blocked: Icon set was stopped")
        #expect(row.at == nil)
        #expect(row.needs.isEmpty)
        let errored = rows(box(stuck(status: "idle", blocked: .init(id: "c9", title: "Icon set", why: "errored", host: "box")))).first
        #expect(errored?.mark == .failed)
        #expect(errored?.line == "Blocked: Icon set errored")
    }

    @Test("does not call him: no need line, and Home's mark stays out") func noCall() {
        let hosts = box(stuck())
        #expect(rows(hosts).first?.needs == [])
        #expect(!Page.anyNeeds(hosts, now: NOW))
    }

    @Test("leaves once he has looked at the master, or a day after its last news") func leaves() {
        #expect(rows(box(stuck(readAt: NOW))).isEmpty)
        #expect(rows(box(stuck(updatedAt: NOW - Page.finishedStaysMs, readAt: 0))).isEmpty)
        #expect(rows(box(stuck(updatedAt: NOW - Page.finishedStaysMs + 1, readAt: 0))).count == 1)
    }

    @Test("a master that only watches a batch that cannot go on stands still and says the blocker, read or not") func watchingBlocked() {
        let row = rows(box(brief(status: "watching", threads: [], readAt: NOW, blocked: Self.blocked))).first
        #expect(row?.tier == .quiet)
        #expect(row?.mark == .stopped)
        #expect(row?.line == "Blocked: Icon set was stopped")
        #expect(row?.at == nil)
        // a thread only paused leaves the master's own standing as its lead
        let paused = rows(box(brief(status: "watching", threads: [thread("c9", "Icon set", "paused")], blocked: .init(id: "c9", title: "Icon set", why: "paused", host: "box")))).first
        #expect(paused?.tier == .quiet)
        #expect(paused?.mark == .paused)
        #expect(paused?.line == "Blocked: Icon set paused")
    }

    @Test("changes nothing for a master at work or one that needs him: its own status stands") func ownStatusStands() {
        let line = "Landing the last three lanes, then the gate"
        let runningRow = rows(box(brief(status: "running", blocked: Self.blocked))).first
        #expect(runningRow?.tier == .working)
        #expect(runningRow?.line == line)
        let threadRow = rows(box(brief(threads: running, blocked: Self.blocked))).first
        #expect(threadRow?.tier == .working)
        #expect(threadRow?.line == line)
        let asks = rows(box(brief(status: "waiting", blocked: Self.blocked))).first
        #expect(asks?.tier == .needs)
        #expect(asks?.mark == .waiting)
        #expect(asks?.line == line)
    }

    @Test("a master at rest with nothing blocked is still not listed") func notBlocked() {
        #expect(rows(box(stuck(blocked: nil))).isEmpty)
    }
}

@Suite struct MastersPageMarkTests {
    fileprivate func mark(_ held: HeldMaster) -> Page.Mark? { rows(box(held)).first?.mark }

    @Test("is the needs-you mark first, then a failure that shows, then what the master is doing") func lead() {
        #expect(mark(brief(status: "waiting", threads: running)) == .waiting)
        #expect(mark(brief(status: "error", threads: running, failure: .init(summary: "Fable limit reached", cap: true))) == .failed)
        #expect(mark(brief(status: "running")) == .working)
        #expect(mark(finished()) == .done)
    }

    @Test("a master that stands still says how: paused, queued, stopped") func still() {
        #expect(mark(brief(status: "paused")) == .paused)
        #expect(mark(brief(status: "idle", threads: [thread("c", "A", "paused")])) == .paused)
        #expect(mark(brief(status: "paused", threads: [thread("d", "B", "queued")])) == .paused)
        // at rest over a queued thread it is at work (`masterRunning`)
        #expect(mark(brief(status: "idle", threads: [thread("d", "B", "queued")])) == .working)
        #expect(mark(brief(status: "stopped", threads: [thread("d", "B", "queued")])) == .queued)
    }
}

@Suite struct MastersPageSubTests {
    func top(status: String = "watching", threads: [MasterBrief.Thread] = []) -> HeldMaster { brief(id: "top", title: "Release train", status: status, threads: threads) }
    func sub(status: String = "watching", needs: [NeedsYou] = [], threads: [MasterBrief.Thread] = []) -> HeldMaster { brief(id: "sub", title: "Watch app", status: status, needs: needs, threads: threads, parent: "top") }

    @Test("is no row of its own while it needs nothing") func noRow() {
        let listed = rows(box(top(), sub()))
        #expect(listed.map(\.masterId) == ["top"])
        #expect(listed.first?.subs == [])
    }

    @Test("shows under its master, with its own needs, once it needs him") func under() throws {
        let listed = rows(box(top(), sub(needs: [NeedsYou(id: "n1", title: "Pick a watch face", at: NOW)])))
        #expect(listed.count == 1)
        let row = try #require(listed.first)
        #expect(row.masterId == "top")
        #expect(row.tier == .needs)
        #expect(row.needs.isEmpty)
        #expect(row.subs == [Page.PageSub(hostId: "box", masterId: "sub", title: "Watch app", needs: [need("item:n1", .item, "Pick a watch face", open: ("box", "sub"))])])
    }

    @Test("its question is said once: as the sub-master, not also as a thread of the batch above") func saidOnce() {
        let row = rows(box(top(threads: [thread("sub", "Watch app", "waiting")]), sub(status: "waiting"))).first
        #expect(row?.needs == [])
        #expect(row?.subs.map { $0.needs.map(\.kind) } == [[.ask]])
    }

    @Test("its work lists a master that is itself at rest") func subWork() {
        let listed = rows(box(top(status: "idle"), sub(status: "idle", threads: running)))
        #expect(listed.map(\.masterId) == ["top"])
        #expect(listed.map(\.tier) == [.working])
    }

    @Test("a sub-master of a sub-master shows under the top master") func deep() {
        let deep = brief(id: "deep", title: "Complications", status: "waiting", parent: "sub")
        let listed = rows(hostsOf([("box", [top(), sub()]), ("mac", [deep])]))
        #expect(listed.count == 1)
        #expect(listed.first?.subs.map { [$0.hostId, $0.masterId] } == [["mac", "deep"]])
    }

    @Test("a question two masters down is said once: as the master that asks, not as a thread of the one between") func twoDown() {
        let between = sub(threads: [thread("deep", "Complications", "waiting")])
        let deep = brief(id: "deep", title: "Complications", status: "waiting", parent: "sub")
        let row = rows(box(top(), between, deep)).first
        #expect(row?.needs == [])
        #expect(row?.subs.map(\.masterId) == ["deep"])
        #expect(row?.subs.map { $0.needs.map(\.kind) } == [[.ask]])
    }

    @Test("a thread a batch says waits, whose own master brief asks nothing, stays a line of that batch") func olderRecord() {
        let row = rows(box(top(threads: [thread("sub", "Watch app", "waiting")]), sub(status: "running"))).first
        #expect(row?.needs.map(\.kind) == [.thread])
        #expect(row?.subs == [])
    }

    @Test("whose master this side does not hold is a row of its own; a loop never hangs") func orphanAndLoop() {
        #expect(rows(box(sub())).map(\.masterId) == ["sub"])
        let loop = rows(box(brief(id: "a", title: "A", parent: "b"), brief(id: "b", title: "B", parent: "a")))
        #expect(loop.map(\.masterId) == ["a"])
    }

    @Test("that finished is not his news: its master is not listed for it") func finishedSub() {
        #expect(rows(box(top(status: "idle"), finished(id: "sub", parent: "top"))).isEmpty)
    }
}

@Suite struct MastersPageFinishedTests {
    @Test("stays, with what landed in one line and when it finished, until he looks at it") func stays() throws {
        let row = try #require(rows(box(finished(landed: landed(["Settings sheet", "Pricing tiers"], 9)))).first)
        #expect(row.tier == .finished)
        #expect(row.mark == .done)
        #expect(row.line == "Landed Settings sheet, Pricing tiers and 7 more")
        #expect(row.at == NOW - HOUR)
        // his read mark passed the finish: it leaves
        #expect(rows(box(finished(readAt: NOW - HOUR))).isEmpty)
        #expect(rows(box(finished(readAt: NOW))).isEmpty)
    }

    @Test("is not brought back by later news of a batch he already looked at") func laterNews() {
        #expect(rows(box(finished(updatedAt: NOW - MIN, readAt: NOW - 30 * MIN))).isEmpty)
    }

    @Test("leaves a day after it finished, read or not") func dayLater() {
        let at = NOW - Page.finishedStaysMs
        #expect(Page.finishedUnseen(finished(readAt: 0, landed: landed(["A"], 1, at: at + 1)).brief, now: NOW))
        #expect(!Page.finishedUnseen(finished(readAt: 0, landed: landed(["A"], 1, at: at)).brief, now: NOW))
    }

    @Test("is said only once the engine finished the batch: landings alone are not a finish") func notFinished() {
        #expect(!Page.finishedUnseen(finished(readAt: 0, landed: landed(["A"], 1, at: nil)).brief, now: NOW))
        #expect(rows(box(finished(readAt: 0, landed: landed(["A"], 1, at: nil)))).isEmpty)
        #expect(rows(box(finished(landed: nil))).isEmpty)
    }

    @Test("a host with no read mark never says he looked") func noMark() {
        #expect(Page.finishedUnseen(finished(readAt: nil).brief, now: NOW))
    }

    @Test("is not said of a master still at work") func stillWorking() {
        let row = rows(box(finished(threads: running))).first
        #expect(row?.tier == .working)
        #expect(row?.line == "Landing the last three lanes, then the gate")
    }

    @Test("a batch archived at its end still says it finished: the count with no names") func archived() {
        let row = rows(box(finished(landed: landed([], 6)))).first
        #expect(row?.tier == .finished)
        #expect(row?.line == "Landed 6 threads")
        #expect(row?.at == NOW - HOUR)
    }

    @Test("one that landed nothing says the master's own words only if it wrote them after the finish, else that it finished") func landedNothing() {
        let older = rows(box(finished(lineAt: NOW - 2 * HOUR, landed: landed([], 0)))).first
        #expect(older?.tier == .finished)
        #expect(older?.line == "Finished")
        #expect(older?.at == NOW - HOUR)
        let after = rows(box(finished(line: "All five reports are in", lineAt: NOW - 30 * MIN, landed: landed([], 0)))).first
        #expect(after?.line == "All five reports are in")
        #expect(after?.at == NOW - HOUR)
        #expect(rows(box(finished(line: nil, lineAt: nil, landed: landed([], 0)))).first?.line == "Finished")
    }

    @Test("says one, two, or two and the rest, cut at a word") func landedWords() throws {
        #expect(Page.landedLine(landed(["Settings sheet"])) == "Landed Settings sheet")
        #expect(Page.landedLine(landed(["Settings sheet"], 5)) == "Landed Settings sheet and 4 more")
        #expect(Page.landedLine(landed(["Settings sheet", "Pricing tiers"])) == "Landed Settings sheet and Pricing tiers")
        #expect(Page.landedLine(landed(["Settings sheet", "Pricing tiers"], 3)) == "Landed Settings sheet, Pricing tiers and 1 more")
        #expect(Page.landedLine(landed([], 1)) == "Landed 1 thread")
        #expect(Page.landedLine(landed([], 0)) == nil)
        let long = try #require(Page.landedLine(landed(["A thread whose title runs on for a very long time indeed, past any row", "And another whose title is no shorter than the first one was"], 40)))
        #expect(long.count <= Page.landedLineMax)
        #expect(long.hasSuffix("…"))
    }
}

@Suite struct MastersRulesTests {
    @Test("an empty feed leaves the page empty and Home unmarked after the hosts answer") func emptyFeed() {
        let hosts = hostsOf([("box", []), ("mac", [])])
        let listed = rows(hosts)
        #expect(listed.isEmpty)
        #expect(!Page.anyNeeds(hosts, now: NOW))
        #expect(!Page.loading(rowsEmpty: listed.isEmpty, hosts: [(.open, true), (.open, true)]))
    }

    @Test("Home's mark: any master that needs him, a sub-master's need too; a seen failure does not count") func anyNeeds() {
        #expect(!Page.anyNeeds(box(brief()), now: NOW))
        #expect(Page.anyNeeds(box(brief(), brief(id: "sub", status: "waiting", parent: "m1")), now: NOW))
        #expect(!Page.anyNeeds(box(brief(failure: .init(summary: "Died", cap: false), seen: .init(turn: "Died"))), now: NOW))
        #expect(!Page.anyNeeds(box(brief(needs: [NeedsYou(id: "x", title: "Gone", at: NOW - HOUR, expiresAt: NOW)])), now: NOW))
    }

    @Test("a state's word, else that it waits on its batch") func stateWords() {
        #expect(Page.stateWords("running") == "Working")
        #expect(Page.stateWords("watching") == "Waiting on background work", "the brief carries no busy line: an older host's words, never Watching")
        #expect(Page.stateWords("stopped") == "Stopped")
        #expect(Page.stateWords("idle") == "Waiting on its batch")
    }

    @Test("a failed step is said as a person reads it: the stored Gate is the tests, Run again names it as stored") func stepWord() throws {
        let gate = try #require(rows(box(brief(failedStep: .init(name: "Gate", at: NOW - MIN)))).first?.needs.first)
        #expect(gate.title == "Tests failed" && gate.step == "Gate" && gate.key == "step:Gate")
        let deploy = try #require(rows(box(brief(failedStep: .init(name: "Deploy", at: NOW - MIN)))).first?.needs.first)
        #expect(deploy.title == "Deploy failed" && deploy.step == "Deploy")
    }

    @Test("a watching master with no status line says what it waits on, never Watching") func watchingNoLine() {
        let row = rows(box(brief(line: nil, lineAt: nil))).first
        #expect(row?.line == "Waiting on background work")
        #expect(row?.line.hasPrefix("Watching") == false)
    }

    @Test("the finish: the host's while the master is at work and its turn has not failed, none otherwise") func finish() {
        let eta = Eta(at: NOW + 100 * MIN, low: NOW + 80 * MIN, high: NOW + 130 * MIN, asOf: NOW, basis: EtaBasis(from: .measured, samples: 12))
        func with(_ held: HeldMaster, eta: Eta?) -> HeldMaster {
            var next = held
            let b = held.brief
            next.brief = MasterBrief(id: b.id, title: b.title, status: b.status, line: b.line, lineAt: b.lineAt, needs: b.needs, failedStep: b.failedStep, threads: b.threads, failure: b.failure, updatedAt: b.updatedAt, readAt: b.readAt, parent: b.parent, eta: eta, blocked: b.blocked, landed: b.landed)
            return next
        }
        #expect(Page.finish(with(brief(), eta: eta))?.at == NOW + 100 * MIN)
        #expect(Page.finish(with(brief(status: "idle"), eta: eta)) == nil, "at rest: no finish")
        #expect(Page.finish(with(brief(status: "idle", threads: running), eta: eta)) == eta, "a thread of its batch still out")
        #expect(Page.finish(brief()) == nil, "the host gave none")
        #expect(Page.finish(with(brief(status: "error", threads: running, failure: .init(summary: "Fable limit reached", cap: true)), eta: eta)) == nil, "its own turn failed")
    }

    @Test("blocked words: a thread with no name, and one out of reach") func blockedWords() {
        #expect(Page.blockedWords(why: "no-turn", who: "  ") == "Blocked: a thread ended its turn without completing")
        #expect(Page.blockedWords(why: "unreachable", who: "Icon set") == "Blocked: Icon set is out of reach on another host")
        #expect(Page.blockedWords(why: "unreachable", who: "Icon set", host: "the box") == "Blocked: Icon set is out of reach on the box")
    }
}

@Suite struct MastersReconcileTests {
    @Test("a host's whole word of its threads in other hosts' batches: a thread it no longer names is not out, one it names is as it says") func reconciles() throws {
        // Before the Mac went offline the box's master recorded c1 waiting and c2 running on it; p1 runs on the PC.
        let master = brief(id: "m1", status: "idle", threads: [thread("c1", "Build the board", "waiting", host: "mac"), thread("c2", "Lane B", "running", host: "mac"), thread("p1", "On the PC", "running", host: "pc")])
        let hosts = hostsOf([("box", [master]), ("mac", [])])
        #expect(Page.pageRows(hosts, now: NOW).first?.needs.map(\.kind) == [.thread])
        // Back up, the Mac names only c3: c1 was answered and settled, c2 ended, c3 asks.
        let out = [MasterBriefs.Out(id: "c3", title: "Lane C", status: "waiting", masterId: "m1"), MasterBriefs.Out(id: "x", title: "Another batch", status: "running", masterId: "elsewhere")]
        let laid = Page.reconciled(hosts, outs: [(hostId: "mac", out: out)])
        let held = try #require(laid.first?.masters.first)
        #expect(held.brief.threads.map { "\($0.id) \($0.status) \($0.host)" } == ["p1 running pc", "c1 done mac", "c2 done mac", "c3 waiting mac"])
        let row = try #require(Page.pageRows(laid, now: NOW).first)
        #expect(row.needs.map(\.key) == ["thread:mac:c3"])
        // Nothing out any more: the master's row says nothing waits on him.
        #expect(Page.pageRows(Page.reconciled(hosts, outs: [(hostId: "mac", out: [])]), now: NOW).first?.needs.isEmpty == true)
        // A host's word never touches its own masters' rows.
        let own = hostsOf([("mac", [brief(id: "m2", threads: [thread("c1", "T", "running", host: "mac")])])])
        #expect(Page.reconciled(own, outs: [(hostId: "mac", out: [])]).first?.masters.first?.brief.threads.count == 1)
    }
}

