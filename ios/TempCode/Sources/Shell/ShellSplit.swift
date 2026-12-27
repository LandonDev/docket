import SwiftUI
import TempCodeClient
import UIKit

/// One tab's container in every pose: a `NavigationSplitView` that SwiftUI
/// collapses to a stack in compact width and expands in regular width. The
/// view tree is the same before and after a fold, so the detail keeps its
/// identity and its state (a typed draft, a rename, the segment). The
/// sidebar is the tab's list stack on `navigator.sidebarPath`; the detail is
/// a stack on `navigator.detailStack` over the route at `navigator.detailRoot`,
/// or the placeholder when nothing is open. A project's shell keeps its
/// identity while its thread changes (`ShellPaths.identity(of:)`).
///
/// The style is `.balanced`, which is `SidebarMode`'s rule: the sidebar tiles
/// beside the detail in every regular pose, and a window taller than wide
/// (unfolded portrait, tabletop) asks a 320 pt list. The plan's overlay
/// there, with a 640 pt reading width, is the owner's flip.
/// `columnVisibility` always carries the expanded preference (the remembered
/// toggle), never the collapsed state, so the sidebar arrives with the
/// expansion and never flickers in.
///
/// Every input is a value (`HomeSlots` comes from `HomeSlotsBox`, the screens from `RouteDestination`), so a root body
/// that runs again hands the split nothing new (audit C1).
struct ShellSplit<Sidebar: View>: View {
    @Bindable var navigator: ShellNavigator
    let slots: HomeSlots
    let placeholder: DetailPlaceholder
    let sidebar: Sidebar
    @Environment(\.shellPose) private var pose
    /// Collapsed: the root Back is taking off screen. The system writes `.sidebar` as the pop starts and the navigator
    /// lets go of the root at once (`compactColumn`), so the leaving page keeps its screen until the pop has run
    /// (audit C4).
    @State private var leaving: Route?

    init(navigator: ShellNavigator, slots: HomeSlots, placeholder: DetailPlaceholder, @ViewBuilder sidebar: () -> Sidebar) {
        self.navigator = navigator
        self.slots = slots
        self.placeholder = placeholder
        self.sidebar = sidebar()
    }

    /// The detail's root as drawn: the navigator's, else, collapsed, the one still leaving.
    private var shownRoot: Route? { navigator.detailRoot ?? (pose.isSplit ? nil : leaving) }
    /// The device partially open (tabletop): the seam sits on the fold.
    @State private var halfOpen = false
    /// Where the window's centre line (the fold) falls in this split's own coordinates.
    @State private var foldX: CGFloat = 0

    /// The desktop's 260 pt workspace column (`SidebarColumn`), the fold's when half open.
    /// The desk's 320 on an iPad alone; a phone and the Duo ask master's rule and read no frame.
    private var sidebarColumn: SidebarColumn {
        guard DeskDevice.pad else { return SidebarColumn.of(halfOpen: halfOpen, foldX: foldX, tall: navigator.windowTall) }
        return SidebarColumn.of(halfOpen: halfOpen, foldX: foldX, tall: navigator.windowTall, desk: navigator.frame.isDesk)
    }

