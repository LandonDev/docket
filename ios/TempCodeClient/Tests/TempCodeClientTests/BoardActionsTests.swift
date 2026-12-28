import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func rows(_ metas: [SessionMeta], remote: [MasterBoard.RemoteChild] = []) -> [MasterBoard.Row] {
    MasterBoard.foldRows(children: metas, all: metas, masterId: "m", remote: remote)
}

@Suite struct BoardActionsTests {
    @Test("Archive all with an older host's unanswered start says it left the batch with its outcome there unknown, failures or not (B R37-S2)") func archiveWords() {
        let unknown = SessionBatchResult(attempted: ["env_mac:x1"], succeeded: ["env_mac:x1"], failed: [], unknown: ["env_mac:x1"])
        #expect(BoardActions.archiveWords(unknown) == "1 left the batch here alone: its host runs an older Docket, so whether it started there is unknown.")
        let mixed = SessionBatchResult(attempted: ["a", "env_mac:x1"], succeeded: ["env_mac:x1"], failed: [.init(sessionId: "a", error: "at work again")], unknown: ["env_mac:x1"])
        #expect(BoardActions.archiveWords(mixed) == "1 not archived: at work again. 1 left the batch here alone: its host runs an older Docket, so whether it started there is unknown.")
        #expect(BoardActions.archiveWords(SessionBatchResult(attempted: ["a"], succeeded: ["a"], failed: [])) == nil)
    }

    @Test("Archive says a thread whose host is out of reach left the batch, and one at work again stayed (B R39-S1)") func archiveAwayAndLeft() {
        let away = SessionBatchResult(attempted: ["env_mac:x1"], succeeded: [], failed: [], away: ["env_mac:x1"])
        #expect(BoardActions.archiveWords(away) == "1 left the batch here: its host is out of reach; Docket tries to archive it there when the host answers, if at rest.")
        let left = SessionBatchResult(attempted: ["a", "b"], succeeded: [], failed: [], left: ["a", "b"])
        #expect(BoardActions.archiveWords(left) == "2 are at work again, so they stay in the batch.")
    }

    @Test("Archive done follows the host's eligibility list, never status alone: an idle prototype waiting on his pick is out, a picked one watching its preview is in, and an explicit empty list disables it (I R12-S2)") func doneListed() {
        let metas = [
            // Idle with a fresh round of unpicked looks: the host leaves it for him, whatever its status.
            meta("waiting-pick", status: .idle, createdAt: 1, masterId: "m"),
            // Picked, watching its own preview: the host counts it done.
            meta("watching", status: .watching, createdAt: 2, masterId: "m")
        ]
        let far = MasterBoard.RemoteChild(child: BatchChild(sessionId: "f", environmentId: "env_mac", title: "Far", status: "idle", threadType: "prototype", provider: "claude", model: "m"), meta: nil)
        let all = rows(metas, remote: [far])
        // The host's list is the answer: ids by the batch's own naming, a far row as <env>:<sessionId>.
        #expect(BoardActions.doneRows(all, listed: ["watching", "env_mac:f"]).map(\.sessionId).sorted() == ["f", "watching"])
        // An explicit empty list keeps Archive done disabled.
        #expect(BoardActions.doneRows(all, listed: []).isEmpty)
        // An older host that sends no list: the status rule stands in.
        #expect(BoardActions.doneRows(all, listed: nil).map(\.sessionId).sorted() == ["f", "waiting-pick"])
        #expect(all.first(where: { $0.sessionId == "f" }).map(BoardActions.batchId) == "env_mac:f")
    }

