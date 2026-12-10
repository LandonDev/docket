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

private func meta(_ id: String, projectId: String? = nil, workspaceId: String? = nil, status: SessionStatus = .idle, updatedAt: Int = 100) -> SessionMeta {
    SessionMeta(id: id, parentId: nil, projectId: projectId, workspaceId: workspaceId, threadType: .chat, planPath: nil, provider: .claude, model: "claude-sonnet-5-5", reasoning: .low, agentType: .implementer, title: id, cwd: "/repo/a", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, lastEventAt: nil, planCompletedAt: nil, isMaster: nil, masterId: nil, createdAt: 1, updatedAt: updatedAt)
}

private func host(_ sessions: [SessionMeta]) -> HomeHostInput {
    HomeHostInput(environmentId: "h1", name: "h1", floor: 0, workspaces: [ws("wa", "/repo/a")], projects: [project("p1", "wa"), project("p2", "wa")], sessions: sessions, seen: [:])
}

private func sending(_ sessionId: String) -> DraftSending {
    DraftSending(environmentId: "h1", workspaceId: "wa", projectId: "p1", title: "Draft", threadType: .chat, provider: .claude, model: "claude-sonnet-5-5", sessionId: sessionId, startedAt: 1)
}

/// The strip's inputs hold only what its scope draws (`ThreadStrip.inputs(of:)`): a change elsewhere on the host
/// leaves them equal, so the kept scope skips the recompute.
@Suite struct StripInputsTests {
    private let base = [meta("a", projectId: "p1", status: .running), meta("b", projectId: "p2"), meta("loose", workspaceId: "wa")]

    private func projectScope(_ hosts: [HomeHostInput]) -> StripScope {
        ThreadStrip.scope(for: .thread(environmentId: "h1", sessionId: "a", seq: nil), hosts: hosts)!
    }

    @Test func `another project's change leaves the inputs equal; one in scope does not`() {
        let before = [host(base)]
        let scope = projectScope(before)
        let inputs = ThreadStrip.inputs(of: scope, hosts: before, shown: nil, order: [], sending: nil)
        #expect(inputs.hosts[0].sessions.map(\.id) == ["a"])
        let elsewhere = [host([base[0], meta("b", projectId: "p2", status: .running, updatedAt: 200), base[2]])]
        #expect(ThreadStrip.inputs(of: scope, hosts: elsewhere, shown: nil, order: [], sending: nil) == inputs)
        let inScope = [host([meta("a", projectId: "p1", status: .waiting, updatedAt: 200), base[1], base[2]])]
        #expect(ThreadStrip.inputs(of: scope, hosts: inScope, shown: nil, order: [], sending: nil) != inputs)
    }

    @Test func `the narrowed hosts draw the same strip as the whole hosts`() {
        let hosts = [host(base)]
        let scope = projectScope(hosts)
        let narrowed = ThreadStrip.inputs(of: scope, hosts: hosts, shown: ("h1", "a"), order: [], sending: nil).hosts
        let whole = ThreadStrip.model(scope: scope, shown: ("h1", "a"), order: [], hosts: hosts)
        let kept = ThreadStrip.model(scope: scope, shown: ("h1", "a"), order: [], hosts: narrowed)
        #expect(kept.live.map(\.meta.id) == whole.live.map(\.meta.id))
        #expect(kept.shelf.map(\.meta.id) == whole.shelf.map(\.meta.id))
    }

    @Test func `the thread on screen and the thread being sent stay in, wherever they sit`() {
        let hosts = [host(base)]
        let scope = projectScope(hosts)
        let ids = ThreadStrip.inputs(of: scope, hosts: hosts, shown: ("h1", "b"), order: [], sending: sending("loose")).hosts[0].sessions.map(\.id)
        #expect(ids == ["a", "b", "loose"])
    }

    @Test func `a workspace's chats keep the loose threads and drop the projects'`() {
        let hosts = [host(base)]
        let scope = ThreadStrip.scope(workspace: "h1", workspaceId: "wa", hosts: hosts)!
        let ids = ThreadStrip.inputs(of: scope, hosts: hosts, shown: nil, order: [], sending: nil).hosts[0].sessions.map(\.id)
        #expect(ids == ["loose"])
    }
}

/// `LastAnswer` makes an answer once per distinct input.
@Suite struct LastAnswerTests {
    @Test func `the same input answers without making again; a new one makes`() {
        let memo = LastAnswer<[Int], Int>()
        var made = 0
        let sum: ([Int]) -> Int = { made += 1; return $0.reduce(0, +) }
        #expect(memo.value([1, 2], sum) == 3)
        #expect(memo.value([1, 2], sum) == 3)
        #expect(made == 1)
        #expect(memo.value([1, 3], sum) == 4)
        #expect(made == 2)
    }
}