    var body: some View {
        // Read so a stray split (`ShellNavigator.visibilityAsk`) reads its binding again: the split's own value for one
        // turn, then the shell's (`SplitAnswer`).
        let _ = navigator.visibilityAsk
        let _ = navigator.splitAnswer
        let _ = navigator.listEcho
        NavigationSplitView(columnVisibility: visibility, preferredCompactColumn: compactColumn) {
            NavigationStack(path: $navigator.sidebarPath) {
                // The shell's own sidebar button on every page of the column, the root and each page pushed over it,
                // where the system's toggle stood (`SidebarButtonItem`): his press is its action, never guessed from
                // the binding's timing (`ShellNavigator.pressSidebar`).
                sidebar
                    // iPad: the root names its column too, so a page its screens push themselves inherits the marker.
                    .deskColumnGround(.sidebar, split: pose.isSplit)
                    .modifier(SidebarButtonItem(navigator: navigator, column: .sidebar))
                    .navigationDestination(for: Route.self) { RouteDestination(route: $0, slots: slots).deskColumnGround(.sidebar, split: pose.isSplit).modifier(SidebarButtonItem(navigator: navigator, column: .sidebar)) }
            }
            // iPad: the column's one foot, over the stack, so a push slides the rows and never the tabs; each page keeps
            // its room (`SidebarButtonItem`'s `sidebarFoot(pinned:)`).
            .sidebarFootPinned(split: pose.isSplit)
            // Every page of the column, a screen's own pushes among them, finds its column here (`sidebarButtonPage`).
            .environment(\.sidebarButtonColumn, SidebarButtonColumn(navigator: navigator, column: .sidebar))
            // The column's ground: beside content it wears the sidebar's; collapsed to the phone's stack it is the page.
            .environment(\.columnGround, pose.isSplit ? .sidebar : .page)
            .navigationSplitViewColumnWidth(min: sidebarColumn.min, ideal: sidebarColumn.ideal, max: sidebarColumn.max)
            #if DEBUG
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
                // On an iPad the columns' widths are read from UIKit as each report is written (`DeskColumnsProbe`):
                // this view's reading could be another moment's (a push, its tab not yet chosen).
                if probed, !DeskDevice.pad { LayoutProbe.note("sidebar.width", String(Int(width.rounded()))) }
            }
            #endif
        } detail: {
            NavigationStack(path: $navigator.detailStack) {
                Group {
                    if let root = shownRoot {
                        // Inside the root's identity, so each new root says it came on screen (`ShellNavigator.listShows`).
                        RouteDestination(route: root, slots: slots)
                            .onAppear { navigator.detailShown = true }
                    } else if pose.isSplit {
                        // Collapsed, the detail shows only while a route is open (`compactColumn`): never the placeholder.
                        placeholder
                    }
                }
                // A new root is a new screen; the same root through a fold is the same one, and a
                // project's shell is one screen whichever thread it shows.
                .id(ShellPaths.identity(of: shownRoot))
                // The tab bar for the column's root, decided with the route, so it is set as the push starts and never
                // moves the composer at its end (audit C5).
                .tabBarChrome(hidden: DetailBar.hidden(shownRoot, split: pose.isSplit))
                .deskColumnGround(.detail, split: pose.isSplit)
                .modifier(SidebarButtonItem(navigator: navigator, column: .detail))
                .navigationDestination(for: Route.self) { RouteDestination(route: $0, slots: slots).deskColumnGround(.detail, split: pose.isSplit).modifier(SidebarButtonItem(navigator: navigator, column: .detail, pushed: true, by: "route")) }
                // At the stack's root, not on Hosts: a push made while Hosts itself was still
                // arriving (the proof's hook) found no destination and drew the warning glyph.
                .navigationDestination(for: HostDetailRoute.self) {
                    HostDetailView(environmentId: $0.environmentId).modifier(SidebarButtonItem(navigator: navigator, column: .detail, pushed: true, by: "host"))
                }
                // A file of a pull request (GitHub's inbox), pushed by the row it was read in.
                .navigationDestination(for: PatchDiffRoute.self) {
                    DiffScreen(route: $0).modifier(SidebarButtonItem(navigator: navigator, column: .detail, pushed: true, by: "diff"))
                }
                .agentDetailDestinations() // iPad panel: an agent's route at the root (Desk/PanelAgents.swift)
            }
            .environment(\.sidebarButtonColumn, SidebarButtonColumn(navigator: navigator, column: .detail))
            .environment(\.columnGround, .page)
        }
        // Side by side in every regular pose, as `ShellPose` says: the system's automatic style tiled the upright open Duo
        // already (iw13), and asking for it keeps the rule and the drawing one.
        .navigationSplitViewStyle(.balanced)
        // A LifeOS screen's mail thread is pushed onto the split's stack, hoisted out of LifeKitUI's own.
        .lifeHostEnvironment()
        .lifeHostLook()
        // The fold is the window's centre line; the split may start short of the window's leading edge.
        .onGeometryChange(for: CGFloat.self) { navigator.windowWidth / 2 - $0.frame(in: .global).minX } action: { foldX = $0 }
        .background { HingeWatch(halfOpen: $halfOpen) }
        // Its own writes as it appears are never his toggle (`ShellPose.keepsVisibilityWrite`'s `sinceShown`).
        .onAppear { navigator.splitAppeared(true) }
        #if DEBUG
        .task { await proofSidebarTap() }
        #endif
        .onDisappear { navigator.splitAppeared(false) }
        .onChange(of: navigator.detailRoot) { old, new in leaving = new == nil && !pose.isSplit ? old : nil }
        .task(id: leaving) {
            guard leaving != nil else { return }
            try? await Task.sleep(for: ShellNavigator.listSettle)
            guard !Task.isCancelled else { return }
            leaving = nil
        }
        #if DEBUG
        // The Duo proof's notes (the split of the tab on screen, Home's or Work's): the split's own
        // width, the column the sidebar and the detail share, and the sidebar's state.
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { if probed { LayoutProbe.note("split.width", String(Int($0.rounded()))) } }
        .onChange(of: sidebarWord, initial: true) { if probed { LayoutProbe.note("sidebar", sidebarWord) } }
        .onChange(of: chosenWord, initial: true) { if probed { LayoutProbe.note("sidebar.chosen", chosenWord) } }
        // The iPad's Frame piece: the desk's sides as the split shows them (pad_check.py --explain), owned while this
        // split is on screen (its tab chosen) in the desk, and gone when it leaves or the window leaves the desk. Off
        // the desk the words are never built, so no side's state is read for them.
        .padNotes(navigator.frame.isDesk ? deskWords : nil)
        #endif
    }

    #if DEBUG
    private var probed: Bool { navigator.focused && navigator.tab != .search }

    /// `stack` collapsed, `visible` tiled beside the detail, `overlay` over it, `hidden` behind the toggle.
    private var sidebarWord: String {
        switch navigator.pose {
        case .stack: "stack"
        case .split(let mode): navigator.sidebarVisible ? (mode == .tiled ? "visible" : "overlay") : "hidden"
        }
    }

    /// His own toggle for the tab, which a wide route never writes: `shown` or `hidden`.
    private var chosenWord: String { navigator.sidebarShown ? "shown" : "hidden" }

    /// The desk's notes: what the list asks, what shows, whether it is a guest, where a guest lies, the detail's width.
    private var deskWords: [String: String] {
        guard let desk = navigator.desk else { return [:] }
        let sides = desk.sides(list: navigator.listAnswer)
        let shown = navigator.sidebarVisible
        return [
            "sidebar.wanted": sides.list ? "1" : "0",
            "sidebar.shown": shown ? "1" : "0",
            "sidebar.over": "0",
            "sidebar.guest": sides.guest ? "1" : "0",
            "guest.place": sides.guestPlace.rawValue
        ]
    }
    #endif

    #if DEBUG
    /// `TC_TEST_ACTION=sidebar-tap`: the button's own action pressed as soon as Work's split stands in a split pose,
    /// inside the startup writes' half second (the m0 part's check).
    private func proofSidebarTap() async {
        guard TestHooks.action == "sidebar-tap", navigator.tab == .work else { return }
        for _ in 0..<ShellPose.settleTries * 10 where !navigator.pose.isSplit {
            try? await Task.sleep(for: .seconds(ShellPose.echoTurn / 2))
        }
        guard navigator.pose.isSplit else { return }
        // The button stands where he would press it (the Outbox's list, pushed in the sidebar): drawn in the bar of the
        // column the toggle sits in, before the action runs.
        let column: SidebarButtonItem.Column = navigator.splitShown ? .sidebar : .detail
        for _ in 0..<ShellPose.settleTries * 10 where SidebarButtonProbe.count(navigator.tab, column) == 0 {
            try? await Task.sleep(for: .seconds(ShellPose.echoTurn / 2))
        }
        let before = navigator.sidebarShown ? "shown" : "hidden"
        let at = Int((navigator.sinceShown * 1000).rounded())
        let drawn = "sidebar \(SidebarButtonProbe.count(navigator.tab, .sidebar)) detail \(SidebarButtonProbe.count(navigator.tab, .detail))"
        navigator.pressSidebar()
        LayoutProbe.note("sidebar.press", "\(before) -> \(navigator.sidebarShown ? "shown" : "hidden") at \(at) ms with \(drawn)")
    }
    #endif

    /// The expanded preference: the remembered toggle, hidden by a wide route
    /// unless he brought it back there (`ShellNavigator.sidebarVisible`),
    /// whatever the collapsed state. The split's own writes around a fold are
    /// dropped (`ShellPose.keepsVisibilityWrite`), and one made just before a
    /// fold is held until the pose has held after it (`ShellNavigator.holdSidebarWrite`).
    private var visibility: Binding<NavigationSplitViewVisibility> {
        Binding(
            get: { navigator.splitShown ? .all : .detailOnly },
            set: { value in
                // A fold writes the split's visibility as it collapses and expands; only the person's toggle is kept.
                // In the desk his press on the sidebar button is the only writer: a write of the split's own is answered,
                // never kept, and the stray check below still asks the split for the shell's answer (`DeskSidebar`).
                // A phone and the Duo: master's time rule alone, no frame read.
                let byTime = ShellPose.keepsVisibilityWrite(pose: navigator.pose, sincePoseChange: Date().timeIntervalSince(navigator.poseChangedAt), sinceShown: navigator.sinceShown)
                let kept = DeskDevice.pad ? DeskSidebar.keepsWrite(frame: navigator.frame, byTime: byTime) : byTime
                #if DEBUG
                if probed { LayoutProbe.note("sidebar.write", "\(value == .detailOnly ? "detailOnly" : "shown") \(kept ? "kept" : "dropped")") }
                #endif
                navigator.splitWrote(value != .detailOnly, kept: kept)
                // A write that only repeats what is shown is the split settling, not his press.
                if kept, (value != .detailOnly) != navigator.sidebarVisible { navigator.holdSidebarWrite(value != .detailOnly) }
            }
        )
    }

    /// Collapsed: the detail while something is open, else the sidebar. Back
    /// from the detail's root sets `.sidebar`, which clears what was open
    /// (`ShellNavigator.listShows`).
    private var compactColumn: Binding<NavigationSplitViewColumn> {
        Binding(
            get: { navigator.detailRoot == nil || navigator.listEcho ? .sidebar : .detail },
            set: {
                guard $0 == .sidebar else { return }
                #if DEBUG
                if probed { LayoutProbe.note("list.shows", "root \(navigator.detailRoot == nil ? "none" : navigator.detailShown ? "shown" : "unseen") pages \(navigator.detailPages)") }
                #endif
                navigator.listShows()
            }
        )
    }
}

