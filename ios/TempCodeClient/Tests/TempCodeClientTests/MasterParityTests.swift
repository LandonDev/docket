import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

// The rules of a master's page that the phone took over from the desktop on
// 2026-12-26: who counts as at work, what he put away by hand, the run plan,
// the live line and the sister's answers.

private let now = 1_800_000_000_000
private let minute = 60_000

private func thread(_ id: String, status: SessionStatus = .running, type: ThreadType? = .implementation, parentId: String? = nil, detail: String? = nil, busy: String? = nil, activity: String? = nil, lastEventAt: Int? = nil, failure: Failure? = nil, canContinue: Bool? = nil, hasPaused: Bool? = nil, asks: Bool? = nil, serverAsks: Bool? = nil, cleared: SessionStatus? = nil, planThreadId: String? = nil) -> SessionMeta {
    SessionMeta(id: id, parentId: parentId, projectId: "p", workspaceId: nil, threadType: type, planPath: nil, provider: .claude, model: "claude-opus-5-5", reasoning: .high, agentType: .implementer, title: "Thread \(id)", cwd: "/repo", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, activity: activity, statusDetail: detail, busyWith: busy.map { SessionMeta.BusyWith(line: $0, since: 1) }, lastEventAt: lastEventAt, failure: failure, treeCanContinue: canContinue, agentAsks: asks, serverAsks: serverAsks, treeHasPaused: hasPaused, planThreadId: planThreadId, masterId: parentId == nil ? "m" : nil, clearedNeed: cleared.map { .init(at: 1, own: $0) }, createdAt: 1, updatedAt: 1)
}

private func batch(landed: [String] = []) -> BatchState {
    let empty = BatchState.empty(masterId: "m")
    return BatchState(masterId: "m", rules: empty.rules, steps: empty.steps, landed: landed, pending: [], held: [], blocked: nil, finishedAt: nil)
}

private func place(_ metas: [SessionMeta], landed: [String] = []) -> [MasterBoard.Placed] {
    let roots = metas.filter { $0.parentId == nil }
    let rows = MasterBoard.foldRows(children: roots, all: metas, masterId: "m")
    return MasterBoard.place(rows, state: batch(landed: landed), digestOf: { _ in nil }, agents: MasterBoard.boardAgents(rows) { _ in metas })
}

private func line(_ placed: MasterBoard.Placed) -> MasterBoard.BoardLine { MasterBoard.line(placed) { _ in "" } }

private func brief(_ id: String = "m", status: String = "watching", threads: [MasterBrief.Thread] = [], runningStep: MasterBrief.RunningStep? = nil, parent: String? = nil, asks: Bool? = nil, failure: MasterBrief.Failure? = nil, eta: Eta? = nil, blocked: MasterBrief.Blocked? = nil, doneAt: Int? = nil) -> MasterBrief {
    MasterBrief(id: id, title: "Master \(id)", asks: asks, status: status, line: "Two lanes left", lineAt: now - minute, needs: [], failedStep: nil, runningStep: runningStep, threads: threads, failure: failure, updatedAt: now, readAt: now, parent: parent, eta: eta, blocked: blocked, doneAt: doneAt)
}

private func out(_ id: String, _ status: String, host: String = "box", asks: Bool? = nil) -> MasterBrief.Thread {
    MasterBrief.Thread(id: id, title: "Thread \(id)", status: status, host: host, asks: asks)
}

private func rows(_ briefs: MasterBrief...) -> [MastersPage.PageRow] {
    MastersPage.pageRows([HostMasters(hostId: "box", masters: briefs.map { HeldMaster($0) })], now: now)
}

@Suite struct MasterCountTests {
    @Test("a thread working counts once, a queued one is not at work yet, and a sub-master's threads count for its master") func counts() throws {
        let top = brief(threads: [out("a", "running"), out("b", "watching"), out("c", "queued"), out("s", "running")])
        let sub = brief("s", threads: [out("d", "starting"), out("a", "running")], parent: "m")
        let row = try #require(rows(top, sub).first)
        #expect(row.masterId == "m")
        // a, b and the sub-master's d: the sub-master itself is no third, and a is one thread.
        #expect(row.working == 3)
    }

