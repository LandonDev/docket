import CoreGraphics
import Foundation
import TempCodeContract

// The thread screen's frame as pure values: what kind of thread it is, which
// segments that kind has, which one shows and when the inactive one carries
// a dot, where the segmented control's pill sits at a pager offset, and the
// one line under the title. No SwiftUI here; the views in the app target's
// Sources/Thread/Frame/ draw these.
//
// Also here, the narrow values the screen keeps so its body runs only when
// one moves: what it reads of its session (`SessionFacts`) and of its polled
// file (`DocumentFacts`), the dot as kept state (`SegmentDot`), the two facts
// its pages read of the pager's offset (`PagerPages`), and the segment a
// screen opened on a row shows, once (`LandingChoice`). Two rules of screens
// the thread pushes stand with them until their own files are free to take
// them: when a held thread's account rows take a pick (`AccountPick`, the
// account menu's) and the part of a long diff line a row draws (`LineWindow`).

/// What the thread screen is framing: the type, or the two roles that win over it.
public enum ThreadKind: Hashable, Sendable {
    /// `parentId != nil`: the transcript alone, the agent role in the subtitle.
    case subagent
    /// `isMaster == true` on a root. Slot (e): the master view (thread 16).
    case master
    case chat, planning, projectPlan, implementation, orchestration, research
    /// A prototype root: its looks are the hero (Sources/Thread/Prototype/).
    case prototype
    /// `ThreadType.unknown(raw)`: the transcript alone.
    case other(String)

    /// nil → `.chat`; a subagent wins, then a master, then the thread's type.
    public init(_ session: SessionMeta?) {
        guard let session else {
            self = .chat
            return
        }
        if session.parentId != nil {
            self = .subagent
        } else if session.isMaster == true {
            self = .master
        } else {
            switch session.threadType {
            case .chat?, nil: self = .chat
            case .planning?: self = .planning
            case .projectPlan?: self = .projectPlan
            case .implementation?: self = .implementation
            case .orchestration?: self = .orchestration
            case .research?: self = .research
            case .prototype?: self = .prototype
            case .unknown(let raw)?: self = .other(raw)
            }
        }
    }
}

public enum ThreadSegment: String, CaseIterable, Identifiable, Sendable {
    case board, chat, plan, fleet, log, sources, looks
    /// A Work thread's item (milestone 47): the bar shows the item's own name.
    case item

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .board: "Board"
        case .chat: "Chat"
        case .plan: "Plan"
        case .fleet: "Fleet"
        case .log: "Log"
        case .sources: "Sources"
        case .looks: "Looks"
        case .item: "Item"
        }
    }

    /// The segments a kind has, in order. The hero is first; a chat, a
    /// subagent and an unknown type have the transcript alone.
    public static func segments(for kind: ThreadKind) -> [ThreadSegment] {
        switch kind {
        case .implementation: [.board, .chat]
        case .planning, .projectPlan: [.plan, .chat]
        case .orchestration: [.fleet, .log]
        case .research: [.sources, .chat]
        case .prototype: [.looks, .chat]
        // Slot (e), thread 16: the batch's board is the hero; the screen routes .board for .master to MasterView.
        case .master: [.board, .chat]
        case .subagent, .chat, .other: [.chat]
        }
    }

    /// A Work thread with an open item (milestone 47): a thread that is its transcript alone gains
    /// the item as its hero, Item and Chat; a thread with a hero of its own keeps it.
    ///
    /// In the desk (`frame`) an orchestration thread is its log alone, as on the desktop: its agents stand in
    /// the panel, so the Fleet page would say them twice. The split and the stack keep the pager's Fleet.
    public static func segments(for kind: ThreadKind, hasItems: Bool, frame: ShellFrame = .split) -> [ThreadSegment] {
        if frame.isDesk, kind == .orchestration { return [.log] }
        let plain = segments(for: kind)
        guard hasItems, plain == [.chat], kind != .subagent else { return plain }
        return [.item, .chat]
    }
}

