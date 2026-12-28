import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// What stands around Home's list: the computers' own lines, and a repo's project over its copies.
@Suite struct HomeSectionsTests {
    private func ws(_ id: String, linkId: String? = nil) -> WorkspaceMeta {
        WorkspaceMeta(id: id, name: id, path: "/repo/\(id)", git: true, linkId: linkId, createdAt: 1)
    }

    private func project(_ id: String, _ workspaceId: String, linkId: String? = nil) -> ProjectMeta {
        ProjectMeta(id: id, workspaceId: workspaceId, name: id, mode: .local, branch: nil, cwd: "/repo/\(workspaceId)", archived: false, linkId: linkId, createdAt: 10)
    }

    @Test func `a computer in trouble has a line, one behind it is told by that line, and an empty one says so once listed`() {
        let lines = HomeSections.lines([
            HomeHostInput(environmentId: "box", name: "box", troubled: true, workspaces: [ws("a")]),
            HomeHostInput(environmentId: "mac", name: "Mac", troubled: true, workspaces: [ws("a")], via: "box"),
            HomeHostInput(environmentId: "pc", name: "PC", hasShell: false, notes: [HomeNote(id: "n", text: "3 threads resumed")])
        ])
        #expect(lines.map(\.status) == [true, false, false])
        #expect(lines.map(\.nothing) == [false, false, true])
        #expect(lines.map(\.listed) == [true, true, false])
        #expect(lines[2].notes.map(\.text) == ["3 threads resumed"])
    }

    @Test func `a repo's menu acts on its project on every computer, and a thread's push changes nothing in it`() throws {
        func hosts(_ sessions: [SessionMeta]) -> [HomeHostInput] {
            [
                HomeHostInput(environmentId: "box", name: "box", workspaces: [ws("a", linkId: "L")], projects: [project("p", "a", linkId: "PL")], sessions: sessions),
                HomeHostInput(environmentId: "mac", name: "Mac", workspaces: [ws("b", linkId: "L")], projects: [project("q", "b", linkId: "PL")])
            ]
        }
        let repo = try #require(WorkspaceIdentity(hosts: hosts([])).tab("code:L")?.group)
        let found = try #require(HomeSections.project(of: repo, hosts: hosts([])))
        #expect(Set(found.members.map(\.environmentId)) == ["box", "mac"])
        let thread = SessionMeta(id: "s", parentId: nil, projectId: "p", workspaceId: nil, threadType: .chat, planPath: nil, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: "s", cwd: "/repo/a", status: .running, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, lastEventAt: nil, planCompletedAt: nil, isMaster: nil, masterId: nil, createdAt: 1, updatedAt: 500)
        #expect(HomeSections.project(of: repo, hosts: hosts([thread])) == found)
    }

    @Test func `the computers that could not list chats are named, one that cannot answer has its own row`() {
        #expect(HomeSections.chatsFailed([("The box", true, false)]) == "Couldn’t list chats on the box.")
        #expect(HomeSections.chatsFailed([("The box", true, false), ("Mac", true, false), ("PC", false, false)]) == "Couldn’t list chats on the box and Mac.")
        #expect(HomeSections.chatsFailed([("The box", true, true)]) == nil)
        #expect(HomeSections.chatsFailed([("The box", false, false)]) == nil)
    }
}
