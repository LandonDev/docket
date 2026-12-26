import Testing
import TempCodeContract
@testable import TempCodeClient

@Suite struct CardStateTests {
    private func meta(status: SessionStatus, agents: [String] = [], liveWork: Bool? = nil, paused: Bool? = nil, canContinue: Bool? = nil) -> SessionMeta {
        SessionMeta(
            id: "a", parentId: nil, projectId: nil, workspaceId: nil, threadType: .chat, planPath: nil, provider: .claude,
            model: "claude-sonnet-5-5", reasoning: .low, agentType: .implementer, title: "a", cwd: "/repo", status: status,
            pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false,
            busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, statusDetail: nil,
            background: agents.isEmpty ? nil : SessionMeta.Background(tasks: [], agents: agents, batch: nil, watchingSince: nil),
            treeCanContinue: canContinue, treeHasLiveWork: liveWork, treeHasPaused: paused, createdAt: 1, updatedAt: 1
        )
    }

    @Test func `a settled root with live subagents reads watching`() {
        #expect(CardState.row(meta(status: .idle, agents: ["s1"])) == .watching)
        #expect(CardState.row(meta(status: .idle)) == .idle)
    }

    @Test func `tree flags move a root: live work works, a paused tree pauses, recovery fails`() {
        #expect(CardState.row(meta(status: .idle, liveWork: true)) == .working)
        #expect(CardState.row(meta(status: .running, paused: true)) == .paused)
        #expect(CardState.row(meta(status: .idle, canContinue: true)) == .failed)
    }

    @Test func `a reason reads as plain words, never markdown`() {
        #expect(InlineMarkdown.plain("a *b* c 2*3*4 my_var_x") == "a b c 2*3*4 my_var_x")
        #expect(InlineMarkdown.plain("Done: `Theme.ts` and **two** [files](https://x.dev/a)") == "Done: Theme.ts and two files")
    }
}
