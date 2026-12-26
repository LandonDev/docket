import Foundation
import TempCodeContract
import Testing
@testable import TempCodeClient

@Suite struct NoticeKeepTests {
    private func meta(_ id: String, _ status: SessionStatus, parentId: String? = nil, archived: Bool = false, serverAsks: Bool? = nil, isMaster: Bool? = nil, cleared: SessionMeta.ClearedNeed? = nil, readAt: Int? = nil, at: Int = 200) -> SessionMeta {
        var meta = SessionMeta(id: id, parentId: parentId, projectId: nil, workspaceId: nil, threadType: .chat, planPath: nil, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: id, cwd: "/repo", status: status, pinned: false, archived: archived, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, serverAsks: serverAsks, isMaster: isMaster, clearedNeed: cleared, createdAt: 1, updatedAt: at)
        meta.readAt = readAt
        return meta
    }

    private func notice(_ event: String, kind: String? = nil, extra: [String: Any] = [:], body: String = "Which one?") -> Notice {
        var tc: [String: Any] = ["event": event, "environmentId": "box", "threadId": "t1", "ts": 100]
        if let kind { tc["kind"] = kind }
        return Notice(userInfo: ["aps": ["alert": ["title": "T", "body": body]], "tc": tc.merging(extra) { $1 }])!
    }

    private func over(_ notice: Notice, _ threads: [SessionMeta], fresh: Bool = true, held: Set<String>? = nil, needs: [String: Set<String>]? = nil, needsReadAt: Int = 0) -> Bool {
        NoticeKeep.over(notice, .init(fresh: fresh, threads: threads, held: held, needs: needs, needsReadAt: needsReadAt))
    }

    @Test func `a prompt met on another device takes its notice with it`() {
        let asked = notice("needs_you", kind: "question")
        #expect(!over(asked, [meta("t1", .waiting)]))
        #expect(over(asked, [meta("t1", .running)]))
        #expect(!over(asked, [meta("t1", .running)], fresh: false), "a list from the cache judges nothing")
        #expect(!over(asked, [meta("t1", .running, at: 90)]), "the phone's copy is from before the notice")
        #expect(!over(asked, []), "a thread it does not hold")
        #expect(!over(asked, [meta("t1", .running), meta("a", .waiting, parentId: "t1")]), "an agent under it asks")
    }

    @Test func `an archived thread's notice and one he cleared since go`() {
        let asked = notice("needs_you", kind: "question")
        #expect(over(asked, [meta("t1", .waiting, archived: true)]))
        #expect(over(asked, [meta("t1", .waiting, cleared: .init(at: 150, own: .waiting))]))
        #expect(!over(asked, [meta("t1", .waiting, cleared: .init(at: 50, own: .waiting))]), "it asked again after he cleared")
    }

    @Test func `a finish goes once read, a failure once read or running again`() {
        #expect(!over(notice("finished"), [meta("t1", .idle, readAt: 90)]))
        #expect(over(notice("finished"), [meta("t1", .idle, readAt: 120)]))
        #expect(!over(notice("failed"), [meta("t1", .error)]))
        #expect(over(notice("failed"), [meta("t1", .running)]))
        #expect(over(notice("stuck"), [meta("t1", .idle)]))
        #expect(!over(notice("stuck"), [meta("t1", .running)]))
    }

    @Test func `a held act's notice stays while the act does`() {
        let held = notice("needs_you", extra: ["held": ["by": "host", "id": "h1"]])
        let key = held.target.heldKey
        #expect(key != nil)
        #expect(!over(held, [meta("t1", .idle)], held: [key ?? ""]))
        #expect(over(held, [meta("t1", .idle)], held: []))
        #expect(!over(held, [meta("t1", .idle)]), "the Outbox has not answered")
    }

