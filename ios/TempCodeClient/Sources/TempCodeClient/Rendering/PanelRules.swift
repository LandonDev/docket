import CoreGraphics
import Foundation

// The desk panel's rules beside `PanelSections` (docs/IOS-DESIGN.md "iPad", "The panel"): which bar buttons
// stand, where a cue goes, which screen offers a panel when two are mounted at once, a thread's visit and its pick,
// a root's agents across hosts, when Changes is read, the slide, the pager's settle, the thread a subagent's panel
// belongs to and a chat's rows in the desk. No SwiftUI; the app's Sources/Desk/ reads these.

/// The thread bar's buttons in each frame. In the desk the panel's head holds Agents and Notes, so the bar's own
/// buttons for them go, and the Panel button stands at the bar's trailing edge. Outside the desk the bar is today's.
public enum PanelBar {
    /// The bar's Agents button: a thread with agents the hero does not show, outside the desk.
    public static func showsAgents(frame: ShellFrame, agents: Bool) -> Bool { agents && !frame.isDesk }
    /// The bar's Notes button: a root, outside the desk.
    public static func showsNotes(frame: ShellFrame, root: Bool) -> Bool { root && !frame.isDesk }
    /// The Panel button: every thread screen in the desk (a subagent's draws its root's panel).
    public static func showsPanel(frame: ShellFrame) -> Bool { frame.isDesk }
}

/// Where a way into a section goes: the transcript's agents cue, More's Results, a launch hook. In the desk the
/// panel opens on its section; elsewhere the sheet or the push it opens today.
public enum PanelCue {
    public enum Way: String, Sendable, Hashable {
        case agents
        case notes
        case results

        public var section: PanelSection {
            switch self {
            case .agents: .agents
            case .notes: .notes
            case .results: .results
            }
        }

        /// What it opens outside the desk.
        public var today: Answer { self == .agents ? .push : .sheet }
    }

    public enum Answer: Sendable, Hashable {
        /// The panel, on this section: opened if it is shut, and the section chosen as his.
        case panel(PanelSection)
        case sheet
        case push
    }

    /// `listed`: the sections the thread's panel holds now. Notes is always reachable in the desk (a press on Panel
    /// opens it on Notes for the visit); a section the panel does not hold (Results with nothing written yet) keeps
    /// today's sheet, so no way in goes dead.
    public static func answer(_ way: Way, frame: ShellFrame, listed: [PanelSection]) -> Answer {
        guard frame.isDesk else { return way.today }
        if way == .notes || listed.contains(way.section) { return .panel(way.section) }
        return way.today
    }
}

/// Which screen offers a panel when more than one is mounted: a push lays the agent's detail over its thread,
/// and the two screens' appear and disappear may come in either order. The screen that came last speaks; one
/// leaving speaks for nobody else. Owners are any stable ids the screens hold.
public struct PanelOffers: Sendable, Hashable {
    private var owners: [Owner] = []

    private struct Owner: Sendable, Hashable {
        var id: Int
        var offered: Bool
    }

    public init() {}

    /// A screen's answer: a new owner joins as the newest, a known one changes its answer in place.
    public mutating func offer(_ id: Int, _ offered: Bool) {
        if let index = owners.firstIndex(where: { $0.id == id }) {
            owners[index].offered = offered
        } else {
            owners.append(Owner(id: id, offered: offered))
        }
    }

    /// The screen left.
    public mutating func withdraw(_ id: Int) {
        owners.removeAll { $0.id == id }
    }

    /// What `DeskState.panelOffered` is: the newest owner's answer; false with none.
    public var offered: Bool { owners.last?.offered ?? false }

    public var count: Int { owners.count }
}

/// A thread's visit: from the first screen of the thread (its own or an agent's detail drawing its panel) to the
/// last one leaving. The panel shown once in a visit stays for the visit (`PanelSections.drawn(shownThisVisit:)`).
/// A visit's pick is a section shown without being his choice: Notes when his press opened the panel on a plain
/// chat, Agents when an agent's detail comes in. His own press on a section ends it. Never saved.
public struct PanelVisits<Thread: Hashable & Sendable>: Sendable {
    private var screens: [Thread: Int] = [:]
    private var shown: Set<Thread> = []
    private var picks: [Thread: PanelSection] = [:]

    public init() {}

    public mutating func enter(_ thread: Thread) {
        screens[thread, default: 0] += 1
    }

    /// A screen of the thread left. True when it was the last: the visit is over and what it kept is dropped.
    @discardableResult
    public mutating func leave(_ thread: Thread) -> Bool {
        let left = max(0, (screens[thread] ?? 0) - 1)
        screens[thread] = left == 0 ? nil : left
        guard left == 0 else { return false }
        shown.remove(thread)
        picks[thread] = nil
        return true
    }

    /// The panel stood on screen for the thread.
    public mutating func markShown(_ thread: Thread) {
        guard screens[thread] != nil else { return }
        shown.insert(thread)
    }

