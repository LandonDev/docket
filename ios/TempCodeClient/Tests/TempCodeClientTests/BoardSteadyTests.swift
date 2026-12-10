import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

// What keeps the board still and cheap (docs/IOS-DESIGN.md "Master: the batch is the hero"): the archive's edge
// given out with the summary that moved it, the pages' revision, the estimate's one compile, words that tick at
// one width, and a host named only once its kind is known.

private func update(_ at: Int, _ text: String = "s", summary: Int? = nil) -> TimelineEntry {
    TimelineEntry(kind: .status, at: at, text: text, summary: summary.map { TimelineEntry.Summary(through: $0, count: 3) })
}

private func line(_ at: Int) -> TimelineEntry {
    TimelineEntry(kind: .landed, at: at, sessionId: "x", title: "X")
}

private func pages(_ entries: [TimelineEntry], before: Int? = nil) -> BoardTimeline.Pages {
    BoardTimeline.Pages(entries: entries, before: before, read: true)
}

@Suite struct BoardSummaryEdgeTests {
    /// The update the head shows, and the edge of the summary that archives it.
    private let shown = FeedSummary(through: 100)
    private let moved = FeedSummary(through: 900)

    @Test("an edge that moved before its summary's own update arrived is held back, and the head keeps its sentence") func held() {
        // The answer said the edge; its rows were read a moment before the summary was written.
        let lacking = pages([update(900), update(800)])
        #expect(BoardTimeline.lacksSummary(lacking, through: 900))
        let given = BoardTimeline.shownSummary(moved, shown: shown, pages: lacking, settled: 100)
        #expect(given == shown)
        // So the head's update is not one a summary covers, and nothing blanks while the summary is read.
        let head = BoardAccount.head(MasterStatus(line: "s", at: 900, movedAt: nil, stale: false), entries: lacking.entries)
        #expect(!BoardAccount.headCovered(head, summary: given))
        #expect(BoardAccount.headCovered(head, summary: moved))
    }

    @Test("a held edge still says at once that a summary is being written") func askingIsLive() {
        let asking = FeedSummary(through: 900, asking: .init(at: 1000, until: 181_000))
        let given = BoardTimeline.shownSummary(asking, shown: shown, pages: pages([update(900)]), settled: 100)
        #expect(given == FeedSummary(through: 100, asking: .init(at: 1000, until: 181_000)))
        // And that none is, once the host says so.
        #expect(BoardTimeline.shownSummary(moved, shown: given, pages: pages([update(900)]), settled: 100) == shown)
    }

    @Test("the edge is given out when a page that holds the summary lands") func released() {
        let whole = pages([update(950, "All of it, in one.", summary: 900), update(900), update(800)])
        #expect(!BoardTimeline.lacksSummary(whole, through: 900))
        #expect(BoardTimeline.shownSummary(moved, shown: shown, pages: whole, settled: 100) == moved)
    }

    @Test("a read of the newest page asked after the edge was heard ends the hold, with the summary or without") func settled() {
        // A summary too far back for the pages to hold (a page of thread lines alone): no reason to keep the old edge.
        let lines = pages([line(990), line(980)], before: 980)
        #expect(BoardTimeline.lacksSummary(lines, through: 900))
        #expect(BoardTimeline.shownSummary(moved, shown: shown, pages: lines, settled: 100) == shown)
        #expect(BoardTimeline.shownSummary(moved, shown: shown, pages: lines, settled: 900) == moved)
    }

    @Test("the host's first word, an edge that did not move and a host with no Summarize are given as they are") func plain() {
        let lacking = pages([update(900)])
        #expect(BoardTimeline.shownSummary(moved, shown: nil, pages: lacking, settled: 0) == moved)
        #expect(BoardTimeline.shownSummary(shown, shown: shown, pages: lacking, settled: 0) == shown)
        #expect(BoardTimeline.shownSummary(nil, shown: nil, pages: lacking, settled: 0) == nil)
        // Before the first answer nothing is held: there are no pages to lack a row.
        #expect(BoardTimeline.shownSummary(moved, shown: shown, pages: BoardTimeline.Pages(), settled: 0) == moved)
    }
}

@Suite struct BoardPagesRevisionTests {
    @Test("the revision moves when the pages change, and only then") func revision() {
        var held = BoardTimeline.Held()
        #expect(held.revision == 0)
        #expect(!held.pages.read)
        // The first answer, even an empty one, is a change: the pages are read now.
        held = held.laying(BoardTimeline.withHead(held.pages, BatchTimeline(entries: [], before: nil)))
        #expect(held.revision == 1)
        #expect(held.pages.read)
        held = held.laying(BoardTimeline.withHead(held.pages, BatchTimeline(entries: [update(20), update(10)], before: 10)))
        #expect(held.revision == 2)
        // The newest page read again with nothing new changes nothing.
        let same = held.laying(BoardTimeline.withHead(held.pages, BatchTimeline(entries: [update(20), update(10)], before: 10)))
        #expect(same == held)
        #expect(same.revision == 2)
        // A new update at the head, then an older page, are each one change.
        held = held.laying(BoardTimeline.withHead(held.pages, BatchTimeline(entries: [update(30), update(20)], before: 20)))
        #expect(held.revision == 3)
        #expect(held.pages.entries.map(\.at) == [30, 20, 10])
        held = held.laying(BoardTimeline.withOlder(held.pages, BatchTimeline(entries: [update(5)], before: nil)))
        #expect(held.revision == 4)
        #expect(held.pages.entries.map(\.at) == [30, 20, 10, 5])
        // An older page that repeats what is held moves only the cursor it brought; the same cursor moves nothing.
        #expect(held.laying(BoardTimeline.withOlder(held.pages, BatchTimeline(entries: [update(5)], before: nil))).revision == 4)
    }
}

