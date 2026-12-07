import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

// The desktop's master/boardOrders.test.ts (End review and land) and boardSelection.test.ts, in the phone's shape.

private func thread(_ id: String, status: SessionStatus = .idle, title: String? = nil) -> SessionMeta {
    SessionMeta(id: id, parentId: nil, projectId: "p", workspaceId: nil, threadType: .implementation, planPath: nil, provider: .claude, model: "claude-opus-5-5", reasoning: .high, agentType: .implementer, title: title ?? id, cwd: "/repo", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, masterId: "m", createdAt: 1, updatedAt: 1)
}

private func state(done: [String]? = nil, blocked: BatchBlocked? = nil) -> BatchState {
    let empty = BatchState.empty(masterId: "m")
    return BatchState(masterId: "m", rules: empty.rules, steps: empty.steps, landed: [], pending: [], held: [], blocked: blocked, done: done, finishedAt: nil)
}

private func rows(_ metas: [SessionMeta], remote: [MasterBoard.RemoteChild] = []) -> [MasterBoard.Row] {
    MasterBoard.foldRows(children: metas, all: metas, masterId: "m", remote: remote)
}

private let far = MasterBoard.RemoteChild(child: BatchChild(sessionId: "f", environmentId: "env_mac", title: "Far", status: "running", threadType: nil, provider: "claude", model: "m", seenAt: 2), meta: nil)

@Suite struct BoardOrdersTests {
    @Test("a thread in review is one whose status says a review runs, never one whose review ended") func inReview() {
        #expect(MasterBoard.inReview("Review round 2 of 2: Opus 9, Sol 7.5; fixing Sol's two notes"))
        #expect(MasterBoard.inReview("  review round 1 of 2"))
        #expect(MasterBoard.inReview("In review: two reviewers are reading the change"))
        #expect(MasterBoard.inReview("In review, second pass: fixing two things the reviewers found"))
        #expect(MasterBoard.inReview("In review"))
        #expect(!MasterBoard.inReview("Reviewed and ready to merge"))
        #expect(!MasterBoard.inReview("Review ended with two things left, written in my final message"))
        #expect(!MasterBoard.inReview("Review passed: Opus 9, Sol 8"))
        #expect(!MasterBoard.inReview("Review stopped at round 2: Sol 7.5, two notes left"))
        #expect(!MasterBoard.inReview("Writing the review rounds parser"))
        #expect(!MasterBoard.inReview("Review rounds are done"))
        #expect(!MasterBoard.inReview(nil))
    }

    @Test("End review and land tells the master to have one thread stop its rounds, write down what is left, and land") func one() {
        #expect(MasterBoard.endReviewWords([.init(id: "t1", title: "Inbox swipe")]) == "Tell \"Inbox swipe\" (t1) to end its review now: run no more rounds, say what is left in its final message, then land.")
    }

    @Test("it names every thread of several, one a line, by the id the master's tools take") func several() {
        let words = MasterBoard.endReviewWords([.init(id: "t1", title: "Inbox swipe"), .init(id: "box:t2", title: "")])
        #expect(words.components(separatedBy: "\n") == [
            "Tell these 2 threads to end their reviews now. Each runs no more rounds, says what is left in its final message, then lands.",
            "- \"Inbox swipe\" (t1)",
            "- \"Untitled\" (box:t2)"
        ])
    }

    @Test("the confirm before several reviews end names the threads that will land, in one sentence") func confirm() {
        #expect(MasterBoard.endReviewsBody([.init(id: "a", title: "Home screen"), .init(id: "b", title: "Inbox swipe"), .init(id: "c", title: "Search plan")]) == "Home screen, Inbox swipe and Search plan stop reviewing, say what is left, and land.")
        #expect(MasterBoard.endReviewsBody([.init(id: "a", title: "Home screen"), .init(id: "b", title: "")]) == "Home screen and Untitled stop reviewing, say what is left, and land.")
        // Past four it names three and counts the rest, so thirty in a round are still one sentence over the buttons.
        let many = (0..<30).map { MasterBoard.OrderThread(id: "t\($0)", title: "Lane \($0 + 1)") }
        #expect(MasterBoard.endReviewsBody(Array(many.prefix(4))) == "Lane 1, Lane 2, Lane 3 and Lane 4 stop reviewing, say what is left, and land.")
        #expect(MasterBoard.endReviewsBody(many) == "Lane 1, Lane 2, Lane 3 and 27 more stop reviewing, say what is left, and land.")
        #expect(MasterBoard.endReviewsTitle(3) == "End 3 reviews and land?")
    }

    @Test("an order names a thread at home by its own id and one on another host by that host's") func ids() {
        let all = rows([thread("a", title: "Home")], remote: [far])
        #expect(all.map { MasterBoard.OrderThread($0).id } == ["a", "env_mac:f"])
    }
}