    /// His press opened the panel on a screen that offered none: shown, and on Notes, for the visit.
    public mutating func openedOnNotes(_ thread: Thread) {
        guard screens[thread] != nil else { return }
        shown.insert(thread)
        picks[thread] = .notes
    }

    /// A screen came in on a section of its own (an agent's detail on Agents): shown first, his presses after.
    public mutating func seed(_ section: PanelSection, for thread: Thread) {
        guard screens[thread] != nil else { return }
        picks[thread] = section
    }

    /// He pressed a section: what it shows is his choice from here.
    public mutating func chose(_ thread: Thread) {
        picks[thread] = nil
    }

    public func shownThisVisit(_ thread: Thread) -> Bool { shown.contains(thread) }
    public func pick(_ thread: Thread) -> PanelSection? { picks[thread] }
    public func visiting(_ thread: Thread) -> Bool { screens[thread] != nil }

    /// The section the panel shows: the visit's pick while the panel lists it, else his choice or the default.
    public static func section(pick: PanelSection?, chosen: PanelSection?, facts: PanelFacts, shownThisVisit: Bool) -> PanelSection? {
        if let pick, PanelSections.sections(for: facts, shownThisVisit: shownThisVisit).contains(pick) { return pick }
        return PanelSections.section(chosen: chosen, facts: facts, shownThisVisit: shownThisVisit)
    }
}

/// A root's agents across the paired hosts, from each host's own narrow projection (`children(of:)`, its agents
/// cue): what the panel offers and what the Panel button's dot says, in agreement with the list, which gathers the
/// same hosts. An agent a host mirrors from another is counted once.
public enum PanelFleet {
    /// The distinct agents in each host's list of the root's children (ids), the root's host first.
    public static func agents(_ perHost: [[String]]) -> Int {
        var seen = Set<String>()
        for ids in perHost { seen.formUnion(ids) }
        return seen.count
    }

    /// Whether an agent waits on any host (each host's agents cue's waiting count).
    public static func waiting(_ perHost: [Int]) -> Int {
        perHost.max() ?? 0
    }
}

/// The panel's slide, as the desktop's pane moves (surfaces/RightPanel.tsx `PANE_MOTION`, `PANE_LEAVE`): the
/// thread takes its new width at once, so the transcript lays out once; the panel then moves by offset and
/// opacity alone. In from the trailing edge over `MotionValues.panelArrive`; out over the thread a quarter of its
/// width, faded, over `MotionValues.panelLeave`. Under Reduce Motion it only fades. By a key nothing moves.
public struct PanelSlide: Sendable, Hashable {
    /// The thread has given the panel its width.
    public var open: Bool
    /// The panel is in its resting place, drawn whole.
    public var settled: Bool
    public var reduceMotion: Bool

    public init(open: Bool, settled: Bool, reduceMotion: Bool = false) {
        self.open = open
        self.settled = settled
        self.reduceMotion = reduceMotion
    }

    /// The width the panel's slot takes from the thread: the whole panel while open, none while it leaves.
    public var slot: CGFloat { open ? Desk.panel : 0 }

    /// The panel's offset from its slot's leading edge. Leaving, the slot is empty and the panel is drawn over the
    /// thread's trailing edge, where it stood.
    public var offset: CGFloat {
        let resting: CGFloat = open ? 0 : -Desk.panel
        if settled || reduceMotion { return resting }
        return open ? Desk.panel : resting + Desk.panel * CGFloat(MotionValues.panelLeaveShift)
    }

    public var opacity: Double { settled ? 1 : 0 }

    /// How the panel comes and goes.
    public enum Move: Sendable, Hashable {
        /// At once: a key (⇧⌘R), the first paint, a screen that already had it.
        case still
        case slide
        case fade
    }

    public static func move(byKey: Bool, reduceMotion: Bool) -> Move {
        if byKey { return .still }
        return reduceMotion ? .fade : .slide
    }

    /// The seconds the move takes.
    public static func seconds(arriving: Bool) -> Double {
        arriving ? MotionValues.panelArrive : MotionValues.panelLeave
    }
}

/// The pager's re-assertion of its page after a width, mode or inset change, in the desk (outside it each change runs
/// its own settle as it always did). Each ask supersedes the last, so an old one never puts back an old page; and the
/// settle holds until the latest deadline any ask set, so a segment list's quick ask never ends a width's 650 ms early.
public struct PagerSettle: Sendable, Hashable {
    public private(set) var generation = 0
    /// When the settle may end, in seconds on the caller's clock.
    public private(set) var deadline: Double = 0

    public init() {}

    /// A new ask that holds the settle `hold` seconds from `now`: the ticket its task carries.
    public mutating func ask(now: Double = 0, hold: Double = 0) -> Int {
        generation &+= 1
        deadline = max(deadline, now + hold)
        return generation
    }

    /// Whether the ask holding `ticket` is still the newest, and so may write.
    public func current(_ ticket: Int) -> Bool { ticket == generation }