@Suite struct BoardEstimateTests {
    /// Every form the estimate reads, with what it strips to and the minutes it names.
    private static let forms: [(name: String, bare: String, minutes: Double?)] = [
        ("Fix the parser (40m)", "Fix the parser", 40),
        ("Port the words (1h 30m).", "Port the words", 90),
        ("Land (~20 min)", "Land", 20),
        ("Fix the parser (4m left)", "Fix the parser", 4),
        ("Port the words (1h 10m to go)", "Port the words", 70),
        ("Review (2.5 hr)", "Review", 150),
        ("REVIEW (2 HOURS 5 MINUTES remaining)", "REVIEW", 125),
        ("Nothing (0m)", "Nothing", nil),
        ("Decide what is (left)", "Decide what is (left)", nil),
        ("Read the notes (see the plan)", "Read the notes (see the plan)", nil),
        ("No estimate ()", "No estimate ()", nil),
        ("Merge", "Merge", nil),
        ("(40m) first", "(40m) first", nil)
    ]

    @Test("the estimate compiled once reads every form as it did, however often it is asked") func sameAnswers() {
        for _ in 0..<3 {
            for form in Self.forms {
                #expect(MasterBoard.stripEstimate(form.name) == form.bare)
                #expect(MasterBoard.minutesIn(form.name) == form.minutes)
            }
        }
    }

    @Test("many tasks at once read the one estimate alike") func together() async {
        let forms = Self.forms.map { (name: $0.name, bare: $0.bare) }
        let right = await withTaskGroup(of: Bool.self) { group in
            for _ in 0..<32 {
                group.addTask { forms.allSatisfy { MasterBoard.stripEstimate($0.name) == $0.bare } }
            }
            return await group.allSatisfy { $0 }
        }
        #expect(right)
    }
}

@Suite struct BoardSteadyWordsTests {
    @Test("words that tick keep one width for every minute of the hour") func minutes() {
        #expect(MasterBoard.steady("9m") == "00m")
        #expect(MasterBoard.steady("10m") == "00m")
        #expect(MasterBoard.steady("59m") == "00m")
        #expect(MasterBoard.steady("<1m") == "00m")
        #expect(MasterBoard.steady("no output for 9m") == MasterBoard.steady("no output for 10m"))
        #expect(MasterBoard.steady("last output 4m ago") == "last output 00m ago")
    }

    @Test("a change of form is a change of width, and longer numbers keep their own") func forms() {
        #expect(MasterBoard.steady("1h") == "00h")
        #expect(MasterBoard.steady("1h 5m") == "00h 00m")
        #expect(MasterBoard.steady("1h 5m") == MasterBoard.steady("12h 45m"))
        #expect(MasterBoard.steady("428 of 1471") == "000 of 0000")
        #expect(MasterBoard.steady("12:40\u{00a0}PM") == "00:00\u{00a0}PM")
        #expect(MasterBoard.steady("") == "")
        #expect(MasterBoard.steady("Dec 4") == "Dec 00")
        // A "<" that is no part of a number stays.
        #expect(MasterBoard.steady("a < b") == "a < b")
    }

    @Test("every clock a row says is no wider than its steady form") func covers() {
        for ms in stride(from: 0, to: 3 * 3_600_000, by: 7 * 60_000) {
            let said = MasterBoard.minuteAge(ms: ms)
            #expect(MasterBoard.steady(said).count >= said.count)
        }
    }
}

@Suite struct BoardHostNameTests {
    private let hosts = [(id: "box", name: "The box"), (id: "mac", name: "MacBook")]

    @Test("a host that has said no platform is unknown: it names no host and stands beside none") func unknown() {
        #expect(MasterBoard.hostKind(platform: nil) == nil)
        #expect(MasterBoard.hostKind(platform: "darwin") == .mac)
        #expect(MasterBoard.hostKind(platform: "linux") == .server)
        // The Mac's hello has not arrived: the box's rows name no host, as they will not once it has.
        let early = { (id: String) in MasterBoard.hostKind(platform: id == "box" ? "linux" : nil) }
        #expect(MasterBoard.namedHost("box", hosts: hosts, kindOf: early) == "")
        #expect(MasterBoard.namedHost("mac", hosts: hosts, kindOf: early) == "")
        let heard = { (id: String) in MasterBoard.hostKind(platform: id == "box" ? "linux" : "darwin") }
        #expect(MasterBoard.namedHost("box", hosts: hosts, kindOf: heard) == "")
        #expect(MasterBoard.namedHost("mac", hosts: hosts, kindOf: heard) == "")
    }

    @Test("two hosts known to be of one kind are still told apart by name") func known() {
        let three = hosts + [(id: "mini", name: "Mac mini")]
        let kind = { (id: String) in MasterBoard.hostKind(platform: id == "box" ? "linux" : "darwin") }
        #expect(MasterBoard.namedHost("mac", hosts: three, kindOf: kind) == "MacBook")
        #expect(MasterBoard.namedHost("mini", hosts: three, kindOf: kind) == "Mac mini")
        #expect(MasterBoard.namedHost("box", hosts: three, kindOf: kind) == "")
        // One of the two Macs not heard from yet: the one that is known stands beside none of its kind.
        let part = { (id: String) in id == "mini" ? nil : MasterBoard.hostKind(platform: id == "box" ? "linux" : "darwin") }
        #expect(MasterBoard.namedHost("mac", hosts: three, kindOf: part) == "")
        #expect(MasterBoard.namedHost("mini", hosts: three, kindOf: part) == "")
    }
}