/// The shell's sidebar button on one page of a column, in place of the system's toggle, on the side the toggle used:
/// the sidebar's bar at its trailing edge while the sidebar shows, the detail's at its leading edge while it does not.
/// Never in a stack. Every page of each column wears it, the
/// root and each page pushed over it, so the system's toggle never comes back on a pushed page.
struct SidebarButtonItem: ViewModifier {
    typealias Column = SidebarButtonPlace.Column

    let navigator: ShellNavigator
    let column: Column
    /// A page pushed over the column's root: in the desk's detail it draws its own Back after the button
    /// (`SidebarButtonPlace.drawsBack`).
    var pushed = false
    /// DEBUG: who put the button on this page, for the proof's `sidebar.page` note.
    var by = "shell"
    @Environment(\.tabChrome) private var tabChrome
    /// Pops this page, for the desk's own Back.
    @Environment(\.dismiss) private var dismiss

    /// A phone and the Duo ask master's rule; the frame is read on an iPad alone. A stack never shows the button, so
    /// its pages read nothing of the sidebar's state and no push or pop rebuilds their toolbars (audit C7).
    private var shows: Bool {
        guard navigator.pose.isSplit else { return false }
        guard DeskDevice.pad else { return SidebarButtonPlace.shows(in: column, pose: navigator.pose, sidebarShown: navigator.splitShown) }
        return SidebarButtonPlace.shows(in: column, pose: navigator.pose, sidebarShown: navigator.splitShown, frame: navigator.frame)
    }
    /// The tabs in the sidebar's foot (`\.tabChrome == .foot`), on this page of the sidebar column: every page wears
    /// its own, since an inset on the column's stack reaches its root page alone and one foot pinned over the split
    /// went missing on Work's landing list (spike §3). A page shows only while the list does.
    private var foot: Bool { column == .sidebar && FootTabs.shows(chrome: tabChrome, split: navigator.pose.isSplit, sidebarVisible: true) }
    /// iPad: the desk's pushed detail page hides the system's Back (which stands before every leading item) and draws
    /// the sidebar button, then Back. The system's edge swipe back goes with its Back; ⌘[ (`deskBack`) and the drawn
    /// Back pop the page.
    private var ownBack: Bool { DeskDevice.pad && SidebarButtonPlace.drawsBack(in: column, pushed: pushed, frame: navigator.frame) }
    #if DEBUG
    /// The page this modifier is on is the one its column shows (a page pushed over it disappears): the probe counts
    /// a button only there, so a covered page's toolbar item is never a second one.
    @State private var pageShown = false
    #endif