    @Test("a master at rest is at work while a step of its batch's end runs, and a master at rest over a sub-master at work too") func atWork() {
        let step = MasterBrief.RunningStep(name: "Gate", at: now)
        #expect(rows(brief(status: "idle", runningStep: step)).first?.tier == .working)
        #expect(MastersPage.masterRunning("idle", brief(status: "idle", threads: [out("a", "queued")])))
        let top = brief(status: "idle", threads: [out("s", "idle")])
        let sub = brief("s", status: "idle", threads: [out("d", "running")], parent: "m")
        #expect(MastersPage.masterRunning("idle", top, subs: MastersPage.subsOf([top, sub])))
        #expect(!MastersPage.masterRunning("idle", top))
    }

    @Test("no finish stands beside a failure or a thread that blocks the batch") func finish() {
        let eta = Eta(at: now + 60 * minute, low: now, high: now + 90 * minute, asOf: now, basis: EtaBasis(from: .measured, samples: 12))
        #expect(rows(brief(threads: [out("a", "running")], eta: eta)).first?.eta == eta)
        #expect(rows(brief(threads: [out("a", "running")], failure: .init(summary: "Usage cap", cap: true), eta: eta)).first?.eta == nil)
        #expect(rows(brief(threads: [out("a", "paused")], eta: eta, blocked: .init(id: "a", title: "Thread a", why: "failed"))).first?.eta == nil)
    }

    @Test("another host's word of its threads leaves the step that runs and the finish as they were") func reconciled() {
        let held = HeldMaster(brief(status: "idle", threads: [out("a", "running", host: "mac")], runningStep: .init(name: "Gate", at: 5), doneAt: 7))
        let next = MastersPage.reconciled([HostMasters(hostId: "box", masters: [held])], outs: [(hostId: "mac", out: [])])
        let now = next[0].masters[0].brief
        #expect(now.threads.map(\.status) == ["done"])
        #expect(now.runningStep?.name == "Gate")
        #expect(now.doneAt == 7)
    }
}

@Suite struct NeedClearedTests {
    @Test("a question he put away waits under Waiting, and shows again once the thread's status moves") func question() {
        #expect(place([thread("a", status: .waiting)])[0].clears == [NeedPress(sessionId: "a", own: .waiting)])
        let away = place([thread("a", status: .waiting, cleared: .waiting)])[0]
        #expect(away.group == .waiting)
        #expect(away.cleared && away.clears.isEmpty)
        // A record from another status says nothing of this one.
        #expect(place([thread("a", status: .waiting, cleared: .error)])[0].group == .needs)
    }

    @Test("a failure and a stop he put away stand under Finished and still say which they are") func settled() {
        let failed = place([thread("a", status: .error, failure: Failure(kind: .network, account: nil, summary: "Network lost", cause: "x"), cleared: .error)])[0]
        #expect(failed.group == .landed)
        #expect(line(failed).detail == "Failed: Network lost")
        let stopped = place([thread("a", status: .stopped, cleared: .stopped)])[0]
        #expect(stopped.group == .landed)
        #expect(line(stopped).detail.hasPrefix("Stopped"))
    }

    @Test("a subagent that asks puts its thread under Needs you, and Clear names the subagent") func subagent() {
        let asking = [thread("a", asks: true), thread("k", status: .waiting, parentId: "a")]
        let row = place(asking)[0]
        #expect(row.group == .needs)
        #expect(row.clears == [NeedPress(sessionId: "k", own: .waiting)])
        // Its own line stays plain: the subagent's line under it carries the ask.
        #expect(!line(row).toned)
        let away = place([thread("a", asks: true), thread("k", status: .waiting, parentId: "a", cleared: .waiting)])[0]
        #expect(away.group == .working)
        #expect(MasterBoard.agentLines([.init(id: "k", environmentId: nil, title: "K", status: .waiting, agentType: .implementer, what: nil, cleared: true)], times: nil, now: now).isEmpty)
        // Subagents this phone does not list still ask.
        #expect(place([thread("a", asks: true)])[0].group == .needs)
    }

