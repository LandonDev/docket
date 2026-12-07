import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func thread(_ id: String, status: SessionStatus = .idle, title: String? = nil, type: ThreadType? = .implementation, model: String = "claude-fable-5-2", createdAt: Int = 1, updatedAt: Int = 1, busySince: Int? = nil, activity: String? = nil, statusDetail: String? = nil, background: SessionMeta.Background? = nil, tasks: SessionMeta.Tasks? = nil, failure: Failure? = nil, isMaster: Bool? = nil, after: String? = nil) -> SessionMeta {
    SessionMeta(id: id, parentId: nil, projectId: "p", workspaceId: nil, threadType: type, planPath: nil, provider: .claude, model: model, reasoning: .high, agentType: .implementer, title: title ?? id, cwd: "/repo", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: busySince, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, activity: activity, statusDetail: statusDetail, background: background, tasks: tasks, failure: failure, isMaster: isMaster, masterId: "m", after: after, createdAt: createdAt, updatedAt: updatedAt)
}

private func limited(_ kind: FailureKind = .rateLimited, resetsAt: Double? = nil) -> Failure {
    Failure(kind: kind, account: nil, summary: "Usage cap", cause: "429", limit: resetsAt.map { Failure.Limit(resetsAt: $0) })
}

/// A limit its host stamped: Fable out until `resetsAt`, read at `now`, the host's resumes spent unless told.
private func stamped(resetsAt: Int, now: Int, room: Bool = false, fallback: Bool? = nil, resume: Failure.Resume? = Failure.Resume(made: 3, state: .spent)) -> Failure {
    Failure(kind: .rateLimited, account: "a@x.com", summary: "Usage cap", cause: "429", limit: Failure.Limit(window: .limitModel(LimitModel(model: "Fable")), resetsAt: Double(resetsAt), asOf: Double(now), room: room, fallback: fallback), resume: resume)
}

private extension SessionMeta {
    /// The same thread once a press has continued it: its failure still shows, and it cannot be continued again.
    static func continued(_ m: SessionMeta) -> SessionMeta {
        SessionMeta(id: m.id, parentId: m.parentId, projectId: m.projectId, workspaceId: m.workspaceId, threadType: m.threadType, planPath: m.planPath, provider: m.provider, model: m.model, reasoning: m.reasoning, agentType: m.agentType, title: m.title, cwd: m.cwd, status: m.status, pinned: m.pinned, archived: m.archived, permission: m.permission, fast: m.fast, ultrafast: m.ultrafast, context1m: m.context1m, busySince: m.busySince, pausedAt: m.pausedAt, frozenActiveElapsed: m.frozenActiveElapsed, nativeId: m.nativeId, canContinue: false, failure: m.failure, masterId: m.masterId, createdAt: m.createdAt, updatedAt: m.updatedAt)
    }
}

private func state(landed: [String] = [], blocked: BatchBlocked? = nil, needs: [NeedsYou]? = nil, steps: [BatchStep]? = nil) -> BatchState {
    let empty = BatchState.empty(masterId: "m")
    return BatchState(masterId: "m", rules: empty.rules, steps: steps ?? empty.steps, landed: landed, pending: [], held: [], blocked: blocked, finishedAt: nil, needs: needs)
}

/// The metas as placed rows, each with the digest named for it.
private func placed(_ metas: [SessionMeta], state batch: BatchState = state(), digests: [String: BoardDigest] = [:]) -> [MasterBoard.Placed] {
    let rows = MasterBoard.foldRows(children: metas, all: metas, masterId: "m")
    return MasterBoard.place(rows, state: batch, digestOf: { digests[$0.sessionId] })
}

private func one(_ meta: SessionMeta, state batch: BatchState = state(), digest: BoardDigest? = nil) -> MasterBoard.Placed {
    placed([meta], state: batch, digests: digest.map { [meta.id: $0] } ?? [:])[0]
}

private func step(_ id: String, _ kind: BatchStepKind, _ status: BatchStepStatus) -> BatchSteps.LiveStep {
    BatchSteps.LiveStep(id: id, name: id.capitalized, kind: kind, status: status)
}

private var central: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "America/Chicago")!
    calendar.locale = Locale(identifier: "en_US")
    return calendar
}

private func plain(_ text: String) -> String { text.replacingOccurrences(of: "\u{202F}", with: " ") }
private func clock(_ ms: Int) -> String { plain(MasterBoard.clockTime(ms, calendar: central)) }

/// 2026-12-07 03:31 UTC, 9:31 PM on Dec 6 in Chicago.
private let evening = 1_796_614_260_000

