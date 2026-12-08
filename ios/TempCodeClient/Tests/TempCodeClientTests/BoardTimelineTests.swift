import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func entry(_ kind: TimelineEntry.Kind, _ at: Int, text: String? = nil, sessionId: String? = nil, title: String? = nil, stepId: String? = nil, stepStatus: BatchStepStatus? = nil, on: Bool? = nil, seq: Int? = nil) -> TimelineEntry {
    TimelineEntry(kind: kind, at: at, text: text, sessionId: sessionId, title: title, stepId: stepId, stepStatus: stepStatus, on: on, seq: seq)
}

private func page(_ entries: [TimelineEntry], before: Int?) -> BatchTimeline {
    BatchTimeline(entries: entries, before: before)
}

private var central: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "America/Chicago")!
    calendar.locale = Locale(identifier: "en_US")
    return calendar
}

/// 2026-12-07 03:31 UTC, 9:31 PM on Sunday Dec 6 in Chicago.
private let evening = 1_796_614_260_000
private let hour = 3_600_000

@Suite struct BoardTimelinePagingTests {
    @Test("the first page is the list, newest first, with its cursor") func firstPage() {
        let pages = BoardTimeline.withHead(.init(), page([entry(.status, 10, text: "a"), entry(.landed, 30, sessionId: "x"), entry(.status, 20, text: "b")], before: 10))
        #expect(pages.entries.map(\.at) == [30, 20, 10])
        #expect(pages.before == 10)
        #expect(pages.read)
        #expect(pages.hasOlder)
    }

    @Test("a head page read again adds only what is new and keeps the cursor for older pages") func headAgain() {
        let held = BoardTimeline.withHead(.init(), page([entry(.status, 20, text: "b"), entry(.status, 10, text: "a")], before: 10))
        let same = BoardTimeline.withHead(held, page([entry(.status, 20, text: "b"), entry(.status, 10, text: "a")], before: 10))
        #expect(same == held)
        let moved = BoardTimeline.withHead(held, page([entry(.landed, 30, sessionId: "x"), entry(.status, 20, text: "b")], before: 20))
        #expect(moved.entries.map(\.at) == [30, 20, 10])
        // The held cursor stays: the head page's own would skip what is already held.
        #expect(moved.before == 10)
    }

    @Test("a head page that shares nothing came after a gap: it replaces the list and pages back from itself") func headAfterGap() {
        let held = BoardTimeline.withHead(.init(), page([entry(.status, 20, text: "b"), entry(.status, 10, text: "a")], before: nil))
        let far = BoardTimeline.withHead(held, page([entry(.status, 900, text: "z"), entry(.status, 800, text: "y")], before: 800))
        #expect(far.entries.map(\.at) == [900, 800])
        #expect(far.before == 800)
        // With nothing older to ask for, a disjoint page is just new entries.
        let whole = BoardTimeline.withHead(held, page([entry(.status, 900, text: "z")], before: nil))
        #expect(whole.entries.map(\.at) == [900, 20, 10])
    }

    @Test("an older page joins at the end and brings the next cursor; the start of the timeline ends the paging") func older() {
        let held = BoardTimeline.withHead(.init(), page([entry(.status, 30, text: "c"), entry(.status, 20, text: "b")], before: 20))
        let more = BoardTimeline.withOlder(held, page([entry(.status, 20, text: "b"), entry(.status, 10, text: "a")], before: 10))
        #expect(more.entries.map(\.at) == [30, 20, 10])
        #expect(more.before == 10)
        let end = BoardTimeline.withOlder(more, page([entry(.status, 5, text: "first")], before: nil))
        #expect(end.entries.map(\.at) == [30, 20, 10, 5])
        #expect(!end.hasOlder)
    }

    @Test("two entries of one millisecond are two entries, in the host's order") func sameMillisecond() {
        let pages = BoardTimeline.withHead(.init(), page([entry(.landed, 10, sessionId: "a", title: "A"), entry(.landed, 10, sessionId: "b", title: "B")], before: nil))
        #expect(pages.entries.map(\.sessionId) == ["a", "b"])
        #expect(Set(pages.entries.map(BoardTimeline.key)).count == 2)
    }

    @Test("the first read goes on while too few lines show, older pages remain and pages are left to spend") func wantsMore() {
        let open = BoardTimeline.Pages(entries: [], before: 10, read: true)
        #expect(BoardTimeline.wantsMore(open, lines: 3, asked: 1))
        #expect(!BoardTimeline.wantsMore(open, lines: BoardTimeline.fill, asked: 1))
        #expect(!BoardTimeline.wantsMore(open, lines: 3, asked: BoardTimeline.fillPages))
        #expect(!BoardTimeline.wantsMore(.init(entries: [], before: nil, read: true), lines: 0, asked: 1))
        #expect(!BoardTimeline.wantsMore(.init(), lines: 0, asked: 0))
    }
}


@Suite struct BoardTimelineReachTests {
    @Test("his message is its row in the master's chat: two sent in one millisecond are two, and a page read again repeats neither") func messageKey() {
        let a = entry(.message, 50, text: "Status?", seq: 7)
        let b = entry(.message, 50, text: "And the ETA?", seq: 8)
        #expect(BoardTimeline.key(a) == "message:7")
        #expect(BoardTimeline.key(b) == "message:8")
        // From a host that sends no row: the kind, the time and the rest, as any entry.
        #expect(BoardTimeline.key(entry(.message, 50, text: "Status?")) == "message:50:::")
        // Only a message keys by its row.
        #expect(BoardTimeline.key(entry(.status, 50, text: "Two left.", seq: 7)) == "status:50:::")
        let held = BoardTimeline.withHead(.init(), page([a, b], before: nil))
        #expect(held.entries.map(\.seq) == [7, 8])
        #expect(BoardTimeline.withHead(held, page([b, a], before: nil)) == held)
    }

