import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func thread(_ id: String, status: SessionStatus = .idle, title: String? = nil, type: ThreadType? = .implementation, model: String = "claude-fable-5-2", createdAt: Int = 1, updatedAt: Int = 1, busySince: Int? = nil, activity: String? = nil, statusDetail: String? = nil, background: SessionMeta.Background? = nil, busyWith: SessionMeta.BusyWith? = nil, tasks: SessionMeta.Tasks? = nil, failure: Failure? = nil, isMaster: Bool? = nil, after: String? = nil, scope: SessionScope? = nil) -> SessionMeta {
    SessionMeta(id: id, parentId: nil, projectId: "p", workspaceId: nil, threadType: type, planPath: nil, provider: .claude, model: model, reasoning: .high, agentType: .implementer, title: title ?? id, cwd: "/repo", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: busySince, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, activity: activity, statusDetail: statusDetail, background: background, busyWith: busyWith, tasks: tasks, failure: failure, isMaster: isMaster, masterId: "m", after: after, scope: scope, createdAt: createdAt, updatedAt: updatedAt)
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

private func state(landed: [String] = [], landedAt: [String: Int]? = nil, blocked: BatchBlocked? = nil, needs: [NeedsYou]? = nil, steps: [BatchStep]? = nil) -> BatchState {
    let empty = BatchState.empty(masterId: "m")
    return BatchState(masterId: "m", rules: empty.rules, steps: steps ?? empty.steps, landed: landed, landedAt: landedAt, pending: [], held: [], blocked: blocked, finishedAt: nil, needs: needs)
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
    @Test("a landed failure, a resolved step and a reset limit no longer ask for action") func resolvedNeeds() {
        let failed = BatchStep(id: "smoke", name: "Smoke", kind: .shell, status: .failed, resolved: true, detail: "Exit 1", at: 1, log: [])
        let batch = state(landed: ["a"], landedAt: ["a": 2], steps: [failed])
        #expect(one(thread("a", status: .error), state: state(landed: ["a"])).group == .needs)
        #expect(MasterBoard.stepRows(BatchSteps.liveSteps(batch)).needs.isEmpty)
        #expect(one(thread("a", status: .error), state: batch).group == .landed)
        let prior = state(landed: ["a"], landedAt: ["a": 4])
        #expect(one(thread("a", status: .error, updatedAt: 5), state: prior).group == .needs)
        let rows = placed([thread("b", status: .error, failure: stamped(resetsAt: evening, now: evening - 1))])
        #expect(MasterBoard.limitRows(rows, time: clock, clock: clock, now: evening).map(\.quiet) == [true])
    }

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
        #expect(MasterBoard.Group.allCases.map(\.label) == ["Needs you", "Working", "Waiting", "Finished"])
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
        #expect(MasterBoard.waitWords(BoardWait(kind: .gateQueue, ahead: 1, behind: .release), time: clock) == "Waiting to merge behind a release")
        #expect(MasterBoard.waitWords(BoardWait(kind: .gateQueue, ahead: 3, behind: .gate), time: clock) == "Waiting to merge behind a gate, 3 ahead")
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
    private let now = evening

    @Test("an older host's limit row counts a paused root and resumes only its stopped threads (R23-S6)") func pausedRootOnLegacyRow() {
        let rows = placed([
            thread("a", status: .stopped, title: "Inbox", failure: limited(.quota)),
            thread("b", status: .paused, title: "Rail", failure: limited(.quota))
        ], digests: [:])
        let limits = MasterBoard.limitRows(rows, time: clock, clock: clock, now: evening - 3_600_000)
        #expect(limits[0].rows.map(\.sessionId) == ["a", "b"])
        #expect(limits[0].presses.map { $0.rows.map(\.sessionId) } == [["a"]])
        // A row of paused roots alone offers no Resume: his tree Resume is the way on.
        let pausedOnly = MasterBoard.limitRows(placed([thread("b", status: .paused, title: "Rail", failure: limited(.quota))], digests: [:]), time: clock, clock: clock, now: evening - 3_600_000)
        #expect(pausedOnly[0].presses.isEmpty)
    }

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

    @Test("a limit its host clears by itself heads Waiting and asks nothing; an optional Resume as Opus keeps it under Waiting") func quietLimits() {
        let now = evening - 3_600_000
        let owed = Failure.Resume(made: 0, state: .owed)
        let quietRows = placed([thread("a", status: .error, failure: stamped(resetsAt: evening, now: now, resume: owed)), thread("b", status: .error, failure: stamped(resetsAt: evening, now: now, resume: owed))])
        let quiet = MasterBoard.limitRows(quietRows, time: clock, clock: clock, now: now)
        #expect(quiet.map(\.quiet) == [true])
        #expect(quiet[0].detail == "2 threads resume then" && quiet[0].presses.isEmpty)
        let waiting = MasterBoard.sections(threads: quietRows, needs: [], limits: quiet, steps: ([], []), open: .init(), lookedAt: 0)
        #expect(waiting.map(\.id) == ["waiting"])
        #expect(waiting[0].items.map(\.id) == ["limit:claude:Fable", "r:a", "r:b"])
        // Resume as Opus while the host waits for Fable is his to take or leave: the row stays under Waiting, the press on it
        // (the desktop's rule, R1-S10). Only a limit the host will not clear by itself asks him.
        let optionalRows = placed([thread("a", status: .error, failure: stamped(resetsAt: evening, now: now, fallback: true, resume: owed))])
        let optional = MasterBoard.limitRows(optionalRows, time: clock, clock: clock, now: now)
        #expect(optional.map(\.quiet) == [true])
        #expect(optional[0].presses.map(\.label) == ["Resume as Opus"])
        let sections = MasterBoard.sections(threads: optionalRows, needs: [], limits: optional, steps: ([], []), open: .init(), lookedAt: 0)
        #expect(sections.map(\.id) == ["waiting"])
        #expect(sections[0].items.map(\.id) == ["limit:claude:Fable", "r:a"])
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

    @Test("a row keeps its subagents that wait on him and the ones at work, waiting first; a settled one is left out") func boardAgents() {
        let root = thread("r", status: .running)
        func agent(_ id: String, _ status: SessionStatus, at: Int = 2) -> SessionMeta {
            SessionMeta(id: id, parentId: "r", projectId: "p", workspaceId: nil, threadType: nil, planPath: nil, provider: .claude, model: "claude-opus-5-5", reasoning: .high, agentType: .explorer, title: id, cwd: "/repo", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, createdAt: at, updatedAt: at)
        }
        let rows = MasterBoard.foldRows(children: [root, thread("quiet", status: .running)], all: [root], masterId: "m")
        // Three that fail would fill a capped list: the board's own pick is not cut by it.
        let metas = [agent("works", .running), agent("asks", .waiting, at: 3), agent("done", .idle), agent("watches", .watching, at: 4)] + (0..<3).map { agent("f\($0)", .error) }
        let agents = MasterBoard.boardAgents(rows) { _ in metas }
        #expect(agents["r"]?.map(\.id) == ["asks", "works", "watches"])
        #expect(agents["quiet"] == nil)
        // A working subagent's line is carried without the words of what it does: the row draws its time or no
        // line, so a push of its activity leaves what the row is given equal, and the row is not drawn again.
        #expect(agents["r"]?.filter(\.works).allSatisfy { $0.what == nil } == true)
    }

    @Test("a subagent's time is its percent on the row's clock and its finish in the row's words, and none once passed") func agentTime() {
        let chicago = TimeZone(identifier: "America/Chicago")!
        let progress = BoardDigest.Agent.Progress(worked: 30 * 60_000, total: 60 * 60_000, rate: 1)
        let eta = BoardDigest.Agent(at: now + 30 * 60_000, asOf: now - 6 * 60_000, progress: progress)
        // Counted on from the time's own instant: 36 of 60 minutes behind it.
        let time = MasterBoard.agentTime(eta, now: now, zone: chicago)
        #expect(time == MasterBoard.AgentTime(percent: 60, due: MasterBoard.due(now + 30 * 60_000, now: now, zone: chicago)))
        #expect(time?.due.contains(" ") == false)
        // A time with no progress keeps its finish; a floor holds the percent where it stood.
        #expect(MasterBoard.agentTime(BoardDigest.Agent(at: now + 60_000, asOf: now), now: now, zone: chicago)?.percent == nil)
        let held = BoardDigest.Agent(at: now + 60_000, asOf: now, progress: .init(worked: 0, total: 100, rate: 0, floor: 41))
        #expect(MasterBoard.agentTime(held, now: now, zone: chicago)?.percent == 41)
        // Never 100 before it is done.
        let over = BoardDigest.Agent(at: now + 60_000, asOf: now, progress: .init(worked: 200, total: 100, rate: 0))
        #expect(MasterBoard.agentTime(over, now: now)?.percent == EtaPercent.most)
        // Inside the two minutes' grace it stands; past them, and with no time, nothing.
        #expect(MasterBoard.agentTime(BoardDigest.Agent(at: now - 60_000, asOf: now - 600_000), now: now) != nil)
        #expect(MasterBoard.agentTime(BoardDigest.Agent(at: now - 3 * 60_000, asOf: now - 600_000), now: now) == nil)
        #expect(MasterBoard.agentTime(nil, now: now) == nil)
    }

    @Test("a row lists its waiting subagents, then the working ones with a live time, at most three; none timed where its times are not drawn") func agentLines() {
        func line(_ id: String, _ status: SessionStatus) -> MasterBoard.AgentLine {
            MasterBoard.AgentLine(id: id, environmentId: nil, title: id, status: status, agentType: .explorer, what: nil)
        }
        let live = BoardDigest.Agent(at: now + 10 * 60_000, asOf: now)
        let passed = BoardDigest.Agent(at: now - 10 * 60_000, asOf: now - 20 * 60_000)
        let agents = [line("asks", .waiting), line("timed", .running), line("untimed", .running), line("stale", .running), line("watch", .watching)]
        let times = ["timed": live, "stale": passed, "watch": live, "asks": live]
        let lines = MasterBoard.agentLines(agents, times: times, now: now)
        #expect(lines.map(\.id) == ["asks", "timed", "watch"])
        // The one that waits on him says what it asks, never a time, whatever its host sends.
        #expect(lines.first?.time == nil)
        #expect(lines.dropFirst().allSatisfy { $0.time != nil })
        // Where the row draws no time of its own, only the waiting ones.
        #expect(MasterBoard.agentLines(agents, times: nil, now: now).map(\.id) == ["asks"])
        // Waiting first and the cap counts both.
        let many = (0..<4).map { line("w\($0)", .waiting) } + [line("timed", .running)]
        #expect(MasterBoard.agentLines(many, times: times, now: now).map(\.id) == ["w0", "w1", "w2"])
        #expect(MasterBoard.agentLines([line("timed", .running), line("asks", .waiting)], times: times, now: now).map(\.id) == ["asks", "timed"])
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
        #expect(closed.map(\.id) == ["needs", "working", "waiting", "landed"])
        #expect(closed[0].items.map(\.id) == ["n:n1", "r:ask", "s:release"])
        #expect(closed[1].items.map(\.id) == ["s:gate", "r:work"])
        #expect(closed[2].items.map(\.id) == ["r:q0", "r:q1", "r:q2", "f:queue"])
        #expect(closed[3].items.map(\.id) == ["r:l5", "f:landed"])
        // Live rows take two lines; waiting and landed rows are dense. What landed since his look is fresh.
        #expect(closed[1].items.last == .thread(rows.first { $0.id == "work" }!, dense: false, fresh: false, times: false))
        if case .thread(_, let dense, let fresh, _) = closed[3].items[0] {
            #expect(dense)
            #expect(fresh)
        } else {
            Issue.record("the first landed item is a thread")
        }
        #expect(closed[2].items.last == .fold(.queue, count: 3, open: false))

        let open = MasterBoard.sections(threads: rows, needs: [], limits: [], steps: ([], []), open: .init(queue: true, landed: true), lookedAt: 45)
        #expect(open.map(\.id) == ["needs", "working", "waiting", "landed"])
        #expect(open[2].items.map(\.id) == ["r:q0", "r:q1", "r:q2", "f:queue", "r:q3", "r:q4", "r:q5"])
        #expect(open[3].items.map(\.id) == ["r:l5", "f:landed", "r:l4", "r:l3", "r:l2", "r:l1"])

        let quiet = MasterBoard.sections(threads: placed([thread("work", status: .running)]), needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 0)
        #expect(quiet.map(\.id) == ["working"])
    }
}

@Suite struct BoardLineTests {
    @Test("a working row says its own status line first, then the task in hand, then the activity") func working() {
        let todos = [BoardDigest.Todo(content: "Port the folds", status: .inProgress), BoardDigest.Todo(content: "Docs", status: .pending)]
        let meta = thread("w", status: .running, activity: "Editing Rail.swift")
        let review = MasterBoard.line(one(meta, digest: BoardDigest(todos: todos, state: "Review round 2 of 2: Opus 9, Sol 7.5.")), time: clock)
        // The thread's own status: the line is its own.
        #expect(review == MasterBoard.BoardLine(state: .working, word: nil, detail: "Review round 2 of 2: Opus 9, Sol 7.5", toned: false, own: true))
        #expect(MasterBoard.line(one(meta, digest: BoardDigest(todos: todos)), time: clock).detail == "Port the folds")
        #expect(MasterBoard.line(one(meta), time: clock).detail == "Editing Rail.swift")
        // A research thread has no task in hand: its activity.
        #expect(MasterBoard.line(one(thread("r", status: .running, type: .research, activity: "Reading"), digest: BoardDigest(todos: todos)), time: clock).detail == "Reading")
    }

    @Test("under Working a paused thread says its word; a watching thread says its whole line with none; a master says its own status") func workingWords() {
        let paused = MasterBoard.line(one(thread("p", status: .paused, activity: "Paused")), time: clock)
        #expect(paused == MasterBoard.BoardLine(state: .paused, word: "Paused", detail: "", toned: false))
        let watching = MasterBoard.line(one(thread("w", status: .watching, statusDetail: "3 subagents")), time: clock)
        #expect(watching == MasterBoard.BoardLine(state: .watching, word: nil, detail: "Waiting on 3 subagents", toned: false))
        let sub = MasterBoard.line(one(thread("s", status: .watching, isMaster: true), digest: BoardDigest(state: "Two lanes left; nothing needed.")), time: clock)
        #expect(sub == MasterBoard.BoardLine(state: .watching, word: nil, detail: "Two lanes left; nothing needed", toned: false, own: true))
    }

    @Test("a busy row with no status of its own says the host's line of what it runs, ahead of the task in hand") func busyLine() {
        let busy = SessionMeta.BusyWith(line: "Running the sign-in tests on a phone", since: 1, item: "t1")
        let todos = [BoardDigest.Todo(content: "Port the folds", status: .inProgress)]
        let meta = thread("w", status: .running, activity: "Bash", statusDetail: "Editing a.ts", busyWith: busy)
        let line = MasterBoard.line(one(meta, digest: BoardDigest(todos: todos)), time: clock)
        #expect(line == MasterBoard.BoardLine(state: .working, word: nil, detail: "Running the sign-in tests on a phone", toned: false))
        // A chat has no task in hand: still the line, not the activity.
        #expect(MasterBoard.line(one(thread("c", status: .running, type: .chat, activity: "Bash", statusDetail: "Editing a.ts", busyWith: busy)), time: clock).detail == "Running the sign-in tests on a phone")
        // Its own status still comes first, and makes the line its own.
        let own = MasterBoard.line(one(meta, digest: BoardDigest(todos: todos, state: "Writing the rule.")), time: clock)
        #expect(own == MasterBoard.BoardLine(state: .working, word: nil, detail: "Writing the rule", toned: false, own: true))
    }

    @Test("a thread busy without talking says what it runs or waits on, whole, and no row says Watching") func watchingLine() {
        let busy = SessionMeta.BusyWith(line: "Running the whole suite", since: 1, item: "t1")
        func watching(_ meta: SessionMeta, _ digest: BoardDigest? = nil) -> MasterBoard.BoardLine { MasterBoard.line(one(meta, digest: digest), time: clock) }
        // The host's line, over what an older host would have said.
        let host = watching(thread("h", status: .watching, statusDetail: "3 subagents", busyWith: busy))
        #expect(host == MasterBoard.BoardLine(state: .watching, word: nil, detail: "Running the whole suite", toned: false))
        // Its own status first.
        let own = watching(thread("o", status: .watching, statusDetail: "3 subagents", busyWith: busy), BoardDigest(state: "Waiting on the gate to finish"))
        #expect(own == MasterBoard.BoardLine(state: .watching, word: nil, detail: "Waiting on the gate to finish", toned: false, own: true))
        // From an older host, which sends only what it waits on: "Waiting on" in front.
        let task = SessionMeta.Background.Task(id: "t", label: "sleep 45 seconds", kind: .monitor, startedAt: 1)
        let older = [
            watching(thread("a", status: .watching, statusDetail: "3 subagents")),
            watching(thread("b", status: .watching)),
            watching(thread("c", status: .watching, background: SessionMeta.Background(tasks: [task], agents: [], batch: nil, watchingSince: nil))),
            watching(thread("d", status: .watching, activity: "Waiting on 3 subagents")),
            watching(thread("e", status: .watching, statusDetail: "Blocked, A errored"))
        ]
        #expect(older.map(\.detail) == ["Waiting on 3 subagents", "Waiting on background work", "Waiting on sleep 45 seconds", "Waiting on 3 subagents", "Blocked, A errored"])
        for line in older + [host, own] {
            #expect(line.word == nil)
            #expect(!line.plain.contains("Watching"))
        }
    }

    @Test("with another host of its kind linked, a row's line says its host after the line; a toned line keeps its words alone") func namedHost() {
        let working = MasterBoard.line(one(thread("w", status: .running, activity: "Editing Rail.swift")), named: "Mac mini", time: clock)
        #expect(working == MasterBoard.BoardLine(state: .working, word: nil, detail: "Editing Rail.swift", toned: false, place: "on Mac mini"))
        #expect(MasterBoard.withHost(working.detail, working.place) == "Editing Rail.swift, on Mac mini")
        // With one host of its kind, the board reads as it did.
        #expect(MasterBoard.line(one(thread("w", status: .running, activity: "Editing Rail.swift")), time: clock).place == "")
        // A slot wait says its host in its own words; a wait for the link names it already.
        let slot = MasterBoard.line(one(thread("q", status: .queued)), named: "Mac mini", time: clock)
        #expect(slot == MasterBoard.BoardLine(state: .queued, word: nil, detail: "Waiting for a free slot on Mac mini", toned: false))
        // A question, and a line with no words, take no host.
        let ask = MasterBoard.line(one(thread("a", status: .waiting), digest: BoardDigest(question: "Which scope?")), named: "Mac mini", time: clock)
        #expect(ask.place == "" && ask.detail == "Which scope?")
        #expect(MasterBoard.line(one(thread("s", status: .stopped)), named: "Mac mini", time: clock).place == "")
        #expect(MasterBoard.withHost("", "on Mac mini") == "")
    }

    @Test("a host is named only where another linked host draws the same glyph") func hostNaming() {
        let hosts = [(id: "studio", name: "Mac Studio"), (id: "mini", name: "Mac mini"), (id: "box", name: "box")]
        let kind = { (id: String) -> HostKind? in id == "box" ? .server : .mac }
        #expect(MasterBoard.namedHost("mini", hosts: hosts, kindOf: kind) == "Mac mini")
        #expect(MasterBoard.namedHost("studio", hosts: hosts, kindOf: kind) == "Mac Studio")
        #expect(MasterBoard.namedHost("box", hosts: hosts, kindOf: kind) == "")
        #expect(MasterBoard.namedHost("mini", hosts: [hosts[1], hosts[2]], kindOf: kind) == "")
        #expect(MasterBoard.namedHost(nil, hosts: hosts, kindOf: kind) == "")
        #expect(MasterBoard.waitWords(BoardWait(kind: .slot, host: " Mac mini "), time: clock) == "Waiting for a free slot on Mac mini")
        #expect(MasterBoard.waitWords(BoardWait(kind: .slot), time: clock) == "Waiting for a free slot")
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

    // G R2-S4 (J R3-S7): a settled thread the batch never landed sat under the heading "Landed" with "Not landed" on
    // its own row. The heading covers the whole group; whether it merged is the row's word.
    @Test("the settled group reads Finished, and each row keeps its own merge word") func finishedGroup() {
        #expect(MasterBoard.Group.landed.label == "Finished")
        let merged = one(thread("h", status: .idle, updatedAt: evening), state: state(landed: ["h"]))
        let unmerged = one(thread("n", status: .idle))
        #expect(merged.group == .landed)
        #expect(unmerged.group == .landed)
        #expect(MasterBoard.line(unmerged, time: clock).detail == MasterBoard.notLanded)
        #expect(MasterBoard.line(merged, time: clock).detail == "")
        // A Work build is never landed (batch.ts `canLand`): it says it finished, never that a landing is missing.
        let work = one(thread("w", status: .idle, scope: .work))
        #expect(work.group == .landed)
        #expect(MasterBoard.line(work, time: clock).detail == "Finished")
        #expect(MasterBoard.line(one(thread("o", status: .idle, type: .orchestration, scope: .work)), time: clock).detail == "Finished")
        // A Work chat owes nothing either way.
        #expect(MasterBoard.line(one(thread("c", status: .idle, type: .chat, scope: .work)), time: clock).detail == "")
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
        // One form for a status's age, on the board and the Masters page alike.
        #expect(MasterBoard.agoWords(ms: 20_000) == "just now")
        #expect(MasterBoard.agoWords(ms: 33 * 60_000) == "33 min ago")
        #expect(MasterBoard.agoWords(ms: 70 * 60_000) == "1 hr 10 min ago")
        #expect(MasterBoard.agoWords(ms: 120 * 60_000) == "2 hr ago")
        #expect(MasterBoard.agoWords(ms: 75 * 60 * 60_000) == "3 days ago")
        let at = 1_000_000
        let old = at + MasterBoard.statusStaleMs + 1
        #expect(MasterBoard.isStale(MasterStatus(line: "x", at: at, movedAt: at + 5, stale: false), now: old))
        // Not yet ten minutes old, or nothing moved since, or never moved.
        #expect(!MasterBoard.isStale(MasterStatus(line: "x", at: at, movedAt: at + 5, stale: true), now: at + MasterBoard.statusStaleMs))
        #expect(!MasterBoard.isStale(MasterStatus(line: "x", at: at, movedAt: at - 5, stale: false), now: old))
        #expect(!MasterBoard.isStale(MasterStatus(line: "x", at: at, movedAt: nil, stale: false), now: old))
    }

    @Test("says when a status was posted: an age under an hour, then the clock time today, Yesterday, the weekday, the day") func statusWhen() {
        // rowBody.test.ts, case for case. Monday, December 7, 2026, 7:12 AM, in Chicago.
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "America/Chicago")!
        cal.locale = Locale(identifier: "en_US")
        func at(_ month: Int, _ day: Int, _ hour: Int, _ minute: Int) -> Int {
            Int(cal.date(from: DateComponents(year: 2026, month: month, day: day, hour: hour, minute: minute))!.timeIntervalSince1970) * 1000
        }
        let now = at(12, 7, 7, 12)
        let min = 60_000
        func when(_ t: Int) -> String { MasterBoard.statusWhen(t, now: now, calendar: cal).replacingOccurrences(of: "\u{202f}", with: " ") }
        #expect(when(now - 20_000) == "just now")
        #expect(when(now - 4 * min) == "4 min ago")
        #expect(when(now - 59 * min) == "59 min ago")
        #expect(when(now - 60 * min) == "6:12 AM")
        #expect(when(now - 125 * min) == "5:07 AM")
        // Just after midnight, a status from before it is yesterday's, though under a day ago.
        #expect(when(at(12, 6, 22, 41)) == "Yesterday")
        #expect(when(at(12, 6, 0, 5)) == "Yesterday")
        // Inside a week: the short weekday; a week or more back, the day alone.
        #expect(when(at(12, 5, 15, 0)) == "Sat")
        #expect(when(at(12, 1, 9, 0)) == "Tue")
        #expect(when(at(11, 30, 9, 0)) == "Nov 30")
        // A host clock ahead of this one: just now.
        #expect(when(now + 5 * min) == "just now")
    }

    @Test("a Working row's own status says when it was posted; no other line or row has a time before it") func statusWhenOfRow() {
        let now = 10_000_000
        func when(_ row: MasterBoard.Placed) -> String? { MasterBoard.statusWhen(of: row, line: MasterBoard.line(row, time: clock), now: now) }
        #expect(when(one(thread("w", status: .running), digest: BoardDigest(state: "Two left.", stateAt: now - 4 * 60_000))) == "4 min ago")
        #expect(when(one(thread("f", status: .running), digest: BoardDigest(state: "Two left.", stateAt: now - 20_000))) == "just now")
        // The host's clock ahead of the phone's.
        #expect(when(one(thread("a", status: .running), digest: BoardDigest(state: "Two left.", stateAt: now + 30_000))) == "just now")
        // What it runs is not a status it posted: its line has its own fact, and no time.
        #expect(when(one(thread("b", status: .running, busyWith: .init(line: "Running tests")), digest: BoardDigest(stateAt: now - 12 * 60_000))) == nil)
        // A host that sends no time for the status.
        #expect(when(one(thread("u", status: .running), digest: BoardDigest(state: "Two left."))) == nil)
        // A master in the batch says its own status wherever it works, under a word or not.
        let sub = one(thread("sub", status: .running, isMaster: true), digest: BoardDigest(state: "Both threads are building.", stateAt: now - 12 * 60_000))
        #expect(sub.group == .working)
        #expect(when(sub) == "12 min ago")
        // No row outside Working has one: a landed master's line is its status, with no time; a question is no status.
        let landed = one(thread("done", status: .idle, isMaster: true), state: state(landed: ["done"]), digest: BoardDigest(state: "Both threads merged.", stateAt: now - 12 * 60_000))
        #expect(landed.group == .landed)
        #expect(when(landed) == nil)
        #expect(when(one(thread("q", status: .waiting), digest: BoardDigest(state: "Two left.", question: "Which copy?", stateAt: now - 12 * 60_000))) == nil)
    }

    @Test("Working sorts by finish: soonest or latest first, ties and rows with no finish in the board's order, a new row after the held ones") func workingSort() {
        // boardModel.test.ts "sorting Working by finish". Working, in the board's own order: a, b, c, d, e. Their
        // finishes, minutes from now; c and e have none.
        let due: [String: Int] = ["a": 30, "b": 10, "d": 30]
        let metas = [thread("ask", status: .waiting)] + ["a", "b", "c", "d", "e"].map { thread($0, status: .running) } + [thread("q1", status: .queued), thread("old", status: .idle)]
        let threads = placed(metas, state: state(landed: ["old"]))
        func dueOf(_ row: MasterBoard.Placed) -> Int? { due[row.id] }
        #expect(MasterBoard.WorkingSort.board.next() == .soonest)
        #expect(MasterBoard.WorkingSort.soonest.next() == .latest)
        #expect(MasterBoard.WorkingSort.latest.next() == .board)
        #expect(MasterBoard.WorkingSort.allCases.map(\.name) == ["In the board's order", "Soonest first", "Latest first", "Most done first", "Least done first"])
        // By percent done: from the board's order to most done, to least, and back; a press on the other word
        // starts that word's sort (boardModel.test.ts).
        #expect(MasterBoard.WorkingSort.board.next(.percent) == .most)
        #expect(MasterBoard.WorkingSort.most.next(.percent) == .least)
        #expect(MasterBoard.WorkingSort.least.next(.percent) == .board)
        #expect(MasterBoard.WorkingSort.soonest.next(.percent) == .most)
        #expect(MasterBoard.WorkingSort.latest.next(.percent) == .most)
        #expect(MasterBoard.WorkingSort.most.next(.finish) == .soonest)
        #expect(MasterBoard.WorkingSort.least.next() == .soonest)
        #expect(MasterBoard.WorkingSort.allCases.map(\.by) == [nil, .finish, .finish, .percent, .percent])
        #expect(MasterBoard.WorkingSort(rawValue: "earliest") == nil)
        // Soonest first, ties in the board's order, the rows with no finish after, in the board's order.
        #expect(MasterBoard.workingOrder(threads, sort: .soonest, valueOf: dueOf) == ["b", "a", "d", "c", "e"])
        // Latest first, ties still in the board's order, the rows with no finish still last.
        #expect(MasterBoard.workingOrder(threads, sort: .latest, valueOf: dueOf) == ["a", "d", "b", "c", "e"])
        // No order at all for the board's own; only Working's threads are named, though another row has a finish.
        #expect(MasterBoard.workingOrder(threads, sort: .board, valueOf: dueOf) == nil)
        #expect(MasterBoard.workingOrder(threads, sort: .soonest) { $0.group == .working ? dueOf($0) : 1 } == ["b", "a", "d", "c", "e"])
        // The list draws Working's threads in the held order; the other groups keep their own.
        let order = MasterBoard.workingOrder(threads, sort: .soonest, valueOf: dueOf)
        func keys(_ order: [String]?) -> [String] {
            MasterBoard.sections(threads: threads, needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 0, order: order).flatMap { $0.items.map(\.id) }
        }
        #expect(keys(order) == ["r:ask", "r:b", "r:a", "r:d", "r:c", "r:e", "r:q1", "r:old"])
        #expect(keys(nil) == ["r:ask", "r:a", "r:b", "r:c", "r:d", "r:e", "r:q1", "r:old"])
        // A row the held order does not name yet goes after the named ones, in the board's order.
        let working = threads.filter { $0.group == .working }
        #expect(MasterBoard.inOrder(working, order: ["d", "b", "a"]).map(\.id) == ["d", "b", "a", "c", "e"])
        #expect(MasterBoard.inOrder(working, order: nil) == working)
        // A row's finish for the sort: its host's, while it stands and both hosts are in reach.
        let now = 1_000_000
        let timed = one(thread("t", status: .running), digest: BoardDigest(eta: ThreadEta(at: now + 60_000, low: now, high: now + 120_000, asOf: now, basis: EtaBasis(from: .history, samples: 3))))
        #expect(MasterBoard.sortDue(timed, untimed: false, away: false, now: now) == now + 60_000)
        #expect(MasterBoard.sortDue(timed, untimed: true, away: false, now: now) == nil)
        #expect(MasterBoard.sortDue(timed, untimed: false, away: true, now: now) == nil)
        #expect(MasterBoard.sortDue(timed, untimed: false, away: false, now: now + 10 * 60_000) == nil)
    }

    @Test("a Working row's own status is new once written after his last look; a host with no mark has nothing new") func newLine() {
        let row = one(thread("w", status: .running), digest: BoardDigest(state: "Two left.", stateAt: 200))
        let line = MasterBoard.line(row, time: clock)
        #expect(line.own)
        #expect(MasterBoard.newLine(row, line: line, lookedAt: 100))
        #expect(!MasterBoard.newLine(row, line: line, lookedAt: 200))
        #expect(!MasterBoard.newLine(row, line: line, lookedAt: nil))
        // What it runs is not its own line: never new.
        let busy = one(thread("b", status: .running, busyWith: .init(line: "Running tests")), digest: BoardDigest(stateAt: 200))
        let busyLine = MasterBoard.line(busy, time: clock)
        #expect(!busyLine.own)
        #expect(!MasterBoard.newLine(busy, line: busyLine, lookedAt: 100))
        // His last look is the later of what he has seen and when a screen of his last said he looked.
        #expect(MasterBoard.lookedAt(FeedSeen(at: 100, lookedAt: 250)) == 250)
        #expect(MasterBoard.lookedAt(FeedSeen(at: 300, lookedAt: 250)) == 300)
        #expect(MasterBoard.lookedAt(nil) == nil)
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

    @Test("a prototype showing looks sits under Needs you and says what is asked, toned as a question is") func showing() {
        let row = one(thread("p", status: .idle, type: .prototype), digest: digest(showing: true))
        #expect(row.group == .needs)
        let line = MasterBoard.line(row, time: clock)
        #expect(line == MasterBoard.BoardLine(state: .waiting, word: nil, detail: "Pick a look, 3 more in the thread", toned: true))
        #expect(MasterBoard.clock(row, now: evening) == "")
        // Watching the preview it left running, still showing.
        let watching = one(thread("p", status: .watching, type: .prototype), digest: digest(showing: true, count: 1))
        #expect(watching.group == .needs)
        #expect(MasterBoard.line(watching, time: clock).detail == "Pick a look")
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

@Suite struct BoardTimesSectionTests {
    private let now = evening
    private let basis = EtaBasis(from: .history, samples: 20)

    private func threadEta(_ minutes: Int) -> ThreadEta {
        ThreadEta(at: now + minutes * 60_000, low: now, high: now + 2 * abs(minutes) * 60_000, asOf: now, basis: basis)
    }

    private func eta(_ minutes: Int) -> Eta {
        Eta(at: now + minutes * 60_000, low: now, high: now + 2 * minutes * 60_000, asOf: now, basis: basis)
    }

    /// The batch's gate, a thread the master will start, and the steps after them; the last says no time.
    private var coming: [Coming] {
        [
            Coming(kind: .step, id: "gate", title: "Gate", stepKind: "gate", eta: eta(12)),
            Coming(kind: .planned, id: "p1", title: "Release notes", after: ["Search", "Inbox"], eta: eta(40)),
            Coming(kind: .step, id: "release", title: "Release", stepKind: "release", eta: eta(50)),
            Coming(kind: .step, id: "ship", title: "Send to TestFlight", stepKind: "shell", eta: eta(60)),
            Coming(kind: .step, id: "tell", title: "Notify", stepKind: "shell")
        ]
    }

    private var untimedComing: [Coming] {
        coming.map { Coming(kind: $0.kind, id: $0.id, title: $0.title, stepKind: $0.stepKind, after: $0.after) }
    }

    /// A question, one working thread, one at the merge queue and six queued, one landed; `timed` gives a row its
    /// finish that many minutes from now.
    private func rows(timed: [String: Int] = [:]) -> [MasterBoard.Placed] {
        let metas = [thread("ask", status: .waiting), thread("work", status: .running), thread("gq", status: .running)]
            + (0..<6).map { thread("q\($0)", status: .queued, createdAt: $0 + 10) } + [thread("l1", status: .idle, updatedAt: 50)]
        var digests: [String: BoardDigest] = [:]
        for meta in metas {
            let wait = meta.id == "gq" ? BoardWait(kind: .gateQueue) : nil
            let eta = timed[meta.id].map(threadEta)
            if wait != nil || eta != nil { digests[meta.id] = BoardDigest(wait: wait, eta: eta) }
        }
        return placed(metas, digests: digests)
    }

    private var steps: (working: [BatchSteps.LiveStep], needs: [BatchSteps.LiveStep]) {
        MasterBoard.stepRows([step("gate", .gate, .running), step("shots", .shell, .failed)])
    }

    /// A row's `times`; nil for a row that has none.
    private func times(_ item: MasterBoard.Item) -> Bool? {
        switch item {
        case .thread(_, _, _, let times), .limit(_, let times), .step(_, let times): times
        default: nil
        }
    }

    private func comingIn(_ section: MasterBoard.Section) -> [MasterBoard.ComingRow] {
        section.items.compactMap { if case .coming(let row) = $0 { row } else { nil } }
    }

    @Test("what has not started is listed under Waiting after the queue's fold, and Done by stands over Working and Waiting when their rows have finishes") func doneBy() {
        let sections = MasterBoard.sections(threads: rows(timed: ["work": 20, "gq": 30]), needs: [], limits: [], steps: steps, open: .init(), lookedAt: 0, eta: BatchEta(coming: coming), now: now)
        #expect(sections.map(\.id) == ["needs", "working", "waiting", "landed"])
        #expect(sections.map(\.times) == [false, true, true, false])
        // The running gate is Working's row and the failed shots step Needs you's: neither is listed again.
        #expect(sections[2].items.map(\.id) == ["r:gq", "r:q0", "r:q1", "r:q2", "f:queue", "c:p1", "c:release", "c:ship", "c:tell"])
        #expect(comingIn(sections[2]).map(\.cause) == ["After Search and Inbox", "After the tests", "After the release", "After Send to TestFlight"])
        // Every row under the word shows its finish or nothing, a thread with no time among them.
        #expect(sections[1].items.map(\.id) == ["s:gate", "r:work"])
        #expect(sections[1].items.map(times) == [true, true])
        #expect(sections[2].items.compactMap(times) == [true, true, true, true])
        #expect(sections[0].items.compactMap(times) == [false, false])
        #expect(sections[3].items.compactMap(times).allSatisfy { !$0 })
        let ids = sections.flatMap { $0.items.map(\.id) }
        #expect(Set(ids).count == ids.count)
    }

    @Test("a check a landing still owes comes after that thread merges, and the end step after the check") func owedChecks() {
        // The desktop's boardModel.test.ts, the same case.
        let owed = MasterBoard.comingRows([
            Coming(kind: .step, id: "landing:tests", title: "Tests", stepKind: "shell", landing: .init(after: "Sync engine")),
            Coming(kind: .step, id: "landing:shots", title: "Screenshots", stepKind: "shell", landing: .init(after: "Sync engine")),
            Coming(kind: .step, id: "release", title: "Release", stepKind: "release")
        ])
        #expect(owed.map(\.title) == ["Tests", "Screenshots", "Release"])
        #expect(owed.map(\.cause) == ["After Sync engine merges", "After Sync engine merges", "After the screenshots"])
        // Left of a run in hand: after the check that runs now (a row already), or after the merge that began the run.
        let left = [Coming(kind: .step, id: "typecheck", title: "Typecheck"), Coming(kind: .step, id: "landing:tests", title: "Tests", landing: .init())]
        #expect(MasterBoard.comingRows(left, skip: ["typecheck"]).map(\.cause) == ["After the typecheck"])
        #expect(MasterBoard.comingRows(Array(left.dropFirst())).map(\.cause) == ["After the last merge"])
    }

    @Test("a time that passed two minutes ago is none, for the heading as for its row") func passedTimes() {
        // 9:11 against a finish of 9:10: inside the two minutes the time still stands, and the word with it.
        let grace = MasterBoard.sections(threads: rows(timed: ["work": -1]), needs: [], limits: [], steps: (working: [], needs: []), open: .init(), lookedAt: 0, now: now)
        #expect(grace.first { $0.id == "working" }?.times == true)
        // Past them nothing under Working has a time: no word, and its rows show their own clocks.
        let gone = MasterBoard.sections(threads: rows(timed: ["work": -3]), needs: [], limits: [], steps: (working: [], needs: []), open: .init(), lookedAt: 0, now: now)
        #expect(gone.first { $0.id == "working" }?.times == false)
        #expect(gone.first { $0.id == "working" }?.items.compactMap(times) == [false])
    }

    @Test("a finish is said in the head's parts, whole on one line, and nothing once its moment has passed") func finishWords() {
        let chicago = TimeZone(identifier: "America/Chicago")!
        // A time never leaves its "PM" on the next line: the spaces inside it hold.
        #expect(MasterBoard.whole("Tue 12:20 AM") == "Tue\u{00a0}12:20\u{00a0}AM")
        let due = MasterBoard.due(now + 40 * 60_000, now: now, zone: chicago)
        #expect(due == MasterBoard.whole(EtaWords.dueClock(now + 40 * 60_000, now: now, zone: chicago)))
        #expect(!due.contains(" "))
        #expect(MasterBoard.due(now - 3 * 60_000, now: now, zone: chicago) == "")
        #expect(MasterBoard.due(nil as Int?, now: now, zone: chicago) == "")
        // The head: the time, then the slip; with no finish on a host that says why, what holds it; else nothing.
        let late = Eta(at: now + 40 * 60_000, low: now, high: now + 80 * 60_000, asOf: now, slip: 45 * 60_000, basis: basis)
        #expect(MasterBoard.headFinish(BatchEta(finish: late, coming: []), now: now, zone: chicago) == .due(time: due, later: "45 min later than planned"))
        #expect(MasterBoard.headFinish(BatchEta(finish: late, coming: []), now: now, zone: chicago)?.plain == "Done about \(due), 45 min later than planned")
        #expect(MasterBoard.headFinish(BatchEta(finish: eta(40), coming: []), now: now, zone: chicago) == .due(time: due, later: ""))
        #expect(MasterBoard.headFinish(BatchEta(finish: eta(-3), coming: []), now: now, zone: chicago) == nil)
        let held = MasterBoard.headFinish(BatchEta(heldBy: .init(title: "iPad layout", more: 0, why: .noTime), coming: []), now: now)
        #expect(held == .held(lead: "No finish yet: ", title: "iPad layout", tail: " has no estimate"))
        #expect(held?.plain == "No finish yet: iPad layout has no estimate")
        #expect(MasterBoard.headFinish(BatchEta(coming: []), now: now) == nil)
        #expect(MasterBoard.headFinish(nil, now: now) == nil)
        #expect(MasterBoard.finishLine(at: now + 40 * 60_000, slip: nil, now: now, zone: chicago) == "Done about \(due)")
        #expect(MasterBoard.finishLine(at: nil, slip: nil, now: now, zone: chicago) == "")
    }

    @Test("a job's stage, a weak forecast's range, and a thread at rest between turns kept under Working") func jobStage() {
        let chicago = TimeZone(identifier: "America/Chicago")!
        func eta(_ job: ThreadEta.Job?) -> ThreadEta {
            ThreadEta(at: now + 20 * 60_000, low: now + 10 * 60_000, high: now + 50 * 60_000, asOf: now, basis: basis, job: job)
        }
        func row(_ job: ThreadEta.Job?, status: SessionStatus = .running) -> MasterBoard.Placed {
            placed([thread("work", status: status)], digests: ["work": BoardDigest(eta: eta(job))])[0]
        }
        // The stage is the row's one fact where it is not the build, said with the finish it belongs to.
        #expect(MasterBoard.facts(row(.init(now: "review", by: "own")), now: now, busy: false, timed: true).stage == "In review")
        #expect(MasterBoard.facts(row(.init(now: "fixes")), now: now, busy: false, timed: true).stage == "Fixing")
        #expect(MasterBoard.facts(row(.init(now: "landing")), now: now, busy: false, timed: true).stage == "Landing")
        #expect(MasterBoard.facts(row(.init(now: "build")), now: now, busy: false, timed: true) == .none)
        #expect(MasterBoard.facts(row(.init(now: "review")), now: now, busy: false, timed: false) == .none)
        // An older host sends no job: the row is as it was.
        #expect(MasterBoard.facts(row(nil), now: now, busy: false, timed: true) == .none)
        #expect(MasterBoard.due(eta(nil), now: now, zone: chicago) == MasterBoard.due(now + 20 * 60_000, now: now, zone: chicago))
        // Weak: the range in the one time's place, broken after "to".
        let range = EtaWords.weakRange(low: now + 10 * 60_000, high: now + 50 * 60_000, weak: true, now: now, zone: chicago)
        #expect(range.contains(" to "))
        let due = MasterBoard.due(eta(.init(now: "review", weak: true)), now: now, zone: chicago)
        #expect(due.replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "\u{00a0}", with: " ") == range)
        #expect(due.contains("to\n"))
        #expect(EtaWords.weakRange(low: now, high: now, weak: true, now: now, zone: chicago) == "")
        #expect(EtaWords.weakRange(low: now, high: now + 50 * 60_000, weak: nil, now: now, zone: chicago) == "")
        // Between turns, its job open: under Working with its time, its line its own status or nothing.
        let between = row(.init(now: "review", by: "master", between: true), status: .idle)
        #expect(between.group == .working)
        #expect(MasterBoard.rowStatus(between) { _ in "" }.state == .watching)
        #expect(MasterBoard.rowStatus(between) { _ in "" }.detail == "")
        #expect(row(.init(now: "review"), status: .idle).group == .landed)
        #expect(row(nil, status: .done).group == .landed)
        #expect(EtaWords.stageWords("later") == "")
    }

    @Test("a row's facts, each in its own place: how late, gone quiet, and the command's sign of life where the line is what it runs") func rowFacts() {
        let quiet = SessionMeta.BusyWith(line: "Running the whole suite", since: now - 34 * 60_000, quietSince: now - 11 * 60_000, lastOutputAt: now - 11 * 60_000)
        let alive = SessionMeta.BusyWith(line: "Running the whole suite", since: now - 34 * 60_000, lastOutputAt: now - 4 * 60_000)
        func row(_ busy: SessionMeta.BusyWith?, late: Int? = nil) -> MasterBoard.Placed {
            let eta = ThreadEta(at: now + 20 * 60_000, low: now, high: now + 40 * 60_000, asOf: now, slip: late, basis: basis)
            return placed([thread("work", status: .running, busyWith: busy)], digests: ["work": BoardDigest(eta: eta)])[0]
        }
        // A row both late and quiet says both.
        #expect(MasterBoard.facts(row(quiet, late: 20 * 60_000), now: now, busy: false, timed: true) == MasterBoard.RowFacts(late: "20 min late", quiet: "no output for 11m"))
        #expect(MasterBoard.facts(row(alive, late: 20 * 60_000), now: now, busy: true, timed: true) == MasterBoard.RowFacts(late: "20 min late", run: "last output 4m ago"))
        // Late is said only where the row's clock is its finish.
        #expect(MasterBoard.facts(row(alive, late: 20 * 60_000), now: now, busy: true, timed: false) == MasterBoard.RowFacts(run: "last output 4m ago"))
        // A thread that posted a status of its own has said where it stands: the quieter fact is left off.
        #expect(MasterBoard.facts(row(alive), now: now, busy: false, timed: true) == .none)
        #expect(MasterBoard.facts(row(nil), now: now, busy: true, timed: true) == .none)
        // Gone quiet is said whichever line the row shows.
        #expect(MasterBoard.facts(row(quiet), now: now, busy: true, timed: false) == MasterBoard.RowFacts(quiet: "no output for 11m"))
        // Its host out of reach: no fact of life, quiet or not, since what it printed since is not known.
        #expect(MasterBoard.facts(row(quiet), now: now, busy: true, timed: false, heard: false) == .none)
        #expect(MasterBoard.facts(row(alive), now: now, busy: true, timed: false, heard: false) == .none)
    }

    @Test("a row's percent is the host's own number, counted on between pushes; none where the host sends none or its time has passed") func rowPercent() {
        func row(progress: ThreadEta.Progress? = nil, todos: [BoardDigest.Todo] = [], status: SessionStatus = .running, inMin: Int = 20) -> MasterBoard.Placed {
            let eta = ThreadEta(at: now + inMin * 60_000, low: now, high: now + 40 * 60_000, asOf: now, basis: basis, progress: progress)
            return placed([thread("work", status: status)], digests: ["work": BoardDigest(todos: todos, eta: eta)])[0]
        }
        func todo(_ done: Bool) -> BoardDigest.Todo { BoardDigest.Todo(content: "t", status: done ? .completed : .pending) }
        let half = ThreadEta.Progress(worked: 1_800_000, total: 3_600_000, rate: 1)
        #expect(MasterBoard.percent(row(progress: half), now: now) == 50)
        // It counts on between pushes.
        #expect(MasterBoard.percent(row(progress: half), now: now + 60_000) == 51)
        // Never the share of tasks ticked: the tally says that, and the two differ.
        #expect(MasterBoard.percent(row(progress: .init(worked: 900_000, total: 3_600_000, rate: 0), todos: [todo(true), todo(false)]), now: now) == 25)
        #expect(MasterBoard.percent(row(todos: [todo(true), todo(true), todo(false)]), now: now) == nil)
        #expect(MasterBoard.percent(row(), now: now) == nil)
        // A time whose moment has passed with no new one is not drawn: no percent stands beside a blank finish.
        #expect(MasterBoard.percent(row(progress: half, inMin: -10), now: now) == nil)
        #expect(MasterBoard.tallyWords(.init(done: 15, total: 16)) == "15 of 16 tasks")
        #expect(MasterBoard.tallyWords(.init(done: 0, total: 1)) == "0 of 1 task")
        #expect(MasterBoard.tallySpoken(.init(done: 4, total: 7)) == "Tasks, 4 of 7 done")
        // The open list: the host's tasks in order; with no time said, each as the thread wrote it; none without a list.
        let listed = row(todos: [BoardDigest.Todo(content: "Queue a write (40m)", status: .completed), BoardDigest.Todo(content: "Replay", status: .inProgress), todo(false)])
        #expect(MasterBoard.taskLines(listed).map(\.text) == ["Queue a write (40m)", "Replay", "t"])
        #expect(MasterBoard.taskLines(listed).map(\.status) == [.completed, .inProgress, .pending])
        #expect(MasterBoard.taskLines(listed, now: now).map(\.due) == [nil, nil, nil])
        #expect(MasterBoard.taskLines(row()).isEmpty)
    }

    @Test("a bar's band by how far along: under 25, 25 to 49, 50 to 74, 75 and up") func doneBand() {
        #expect([0, 24, 25, 49, 50, 74, 75, 99].map(MasterBoard.DoneBand.of) == [.low, .low, .some, .some, .most, .most, .near, .near])
    }

    @Test("the batch's percent, only with a finish that still stands, counted on from the finish's own instant") func batchPercent() {
        let finish = Eta(at: now + 40 * 60_000, low: now, high: now + 80 * 60_000, asOf: now, basis: basis)
        let progress = BatchEta.Progress(worked: 3_600_000, total: 14_400_000, rate: 3)
        #expect(MasterBoard.batchPercent(BatchEta(finish: finish, progress: progress, coming: []), now: now) == 25)
        #expect(MasterBoard.batchPercent(BatchEta(finish: finish, progress: progress, coming: []), now: now + 20 * 60_000) == 50)
        #expect(MasterBoard.batchPercent(BatchEta(finish: finish, coming: []), now: now) == nil)
        #expect(MasterBoard.batchPercent(BatchEta(progress: progress, coming: []), now: now) == nil)
        let past = Eta(at: now - 10 * 60_000, low: now, high: now, asOf: now - 60 * 60_000, basis: basis)
        #expect(MasterBoard.batchPercent(BatchEta(finish: past, progress: progress, coming: []), now: now) == nil)
        #expect(MasterBoard.batchPercent(nil, now: now) == nil)
    }

    @Test("orders by percent done each way: most done first or least, ties in the board's order, a row with no percent last both ways") func byPercent() {
        let rows = placed(["a", "b", "c", "d", "e"].map { thread($0, status: .running) })
        let percent = ["a": 41, "b": 78, "d": 41]
        #expect(MasterBoard.workingOrder(rows, sort: .most) { percent[$0.id] } == ["b", "a", "d", "c", "e"])
        #expect(MasterBoard.workingOrder(rows, sort: .least) { percent[$0.id] } == ["a", "d", "b", "c", "e"])
        // Zero is a percent: it sorts, and is never taken for none.
        #expect(MasterBoard.workingOrder(rows, sort: .least) { $0.id == "c" ? 0 : percent[$0.id] } == ["c", "a", "d", "b", "e"])
        #expect(MasterBoard.workingOrder(rows, sort: .most) { $0.id == "c" ? 0 : percent[$0.id] } == ["b", "a", "d", "c", "e"])
    }

    @Test("the minutes a task's name ends with") func minutes() {
        #expect(MasterBoard.minutesIn("Write the view (40m)") == 40)
        #expect(MasterBoard.minutesIn("Port the words (1h 10m to go)") == 70)
        #expect(MasterBoard.minutesIn("Review (2.5 hr)") == 150)
        #expect(MasterBoard.minutesIn("Fix the parser (4m left)") == 4)
        #expect(MasterBoard.minutesIn("Merge") == nil)
        #expect(MasterBoard.minutesIn("Decide what is (left)") == nil)
        #expect(MasterBoard.minutesIn("Nothing (0m)") == nil)
    }

    // rowBody.test.ts "gives each task not done its step's end, by its place among the tasks not done".
    @Test("gives each task not done its step's end, by its place among the tasks not done") func taskTimes() {
        let chicago = TimeZone(identifier: "America/Chicago")!
        func todo(_ content: String, _ status: BoardDigest.Todo.Status) -> BoardDigest.Todo { BoardDigest.Todo(content: content, status: status) }
        func step(_ name: String, _ status: EtaStep.Status, in minutes: Int? = nil, own: Double? = nil) -> EtaStep {
            EtaStep(name: name, status: status, at: minutes.map { now + $0 * 60_000 }, minutes: own)
        }
        func eta(_ inMin: Int, steps: [EtaStep]? = nil, more: Int? = nil) -> ThreadEta {
            ThreadEta(at: now + inMin * 60_000, low: now, high: now + 2 * inMin * 60_000, asOf: now, basis: basis, steps: steps, more: more)
        }
        func clock(_ inMin: Int) -> String { MasterBoard.whole(EtaWords.dueClock(now + inMin * 60_000, now: now, zone: chicago)) }
        let list = [todo("Read the brief", .completed), todo("Write the view (40m)", .inProgress), todo("Tests (15m)", .pending), todo("Merge", .pending)]
        let steps = [step("Write the view", .inProgress, in: 20, own: 40), step("Tests", .pending, in: 43, own: 15), step("Merge", .pending)]
        func dues(_ todos: [BoardDigest.Todo], _ eta: ThreadEta?) -> [String?] { MasterBoard.taskDues(todos, eta: eta, now: now, zone: chicago) }
        #expect(dues(list, eta(50, steps: steps)) == [nil, clock(20), clock(43), nil])
        // The list moved since the host looked: each end rests on the steps before it, so no task is given a time.
        #expect(dues([list[0], todo("Rework the view", .inProgress), list[2], list[3]], eta(50, steps: steps)) == [nil, nil, nil, nil])
        // An earlier task's own minutes grew: the one after it, unchanged, keeps no old end.
        #expect(dues([list[0], todo("Write the view (2h)", .inProgress), list[2], list[3]], eta(50, steps: steps)) == [nil, nil, nil, nil])
        // A task finished since: the list is one shorter than the steps.
        #expect(dues([list[0], todo("Write the view (40m)", .completed), todo("Tests (15m)", .inProgress), list[3]], eta(50, steps: steps)) == [nil, nil, nil, nil])
        // Two tasks of one name swapped since the host looked: their own minutes tell them apart, and neither is said.
        let twins = [todo("Review (60m)", .inProgress), todo("Review (10m)", .pending)]
        let twinSteps = [step("Review", .inProgress, in: 10, own: 10), step("Review", .pending, in: 70, own: 60)]
        #expect(dues(twins, eta(80, steps: twinSteps)) == [nil, nil])
        #expect(dues([todo("Review (10m)", .inProgress), todo("Review (60m)", .pending)], eta(80, steps: twinSteps)) == [clock(10), clock(70)])
        // A list longer than the host lists is timed as far as its steps go, and a thread with no steps or no time has none.
        #expect(dues(list, eta(50, steps: Array(steps.prefix(1)), more: 2)) == [nil, clock(20), nil, nil])
        #expect(dues(list, eta(50, steps: Array(steps.prefix(1)))) == [nil, nil, nil, nil])
        #expect(dues(list, eta(50)) == [nil, nil, nil, nil])
        #expect(dues(list, nil) == [nil, nil, nil, nil])
        // On the open list a timed task drops the minutes its name ends with; its line says the time.
        let row = placed([thread("work", status: .running)], digests: ["work": BoardDigest(todos: list, eta: eta(50, steps: steps))])[0]
        let lines = MasterBoard.taskLines(row, now: now, zone: chicago)
        #expect(lines.map(\.text) == ["Read the brief", "Write the view", "Tests", "Merge"])
        #expect(lines.map(\.due) == [nil, clock(20), clock(43), nil])
    }

    @Test("a task's name loses the minutes it ends with") func estimates() {
        #expect(MasterBoard.stripEstimate("Fix the parser (40m)") == "Fix the parser")
        #expect(MasterBoard.stripEstimate("Port the words (1h 30m).") == "Port the words")
        #expect(MasterBoard.stripEstimate("Land (~20 min)") == "Land")
        #expect(MasterBoard.stripEstimate("Fix the parser (4m left)") == "Fix the parser")
        #expect(MasterBoard.stripEstimate("Port the words (1h 10m to go)") == "Port the words")
        #expect(MasterBoard.stripEstimate("Decide what is (left)") == "Decide what is (left)")
        // Digits are the ASCII ones, as on the desktop: another script's are no estimate.
        #expect(MasterBoard.stripEstimate("Fix the parser (٤m left)") == "Fix the parser (٤m left)")
        #expect(MasterBoard.stripEstimate("Read the notes (see the plan)") == "Read the notes (see the plan)")
        #expect(MasterBoard.stripEstimate("No estimate ()") == "No estimate ()")
    }

    @Test("with no finish under it a column says nothing, and what has not started stays with no time") func noFinish() {
        let blind = MasterBoard.sections(threads: rows(), needs: [], limits: [], steps: steps, open: .init(), lookedAt: 0, eta: BatchEta(coming: untimedComing), now: now)
        #expect(blind.allSatisfy { !$0.times })
        #expect(blind.flatMap { $0.items.compactMap(times) }.allSatisfy { !$0 })
        #expect(comingIn(blind[2]).map(\.eta) == [nil, nil, nil, nil])
        // A running step with a time is enough for Working; Waiting's word needs one of its own.
        let step = MasterBoard.sections(threads: rows(), needs: [], limits: [], steps: steps, open: .init(), lookedAt: 0, eta: BatchEta(coming: [coming[0]]), now: now)
        #expect(step.map(\.times) == [false, true, false, false])
        // A finish whose moment passed more than two minutes ago is no finish.
        let passed = MasterBoard.sections(threads: rows(timed: ["work": -3]), needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 0, now: now)
        #expect(passed[1].id == "working" && !passed[1].times)
        let near = MasterBoard.sections(threads: rows(timed: ["work": -1]), needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 0, now: now)
        #expect(near[1].times)
    }

    @Test("no finish and no word while the master's host or a row's own host is out of reach") func outOfReach() {
        let untimed = MasterBoard.sections(threads: rows(timed: ["work": 20, "gq": 30]), needs: [], limits: [], steps: steps, open: .init(), lookedAt: 0, eta: BatchEta(coming: coming), untimed: true, now: now)
        #expect(untimed.allSatisfy { !$0.times })
        #expect(comingIn(untimed[2]).map(\.title) == ["Release notes", "Release", "Send to TestFlight", "Notify"])
        #expect(comingIn(untimed[2]).map(\.eta) == [nil, nil, nil, nil])
        let away = MasterBoard.sections(threads: rows(timed: ["work": 20]), needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 0, away: { $0.sessionId == "work" }, now: now)
        #expect(away[1].id == "working" && !away[1].times)
    }

    @Test("Waiting's word needs a finish in view: a row behind the queue's closed fold is not one") func foldedFinish() {
        let closed = MasterBoard.sections(threads: rows(timed: ["q5": 20]), needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 0, now: now)
        #expect(closed[2].id == "waiting" && !closed[2].times)
        let open = MasterBoard.sections(threads: rows(timed: ["q5": 20]), needs: [], limits: [], steps: ([], []), open: .init(queue: true), lookedAt: 0, now: now)
        #expect(open[2].times)
        #expect(open[2].items.compactMap(times).allSatisfy { $0 })
    }

    @Test("a step that is over is left out, whatever an older look still lists; Waiting stands for what has not started alone") func settledAndAlone() {
        let settled = MasterBoard.settledSteps([step("gate", .gate, .passed), step("release", .release, .passed), step("ship", .shell, .pending)])
        #expect(settled == ["gate", "release"])
        let sections = MasterBoard.sections(threads: rows(), needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 0, eta: BatchEta(coming: coming), settled: settled, now: now)
        #expect(comingIn(sections[2]).map(\.id) == ["p1", "ship", "tell"])
        let alone = MasterBoard.sections(threads: [], needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 0, eta: BatchEta(coming: [coming[1]]), now: now)
        #expect(alone.map(\.id) == ["waiting"])
        #expect(alone[0].items.map(\.id) == ["c:p1"])
        // A host with no times draws the board it always did.
        #expect(MasterBoard.sections(threads: rows(), needs: [], limits: [], steps: steps, open: .init(), lookedAt: 0, eta: nil, now: now)
            == MasterBoard.sections(threads: rows(), needs: [], limits: [], steps: steps, open: .init(), lookedAt: 0))
    }
}

@Suite struct BoardUpdatesSectionTests {
    private let account: [BoardAccount.Item] = [
        .head(lines: false),
        .update(key: "a:u2", at: 1, text: "The inbox landed.", unseen: true),
        .rule(lookedAt: 20, never: false, newest: 1, day: ""),
        .earlier(open: false, seen: true)
    ]

    private var rows: [MasterBoard.Placed] {
        placed([thread("ask", status: .waiting), thread("work", status: .running), thread("q0", status: .queued), thread("new", status: .idle, updatedAt: 50)])
    }

    @Test("the master's account stands after Needs you and before Working, its heading the section's own") func between() {
        let need = NeedsYou(id: "n1", title: "Press Publish", at: 1)
        let sections = MasterBoard.sections(threads: rows, needs: [need], limits: [], steps: ([], []), open: .init(), lookedAt: 30, account: account)
        #expect(sections.map(\.id) == ["needs", "updates", "working", "waiting", "landed"])
        #expect(sections.map(\.label) == ["Needs you", "Updates", "Working", "Waiting", "Finished"])
        #expect(sections[1].kind == .updates(lines: false))
        #expect(sections[1].group == nil)
        #expect(sections[1].items.map(\.id) == ["a:u2", "a:rule", "a:earlier"])
        #expect(sections[0].items.map(\.id) == ["n:n1", "r:ask"])
        // His press for the thread lines rides on the section.
        let lines = MasterBoard.sections(threads: rows, needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 30, account: [BoardAccount.Item.head(lines: true)] + account.dropFirst())
        #expect(lines[1].kind == .updates(lines: true))
    }

    @Test("it leads the list when nothing needs him, keeps its own keys, and is absent with no account") func leadsOrAbsent() {
        let calm = MasterBoard.sections(threads: rows.filter { $0.group != .needs }, needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 30, account: account)
        #expect(calm.map(\.id) == ["updates", "working", "waiting", "landed"])
        let ids = calm.flatMap { $0.items.map(\.id) }
        #expect(Set(ids).count == ids.count)
        let none = MasterBoard.sections(threads: rows, needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 30)
        #expect(none.map(\.id) == ["needs", "working", "waiting", "landed"])
        // An account without its heading draws no section.
        let headless = MasterBoard.sections(threads: rows, needs: [], limits: [], steps: ([], []), open: .init(), lookedAt: 30, account: Array(account.dropFirst()))
        #expect(!headless.map(\.id).contains("updates"))
    }
}

// R5-O3: under a heading that already says the state, a line that would only say it again is left off (FleetView's
// rule: the mark alone). What the thread waits on, when known, is the line.
@Suite struct BoardLineRestatesTests {
    @Test("a waiting thread under Needs you with nothing to say shows the mark alone; its question is its line")
    func restates() {
        let bare = MasterBoard.BoardLine(state: .waiting, word: nil, detail: "", toned: true)
        #expect(bare.restates(.needs))
        let asks = MasterBoard.BoardLine(state: .waiting, word: nil, detail: "Which price table should the gate check?", toned: true)
        #expect(!asks.restates(.needs))
        // A word of its own that is not the heading's stays: "Failed" under Needs you, "Stopped".
        #expect(!MasterBoard.BoardLine(state: .failed, word: StatusWord.failed, detail: "", toned: true).restates(.needs))
        // A bare "Working" under Working says it again too.
        #expect(MasterBoard.BoardLine(state: .working, word: nil, detail: "", toned: false).restates(.working))
        #expect(!MasterBoard.BoardLine(state: .working, word: nil, detail: "Running the suite", toned: false).restates(.working))
    }
}