@Suite struct BoardGroupTests {
    @Test("a question is his; a failure and a stopped thread are his; a limit only waits; the rest by what they do") func groups() {
        #expect(MasterBoard.group(status: .waiting, wait: nil, blocked: false) == .needs)
        // A question beats any wait the host names.
        #expect(MasterBoard.group(status: .waiting, wait: .gateQueue, blocked: false) == .needs)
        #expect(MasterBoard.group(status: .error, wait: nil, blocked: false) == .needs)
        #expect(MasterBoard.group(status: .stopped, wait: nil, blocked: false) == .needs)
        #expect(MasterBoard.group(status: .error, wait: .limit, blocked: false) == .waiting)
        #expect(MasterBoard.group(status: .stopped, wait: .limit, blocked: false) == .waiting)
        #expect(MasterBoard.group(status: .idle, wait: nil, blocked: true) == .needs)
        #expect(MasterBoard.group(status: .running, wait: .gateQueue, blocked: false) == .waiting)
        #expect(MasterBoard.group(status: .queued, wait: nil, blocked: false) == .waiting)
        for status in [SessionStatus.starting, .running, .watching, .paused] {
            #expect(MasterBoard.group(status: status, wait: nil, blocked: false) == .working)
        }
        #expect(MasterBoard.group(status: .idle, wait: nil, blocked: false) == .landed)
        #expect(MasterBoard.group(status: .done, wait: nil, blocked: false) == .landed)
        // Settled with subagents still out: it watches them.
        #expect(MasterBoard.group(status: .idle, agentsOut: true, wait: nil, blocked: false) == .working)
        #expect(MasterBoard.Group.allCases.map(\.label) == ["Needs you", "Working", "Waiting", "Landed"])
    }

    @Test("why a thread waits: the host's word first, then what its meta alone says") func waits() {
        let gate = BoardWait(kind: .gateQueue, ahead: 2)
        #expect(MasterBoard.wait(status: .running, failure: nil, after: nil, digest: gate) == gate)
        #expect(MasterBoard.wait(status: .running, failure: nil, after: nil, digest: gate, linkDown: true)?.kind == .hostLink)
        #expect(MasterBoard.wait(status: .error, failure: .rateLimited, after: nil, digest: nil)?.kind == .limit)
        #expect(MasterBoard.wait(status: .stopped, failure: .quota, after: nil, digest: nil)?.kind == .limit)
        // Running again after a limit: it works.
        #expect(MasterBoard.wait(status: .running, failure: .rateLimited, after: nil, digest: nil) == nil)
        #expect(MasterBoard.wait(status: .error, failure: .network, after: nil, digest: nil) == nil)
        #expect(MasterBoard.wait(status: .queued, failure: nil, after: "a", digest: nil) == BoardWait(kind: .sibling, sessionId: "a"))
        #expect(MasterBoard.wait(status: .queued, failure: nil, after: nil, digest: nil)?.kind == .slot)
        #expect(MasterBoard.wait(status: .idle, failure: nil, after: nil, digest: nil) == nil)
    }

    @Test("a waiting row says its cause in the host's words") func causes() {
        #expect(MasterBoard.waitWords(BoardWait(kind: .gateQueue, ahead: 2), time: clock) == "Waiting to merge, 2 ahead")
        #expect(MasterBoard.waitWords(BoardWait(kind: .gateQueue), time: clock) == "Waiting to merge")
        #expect(MasterBoard.waitWords(BoardWait(kind: .sibling, title: " Inbox "), time: clock) == "Waiting for Inbox")
        #expect(MasterBoard.waitWords(BoardWait(kind: .sibling), time: clock) == "Waiting for a sibling")
        #expect(MasterBoard.waitWords(BoardWait(kind: .slot), time: clock) == "Waiting for a free slot")
        #expect(MasterBoard.waitWords(BoardWait(kind: .limit, until: evening), time: clock) == "Stopped on a usage limit until 9:31 PM")
        #expect(MasterBoard.waitWords(BoardWait(kind: .hostLink, host: "the Mac"), time: clock) == "Waiting on the link to the Mac")
        #expect(MasterBoard.waitWords(BoardWait(kind: .unknown("moon")), time: clock) == "Waiting")
        // A limit names the model alone: the limit's own row says until when.
        #expect(MasterBoard.causeWords(BoardWait(kind: .limit, until: evening), model: "Fable 5.2", time: clock) == "Fable 5.2 limit")
        #expect(MasterBoard.causeWords(BoardWait(kind: .limit), model: "", time: clock) == "Usage limit")
        #expect(MasterBoard.causeWords(BoardWait(kind: .sibling), model: "", fallback: "Waiting for Home", time: clock) == "Waiting for Home")
        #expect(MasterBoard.causeWords(BoardWait(kind: .hostLink), model: "", hostName: "Mac", time: clock) == "Waiting on the link to Mac")
    }

    @Test("placing reads the digest, the batch's blocked child and what landed") func place() {
        let rows = placed(
            [thread("ask", status: .waiting), thread("gate", status: .running), thread("stuck", status: .idle), thread("home", status: .idle, updatedAt: 50), thread("far", status: .idle)],
            state: state(landed: ["home"], blocked: BatchBlocked(sessionId: "stuck", why: .noTurn)),
            digests: ["gate": BoardDigest(since: 70, wait: BoardWait(kind: .gateQueue, ahead: 1))]
        )
        let by = Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0) })
        #expect(by["ask"]?.group == .needs)
        #expect(by["gate"]?.group == .waiting)
        #expect(by["gate"]?.at == 70)
        #expect(by["stuck"]?.group == .needs)
        #expect(by["stuck"]?.blocked == "ended its turn without completing")
        #expect(by["home"]?.group == .landed)
        #expect(by["home"]?.landed == true)
        #expect(by["home"]?.at == 50)
        #expect(by["far"]?.landed == false)
    }

    @Test("a child out of reach waits on the link; the batch's 'unreachable' is not his to act on") func unreachable() {
        let child = BatchChild(sessionId: "f", environmentId: "env_mac", title: "Far", status: "running", threadType: "implementation", provider: "claude", model: "claude-opus-5-5", linkDown: true)
        let rows = MasterBoard.foldRows(children: [], all: [], masterId: "m", remote: [MasterBoard.RemoteChild(child: child, meta: nil)])
        let far = MasterBoard.place(rows, state: state(blocked: BatchBlocked(sessionId: "env_mac:f", why: .unreachable, environmentId: "env_mac")), digestOf: { _ in nil }, hostName: { _ in "Mac" })[0]
        #expect(far.group == .waiting)
        #expect(far.blocked == nil)
        #expect(MasterBoard.line(far, hostName: "Mac", time: clock).detail == "Waiting on the link to Mac")
    }
}

