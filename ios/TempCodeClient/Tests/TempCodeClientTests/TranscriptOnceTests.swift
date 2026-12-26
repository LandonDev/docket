import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// Every reply and every message shows once: rows as a host writes them, through the fold and the transcript runner.
private func row(_ seq: Int, _ event: AgentEvent) -> EventRow {
    EventRow(sessionId: "s", seq: seq, ts: seq * 100, event: event)
}

private func thought(_ text: String, _ block: Double, delta: Bool, msg: String = "m1") -> AgentEvent {
    .thinking(ThinkingEvent(text: text, delta: delta, msgId: msg, blockIndex: block))
}

private func prose(_ text: String, _ block: Double, delta: Bool, msg: String = "m1") -> AgentEvent {
    .assistantText(AssistantTextEvent(text: text, delta: delta, msgId: msg, blockIndex: block))
}

private func said(_ text: String) -> AgentEvent { .userText(UserTextEvent(text: text)) }

private func replies(_ fold: ThreadFold) -> [String] {
    fold.items.compactMap { if case .assistant(let block) = $0.item { block.text } else { nil } }
}

/// A thought, a reply, a second thought and a second reply of one message: each streams under its own number and
/// ends in a whole row numbered 0, as Claude Code sends them.
private let claude: [EventRow] = [
    row(1, said("Fix the build")),
    row(2, thought("Look ", 0, delta: true)), row(3, thought("Look first.", 0, delta: false)),
    row(4, prose("Reading ", 1, delta: true)), row(5, prose("the log.", 1, delta: true)),
    row(6, prose("Reading the log.", 0, delta: false)),
    row(7, thought("A path.", 2, delta: true)), row(8, thought("A path.", 0, delta: false)),
    row(9, prose("The path ", 3, delta: true)), row(10, prose("The path was wrong.", 0, delta: false)),
]

@MainActor
@Suite struct TranscriptOnceTests {
    private func expectClean(_ scenario: TranscriptScenario) {
        let report = ScenarioRunner.run(scenario)
        #expect(report.violations == [], "\(scenario.name)")
        #expect(report.checked.contains(.once))
    }

    @Test func `a reply that streams after a thought ends as the one row it streamed in`() {
        var fold = ThreadFold()
        for row in claude { fold.apply(row) }
        #expect(replies(fold) == ["Reading the log.", "The path was wrong."])
        #expect(fold.items.allSatisfy { if case .assistant(let block) = $0.item { !block.streaming } else { true } })
        // Each whole row finds its own reply, for a search hit on it.
        #expect(fold.entryID(for: claude[5]) == 4)
        #expect(fold.entryID(for: claude[9]) == 9)
        #expect(ThreadFold.fold(claude) == fold)
    }

    @Test func `it shows once at every push, and after the turn was cut before its whole row`() {
        expectClean(TranscriptScenario("claude's own numbers", pushes: [.init(atMs: 0, "send", .send("Fix the build"))]
            + claude.enumerated().map { .init(atMs: 100 + $0.offset * 200, "row \($0.element.seq)", .rows([$0.element])) }))
        var fold = ThreadFold()
        for row in claude.prefix(5) { fold.apply(row) }
        fold.apply(row(6, .status(StatusEvent(status: .idle))))
        fold.apply(row(7, prose("Reading the log.", 0, delta: false)))
        #expect(replies(fold) == ["Reading the log."])
    }

    @Test func `errors cleared mid-reply leave it one reply`() {
        var fold = ThreadFold()
        for next in [
            row(1, said("Go")), row(2, .error(ErrorEvent(message: "Overloaded"))),
            row(3, prose("Half a ", 0, delta: true)), row(4, .errorsCleared(ErrorsClearedEvent())),
            row(5, prose("reply.", 0, delta: true)), row(6, prose("Half a reply.", 0, delta: false)),
        ] { fold.apply(next) }
        #expect(replies(fold) == ["Half a reply."])
        #expect(fold.items.count == 2)
    }

    @Test func `the same words sent twice are two turns, whatever a resume repeats`() {
        let history = [row(1, said("yes")), row(2, prose("Done.", 0, delta: false, msg: "m0")), row(3, .turnComplete(TurnCompleteEvent()))]
        expectClean(TranscriptScenario("yes, twice", history: history, pushes: [
            .init(atMs: 0, "send", .send("yes")),
            .init(atMs: 20, "send again", .send("yes")),
            .init(atMs: 40, "a page that overlaps", .page(history, reset: false)),
            .init(atMs: 60, "the first echo", .rows([row(4, said("yes"))])),
            .init(atMs: 80, "the page again", .page(history + [row(4, said("yes"))], reset: false)),
        ]))
        var state = ThreadState()
        state.append(history, trim: false)
        _ = state.addPending(text: "yes", sentAt: 400)
        _ = state.addPending(text: "yes", sentAt: 401)
        state.settle(history)
        #expect(state.pending.count == 2, "an earlier yes is not the echo")
        state.append([row(4, said("yes"))], trim: false)
        state.settle([row(4, said("yes"))])
        state.settle([row(4, said("yes"))])
        #expect(state.pending.count == 1, "one echo ends one turn")
        state.append([row(5, said("yes"))], trim: false)
        state.settle([row(5, said("yes"))])
        #expect(state.pending.isEmpty)
        #expect(state.entries.count { if case .user = $0.item { true } else { false } } == 3)
    }

