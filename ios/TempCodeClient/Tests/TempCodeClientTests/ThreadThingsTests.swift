import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private let now = 1_800_000_000_000.0
private let minute = 60_000.0

/// A thing as the host sends it: the JSON of `running.get`, with the parts a case names.
private func thing(_ id: String = "t1", kind: String = "command", name: String = "Typecheck", detail: String = "{}", since: Double = now - 3 * minute, state: String = "running", processes: Int = 1, more: String = "") throws -> RunningThing {
    try JSONDecoder().decode(RunningThing.self, from: Data(#"""
    {"id":"\#(id)","kind":"\#(kind)","name":"\#(name)","detail":\#(detail),"threadId":"s1","rootId":"s1","threadTitle":"Kiln log","threadState":"running",
     "state":"\#(state)","since":\#(Int(since)),"cpu":0.5,"memory":1000,"processes":\#(processes),"tail":true,"stop":true,"taskId":"task-\#(id)"\#(more)}
    """#.utf8))
}

@Suite struct RunningWordsTests {
    @Test func `the age is said in one unit`() {
        #expect(RunningWords.up(since: now - 20_000, now: now) == "<1m")
        #expect(RunningWords.up(since: now - 42 * minute, now: now) == "42m")
        #expect(RunningWords.up(since: now - 180 * minute, now: now) == "3h")
        #expect(RunningWords.up(since: now - 3_000 * minute, now: now) == "2d")
    }

    @Test func `the detail line is made of the parts and never repeats the name`() throws {
        #expect(RunningWords.detail(try thing(kind: "server", name: "Vite dev server", detail: #"{"port":5173,"head":"bun run dev"}"#, since: now - 42 * minute), now: now) == "localhost:5173, 42m")
        #expect(RunningWords.detail(try thing(name: "Build", detail: #"{"head":"bun run build"}"#), now: now) == "bun run build, 3m")
        #expect(RunningWords.detail(try thing(name: "bun run build", detail: #"{"head":"bun run build"}"#), now: now) == "3m")
        #expect(RunningWords.detail(try thing(kind: "browser", name: "Browser", detail: #"{"pages":2}"#, since: now - 12 * minute), now: now) == "2 pages, 12m")
        #expect(RunningWords.detail(try thing(name: "Wait", more: #","said":"Wait for the gate to finish""#), now: now) == "Wait for the gate to finish, 3m")
        #expect(RunningWords.detail(try thing(name: "Wait", more: #","said":"Wait for the gate to finish","callSure":false"#), now: now) == "3m")
    }

    @Test func `an ended thing says when, then why`() throws {
        func ended(_ body: String) throws -> String {
            RunningWords.ended(try thing(state: "ended", more: #","ended":{"at":\#(Int(now - 2 * minute)),\#(body)}"#), now: now)
        }
        #expect(try ended(#""how":"failed","bad":true,"reason":{"kind":"port-taken","port":5173,"heldBy":{"name":"Vite dev server","threadId":"t2","threadTitle":"Lodge booking"}}"#)
            == "Ended 2m ago: port 5173 is taken by Vite dev server in Lodge booking")
        #expect(try ended(#""how":"swept","bad":true,"reason":{"kind":"lost-parent"}"#) == "Swept 2m ago: it lost its parent")
        #expect(try ended(#""how":"failed","bad":true,"reason":{"kind":"out-of-memory"}"#) == "Ended 2m ago: ran out of memory")
        #expect(try ended(#""how":"failed","bad":true"#) == "Failed 2m ago")
        #expect(RunningWords.ended(try thing(), now: now) == "")
    }

    @Test func `a Stop asks with the thing, the computer and what ends`() throws {
        let one = RunningWords.stopAsk(try thing(name: "Build", detail: #"{"head":"bun run build"}"#), host: "Studio", now: now)
        #expect(one.title == "Stop Build on Studio?")
        #expect(one.body == "bun run build, 3m. Its process ends now.")
        #expect(RunningWords.stopAsk(try thing(processes: 4), host: "Studio", now: now).body == "3m. Its 4 processes end now.")
    }
}

@Suite struct ThreadRunTests {
    @Test func `the agent app and a thing that ended well have no row; a bad end keeps one with no Stop`() throws {
        let rows = ThreadRun.rows([
            try thing("a", kind: "agent", name: "Agent app"),
            try thing("b", kind: "server", name: "Vite dev server", detail: #"{"port":5173}"#),
            try thing("c", state: "ended", more: #","ended":{"at":\#(Int(now)),"how":"finished","bad":false}"#),
            try thing("d", state: "ended", more: #","ended":{"at":\#(Int(now)),"how":"failed","bad":true}"#),
        ], host: "Studio", now: now)
        #expect(rows.map(\.id) == ["b", "d"])
        #expect(rows[0].stop == .thing("b"))
        #expect(rows[0].output == "task-b")
        #expect(rows[0].bad == false)
        #expect(rows[1].stop == nil)
        #expect(rows[1].bad)
        #expect(rows[1].under == "Failed just now")
    }

    @Test func `a thing already stopping is not stopped twice`() throws {
        let row = try #require(ThreadRun.rows([try thing(state: "stopping")], host: "Studio", now: now).first)
        #expect(row.stop == nil)
        #expect(row.under == "Stopping")
    }

    @Test func `a host with no book gives its background tasks, the subagents aside`() throws {
        let background = try JSONDecoder().decode(SessionMeta.Background.self, from: Data(#"""
        {"count":2,"tasks":[{"id":"x","label":"Run the dev server","kind":"command","startedAt":\#(Int(now - 5 * minute))},{"id":"y","label":"Read the tests","kind":"agent","startedAt":\#(Int(now))}]}
        """#.utf8))
        let rows = ThreadRun.rows(background: background, threadId: "s1", host: "Studio", now: now)
        #expect(rows.map(\.name) == ["Run the dev server"])
        #expect(rows.first?.stop == .task("x"))
        #expect(rows.first?.under == "5m")
        #expect(ThreadRun.rows(background: nil, threadId: "s1", host: "Studio", now: now).isEmpty)
    }
}

@Suite struct ThreadPlaceTests {
    @Test func `a plain chat's sheet holds its notes alone, and each other row comes with its thing`() {
        #expect(ThreadPlace.shown(.init()) == [.notes])
        #expect(ThreadPlace.shown(.init(agents: 2, changedFiles: 3, reviewed: true, results: 1, resources: 4)) == [.agents, .changes, .review, .results, .notes, .resources])
    }

    @Test func `an implementation thread's board has its changes already`() {
        #expect(ThreadPlace.shown(.init(changedFiles: 3, boardListsChanges: true)) == [.notes])
    }

    @Test func `a subagent has its agents and changes, and none of the root's`() {
        #expect(ThreadPlace.shown(.init(root: false, agents: 1, changedFiles: 1, reviewed: true, results: 1, resources: 1)) == [.agents, .changes])
    }
}

@Suite struct ChangesUndoTests {
    @Test func `Undo asks by the file's name, and by count for more`() {
        #expect(ChangesUndo.ask(names: ["kiln.ts"], left: 0).title == "Undo kiln.ts?")
        let many = ChangesUndo.ask(names: ["a", "b", "c"], left: 2)
        #expect(many.title == "Undo 3 files?")
        #expect(many.body == "They go back to before this thread changed them. 2 more files it changed stay as they are, since your own work may be in them.")
    }

    @Test func `what was undone is said with what stayed`() {
        #expect(ChangesUndo.done(asked: 3, left: 0, kept: false) == "Undone")
        #expect(ChangesUndo.done(asked: 3, left: 0, kept: true) == "Undone. The files as they were are kept for 30 days.")
        #expect(ChangesUndo.done(asked: 3, left: 1, kept: false) == "Undone. 1 file changed just now and stays as it is.")
        #expect(ChangesUndo.done(asked: 1, left: 1, kept: false) == "Nothing undone: the file changed just now")
    }
}

/// A review as `reviews.view` answers it.
private func review(state: String = "reading", round: Int = 1, verdict: String = "null", findings: String = "null", seats: String = "[]", rounds: String = "[]", more: String = "") throws -> ReviewStory.Review {
    try JSONDecoder().decode(ReviewStory.Review.self, from: Data(#"""
    {"id":"r","sessionId":"s1","source":"rounds","recipe":"council","by":"thread","state":"\#(state)","round":\#(round),"seats":\#(seats),"verdict":\#(verdict),"findings":\#(findings),"since":0,"rounds":\#(rounds)\#(more)}
    """#.utf8))
}

@Suite struct ReviewStoryTests {
    private let clock: (Int) -> String = { _ in "6:10 PM" }

    @Test func `where a review stands`() throws {
        #expect(ReviewStory.stands(try review(round: 2), clock: clock) == "Round 2, reading")
        #expect(ReviewStory.stands(try review(state: "fixing", verdict: #""not-yet""#, findings: "1"), clock: clock) == "Round 1 said not yet, fixing 1 finding")
        #expect(ReviewStory.stands(try review(state: "waiting", round: 2, more: #","waitsOn":"master""#), clock: clock) == "Round 2, waiting for its master")
        #expect(ReviewStory.stands(try review(state: "waiting", round: 2, more: #","waitsOn":"limit","until":1"#), clock: clock) == "Round 2, held by a limit until 6:10 PM")
        #expect(ReviewStory.stands(try review(state: "passed", round: 2), clock: clock) == "Passed in 2 rounds")
        #expect(ReviewStory.stands(try review(state: "ended", round: 3), clock: clock) == "Ended after 3 rounds, no pass heard")
    }

    @Test func `a figure stands only where a score was heard, and alike names are numbered`() throws {
        let seats = ReviewStory.seats(try review(seats: #"[{"label":"Opus","state":"scored","score":8.5,"passAt":9},{"label":"Opus","state":"unheard"},{"label":"Astra","state":"reading","beganAt":0},{"label":"Gemini","state":"skipped","why":"limited","until":1}]"#), now: 12 * 60_000, clock: clock)
        #expect(seats.map(\.name) == ["Opus 1", "Opus 2", "Astra", "Gemini"])
        #expect(seats.map(\.figure) == ["8.5", nil, nil, nil])
        #expect(seats.map(\.under) == ["needs 9", "No score heard", "Reading 12 min", "Limited until 6:10 PM"])
        #expect(seats[0].spoken == "Opus 1, 8.5, needs 9")
    }

    @Test func `the rounds before the head's are listed newest first`() throws {
        func round(_ n: Int, _ verdict: String) -> String {
            #"{"n":\#(n),"by":"master","recipe":"council","beganAt":0,"readEndedAt":1,"fixedAt":2,"readMs":1,"fixMs":600000,"verdict":"\#(verdict)","seats":[{"label":"Opus","state":"scored","score":6},{"label":"Astra","state":"failed"}],"findings":3}"#
        }
        let whole = try review(state: "passed", round: 3, rounds: "[\(round(1, "not-yet")),\(round(2, "not-yet")),\(round(3, "pass"))]")
        #expect(ReviewStory.shown(whole)?.n == 3)
        let earlier = ReviewStory.earlier(whole)
        #expect(earlier.map(\.n) == [2, 1])
        #expect(ReviewStory.said(earlier[0]) == "Not yet. Opus 6, Astra gave no answer")
        #expect(ReviewStory.kind(earlier[0]) == "Council by its master, then 10 min of fixes")
    }
}

@Suite struct ThreadNeedTests {
    private func send(_ id: String, kind: OutboxItem.Kind = .mailSend, state: OutboxItem.State = .held) -> OutboxItem {
        OutboxItem(ref: .host(.init(id: id)), kind: kind, workspaceId: "w1", sessionId: "s1", sector: "events", summary: "", verb: "Send", account: nil, state: state, payload: nil, createdAt: 1, decidedBy: nil, decidedAt: nil, n: 1, why: .rule, grantId: nil, error: nil, result: nil, routineRunId: nil, updatedAt: 1)
    }

    @Test func `one waiting agent is told by what it waits for, several by their count`() {
        #expect(ThreadNeed.asks([]) == nil)
        #expect(ThreadNeed.asks([meta("a", statusDetail: "awaiting approval")]) == .asks(words: "An agent needs approval", sessionId: "a"))
        #expect(ThreadNeed.asks([meta("a", activity: "awaiting answer")]) == .asks(words: "An agent has a question", sessionId: "a"))
        #expect(ThreadNeed.asks([meta("a"), meta("b")]) == .asks(words: "2 agents are waiting", sessionId: "a"))
    }

    @Test func `an agent of an agent is found, an archived one is not, and a loop ends`() {
        let tree: [String: [SessionMeta]] = [
            "root": [meta("a", status: .running), meta("old", status: .waiting, archived: true)],
            "a": [meta("b", status: .waiting), meta("root")],
        ]
        #expect(ThreadNeed.waiting(under: "root") { tree[$0] ?? [] }.map(\.id) == ["b"])
        let parents = ["b": "a", "a": "root"]
        #expect(ThreadNeed.written("b", under: "root") { parents[$0] })
        #expect(ThreadNeed.written("root", under: "root") { parents[$0] })
        #expect(!ThreadNeed.written("b", under: "other") { parents[$0] })
        #expect(!ThreadNeed.written(nil, under: "root") { parents[$0] })
    }

    @Test func `the sends say their kind, a mix says items, and a failed one leads`() {
        #expect(ThreadNeed.sends([]) == nil)
        #expect(ThreadNeed.sends([send("1")]) == .sends(words: "1 mail to send", failed: false))
        #expect(ThreadNeed.sends([send("1"), send("2")]) == .sends(words: "2 mails to send", failed: false))
        #expect(ThreadNeed.sends([send("1"), send("2", kind: .chatReply)]) == .sends(words: "2 items to approve", failed: false))
        #expect(ThreadNeed.sends([send("1"), send("2", state: .failed)]) == .sends(words: "Couldn't send", failed: true))
    }
}

@Suite struct ThreadDraftsTests {
    @Test func `the words come back from the save, and an emptied box leaves it`() {
        var drafts = ThreadDrafts()
        drafts.keep("Ask Mo about the glaze", for: "e/a")
        drafts.keep("  \n", for: "e/b")
        #expect(ThreadDrafts(saved: drafts.data) == drafts)
        #expect(ThreadDrafts(saved: drafts.data).words("e/a") == "Ask Mo about the glaze")
        #expect(drafts.words("e/b") == nil)
        drafts.keep("", for: "e/a")
        #expect(drafts == ThreadDrafts())
        #expect(ThreadDrafts(saved: Data("no".utf8)) == ThreadDrafts())
    }

    @Test func `past the limit the least recently written goes`() {
        var drafts = ThreadDrafts()
        for n in 0...ThreadDrafts.limit { drafts.keep("words \(n)", for: "e/\(n)") }
        #expect(drafts.words("e/0") == nil)
        #expect(drafts.words("e/1") == "words 1")
        drafts.keep("new words", for: "e/1")
        drafts.keep("one more", for: "e/new")
        #expect(drafts.words("e/1") == "new words")
        #expect(drafts.words("e/2") == nil)
    }
}