@Suite struct BoardRowsTests {
    @Test("a limit an older host did not stamp is one row a model, with the threads it holds and until when") func limits() {
        let rows = placed([
            thread("a", status: .error, title: "Inbox", failure: limited(.quota)),
            thread("b", status: .stopped, title: "Rail", failure: limited(.quota)),
            thread("c", status: .error, title: "Sheets", model: "claude-opus-5-5", failure: limited())
        ], digests: ["a": BoardDigest(wait: BoardWait(kind: .limit, until: evening))])
        let limits = MasterBoard.limitRows(rows, time: clock, clock: clock, now: evening - 3_600_000)
        #expect(limits.map(\.id) == ["limit:Fable 5.2", "limit:Opus 5.5"])
        #expect(limits[0].title == "Fable 5.2 limit")
        #expect(limits[0].detail == "2 threads wait until 9:31 PM")
        #expect(limits[0].rows.map(\.sessionId) == ["a", "b"])
        #expect(limits[1].detail == "Sheets waits")
        #expect(limits[1].until == nil)
        // Its one press resumes each thread by itself, and it asks him.
        #expect(limits[0].targets == nil && !limits[0].quiet)
        #expect(limits[0].presses.map(\.label) == ["Resume all"])
        #expect(limits[1].presses.map(\.label) == ["Resume"])
        // The threads it holds sit under Waiting, each naming its model's limit.
        #expect(rows.map(\.group) == [.waiting, .waiting, .waiting])
        #expect(MasterBoard.line(rows[0], time: clock).detail == "Fable 5.2 limit")
    }

    @Test("a stamped limit is the limits strip's line: what is out, until when, how many stopped, and its presses") func stripLimits() {
        let now = evening - 3_600_000
        let rows = placed([
            thread("a", status: .error, title: "Inbox", failure: stamped(resetsAt: evening, now: now, fallback: true)),
            thread("b", status: .error, title: "Rail", failure: stamped(resetsAt: evening, now: now)),
            thread("c", status: .error, title: "Sheets", failure: stamped(resetsAt: evening, now: now, room: true)),
            // An older host's thread keeps the row by its model.
            thread("d", status: .error, title: "Docs", model: "claude-opus-5-5", failure: limited())
        ])
        let limits = MasterBoard.limitRows(rows, time: clock, clock: clock, now: now)
        #expect(limits.map(\.id) == ["limit:claude:Fable", "limit:Opus 5.5"])
        let fable = limits[0]
        #expect(fable.title == "Fable is out until\u{00a0}9:31 PM")
        #expect(fable.detail == "3 threads stopped")
        #expect(fable.until == evening && !fable.quiet)
        #expect(fable.rows.map(\.sessionId) == ["a", "b", "c"])
        // A press that reaches a part says how many, never "all".
        #expect(fable.presses.map(\.label) == ["Resume 1", "Resume 1 as Opus"])
        #expect(fable.presses.map { $0.rows.map(\.sessionId) } == [["c"], ["a"]])
    }

    @Test("a limit its host clears by itself heads Waiting and asks nothing; one with a press stays under Needs you") func quietLimits() {
        let now = evening - 3_600_000
        let owed = Failure.Resume(made: 0, state: .owed)
        let quietRows = placed([thread("a", status: .error, failure: stamped(resetsAt: evening, now: now, resume: owed)), thread("b", status: .error, failure: stamped(resetsAt: evening, now: now, resume: owed))])
        let quiet = MasterBoard.limitRows(quietRows, time: clock, clock: clock, now: now)
        #expect(quiet.map(\.quiet) == [true])
        #expect(quiet[0].detail == "2 threads resume then" && quiet[0].presses.isEmpty)
        let waiting = MasterBoard.sections(threads: quietRows, needs: [], limits: quiet, steps: ([], []), open: .init(), lookedAt: 0)
        #expect(waiting.map(\.id) == [.waiting])
        #expect(waiting[0].items.map(\.id) == ["limit:claude:Fable", "r:a", "r:b"])
        // Resume as Opus is a way on he may take while the host waits for Fable: the row stays where he looks for one.
        let askingRows = placed([thread("a", status: .error, failure: stamped(resetsAt: evening, now: now, fallback: true, resume: owed))])
        let asking = MasterBoard.limitRows(askingRows, time: clock, clock: clock, now: now)
        #expect(asking.map(\.quiet) == [false])
        #expect(asking[0].presses.map(\.label) == ["Resume as Opus"])
        let sections = MasterBoard.sections(threads: askingRows, needs: [], limits: asking, steps: ([], []), open: .init(), lookedAt: 0)
        #expect(sections.map(\.id) == [.needs, .waiting])
        #expect(sections[0].items.map(\.id) == ["limit:claude:Fable"])
    }

