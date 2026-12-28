import Foundation
import TempCodeContract
import Testing
@testable import TempCodeClient

private func meta(_ id: String, _ status: SessionStatus, parentId: String? = nil, archived: Bool = false, failure: Failure? = nil, agentAsks: Bool? = nil, serverAsks: Bool? = nil, isMaster: Bool? = nil, masterId: String? = nil, cleared: SessionMeta.ClearedNeed? = nil, at: Int = 100) -> SessionMeta {
    SessionMeta(id: id, parentId: parentId, projectId: nil, workspaceId: nil, threadType: .chat, planPath: nil, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: id, cwd: "/repo", status: status, pinned: false, archived: archived, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, failure: failure, agentAsks: agentAsks, serverAsks: serverAsks, isMaster: isMaster, masterId: masterId, clearedNeed: cleared, createdAt: 1, updatedAt: at)
}

private func master(_ id: String = "m1", status: String = "watching", needs: [NeedsYou] = [], step: MasterBrief.FailedStep? = nil, threads: [MasterBrief.Thread] = [], landed: MasterBrief.Landed? = nil) -> HeldMaster {
    HeldMaster(MasterBrief(id: id, title: "Phone work", asks: nil, status: status, line: nil, lineAt: nil, needs: needs, failedStep: step, threads: threads, failure: nil, updatedAt: 90, readAt: nil, parent: nil, blocked: nil, landed: landed), seen: .init())
}

private func held(_ n: Int, session: String? = "t1", state: OutboxItem.State = .held, host: String = "box") -> OutboxModel.Entry {
    .init(environmentId: host, item: OutboxItem(ref: .host(.init(id: "h\(n)")), kind: .teamsPost, workspaceId: "w1", sessionId: session, sector: "club", summary: "Post \(n)", verb: "Post", account: nil, state: state, payload: nil, createdAt: n, decidedBy: nil, decidedAt: nil, n: n, why: .pillar, grantId: nil, error: nil, result: nil, routineRunId: nil, updatedAt: n))
}

@Suite struct NeedsListTests {
    private func ids(_ sessions: [SessionMeta], masters: [HeldMaster] = [], held: [OutboxModel.Entry] = []) -> [String] {
        NeedsList.rows([.init(id: "box", sessions: sessions, masters: masters)], held: held, now: 1_000).map(\.id)
    }

    @Test func `a question, a failure and a stop each have a row, newest first, over every computer`() {
        let rows = NeedsList.rows([
            .init(id: "box", sessions: [meta("asks", .waiting, at: 10), meta("works", .running, at: 90), meta("done", .idle, at: 95)]),
            .init(id: "mac", sessions: [meta("failed", .error, at: 30), meta("stopped", .stopped, at: 20)])
        ], now: 1_000)
        #expect(rows.map(\.id) == ["thread:mac:failed", "thread:mac:stopped", "thread:box:asks"])
        #expect(rows.map(\.failed) == [true, false, false])
    }

