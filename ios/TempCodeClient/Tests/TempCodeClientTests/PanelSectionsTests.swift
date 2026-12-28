import Foundation
import Testing
@testable import TempCodeClient

/// The desk's right panel (docs/IOS-DESIGN.md "The panel"): which sections a thread has, the one shown first,
/// when the column is drawn, the Panel button's dot and the memory of his choice per thread.
@Suite struct PanelSectionsTests {
    private func listed(_ facts: PanelFacts, visit: Bool = false) -> [PanelSection] {
        PanelSections.sections(for: facts, shownThisVisit: visit)
    }

    // MARK: - the sections

    @Test func `the sections keep the desktop's order, titles and glyphs`() {
        #expect(PanelSection.allCases == [.agents, .results, .changes, .notes])
        #expect(PanelSection.allCases.map(\.title) == ["Agents", "Results", "Changes", "Notes"])
        #expect(PanelSection.allCases.map(\.glyph) == ["Users", "Outbox", "GitCompare", "StickyNote"])
    }

    @Test func `a chat with agents lists them, and Notes to write the first note in`() {
        #expect(listed(PanelFacts(agents: 3)) == [.agents, .notes])
    }

    @Test func `a Work thread with results lists Results, never Changes`() {
        #expect(listed(PanelFacts(results: 2, work: true)) == [.results, .notes])
        // A job is not a checkout: what it edited is not offered as Changes.
        #expect(listed(PanelFacts(results: 2, work: true, changedFiles: 4)) == [.results, .notes])
    }

    @Test func `a repo's thread that made something for its job lists Results too, beside its changes`() {
        #expect(listed(PanelFacts(results: 2)) == [.results, .notes])
        #expect(listed(PanelFacts(results: 2, changedFiles: 1)) == [.results, .changes, .notes])
    }

    @Test func `a board that lists the changes keeps them, and the panel offers none`() {
        #expect(listed(PanelFacts(changedFiles: 5, boardListsChanges: true)) == [])
        #expect(listed(PanelFacts(agents: 1, changedFiles: 5, boardListsChanges: true)) == [.agents, .notes])
    }

    @Test func `a chat that edited files lists Changes`() {
        #expect(listed(PanelFacts(changedFiles: 2)) == [.changes, .notes])
    }

    @Test func `written notes alone list Notes`() {
        #expect(listed(PanelFacts(notesWritten: true)) == [.notes])
    }

    @Test func `a plain chat lists nothing, until his press opens the panel on Notes for the visit`() {
        #expect(listed(PanelFacts()) == [])
        #expect(listed(PanelFacts(), visit: true) == [.notes])
    }

    @Test func `everything at once comes in the head's order`() {
        #expect(listed(PanelFacts(agents: 1, results: 1, work: true, notesWritten: true)) == [.agents, .results, .notes])
        #expect(listed(PanelFacts(agents: 1, changedFiles: 1, notesWritten: true)) == [.agents, .changes, .notes])
    }

    @Test func `a subagent's own facts list nothing: its screen draws its root's`() {
        #expect(listed(PanelFacts(root: false, agents: 2, changedFiles: 3, notesWritten: true), visit: true) == [])
    }

    // MARK: - the default

    @Test func `the default is Agents, else Changes, else Notes`() {
        #expect(PanelSections.defaultSection(in: [.agents, .changes, .notes]) == .agents)
        #expect(PanelSections.defaultSection(in: [.changes, .notes]) == .changes)
        #expect(PanelSections.defaultSection(in: [.notes]) == .notes)
        #expect(PanelSections.defaultSection(in: []) == nil)
    }

    @Test func `Results is never the default unless it is all there is`() {
        #expect(PanelSections.defaultSection(in: [.results, .notes]) == .notes)
        #expect(PanelSections.defaultSection(in: [.agents, .results, .notes]) == .agents)
        #expect(PanelSections.defaultSection(in: [.results]) == .results)
        #expect(PanelSections.section(chosen: nil, facts: PanelFacts(results: 4, work: true)) == .notes)
    }

    @Test func `his choice is kept while its section is listed`() {
        let facts = PanelFacts(agents: 2, changedFiles: 1)
        #expect(PanelSections.section(chosen: .changes, facts: facts) == .changes)
        #expect(PanelSections.section(chosen: .notes, facts: facts) == .notes)
        #expect(PanelSections.section(chosen: nil, facts: facts) == .agents)
    }

    @Test func `a choice whose section left gives way to the default`() {
        // He chose Changes; then the thread grew a board that lists them.
        #expect(PanelSections.section(chosen: .changes, facts: PanelFacts(agents: 1, changedFiles: 1, boardListsChanges: true)) == .agents)
        // He chose Results on a thread that has none.
        #expect(PanelSections.section(chosen: .results, facts: PanelFacts(changedFiles: 1)) == .changes)
        #expect(PanelSections.section(chosen: .agents, facts: PanelFacts()) == nil)
    }

    // MARK: - drawn, and the dot

