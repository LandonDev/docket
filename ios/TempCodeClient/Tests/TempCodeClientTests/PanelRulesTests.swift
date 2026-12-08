import CoreGraphics
import Foundation
import Testing
@testable import TempCodeClient

/// The desk panel's rules beside its sections (docs/IOS-DESIGN.md "iPad", "The panel"): the bar, the cues, the
/// offer between two screens, the visit, one model a thread, the slide, the pager's settle, the root, the rows'
/// measure and the file a Changes row opens.
@Suite struct PanelRulesTests {
    private let frames: [ShellFrame] = [.stack, .split, .desk]

    // MARK: - the bar

    @Test func `in the desk the bar's Agents and Notes go and Panel stands; elsewhere the bar is today's`() {
        #expect(!PanelBar.showsAgents(frame: .desk, agents: true))
        #expect(!PanelBar.showsNotes(frame: .desk, root: true))
        #expect(PanelBar.showsPanel(frame: .desk))
        for frame in [ShellFrame.stack, .split] {
            #expect(PanelBar.showsAgents(frame: frame, agents: true))
            #expect(!PanelBar.showsAgents(frame: frame, agents: false))
            #expect(PanelBar.showsNotes(frame: frame, root: true))
            #expect(!PanelBar.showsNotes(frame: frame, root: false))
            #expect(!PanelBar.showsPanel(frame: frame))
        }
    }

    // MARK: - the cue rule

    @Test func `in the desk a cue opens the panel on its section`() {
        #expect(PanelCue.answer(.agents, frame: .desk, listed: [.agents, .notes]) == .panel(.agents))
        #expect(PanelCue.answer(.results, frame: .desk, listed: [.results, .notes]) == .panel(.results))
        // Notes is reachable on any thread: a press opens it there for the visit.
        #expect(PanelCue.answer(.notes, frame: .desk, listed: []) == .panel(.notes))
    }

    @Test func `outside the desk every cue is the push or the sheet it is today, whatever the panel holds`() {
        for frame in [ShellFrame.stack, .split] {
            #expect(PanelCue.answer(.agents, frame: frame, listed: [.agents, .notes]) == .push)
            #expect(PanelCue.answer(.notes, frame: frame, listed: [.notes]) == .sheet)
            #expect(PanelCue.answer(.results, frame: frame, listed: [.results]) == .sheet)
        }
    }

    @Test func `a cue for a section the panel does not hold keeps today's way in, so none goes dead`() {
        // More's Results on a Work thread that has written nothing yet: the sheet says so.
        #expect(PanelCue.answer(.results, frame: .desk, listed: [.notes]) == .sheet)
        #expect(PanelCue.answer(.agents, frame: .desk, listed: [.notes]) == .push)
    }

    // MARK: - the offer

    @Test func `an agent's detail pushed over its thread keeps the panel offered, in either order`() {
        // The detail appears first, then the thread under it leaves.
        var offers = PanelOffers()
        offers.offer(1, true)
        offers.offer(2, true)
        offers.withdraw(1)
        #expect(offers.offered)
        // The thread leaves first, then the detail appears.
        var other = PanelOffers()
        other.offer(1, true)
        other.withdraw(1)
        other.offer(2, true)
        #expect(other.offered)
    }

    @Test func `the newest screen speaks; an answer that changes keeps its place; none is no panel`() {
        var offers = PanelOffers()
        #expect(!offers.offered)
        offers.offer(1, true)
        offers.offer(2, false)
        #expect(!offers.offered)
        // The older screen's facts move: the newer one still speaks.
        offers.offer(1, false)
        offers.offer(1, true)
        #expect(!offers.offered)
        offers.withdraw(2)
        #expect(offers.offered)
        offers.withdraw(1)
        #expect(!offers.offered)
        #expect(offers.count == 0)
    }

    // MARK: - the visit