    @Test("which rows each switch reaches: a far row where its host is paired, each on the host that runs it") func switches() {
        let metas = [
            meta("run", status: .running, createdAt: 1, masterId: "m"),
            meta("idle", status: .idle, createdAt: 2, masterId: "m"),
            meta("done", status: .done, createdAt: 3, masterId: "m"),
            meta("paused", status: .paused, createdAt: 4, masterId: "m"),
            meta("stopped", status: .stopped, createdAt: 5, masterId: "m")
        ]
        let far = MasterBoard.RemoteChild(child: BatchChild(sessionId: "f", environmentId: "env_mac", title: "Far", status: "running", threadType: nil, provider: "claude", model: "m"), meta: nil)
        // Another on a computer this phone is paired with: its meta is here, so a switch reaches it there.
        let near = MasterBoard.RemoteChild(child: BatchChild(sessionId: "g", environmentId: "env_pc", title: "Near", status: "running", threadType: nil, provider: "claude", model: "m"), meta: meta("g", status: .running, createdAt: 6))
        let all = rows(metas, remote: [far, near])
        #expect(BoardActions.doneRows(all).map(\.key) == ["idle", "done"])
        #expect(BoardActions.pausedRows(all).map(\.key) == ["paused"])
        let pausable = BoardActions.pausableRows(all)
        #expect(pausable.map(\.sessionId) == ["run", "g"])
        let hosts = BoardActions.byHost(pausable)
        #expect(hosts.map(\.environmentId) == [nil, "env_pc"])
        #expect(hosts.map { $0.rows.map(\.sessionId) } == [["run"], ["g"]])
    }

    @Test("the archive and pause confirms say what happens, with no clean-up clause (I R15)") func copy() {
        let done1 = BoardActions.archiveCopy(.done, count: 1)
        #expect(done1.title == "Archive 1 done thread?")
        #expect(done1.body == "They leave the board and stay in the archive list. The master stays.")
        #expect(done1.confirmLabel == "Archive 1")
        #expect(BoardActions.archiveCopy(.done, count: 3).title == "Archive 3 done threads?")
        let all = BoardActions.archiveCopy(.all, count: 7)
        #expect(all.title == "Archive all 7 threads?")
        #expect(all.body == "A running thread is stopped first. Every one leaves the board and stays in the archive list. The master stays.")
        let pause = BoardActions.pauseCopy(count: 3)
        #expect(pause.title == "Pause 3 running threads?")
        #expect(pause.body == "Each thread keeps its place and picks up where it was when you resume it.")
        #expect(pause.confirmLabel == "Pause 3")
        #expect(BoardActions.pauseCopy(count: 1).title == "Pause 1 running thread?")
    }

    @Test("the threads the batch may adopt: this project's free roots, oldest first") func adopt() {
        let master = meta("m", isMaster: true, projectId: "p")
        let metas = [
            master,
            meta("b", createdAt: 20, projectId: "p"),
            meta("a", createdAt: 10, projectId: "p"),
            meta("other", createdAt: 1, projectId: "q"),
            meta("gone", archived: true, createdAt: 2, projectId: "p"),
            meta("sub", parentId: "a", createdAt: 3, projectId: "p"),
            meta("taken", createdAt: 4, projectId: "p", masterId: "m2"),
            meta("boss", createdAt: 5, isMaster: true, projectId: "p")
        ]
        #expect(BoardActions.adoptCandidates(metas, master: master).map(\.id) == ["a", "b"])
        #expect(BoardActions.adoptCandidates(metas, master: meta("loose", isMaster: true)).isEmpty)
    }

    @Test("After lists every child oldest first; the 1M rule") func addSheet() {
        let metas = [meta("b", createdAt: 2, masterId: "m"), meta("a", createdAt: 1, masterId: "m")]
        #expect(BoardActions.afterChoices(rows(metas)).map(\.key) == ["a", "b"])
        let big = ModelInfo(id: "claude-fable-5-1", label: "Fable", reasoning: [], context: 1_000_000)
        let small = ModelInfo(id: "claude-haiku-5-5", label: "Haiku", reasoning: [], context: 200_000)
        #expect(BoardActions.supportsContext1m(provider: .claude, model: big))
        #expect(!BoardActions.supportsContext1m(provider: .claude, model: small))
        #expect(!BoardActions.supportsContext1m(provider: .codex, model: big))
        #expect(!BoardActions.supportsContext1m(provider: .claude, model: nil))
    }
}

@Suite struct HomeMasterTests {
    @Test("a batch child waiting on a question is a Needs-you row like any root") func needsYou() {
        let child = meta("c", status: .waiting, masterId: "m")
        #expect(HomeModel.needsYou([child]).map(\.meta.id) == ["c"])
    }

    @Test("a watching master and a queued child are not Running") func notLive() {
        #expect(!HomeModel.isLive(meta("m", status: .watching, isMaster: true)))
        #expect(!HomeModel.isLive(meta("q", status: .queued, masterId: "m")))
    }
}