    @Test func `the column is drawn where there is something to show`() {
        #expect(PanelSections.drawn(facts: PanelFacts(agents: 1)))
        #expect(PanelSections.drawn(facts: PanelFacts(results: 1, work: true)))
        #expect(PanelSections.drawn(facts: PanelFacts(changedFiles: 1)))
        #expect(PanelSections.drawn(facts: PanelFacts(notesWritten: true)))
        #expect(!PanelSections.drawn(facts: PanelFacts()))
        #expect(!PanelSections.drawn(facts: PanelFacts(changedFiles: 3, boardListsChanges: true)))
    }

    @Test func `once shown in a visit the column stays for the visit`() {
        #expect(PanelSections.drawn(facts: PanelFacts(), shownThisVisit: true))
        // Its agents finished and were archived while he looked: the column does not vanish under him.
        #expect(PanelSections.drawn(facts: PanelFacts(agents: 0), shownThisVisit: true))
    }

    @Test func `the Panel button carries the dot while the panel is shut and an agent waits`() {
        #expect(PanelSections.needsYouDot(panelShown: false, agentsWaiting: 1))
        #expect(!PanelSections.needsYouDot(panelShown: true, agentsWaiting: 2))
        #expect(!PanelSections.needsYouDot(panelShown: false, agentsWaiting: 0))
    }

    // MARK: - the toggle

    @Test func `the window's toggle is on the first time and keeps what was saved`() {
        #expect(PanelToggle.key == "desk.panel.shown")
        #expect(PanelToggle(saved: nil).shown)
        #expect(!PanelToggle(saved: false).shown)
        #expect(PanelToggle(saved: true).shown)
        // A value of another type under the key reads as the first time.
        #expect(PanelToggle(saved: "no").shown)
        var toggle = PanelToggle()
        toggle.toggle()
        #expect(!toggle.shown)
    }

    // MARK: - the memory

    private func thread(_ n: Int, host: String = "box") -> PanelMemory.Thread {
        PanelMemory.Thread(host: host, session: "s\(n)")
    }

    @Test func `the memory keeps his choice per thread`() {
        #expect(PanelMemory.key == "desk.panel.sections")
        var memory = PanelMemory()
        #expect(memory.chosen(for: thread(1)) == nil)
        memory.choose(.notes, for: thread(1))
        memory.choose(.changes, for: thread(1))
        #expect(memory.chosen(for: thread(1)) == .changes)
        #expect(memory.count == 1)
    }

    @Test func `the same thread id on two hosts is two threads`() {
        var memory = PanelMemory()
        memory.choose(.notes, for: thread(1, host: "box"))
        memory.choose(.agents, for: thread(1, host: "mac"))
        #expect(memory.chosen(for: thread(1, host: "box")) == .notes)
        #expect(memory.chosen(for: thread(1, host: "mac")) == .agents)
    }

    @Test func `the memory holds 200 threads and drops the least recently chosen first`() {
        var memory = PanelMemory()
        for n in 0..<PanelMemory.limit { memory.choose(.notes, for: thread(n)) }
        #expect(memory.count == 200)
        // Choosing again makes s0 the newest, so s1 is the oldest now.
        memory.choose(.agents, for: thread(0))
        memory.choose(.notes, for: thread(200))
        #expect(memory.count == 200)
        #expect(memory.chosen(for: thread(1)) == nil)
        #expect(memory.chosen(for: thread(0)) == .agents)
        #expect(memory.chosen(for: thread(200)) == .notes)
        #expect(memory.threads.first == thread(2))
        #expect(memory.threads.last == thread(200))
    }

    @Test func `the memory comes back whole from its save, in its order`() {
        var memory = PanelMemory()
        memory.choose(.notes, for: thread(1))
        memory.choose(.changes, for: thread(2, host: "mac"))
        let back = PanelMemory(data: memory.data())
        #expect(back == memory)
        #expect(back.threads == [thread(1), thread(2, host: "mac")])
    }

    @Test func `a save that does not read, or another version's, comes back empty`() {
        #expect(PanelMemory(data: nil).count == 0)
        #expect(PanelMemory(data: Data("not json".utf8)).count == 0)
        #expect(PanelMemory(data: Data(#"{"version":2,"entries":[{"host":"box","session":"s1","section":"notes"}]}"#.utf8)).count == 0)
        #expect(PanelMemory(data: Data(#"{"entries":[]}"#.utf8)).count == 0)
    }

    @Test func `one bad row in a save is dropped alone`() {
        let saved = #"{"version":1,"entries":[{"host":"box","session":"s1","section":"debug"},{"host":"box","section":"notes"},{"host":"box","session":"s2","section":"agents","pinned":true}]}"#
        let memory = PanelMemory(data: Data(saved.utf8))
        // A section this build does not know, and a row missing its thread, go; an unknown field is ignored.
        #expect(memory.threads == [thread(2)])
        #expect(memory.chosen(for: thread(2)) == .agents)
    }
}
