import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func child(_ id: String, environmentId: String = "env_mac", title: String = "Far thread", status: String = "running", threadType: String? = "implementation", seenAt: Double? = nil, linkDown: Bool? = nil) -> BatchChild {
    BatchChild(sessionId: id, environmentId: environmentId, title: title, status: status, threadType: threadType, provider: "codex", model: "gpt-6.1-sol", seenAt: seenAt, linkDown: linkDown)
}

private func spec(_ id: String, _ kind: BatchStepKind, name: String? = nil, run: String? = nil) -> BatchStepSpec {
    BatchStepSpec(id: id, name: name ?? id.capitalized, kind: kind, run: run)
}

private var utc: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC")!
    calendar.locale = Locale(identifier: "en_US")
    return calendar
}

/// The clock's narrow space before AM, read as a plain one.
private func plain(_ text: String?) -> String? { text?.replacingOccurrences(of: "\u{202F}", with: " ") }

@Suite struct MasterBoardChildrenTests {
    @Test("the batch is the unarchived roots carrying the master's id, oldest first; a subagent is left out") func children() {
        let metas = [
            meta("b", createdAt: 20, masterId: "m"),
            meta("a", createdAt: 10, masterId: "m"),
            meta("gone", archived: true, createdAt: 5, masterId: "m"),
            meta("sub", parentId: "a", createdAt: 30, masterId: "m"),
            meta("other", createdAt: 1, masterId: "m2"),
            meta("m", isMaster: true)
        ]
        #expect(MasterBoard.children(of: "m", in: metas).map(\.id) == ["a", "b"])
    }

    @Test("a child the session list does not hold is drawn from the board's answer; the list's own meta wins") func answeredChildren() {
        let listed = [meta("a", status: .running, createdAt: 10, masterId: "m")]
        let answered = [meta("a", status: .idle, createdAt: 10, masterId: "m"), meta("b", status: .queued, createdAt: 20, masterId: "m")]
        let all = MasterBoard.metas(listed: listed, answered: answered)
        #expect(MasterBoard.children(of: "m", in: all).map(\.id) == ["a", "b"])
        #expect(all.first { $0.id == "a" }?.status == .running)
        #expect(MasterBoard.metas(listed: listed, answered: []).map(\.id) == ["a"])
    }

    @Test("a build takes its plan's row and title; the resting plan folds") func foldsAPlanAndItsBuild() {
        let plan = meta("plan", createdAt: 5, title: "Pricing survey", threadType: .planning, masterId: "m")
        let build = meta("build", createdAt: 30, title: "Implement it", threadType: .implementation, masterId: "m", planThreadId: "plan")
        let other = meta("x", createdAt: 10, title: "Live strip", threadType: .implementation, masterId: "m")
        let rows = MasterBoard.foldRows(children: [plan, other, build], all: [plan, other, build], masterId: "m")
        #expect(rows.map(\.key) == ["plan", "x"])
        #expect(rows[0].title == "Pricing survey")
        #expect(rows[0].sessionId == "build")
        #expect(rows[0].plan?.id == "plan")
        #expect(rows[0].createdAt == 5)
    }

    @Test("a plan that started two builds lends its row to the first; the later build is its own row") func twoBuildsOfOnePlan() {
        let plan = meta("plan", createdAt: 5, title: "Pricing survey", threadType: .planning, masterId: "m")
        let first = meta("b1", createdAt: 30, title: "Implement it", threadType: .implementation, masterId: "m", planThreadId: "plan")
        let second = meta("b2", createdAt: 40, title: "Implement it again", threadType: .implementation, masterId: "m", planThreadId: "plan")
        let rows = MasterBoard.foldRows(children: [plan, first, second], all: [plan, first, second], masterId: "m")
        #expect(rows.map(\.key) == ["plan", "b2"])
        #expect(rows.map(\.sessionId) == ["b1", "b2"])
        #expect(rows.map(\.title) == ["Pricing survey", "Implement it again"])
        #expect(Set(rows.map(\.id)).count == rows.count)
    }

    @Test("a planner back at work has its own row while the first build keeps its key") func resumedPlanner() {
        let plan = meta("plan", status: .running, createdAt: 1, title: "Search", threadType: .planning, masterId: "m")
        let build = meta("build", createdAt: 2, title: "Index", masterId: "m", planThreadId: "plan")
        let rows = MasterBoard.foldRows(children: [plan, build], all: [plan, build], masterId: "m")
        #expect(rows.map(\.key) == ["planner:plan", "plan"])
        #expect(rows.map(\.title) == ["Search", "Index"])
        #expect(rows.map(\.status) == [.running, .idle])
    }

