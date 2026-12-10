import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func ws(_ id: String, _ path: String) -> WorkspaceMeta {
    WorkspaceMeta(id: id, name: id, path: path, git: true, linkId: nil, createdAt: 1)
}

private func project(_ id: String, _ workspaceId: String, archived: Bool = false) -> ProjectMeta {
    ProjectMeta(id: id, workspaceId: workspaceId, name: id, mode: .worktree, branch: "tc/\(id)", cwd: "/wt/\(id)", archived: archived, linkId: nil, createdAt: 10)
}

private func meta(_ id: String, parentId: String? = nil, projectId: String? = nil, cwd: String = "/elsewhere", archived: Bool = false, updatedAt: Int = 100) -> SessionMeta {
    SessionMeta(id: id, parentId: parentId, projectId: projectId, workspaceId: nil, threadType: .chat, planPath: nil, provider: .claude, model: "claude-sonnet-5-5", reasoning: .low, agentType: .implementer, title: id, cwd: cwd, status: .idle, pinned: false, archived: archived, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, lastEventAt: nil, planCompletedAt: nil, isMaster: nil, masterId: nil, createdAt: 1, updatedAt: updatedAt)
}

/// Home places every host's roots in one pass (`HostRoots`) and reads each
/// root's own host's seen marks and pairing time.
@Suite struct HomeSectionsTests {
    @Test func `one pass buckets the unarchived roots by workspace, leaving out archived projects' threads`() {
        let host = HomeHostInput(
            environmentId: "h1", name: "h1",
            workspaces: [ws("wa", "/repo/a")],
            projects: [project("p1", "wa"), project("old", "wa", archived: true)],
            sessions: [
                meta("in-project", projectId: "p1"),
                meta("by-cwd", cwd: "/repo/a/"),
                meta("chat", cwd: "~"),
                meta("sub", parentId: "in-project", projectId: "p1"),
                meta("archived", projectId: "p1", archived: true),
                meta("of-old", projectId: "old")
            ]
        )
        let roots = HomeSections.HostRoots(host)
        #expect(roots.roots("wa").map(\.meta.id) == ["in-project", "by-cwd"])
        #expect(roots.roots(nil).map(\.meta.id) == ["chat"])
        #expect(roots.loose)
        #expect(HomeSections.roots(host, workspaceId: "wa").map(\.meta.id) == ["in-project", "by-cwd"])
    }

    @Test func `a host whose only root sits outside every workspace is not empty`() {
        let host = HomeHostInput(environmentId: "h1", name: "h1", sessions: [meta("chat", cwd: "~")])
        let home = HomeSections.home(hosts: [host])
        #expect(home.hosts.first?.nothing == false)
        #expect(home.entries.map(\.id) == [HomeSections.chatsKey])
    }

    @Test func `each root is judged unread by its own host's marks`() {
        let shared = ws("wa", "/repo/a")
        let read = HomeHostInput(environmentId: "h1", name: "h1", floor: 0, workspaces: [shared], sessions: [meta("s", cwd: "/repo/a", updatedAt: 50)], seen: ["s": SeenMark(at: 60, seq: 1)])
        let unread = HomeHostInput(environmentId: "h2", name: "h2", floor: 0, workspaces: [ws("wb", "/repo/b")], sessions: [meta("s", cwd: "/repo/b", updatedAt: 50)])
        let home = HomeSections.home(hosts: [read, unread])
        let byId = Dictionary(uniqueKeysWithValues: home.entries.map { ($0.id, $0.status) })
        #expect(byId["h1:wa"] == .some(nil))
        #expect(byId["h2:wb"] == .some(.unread(count: 1)))
    }
}