    @Test func `an archived thread, an agent's failure and a cleared need are not his to answer`() {
        #expect(ids([
            meta("archived", .waiting, archived: true),
            meta("agent", .error, parentId: "root"),
            meta("cleared", .error, cleared: .init(at: 1, own: .error))
        ]) == [])
    }

    @Test func `a clearing holds only for the state it was made in`() {
        #expect(ids([meta("t1", .waiting, cleared: .init(at: 1, own: .error))]) == ["thread:box:t1"])
    }

    @Test func `an asking agent has the one row, and its parent speaks only when the phone lacks it`() {
        #expect(ids([meta("root", .running, agentAsks: true), meta("agent", .waiting, parentId: "root")]) == ["thread:box:agent"])
        #expect(ids([meta("root", .running, agentAsks: true)]) == ["thread:box:root"])
    }

    @Test func `a thread whose batch has finished no longer fails at him`() {
        let failed = meta("t1", .error, masterId: "m1", at: 50)
        #expect(ids([failed], masters: [master()]) == ["thread:box:t1"])
        #expect(ids([failed], masters: [master(landed: .init(titles: [], count: 1, at: 60))]) == [])
        let landed = NeedsList.Host(id: "box", sessions: [failed], landed: ["m1": ["t1": 60]])
        #expect(NeedsList.rows([landed], now: 1_000).isEmpty)
    }

    @Test func `a master's items and failed step are rows of their own, and its threads are said once`() {
        let raised = master(needs: [.init(id: "n1", title: "Choose a name", at: 40)], step: .init(name: "gate", at: 30), threads: [
            .init(id: "t1", title: "Here", status: "waiting", host: "box"),
            .init(id: "far", title: "Elsewhere", status: "waiting", host: "mini")
        ])
        #expect(ids([meta("t1", .waiting, masterId: "m1", at: 20)], masters: [raised]) == ["far:mini:far", "item:box:m1:n1", "step:box:m1:gate", "thread:box:t1"])
    }

    @Test func `what the Outbox holds is one row a thread, less what he cleared`() {
        #expect(ids([meta("t1", .idle)], held: [held(1), held(2), held(3, session: nil), held(4, state: .sent)]) == ["held:box:host:h3", "held:box:t1"])
        #expect(ids([meta("t1", .idle, cleared: .init(at: 1, sends: ["host:h1"]))], held: [held(1)]) == [])
    }

    @Test func `Clear names what he saw, and an act on a server has none`() throws {
        let rows = NeedsList.rows([.init(id: "box", sessions: [meta("t1", .waiting, at: 9), meta("s1", .idle, serverAsks: true, at: 8)])], held: [held(1), held(2)], now: 1_000)
        let items = rows.map { NeedsList.clear($0) }
        #expect(items[0] == [.init(sessionId: "t1", own: .waiting)])
        #expect(items[1] == nil)
        #expect(!NeedsList.clears(rows[1]))
        #expect(items[2] == [.init(sessionId: "t1", sends: ["host:h2", "host:h1"])])
    }

    @Test func `a limit stands here only while he can press something about it`() {
        func line(_ key: String, resume: [String] = [], fallback: [String] = [], needsHim: Bool = true) -> LimitStrip.Line {
            .init(key: key, provider: .claude, name: key, title: key, detail: "", resetsAt: nil, about: false, accounts: [], ids: ["t1"], resume: resume, fallback: fallback, needsHim: needsHim)
        }
        let rows = NeedsList.rows([], limits: [line("back", resume: ["t1"]), line("other", fallback: ["t1"]), line("out"), line("itself", resume: ["t1"], needsHim: false)], now: 1_000)
        #expect(rows.map(\.id) == ["limit:back", "limit:other"])
    }

    @Test func `new rows come together once their questions are read, and a standing one stays`() {
        let all = NeedsList.rows([.init(id: "box", sessions: [meta("a", .waiting, at: 3), meta("b", .error, at: 2), meta("c", .waiting, at: 1)])], now: 1_000)
        func shown(before: [NeedsList.Row], unread: Set<String>) -> [String?] { NeedsList.shown(all, before: before, unread: unread).map(\.sessionId) }
        #expect(shown(before: [], unread: ["thread:box:c"]) == [])
        #expect(shown(before: [], unread: []) == ["a", "b", "c"])
        #expect(shown(before: [all[1]], unread: ["thread:box:a"]) == ["b"])
        #expect(shown(before: all, unread: ["thread:box:a"]) == ["a", "b", "c"], "its next question changes the row in place")
    }

    // MARK: - the ask

    private func row(_ seq: Int, _ event: AgentEvent) -> EventRow { EventRow(sessionId: "t1", seq: seq, ts: seq, event: event) }

    @Test func `the ask is the newest one not yet answered`() {
        let first = ApprovalRequestEvent(requestId: "a", toolName: "Bash", input: .object(["command": .string("ls")]))
        let second = QuestionRequestEvent(requestId: "q", questions: [.init(question: "Which\none?", options: [])])
        #expect(NeedAsk.of([row(1, .approvalRequest(first)), row(2, .questionRequest(second))])?.words == "Which one?")
        #expect(NeedAsk.of([row(1, .approvalRequest(first)), row(2, .questionRequest(second)), row(3, .questionResolved(.init(requestId: "q", answers: [])))])?.seq == 1)
        #expect(NeedAsk.of([]) == nil)
    }

    @Test func `Allow stands on the row only where the row shows all of it`() {
        func ask(_ tool: String, _ input: [String: JSONValue]) -> NeedAsk { .approval(.init(requestId: "a", toolName: tool, input: .object(input)), seq: 1, ts: 1) }
        #expect(ask("Bash", ["command": .string("bun test")]).decidesInRow)
        #expect(!ask("Bash", ["command": .string(String(repeating: "x", count: 201))]).decidesInRow)
        #expect(!ask("Bash", ["command": .string("a\nb\nc\nd\ne")]).decidesInRow)
        #expect(!ask("Write", ["file_path": .string("/a"), "content": .string("b")]).decidesInRow)
        #expect(!ask("Other", ["odd": .string("b")]).decidesInRow)
    }
}
