import CoreGraphics
import Foundation

// The shell's rules in the desk (docs/IOS-DESIGN.md "iPad"), each answering exactly as today outside it: what the
// split is told about its sidebar and what each source of a write does (`DeskSidebar`), the margins a page's
// measure gives its scroll content, rows and dock (`PageMeasureInsets`), whether the system's tab bar is hidden
// (`TabChrome.hidesSystemBar`), and the tabs the sidebar's foot draws (`FootTabs`).

/// The sidebar in the desk. Outside it every answer is today's. In it the desk's sides decide what shows, his
/// press on the sidebar button is the only writer of his toggle, a write of the split's own binding is answered
/// and never kept, and a change of the window's width starts the settle a change of pose does.
public enum DeskSidebar {
    /// What the split is told to show. `today`: the tab's own answer without a held write (his toggle, a wide
    /// route's hiding and his override of it, a landing); `held`: a held write of the split's, which only
    /// outside the desk can exist; `sides`: the desk's sides, with `list` still to be filled in.
    public static func shows(frame: ShellFrame, today: Bool, held: Bool?, sides: DeskSides) -> Bool {
        guard frame.isDesk else { return held ?? today }
        var sides = sides
        sides.list = today
        return sides.shown.sidebar
    }

    /// Whether a write of the split's binding may become his toggle: today's time rule (`byTime`,
    /// `ShellPose.keepsVisibilityWrite`) outside the desk; never in it (`ShellFrame.keepsSplitWrite`).
    public static func keepsWrite(frame: ShellFrame, byTime: Bool) -> Bool {
        frame.keepsSplitWrite && byTime
    }

    /// Whether a change of the window's width starts the settle (`ShellNavigator.poseChangedAt`) and drops a held
    /// write: in the desk, a turn or a resize (`Desk.resized`); a crossing in or out of the desk too. Outside the
    /// desk the width never did, so the Duo's rules stand.
    public static func settles(frame: ShellFrame, wasFrame: ShellFrame, from: CGFloat, to: CGFloat) -> Bool {
        if frame != wasFrame, frame.isDesk || wasFrame.isDesk { return true }
        return frame.isDesk && Desk.resized(from: from, to: to)
    }
}

/// A page's measure as the margins the kit applies. Nil and 0 outside the desk and for `.column`: the phone, the
/// Duo and the split lay a screen out as they did.
public enum PageMeasureInsets {
    /// The horizontal margin of the screen's own scroll content, beyond the edge its rows keep: nil (the system's
    /// own) outside the desk, for a measure that does not hold, and before the screen's width is known.
    public static func scrollMargin(_ measure: PageMeasure, width: CGFloat, frame: ShellFrame) -> CGFloat? {
        guard frame.isDesk, measure.cap != nil, measure.holds(in: frame), width > 0 else { return nil }
        return measure.sideInset(width: width, frame: frame) - PageMeasure.edge
    }

    /// The column and its edges in a container `width` wide: the whole width outside the desk.
    public static func columnFrame(_ measure: PageMeasure, width: CGFloat, frame: ShellFrame) -> CGFloat {
        frame.isDesk ? measure.columnFrame(width: width, frame: frame) : width
    }

    /// The widest a bottom bar (`tcBottomBar`) is drawn, centred: the column and its edges in the desk; nil (as
    /// today, the whole width) with no measure, outside the desk, or for `.column`.
    public static func barCap(_ measure: PageMeasure?, frame: ShellFrame) -> CGFloat? {
        guard let measure, frame.isDesk, measure.holds(in: frame), let cap = measure.cap else { return nil }
        return cap + 2 * PageMeasure.edge
    }

    /// What a measured screen scrolls in. In the desk the detail runs under the sidebar, whose width is its leading
    /// safe inset; a `List` takes the larger of a side's safe inset and its margin, a `ScrollView` their sum
    /// (iPadOS 27.0, proven on the simulator).
    public enum Holder: Sendable { case list, scrollView }

