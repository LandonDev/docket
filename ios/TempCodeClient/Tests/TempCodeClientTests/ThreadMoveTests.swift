import Testing
import TempCodeContract
@testable import TempCodeClient

@Suite struct ThreadMoveTests {
    @Test func blockers() {
        for status in [SessionStatus.idle, .error, .done] {
            #expect(ThreadMove.blocker(meta("s", status: status)) == nil)
        }
        let working = "the thread is working; stop it or wait for it to finish"
        #expect(ThreadMove.blocker(meta("s", status: .running)) == working)
        #expect(ThreadMove.blocker(meta("s", treeHasLiveWork: true)) == working)
        #expect(ThreadMove.blocker(meta("s"), sending: true) == working)
        #expect(ThreadMove.blocker(meta("s", status: .paused, treeHasLiveWork: true)) == "the thread is paused; stop it first")
        #expect(ThreadMove.blocker(meta("s", parentId: "p", status: .paused)) == "a subagent moves with its thread")
        #expect(ThreadMove.blocker(meta("s"), looksPinned: true) == "its looks stay on the computer that pinned them")
    }

    @Test func branchNote() {
        #expect(ThreadMove.previewParts(.init(branch: "topic", detached: false, dirty: 1)) ==
                ["Branch topic travels too", "1 uncommitted file travels too"])
        #expect(ThreadMove.previewParts(.init(branch: nil, detached: true, dirty: 2)) ==
                ["The checked-out commit travels too", "2 uncommitted files travel too"])
        #expect(ThreadMove.previewParts(.init(branch: nil, detached: false, dirty: 2)) ==
                ["No branch to carry", "2 uncommitted files stay behind"])
        #expect(ThreadMove.previewParts(.init(branch: nil, detached: false, dirty: 0)) == ["No branch to carry"])
    }
}