    @Test("an archived plan still lends its title; a plan in another batch does not fold") func archivedAndForeignPlans() {
        let archived = meta("plan", archived: true, createdAt: 1, title: "Old plan", threadType: .planning, masterId: "m")
        let build = meta("build", createdAt: 9, title: "Build", masterId: "m", planThreadId: "plan")
        let foreignPlan = meta("p2", createdAt: 2, title: "Elsewhere", threadType: .planning, masterId: "other")
        let foreignBuild = meta("b2", createdAt: 3, title: "Own row", masterId: "m", planThreadId: "p2")
        let rows = MasterBoard.foldRows(children: [build, foreignBuild], all: [archived, build, foreignPlan, foreignBuild], masterId: "m")
        #expect(rows.map(\.key) == ["plan", "b2"])
        #expect(rows[0].title == "Old plan")
        #expect(rows[1].title == "Own row")
        #expect(rows[1].plan == nil)
    }

    @Test("a far child appends as its own row keyed by host and id") func remoteRows() {
        let local = meta("a", createdAt: 10, masterId: "m")
        let far = MasterBoard.RemoteChild(child: child("f1", seenAt: 5), meta: nil)
        let rows = MasterBoard.foldRows(children: [local], all: [local], masterId: "m", remote: [far])
        #expect(rows.map(\.key) == ["env_mac:f1", "a"])
        #expect(rows[0].environmentId == "env_mac")
        #expect(rows[0].batchKey == "env_mac:f1")
        #expect(rows[0].status == .running)
        #expect(rows[0].threadType == .implementation)
        #expect(rows[1].batchKey == "a")
    }

    @Test("remote children drop this host's entries and take the paired host's meta") func remoteChildren() {
        var state = BatchState.empty(masterId: "m")
        state = BatchState(masterId: "m", rules: state.rules, steps: state.steps, landed: [], pending: [], held: [], blocked: nil, finishedAt: nil, children: [child("l1", environmentId: "env_box"), child("f1"), child("f2")])
        let paired = meta("f1", status: .waiting, title: "Paired title")
        let remote = MasterBoard.remoteChildren(state, localHost: "env_box") { env, id in env == "env_mac" && id == "f1" ? paired : nil }
        #expect(remote.map(\.child.sessionId) == ["f1", "f2"])
        #expect(remote[0].status == .waiting)
        #expect(remote[0].title == "Paired title")
        #expect(remote[1].meta == nil)
        #expect(remote[1].title == "Far thread")
    }
}

@Suite struct MasterBoardWordsTests {
    @Test("type words and the landed clock") func words() {
        #expect(MasterBoard.typeWord(.implementation) == "Implementation")
        #expect(MasterBoard.typeWord(.planning) == "Plan")
        #expect(MasterBoard.typeWord(.projectPlan) == "Project plan")
        #expect(MasterBoard.typeWord(.orchestration) == "Orchestration")
        #expect(MasterBoard.typeWord(.research) == "Research")
        #expect(MasterBoard.typeWord(.chat) == "Chat")
        #expect(MasterBoard.typeWord(nil) == "")
        #expect(MasterBoard.typeWord(.unknown("debate")) == "")
        // 2026-10-22 07:05:00 UTC
        // The app's one clock time, never a hand-padded "07:05".
        #expect(plain(MasterBoard.clockTime(1_792_652_700_000, calendar: utc)) == "7:05 AM")
        #expect(plain(MasterBoard.clockTime(1_792_652_700_000 + 13 * 3_600_000, calendar: utc)) == "8:05 PM")
    }

    @Test("the what line follows the status") func whatLine() {
        let question = Fleet.Line("Has a question", tone: .warning, detail: "scope?")
        let blank = Fleet.Line("", tone: .muted)
        #expect(MasterBoard.whatLine(status: .waiting, activity: nil, updatedAt: 0, line: question, landed: false) == MasterBoard.WhatLine(text: "Has a question", tone: .warning, detail: "scope?"))
        #expect(MasterBoard.whatLine(status: .waiting, activity: nil, updatedAt: 0, line: blank, landed: false) == nil)
        #expect(MasterBoard.whatLine(status: .paused, activity: "x", updatedAt: 0, line: blank, landed: false)?.text == "Paused")
        #expect(MasterBoard.whatLine(status: .queued, activity: " Queued · waiting for Live strip ", updatedAt: 0, line: blank, landed: false)?.text == "Waiting for Live strip")
        #expect(MasterBoard.whatLine(status: .running, activity: nil, updatedAt: 0, line: Fleet.Line("Read: Strip.swift", tone: .muted), landed: false)?.text == "Read: Strip.swift")
        #expect(MasterBoard.whatLine(status: .stopped, activity: nil, updatedAt: 0, line: blank, landed: false)?.text == "Stopped")
        #expect(plain(MasterBoard.whatLine(status: .idle, activity: nil, updatedAt: 1_792_652_700_000, line: blank, landed: true, calendar: utc)?.text) == "Landed 7:05 AM")
        #expect(MasterBoard.whatLine(status: .idle, activity: nil, updatedAt: 0, line: blank, landed: false) == nil)
    }