    @Test func `a panel shown once in a visit stays until the visit's last screen leaves`() {
        var visits = PanelVisits<String>()
        visits.enter("t")
        visits.markShown("t")
        #expect(visits.shownThisVisit("t"))
        // The agent's detail comes over the thread, the thread's screen goes: still the visit.
        visits.enter("t")
        let first = visits.leave("t")
        #expect(!first)
        #expect(visits.shownThisVisit("t"))
        let last = visits.leave("t")
        #expect(last)
        #expect(!visits.shownThisVisit("t"))
        #expect(!visits.visiting("t"))
    }

    @Test func `his press on a plain chat opens Notes for the visit, and nothing is kept for a thread not on screen`() {
        var visits = PanelVisits<String>()
        visits.markShown("gone")
        visits.openedOnNotes("gone")
        #expect(!visits.shownThisVisit("gone"))
        #expect(visits.pick("gone") == nil)
        visits.enter("chat")
        visits.openedOnNotes("chat")
        #expect(visits.shownThisVisit("chat"))
        #expect(visits.pick("chat") == .notes)
        visits.leave("chat")
        visits.enter("chat")
        #expect(visits.pick("chat") == nil)
        #expect(!visits.shownThisVisit("chat"))
    }

    @Test func `an agent's detail seeds Agents as it comes in, and the head's buttons show what he presses after`() {
        var visits = PanelVisits<String>()
        let facts = PanelFacts(agents: 2, changedFiles: 3, notesWritten: true)
        visits.enter("root")
        visits.seed(.agents, for: "root")
        // His saved choice was Notes; the detail comes in on Agents.
        #expect(PanelVisits<String>.section(pick: visits.pick("root"), chosen: .notes, facts: facts, shownThisVisit: true) == .agents)
        // He presses Changes: it shows, and Back to the thread does not bring Agents back over his choice.
        visits.chose("root")
        #expect(PanelVisits<String>.section(pick: visits.pick("root"), chosen: .changes, facts: facts, shownThisVisit: true) == .changes)
    }

    @Test func `a pick the panel no longer lists gives way to his choice or the default`() {
        let facts = PanelFacts(changedFiles: 3)
        #expect(PanelVisits<String>.section(pick: .agents, chosen: nil, facts: facts, shownThisVisit: false) == .changes)
        #expect(PanelVisits<String>.section(pick: .agents, chosen: .notes, facts: facts, shownThisVisit: false) == .notes)
        #expect(PanelVisits<String>.section(pick: nil, chosen: nil, facts: PanelFacts(), shownThisVisit: false) == nil)
    }

    // MARK: - a root's agents across hosts

    @Test func `a box thread's only agent waiting on the Mac lists Agents and lights the dot`() {
        // The box holds no child of the root; the Mac holds one, and it waits.
        #expect(PanelFleet.agents([[], ["mac-agent"]]) == 1)
        #expect(PanelFleet.waiting([0, 1]) == 1)
        let facts = PanelFacts(agents: PanelFleet.agents([[], ["mac-agent"]]))
        #expect(PanelSections.sections(for: facts).contains(.agents))
        #expect(PanelSections.needsYouDot(panelShown: false, agentsWaiting: PanelFleet.waiting([0, 1])))
    }

    @Test func `an agent two hosts both list counts once, and none anywhere is none`() {
        #expect(PanelFleet.agents([["a", "b"], ["b", "c"]]) == 3)
        #expect(PanelFleet.agents([]) == 0)
        #expect(PanelFleet.agents([[], []]) == 0)
        #expect(PanelFleet.waiting([]) == 0)
        #expect(PanelFleet.waiting([2, 2]) == 2)
    }

    // MARK: - when Changes is read

    private func readKey(running: Bool = false, loading: Bool = false, live: Bool = false, rows: Bool = true) -> String? {
        PanelChangesRead.key(running: running, loading: loading, live: live, hasRows: rows)
    }

    @Test func `an idle thread's files are read when its first fold lands, from the cache or the host`() {
        // Opened cold: nothing held, then the cache's tail paints, then the host makes it live.
        let cold = readKey(loading: true, rows: false)
        let painted = readKey(loading: false, live: false, rows: true)
        let live = readKey(live: true)
        #expect(cold == nil)
        #expect(painted != nil && painted != cold)
        #expect(live != nil && live != painted)
    }