    @Test(arguments: [("Look at this ", "Look at this"), ("Look at this", "Look at this\n\n[Picture: photo.png]"), ("", "")])
    func `a message the host trimmed or wrote a line beside ends its own pending row`(_ sent: String, _ echo: String) {
        var state = ThreadState()
        state.append([row(1, said("Earlier"))], trim: false)
        let turn = state.addPending(text: sent, sentAt: 100)
        state.append([row(2, said("From his Mac")), row(3, said(echo))], trim: false)
        state.settle([row(2, said("From his Mac")), row(3, said(echo))])
        #expect(state.pending.isEmpty)
        #expect(state.fold.items.map(\.key) == [1, 2, turn.key])
    }

    @Test func `a host that lost rows gives their numbers away, and the echo is still found`() {
        var state = ThreadState()
        state.append((1...9).map { row($0, prose("Line \($0)", 0, delta: false, msg: "m\($0)")) }, trim: false)
        _ = state.addPending(text: "Go on", sentAt: 950)
        // The host died having written up to 6; the message is its row 8 now.
        var log = (1...6).map { row($0, prose("Line \($0)", 0, delta: false, msg: "m\($0)")) }
        log.append(EventRow(sessionId: "s", seq: 7, ts: 5_000, event: .status(StatusEvent(status: .idle))))
        log.append(EventRow(sessionId: "s", seq: 8, ts: 5_100, event: said("Go on")))
        state.replaceRows(with: EventsPage(rows: log, moreBefore: false, moreAfter: false, reset: true))
        #expect(state.pending.isEmpty)
        #expect(state.entries.count { if case .user = $0.item { true } else { false } } == 1)
    }

    @Test func `older rows that hold a reply's first pieces leave it on the row it is drawn in`() {
        var state = ThreadState()
        state.append(Array(claude[4...]), trim: false)
        let before = state.fold.items.map(\.key)
        state.rows = claude
        state.refold()
        #expect(replies(state.fold) == ["Reading the log.", "The path was wrong."])
        #expect(Array(state.fold.items.map(\.key).suffix(before.count)) == before)
        // The same while it still streams.
        var live = ThreadState()
        live.append([claude[4]], trim: false)
        live.rows = Array(claude[...4])
        live.refold()
        #expect(live.fold.items.last?.key == 5)
        live.append([claude[5]], trim: false)
        live.refold()
        #expect(live.fold.items.last?.key == 5)
        #expect(replies(live.fold) == ["Reading the log."])
    }

    /// Away for a moment (the socket stays), long enough to lose it (a page of the gap) and longer than the gap page
    /// holds (a fresh tail), at every point of a turn, with the page the host sends: pieces a whole row replaces left out.
    @Test(arguments: [false, true])
    func `coming back at any point of a turn shows every row once`(_ reset: Bool) {
        let turn = claude + [row(11, .turnComplete(TurnCompleteEvent()))]
        for away in 1..<turn.count {
            for back in away...turn.count {
                let gap = turn[(reset ? 0 : away)..<back].filter { ![4, 9].contains($0.seq) || !reset }
                expectClean(TranscriptScenario("away after \(away), back at \(back), reset \(reset)", history: [], pushes: [
                    .init(atMs: 0, "before", .rows(Array(turn[..<away]))),
                    .init(atMs: 5_000, "back", .page(reset ? Array(turn[..<back]) : Array(gap), reset: reset)),
                    .init(atMs: 5_200, "live again", .rows(Array(turn[back...]))),
                ]))
            }
        }
    }

    @Test func `a steer and older pages mid-reply keep every row once`() {
        let older = (1...40).map { row($0, prose("Old \($0)", 0, delta: false, msg: "o\($0)")) }
        func at(_ seq: Int, _ event: AgentEvent) -> EventRow { row(100 + seq, event) }
        expectClean(TranscriptScenario("steer and history", pushes: [
            .init(atMs: 0, "send", .send("Go")),
            .init(atMs: 40, "echo", .rows([at(1, said("Go"))])),
            .init(atMs: 200, "pieces", .rows([at(2, prose("One ", 1, delta: true)), at(3, prose("two ", 1, delta: true))])),
            .init(atMs: 300, "steer", .send("Stop at two")),
            .init(atMs: 340, "steer echo", .rows([at(4, .userText(UserTextEvent(text: "Stop at two", steerId: "x")))])),
            .init(atMs: 400, "older page", .history(older)),
            .init(atMs: 500, "the rest", .rows([at(5, prose("three.", 1, delta: true))])),
            .init(atMs: 600, "whole", .rows([at(6, prose("One two three.", 0, delta: false))])),
            .init(atMs: 700, "older again", .refold),
            .init(atMs: 800, "close", .rows([at(7, .turnComplete(TurnCompleteEvent()))])),
        ]))
    }
}