    @Test func `a master's item goes when its list, read since, has let it go`() {
        let raised = notice("needs_you", kind: "waiting", extra: ["need": "n1"])
        let master = meta("t1", .running, isMaster: true)
        #expect(!over(raised, [master], needs: ["t1": ["n1"]], needsReadAt: 200))
        #expect(over(raised, [master], needs: ["t1": ["n2"]], needsReadAt: 200))
        #expect(over(raised, [master], needs: [:], needsReadAt: 200))
        #expect(!over(raised, [master], needs: [:], needsReadAt: 50), "read before the notice came")
    }

    @Test func `a server act's notice goes with its wait`() {
        let ask = notice("needs_you", extra: ["serverAsk": "w1"])
        #expect(!over(ask, [meta("t1", .running, serverAsks: true)]))
        #expect(over(ask, [meta("t1", .running)]))
    }

    private func question(_ text: String, options: [String] = ["Blue", "Green"], count: Int = 1) -> QuestionRequestEvent {
        let one: [String: Any] = ["question": text, "header": "Pick", "options": options.map { ["label": $0, "description": ""] }, "multiSelect": false]
        let json: [String: Any] = ["type": "question-request", "requestId": "q1", "questions": Array(repeating: one, count: count)]
        return try! JSONDecoder().decode(QuestionRequestEvent.self, from: JSONSerialization.data(withJSONObject: json))
    }

    @Test func `words under a question are the option they name, else his own`() {
        #expect(NoticeKeep.answer(" blue ", to: question("Which?")) == [["Blue"]])
        #expect(NoticeKeep.answer("Neither of them", to: question("Which?")) == [["Neither of them"]])
        #expect(NoticeKeep.answer("  ", to: question("Which?")) == nil)
        #expect(NoticeKeep.answer("Blue", to: question("Which?", count: 2)) == nil)
    }

    @Test func `an answer goes only to the question the notice asked`() {
        let long = String(repeating: "a", count: 260)
        #expect(NoticeKeep.asks(.question(question("Which one?"), seq: 1, ts: 1), body: "Which one?") != nil)
        #expect(NoticeKeep.asks(.question(question("Another?"), seq: 1, ts: 1), body: "Which one?") == nil)
        #expect(NoticeKeep.asks(.question(question(long), seq: 1, ts: 1), body: String(long.prefix(199)) + "…") != nil)
        #expect(NoticeKeep.asks(nil, body: "Which one?") == nil)
    }

    @Test func `the phone names the buttons a question and a held act need`() {
        #expect(NoticeCategory.of(["event": "needs_you", "kind": "question"]) == PushCategories.question.id)
        #expect(NoticeCategory.of(["event": "needs_you", "held": ["by": "host", "id": "h1"]]) == PushCategories.held.id)
        #expect(NoticeCategory.of(["event": "needs_you", "kind": "waiting"]) == nil)
        #expect(NoticeCategory.of(["event": "finished"]) == nil)
        #expect(PushCategories.question.actions.map(\.option) == [.text])
        #expect(PushCategories.held.actions.map(\.option) == [.opensApp])
    }

    @Test func `a thread that finished takes its old question away, never a held act`() {
        func tc(_ event: String, _ kind: String, ts: Int, thread: String = "t1") -> [AnyHashable: Any] {
            ["event": event, "kind": kind, "environmentId": "box", "threadId": thread, "ts": ts]
        }
        let done = tc("finished", "finished", ts: 200)
        #expect(NoticeCategory.met(tc("needs_you", "question", ts: 100), by: done))
        #expect(NoticeCategory.met(tc("stuck", "stuck", ts: 100), by: done))
        #expect(!NoticeCategory.met(tc("needs_you", "waiting", ts: 100), by: done), "a held act or a master's item")
        #expect(!NoticeCategory.met(tc("needs_you", "question", ts: 300), by: done))
        #expect(!NoticeCategory.met(tc("needs_you", "question", ts: 100, thread: "t2"), by: done))
        #expect(!NoticeCategory.met(tc("needs_you", "question", ts: 100), by: tc("finished", "batch", ts: 200)))
    }
}
