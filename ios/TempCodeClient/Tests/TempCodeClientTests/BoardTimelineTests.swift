import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func entry(_ kind: TimelineEntry.Kind, _ at: Int, text: String? = nil, sessionId: String? = nil, title: String? = nil, stepId: String? = nil, stepStatus: BatchStepStatus? = nil, on: Bool? = nil) -> TimelineEntry {
    TimelineEntry(kind: kind, at: at, text: text, sessionId: sessionId, title: title, stepId: stepId, stepStatus: stepStatus, on: on)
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

@Suite struct BoardTimelineLinesTests {
    @Test("a status is the master's sentence, a message is his; a thread starting and a step beginning are left out") func lines() {
        let lines = BoardTimeline.lines([
            entry(.status, 60, text: " Two lanes left. "),
            entry(.message, 50, text: "Status and ETA?"),
            entry(.started, 40, sessionId: "a", title: "Inbox"),
            entry(.step, 30, title: "Gate", stepId: "gate", stepStatus: .running),
            entry(.status, 20, text: ""),
            entry(.landed, 10, sessionId: "a", title: "Inbox")
        ], now: 100)
        #expect(lines.map(\.at) == [60, 50, 10])
        #expect(lines[0] == .status(key: "status:60:::", at: 60, text: "Two lanes left."))
        #expect(lines[1] == .you(key: "message:50:::", at: 50, text: "Status and ETA?"))
        #expect(lines[2] == .fact(key: "landed:10:a::", at: 10, tone: .done, word: "Landed", detail: "Inbox", note: nil, sessionId: "a"))
    }

    @Test("the status the head shows is not said again") func shownAt() {
        let entries = [entry(.status, 60, text: "Now."), entry(.status, 20, text: "Before.")]
        #expect(BoardTimeline.lines(entries, shownAt: 60, now: 100).map(\.at) == [20])
        #expect(BoardTimeline.lines(entries, shownAt: nil, now: 100).map(\.at) == [60, 20])
    }

    @Test("facts in words: a thread's title on the line and its reason under it, a step's part on the line") func facts() {
        let lines = BoardTimeline.lines([
            entry(.errored, 50, text: "The network dropped.", sessionId: "a", title: "Inbox"),
            entry(.limited, 40, text: "Usage cap", sessionId: "b", title: "Rail"),
            entry(.step, 30, text: "passed in 4m 12s", title: "Gate", stepId: "gate", stepStatus: .passed),
            entry(.step, 20, text: "typecheck: src/rail.ts(4,2): error", title: "Gate", stepId: "gate", stepStatus: .failed),
            entry(.step, 10, text: "Error: Cannot find module './smoke.ts'", title: "Smoke", stepId: "smoke", stepStatus: .failed),
            entry(.step, 5, text: "exit 2", stepId: "x", stepStatus: .failed),
            entry(.errored, 4, text: "The network dropped.", sessionId: "c")
        ], now: 100)
        func fact(_ line: BoardTimeline.Line) -> [String] {
            guard case .fact(_, _, let tone, let word, let detail, let note, _) = line else { return [] }
            return ["\(tone)", word, detail, note ?? "-"]
        }
        #expect(fact(lines[0]) == ["failed", "Failed", "Inbox", "The network dropped"])
        // A limit is amber: a wait he can end.
        #expect(fact(lines[1]) == ["waiting", "Limit", "Rail", "Usage cap"])
        #expect(fact(lines[2]) == ["done", "Gate passed", "in 4m 12s", "-"])
        // A gate's part reads on with the word; any other failure is a sentence under it.
        #expect(fact(lines[3]) == ["failed", "Gate failed", "in typecheck", "-"])
        #expect(fact(lines[4]) == ["failed", "Smoke failed", "", "The script is missing"])
        #expect(fact(lines[5]) == ["failed", "Step failed", "", "Exit 2"])
        // A thread with no title: its reason stands where the title would.
        #expect(fact(lines[6]) == ["failed", "Failed", "The network dropped", "-"])
    }

    @Test("You left marks his newest Away-on, with what happened since above it") func left() {
        let entries = [
            entry(.landed, 500, sessionId: "b", title: "Rail"),
            entry(.status, 400, text: "One lane left."),
            entry(.away, 300, on: true),
            entry(.landed, 200, sessionId: "a", title: "Inbox"),
            entry(.away, 100, on: true),
            entry(.away, 150, on: false)
        ]
        let lines = BoardTimeline.lines(entries, now: 600)
        #expect(lines.map(\.id) == ["landed:500:b::", "status:400:::", "left:300", "landed:200:a::"])
        #expect(BoardTimeline.leftAt(entries, now: 600) == 300)
    }

    @Test("the mark is drawn only with something above it, and leaves twelve hours after he is back") func leftRules() {
        // Nothing happened since he left: no mark.
        let quiet = [entry(.away, 300, on: true), entry(.landed, 200, sessionId: "a", title: "Inbox")]
        #expect(BoardTimeline.lines(quiet, now: 600).map(\.id) == ["landed:200:a::"])
        let back = [entry(.landed, 500, sessionId: "b", title: "Rail"), entry(.away, 400, on: false), entry(.away, 300, on: true)]
        #expect(BoardTimeline.leftAt(back, now: 400 + BoardTimeline.leftKeptMs) == 300)
        #expect(BoardTimeline.leftAt(back, now: 400 + BoardTimeline.leftKeptMs + 1) == nil)
        #expect(BoardTimeline.leftAt([entry(.away, 300, on: false)], now: 600) == nil)
    }

    @Test("lines sit under Today, Yesterday, then the day's name, in his zone") func days() {
        let lines = BoardTimeline.lines([
            entry(.status, evening, text: "Tonight."),
            entry(.landed, evening - 2 * hour, sessionId: "a", title: "Inbox"),
            entry(.status, evening - 22 * hour, text: "Last night."),
            entry(.status, evening - 50 * hour, text: "Friday.")
        ], now: evening)
        let days = BoardTimeline.days(lines, now: evening + hour, calendar: central)
        #expect(days.map(\.label) == ["Today", "Yesterday", "Fri, Dec 4"])
        #expect(days.map(\.lines.count) == [2, 1, 1])
        // Three hours on it is Monday in Chicago: tonight's lines are yesterday's.
        #expect(BoardTimeline.days(lines, now: evening + 3 * hour, calendar: central).map(\.label) == ["Yesterday", "Sat, Dec 5", "Fri, Dec 4"])
        #expect(MasterBoard.clockTime(evening, calendar: central).replacingOccurrences(of: "\u{202F}", with: " ") == "9:31 PM")
    }
}