    @Test("a press names and moves only the threads this phone can reach; with none it keeps its words and is off") func reachablePresses() {
        let now = evening - 3_600_000
        let rows = placed([
            thread("a", status: .error, failure: stamped(resetsAt: evening, now: now, room: true)),
            thread("b", status: .error, failure: stamped(resetsAt: evening, now: now, room: true)),
            thread("c", status: .error, failure: stamped(resetsAt: evening, now: now, room: true))
        ])
        let limit = MasterBoard.limitRows(rows, time: clock, clock: clock, now: now)[0]
        #expect(limit.presses.map(\.label) == ["Resume all"])
        #expect(limit.presses.map(\.off) == [false])
        // One thread's host cannot take it: the press says how many it moves, never "all".
        let part = limit.presses(able: { $0.sessionId != "b" })
        #expect(part.map(\.label) == ["Resume 2"])
        #expect(part.map { $0.rows.map(\.sessionId) } == [["a", "c"]])
        #expect(part.map(\.off) == [false])
        let none = limit.presses(able: { _ in false })
        #expect(none.map(\.label) == ["Resume all"] && none.map(\.off) == [true])
    }

    @Test("a thread a press has just continued is in no limit row") func continuedLimit() {
        let now = evening - 3_600_000
        let moving = SessionMeta.continued(thread("a", status: .error, failure: stamped(resetsAt: evening, now: now)))
        let rows = MasterBoard.place(MasterBoard.foldRows(children: [moving], all: [moving], masterId: "m"), state: state(), digestOf: { _ in nil })
        #expect(rows.map(\.wait?.kind) == [.limit])
        #expect(MasterBoard.limitRows(rows, time: clock, clock: clock, now: now).isEmpty)
    }

    @Test("a running step is a Working row and a failed one a Needs you row; the land step only once it failed") func steps() {
        let rows = MasterBoard.stepRows([step("land", .land, .running), step("gate", .gate, .running), step("release", .release, .failed), step("smoke", .shell, .passed), step("deploy", .deploy, .pending)])
        #expect(rows.working.map(\.id) == ["gate"])
        #expect(rows.needs.map(\.id) == ["release"])
        #expect(MasterBoard.stepRows([step("land", .land, .failed)]).needs.map(\.id) == ["land"])
        #expect(MasterBoard.runAgainWords("Gate") == "Run the batch's Gate step again.")
    }

    @Test("a failed step says what failed: a gate its part once its log names it, any other its detail") func stepFailure() {
        func failed(_ kind: BatchStepKind, _ detail: String, log: [String] = []) -> BatchSteps.LiveStep {
            BatchSteps.LiveStep(id: "s", name: "S", kind: kind, status: .failed, detail: detail, log: log)
        }
        #expect(MasterBoard.stepFailure(failed(.gate, "vitest: src/total.test.ts > rounds the total", log: ["✓ typecheck 41s", "✗ vitest 3m 2s"])) == "Tests failed")
        #expect(MasterBoard.stepFailure(failed(.gate, "lint: no-console", log: ["gate failed: lint, 1 error"])) == "Lint failed")
        // A detail that merely starts "word:" keeps its words.
        #expect(MasterBoard.stepFailure(failed(.gate, "note: the tree is dirty.")) == "note: the tree is dirty")
        #expect(MasterBoard.stepFailure(failed(.shell, "Error: Cannot find module './smoke.ts'")) == "The script is missing")
        #expect(MasterBoard.stepFailure(failed(.release, "")) == "")
        // The row's line: "Failed" before the words, unless the words say it.
        let tests = MasterBoard.stepFailureLine(failed(.gate, "vitest: src/total.test.ts > rounds the total", log: ["✗ vitest 3m 2s"]))
        #expect(tests.word == nil)
        #expect(tests.detail == "Tests failed")
        let script = MasterBoard.stepFailureLine(failed(.shell, "Error: Cannot find module './smoke.ts'"))
        #expect(script.word == "Failed")
        #expect(script.detail == "The script is missing")
        #expect(MasterBoard.stepFailureLine(failed(.release, "")).word == "Failed")
    }

    @Test("an expired item is hidden at once") func needs() {
        let needs = [NeedsYou(id: "a", title: "Enter the code Apple sent to your phone", at: 1), NeedsYou(id: "b", title: "Press Publish", at: 2, expiresAt: 100), NeedsYou(id: "c", title: "Sign in to Slack", at: 3, expiresAt: 500)]
        #expect(MasterBoard.openNeeds(needs, now: 100).map(\.id) == ["a", "c"])
        #expect(MasterBoard.openNeeds(nil, now: 1).isEmpty)
    }