    func body(content: Content) -> some View {
        content
            // Its rows scroll clear above the foot, and the foot rides above the keyboard.
            // The column draws the foot itself (`sidebarFootPinned`); the page keeps its room.
            .sidebarFoot(foot, mounted: column == .sidebar, pinned: true)
            .toolbar(removing: .sidebarToggle)
            .toolbar {
                if shows {
                    ToolbarItem(placement: SidebarButtonPlace.edge(of: column) == .trailing ? .topBarTrailing : .topBarLeading) {
                        Button(navigator.splitShown ? "Hide Sidebar" : "Show Sidebar", icon: .sidebarLeading) { navigator.pressSidebar() }
                            // Its name to the pointer, as to VoiceOver, on the iPad (the Keys piece); the Duo's button is as it was.
                            .deskHelp(navigator.splitShown ? "Hide Sidebar" : "Show Sidebar")
                            .accessibilityIdentifier("shell-sidebar-button")
                    }
                }
                if ownBack {
                    // After the sidebar button, in the same leading group: the desk's order.
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Back", icon: .chevronLeft) { dismiss() }
                            .deskHelp("Back")
                            .accessibilityIdentifier("desk-back-button")
                    }
                }
            }
            .padOnly { $0.navigationBarBackButtonHidden(ownBack) }
            // The swipe back the hidden Back would take with it (`DeskSwipeBack`).
            .padOnly { $0.background { if ownBack { DeskSwipeBack() } } }
            // The navigator on screen, for a page whose stack's names do not reach it (`SidebarButtonPage`).
            .padOnly { $0.onAppear { DeskShellFocus.register(navigator) } }
            // The detail's pages on screen (`ShellNavigator.listShows`).
            .onAppear { if column == .detail { navigator.detailPages += 1 } }
            .onDisappear { if column == .detail { navigator.detailPages -= 1 } }
            #if DEBUG
            .onAppear {
                pageShown = true
                // Every page pushed on the desk's detail says who drew its button, and whose Back it has.
                if DeskDevice.pad, pushed, column == .detail {
                    LayoutProbe.note("sidebar.page", "\(by) shows=\(shows ? 1 : 0) back=\(ownBack ? "own" : "system")")
                }
            }
            .onDisappear { pageShown = false }
            .onChange(of: pageShown && shows) { was, now in
                if was != now { SidebarButtonProbe.moved(navigator, column, by: now ? 1 : -1) }
            }
            #endif
    }
}

