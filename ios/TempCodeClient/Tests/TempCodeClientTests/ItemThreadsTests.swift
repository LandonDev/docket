import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// The threads about an item (`workLinks:byEntity`): which show, in what order, under what name.
@Suite struct ItemThreadsTests {
    private func link(_ thread: String, host: String = "box", title: String = "Kept title", state: String = "open", at: Double) -> ItemLink {
        ItemLink(threadId: thread, host: host, title: title, state: state, at: at)
    }

    @Test func `LifeOS's row decodes, its sector and entity left unread`() throws {
        let json = #"[{"threadId":"s1","host":"box","title":"Book the arena","state":"done","at":17,"sector":"purdue","entity":{"table":"tasks","id":"t1"}}]"#
        #expect(try JSONDecoder().decode([ItemLink].self, from: Data(json.utf8)) == [link("s1", title: "Book the arena", state: "done", at: 17)])
    }

    @Test func `open threads come first, then the newest, each once`() {
        let rows = ItemThreads.rows([link("old", at: 1), link("done", state: "done", at: 9), link("new", at: 5), link("old", at: 0)]) { _, _ in .unheard }
        #expect(rows.map(\.sessionId) == ["new", "old", "done"])
        #expect(rows.map(\.done) == [false, false, true])
    }

    @Test func `a thread goes by its name now, and one nothing here can open is left out`() {
        let rows = ItemThreads.rows([link("here", at: 4), link("asleep", host: "mac", at: 3), link("deleted", at: 2), link("far", host: "other", at: 1)]) { host, id in
            switch (host, id) {
            case ("box", "here"): .here(title: "Renamed since")
            case ("box", _): .gone
            case ("mac", _): .unheard
            default: .unpaired
            }
        }
        #expect(rows.map(\.title) == ["Renamed since", "Kept title"])
        #expect(rows.map(\.environmentId) == ["box", "mac"])
    }

    @Test func `the kinds LifeOS links ask for their threads, a person and a file do not`() {
        #expect(ItemThreads.entity(ChipWords.lifeos(.mail, table: .mailThreads, id: "m1", label: "Hold")) == .init(table: "mailThreads", id: "m1"))
        #expect(ItemThreads.entity(ChipWords.lifeos(.chat, table: .chats, id: "c1", label: "Dana Lee in Slack")) == .init(table: "chats", id: "c1"))
        #expect(ItemThreads.entity(ChipWords.lifeos(.person, table: .people, id: "p1", label: "Dana Lee")) == nil)
        #expect(ItemThreads.entity(ChipWords.lifeos(.task, table: .tasks, id: "", label: "None")) == nil)
    }
}
