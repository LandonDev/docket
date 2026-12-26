import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// Home's Work band (milestone 46): Work Chats and the Work workspaces show
/// only while their host's switch is on, and never among the code rows.
@Suite struct WorkHomeTests {
    private func ws(_ id: String, kind: WorkspaceKind? = nil, sector: String? = nil) -> WorkspaceMeta {
        WorkspaceMeta(id: id, name: id, path: "/repo/\(id)", git: kind != .work, kind: kind, sector: sector, createdAt: 1)
    }

    private func thread(_ id: String, workspaceId: String? = nil, scope: SessionScope? = nil, status: SessionStatus = .idle) -> SessionMeta {
        SessionMeta(id: id, parentId: nil, projectId: nil, workspaceId: workspaceId, threadType: .chat, planPath: nil, provider: .claude, model: "claude-opus-5-5", reasoning: .low, agentType: .implementer, title: id, cwd: workspaceId.map { "/repo/\($0)" } ?? "/tmp/\(id)", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, account: nil, activity: nil, activityKind: nil, tasks: nil, goal: nil, context: nil, canContinue: nil, treeCanContinue: nil, treeHasLiveWork: nil, treeHasPaused: nil, treeFrozenActiveElapsed: nil, threadRules: nil, scope: scope, createdAt: 1, updatedAt: 100)
    }

    private func host(workOn: Bool) -> HomeHostInput {
        HomeHostInput(
            environmentId: "box",
            name: "box",
            workspaces: [ws("code"), ws("purdue", kind: .work, sector: "purdue")],
            sessions: [thread("chat"), thread("work-chat", scope: .work, status: .waiting), thread("t1", workspaceId: "code"), thread("t2", workspaceId: "purdue", scope: .work)],
            workOn: workOn
        )
    }

    @Test func `with Work off Home is today's: no Work row, no Work thread among the chats`() {
        let home = HomeSections.home(hosts: [host(workOn: false)])
        #expect(home.work.isEmpty)
        #expect(home.entries.map(\.id) == [HomeSections.chatsKey, "box:code"])
        let chats = HomeSections.workspace(HomeSections.chatsKey, hosts: [host(workOn: false)])
        #expect(chats?.chats.map(\.id) == ["thread:box:chat"])
    }

    @Test func `with Work on the band holds Work Chats then each Work workspace, and the code rows are unchanged`() {
        let home = HomeSections.home(hosts: [host(workOn: true)])
        #expect(home.entries.map(\.id) == [HomeSections.chatsKey, "box:code"])
        #expect(home.work.map(\.id) == [HomeSections.workChatsKey, "box:purdue"])
        #expect(home.work[0].kind == .workChats)
        #expect(home.work[0].status == .needsYou(count: 1))
        guard case .workspace(let purdue) = home.work[1].kind else { Issue.record("no workspace"); return }
        #expect(purdue.members[0].workspace.sector == "purdue")
        let workChats = HomeSections.workspace(HomeSections.workChatsKey, hosts: [host(workOn: true)])
        #expect(workChats?.chats.map(\.id) == ["thread:box:work-chat"])
        #expect(HomeSections.workspace(HomeSections.workChatsKey, hosts: [host(workOn: false)])?.chats.isEmpty == true)
    }

    @Test func `Chats is on Home before its first chat, and holds a scope a new one starts in`() {
        let empty = HomeHostInput(environmentId: "box", name: "box", workspaces: [ws("code")], sessions: [], workOn: true)
        #expect(HomeSections.home(hosts: [empty]).entries.map(\.id) == [HomeSections.chatsKey, "box:code"])
        #expect(HomeSections.home(hosts: []).entries.isEmpty)
        #expect(ThreadStrip.scope(key: HomeSections.chatsKey, hosts: [empty])?.name == "Chats")
        #expect(ThreadStrip.scope(key: HomeSections.workChatsKey, hosts: [empty])?.name == "Work Chats")
        // Work is off everywhere: there is no Work Chats to start in.
        #expect(ThreadStrip.scope(key: HomeSections.workChatsKey, hosts: [host(workOn: false)]) == nil)
        let hosts = [host(workOn: true)]
        #expect(ThreadStrip.scope(key: HomeSections.chatsKey, hosts: hosts)?.roots.map(\.item.meta.id) == ["chat"])
        #expect(ThreadStrip.scope(for: .thread(environmentId: "box", sessionId: "work-chat", seq: nil), hosts: hosts)?.key == HomeSections.workChatsKey)
        #expect(ShellPaths.isWork(.project(key: HomeSections.workChatsKey), hosts: hosts))
        #expect(!ShellPaths.isWork(.project(key: HomeSections.chatsKey), hosts: hosts))
    }