    @Test("a notice opens the row it names, else the item whose title it says") func needRow() {
        let needs = [NeedsYou(id: "a", title: "Enter the code Apple sent to your phone", at: 1), NeedsYou(id: "b", title: "Press Publish", at: 2)]
        #expect(MasterBoard.needRow(needs, id: "b", words: nil) == "n:b")
        #expect(MasterBoard.needRow(needs, id: nil, words: " Press Publish ") == "n:b")
        // The id wins over the words; a named item that is gone never opens another of its title.
        #expect(MasterBoard.needRow(needs, id: "a", words: "Press Publish") == "n:a")
        #expect(MasterBoard.needRow(needs, id: "gone", words: "Press Publish") == nil)
        #expect(MasterBoard.needRow(needs, id: nil, words: "Something else") == nil)
        #expect(MasterBoard.needRow(needs, id: nil, words: nil) == nil)
    }

    @Test("only a subagent that waits on him is listed under a row") func waitingAgents() {
        let root = thread("r", status: .running)
        func agent(_ id: String, _ status: SessionStatus) -> SessionMeta {
            SessionMeta(id: id, parentId: "r", projectId: "p", workspaceId: nil, threadType: nil, planPath: nil, provider: .claude, model: "claude-opus-5-5", reasoning: .high, agentType: .explorer, title: id, cwd: "/repo", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, createdAt: 2, updatedAt: 2)
        }
        let rows = MasterBoard.foldRows(children: [root, thread("quiet", status: .running)], all: [root], masterId: "m")
        let agents = MasterBoard.waitingAgents(rows) { _ in [agent("works", .running), agent("asks", .waiting), agent("done", .idle)] }
        #expect(agents["r"]?.map(\.id) == ["asks"])
        #expect(agents["quiet"] == nil)
    }
}

@Suite struct BoardFoldTests {
    private func queue(_ n: Int) -> [SessionMeta] {
        (0..<n).map { thread("q\($0)", status: .queued, createdAt: $0 + 10) }
    }

    @Test("waiting shows the rows with a cause, then three of the queue, and folds the rest") func waitingFold() {
        let rows = placed(queue(6) + [thread("gate", status: .running, createdAt: 1), thread("sib", status: .queued, createdAt: 2, after: "gate")], digests: ["gate": BoardDigest(wait: BoardWait(kind: .gateQueue))])
        let fold = MasterBoard.waitingFold(rows)
        #expect(fold.shown.map(\.id) == ["gate", "sib", "q0", "q1", "q2"])
        #expect(fold.rest.map(\.id) == ["q3", "q4", "q5"])
        #expect(MasterBoard.Fold.queue.words(fold.rest.count) == "3 more in the queue")
    }

    @Test("a fold of one row is no fold") func waitingFoldOfOne() {
        let fold = MasterBoard.waitingFold(placed(queue(4)))
        #expect(fold.shown.count == 4)
        #expect(fold.rest.isEmpty)
        #expect(MasterBoard.waitingFold(placed(queue(5))).rest.count == 2)
    }

    @Test("landed shows what is new to him, newest first, and folds what he has seen past three") func landedFold() {
        let metas = (1...7).map { thread("l\($0)", status: .idle, updatedAt: $0 * 10) }
        let rows = placed(metas)
        // He last looked at 45: l5, l6 and l7 landed since.
        let fold = MasterBoard.landedFold(rows, lookedAt: 45)
        #expect(fold.shown.map(\.id) == ["l7", "l6", "l5"])
        #expect(fold.earlier.map(\.id) == ["l4", "l3", "l2", "l1"])
        #expect(fold.fresh == ["l5", "l6", "l7"])
        #expect(MasterBoard.Fold.landed.words(fold.earlier.count) == "4 earlier")
    }

    @Test("landings of one millisecond keep the board's order") func landedTies() {
        let rows = placed([thread("a", status: .idle, createdAt: 1, updatedAt: 50), thread("b", status: .idle, createdAt: 2, updatedAt: 50), thread("c", status: .idle, createdAt: 3, updatedAt: 90)])
        #expect(MasterBoard.landedFold(rows, lookedAt: 0).shown.map(\.id) == ["c", "a", "b"])
    }

    @Test("three seen landings or fewer show; a first look has nothing new") func landedFoldSmall() {
        let rows = placed((1...4).map { thread("l\($0)", status: .idle, updatedAt: $0 * 10) })
        let some = MasterBoard.landedFold(rows, lookedAt: 35)
        #expect(some.shown.map(\.id) == ["l4", "l3", "l2", "l1"])
        #expect(some.earlier.isEmpty)
        #expect(some.fresh == ["l4"])
        let first = MasterBoard.landedFold(rows, lookedAt: 1_000)
        #expect(first.shown.isEmpty)
        #expect(first.earlier.count == 4)
        #expect(first.fresh.isEmpty)
    }

