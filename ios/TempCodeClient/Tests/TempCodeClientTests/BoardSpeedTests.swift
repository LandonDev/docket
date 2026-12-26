import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// A board of 200 threads on a host that lists 2,000: what a push costs it, and what it draws again
/// (docs/IOS-DESIGN.md "Master: the batch is the hero").
@Suite struct BoardSpeedTests {
    static func meta(_ id: String, status: SessionStatus, parentId: String? = nil, masterId: String? = nil, createdAt: Int, activity: String? = nil, plan: String? = nil) -> SessionMeta {
        SessionMeta(id: id, parentId: parentId, projectId: "p", workspaceId: nil, threadType: .implementation, planPath: nil, provider: .claude, model: "claude-fable-5-2", reasoning: .high, agentType: .implementer, title: "Thread \(id)", cwd: "/repo", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: status == .running ? 1 : nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, activity: activity, planThreadId: plan, masterId: masterId, createdAt: createdAt, updatedAt: createdAt)
    }

    /// 200 threads of the master, each other one with a subagent at work, and 1,700 that are none of its own.
    static func host(moved: Int? = nil) -> [SessionMeta] {
        var out: [SessionMeta] = []
        for i in 0..<200 {
            let status: SessionStatus = i < 60 ? .running : i < 100 ? .queued : .done
            out.append(meta("t\(i)", status: status, masterId: "m", createdAt: i, activity: moved == i ? "Runs the tests" : "Reads the code"))
            if i.isMultiple(of: 2) { out.append(meta("a\(i)", status: .running, parentId: "t\(i)", createdAt: i, activity: moved == i ? "Edits a file" : nil)) }
        }
        for i in 0..<1_700 { out.append(meta("o\(i)", status: .done, createdAt: i)) }
        return out
    }

    /// The reads of one pass of the board, as `BatchRows.read` makes them.
    static func pass(_ listed: [SessionMeta]) -> [MasterBoard.Placed] {
        let rows = MasterBoard.foldRows(children: MasterBoard.children(of: "m", in: listed), all: listed, masterId: "m")
        let agents = MasterBoard.boardAgents(rows) { _ in listed }
        return MasterBoard.place(rows, state: .empty(masterId: "m"), digestOf: { _ in nil }, agents: agents)
    }

    @Test("a push of one thread changes that row and no other") func onePush() {
        let before = Self.pass(Self.host()), after = Self.pass(Self.host(moved: 7))
        #expect(before.count == 200 && after.count == 200)
        #expect(zip(before, after).filter { $0 != $1 }.map(\.0.row.sessionId) == ["t7"])
    }

    @Test("what a subagent does changes no row: its line there never says it") func agentPush() {
        var listed = Self.host()
        let before = Self.pass(listed)
        let at = listed.firstIndex { $0.id == "a8" }!
        listed[at] = Self.meta("a8", status: .running, parentId: "t8", createdAt: 8, activity: "Edits a file")
        #expect(Self.pass(listed) == before)
    }

    @Test("a pass over 200 threads stays cheap, even in a debug build") func passTime() {
        let listed = Self.host()
        _ = Self.pass(listed)
        // The best of ten: what the pass itself costs, whatever else the computer runs.
        let best = (0..<10).map { _ in ContinuousClock().measure { _ = Self.pass(listed) } }.min()!
        print("board pass over 200 threads of 2,000: \(best)")
        #expect(best < .milliseconds(60))
    }
}
