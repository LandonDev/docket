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

private func meta(_ id: String, parentId: String? = nil, projectId: String? = nil, workspaceId: String? = nil, status: SessionStatus = .idle, updatedAt: Int = 100) -> SessionMeta {
    SessionMeta(id: id, parentId: parentId, projectId: projectId, workspaceId: workspaceId, threadType: .chat, planPath: nil, provider: .claude, model: "claude-sonnet-5-5", reasoning: .low, agentType: .implementer, title: id, cwd: "/repo/a", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, lastEventAt: nil, planCompletedAt: nil, isMaster: nil, masterId: nil, createdAt: 1, updatedAt: updatedAt)
}

private func host(_ sessions: [SessionMeta]) -> HomeHostInput {
    HomeHostInput(environmentId: "h1", name: "h1", floor: 0, workspaces: [ws("wa", "/repo/a")], projects: [project("p1", "wa"), project("p2", "wa")], sessions: sessions, seen: [:])
}

private func sending(_ sessionId: String) -> DraftSending {
    DraftSending(environmentId: "h1", workspaceId: "wa", projectId: "p1", title: "Draft", threadType: .chat, provider: .claude, model: "claude-sonnet-5-5", sessionId: sessionId, startedAt: 1)
}

/// A strip's rows and nothing else (`TabStrip`): a change to another job or repo leaves it equal, so the kept scope works
/// nothing out.
@Suite struct TabStripTests {
    private let base = [meta("a", projectId: "p1", status: .running), meta("b", projectId: "p2"), meta("loose", workspaceId: "wa"), meta("far", workspaceId: "wb", status: .running)]

    private func strip(_ key: String, _ sessions: [SessionMeta], shown: (environmentId: String, sessionId: String)? = nil, sending: DraftSending? = nil, links: [WorkspaceLink] = []) -> TabStrip? {
        var one = host(sessions)
        one.workspaces += [ws("wb", "/repo/b"), WorkspaceMeta(id: "job", name: "Bakery", path: "/work/bakery", git: false, kind: .work, sector: "bakery", createdAt: 1)]
        one.workOn = true
        one.links = links
        return TabStrip(key: key, shown: shown, hosts: [one], identity: WorkspaceIdentity(hosts: [one]), order: { _ in [] }, sending: sending)
    }

    @Test func `it holds the whole repo's threads, whatever they are filed in, and another repo's change leaves it equal`() {
        let one = strip("code:h1:wa", base)
        #expect(one?.roots.map(\.item.id) == ["a", "b", "loose"])
        #expect(strip("code:h1:wa", Array(base.dropLast()) + [meta("far", workspaceId: "wb", status: .waiting, updatedAt: 200)]) == one)
        #expect(strip("code:h1:wa", [meta("a", projectId: "p1", status: .waiting, updatedAt: 200)] + base.dropFirst()) != one)
    }

    @Test func `any key saved for the repo names the same strip, and the thread on screen says its own`() {
        for key in ["h1:wa", "loose:h1:wa", "h1:p1"] { #expect(strip(key, base)?.key == "code:h1:wa") }
        #expect(strip("code:h1:wa", base, shown: ("h1", "far"))?.key == "code:h1:wb")
        #expect(strip("h1:gone", base) == nil)
    }

    @Test func `a job's strip holds its repos' threads beside its own`() {
        let links = [WorkspaceLink(id: "l1", workHost: "h1", workWorkspaceId: "job", workName: "Bakery", workSector: "bakery", codeHost: "h1", codeWorkspaceId: "wa", codeLinkId: nil, codeName: "wa", madeAt: 1)]
        let one = strip("job:bakery", base + [meta("own", workspaceId: "job")], links: links)
        #expect(one?.name == "Bakery")
        #expect(Set(one?.roots.map(\.item.id) ?? []) == ["a", "b", "loose", "own"])
        // The repo's old key opens the job that holds it now.
        #expect(strip("h1:wa", base, links: links)?.key == "job:bakery")
    }

    @Test func `the thread being sent stays in, wherever it sits, and a subagent selects its root`() {
        #expect(strip("code:h1:wa", base, sending: sending("far"))?.hosts[0].sessions.map(\.id) == ["a", "b", "loose", "far"])
        let kid = meta("kid", parentId: "a", projectId: "p1")
        let model = strip("code:h1:wa", base + [kid], shown: ("h1", "kid"))?.model(shown: ("h1", "kid"))
        #expect(model?.selected?.meta.id == "a")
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
