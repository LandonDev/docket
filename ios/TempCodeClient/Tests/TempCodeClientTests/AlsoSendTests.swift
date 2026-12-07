import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

// The desktop's cases (src/renderer/src/lib/alsoSend.test.ts) ported.

private func meta(_ id: String, status: SessionStatus = .idle, isMaster: Bool = true, archived: Bool = false, parentId: String? = nil, projectId: String? = nil, updatedAt: Int = 1) -> SessionMeta {
    SessionMeta(id: id, parentId: parentId, projectId: projectId, workspaceId: nil, threadType: .chat, planPath: nil, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: id, cwd: "/r", status: status, pinned: false, archived: archived, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, isMaster: isMaster, createdAt: 1, updatedAt: updatedAt)
}

@Suite struct AlsoSendTests {
    private let this = ThreadRef(environmentId: "local", sessionId: "self")

    @Test func `lists every pinned master but this one, on any host and in any project, by name`() {
        let hosts: [(environmentId: String, metas: [SessionMeta])] = [
            ("local", [meta("self", updatedAt: 9), meta("old", updatedAt: 2), meta("plain", isMaster: false), meta("gone", archived: true), meta("sub", parentId: "self")]),
            ("env_box", [meta("box", projectId: "p2", updatedAt: 5)])
        ]
        #expect(AlsoSend.otherMasters(hosts, this: this).map(\.meta.id) == ["box", "old"])
        // A push that moves a master's clock moves no row.
        let moved = [(environmentId: "local", metas: [meta("self"), meta("old", updatedAt: 99)]), (environmentId: "env_box", metas: [meta("box", updatedAt: 5)])]
        #expect(AlsoSend.otherMasters(moved, this: this).map(\.meta.id) == ["box", "old"])
        // The same id on another host is another master.
        #expect(AlsoSend.otherMasters([(environmentId: "env_box", metas: [meta("self")])], this: this).map(\.ref.environmentId) == ["env_box"])
    }

    @Test func `each copy goes as that thread's own composer would send it, read as it stands now`() {
        // Between turns, stopped or failed: a turn of its own, never a copy left in its queue.
        #expect(AlsoSend.way(meta("a"), stillMaster: true) == .send)
        #expect(AlsoSend.way(meta("e", status: .error), stillMaster: true) == .send)
        #expect(AlsoSend.way(meta("s", status: .stopped), stillMaster: true) == .send)
        #expect(AlsoSend.way(meta("w", status: .watching), stillMaster: true) == .send)
        // An open turn: a steer of his own.
        #expect(AlsoSend.way(meta("r", status: .running), stillMaster: true) == .steer)
        #expect(AlsoSend.way(meta("c", status: .waiting), stillMaster: true) == .steer)
        #expect(AlsoSend.way(meta("st", status: .starting), stillMaster: true) == .steer)
        // A paused master holds its copy in its queue.
        #expect(AlsoSend.way(meta("p", status: .paused), stillMaster: true) == .queue)
        // Archived or unpinned since he picked it, or gone: no copy.
        #expect(AlsoSend.way(meta("g", archived: true), stillMaster: true) == .none)
        #expect(AlsoSend.way(meta("u", isMaster: false), stillMaster: true) == .none)
        #expect(AlsoSend.way(nil, stillMaster: true) == .none)
        // Its host says it is no master now (archived while the phone was away): the old list's idle record sends nothing.
        #expect(AlsoSend.way(meta("a"), stillMaster: false) == .none)
        #expect(AlsoSend.way(meta("a"), stillMaster: true) == .send)
    }

    @Test func `names one or two, and counts more`() {
        #expect(AlsoSend.sentWords(["LifeOS Master"]) == "Also sent to LifeOS Master")
        #expect(AlsoSend.sentWords(["LifeOS Master", "Unification Master"]) == "Also sent to LifeOS Master and Unification Master")
        #expect(AlsoSend.sentWords(["A", "B", "C"]) == "Also sent to 3 masters")
    }

    @Test func `the box's line names the picks, else counts them`() {
        #expect(AlsoSend.names(["Unification Master", "LifeOS Master"], count: 2) == "Unification Master, LifeOS Master")
        #expect(AlsoSend.names([], count: 1) == "1 master")
        #expect(AlsoSend.names([""], count: 2) == "2 masters")
    }

    @Test func `one toast says where the copies went, which wait, and which did not go`() {
        #expect(AlsoSend.toast([]) == nil)
        #expect(AlsoSend.toast([.sent(title: "A"), .sent(title: "B")])! == ("Also sent to A and B", false))
        #expect(AlsoSend.toast([.held(title: "P")])! == ("P: Queued until it continues", false))
        let mixed = AlsoSend.toast([.sent(title: "A"), .held(title: "P"), .failed(title: "X", words: AlsoSend.noLongerAMaster)])!
        #expect(mixed.line == "Also sent to A. P: Queued until it continues. X: Couldn't send. It is no longer a master.")
        #expect(mixed.failed)
        #expect(AlsoSend.toast([.failed(title: nil, words: "Couldn't send. Try again.")])! == ("Couldn't send. Try again.", true))
    }

    @Test func `a copy that did not go says why in the steer's words`() {
        #expect(AlsoSend.failureWords("not connected", live: false) == "Couldn't send. Its computer isn't answering.")
        #expect(AlsoSend.failureWords("not connected", live: true) == "Couldn't steer. Its computer isn't answering.")
        #expect(AlsoSend.failureWords("no running turn", live: true) == "Couldn't steer. It has already finished.")
        #expect(AlsoSend.failureWords("what", live: true) == "Couldn't steer. Try again.")
    }
}
