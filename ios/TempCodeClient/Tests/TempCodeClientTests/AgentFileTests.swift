import Testing
import TempCodeContract
@testable import TempCodeClient

/// The row under a Work subagent's identity (`AgentFile.item`): the newest thing's item, open in the root's pane, or none.
@Suite struct AgentFileTests {
    private func item(_ id: String, _ state: CanvasItem.State = .open) -> CanvasItem {
        CanvasItem(id: id, sessionId: "root", workspaceId: "w1", kind: .sheet, title: "Budget.tcsheet", source: .file(.init(host: "h1", path: "/w/Budget.tcsheet")), state: state, position: 0, rev: 1, createdAt: 0, updatedAt: 0)
    }

    private func working(_ items: String?...) -> SessionMeta.Working {
        .init(things: items.enumerated().map { .init(ref: "r\($0.offset)", kind: .sheet, item: $0.element, effect: .write) })
    }

    @Test func `the newest thing's open item is the row`() {
        #expect(AgentFile.item(working("i2", "i1"), in: [item("i1"), item("i2")])?.id == "i2")
    }

    @Test func `a newest thing with no item draws nothing, even when an older one has one`() {
        #expect(AgentFile.item(working(nil, "i1"), in: [item("i1")]) == nil)
    }

    @Test func `a stale or closed item draws nothing`() {
        #expect(AgentFile.item(working("gone"), in: [item("i1")]) == nil)
        #expect(AgentFile.item(working("i1"), in: [item("i1", .closed)]) == nil)
        #expect(AgentFile.item(working("i1"), in: [item("i1", .unknown("later"))]) == nil)
    }

    @Test func `no record, an empty record or a pane not yet loaded draws nothing`() {
        #expect(AgentFile.item(nil, in: [item("i1")]) == nil)
        #expect(AgentFile.item(.init(things: []), in: [item("i1")]) == nil)
        #expect(AgentFile.item(working("i1"), in: []) == nil)
    }
}