    @Test("a thread at rest whose turn failed is judged as failed, and Clear names the status the host holds") func judged() {
        let row = place([thread("a", status: .idle, canContinue: true)])[0]
        #expect(row.row.status == .error)
        #expect(row.group == .needs)
        #expect(row.clears == [NeedPress(sessionId: "a", own: .idle)])
        #expect(place([thread("a", status: .idle, canContinue: true, hasPaused: true)])[0].group == .landed)
    }

    @Test("a master's page leaves out what he put away on any host, by the threads' own records") func page() {
        let metas = ["a": thread("a", status: .waiting, cleared: .waiting), "b": thread("b", status: .waiting), "c": thread("c", asks: true)]
        let asker = thread("k", status: .waiting, parentId: "c", cleared: .waiting)
        let one = brief(threads: [out("a", "waiting"), out("b", "waiting"), out("c", "running", asks: true)])
        let cleared = MastersPage.cleared(one, hostId: "box", metaOf: { _, id in metas[id] }, askersOf: { _, id in id == "c" ? [asker] : [] })
        #expect(cleared.threads == ["box:a", "box:c"])
        let needs = MastersPage.needsOf(HeldMaster(one, cleared: cleared), now: now)
        #expect(needs == [.thread(id: "b", host: "box", title: "Thread b")])
        // The brief can lag its thread: with no record here, the question stands.
        #expect(MastersPage.cleared(one, hostId: "box", metaOf: { _, _ in nil }, askersOf: { _, _ in [] }).threads.isEmpty)
    }

    @Test("the finish says he is first while anything waits on him, and not for a limit its host clears itself") func needsHim() {
        let quiet = place([thread("a")])
        #expect(!MasterBoard.needsHim(needs: [], placed: quiet, limits: [], steps: []))
        #expect(MasterBoard.needsHim(needs: [NeedsYou(id: "n", title: "Sign in", at: 1)], placed: quiet, limits: [], steps: []))
        #expect(MasterBoard.needsHim(needs: [], placed: place([thread("a", status: .waiting)]), limits: [], steps: []))
        let failed = BatchSteps.LiveStep(id: "g", name: "Gate", kind: .gate, status: .failed)
        #expect(MasterBoard.needsHim(needs: [], placed: quiet, limits: [], steps: [failed]))
    }
}

@Suite struct MasterLiveLineTests {
    private func said(_ meta: SessionMeta, _ status: String? = nil) -> String? { MasterLiveLine.line(meta, said: status, now: now) }

    @Test("what it does in the host's words, never a path, a command or an id") func plain() {
        #expect(MasterLiveLine.plain("Reading src/main/server/batch.ts") == "Reading a file")
        #expect(MasterLiveLine.plain("Running vitest") == "Running a command")
        #expect(MasterLiveLine.plain("Running the tests") == "Running the tests")
        #expect(MasterLiveLine.plain("Reading .scratch/lane-handoff.md") == "Reading a report")
        #expect(MasterLiveLine.plain("Waiting on jImth2bKGUTH91") == "Waiting on a thread")
        #expect(MasterLiveLine.plain("Fetching https://x.example/y") == "Working")
        #expect(said(thread("m", busy: "Running the tests", activity: "Editing a.ts")) == "Running the tests")
        #expect(said(thread("m")) == "Thinking")
        #expect(said(thread("m", status: .watching)) == "Watching its threads")
    }

    @Test("it stays away while the status already says it, and a stopped or failed master has none") func quiet() {
        #expect(said(thread("m", busy: "Waiting on Phone fix"), "Waiting on the phone fix; the slow load is next.") == nil)
        #expect(said(thread("m", status: .error)) == nil)
        #expect(!MasterLiveLine.lives(on: .error) && MasterLiveLine.lives(on: .running))
        #expect(said(thread("m", status: .idle, lastEventAt: now - minute))?.hasPrefix("Idle since ") == true)
        #expect(said(thread("m", status: .idle, lastEventAt: now - 24 * 60 * minute)) == "Idle since yesterday")
    }
}

