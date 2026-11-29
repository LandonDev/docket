import CoreGraphics
import Foundation

// The iPad's frame as pure values (docs/IOS-DESIGN.md "iPad"): which of the three frames a window gets, the
// desk's lengths, which of its two sides show and what a press or a pick does to them, where the tabs are
// drawn, and the width each kind of screen reads at. No SwiftUI here; the app's Sources/Desk/ reads these.
// Every rule's input is the window's own width and size classes, never the device or its orientation, so the
// phone and the Duo (951 pt open) never meet a desk rule.

/// The frame the window gets, beside the pose: the phone's stacks, today's list beside a detail, or the desk
/// with its panel. Read from the root's own bounds as the pose is; its input is the window's width alone,
/// which no column can change, so it cannot feed back on itself.
public enum ShellFrame: String, Sendable, Hashable {
    /// Compact width: the phone, whole.
    case stack
    /// Regular width under `Desk.width`: the open Duo, a small iPad window.
    case split
    /// Regular width from `Desk.width`: the list, the detail and the panel.
    case desk

    public static func of(pose: ShellPose, width: CGFloat) -> ShellFrame {
        guard pose.isSplit else { return .stack }
        return width >= Desk.width ? .desk : .split
    }

    public var isDesk: Bool { self == .desk }

    /// Whether a write of the split's visibility binding may become his toggle. In the desk his press on the
    /// sidebar button is the only writer: a panel press changes what the split is asked to show and a turn
    /// changes its size without changing the pose, so a write of the split's own there is answered, never kept.
    public var keepsSplitWrite: Bool { self != .desk }
}

/// The desk's lengths, in points.
public enum Desk {
    /// The narrowest window that is a desk: above the open Duo's 951, under the 13-inch iPad's 1,032 upright.
    public static let width: CGFloat = 1000
    /// The sidebar column, the split's own widest.
    public static let sidebar: CGFloat = 320
    /// The panel, the desktop's right panel.
    public static let panel: CGFloat = 320
    /// What a thread keeps between the two sides.
    public static let thread: CGFloat = 480
    /// The narrowest window that shows both sides at once: the two columns and the thread's floor.
    public static let bothSides: CGFloat = sidebar + thread + panel
    /// A hero and its chat stand side by side from this body width (the desktop's 680 at the iPad's type size).
    public static let twoPane: CGFloat = 800
    /// The chat beside a diff or a file: the pane takes the body less this.
    public static let chatBeside: CGFloat = 420
    /// A reader stands its companion beside the viewer from this width, measured before the paper's cap.
    public static let companion: CGFloat = 900

    /// A change of the window's width that is a turn or a resize (more than a point): it starts the settle a
    /// change of pose does and drops a held write, so the split's writes around it are never read as his press.
    public static func resized(from: CGFloat, to: CGFloat) -> Bool { abs(to - from) > 1 }
}

/// Which of the desk's two sides show, and what a press or a pick does. With room for both
/// (`Desk.bothSides`) each side follows its own toggle. Narrower, one side stands at a time: the list stays
/// docked until he opens the panel; then the panel is what stays, and the list is a guest that comes at a
/// press on its button, in the panel's place, and goes at a pick of a row. All of it is derived: neither toggle is written by a
/// width, a route or a guest's coming and going, so a turn to landscape shows what he chose.
public struct DeskSides: Sendable, Hashable {
    /// Where a guest list lies in a narrow desk: docked in the panel's place for that moment, the thread keeping
    /// its width, or over the thread on the system's dimming with the panel unmoved. The spike chose docked
    /// (findings/ipad-ui/plan/spike.md): under `NavigationSplitView` an overlay either loops (UIKit's split
    /// behaviour, put back at every update) or remakes the thread at each crossing (a change of split style).
    public enum GuestPlace: String, Sendable, Hashable {
        case over
        case docked
    }

    public enum Side: String, Sendable, Hashable {
        case sidebar
        case panel
    }

    /// What the tab's sidebar asks to show before the desk has its say: his toggle, a wide route's hiding and
    /// his override of it, a landing (`SidebarVisibility`, `WorkTab.ListLanding`).
    public var list: Bool
    /// His panel toggle for the window.
    public var panel: Bool
    /// The screen in the detail draws a panel (`PanelSections.drawn`): a thread with something to show, or
    /// one whose panel he opened this visit.
    public var offered: Bool
    /// The list he called over a standing panel in a narrow desk. Never saved.
    public var guest: Bool
    /// The window's width.
    public var width: CGFloat
    public var guestPlace: GuestPlace

    public init(list: Bool = true, panel: Bool = true, offered: Bool = false, guest: Bool = false, width: CGFloat, guestPlace: GuestPlace = .docked) {
        self.list = list
        self.panel = panel
        self.offered = offered
        self.guest = guest
        self.width = width
        self.guestPlace = guestPlace
    }

    /// The window holds both sides beside a thread at its floor.
    public var roomForBoth: Bool { width >= Desk.bothSides }

    /// The panel has its toggle and something to show.
    public var panelWanted: Bool { panel && offered }

    /// One side at a time, and the panel is the one that stays: the list waits behind its button.
    public var listIsGuest: Bool { !roomForBoth && panelWanted }

    /// The side that stands in a narrow desk; nil with room for both, or with neither wanted.
    public var resting: Side? {
        if roomForBoth { return nil }
        if panelWanted { return .panel }
        return list ? .sidebar : nil
    }

    /// What is on screen.
    public struct Shown: Sendable, Hashable {
        /// The list is on screen.
        public var sidebar: Bool
        /// It lies over the thread (a guest, `GuestPlace.over`), taking no width from it.
        public var sidebarOver: Bool
        public var panel: Bool
        /// The width left to the detail's own screen.
        public var detail: CGFloat
    }