    @Test func `nothing is read while a turn runs, and the turn's end reads once`() {
        #expect(readKey(running: true, live: true) == nil)
        #expect(readKey(running: true, live: false) == nil)
        // Rows streaming change none of the key's inputs: the same nil for every row, then one value at the end.
        #expect(readKey(running: false, live: true) == "live")
    }

    @Test func `a catch-up after a drop reads again, an idle thread with no rows never`() {
        #expect(readKey(live: false) != readKey(live: true))
        #expect(readKey(rows: false) == nil)
        #expect(readKey(loading: true) == nil)
    }

    // MARK: - the slide

    @Test func `open, the panel stands in its slot; arriving, it waits past the trailing edge, clear`() {
        let open = PanelSlide(open: true, settled: true)
        #expect(open.slot == Desk.panel)
        #expect(open.offset == 0)
        #expect(open.opacity == 1)
        let arriving = PanelSlide(open: true, settled: false)
        #expect(arriving.slot == Desk.panel)
        #expect(arriving.offset == Desk.panel)
        #expect(arriving.opacity == 0)
    }

    @Test func `leaving, the thread has its width back at once and the panel goes a quarter, fading, over it`() {
        let leaving = PanelSlide(open: false, settled: false)
        #expect(leaving.slot == 0)
        #expect(leaving.offset == -Desk.panel + Desk.panel / 4)
        #expect(leaving.opacity == 0)
        // Under Reduce Motion it fades where it stands.
        #expect(PanelSlide(open: false, settled: false, reduceMotion: true).offset == -Desk.panel)
        #expect(PanelSlide(open: true, settled: false, reduceMotion: true).offset == 0)
    }

    @Test func `the width flips at once without moving the panel on screen, so a toggle mid-move turns back from where it is`() {
        let window: CGFloat = 1376
        func x(_ slide: PanelSlide) -> CGFloat { window - slide.slot + slide.offset }
        // Shut while it stands: the slot empties, the panel is drawn exactly where it stood.
        #expect(x(PanelSlide(open: true, settled: true)) == x(PanelSlide(open: false, settled: true)))
        // Opened again while it leaves: the same.
        #expect(x(PanelSlide(open: false, settled: false)) == x(PanelSlide(open: true, settled: false)) - Desk.panel * 3 / 4)
        #expect(x(PanelSlide(open: true, settled: true)) == window - Desk.panel)
    }

    @Test func `a key moves nothing, Reduce Motion fades, a press slides; in over 240 ms, out over 120`() {
        #expect(PanelSlide.move(byKey: true, reduceMotion: false) == .still)
        #expect(PanelSlide.move(byKey: true, reduceMotion: true) == .still)
        #expect(PanelSlide.move(byKey: false, reduceMotion: true) == .fade)
        #expect(PanelSlide.move(byKey: false, reduceMotion: false) == .slide)
        #expect(PanelSlide.seconds(arriving: true) == 0.24)
        #expect(PanelSlide.seconds(arriving: false) == 0.12)
        #expect(MotionValues.panelArrive == MotionValues.slow)
        #expect(MotionValues.panelLeave == MotionValues.fast)
    }

    // MARK: - the pager's settle

    @Test func `of a width, a mode and an inset change in one pass only the newest ask writes`() {
        var settle = PagerSettle()
        let width = settle.ask(now: 0, hold: 0.65)
        let mode = settle.ask(now: 0, hold: 0.65)
        let inset = settle.ask(now: 0, hold: 0.65)
        #expect(!settle.current(width))
        #expect(!settle.current(mode))
        #expect(settle.current(inset))
        // A quick open and shut: the shut's ask supersedes the open's, so the open's old page is never put back.
        let shut = settle.ask(now: 0.1, hold: 0.65)
        #expect(!settle.current(inset))
        #expect(settle.current(shut))
    }