    @Test func `a Work workspace heads its chats with the fold under its view rows, a code one with no projects does not`() {
        let hosts = [host(workOn: true)]
        #expect(HomeSections.workspace("box:purdue", hosts: hosts)?.showsChatsFold == true)
        #expect(HomeSections.workspace("box:code", hosts: hosts)?.showsChatsFold == false)
        #expect(HomeSections.workspace(HomeSections.chatsKey, hosts: hosts)?.showsChatsFold == false)
    }

    @Test func `an empty Work workspace says it has no threads as the last row under its view rows, an empty code one over the list`() {
        let empty = HomeHostInput(environmentId: "box", name: "box", workspaces: [ws("code"), ws("purdue", kind: .work, sector: "purdue")], sessions: [], workOn: true)
        #expect(HomeSections.workspace("box:purdue", hosts: [empty])?.emptyNoteIsRow == true)
        #expect(HomeSections.workspace("box:code", hosts: [empty])?.emptyNoteIsRow == false)
        // A workspace with a thread says nothing.
        #expect(HomeSections.workspace("box:purdue", hosts: [host(workOn: true)])?.emptyNoteIsRow == false)
    }

    @Test func `Home is code alone: Work Chats and the jobs are the Work tab's`() {
        let home = HomeSections.home(hosts: [host(workOn: true)])
        #expect(home.entries.map(\.id) == [HomeSections.chatsKey, "box:code"])
        #expect(home.entries == HomeSections.home(hosts: [host(workOn: false)]).entries)
        #expect(home.work.first?.id == HomeSections.workChatsKey)
    }

    @Test func `Work Chats waits for a Work computer's first list, then names the ones that cannot answer`() {
        // One still connecting or listing: never "No Work Chats" before its list.
        #expect(HomeSections.workChatsEmpty([("the box", true, false, false), ("Mac", false, false, false)]) == .reading)
        // Every computer that answers listed none.
        #expect(HomeSections.workChatsEmpty([("the box", true, false, false)]) == .empty(away: []))
        // One that cannot answer is no wait, and it is named as why the list may be empty.
        #expect(HomeSections.workChatsEmpty([("the box", true, false, false), ("Mac", false, false, true)]) == .empty(away: ["Mac"]))
        #expect(HomeSections.workChatsEmpty([]) == .empty(away: []))
    }

    @Test func `a list that did not finish is named with Try Again, never No Work Chats`() {
        // The first thread-list request failed: hasShell is set, the list was never read whole.
        let failed: [HomeSections.WorkChatsHost] = [("The box", true, true, false)]
        #expect(HomeSections.workChatsEmpty(failed) == .failed)
        #expect(HomeSections.workChatsFailed(failed) == "Couldn’t list chats on the box.")
        // Named above any chats already on the phone, whatever the others listed; two failures in one line.
        let two: [HomeSections.WorkChatsHost] = [("The box", true, true, false), ("Mac", true, true, false), ("PC", true, false, false)]
        #expect(HomeSections.workChatsFailed(two) == "Couldn’t list chats on the box and Mac.")
        #expect(HomeSections.workChatsEmpty(two) == .failed)
        // Another still listing keeps the spinner under the failed row.
        #expect(HomeSections.workChatsEmpty([("The box", true, true, false), ("Mac", false, false, false)]) == .reading)
        // One that cannot answer is the empty line's "Not connected", not a failed list.
        let away: [HomeSections.WorkChatsHost] = [("The box", true, true, true)]
        #expect(HomeSections.workChatsFailed(away) == nil)
        #expect(HomeSections.workChatsEmpty(away) == .empty(away: ["The box"]))
        // A list that finished says nothing.
        #expect(HomeSections.workChatsFailed([("The box", true, false, false)]) == nil)
    }
}
