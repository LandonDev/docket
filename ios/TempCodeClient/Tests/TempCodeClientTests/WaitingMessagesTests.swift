import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

@Suite struct QueueRulesTests {
    private func item(_ id: String, _ text: String = "go", stored: Bool? = nil, forward: Bool? = nil, order: Bool? = nil, model: String? = nil, files: Int = 0) -> QueuedMessage {
        QueuedMessage(id: id, text: text, ts: 1, model: model, attachments: files == 0 ? nil : (0..<files).map { Attachment(path: "/a\($0)", name: "a\($0)", kind: .file) }, stored: stored, forward: forward, order: order)
    }

    @Test func `a queued thread's stored first message is the transcript's`() {
        let items = [item("a", stored: true), item("b")]
        #expect(QueueRules.shown(items, status: .queued).map(\.id) == ["b"])
        #expect(QueueRules.shown(items, status: .idle).map(\.id) == ["a", "b"])
    }

    @Test func `a compact holds itself mid-turn and everything behind it always`() {
        let items = [item("a"), item("b", "/compact keep the plan"), item("c")]
        #expect(QueueRules.held(items, status: .running) == ["b", "c"])
        #expect(QueueRules.held(items, status: .idle) == ["c"])
        #expect(QueueRules.held([item("a", "/compact", forward: true), item("b", "/compactor")], status: .running).isEmpty)
    }

    @Test func `a paused thread's messages wait, and an order waits for his answer`() {
        #expect(QueueRules.held([item("a"), item("b")], status: .paused) == ["a", "b"])
        #expect(QueueRules.held([item("a", order: true), item("b")], status: .waiting) == ["a"])
        #expect(QueueRules.held([item("a", order: true)], status: .running).isEmpty)
    }

    @Test func `a hidden message keeps its place when the shown ones move`() {
        #expect(QueueRules.order([item("a", stored: true), item("b"), item("c")], shown: ["c", "b"]) == ["a", "c", "b"])
    }

    @Test func `a row says its own model and files, and nothing when it has neither`() {
        #expect(QueueRules.carries(item("a")) { $0 } == nil)
        #expect(QueueRules.carries(item("a", model: "opus", files: 1)) { $0.uppercased() } == "OPUS, 1 file")
        #expect(QueueRules.carries(item("a", files: 2)) { $0 } == "2 files")
    }
}