    @Test("the list: needs first, steps as rows, the folds as lines, an empty group left out") func sections() {
        let metas = [thread("ask", status: .waiting), thread("work", status: .running)] + queue(6) + (1...5).map { thread("l\($0)", status: .idle, updatedAt: $0 * 10) }
        let rows = placed(metas)
        let need = NeedsYou(id: "n1", title: "Press Publish", at: 1)
        let steps = MasterBoard.stepRows([step("gate", .gate, .running), step("release", .release, .failed)])
        let closed = MasterBoard.sections(threads: rows, needs: [need], limits: [], steps: steps, open: .init(), lookedAt: 45)
        #expect(closed.map(\.id) == [.needs, .working, .waiting, .landed])
        #expect(closed[0].items.map(\.id) == ["n:n1", "r:ask", "s:release"])
        #expect(closed[1].items.map(\.id) == ["s:gate", "r:work"])
        #expect(closed[2].items.map(\.id) == ["r:q0", "r:q1", "r:q2", "f:queue"])
        #expect(closed[3].items.map(\.id) == ["r:l5", "f:landed"])
        // Live rows take two lines; waiting and landed rows are dense. What landed since his look is fresh.
        #expect(closed[1].items.last == .thread(rows.first { $0.id == "work" }!, dense: false, fresh: false))
        if case .thread(_, let dense, let fresh) = closed[3].items[0] {
            #expect(dense)
            #expect(fresh)
        } else {
            Issue.record("the first landed item is a thread")
        }
        #expect(closed[2].items.last == .fold(.queue, count: 3, open: false))

        let open = MasterBoard.sections(threads: rows, needs: [], limits: [], steps: ([], []), open: .init(queue: true, landed: true), lookedAt: 45)
        #expect(open.map(\.id) == [.needs, .working, .waiting, .landed])
        #expect(open[2].items.map(\.id) == ["r:q0", "r:q1", "r:q2", "f:queue", "r:q3", "r:q4", "r:q5"])
        #expect(open[3].items.map(\.id) == ["r:l5", "f:landed", "r:l4", "r:l3", "r:l2", "r:l1"])

        let quiet = MasterBoard.sections(threads: placed([thread("work", status: .running)]), needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 0)
        #expect(quiet.map(\.id) == [.working])
    }
}

@Suite struct BoardLineTests {
    @Test("a working row says its own status line first, then the task in hand, then the activity") func working() {
        let todos = [BoardDigest.Todo(content: "Port the folds", status: .inProgress), BoardDigest.Todo(content: "Docs", status: .pending)]
        let meta = thread("w", status: .running, activity: "Editing Rail.swift")
        let review = MasterBoard.line(one(meta, digest: BoardDigest(todos: todos, state: "Review round 2 of 2: Opus 9, Sol 7.5.")), time: clock)
        #expect(review == MasterBoard.BoardLine(state: .working, word: nil, detail: "Review round 2 of 2: Opus 9, Sol 7.5", toned: false))
        #expect(MasterBoard.line(one(meta, digest: BoardDigest(todos: todos)), time: clock).detail == "Port the folds")
        #expect(MasterBoard.line(one(meta), time: clock).detail == "Editing Rail.swift")
        // A research thread has no task in hand: its activity.
        #expect(MasterBoard.line(one(thread("r", status: .running, type: .research, activity: "Reading"), digest: BoardDigest(todos: todos)), time: clock).detail == "Reading")
    }

    @Test("under Working a paused or watching thread says its word; a master says its own status") func workingWords() {
        let paused = MasterBoard.line(one(thread("p", status: .paused, activity: "Paused")), time: clock)
        #expect(paused == MasterBoard.BoardLine(state: .paused, word: "Paused", detail: "", toned: false))
        let watching = MasterBoard.line(one(thread("w", status: .watching, statusDetail: "3 subagents")), time: clock)
        #expect(watching == MasterBoard.BoardLine(state: .watching, word: "Watching", detail: "3 subagents", toned: false))
        let sub = MasterBoard.line(one(thread("s", status: .watching, isMaster: true), digest: BoardDigest(state: "Two lanes left; nothing needed.")), time: clock)
        #expect(sub == MasterBoard.BoardLine(state: .watching, word: nil, detail: "Two lanes left; nothing needed", toned: false))
    }

    @Test("under Needs you: the question in amber, the failure in red under its word, Stopped, and the thread that blocks the end") func needs() {
        let ask = MasterBoard.line(one(thread("a", status: .waiting, activity: "rm -rf build"), digest: BoardDigest(question: "Which scope?")), time: clock)
        #expect(ask == MasterBoard.BoardLine(state: .waiting, word: nil, detail: "Which scope?", toned: true))
        #expect(MasterBoard.line(one(thread("a", status: .waiting, activity: "rm -rf build")), time: clock).detail == "Approve rm -rf build")
        let failed = MasterBoard.line(one(thread("f", status: .error, failure: Failure(kind: .network, account: nil, summary: "The network dropped.", cause: "ECONNRESET"))), time: clock)
        #expect(failed == MasterBoard.BoardLine(state: .failed, word: "Failed", detail: "The network dropped", toned: true))
        #expect(MasterBoard.line(one(thread("s", status: .stopped)), time: clock) == MasterBoard.BoardLine(state: .stopped, word: "Stopped", detail: "", toned: false))
        let blocked = MasterBoard.line(one(thread("b", status: .idle), state: state(blocked: BatchBlocked(sessionId: "b", why: .noTurn))), time: clock)
        #expect(blocked == MasterBoard.BoardLine(state: .waiting, word: nil, detail: "Ended its turn without completing", toned: true))
        #expect(blocked.plain == "Ended its turn without completing")
        #expect(failed.plain == "Failed: The network dropped")
    }