/// A column of the split, as each page in it reads it: the pages a screen pushes itself (Page Preview, a thread's diff,
/// report, HTML render, agents list, a version compare, an agent's detail) wear the shell's sidebar button too, where
/// the system's toggle stood on every page of the column (council 13, Opus 2.1).
struct SidebarButtonColumn {
    let navigator: ShellNavigator
    let column: SidebarButtonItem.Column
}

extension EnvironmentValues {
    @Entry var sidebarButtonColumn: SidebarButtonColumn? = nil
    /// iPad only: the shell column whose stack drew this page, set by that stack's destination (`deskColumnGround`)
    /// and inherited by the pages a screen pushes itself; nil outside the shell's stacks (a sheet keeps nil-or-popover).
    @Entry var shellPageColumn: SidebarButtonPlace.Column? = nil
}

/// The shell's sidebar button on a page a screen pushes itself, in the column it is pushed in; nothing outside a split's
/// column (a sheet, a stack of its own).
private struct SidebarButtonPage: ViewModifier {
    @Environment(\.sidebarButtonColumn) private var column
    /// The tab's navigator, set over the whole split (RootView). Read on an iPad alone.
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?
    /// The column the shell's stack that drew this page named (`deskColumnGround`).
    @Environment(\.shellPageColumn) private var marked
    @Environment(\.columnGround) private var ground