@Suite struct RunPlanPageTests {
    typealias Plan = RunPlanAnswer.Plan
    typealias Host = RunPlanAnswer.View

    private func planned(_ id: String, _ round: String, after: [String]? = nil, ran: String? = nil, holdAt: Int? = nil) -> Plan.Thread {
        Plan.Thread(id: id, round: round, title: "Plan \(id)", threadType: .implementation, after: after, holdAt: holdAt, runs: ran.map { [.init(sessionId: $0, host: "here", at: 1)] } ?? [])
    }

    private func answer(threads: [Plan.Thread], host: [Host.Thread], rounds: [Host.Round], wait: String? = nil, joined: [RunPlanAnswer.Joined]? = nil) -> RunPlanAnswer {
        RunPlanAnswer(
            plan: Plan(seq: 1, note: "Phone first", rounds: [.init(id: "r1", name: "Groundwork", begins: .landed), .init(id: "r2", name: "Screens", begins: .landed)], threads: threads),
            view: Host(state: .running, threads: host, rounds: rounds, waitLine: wait.map { .init(title: $0) }),
            joined: joined
        )
    }

    private func view(_ answer: RunPlanAnswer, _ placed: [MasterBoard.Placed]) -> RunPlanPage.View? {
        RunPlanPage.view(answer, masterHost: "env_box", markOf: RunPlanPage.marks(placed))
    }

    @Test("the round that runs leads with the board's own states, the next says when it starts, and what waits says for what") func rounds() throws {
        let read = answer(
            threads: [planned("a", "r1", ran: "sa"), planned("b", "r1", ran: "sb"), planned("c", "r1", after: ["b"]), planned("d", "r2", after: ["c"])],
            host: [.init(id: "a", state: .landed, sessionId: "sa"), .init(id: "b", state: .running, sessionId: "sb", status: .running), .init(id: "c", state: .waiting, waits: .init(after: ["b"])), .init(id: "d", state: .waiting)],
            rounds: [.init(id: "r1", state: .released, holding: []), .init(id: "r2", state: .held, holding: ["b", "c"])]
        )
        // The board knows more than the plan's host did when it answered: b asks him now.
        let plan = try #require(view(read, place([thread("sa", status: .idle), thread("sb", status: .waiting)], landed: ["sa"])))
        #expect(plan.sections.map(\.title) == ["Round 1: Groundwork", "Round 2: Screens"])
        #expect(plan.sections.map(\.phase) == [.now, .next])
        #expect(plan.sections[0].aside == "1 of 3 done")
        #expect(plan.sections[0].rows.map { $0.mark?.word } == ["Landed", "Needs you", "Waiting"])
        #expect(plan.sections[0].rows[2].notes == ["after Plan b"])
        #expect(plan.sections[0].rows.map(\.begun) == [true, true, false])
        #expect(plan.sections[1].rows[0].mark == nil)
        #expect(plan.tally == "1 of 4 done")
        #expect(plan.note == "Phone first")
        // Two hold round 2 once the other is done: they are named.
        #expect(plan.sections[1].aside == "When Plan b and Plan c land")
        #expect(plan.next == "Round 2: Screens starts when Plan b and Plan c land")
    }

    @Test("why a thread waits follows its state inside one sentence") func why() throws {
        let read = answer(
            threads: [planned("a", "r1", ran: "sa")],
            host: [.init(id: "a", state: .queued, sessionId: "sa", status: .queued)],
            rounds: [.init(id: "r1", state: .released, holding: ["a"])]
        )
        let plan = try #require(RunPlanPage.view(read, masterHost: "env_box", markOf: { _ in .init(state: .queued, word: "Queued", why: "Waiting for Offline writes") }))
        #expect(plan.sections[0].rows[0].notes == ["waiting for Offline writes"])
    }

