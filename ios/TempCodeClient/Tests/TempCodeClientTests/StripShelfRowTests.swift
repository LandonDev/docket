import Foundation
import Testing
@testable import TempCodeClient

/// The strip's second row (`ThreadStripRules.shelfRow`): in the desk it is held where the project had a shelf, so
/// roots arriving after first paint never move the thread under it, and a project with none draws one row.
@Suite struct StripShelfRowTests {
    @Test func `the desk draws the row at first paint where the project had a shelf, before its roots arrive`() {
        #expect(ThreadStripRules.shelfRow(split: true, desk: true, shelf: false, held: true))
    }

    @Test func `the desk draws one row for a project with no shelf`() {
        #expect(!ThreadStripRules.shelfRow(split: true, desk: true, shelf: false, held: false))
    }

    @Test func `chips draw the row, held or not`() {
        #expect(ThreadStripRules.shelfRow(split: true, desk: true, shelf: true, held: false))
        #expect(ThreadStripRules.shelfRow(split: true, desk: false, shelf: true, held: false))
    }

    @Test func `the split under the desk follows its chips alone, as before`() {
        #expect(!ThreadStripRules.shelfRow(split: true, desk: false, shelf: false, held: true))
    }

    @Test func `the stack never draws it`() {
        #expect(!ThreadStripRules.shelfRow(split: false, desk: true, shelf: true, held: true))
    }
}

@Suite struct StripShelfMemoryTests {
    @Test func `a project remembers its shelf until one is drawn without`() {
        var memory = StripShelfMemory()
        #expect(!memory.had("link:pl_a"))
        memory.drew("link:pl_a", shelf: true)
        #expect(memory.had("link:pl_a"))
        memory.drew("link:pl_a", shelf: false)
        #expect(!memory.had("link:pl_a"))
    }

    @Test func `it survives a save and holds at most the bound, the oldest dropped first`() {
        var memory = StripShelfMemory()
        for index in 0...StripShelfMemory.limit { memory.drew("p\(index)", shelf: true) }
        #expect(memory.count == StripShelfMemory.limit)
        #expect(!memory.had("p0"))
        let saved = StripShelfMemory(data: memory.data())
        #expect(saved == memory)
        #expect(saved.had("p\(StripShelfMemory.limit)"))
    }

    @Test func `drawing again makes a project the newest`() {
        var memory = StripShelfMemory()
        for index in 0..<StripShelfMemory.limit { memory.drew("p\(index)", shelf: true) }
        memory.drew("p0", shelf: true)
        memory.drew("new", shelf: true)
        #expect(memory.had("p0"))
        #expect(!memory.had("p1"))
    }

    @Test func `anything but its own data is an empty memory`() {
        #expect(StripShelfMemory(data: nil).count == 0)
        #expect(StripShelfMemory(data: Data("nope".utf8)).count == 0)
    }
}

/// A desk visit of a project's strip (`StripShelfVisit`): what it holds, and what it tells the memory.
@Suite struct StripShelfVisitTests {
    @Test func `a strip reused for another project reads that project's memory, never the last one's latch`() {
        var a = StripShelfVisit(project: "A", remembered: true)
        _ = a.saw(desk: true, shelf: true, answered: true)
        #expect(StripShelfVisit.held(a, project: "A") { false })
        #expect(!StripShelfVisit.held(a, project: "B") { false })
        #expect(StripShelfVisit.held(nil, project: "B") { true })
    }

    @Test func `a remembered yes holds the row through the visit, before the hosts answer and after the shelf empties`() {
        var visit = StripShelfVisit(project: "A", remembered: true)
        let told1 = visit.saw(desk: true, shelf: false, answered: false)
        #expect(!told1)
        #expect(StripShelfVisit.held(visit, project: "A") { false })
        #expect(visit.ending == nil) // the roots never came: the memory keeps its yes
    }

    @Test func `the first chip on the desk's shelf tells the memory yes, once`() {
        var visit = StripShelfVisit(project: "A", remembered: false)
        let told2 = visit.saw(desk: true, shelf: true, answered: true)
        #expect(told2)
        let told3 = visit.saw(desk: true, shelf: true, answered: true)
        #expect(!told3)
        let told4 = visit.saw(desk: true, shelf: false, answered: true)
        #expect(!told4)
        #expect(StripShelfVisit.held(visit, project: "A") { false })
        #expect(visit.ending == true)
    }

    @Test func `a linked project left before its other host answered keeps its remembered yes`() {
        var visit = StripShelfVisit(project: "link:A", remembered: true)
        // The local host's live root is drawn; the other host's settled root has not come.
        let told = visit.saw(desk: true, shelf: false, answered: false)
        #expect(!told)
        #expect(StripShelfVisit.held(visit, project: "link:A") { false })
        #expect(visit.ending == nil)
    }

    @Test func `a remembered yes is cleared only at the end of a desk visit that drew no shelf after every host answered`() {
        var visit = StripShelfVisit(project: "A", remembered: true)
        _ = visit.saw(desk: true, shelf: false, answered: true)
        #expect(StripShelfVisit.held(visit, project: "A") { false })
        #expect(visit.ending == false)
    }

    @Test func `a visit outside the desk writes nothing`() {
        var visit = StripShelfVisit(project: "A", remembered: true)
        let told5 = visit.saw(desk: false, shelf: true, answered: true)
        #expect(!told5)
        let told6 = visit.saw(desk: false, shelf: false, answered: true)
        #expect(!told6)
        #expect(visit.ending == nil)
    }
}