    /// One side's scroll margin: the measure's `margin`, with that side's safe inset counted in for a `List`. nil
    /// stays nil: the system's own. The margin is the measure's extra alone: a kit row (`tcRow`) keeps its own 16 pt
    /// text edge inside its cell, and a section header steps in by the same extra (`MeasuredHeaderInset`), so in a
    /// column narrower than the measure (Settings in a 712 pt column) the rows and the headers both stand 16 pt in,
    /// as a ScrollView page's content does, and from 784 pt (a page) both move in together.
    public static func side(_ margin: CGFloat?, safe: CGFloat, holder: Holder = .list) -> CGFloat? {
        margin.map { holder == .list ? max(0, $0) + max(0, safe) : $0 }
    }
}

extension TabChrome {
    /// Whether the system's tab bar is hidden on a screen that asked `asked` on the phone: always with the foot
    /// (the bar and a foot are never both drawn); else what the screen asked.
    public func hidesSystemBar(asked: Bool) -> Bool {
        self == .foot || asked
    }
}

/// The tabs the sidebar's foot draws: the phone's, in its order, Work only while it shows.
public enum FootTabs {
    public static func tabs(showsWork: Bool) -> [AppTab] {
        AppTab.allCases.filter { $0 != .work || showsWork }
    }

    /// VoiceOver's place of a tab in the foot, "2 of 4"; nil for a tab the foot does not draw.
    public static func position(of tab: AppTab, showsWork: Bool) -> String? {
        let tabs = tabs(showsWork: showsWork)
        guard let index = tabs.firstIndex(of: tab) else { return nil }
        return "\(index + 1) of \(tabs.count)"
    }

    /// Whether the foot is drawn over a split: the tabs are the foot's, the window is split and the list is on
    /// screen (what shows, never his toggle: a landing shows the list over a hidden toggle).
    public static func shows(chrome: TabChrome, split: Bool, sidebarVisible: Bool) -> Bool {
        chrome == .foot && split && sidebarVisible
    }

    /// The foot's lengths: a tab's target (over the 44 pt floor), the capsule's inset round the tabs (so the tab's
    /// capsule is concentric with the foot's: 25 + 4 = 29), its distance from the column's sides and foot, and the gap
    /// between a glyph and its label.
    public static let target: CGFloat = 50
    public static let inset: CGFloat = 4
    public static let side: CGFloat = 12
    public static let gap: CGFloat = 14
    public static let labelGap: CGFloat = 2
}

/// The desk's columns as a line over the whole split sees them.
public enum DeskColumns {
    public struct Edges: Sendable, Hashable {
        public var leading: CGFloat
        public var trailing: CGFloat

        public init(leading: CGFloat, trailing: CGFloat) {
            self.leading = leading
            self.trailing = trailing
        }
    }

    /// How far the detail column stands in from each side of the window: the sidebar's column while it shows, the
    /// panel's while it shows. Outside the desk, none: a line over the whole tab stays centred on the window.
    public static func detailEdges(frame: ShellFrame, sidebar: Bool, panel: Bool) -> Edges {
        guard frame.isDesk else { return Edges(leading: 0, trailing: 0) }
        return Edges(leading: sidebar ? Desk.sidebar : 0, trailing: panel ? Desk.panel : 0)
    }
}

extension DeskSides {
    /// Something asked to show the panel on a section (More's Results): the panel wanted and offered, a guest list
    /// sent back so the panel takes its place. Already on screen, nothing moves; it never shuts the panel.
    public mutating func reveal() {
        guard !shown.panel else { return }
        panel = true
        offered = true
        guest = false
    }
}

/// The desk state's two width facts. The sides follow the window's exact width (a point either side of 1,120 is
/// a different answer); only the settle of the split's writes ignores a change of a point or less (`Desk.resized`).
public enum DeskWidth {
    public struct Change: Sendable, Hashable {
        /// The sides must be asked again at the new width.
        public var sides: Bool
        /// The navigators' settle starts.
        public var settles: Bool
    }

    public static func change(from: CGFloat, to: CGFloat) -> Change {
        Change(sides: from != to, settles: Desk.resized(from: from, to: to))
    }
}