    @Test("a landed row leaves the time to its clock; a branch never landed says so; research says its summary") func landed() {
        let home = one(thread("h", status: .idle, updatedAt: evening), state: state(landed: ["h"]))
        #expect(MasterBoard.line(home, time: clock).detail == "")
        #expect(plain(MasterBoard.clock(home, now: evening + 3_600_000, calendar: central)) == "9:31 PM")
        #expect(MasterBoard.line(one(thread("n", status: .idle)), time: clock).detail == "Not landed")
        #expect(MasterBoard.line(one(thread("c", status: .idle, type: .chat)), time: clock).detail == "")
        #expect(MasterBoard.line(one(thread("r", status: .done, type: .research), digest: BoardDigest(last: "Three sources agree.")), time: clock).detail == "Three sources agree")
    }

    @Test("the tally is a task thread's alone, the digest's list first") func tally() {
        let todos = [BoardDigest.Todo(content: "a", status: .completed), BoardDigest.Todo(content: "b", status: .inProgress), BoardDigest.Todo(content: "c", status: .pending)]
        #expect(MasterBoard.tally(one(thread("i", status: .running), digest: BoardDigest(todos: todos)))?.text == "1/3")
        #expect(MasterBoard.tally(one(thread("i", status: .running, tasks: SessionMeta.Tasks(done: 2, total: 7))))?.text == "2/7")
        #expect(MasterBoard.tally(one(thread("i", status: .running))) == nil)
        #expect(MasterBoard.tally(one(thread("c", status: .running, type: .chat), digest: BoardDigest(todos: todos))) == nil)
    }

    @Test("a row's one verb") func verbs() {
        #expect(MasterBoard.verb(.queued)?.rawValue == "Start now")
        #expect(MasterBoard.verb(.paused)?.rawValue == "Continue")
        #expect(MasterBoard.verb(.stopped)?.rawValue == "Resume")
        #expect(MasterBoard.verb(.running) == nil)
        #expect(MasterBoard.verb(.error) == nil)
    }
}

@Suite struct BoardClockTests {
    @Test("a row's time in its state, from the digest's since") func rowClock() {
        let now = evening
        #expect(MasterBoard.minuteAge(ms: 30_000) == "<1m")
        #expect(MasterBoard.minuteAge(ms: 14 * 60_000) == "14m")
        #expect(MasterBoard.minuteAge(ms: 125 * 60_000) == "2h 5m")
        #expect(MasterBoard.minuteAge(ms: 120 * 60_000) == "2h")
        #expect(MasterBoard.clock(one(thread("w", status: .running, busySince: now - 5 * 60_000), digest: BoardDigest(since: now - 41 * 60_000)), now: now) == "41m")
        // Before the digest: a working row's turn; any other row says nothing.
        #expect(MasterBoard.clock(one(thread("w", status: .running, busySince: now - 5 * 60_000)), now: now) == "5m")
        #expect(MasterBoard.clock(one(thread("q", status: .queued, busySince: now - 5 * 60_000)), now: now) == "")
    }

    @Test("a landing says its time today and its day before") func landedWhen() {
        #expect(plain(MasterBoard.landedWhen(evening, now: evening + 60_000, calendar: central)) == "9:31 PM")
        // Three hours on it is Dec 7 in Chicago.
        #expect(MasterBoard.landedWhen(evening, now: evening + 3 * 3_600_000, calendar: central) == "Dec 6")
    }

    @Test("the head: the status's age, and stale only once the batch moved after an old status") func head() {
        #expect(MasterBoard.ageWords(ms: 20_000) == "just now")
        #expect(MasterBoard.ageWords(ms: 12 * 60_000) == "12m ago")
        #expect(MasterBoard.ageWords(ms: 70 * 60_000) == "1h 10m ago")
        // Stale, beside Ask: whole hours, then whole days.
        #expect(MasterBoard.ageWords(ms: 12 * 60_000, coarse: true) == "12m ago")
        #expect(MasterBoard.ageWords(ms: 70 * 60_000, coarse: true) == "1h ago")
        #expect(MasterBoard.ageWords(ms: 11 * 60 * 60_000 + 59 * 60_000, coarse: true) == "11h ago")
        #expect(MasterBoard.ageWords(ms: 75 * 60 * 60_000, coarse: true) == "3d ago")
        let at = 1_000_000
        let old = at + MasterBoard.statusStaleMs + 1
        #expect(MasterBoard.isStale(MasterStatus(line: "x", at: at, movedAt: at + 5, stale: false), now: old))
        // Not yet ten minutes old, or nothing moved since, or never moved.
        #expect(!MasterBoard.isStale(MasterStatus(line: "x", at: at, movedAt: at + 5, stale: true), now: at + MasterBoard.statusStaleMs))
        #expect(!MasterBoard.isStale(MasterStatus(line: "x", at: at, movedAt: at - 5, stale: false), now: old))
        #expect(!MasterBoard.isStale(MasterStatus(line: "x", at: at, movedAt: nil, stale: false), now: old))
    }

    @Test("his last look is kept per computer and master; a board never looked at has none") func looks() throws {
        let name = "board-looks-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let looks = BoardLooks(defaults: defaults)
        #expect(looks.read(environmentId: "box", masterId: "m") == nil)
        looks.write(environmentId: "box", masterId: "m", at: 42)
        #expect(looks.read(environmentId: "box", masterId: "m") == 42)
        #expect(looks.read(environmentId: "mac", masterId: "m") == nil)
        #expect(looks.read(environmentId: "box", masterId: "other") == nil)
    }
}