/// What the thread's frame reads of the thread itself: whether it has a
/// board, agents or sources, the newest row that waits on the person, and
/// the todo labels the two-pane fit measures. The thread's model keeps one
/// (`ThreadModel.frame`) and assigns it only when it changes, so the thread
/// screen runs again when one of these moves and not at every row.
public struct FrameFacts: Sendable, Equatable {
    public var hasAgents = false
    public var hasBoard = false
    /// The board holds a source.
    public var hasSources = false
    /// The newest undecided approval or question.
    public var undecidedSeq: Int?
    public var todoLabels: [String] = []

    public init() {}

    /// From a fold whose newest undecided row is already known (`UndecidedTracker`).
    public init(_ fold: ThreadFold, undecidedSeq: Int?) {
        let board = fold.board
        hasAgents = !board.agents.isEmpty
        hasBoard = !board.todos.isEmpty || board.rounds.contains { !$0.isEmpty } || hasAgents
        hasSources = !board.sources.isEmpty
        self.undecidedSeq = undecidedSeq
        todoLabels = board.todos.map(\.content)
    }

    /// From the whole thread: its items are walked for the undecided row.
    public init(_ thread: ThreadState) {
        self.init(thread.fold, undecidedSeq: thread.fold.items.last { $0.item.needsUser }?.seq)
    }
}

/// The newest item that waits on the person, kept from write to write. A
/// long thread asked this of every item at every push; here only the items
/// written since the last ask are read again (`FoldChanges`), and a fold
/// made whole is read whole once.
public struct UndecidedTracker: Sendable {
    private var epoch = -1
    private var generation = -1
    private var index: Int?

    public init() {}

    public mutating func seq(in fold: ThreadFold) -> Int? {
        let changes = fold.changes
        let items = fold.items
        if epoch != changes.epoch {
            index = items.lastIndex { $0.item.needsUser }
        } else if generation != changes.generation {
            // Everything before the lowest item written is as it was.
            let from = min(max(0, changes.dirtyFrom(since: generation) ?? 0), items.count)
            if let found = items[from...].lastIndex(where: { $0.item.needsUser }) {
                index = found
            } else if let kept = index, kept < from {
                index = kept
            } else if index != nil {
                // The newest undecided row was written and decided: an older one may wait still.
                index = items[..<from].lastIndex { $0.item.needsUser }
            }
        }
        epoch = changes.epoch
        generation = changes.generation
        return index.flatMap { $0 < items.count ? items[$0].seq : nil }
    }
}

/// What the thread screen itself reads of its session: the facts that decide its frame (the kind, the scope,
/// the status, the plan's file) and nothing that moves while a turn works (the activity line, the context
/// meter, the time). The screen keeps one and assigns it only when it changes, so a meta push that moves none
/// of these runs the header, the menu, the hero page and the dock (each reads the meta itself) and never the
/// screen's own body.
public struct SessionFacts: Equatable, Sendable {
    /// The host lists the thread.
    public var exists = false
    public var kind: ThreadKind = .chat
    /// A Work thread (`scope: work`): an open item can be its hero.
    public var work = false
    public var status: SessionStatus?
    /// The plan or report file the screen polls.
    public var planPath: String?
    /// A root (no parent): it has Notes and a Live Activity.
    public var root = true
    /// The project whose plan chip the bar draws inside a shell.
    public var projectId: String?

    public init() {}

    public init(_ session: SessionMeta?) {
        exists = session != nil
        kind = ThreadKind(session)
        work = session?.scope == .work
        status = session?.status
        planPath = session?.planPath
        root = session?.parentId == nil
        projectId = session?.projectId
    }
}

/// What the frame reads of the polled plan or report file: whether it has words, and whether the report says
/// it is complete. Worked out once as the file lands (`ThreadScreenModel.poll`), since the second is a parse
/// of the whole file and the screen asked it on every pass.
public struct DocumentFacts: Equatable, Sendable {
    public var hasContent = false
    public var reportComplete = false

    public init() {}

    public init(_ document: String?) {
        let text = document?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        hasContent = !text.isEmpty
        reportComplete = hasContent && PlanDoc.report(document ?? "").isComplete
    }
}