/// The Inbox's own split (its list beside the item): in the desk its list takes the desk's 320 pt column, as every
/// other tab's sidebar does; elsewhere the 320 to 420 it always asked.
public enum InboxList {
    public static func column(frame: ShellFrame) -> SidebarColumn {
        frame.isDesk
            ? SidebarColumn(min: Desk.sidebar, ideal: Desk.sidebar, max: Desk.sidebar)
            : SidebarColumn(min: 320, ideal: 360, max: 420)
    }
}

/// The Inbox's one split on an iPad, collapsed in compact width: which column shows, and what the split's own move
/// back to the list does to the tab's path.
extension InboxColumns {
    public enum CompactColumn: Sendable, Hashable {
        case list
        case detail
    }

    /// The item (and what was pushed under it) while one is picked; the list otherwise.
    public static func compactColumn<Element: Hashable>(_ path: [Element]) -> CompactColumn {
        path.isEmpty ? .list : .detail
    }

    /// The split moved to `column` (Back from the item in compact width): to the list clears the path, as the stack's
    /// Back to its root did; anything else leaves it.
    public static func moved<Element: Hashable>(_ path: [Element], to column: CompactColumn) -> [Element] {
        column == .list ? [] : path
    }
}

/// What the pad proof's column probe judges (DEBUG's `DeskColumnsProbe` reads UIKit and asks these): which scroll view
/// holds a column's content, and whether a column is on screen at all.
public enum ProbeRules {
    /// A scroll view that holds a column's rows: it scrolls up and down, never a horizontal pager however tall (the
    /// thread's segment pager holds the transcript's list inside it). Horizontal: paging across, or content wider
    /// than the view while no taller than it.
    public static func holdsRows(contentSize: CGSize, bounds: CGSize, paging: Bool) -> Bool {
        guard bounds.width > 0, bounds.height > 0 else { return false }
        let across = contentSize.width > bounds.width + 1
        let down = contentSize.height > bounds.height + 1
        if paging && across { return false }
        return !(across && !down)
    }

    /// A column is on screen: some of it inside the window's width, with a width of its own (a hidden sidebar is laid
    /// out off the leading edge, or not at all).
    public static func columnShows(minX: CGFloat, maxX: CGFloat, windowWidth: CGFloat) -> Bool {
        maxX - minX > 0 && maxX > 0 && minX < windowWidth
    }

    /// The room between the sides, in the window: the detail column's measured span less the part the VISIBLE
    /// sidebar covers (on iPadOS 26 and later the detail runs under a floating sidebar; a docked one already displaces
    /// it, and then nothing is taken) and less the part the panel's own measured bounds cover (so a panel mid-move
    /// takes what it covers now). `detail.width` is this room's width, the measure notes' x run from its leading edge,
    /// and the probe reads the detail's content only from a scroll view whose middle lies in it (never the panel's
    /// own list). A side not on screen is nil.
    public static func room(column: ClosedRange<CGFloat>, sidebar: ClosedRange<CGFloat>?, panel: ClosedRange<CGFloat>?) -> ClosedRange<CGFloat> {
        var lower = column.lowerBound
        var upper = column.upperBound
        if let sidebar, sidebar.overlaps(column) { lower = min(upper, max(lower, sidebar.upperBound)) }
        if let panel, panel.overlaps(column) { upper = max(lower, min(upper, panel.lowerBound)) }
        return lower...upper
    }

    /// The panel's span when its own frame note is missing (a pushed page's panel writes none) but it stands: its
    /// width at the column's trailing edge.
    public static func standingPanel(column: ClosedRange<CGFloat>, shown: Bool, width: CGFloat) -> ClosedRange<CGFloat>? {
        guard shown, width > 0 else { return nil }
        return max(column.lowerBound, column.upperBound - width)...column.upperBound
    }

    /// Where the detail's content is read from: the room, or, while a pane stands beside the chat (`chat.width`), the
    /// chat's own column at the room's trailing edge: the chat is what starts under the strip; a pane's file starts
    /// under the pane's own row.
    public static func contentRoom(_ room: ClosedRange<CGFloat>, chatBeside: CGFloat?) -> ClosedRange<CGFloat> {
        guard let chatBeside, chatBeside > 0 else { return room }
        return max(room.lowerBound, room.upperBound - chatBeside)...room.upperBound
    }