    public var shown: Shown {
        let sidebar = listIsGuest ? guest : list
        let over = sidebar && listIsGuest && guestPlace == .over
        // A docked guest takes the panel's place for the moment; the thread keeps its width.
        let panel = panelWanted && !(sidebar && listIsGuest && guestPlace == .docked)
        let taken = (sidebar && !over ? Desk.sidebar : 0) + (panel ? Desk.panel : 0)
        return Shown(sidebar: sidebar, sidebarOver: over, panel: panel, detail: max(0, width - taken))
    }

    /// What a press on the sidebar button did.
    public enum SidebarPress: Sendable, Hashable {
        /// The guest list came or went: nothing of his is written.
        case guest(Bool)
        /// His toggle, to this value: the tab writes it (`ShellNavigator.showSidebar`).
        case toggle(Bool)
    }

    /// His press on the sidebar button. Over a standing panel in a narrow desk it calls the list or sends it
    /// back; anywhere else it is his toggle, and the only thing in the desk that writes it.
    public mutating func pressSidebar() -> SidebarPress {
        if listIsGuest {
            guest.toggle()
            return .guest(guest)
        }
        list.toggle()
        return .toggle(list)
    }

    /// His press on the Panel button: shut when it shows, else open, on a screen with nothing to show too
    /// (the screen opens it on Notes for the visit: `offered` comes back true for the caller to keep). No
    /// button goes dead. Shutting the panel gives the list its place back. The button answers what is on screen:
    /// while a docked guest stands in the panel's place the panel is not shown, so a press brings it back there (the
    /// guest goes, his toggle stays on); it never turns off a panel he cannot see.
    public mutating func pressPanel() {
        if panelWanted && guest && !shown.panel {
            guest = false
        } else if shown.panel {
            panel = false
            guest = false
        } else {
            panel = true
            offered = true
        }
    }

    /// He picked a row in the list: a guest goes, so moving between threads costs no extra press. Nothing
    /// else moves and nothing is written.
    public mutating func picked() {
        guest = false
    }

    /// The window's width changed (a turn, a resize): a guest is of the narrow desk it was called in.
    public mutating func resized(to width: CGFloat) {
        self.width = width
        if roomForBoth { guest = false }
    }

    /// The detail moved to another screen, which may offer no panel: a guest is of the screen it was called over
    /// only while a panel still stands; `offered` is the new screen's answer.
    public mutating func moved(offered: Bool) {
        self.offered = offered
        if !listIsGuest { guest = false }
    }
}

/// Where the tabs are drawn. On an iPad the system floats its tab bar as a pill over the top of the window and
/// keeps a band for it above every column; there the system's bar is hidden and the same tabs stand in the
/// sidebar's foot. Everywhere else (the phone, the Duo, a compact iPad window, a large iPhone on its side) the
/// system's bar stays. The system's bar and a foot are never both drawn.
public enum TabChrome: String, Sendable, Hashable {
    case system
    case foot

    /// Where the system would draw the tabs at a regular width: a bar at the bottom, or the pill at the top.
    /// The one read of the idiom in the shell: the toolbar's edge cannot be read at the root and the open Duo
    /// is regular both ways too, so only the device says. It decides where four tabs are drawn, nothing else.
    public enum SystemBar: String, Sendable, Hashable {
        case bottom
        case top
    }

    public static func of(horizontal: SizeClass?, vertical: SizeClass?, systemBar: SystemBar) -> TabChrome {
        horizontal == .regular && vertical == .regular && systemBar == .top ? .foot : .system
    }
}

/// The width a screen in the desk's detail column reads at, centred as the desktop's pages are, never
/// stretched. Each screen asks for its own (`.pageMeasure(_:)` on its list, rows and dock): a wrapper round
/// every route would also inset work-kit's lists, carousels and a diff's gutter.
public enum PageMeasure: String, Sendable, Hashable, CaseIterable {
    /// A transcript, an agent's detail, a Messages conversation, each with its composer on the same edges.
    case chat
    /// A page of rows: Settings, a person, a held item, a meeting's page, a pull request, Work's small places.
    case page
    /// A plan, a report, Notes, a paper file.
    case document
    /// The message in Mail's reader.
    case mail
    /// A board, a grid, a table, a picture, a diff, a calendar: all of the column.
    case column

    /// The row inset at the screen's edge, as on the phone.
    public static let edge: CGFloat = 16

    /// The column's cap; nil: no cap.
    public var cap: CGFloat? {
        switch self {
        case .chat: 768
        case .page: 720
        case .document: 640
        case .mail: 680
        case .column: nil
        }
    }

    /// Whether the measure holds in a frame. A chat and a document read at theirs at every width (the rule
    /// that exists, `ReadingMeasure`); a page of rows and a mail are capped in the desk alone, so the phone
    /// and the Duo lay them out as they did.
    public func holds(in frame: ShellFrame) -> Bool {
        switch self {
        case .chat, .document: true
        case .page, .mail: frame.isDesk
        case .column: false
        }
    }

    /// The inset from each side of a container `width` wide to the column: the edge, or more to centre it.
    public func sideInset(width: CGFloat, frame: ShellFrame) -> CGFloat {
        guard let cap, holds(in: frame) else { return Self.edge }
        return max(Self.edge, (width - cap) / 2)
    }

    /// The column and its edges: what a dock spans so its box's edges are the column's.
    public func columnFrame(width: CGFloat, frame: ShellFrame) -> CGFloat {
        guard let cap, holds(in: frame) else { return width }
        return min(width, cap + 2 * Self.edge)
    }
}