/// What the thread is up to, as the segment rules read it.
public struct ThreadPhase: Equatable, Sendable {
    public let kind: ThreadKind
    public let status: SessionStatus?
    /// running || starting
    public let running: Bool
    public let hasBoard: Bool
    public let hasAgents: Bool
    public let planHasContent: Bool
    public let reportComplete: Bool
    /// Research activity has landed: a boarded source, a spawned angle or report text.
    public let hasSources: Bool
    /// The newest undecided approval or question.
    public let undecidedSeq: Int?
    /// A prototype has pinned a look (`EnvironmentClient.looks`).
    public let hasLooks: Bool

    /// From the whole thread, read once (`FrameFacts.init(_:)` walks its items).
    public init(session: SessionMeta?, thread: ThreadState, document: String?, hasLooks: Bool = false) {
        self.init(session: session, facts: FrameFacts(thread), document: document, hasLooks: hasLooks)
    }

    /// From what the thread's model keeps of it (`ThreadModel.frame`): no row is read.
    public init(session: SessionMeta?, facts: FrameFacts, document: String?, hasLooks: Bool = false) {
        self.init(kind: ThreadKind(session), status: session?.status, facts: facts, document: DocumentFacts(document), hasLooks: hasLooks)
    }

    /// From facts alone, as the thread screen holds them (`SessionFacts`, `ThreadModel.frame`, `DocumentFacts`):
    /// no meta is held, no row is read and no file is parsed.
    public init(kind: ThreadKind, status: SessionStatus?, facts: FrameFacts, document: DocumentFacts, hasLooks: Bool = false) {
        self.hasLooks = hasLooks
        self.kind = kind
        self.status = status
        running = status == .running || status == .starting
        hasAgents = facts.hasAgents
        hasBoard = facts.hasBoard
        planHasContent = document.hasContent
        reportComplete = document.reportComplete
        hasSources = facts.hasSources || hasAgents || planHasContent
        undecidedSeq = facts.undecidedSeq
    }

    /// A planning thread stopped on a question shows the question.
    public var questionForcesChat: Bool { kind == .planning && status == .waiting && undecidedSeq != nil }

    /// The segment the desktop makes the hero, by kind and phase.
    public func defaultSegment(in segments: [ThreadSegment]) -> ThreadSegment {
        switch kind {
        case .implementation: hasBoard ? .board : .chat
        case .planning, .projectPlan: planHasContent ? .plan : .chat
        // The desk's orchestration thread has no Fleet page (its agents are the panel's).
        case .orchestration: hasAgents && segments.contains(.fleet) ? .fleet : .log
        case .research: hasSources ? .sources : .chat
        // Looks once the thread has one, as an orchestration opens on Fleet only with agents.
        case .prototype: hasLooks ? .looks : .chat
        case .master, .subagent, .chat, .other: segments.first ?? .chat
        }
    }
}

public enum SegmentRules {
    /// The segment to show: a forced chat, else the remembered choice when
    /// the kind has it, else the default.
    public static func segment(chosen: ThreadSegment?, in segments: [ThreadSegment], phase: ThreadPhase) -> ThreadSegment {
        if phase.questionForcesChat, segments.contains(.chat) { return .chat }
        if let chosen, segments.contains(chosen) { return chosen }
        return phase.defaultSegment(in: segments)
    }

    /// The inactive transcript segment holding an undecided card the user
    /// has not looked at; nil when a board is present (its cards are inline),
    /// and nil in two-pane (both segments are on screen, so nothing is
    /// inactive). `seen` is the last seq the user saw on each segment.
    public static func dot(in segments: [ThreadSegment], phase: ThreadPhase, shown: ThreadSegment, seen: [ThreadSegment: Int], mode: ThreadLayoutMode = .pager) -> ThreadSegment? {
        dot(in: segments, undecidedSeq: phase.undecidedSeq, shown: shown, seen: seen, mode: mode)
    }

    /// The same rule from the one fact of the phase it reads: the newest undecided card.
    public static func dot(in segments: [ThreadSegment], undecidedSeq: Int?, shown: ThreadSegment, seen: [ThreadSegment: Int], mode: ThreadLayoutMode = .pager) -> ThreadSegment? {
        guard mode != .twoPane, let card = undecidedSeq, !segments.contains(.board) else { return nil }
        let home: ThreadSegment = segments.contains(.log) ? .log : .chat
        guard segments.contains(home), shown != home else { return nil }
        return card > (seen[home] ?? 0) ? home : nil
    }