    /// Of the candidate scroll views (their horizontal spans), the one that holds the most of the room: the thread's
    /// transcript or the document, never a narrower column beside it (a panel, a reader's Comments) whose middle also
    /// lies in the room. nil when none overlaps it.
    public static func widest(_ spans: [ClosedRange<CGFloat>], in room: ClosedRange<CGFloat>) -> Int? {
        var best: (index: Int, overlap: CGFloat)?
        for (index, span) in spans.enumerated() {
            let overlap = min(span.upperBound, room.upperBound) - max(span.lowerBound, room.lowerBound)
            if overlap > 0, overlap > (best?.overlap ?? 0) { best = (index, overlap) }
        }
        return best?.index
    }

    /// A scroll view belongs to the room: its middle lies in it.
    public static func inRoom(minX: CGFloat, maxX: CGFloat, room: ClosedRange<CGFloat>) -> Bool {
        room.contains((minX + maxX) / 2)
    }

    /// Chrome clearance: where the column's content may start, in the window. The scroll view's visible top plus the
    /// safe area it is given: under the bar, the strip or the segment bar, whatever its rows do (a short chat anchored
    /// at its foot, a transcript scrolled under the strip). A band the system's tab bar leaves is safe area, so it
    /// raises this line and fails against the bar; a gap the screen draws as its own inset is its content's, and the
    /// first drawn row (`row.top`) says it.
    public static func clearance(visibleTop: CGFloat, safeTop: CGFloat) -> CGFloat {
        visibleTop + max(0, safeTop)
    }

    /// The notes a column's probe writes, cleared when the column, or the whole split, is not on screen.
    public static func columnKeys(_ name: String) -> [String] {
        var keys = ["bar.bottom.\(name)", "content.top.\(name)", "\(name).width"]
        if name == "detail" { keys.append("tabs.band") }
        return keys
    }
}

/// Which row of a list the detail belongs to, so the list beside it shows where he is (the iPad's lists, derived from
/// the detail's root, never stored). A page no list holds (Settings, Hosts, a held item) marks nothing.
public enum ListMark {
    public enum Holder: Sendable, Hashable {
        /// A project's shell, by its key (`ProjectPairs.key`): its workspace's row.
        case project(String)
        /// A thread at the detail's root: its project's workspace, or its own workspace.
        case thread(environmentId: String, sessionId: String)
        /// A place of every job that takes the detail (Mail, Tasks, Agenda): its place row.
        case place(WorkPlace)
        /// A job's place, by the job's workspace key: the job's row.
        case job(String)
        /// A job's own view (its Mail, Tasks, Agenda…): the job's row.
        case workspace(environmentId: String, workspaceId: String)
    }

    public static func holder(of route: Route?) -> Holder? {
        switch route {
        case .project(let key, _, _)?: return .project(key)
        case .thread(let environmentId, let sessionId, _)?: return .thread(environmentId: environmentId, sessionId: sessionId)
        case .place(let place, let job)?:
            if let job { return .job(job) }
            return ShellPaths.lifePlaces.contains(place) ? .place(place) : nil
        case .workView(let environmentId, let workspaceId, _)?: return .workspace(environmentId: environmentId, workspaceId: workspaceId)
        default: return nil
        }
    }
}

extension FootTabs {
    /// The foot's tabs show their labels under their glyphs, as the system's bar does, except at an accessibility
    /// text size: there each tab is its glyph alone, its name read by VoiceOver and shown large on a long press.
    public static func showsLabels(accessibilitySize: Bool) -> Bool { !accessibilitySize }
}

/// The Panel button's words, from what is on screen (`DeskState.panelShown`), never from his toggle: with a docked
/// guest in the panel's place the panel is not shown, so the button says Show Panel and its press brings it back.
public enum PanelButtonWords {
    public static func label(shown: Bool, agentWaits: Bool) -> String {
        let words = shown ? "Hide Panel" : "Show Panel"
        return agentWaits ? "\(words), an agent needs you" : words
    }
}