    @Test("the what line takes the host's statusDetail first, an older host's activity past its lead after") func whatLineStatusDetail() {
        let blank = Fleet.Line("", tone: .muted)
        #expect(MasterBoard.whatLine(status: .queued, activity: "Queued  waiting for memory", statusDetail: "Waiting for memory", updatedAt: 0, line: blank, landed: false) == MasterBoard.WhatLine(text: "Waiting for memory", tone: .muted))
        #expect(MasterBoard.whatLine(status: .queued, activity: "Queued  waiting for memory", updatedAt: 0, line: blank, landed: false)?.text == "Waiting for memory")
        #expect(MasterBoard.whatLine(status: .queued, activity: "Queued: 3rd in line", updatedAt: 0, line: blank, landed: false)?.text == "3rd in line")
        #expect(MasterBoard.whatLine(status: .watching, activity: "Blocked: A errored", statusDetail: "Blocked, A errored", updatedAt: 0, line: blank, landed: false) == MasterBoard.WhatLine(text: "Blocked, A errored", tone: .muted))
        #expect(MasterBoard.whatLine(status: .watching, activity: "Waiting on 3 subagents", updatedAt: 0, line: blank, landed: false) == MasterBoard.WhatLine(text: "Waiting on", tone: .muted, detail: "3 subagents", lead: true))
        #expect(MasterBoard.whatLine(status: .running, activity: "Thinking", statusDetail: "Editing Rail.tsx", updatedAt: 0, line: blank, landed: false)?.text == "Editing Rail.tsx")
        #expect(MasterBoard.WhatLine(text: "Waiting on", tone: .muted, detail: "3 subagents", lead: true).line == Fleet.Line("Waiting on", tone: .muted, detail: "3 subagents", lead: true))
    }

    @Test("a watching agent's what line is the host's busy line, its lead as the text, never Watching") func whatLineBusy() {
        let blank = Fleet.Line("", tone: .muted)
        let busy = SessionMeta.BusyWith(line: "Running the whole suite", since: 1)
        #expect(MasterBoard.whatLine(status: .watching, activity: "Waiting on 3 subagents", statusDetail: "3 subagents", busyWith: busy, updatedAt: 0, line: blank, landed: false) == MasterBoard.WhatLine(text: "Running", tone: .muted, detail: "the whole suite", lead: true))
        #expect(MasterBoard.whatLine(status: .watching, activity: nil, busyWith: .init(line: "Blocked, A errored"), updatedAt: 0, line: blank, landed: false) == MasterBoard.WhatLine(text: "Blocked, A errored", tone: .muted))
        #expect(MasterBoard.whatLine(status: .watching, activity: nil, updatedAt: 0, line: blank, landed: false) == MasterBoard.WhatLine(text: "Waiting on", tone: .muted, detail: "background work", lead: true))
        #expect(MasterBoard.whatLine(status: .running, activity: nil, busyWith: busy, updatedAt: 0, line: Fleet.Line("Read: Strip.swift", tone: .muted), landed: false)?.text == "Read: Strip.swift", "only a watching agent says it")
    }

    @Test("the rules read as one sentence") func rulesSentence() {
        let land = spec("land", .land)
        #expect(MasterBoard.rulesSentence(BatchRules(land: .asTheyFinish, steps: [land, spec("gate", .gate), spec("release", .release), spec("deploy", .deploy, name: "Deploy to the box")], then: .notify)) == "Branches land as they finish, then Gate, Release and Deploy to the box. Then you are notified.")
        #expect(MasterBoard.rulesSentence(BatchRules(land: .allAtOnce, steps: [land, spec("gate", .gate)], then: .notify)) == "Branches land together once every thread is done, then Gate. Then you are notified.")
        #expect(MasterBoard.rulesSentence(BatchRules(land: .asTheyFinish, steps: [], then: .archiveChildren)) == "The branches are left unmerged, nothing runs after. Then the threads are archived.")
        #expect(MasterBoard.rulesSentence(BatchRules(land: .asTheyFinish, steps: [land, spec("smoke", .shell, name: "  "), spec("gate", .gate)], then: .notify)) == "Branches land as they finish, then smoke and Gate. Then you are notified.")
    }