    /// How much of the pill sits under segment `index` at pager offset
    /// `progress` (in pages), 0...1; the offset is clamped to the ends.
    public static func weight(of index: Int, progress: CGFloat, count: Int) -> CGFloat {
        let position = clamp(progress, count: count)
        return max(0, 1 - abs(position - CGFloat(index)))
    }

    /// The pill's rect at `progress` inside a bar of `size` with `inset` on every side.
    public static func pillRect(progress: CGFloat, count: Int, size: CGSize, inset: CGFloat) -> CGRect {
        let width = (size.width - 2 * inset) / CGFloat(max(1, count))
        return CGRect(x: inset + clamp(progress, count: count) * width, y: inset, width: width, height: size.height - 2 * inset)
    }

    /// Whether the agents button shows: children exist and no segment is
    /// `.fleet` (an orchestration root's Fleet segment is the list already).
    public static func showsAgents(children: Int, segments: [ThreadSegment]) -> Bool {
        children > 0 && !segments.contains(.fleet)
    }

    private static func clamp(_ progress: CGFloat, count: Int) -> CGFloat {
        min(max(progress, 0), CGFloat(max(1, count) - 1))
    }
}

/// The dot as the thread screen keeps it: the last seq he saw on each segment, and the frame the dot is judged
/// in. The screen's model holds one outside observation and publishes only `segment`, written when it
/// differs: a row landing on the segment in view moves what was seen and nothing he can see, so it runs no body.
public struct SegmentDot: Equatable, Sendable {
    /// Where the dot is judged: the segments, the newest undecided card, the segment shown and the layout.
    public struct Frame: Equatable, Sendable {
        public var segments: [ThreadSegment]
        public var undecidedSeq: Int?
        public var shown: ThreadSegment
        public var mode: ThreadLayoutMode

        public init(segments: [ThreadSegment], undecidedSeq: Int?, shown: ThreadSegment, mode: ThreadLayoutMode) {
            self.segments = segments
            self.undecidedSeq = undecidedSeq
            self.shown = shown
            self.mode = mode
        }
    }

    private var seen: [ThreadSegment: Int] = [:]
    private var frame: Frame?

    public init() {}

    /// Everything on `segment` up to `lastSeq` is seen.
    public mutating func saw(_ segment: ThreadSegment, lastSeq: Int) {
        seen[segment] = lastSeq
    }

    /// The frame moved: another segment shows, a card landed or was decided, the layout changed.
    public mutating func place(_ frame: Frame) {
        self.frame = frame
    }

    /// The segment that carries the dot now (`SegmentRules.dot`); nil before the first frame.
    public var segment: ThreadSegment? {
        guard let frame else { return nil }
        return SegmentRules.dot(in: frame.segments, undecidedSeq: frame.undecidedSeq, shown: frame.shown, seen: seen, mode: frame.mode)
    }
}

/// A pager's pages as the two facts they read of its offset: which pages a swipe has any part of on screen,
/// and which page it rests on. The thread screen works both out in the scroll's own callback and keeps them as
/// state it writes only when they flip, twice a swipe; the offset, which moves every frame, goes to the segment
/// bar's pill alone. The answers are `ThreadPose.pageInView` and `ThreadPose.pageAtRest`, asked without the offset.
public enum PagerPages {
    /// Past any pager's page count: an offset beyond it is no page.
    static let farthest = 1_000_000.0

    /// The pages with any part in view at `progress`, the pager's offset in pages: the two it lies between,
    /// less one a hair from wholly out. Empty before the first layout (no offset yet).
    public static func inView(progress: Double) -> Set<Int> {
        guard progress.isFinite, abs(progress) < farthest else { return [] }
        let below = Int(progress.rounded(.down))
        return Set([below, below + 1].filter { $0 >= 0 && abs(progress - Double($0)) < 1 - ThreadPose.pageHair })
    }

    /// The page the pager rests on at `progress`, give or take a hair; nil part way through a swipe.
    public static func atRest(progress: Double) -> Int? {
        guard progress.isFinite, abs(progress) < farthest else { return nil }
        let nearest = progress.rounded()
        guard nearest >= 0, abs(progress - nearest) < ThreadPose.pageHair else { return nil }
        return Int(nearest)
    }

