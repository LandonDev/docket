import Observation
import SwiftUI
import TempCodeClient

// The desk's shared state (docs/IOS-DESIGN.md "iPad"): the window's frame, where the tabs are drawn and the
// measure a screen asked for, as environment values; and the window's two sides (`DeskState`) over the pure
// `DeskSides`. RootView publishes all of it; outside the desk every value keeps its default and nothing reads
// differently.

extension EnvironmentValues {
    /// The window's frame, published by RootView beside \.shellPose. `.stack` until the root says.
    @Entry var shellFrame: ShellFrame = .stack
    /// Where the tabs are drawn, published by RootView. `.system` until the root says.
    @Entry var tabChrome: TabChrome = .system
    /// The measure the screen asked for with `.pageMeasure(_:)`; nil: none. `tcBottomBar` reads it.
    @Entry var pageMeasure: PageMeasure? = nil
}

/// The window's desk state: one for the app's one window, made by RootView and put in the environment with
/// `.environment(desk)` on an iPad alone; read with `@Environment(DeskState.self) private var desk: DeskState?`.
@MainActor @Observable
final class DeskState {
    /// Where a guest list lies in a narrow desk. The spike (findings/ipad-ui/plan/spike.md §6) found neither
    /// overlay keeps the view tree on iPadOS 27 (UIKit's behaviour loops; `.prominentDetail` remakes the detail
    /// at each crossing), so the list docks in the panel's place.
    static let guestPlace: DeskSides.GuestPlace = .docked

    /// The window's frame and width, set by RootView. The exact width is observed for the reader that lays out by it
    /// (`BesideWatch`); the sides read `exactWidth` and `roomForBoth`, so a step of a live resize moves no sidebar,
    /// toolbar or panel reader until the window crosses `Desk.bothSides` (audit C#3).
    private(set) var frame: ShellFrame = .stack
    private(set) var width: CGFloat = 0
    @ObservationIgnored private var exactWidth: CGFloat = 0
    /// The window holds the list and the panel together (`DeskSides.roomForBoth`); written only when it flips.
    private(set) var roomForBoth = false
    /// His panel toggle for the window (UserDefaults, `PanelToggle.key`).
    private(set) var panelWanted: Bool
    /// The screen in the detail draws a panel now (`PanelSections.drawn`). The thread screen that is on
    /// screen sets it true or false as its facts move, and false when it leaves; no other screen offers one.
    var panelOffered: Bool = false {
        didSet {
            guard panelOffered != oldValue else { return }
            var sides = sides(list: true)
            sides.moved(offered: panelOffered)
            if guest != sides.guest { guest = sides.guest }
        }
    }
    /// The list he called over a standing panel in a narrow desk. Never saved.
    private(set) var guest: Bool = false
    /// Moves each time his Panel press opened the panel on a screen that offered none: the thread screen
    /// marks its visit (`PanelStore`) and shows Notes.
    private(set) var openedForVisit: Int = 0
    /// The last Panel or sidebar press came from a key (⌘B, ⇧⌘R): the change does not animate.
    private(set) var lastPressByKey: Bool = false

    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        panelWanted = PanelToggle(saved: defaults.object(forKey: PanelToggle.key)).shown
    }

    /// Whether the panel's column is on screen now: `sides(list:).shown.panel` (the list never decides it).
    /// Never outside the desk.
    var panelShown: Bool { frame.isDesk && sides(list: true).shown.panel }

    /// The desk's sides for the tab's own answer about its list (`list`: what the tab's sidebar asks before
    /// the desk has its say).
    func sides(list: Bool) -> DeskSides {
        _ = roomForBoth // read in the exact width's place, so a reader of the sides wakes when it flips
        return DeskSides(
            list: list, panel: panelWanted, offered: panelOffered, guest: guest, width: exactWidth,
            guestPlace: Self.guestPlace)
    }

    /// His press on the Panel button (or ⇧⌘R). On a screen with nothing to show it opens the panel for the
    /// visit: `openedForVisit` moves and the screen shows Notes. With a docked guest in the panel's place it brings
    /// the panel back there (the guest goes; his saved toggle is unchanged), never turning off a hidden panel.
    func pressPanel(byKey: Bool = false) {
        var sides = sides(list: true)
        sides.pressPanel()
        lastPressByKey = byKey
        if panelWanted != sides.panel {
            panelWanted = sides.panel
            defaults.set(sides.panel, forKey: PanelToggle.key)
        }
        if guest != sides.guest { guest = sides.guest }
        if sides.offered, !panelOffered {
            panelOffered = true
            openedForVisit &+= 1
        }
    }

    /// Something asked for the panel on a section (More's Results): it is wanted and saved, offered, and a guest list
    /// goes back so the panel takes its place. Already showing, nothing moves; it never shuts the panel.
    func revealPanel() {
        var sides = sides(list: true)
        sides.reveal()
        if panelWanted != sides.panel {
            panelWanted = sides.panel
            defaults.set(sides.panel, forKey: PanelToggle.key)
        }
        if guest != sides.guest { guest = sides.guest }
        if sides.offered, !panelOffered {
            panelOffered = true
            openedForVisit &+= 1
        }
    }

    /// His press on a Panel button that is not a thread's (a reader's companion column): the window's one toggle
    /// flips and is saved. No screen is asked to open on Notes, and shutting it gives a guest list its place back.
    func pressCompanion(byKey: Bool = false) {
        lastPressByKey = byKey
        panelWanted.toggle()
        defaults.set(panelWanted, forKey: PanelToggle.key)
        if !panelWanted, guest { guest = false }
    }

    /// His press on the sidebar button (or ⌘B). A `.guest` answer writes nothing of his; a `.toggle` answer is
    /// for the tab to write (`ShellNavigator.showSidebar`).
    func pressSidebar(list: Bool, byKey: Bool = false) -> DeskSides.SidebarPress {
        var sides = sides(list: list)
        let press = sides.pressSidebar()
        lastPressByKey = byKey
        if guest != sides.guest { guest = sides.guest }
        return press
    }

    /// He picked a row in the list: a guest goes.
    func picked() {
        if guest { guest = false }
    }

    /// The root's frame and width, from its own bounds. The sides follow the exact width; the answer, whether the
    /// width changed as a turn or a resize does (`DeskWidth.change`), is for the navigators' settle alone. A guest
    /// is of the narrow desk it was called in.
    @discardableResult
    func place(frame: ShellFrame, width: CGFloat) -> Bool {
        let change = DeskWidth.change(from: self.width, to: width)
        if self.frame != frame { self.frame = frame }
        if change.sides {
            var sides = sides(list: true)
            sides.resized(to: width)
            exactWidth = width
            self.width = width
            if roomForBoth != sides.roomForBoth { roomForBoth = sides.roomForBoth }
            if guest != sides.guest { guest = sides.guest }
        }
        if !frame.isDesk, guest { guest = false }
        return change.settles
    }
}
