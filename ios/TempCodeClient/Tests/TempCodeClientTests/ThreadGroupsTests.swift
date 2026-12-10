import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func ws(_ id: String, _ path: String) -> WorkspaceMeta {
    WorkspaceMeta(id: id, name: id, path: path, git: true, linkId: nil, createdAt: 1)
}

private func project(_ id: String, _ workspaceId: String) -> ProjectMeta {
    ProjectMeta(id: id, workspaceId: workspaceId, name: id, mode: .worktree, branch: "tc/\(id)", cwd: "/wt/\(id)", archived: false, linkId: nil, createdAt: 10)
}

private func meta(_ id: String, projectId: String? = nil, workspaceId: String? = nil, cwd: String = "/elsewhere") -> SessionMeta {
    SessionMeta(id: id, parentId: nil, projectId: projectId, workspaceId: workspaceId, threadType: .chat, planPath: nil, provider: .claude, model: "claude-sonnet-5-5", reasoning: .low, agentType: .implementer, title: id, cwd: cwd, status: .idle, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, lastEventAt: nil, planCompletedAt: nil, isMaster: nil, masterId: nil, createdAt: 1, updatedAt: 100)
}

/// `WorkspaceIndex` places a session as the old per-session scans did, in
/// one lookup: its project's workspace, else its own, else its cwd's.
@Suite struct ThreadGroupsPassTests {
    private let workspaces = [ws("wa", "/repo/a"), ws("wb", "/repo/b/"), ws("wa2", "/repo/a")]
    private let projects = [project("p1", "wb"), project("p1", "wa")]

    @Test func `a project's workspace wins over the session's own and its cwd`() {
        let index = ThreadGroups.WorkspaceIndex(projects: projects, workspaces: workspaces)
        #expect(index.workspaceId(of: meta("s", projectId: "p1", workspaceId: "wa", cwd: "/repo/a")) == "wb")
    }

    @Test func `an unknown project falls back to the session's workspace, then its cwd`() {
        let index = ThreadGroups.WorkspaceIndex(projects: projects, workspaces: workspaces)
        #expect(index.workspaceId(of: meta("s", projectId: "gone", workspaceId: "wa")) == "wa")
        #expect(index.workspaceId(of: meta("s", projectId: "gone", cwd: "/repo/b")) == "wb")
    }

    @Test func `paths match without trailing slashes, the first workspace of a path wins, home is nowhere`() {
        let index = ThreadGroups.WorkspaceIndex(projects: [], workspaces: workspaces)
        #expect(index.workspaceId(of: meta("s", cwd: "/repo/a/")) == "wa")
        #expect(index.workspaceId(of: meta("s", cwd: "~")) == nil)
        #expect(index.workspaceId(of: meta("s", cwd: "/nowhere")) == nil)
    }

    @Test func `the static lookup agrees with the index`() {
        let sessions = [meta("a", projectId: "p1"), meta("b", workspaceId: "wa"), meta("c", cwd: "/repo/b"), meta("d", cwd: "~")]
        let index = ThreadGroups.WorkspaceIndex(projects: projects, workspaces: workspaces)
        for session in sessions {
            #expect(ThreadGroups.workspaceId(of: session, projects: projects, workspaces: workspaces) == index.workspaceId(of: session))
        }
    }
}