    @Test("the empty batch is the default rules with three pending steps") func emptyBatch() {
        let empty = BatchState.empty(masterId: "m")
        #expect(empty.rules.steps.map(\.id) == ["land", "gate", "release"])
        #expect(empty.steps.map(\.status) == [.pending, .pending, .pending])
        #expect(empty.landed.isEmpty && empty.blocked == nil)
    }
}

@Suite struct MasterBoardAgentsTests {
    @Test("a row takes its whole tree by the parentId chain, archived agents left out, their own children kept") func nestedAndArchived() {
        let metas = [
            meta("c", createdAt: 1, masterId: "m"),
            meta("a1", parentId: "c", status: .running, createdAt: 2, title: "Rail rows", activity: "Editing Rail.tsx", agentType: .implementer),
            meta("a11", parentId: "a1", status: .waiting, createdAt: 3, title: "Tests", activity: "Bash", agentType: .reviewer),
            meta("a111", parentId: "a11", status: .error, createdAt: 4),
            meta("a2", parentId: "c", status: .idle),
            meta("gone", parentId: "c", status: .running, archived: true),
            meta("kept", parentId: "gone", status: .done),
            meta("x", parentId: "other", status: .running)
        ]
        let index = Dictionary(grouping: metas.filter { $0.parentId != nil }, by: { $0.parentId ?? "" })
        #expect(Set(MasterBoard.subtree(of: "c", index: index).map(\.id)) == ["a1", "a11", "a111", "a2", "kept"])
        let agents = MasterBoard.rowAgents(MasterBoard.subtree(of: "c", index: index))
        // The person's first: waiting, failed, working.
        #expect(agents?.lines.map(\.id) == ["a11", "a111", "a1"])
        #expect(agents?.lines.map(\.what) == [
            MasterBoard.WhatLine(text: "Needs you", tone: .warning, detail: "Bash"),
            MasterBoard.WhatLine(text: "Failed", tone: .danger),
            MasterBoard.WhatLine(text: "Editing Rail.tsx", tone: .muted)
        ])
        #expect(agents?.lines.first?.agentType == .reviewer)
        #expect(agents?.lines.last?.title == "Rail rows")
        #expect(agents?.tail == "2 done")
    }

    @Test("settled agents alone show nothing; past the cap the rest are counted") func capAndSettled() {
        #expect(MasterBoard.rowAgents([]) == nil)
        #expect(MasterBoard.rowAgents([meta("a", status: .done), meta("b", status: .idle), meta("s", status: .stopped)]) == nil)
        let five = (1...5).map { meta("w\($0)", status: $0 == 5 ? .waiting : .running, createdAt: $0) }
        let agents = MasterBoard.rowAgents(five + [meta("d", status: .done)])
        #expect(agents?.lines.map(\.id) == ["w5", "w1", "w2"])
        #expect(agents?.more == 2)
        #expect(agents?.moreWaiting == 0)
        #expect(agents?.tail == "2 more, 1 done")
        #expect(MasterBoard.rowAgents([meta("p", status: .paused)])?.lines.first?.what == MasterBoard.WhatLine(text: "Paused", tone: .muted))
        #expect(MasterBoard.rowAgents([meta("p", status: .running)])?.tail == nil)
    }

    @Test("a far child lists from its own host's sessions and names that host; a row with none is absent") func farHost() {
        let local = meta("c", createdAt: 1, masterId: "m")
        let lonely = meta("d", createdAt: 2, masterId: "m")
        let far = MasterBoard.RemoteChild(child: child("f1", environmentId: "env_box", seenAt: 3), meta: nil)
        let rows = MasterBoard.foldRows(children: [local, lonely], all: [local, lonely], masterId: "m", remote: [far])
        let here = [local, lonely, meta("a", parentId: "c", status: .running), meta("f1-clash", parentId: "f1", status: .running)]
        let box = [meta("b1", parentId: "f1", status: .waiting), meta("b11", parentId: "b1", status: .running)]
        let lines = MasterBoard.rowAgentLines(rows) { $0 == "env_box" ? box : here }
        #expect(lines["c"]?.lines.map(\.id) == ["a"])
        #expect(lines["c"]?.lines.first?.environmentId == nil)
        #expect(lines["d"] == nil)
        #expect(lines["env_box:f1"]?.lines.map(\.id) == ["b1", "b11"])
        #expect(lines["env_box:f1"]?.lines.first?.environmentId == "env_box")
    }
}