    /// The column and navigator this page's button asks, and who found them: the stack's own (`named`); the marker
    /// with the tab's navigator (`marked`); else, on an iPad, the desk's detail of the shell on screen (`focus`). A page
    /// pushed by `navigationDestination(item:)` from a detail page reached none of the stack's values in the shot of
    /// 65f14547b (no `sidebar.page` note, no button), so the last does not read the environment at all.
    private var found: (navigator: ShellNavigator, column: SidebarButtonItem.Column, by: String)? {
        if let column { return (column.navigator, column.column, "named") }
        guard DeskDevice.pad, ground != .popover else { return nil }
        if let navigator, let marked, let at = SidebarButtonPlace.pageColumn(named: marked, inShell: true, frame: navigator.frame) {
            return (navigator, at, "marked")
        }
        if let shown = DeskShellFocus.focused, let at = SidebarButtonPlace.pageColumn(named: nil, inShell: true, frame: shown.frame) {
            return (shown, at, "focus")
        }
        return nil
    }

    func body(content: Content) -> some View {
        if let found {
            content.modifier(SidebarButtonItem(navigator: found.navigator, column: found.column, pushed: true, by: found.by))
        } else {
            content
                #if DEBUG
                .padOnly { $0.onAppear { LayoutProbe.note("sidebar.page", "none ground=\(ground) env=\(navigator != nil ? 1 : 0) marked=\(marked?.rawValue ?? "-")") } }
                #endif
        }
    }
}

/// Whether the system's tab bar stands under a detail column's root: a thread and a project's shell give the composer
/// the foot of the screen outside the split, as their screens ask; a file's reader hides it everywhere.
enum DetailBar {
    static func hidden(_ root: Route?, split: Bool) -> Bool {
        switch root {
        case .thread, .project: !split
        case .file: true
        default: false
        }
    }
}

/// iPad desk: a pushed page that hides the system's Back keeps the navigation controller's edge swipe back. While the
/// page is on top the edge pop gets a delegate of ours (the system's refuses it once Back is hidden), and its old one
/// back as the page leaves. iOS 26's content pop, which starts anywhere on the page, is left to the system: with no
/// delegate it took a rightward pan on a diff line, a pager or a row (audit C#1). On a stack's root it does nothing.
private struct DeskSwipeBack: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> Keeper { Keeper() }
    func updateUIViewController(_ controller: Keeper, context: Context) {}

    final class Keeper: UIViewController {
        private weak var gesture: UIGestureRecognizer?
        private weak var saved: (any UIGestureRecognizerDelegate)?
        private var savedEnabled = true
        private var edge: EdgePop?

        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            guard edge == nil, let navigation = navigationController, navigation.viewControllers.count > 1,
                  let top = navigation.topViewController, isInside(top),
                  let pop = navigation.interactivePopGestureRecognizer else { return }
            let edge = EdgePop(navigation: navigation)
            self.edge = edge
            gesture = pop
            saved = pop.delegate
            savedEnabled = pop.isEnabled
            pop.isEnabled = true
            pop.delegate = edge
        }

        override func viewWillDisappear(_ animated: Bool) {
            super.viewWillDisappear(animated)
            guard edge != nil else { return }
            gesture?.delegate = saved
            gesture?.isEnabled = savedEnabled
            edge = nil
        }

        /// This controller is `top` or sits inside it: the page it backs is the one on top.
        private func isInside(_ top: UIViewController) -> Bool {
            var at: UIViewController? = self
            while let current = at {
                if current === top { return true }
                at = current.parent
            }
            return false
        }
    }

    /// The edge pop's rules: a page to go back to and no transition running; never from a touch that scrolls sideways
    /// content still able to move right, nor in a text field being edited; and a row's own swipe goes first.
    final class EdgePop: NSObject, UIGestureRecognizerDelegate {
        private weak var navigation: UINavigationController?

        init(navigation: UINavigationController) { self.navigation = navigation }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard let navigation else { return false }
            return navigation.viewControllers.count > 1 && navigation.transitionCoordinator == nil
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            var at = touch.view
            while let view = at {
                if let input = view as? UITextInput, (input as? UIResponder)?.isFirstResponder == true { return false }
                if let scroll = view as? UIScrollView, scroll.contentOffset.x > -scroll.adjustedContentInset.left { return false }
                at = view.superview
            }
            return true
        }

        /// A list's row swipe: a pan on the list that is not its scroll. One that finds no action on that side fails at
        /// once, so the pop waits only on a row that has one.
        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
            guard other is UIPanGestureRecognizer, let list = other.view as? UIScrollView,
                  list is UICollectionView || list is UITableView else { return false }
            return other !== list.panGestureRecognizer
        }
    }
}