@Suite struct BoardSelectionTests {
    @Test("a tap ticks a row and a second takes it out; all ticks every row, and none once they all are") func ticks() {
        var selection = MasterBoard.Selection()
        #expect(selection.isEmpty)
        selection.toggle("a")
        selection.toggle("b")
        #expect(selection.contains("a") && selection.contains("b") && selection.count == 2)
        selection.toggle("a")
        #expect(!selection.contains("a") && selection.count == 1)
        selection.toggleAll(["a", "b", "c"])
        #expect(selection.allTicked(["a", "b", "c"]))
        selection.toggleAll(["a", "b", "c"])
        #expect(selection.isEmpty)
        #expect(!selection.allTicked([]))
    }

    @Test("a thread that leaves the list leaves the selection") func prune() {
        var selection = MasterBoard.Selection()
        selection.toggleAll(["a", "b", "c"])
        selection.prune(["a", "c", "d"])
        #expect(selection.ids == ["a", "c"])
        selection.prune([])
        #expect(selection.isEmpty)
    }

    @Test("only a thread on the master's own host that the list draws takes a tick: none folded away") func tickable() {
        let all = rows([thread("a"), thread("b")], remote: [far])
        #expect(!MasterBoard.ticks(all[2]))
        // Five landed threads he has seen: three show, two sit under "2 earlier" until he opens the fold.
        let landed = (1...5).map { thread("l\($0)", status: .done) }
        let placed = MasterBoard.place(rows([thread("w", status: .running)] + landed, remote: [far]), state: state(), digestOf: { _ in nil })
        func drawn(open: Bool) -> [String] {
            MasterBoard.tickable(MasterBoard.sections(threads: placed, needs: [], limits: [], steps: ([], []), open: .init(landed: open), lookedAt: .max))
        }
        let folded = drawn(open: false)
        let opened = drawn(open: true)
        #expect(folded.count < opened.count)
        #expect(Set(opened) == ["w", "l1", "l2", "l3", "l4", "l5"])
        // Select all reaches what he can see; closing the fold takes its threads out of the selection.
        var selection = MasterBoard.Selection()
        selection.toggleAll(opened)
        selection.prune(folded)
        #expect(selection.ids == Set(folded))
    }

    @Test("the ticked threads in review are named in the list's order") func reviewing() {
        let metas = [thread("a", status: .running, title: "Inbox"), thread("b", status: .running, title: "Rail"), thread("c", status: .running, title: "Sheets")]
        let digests = ["a": BoardDigest(state: "In review: two reviewers are reading"), "b": BoardDigest(state: "Writing tests"), "c": BoardDigest(state: "Review round 2 of 2")]
        let placed = MasterBoard.place(rows(metas), state: state(), digestOf: { digests[$0.sessionId] })
        var selection = MasterBoard.Selection()
        selection.toggleAll(["a", "b", "c"])
        #expect(MasterBoard.reviewing(placed, in: selection) == [.init(id: "a", title: "Inbox"), .init(id: "c", title: "Sheets")])
        selection.toggle("a")
        #expect(MasterBoard.reviewing(placed, in: selection).map(\.id) == ["c"])
    }

    @Test("the switches' scope is the ticked threads on this host, in the list's order, with the master whose batch says which are done") func scope() {
        let all = rows([thread("a", status: .idle), thread("b", status: .running), thread("c", status: .done), thread("d", status: .idle)], remote: [far])
        var selection = MasterBoard.Selection()
        selection.toggleAll(["c", "a", "b", "f"])
        #expect(MasterBoard.scope(of: selection, rows: all, masterId: "m") == .threads(ids: ["a", "b", "c"], masterId: "m"))
    }
}