    @Test("the lines a page is judged by are the master's updates and his messages, each with words") func accountLines() {
        let entries = [
            entry(.status, 60, text: " Two lanes left. "),
            entry(.message, 50, text: "Status and ETA?"),
            entry(.status, 45, text: "  "),
            entry(.message, 44),
            entry(.started, 40, sessionId: "a", title: "Inbox"),
            entry(.landed, 30, sessionId: "a", title: "Inbox"),
            entry(.step, 20, title: "Gate", stepId: "gate", stepStatus: .running),
            entry(.threadStatus, 10, text: "Porting the folds", sessionId: "a")
        ]
        #expect(BoardTimeline.accountLines(entries) == 2)
        #expect(BoardTimeline.accountLines([]) == 0)
        // His messages hidden: they are no lines, so a page of them fills nothing and the read goes on past it.
        #expect(BoardTimeline.accountLines(entries, messages: false) == 1)
        let hisOnly = (0..<10).map { TimelineEntry(kind: .message, at: 100 - $0, text: "Note \($0).", seq: $0) }
        #expect(BoardTimeline.accountLines(hisOnly) == 10)
        #expect(BoardTimeline.accountLines(hisOnly, messages: false) == 0)
    }

    @Test("a read goes on to reach his mark while older pages remain, the oldest held is newer and pages are left") func wantsReach() {
        let open = BoardTimeline.Pages(entries: [entry(.status, 900, text: "a"), entry(.status, 800, text: "b")], before: 800, read: true)
        #expect(BoardTimeline.wantsReach(open, mark: 500, asked: 1))
        // The oldest held is at or past the mark: everything newer is here.
        #expect(!BoardTimeline.wantsReach(open, mark: 800, asked: 1))
        #expect(!BoardTimeline.wantsReach(open, mark: 850, asked: 1))
        // No mark, no older pages, or no pages left to spend.
        #expect(!BoardTimeline.wantsReach(open, mark: nil, asked: 1))
        #expect(!BoardTimeline.wantsReach(.init(entries: open.entries, before: nil, read: true), mark: 500, asked: 1))
        #expect(!BoardTimeline.wantsReach(open, mark: 500, asked: BoardTimeline.reachPages))
        #expect(BoardTimeline.wantsReach(open, mark: 500, asked: 2, max: 3))
        #expect(!BoardTimeline.wantsReach(open, mark: 500, asked: 3, max: 3))
        // A page of nothing with more behind it says nothing of where the mark is: read on.
        #expect(BoardTimeline.wantsReach(.init(entries: [], before: 900, read: true), mark: 500, asked: 1))
        #expect(!BoardTimeline.wantsReach(.init(), mark: 500, asked: 0))
    }

    @Test("the pages reach his mark once the oldest held is at or before it, or the timeline's start is held") func reaches() {
        let entries = [entry(.status, 900, text: "a"), entry(.status, 800, text: "b")]
        #expect(!BoardTimeline.reaches(.init(), mark: 500))
        #expect(!BoardTimeline.reaches(.init(entries: entries, before: 800, read: true), mark: 500))
        #expect(BoardTimeline.reaches(.init(entries: entries, before: 800, read: true), mark: 800))
        #expect(BoardTimeline.reaches(.init(entries: entries, before: 800, read: true), mark: 850))
        // The whole timeline is held: nothing newer than any mark is still on the host.
        #expect(BoardTimeline.reaches(.init(entries: entries, before: nil, read: true), mark: 0))
        #expect(BoardTimeline.reaches(.init(entries: [], before: nil, read: true), mark: 500))
        // Read, with older pages and nothing held: unknown, so not reached.
        #expect(!BoardTimeline.reaches(.init(entries: [], before: 900, read: true), mark: 500))
    }
}

@Suite struct BoardTimelineWordsTests {
    @Test("a day is Today, Yesterday, then its name, in his zone") func dayLabel() {
        #expect(BoardTimeline.dayLabel(evening, now: evening + hour, calendar: central) == "Today")
        #expect(BoardTimeline.dayLabel(evening - 22 * hour, now: evening + hour, calendar: central) == "Yesterday")
        #expect(BoardTimeline.dayLabel(evening - 50 * hour, now: evening + hour, calendar: central) == "Fri, Dec 4")
        // Three hours on it is Monday in Chicago: tonight is yesterday.
        #expect(BoardTimeline.dayLabel(evening, now: evening + 3 * hour, calendar: central) == "Yesterday")
        #expect(BoardTimeline.dayLabel(evening - 22 * hour, now: evening + 3 * hour, calendar: central) == "Sat, Dec 5")
    }

    @Test("a missing script reads as that; a gate's part is a place when its detail names one") func failures() {
        #expect(BoardTimeline.failureWords("Error: Cannot find module './smoke.ts'") == "The script is missing")
        #expect(BoardTimeline.failureWords("error: exit 2") == "exit 2")
        #expect(BoardTimeline.gatePlace("typecheck: src/rail.ts(4,2): error") == "in typecheck")
        #expect(BoardTimeline.gatePlace("vitest: src/total.test.ts > rounds") == "in the tests")
        #expect(BoardTimeline.gatePlace("lint: no-console") == nil)
        #expect(BoardTimeline.gatePlace("exit 2") == nil)
    }
}
