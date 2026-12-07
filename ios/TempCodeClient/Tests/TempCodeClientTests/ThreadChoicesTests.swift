import Testing
import TempCodeContract
@testable import TempCodeClient

@Suite struct ThreadChoicesTests {
    @Test("no picker offers orchestration") func retired() {
        #expect(!ThreadChoices.startable.contains(.orchestration))
        #expect(!ThreadChoices.addTypes(work: false).contains(.orchestration))
        #expect(!ThreadChoices.addTypes(work: true).contains(.orchestration))
        #expect(!(ThreadChoices.first + ThreadChoices.others).contains { $0.type == .orchestration })
    }

    @Test("a draft offers Chat, Master and Prototype first, then every other startable type once") func draft() {
        #expect(ThreadChoices.first.map(\.id) == ["chat", "master", "prototype"])
        #expect(ThreadChoices.others.map(\.type) == [.planning, .projectPlan, .implementation, .research])
        let all = ThreadChoices.first + ThreadChoices.others
        #expect(Set(all.map(\.id)).count == all.count)
        #expect(Set(all.map(\.type)) == Set(ThreadChoices.startable))
    }

    @Test("Master is a chat born pinned; a pin on another type counts for nothing") func master() {
        #expect(ThreadChoices.master.type == .chat && ThreadChoices.master.master)
        #expect(ThreadChoices.Pick(type: .chat, master: true) == ThreadChoices.master)
        #expect(ThreadChoices.Pick(type: .chat, master: false) == ThreadChoices.chat)
        #expect(ThreadChoices.Pick(type: .prototype, master: true) == ThreadChoices.prototype)
        #expect(ThreadChoices.Pick(type: .planning, master: true).id == "planning")
    }

    @Test("a master's add sheet lists the desktop's types; a Work master's, chats and research") func add() {
        #expect(ThreadChoices.addTypes(work: false) == [.chat, .implementation, .planning, .research, .prototype, .projectPlan])
        #expect(ThreadChoices.addTypes(work: true) == [.chat, .research])
        #expect(ThreadChoices.firstAddType(work: false) == .implementation)
        #expect(ThreadChoices.firstAddType(work: true) == .chat)
    }
}