    @Test("a plan that waits for him says so first; one with no board row says the host's word; a dropped thread is gone") func waits() throws {
        let gone = Plan.Thread(id: "x", round: "r1", title: "Dropped", threadType: .implementation, dropped: .init(at: 1), runs: [])
        let read = answer(
            threads: [planned("a", "r1", ran: "sa"), planned("d", "r2", holdAt: 5), gone],
            host: [.init(id: "a", state: .rest, sessionId: "sa", status: .idle), .init(id: "d", state: .waiting)],
            rounds: [.init(id: "r1", state: .released, holding: []), .init(id: "r2", state: .press, holding: [])],
            wait: "Round 2 waits for your word"
        )
        let plan = try #require(view(read, []))
        #expect(plan.next == "Round 2 waits for your word")
        // What is done stands last.
        #expect(plan.sections.map(\.id) == ["r2", "r1"])
        #expect(plan.sections[0].rows[0].mark?.word == "On hold")
        #expect(plan.sections[1].rows.map { $0.mark?.word } == ["Done"])
        #expect(plan.total == 2)
    }

    @Test("a thread the master started outside the plan stands in a group of its own; no plan, no page") func outside() throws {
        let read = answer(
            threads: [planned("a", "r1", ran: "sa")],
            host: [.init(id: "a", state: .running, sessionId: "sa", status: .running)],
            rounds: [.init(id: "r1", state: .released, holding: ["a"])],
            joined: [.init(sessionId: "z", host: "env_pc", title: "Hot fix", threadType: .implementation, round: nil, status: .running)]
        )
        let plan = try #require(view(read, []))
        let last = try #require(plan.sections.first { $0.id == "outside" })
        #expect(last.rows.map(\.title) == ["Hot fix"])
        #expect(last.rows[0].stands?.environmentId == "env_pc")
        #expect(view(RunPlanAnswer(plan: nil, view: nil), []) == nil)
        #expect(view(answer(threads: [], host: [], rounds: []), []) == nil)
    }
}

@Suite struct SisterAnswerTests {
    @Test("no picture is fetched and no address is a link; code stays as it is") func safe() {
        #expect(SisterAnswer.markdown("See [the notes](https://x.example/a) now", ended: true) == "See the notes (`https://x.example/a`) now")
        #expect(SisterAnswer.markdown("![shot](https://x.example/a.png)", ended: true) == "shot `https://x.example/a.png`")
        #expect(SisterAnswer.markdown("at https://x.example/b?c=1", ended: true) == "at `https://x.example/b?c=1`")
        #expect(SisterAnswer.markdown("`[a](b)`", ended: true) == "`[a](b)`")
        #expect(SisterAnswer.markdown("# Title", ended: true) == "## Title")
        #expect(SisterAnswer.markdown("Ask @thread:abcdef12 and @thread:zzzzzz99", ended: true) { $0 == "abcdef12" ? "Phone fix" : nil } == "Ask Phone fix and a thread")
    }

    @Test("a page of hers becomes words and a table; what she would have him send is left out; one still coming is not drawn") func pages() {
        let page = "Two lanes left.\n```page\n{\"title\":\"Lanes\",\"parts\":[{\"table\":{\"columns\":[\"Lane\",\"Left\"],\"rows\":[[\"Home\",3]]}},{\"facts\":[[\"Gate\",\"green\"]]}]}\n```\n```tell\nLand Home first\n```"
        let read = SisterAnswer.markdown(page, ended: true)
        #expect(read == "Two lanes left.\n## Lanes\n\n| Lane | Left |\n| --- | --- |\n| Home | 3 |\n\n- Gate: green")
        #expect(SisterAnswer.markdown("Drawing\n```page\n{\"title\"", ended: false) == "Drawing")
        #expect(SisterAnswer.markdown("```page\nnot data\n```", ended: true) == "```json\nnot data\n```")
    }
}