    /// `page` is on screen: it is the one shown, or a swipe has part of it in view.
    public static func onScreen(_ page: Int, shown: Int?, inView: Set<Int>) -> Bool {
        shown == page || inView.contains(page)
    }

    /// `page` is the one shown and the pager rests on it. With no page in view the pager has not been laid
    /// out (an offset always lies within a page of one), and the page shown is at rest.
    public static func atRest(_ page: Int, shown: Int?, inView: Set<Int>, rest: Int?) -> Bool {
        guard shown == page else { return false }
        return inView.isEmpty || rest == page
    }
}

/// A screen opened on a row (a search hit, a notice with a seq) shows the segment that holds the row, once.
/// It asked again at every change of the segment list for as long as the screen lived, so a Work item opening
/// later, or the window crossing the desk's width, put Chat back over the segment he had since chosen.
public struct LandingChoice: Equatable, Sendable {
    public private(set) var pending: Bool

    /// `landing`: the screen opens on a row.
    public init(landing: Bool) {
        pending = landing
    }

    /// The segment to choose now, nil once the choice is made. `known`: the host has named the thread, so
    /// the list is its own; before that a chat's list stands in for it, and the choice is asked again.
    public mutating func take(in segments: [ThreadSegment], known: Bool) -> ThreadSegment? {
        guard pending else { return nil }
        if known { pending = false }
        return segments.contains(.log) ? .log : .chat
    }
}

/// A held thread's account rows (Antigravity's Google accounts) take his pick only between turns: the host
/// refuses `session.reroute` while the thread is starting, running or waiting on him (sessions.ts `reroute`).
/// A watching thread takes it for its next turn.
public enum AccountPick {
    public static func open(status: SessionStatus) -> Bool {
        switch status {
        case .starting, .running, .waiting: false
        default: true
        }
    }

    /// Why the rows only read while the turn is live.
    public static let closedLine = "Pick once this turn ends"
}

/// The part of a long diff line its row draws. A diff line has no length cap, and a minified bundle's line
/// laid out whole is one text hundreds of thousands of points wide. A line past `whole` is cut to the
/// columns in view and a margin either side, counted as the hunk's reach counts them (`DiffHunk.widestChars`:
/// an ASCII scalar one column, any other two); a shorter line is drawn whole, as it always was.
public enum LineWindow {
    /// A line of at most this many UTF-8 bytes (so at most this many columns) is drawn whole.
    public static let whole = 512
    /// Columns kept past each side of the column in view, so a rubber band or a part column shows no gap.
    public static let margin = 16

    public struct Slice: Equatable, Sendable {
        public let text: String
        /// How far the slice's start lies left of the text column's leading edge, in points.
        public let shift: CGFloat
    }

    /// `offset` is the hunk's sideways offset in points, `width` the text column's, `charWidth` one column's.
    public static func slice(_ text: String, offset: CGFloat, width: CGFloat, charWidth: CGFloat) -> Slice {
        guard text.utf8.count > whole, charWidth > 0, offset.isFinite, width.isFinite else { return Slice(text: text, shift: offset) }
        let first = max(0, Int((offset / charWidth).rounded(.down)) - margin)
        let count = max(0, Int((width / charWidth).rounded(.up))) + 2 * margin
        let scalars = text.unicodeScalars
        var index = scalars.startIndex
        var column = 0
        while index < scalars.endIndex, column < first {
            column += scalars[index].isASCII ? 1 : 2
            index = scalars.index(after: index)
        }
        let start = index
        let startColumn = column
        while index < scalars.endIndex, column < startColumn + count {
            column += scalars[index].isASCII ? 1 : 2
            index = scalars.index(after: index)
        }
        return Slice(text: String(scalars[start..<index]), shift: offset - CGFloat(startColumn) * charWidth)
    }
}

/// The one line under the title, as data: the mark and the words, in order.
public struct ThreadHeaderLine: Equatable, Sendable {
    public enum Tone: Equatable, Sendable { case info, warning, destructive, tertiary }

    public enum Mark: Equatable, Sendable {
        case empty, spinner, dot(Tone), paused, stopped
    }