    /// What is left of the hold at `now`: the newest ask waits this long before it ends the settle.
    public func remaining(now: Double) -> Double { max(0, deadline - now) }
}

/// The thread a screen's panel belongs to: the root its parents lead to. A subagent's detail draws its root's
/// panel. A missing parent ends the walk at the last thread known; a loop ends after `limit` steps.
public enum PanelRoot {
    public static let limit = 32

    public static func root(of id: String, parent: (String) -> String?) -> String {
        var current = id
        for _ in 0..<limit {
            guard let next = parent(current), next != current else { return current }
            current = next
        }
        return current
    }
}

/// When the panel reads a thread's changed files (`ThreadChanges.files`): the key a watcher follows, which moves only
/// when a read is due. Nil while a turn runs, while the thread loads and before it holds a row, so nothing is read
/// per streamed row; it takes a value when the first usable fold arrives (from the cache or the host), again when a
/// catch-up makes the held rows live, and when a turn ends.
public enum PanelChangesRead {
    public static func key(running: Bool, loading: Bool, live: Bool, hasRows: Bool) -> String? {
        guard !running, !loading, hasRows else { return nil }
        return live ? "live" : "held"
    }
}

/// A chat's rows in the desk: a `List` row that sets its own insets loses the list's margins, so a measured chat's
/// rows carry the extra themselves and sit in the 768 pt column with the dock on the same edges: the lone transcript,
/// an orchestration's log, a chat page beside its hero or in the full-width pager. Read once per pass from the list's
/// own width. Outside the desk, and in a column no wider than the measure, it is 0 and the rows keep their 16 pt edges.
public enum TranscriptMeasure {
    public static func rowExtra(measured: Bool, frame: ShellFrame, width: CGFloat) -> CGFloat {
        guard measured, frame.isDesk, width > 0 else { return 0 }
        return max(0, PageMeasure.chat.sideInset(width: width, frame: frame) - PageMeasure.edge)
    }
}

extension ThreadChanges {
    /// The seqs of the edits of the file the edit at `seq` changed, as Changes groups them (one spelling of the path,
    /// the root's prefix taken off, failed edits left out), in transcript order: what a tap on a file in Changes
    /// opens, so the diff sums the edits its counts sum. Empty when `seq` is no edit there.
    public static func sameFile(as seq: Int, in edits: [Edit], root: String? = nil) -> [Int] {
        func key(_ edit: Edit) -> String? {
            files([Edit(path: edit.path, additions: 0, deletions: 0, seq: edit.seq)], root: root).first?.path
        }
        guard let target = edits.first(where: { $0.seq == seq }).flatMap(key) else { return [] }
        return edits.filter { !$0.failed && key($0) == target }.map(\.seq)
    }
}

/// Which notes editor a thread's Notes gets, for the panel and for the sheet, when one is already held for the
/// thread (an iPad's thread screen holds it). One editor while the two stand together (a sheet open as the window
/// crosses into the desk, the panel shown as the sheet opens), so a draft is never split. A host paired again under
/// the same id keeps that editor and points its saves at the new client (`retarget`): the draft and an open edit stay
/// where they are, and Done saves through the new client. The panel's answer reads none of the editor's state, so the
/// layout that asks it never observes an edit.
public enum NotesHandoff {
    public enum Use: Sendable, Hashable {
        /// The held editor, saving through the client it has.
        case keep
        /// A new editor.
        case fresh
        /// The held editor, its saves pointed at the client asking now.
        case retarget
    }

    /// `held`: an editor is held for this thread. `sameClient`: it saves through the client asking now.
    public static func forPanel(held: Bool, sameClient: Bool) -> Use {
        guard held else { return .fresh }
        return sameClient ? .keep : .retarget
    }

    /// `busy`: the held editor is editing or holds an unsaved draft. `panelHeld`: the panel has drawn it. A sheet takes
    /// the panel's editor only while it is busy; otherwise each presentation is its own, as it always was.
    public static func forSheet(held: Bool, sameClient: Bool, busy: Bool, panelHeld: Bool) -> Use {
        guard held, panelHeld, busy else { return .fresh }
        return sameClient ? .keep : .retarget
    }
}

/// A line the panel's narrow rows draw at an accessibility size, given a break after each slash of a path: the
/// Needs-you row's `rm -rf ios/TempCodeClient/.build` broke inside a name ("TempCodeClient/.buil" / "d") with no
/// space to break at (council 5a). The break is U+200B, a zero-width space, for the drawn words alone; what
/// VoiceOver reads keeps the line as it was.
public enum PathBreaks {
    public static let mark: Character = "\u{200B}"

    /// `text` with a break after every slash that runs into a name (never between two slashes, never before a space).
    public static func atSlashes(_ text: String) -> String {
        var out = ""
        out.reserveCapacity(text.count)
        var previous: Character?
        for character in text {
            if previous == "/", character != "/", !character.isWhitespace { out.append(mark) }
            out.append(character)
            previous = character
        }
        return out
    }
}