    // R9-S2: the iPhone opens a master on Chat (remembered, or the Masters alert's OK) with two writes 650 ms apart. His
    // tap on Board between them is an ask of its own: the delayed write, and its frame-late second half, find their
    // ticket no longer current and write nothing.
    @Test func `the initial Chat landing gives way to his Board tap before its delayed write`() {
        var settle = PagerSettle()
        let landing = settle.ask(now: 0, hold: 0.65)
        #expect(settle.current(landing))
        // He taps Board 300 ms in.
        let tap = settle.ask(now: 0.3)
        #expect(!settle.current(landing))
        #expect(settle.current(tap))
    }

    @Test func `a segment list's quick ask keeps a width's 650 ms: the settle ends at the latest deadline`() {
        var settle = PagerSettle()
        _ = settle.ask(now: 10, hold: 0.65)
        // 100 ms later the segments change: its own ask holds nothing, the width's deadline stands.
        let segments = settle.ask(now: 10.1, hold: 0)
        #expect(settle.current(segments))
        #expect(abs(settle.remaining(now: 10.1) - 0.55) < 1e-9)
        #expect(settle.remaining(now: 10.65) == 0)
        #expect(settle.remaining(now: 11) == 0)
        // A later width ask moves the deadline on; an earlier one never pulls it back.
        _ = settle.ask(now: 10.2, hold: 0.65)
        #expect(abs(settle.remaining(now: 10.2) - 0.65) < 1e-9)
        _ = settle.ask(now: 10.3, hold: 0)
        #expect(abs(settle.remaining(now: 10.3) - 0.55) < 1e-9)
    }

    // MARK: - the root

    @Test func `a subagent's panel is its root's, through any depth`() {
        let parents = ["grandchild": "child", "child": "root"]
        #expect(PanelRoot.root(of: "grandchild") { parents[$0] } == "root")
        #expect(PanelRoot.root(of: "root") { parents[$0] } == "root")
        // A parent this host does not hold ends the walk at the last thread known.
        #expect(PanelRoot.root(of: "orphan") { $0 == "orphan" ? "elsewhere" : nil } == "elsewhere")
    }

    @Test func `a loop of parents ends`() {
        let loop = ["a": "b", "b": "a"]
        let root = PanelRoot.root(of: "a") { loop[$0] }
        #expect(root == "a" || root == "b")
        #expect(PanelRoot.root(of: "self") { _ in "self" } == "self")
    }

    // MARK: - a chat's rows in the desk

    @Test func `outside the desk the rows keep their 16 pt edges at every width, measured or not`() {
        for frame in [ShellFrame.stack, .split] {
            for width: CGFloat in [393, 475, 951, 1376] {
                #expect(TranscriptMeasure.rowExtra(measured: true, frame: frame, width: width) == 0)
                #expect(TranscriptMeasure.rowExtra(measured: false, frame: frame, width: width) == 0)
            }
        }
    }

    @Test func `in the desk a column no wider than the measure is a no-op to the point, and an unmeasured one too`() {
        for width: CGFloat in [420, 480, 736, 800] {
            #expect(TranscriptMeasure.rowExtra(measured: true, frame: .desk, width: width) == 0)
        }
        #expect(TranscriptMeasure.rowExtra(measured: false, frame: .desk, width: 1376) == 0)
        // Before the list's width is known nothing is added.
        #expect(TranscriptMeasure.rowExtra(measured: true, frame: .desk, width: 0) == 0)
    }

    @Test func `in a wide desk column the rows sit in the 768 pt column the dock spans`() {
        // A lone chat at 1,056, an orchestration's log alone, a chat page of 1,056 beside a board fitted to 320.
        for width: CGFloat in [1056, 1376, 1000] {
            let edge = PageMeasure.edge + TranscriptMeasure.rowExtra(measured: true, frame: .desk, width: width)
            // The rows' text column, and the dock's box (the column and its edges), centred alike.
            #expect(width - 2 * edge == 768)
            #expect((width - PageMeasure.chat.columnFrame(width: width, frame: .desk)) / 2 + PageMeasure.edge == edge)
        }
    }