    /// The line names the thread, never its model or its time: the
    /// composer's row says the model and the slot above it the one clock.
    public enum Part: Equatable, Sendable {
        /// Slot (a): thread 22 renders this as its host chip and dot.
        case host(String)
        /// "Master", tertiary.
        case master
        /// The type label, tinted, medium weight.
        case type(ThreadType)
        /// A subagent's role.
        case agent(AgentType)
        /// The account the thread spends from (`session.account`), nil for Auto; only for a provider the gateway routes (thread 24's chip).
        case account(String?)
        /// A state's word ("Queued", "Stopped"), and its reason drawn as a
        /// quieter text beside it ("Waiting for X", "The harness is gone").
        case words(String, detail: String? = nil)
    }

    public let mark: Mark
    public let parts: [Part]

    public init(session: SessionMeta, hostName: String?) {
        var parts: [Part] = []
        if let hostName { parts.append(.host(hostName)) }
        let root = session.parentId == nil
        if root, session.isMaster == true { parts.append(.master) }
        var identity: [Part] = root ? [.type(session.threadType ?? .chat)] : [.agent(session.agentType)]
        if RoutedProvider.routes(session.provider) { identity.append(.account(session.account)) }
        let mark: Mark
        switch session.status {
        case .running, .starting:
            // The turn's phase (the CLI starting, the provider slow or
            // refusing) is the transcript's working line, never the header's.
            mark = .spinner
            parts += identity
        case .watching:
            mark = .dot(.info)
            parts += identity
        case .waiting:
            mark = .dot(.warning)
            parts += identity
        case .error:
            mark = .dot(.destructive)
            parts += identity
        case .paused:
            mark = .paused
            parts += identity
        case .queued:
            mark = .dot(.tertiary)
            let queued = StatusWords.queuedLine(session)
            parts.append(.words(queued.title, detail: queued.detail))
        case .stopped:
            mark = .stopped
            parts.append(.words(StripWords.stopped.title, detail: StripWords.stopped.detail))
        case .idle, .done, .unknown:
            // A settled root whose subagents still work shows the spinner.
            mark = session.treeHasLiveWork == true ? .spinner : .empty
            parts += identity
        }
        self.mark = mark
        self.parts = parts
    }

    /// The line under the title, or nil inside a project's shell: there the
    /// bar names the project, the strip's chip says the state, the composer's
    /// row the model and the slot the time, so the line would say it twice.
    /// A subagent's screen and a bare chat keep it.
    public static func subtitle(session: SessionMeta, hostName: String?, inShell: Bool) -> ThreadHeaderLine? {
        inShell ? nil : ThreadHeaderLine(session: session, hostName: hostName)
    }

    /// The parts with the host dropped, for `ViewThatFits`.
    public var withoutHost: [Part] {
        parts.filter { if case .host = $0 { false } else { true } }
    }

    /// Compact height (folded landscape): a 32 pt bar has no room for a line
    /// under the title, so the header draws the mark leading the title on one
    /// line and no words. The mark says the state; the type and the account
    /// are in the row the person came from, the model in the composer's row,
    /// and the slot shows the elapsed.
    public var compactHeight: [Part] { [] }

    /// The shortest form: the words alone ("Queued", "Stopped") or the type.
    public var compact: [Part] {
        if case .words(let words, _)? = parts.last {
            return [.words(words)]
        }
        return withoutHost.filter {
            switch $0 {
            case .type, .agent: true
            default: false
            }
        }
    }
}

/// The thread's ellipsis menu, in order. Inside a project's shell the
/// account chip has no subtitle to sit in, so it moves here as "Account…",
/// after Rename, opening the same sheet; Move to appears only with another computer.
public enum ThreadMenuItem: Sendable, Hashable {
    case rename, account, move, pin, master, fleet, resources, archive

    /// `routed`: the thread spends from an account (`AccountScope.of` is not nil). `sheeted`: the phone, whose sheet of
    /// the thread's things holds Resources.
    public static func items(root: Bool, inShell: Bool, routed: Bool, sheeted: Bool = false) -> [ThreadMenuItem] {
        var items: [ThreadMenuItem] = [.rename]
        if inShell, routed { items.append(.account) }
        items.append(.move)
        if root { items += sheeted ? [.pin, .master, .fleet, .archive] : [.pin, .master, .fleet, .resources, .archive] }
        return items
    }
}