@Suite struct BatchDeltaTests {
    private func delta(_ id: String = "gate", startedAt: Int? = 100, from: Int, lines: [String], status: BatchStepStatus = .running) -> BatchDeltaPush.State {
        let step = BatchDeltaPush.State.Step(id: id, name: "Gate", kind: .gate, status: status, detail: "", at: nil, startedAt: startedAt, log: .init(from: from, lines: lines))
        let empty = BatchState.empty(masterId: "m")
        return BatchDeltaPush.State(masterId: "m", rules: empty.rules, landed: ["a"], pending: [], held: [], blocked: nil, finishedAt: nil, needs: [NeedsYou(id: "n", title: "Press Publish", at: 1)], steps: [step])
    }

    @Test("new lines join the log held; an overlap is dropped") func appends() {
        let first = BatchDelta.fold(nil, delta(from: 0, lines: ["one", "two"]))
        #expect(!first.gap)
        #expect(first.state.steps[0].log == ["one", "two"])
        #expect(first.state.steps[0].logCount == 2)
        #expect(first.state.landed == ["a"])
        #expect(first.state.needs?.map(\.id) == ["n"])
        let second = BatchDelta.fold(first.state, delta(from: 1, lines: ["two", "three"]))
        #expect(!second.gap)
        #expect(second.state.steps[0].log == ["one", "two", "three"])
        #expect(second.state.steps[0].logCount == 3)
    }

    @Test("a push that starts past what is held is a gap: the log stays and the whole state is asked") func gap() {
        let held = BatchDelta.fold(nil, delta(from: 0, lines: ["one"])).state
        let missed = BatchDelta.fold(held, delta(from: 5, lines: ["six"], status: .failed))
        #expect(missed.gap)
        #expect(missed.state.steps[0].log == ["one"])
        // Everything but the log is the push's.
        #expect(missed.state.steps[0].status == .failed)
        #expect(BatchDelta.fold(nil, delta(from: 3, lines: ["four"])).gap)
    }

    @Test("a step that started again begins from its first line; the log keeps its newest 200") func restartAndRing() {
        let held = BatchDelta.fold(nil, delta(from: 0, lines: ["old"])).state
        let again = BatchDelta.fold(held, delta(startedAt: 200, from: 0, lines: ["new"]))
        #expect(again.state.steps[0].log == ["new"])
        let long = BatchDelta.fold(nil, delta(from: 0, lines: (0..<250).map(String.init)))
        #expect(long.state.steps[0].log.count == 200)
        #expect(long.state.steps[0].log.last == "249")
        #expect(long.state.steps[0].logCount == 250)
        // The count runs on past the ring, so the next lines still join.
        let next = BatchDelta.fold(long.state, delta(from: 250, lines: ["250"]))
        #expect(!next.gap)
        #expect(next.state.steps[0].log.last == "250")
    }
}

@Suite struct BoardPrototypeTests {
    private func digest(showing: Bool, count: Int = 4, picked: String? = nil) -> BoardDigest {
        BoardDigest(looks: BoardDigest.Looks(count: count, round: 1, showing: showing, picked: picked, thumbs: [.init(id: "a", title: "Two modes", thumb: "/t/a.thumb.png")]))
    }

    @Test("a prototype showing looks sits under Needs you and says how many, toned as a question is") func showing() {
        let row = one(thread("p", status: .idle, type: .prototype), digest: digest(showing: true))
        #expect(row.group == .needs)
        let line = MasterBoard.line(row, time: clock)
        #expect(line == MasterBoard.BoardLine(state: .waiting, word: nil, detail: "Showing you 4 looks", toned: true))
        #expect(MasterBoard.clock(row, now: evening) == "")
        // Watching the preview it left running, still showing.
        let watching = one(thread("p", status: .watching, type: .prototype), digest: digest(showing: true, count: 1))
        #expect(watching.group == .needs)
        #expect(MasterBoard.line(watching, time: clock).detail == "Showing you 1 look")
        #expect(MasterBoard.group(status: .idle, wait: nil, blocked: false, showing: true) == .needs)
    }

    @Test("once he has picked it sits under Landed and says the look, its preview running or not") func picked() {
        let row = one(thread("p", status: .idle, type: .prototype), digest: digest(showing: false, picked: "Two modes"))
        #expect(row.group == .landed)
        #expect(MasterBoard.line(row, time: clock) == MasterBoard.BoardLine(state: .done, word: nil, detail: "Picked Two modes", toned: false))
        let previewing = one(thread("p", status: .watching, type: .prototype), digest: digest(showing: false, picked: "Two modes"))
        #expect(previewing.group == .landed)
        #expect(MasterBoard.line(previewing, time: clock).detail == "Picked Two modes")
        // A prototype watching a monitor still works.
        let task = SessionMeta.Background.Task(id: "m", label: "m", kind: .monitor, startedAt: 1)
        let working = one(thread("p", status: .watching, type: .prototype, background: SessionMeta.Background(tasks: [task], agents: [], batch: nil, watchingSince: nil)))
        #expect(working.group == .working)
        // Any other thread watching works.
        #expect(one(thread("i", status: .watching)).group == .working)
    }
}