    // MARK: - the file a Changes row opens

    private func edit(_ path: String, _ seq: Int, failed: Bool = false) -> ThreadChanges.Edit {
        ThreadChanges.Edit(path: path, additions: 1, deletions: 0, seq: seq, failed: failed)
    }

    @Test func `a Changes row opens every edit of its file, in either spelling, and none that failed`() {
        let edits = [
            edit("/repo/src/a.swift", 3),
            edit("src/b.swift", 4),
            edit("./src/a.swift", 7),
            edit("src//a.swift", 9, failed: true),
            edit("src/a.swift", 12),
        ]
        #expect(ThreadChanges.sameFile(as: 12, in: edits, root: "/repo") == [3, 7, 12])
        #expect(ThreadChanges.sameFile(as: 4, in: edits, root: "/repo") == [4])
        // The newest edit's seq is what the row carries (`File.seq`), and it finds the same set.
        let file = ThreadChanges.files(edits, root: "/repo").first { $0.name == "a.swift" }
        #expect(file.map { ThreadChanges.sameFile(as: $0.seq, in: edits, root: "/repo") } == [3, 7, 12])
    }

    @Test func `a seq that is no edit opens nothing`() {
        #expect(ThreadChanges.sameFile(as: 99, in: [edit("a.swift", 1)]).isEmpty)
        #expect(ThreadChanges.sameFile(as: 1, in: []).isEmpty)
    }

    // MARK: - one notes editor at the desk's boundary

    @Test func `a sheet open as the window crosses into the desk and the panel share one editor`() {
        // The sheet opened at 999 pt holds the editor; the panel asks for it at 1,032 with the same client.
        #expect(NotesHandoff.forPanel(held: true, sameClient: true) == .keep)
        // The panel drew a draft; the window shrinks and the sheet opens on it.
        #expect(NotesHandoff.forSheet(held: true, sameClient: true, busy: true, panelHeld: true) == .keep)
        #expect(NotesHandoff.forPanel(held: false, sameClient: false) == .fresh)
    }

    @Test func `a sheet the panel never held, or one with nothing unsaved, gets its own editor`() {
        for busy in [false, true] {
            #expect(NotesHandoff.forSheet(held: true, sameClient: true, busy: busy, panelHeld: false) == .fresh)
            #expect(NotesHandoff.forSheet(held: true, sameClient: false, busy: busy, panelHeld: false) == .fresh)
        }
        #expect(NotesHandoff.forSheet(held: false, sameClient: false, busy: false, panelHeld: false) == .fresh)
        #expect(NotesHandoff.forSheet(held: true, sameClient: true, busy: false, panelHeld: true) == .fresh)
    }

    @Test func `a host paired again under the same id keeps the editor and points its saves at the new client`() {
        // The draft stays in the one editor; Done saves through the new client, whichever surface asks.
        #expect(NotesHandoff.forPanel(held: true, sameClient: false) == .retarget)
        #expect(NotesHandoff.forSheet(held: true, sameClient: false, busy: true, panelHeld: true) == .retarget)
        // With nothing of the panel's to keep, a sheet on the new client starts fresh.
        #expect(NotesHandoff.forSheet(held: true, sameClient: false, busy: false, panelHeld: true) == .fresh)
    }
}

@Suite struct PathBreaksTests {
    @Test func `a path breaks after its slashes, never inside a name`() {
        let z = "\u{200B}"
        #expect(PathBreaks.atSlashes("rm -rf ios/TempCodeClient/.build") == "rm -rf ios/\(z)TempCodeClient/\(z).build")
        #expect(PathBreaks.atSlashes("https://a/b") == "https://\(z)a/\(z)b")
    }

    @Test func `words with no path, a trailing slash and a slash before a space are left alone`() {
        #expect(PathBreaks.atSlashes("Waiting for approval") == "Waiting for approval")
        #expect(PathBreaks.atSlashes("src/") == "src/")
        #expect(PathBreaks.atSlashes("a / b") == "a / b")
    }
}