/// iPad: the shell's navigators, held weakly, so a page whose stack's environment does not reach it finds the one on
/// screen (`focused`, RootView's tab). None is focused on the Inbox's own split, so its pages draw no shell button.
@MainActor
enum DeskShellFocus {
    private final class Held {
        weak var navigator: ShellNavigator?
        init(_ navigator: ShellNavigator) { self.navigator = navigator }
    }

    private static var held: [Held] = []

    static func register(_ navigator: ShellNavigator) {
        held.removeAll { $0.navigator == nil }
        if !held.contains(where: { $0.navigator === navigator }) { held.append(Held(navigator)) }
    }

    static var focused: ShellNavigator? { held.lazy.compactMap(\.navigator).first { $0.focused } }
}

extension View {
    /// The shell's sidebar button on a page this screen pushes itself (`SidebarButtonPage`).
    func sidebarButtonPage() -> some View { modifier(SidebarButtonPage()) }
}

#if DEBUG
/// The proofs' count of the shell's sidebar buttons in each column's bar, per tab (`sidebar.buttons.<column>`): a
/// toolbar item appears only while its page is the top one of a column that shows.
@MainActor
enum SidebarButtonProbe {
    private static var drawn: [String: Int] = [:]

    static func count(_ tab: AppTab, _ column: SidebarButtonItem.Column) -> Int { drawn["\(tab).\(column.rawValue)"] ?? 0 }

    static func moved(_ navigator: ShellNavigator, _ column: SidebarButtonItem.Column, by delta: Int) {
        let key = "\(navigator.tab).\(column.rawValue)"
        drawn[key] = max(0, (drawn[key] ?? 0) + delta)
        if navigator.focused { LayoutProbe.note("sidebar.buttons.\(column.rawValue)", String(drawn[key] ?? 0)) }
    }
}
#endif

/// The fold's division (iOS 27.1): while the hinge is partially open the
/// two panels are a tabletop and the sidebar takes the left one, so the
/// seam sits on the fold; fully open or closed the 320 pt ideal holds. The
/// SDK's hinge read is `UIHingeInteraction` (status and angle; no region),
/// and the inner display's panels are equal, so the window's centre line is
/// the fold. An ideal, never a forced width: a forced one makes the split
/// write its own visibility back.
private struct HingeWatch: UIViewRepresentable {
    @Binding var halfOpen: Bool

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        if #available(iOS 27.1, *) {
            view.addInteraction(UIHingeInteraction { _, update in
                let open = update.hinge?.status == .partiallyOpen
                if open != halfOpen { halfOpen = open }
            })
        }
        return view
    }

    func updateUIView(_ uiView: UIView, context: Context) {}
}

/// The detail's empty state: a title only, no description and no button;
/// the list is beside it and the shell never opens a thread the person did
/// not pick.
struct DetailPlaceholder: View {
    let title: String
    let symbol: String

    var body: some View {
        // It centres itself and has no scroll content: no measure (the pad set's empty shot expects none).
        EmptyState(title, icon: Icon(named: symbol))
    }
}

extension View {
    /// Work piece, iPad only: a page pushed onto a column's stack names the column that shows it, by the stack whose
    /// destination drew it (never the route's ordinary column: the strip's archived list is pushed on the detail's
    /// stack). Its ground (`DeskColumnGround.of`): the sidebar's beside content in the sidebar's stack, the page in
    /// the detail's. And its marker (`\.shellPageColumn`), which a page the screen pushes itself inherits from it, so
    /// the sidebar button's fallback knows the column for certain. A stack's own environment does not reach its pushed
    /// pages (council 5a), so a page pushed into the desk's sidebar wore the page's ground, and the kit draws a chosen
    /// row's step only on the sidebar's (IOS-DESIGN "Grounds"). Off the iPad (`DeskDevice.pad`) nothing is installed.
    @ViewBuilder
    fileprivate func deskColumnGround(_ column: SidebarButtonPlace.Column, split: Bool) -> some View {
        if DeskDevice.pad {
            environment(\.columnGround, DeskColumnGround.sidebar(column: column, split: split) ? .sidebar : .page)
                .environment(\.shellPageColumn, column)
        } else {
            self
        }
    }
}
