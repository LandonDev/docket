import Observation
import SwiftUI
import TempCodeClient

/// Where one tab is: the sidebar's routes, the route at the detail's root
/// and whatever the detail pushed over it. The same values drive both
/// shapes: collapsed, the detail sits on top of the sidebar's stack;
/// expanded, beside it. Every tap in the shell's lists goes through `open`,
/// which places the route by its column (`ShellPaths.column(of:)`) and a
/// thread in its row's shell (`ShellPaths.place`). What nothing he did led
/// to (a notice, a link, the switcher) goes through `arrive`, which stands it
/// on its page. Pushes made from inside the detail keep using
/// `NavigationLink(value:)` on the detail's own stack.
@MainActor @Observable
final class ShellNavigator {
    let tab: AppTab
    var sidebarPath: [Route] {
        // A landing follows him within the column it showed (`WorkTab.ListLanding.followed`).
        didSet { if landing != nil, landing?.top != sidebarPath.last { landing?.followed(to: sidebarPath.last) } }
    }
    /// The day's first place or the tab's list after a press on it, shown over his hidden sidebar while it stays on top.
    private(set) var landing: WorkTab.ListLanding?
    var detailRoot: Route? {
        // His press on the sidebar button over a wide route is that screen's alone (`SidebarVisibility`).
        // A held write is its route's too: another route never shows it, even for the half second it waits.
        didSet {
            let route = ShellPaths.identity(of: detailRoot)
            if let held = sidebarOverride, held.route != route { sidebarOverride = nil }
            if let held = heldWrite, held.route != route { heldWrite = nil }
            if ShellPaths.identity(of: oldValue) != route { (detailShown, detailAsked) = (false, false) }
            // The threads he had open last, for the switcher.
            ThreadTrailStore.shared.opened(detailRoot)
        }
    }
    var detailStack: NavigationPath {
        didSet { if detailStack.isEmpty, !oldValue.isEmpty { poppedAt = Date() } }
    }
    /// When the last page over the detail's root went.
    @ObservationIgnored private var poppedAt = Date.distantPast
    /// Moves when a press on the tab he is on asks its list for its first row (`toTop`, `placeTop`).
    private(set) var topAsk = 0
    /// The detail's pages on screen now, the root's among them (`SidebarButtonItem` counts them): two while one slides
    /// over another. Never a reason to draw.
    @ObservationIgnored var detailPages = 0
    /// The detail's root has been on screen since it was opened (`ShellSplit` says so as it appears).
    @ObservationIgnored var detailShown = false
    /// The split was asked a second time for a root that never came.
    @ObservationIgnored private var detailAsked = false
    /// The compact column answers the list for one turn, so the detail after it reads as a change (as `SplitAnswer`).
    private(set) var listEcho = false
    /// This tab's sidebar toggle, remembered across folds and launches. A wide route hides the
    /// sidebar without writing it: what the split shows is `sidebarVisible`.
    var sidebarShown: Bool
    /// His press on the sidebar button while a wide route is open, forgotten when he leaves it.
    var sidebarOverride: SidebarVisibility.Override?
    /// Each list's top row by its route's identity (`ShellPaths.identity`), so a list a fold or a pose
    /// change builds again comes back at its row (`placeTop`, WorkPlaceScreen.swift). Written once per
    /// settled scroll, never under a moving finger; read only when a list is built; never saved across
    /// launches, and never a reason to draw.
    @ObservationIgnored var tops: [String: String] = [:]
    /// Whether the thread a route shows has a file open beside its chat; the root sets it. Read without observing
    /// the canvas, so a push that leaves the answer as it was redraws nothing.
    @ObservationIgnored var hasItem: (Route) -> Bool = { _ in false }
    /// Whether the thread a route shows has a diff open beside its chat (the Beside piece sets it; false until then).
    /// Read without observing, as `hasItem` is, and heard through the same `itemsMoved`.
    @ObservationIgnored var beside: (Route) -> Bool = { _ in false }
    /// Moves when the shown thread's first item opens or its last closes (`itemsMoved`): the one change of `hasItem`
    /// the split must hear, since a thread's items land after its route opens.
    private(set) var itemsRev = 0
    /// This tab is the one on screen: its split writes the proofs' layout notes (`ShellSplit`).
    @ObservationIgnored var focused = false
    /// The shell's pose, set by the root (tiled in every regular pose): a detail
    /// opened in the overlay mode hides the overlay, the way Mail's sidebar
    /// closes on a pick.
    var pose = ShellPose.stack(short: false) {
        didSet { if pose != oldValue { poseChangedAt = Date(); heldWrite = nil } }
    }
    /// When the pose last changed: a write of the split's visibility inside
    /// `ShellPose.foldSettle` of it is the fold's, not the person's.
    @ObservationIgnored private(set) var poseChangedAt = Date.distantPast
    /// When this tab's split last came on screen, and whether it is on screen: a write before it appears (as it is
    /// built) or inside `ShellPose.foldSettle` of it is the split's own.
    @ObservationIgnored private(set) var shownAt = Date.distantPast
    @ObservationIgnored private(set) var splitOnScreen = false

    /// The tab's split came on screen (built, or its tab picked again), or left it.
    func splitAppeared(_ on: Bool) {
        splitOnScreen = on
        if on { shownAt = Date() }
    }

    /// How long the split has been on screen; 0 while it is not yet.
    var sinceShown: TimeInterval { splitOnScreen ? Date().timeIntervalSince(shownAt) : 0 }
    /// The window's width, for the fold's place (`ShellSplit`). In the desk a turn or a resize starts the same settle
    /// a change of pose does and drops a held write (`DeskSidebar.settles`); outside it a width never did.
    var windowWidth: CGFloat = 0 {
        didSet { if DeskDevice.pad, DeskSidebar.settles(frame: frame, wasFrame: frame, from: oldValue, to: windowWidth) { settle() } }
    }
    /// The window's frame, set by the root beside the pose (`ShellFrame.of`). Crossing in or out of the desk settles.
    var frame: ShellFrame = .stack {
        didSet { if DeskDevice.pad, DeskSidebar.settles(frame: frame, wasFrame: oldValue, from: windowWidth, to: windowWidth) { settle() } }
    }
    /// The window's desk state, set by the root: what the desk's sides show and what his press does there.
    @ObservationIgnored var desk: DeskState?

    /// A change of the window the split's own writes follow: they are its, not his, for `ShellPose.foldSettle`.
    private func settle() {
        poseChangedAt = Date()
        heldWrite = nil
    }
    /// The window is taller than wide (unfolded portrait, tabletop): the list asks its widest (`SidebarColumn`).
    var windowTall = false
    /// Every host's lists, for placing a thread in its shell; the root sets it.
    @ObservationIgnored var hosts: () -> [HomeHostInput] = { [] }

    init(tab: AppTab, memory: ColumnMemory = ColumnMemory(), sidebarShown: Bool = true) {
        self.tab = tab
        sidebarPath = WorkTab.column(memory.sidebar, of: tab)
        detailRoot = memory.detailRoot
        detailStack = NavigationMemory.path(memory.detailStack)
        self.sidebarShown = sidebarShown
        // A landing still in force when the last run ended (a same-day relaunch on Today's list).
        landing = WorkTab.landing(memory.landing, of: tab)
    }

    /// The detail's root takes the whole open Duo, its two halves either side of the fold (`ShellPaths.wide`).
    var wide: Bool {
        _ = itemsRev
        // A phone and the Duo ask master's rule; the frame and the Beside ledger are an iPad's alone.
        guard DeskDevice.pad else { return ShellPaths.wide(of: detailRoot, hasItem: detailRoot.map(hasItem) ?? false) }
        return ShellPaths.wide(of: detailRoot, hasItem: detailRoot.map(hasItem) ?? false, frame: frame, beside: detailRoot.map(beside) ?? false)
    }

    /// The thread on screen gained its first item or lost its last: the split asks `wide` again. A fold writes
    /// nothing here, so the sidebar it shows stays derived.
    func itemsMoved() {
        itemsRev &+= 1
        // A held write is of the width it was made at (the canvas has already changed when this runs, so the write's
        // own width is what to compare): the thread turning wide or narrow drops it at once.
        if let held = heldWrite, held.wide != wide { heldWrite = nil }
    }

    /// Beside (Desk/DiffBeside.swift): a diff that just opened beside the chat asks the list to step away, for that
    /// open alone (`BesideRules.stepAside`): his press that brought the list back over this route is forgotten and a
    /// guest list goes back. His saved toggle is never written. The caller then says `itemsMoved()`.
    func stepAsideForPane() {
        let route = ShellPaths.identity(of: detailRoot)
        sidebarOverride = BesideRules.stepAside(SidebarVisibility(preference: sidebarShown, override: sidebarOverride), route: route).override
        desk?.picked()
    }

    /// The Keys piece's mirror of `stepAsideForPane`: a key that lands in the list (⌘K, Today, Computers) over a wide
    /// route brings it in as his press there would, by that route's own override (`DeskKeys.reveal` `.routeOverride`),
    /// forgotten when he leaves the route. His saved toggle is never written.
    func stepInForKey() {
        var visibility = SidebarVisibility(preference: sidebarShown, override: sidebarOverride)
        visibility.toggled(to: true, route: ShellPaths.identity(of: detailRoot), wide: true)
        sidebarOverride = visibility.override
    }

    /// A write of the split's visibility waiting out `ShellPose.foldSettle`
    /// (`HeldVisibilityWrite`): the split shows it at once; it becomes his toggle
    /// only if the pose holds, and a pose change drops it.
    private(set) var heldWrite: HeldVisibilityWrite?

    /// What the split shows: a held write, else his toggle, hidden by a wide route, or his own press on that route.
    /// In the desk the desk's sides have the last say (`DeskSidebar.shows`): a standing panel in a narrow desk keeps
    /// the list behind its button until he calls it.
    var sidebarVisible: Bool {
        // A phone and the Duo: master's answer, a held write else the tab's own (`listAnswer` holds master's lines).
        guard DeskDevice.pad, frame.isDesk, let desk else { return heldWrite?.shown ?? listAnswer }
        return DeskSidebar.shows(frame: frame, today: listAnswer, held: nil, sides: desk.sides(list: listAnswer))
    }

    /// The tab's own answer for its list, without a held write: a landing, else his toggle hidden by a wide route
    /// or his own press on that route.
    var listAnswer: Bool {
        if let landing, landing.showsSidebar(pose: pose, top: sidebarPath.last, wide: wide, detailEmpty: detailRoot == nil) { return true }
        return SidebarVisibility(preference: sidebarShown, override: sidebarOverride).shown(route: ShellPaths.identity(of: detailRoot), wide: wide)
    }

    /// His press on the shell's sidebar button (ShellSplit's own, in place of the system toggle): his toggle at once,
    /// however soon after the tab appeared or the pose changed (`ShellPose.isHisToggle(.button, …)`). A held write
    /// goes, and a stray check already waiting finds the split agreeing, so the settle never undoes it.
    /// In the desk the press goes through the desk's sides (`DeskState.pressSidebar`): over a standing panel in a
    /// narrow desk it calls the list or sends it back and writes nothing of his. `byKey`: ⌘B, which never animates.
    func pressSidebar(byKey: Bool = false) {
        guard ShellPose.isHisToggle(.button, pose: pose, sincePoseChange: Date().timeIntervalSince(poseChangedAt), sinceShown: sinceShown) else { return }
        let press: DeskSides.SidebarPress
        if DeskDevice.pad, frame.isDesk, let desk {
            press = desk.pressSidebar(list: listAnswer, byKey: byKey)
        } else {
            press = .toggle(!splitShown)
        }
        heldWrite = nil
        splitAnswer.pressed()
        if case .toggle(let shown) = press { showSidebar(shown) }
        // Outside the desk the press is always a toggle to the opposite of what showed, as it was.
        if case .toggle(let shown) = press, !DeskDevice.pad || !frame.isDesk { splitShows = shown } else { splitShows = sidebarVisible }
        pressedSidebar &+= 1
    }

    /// How many presses of the sidebar button this run (the proof's note).
    @ObservationIgnored private(set) var pressedSidebar = 0

    /// His press on the sidebar button: the route's override on a wide route, his toggle otherwise.
    func showSidebar(_ shown: Bool) {
        // A press that writes his toggle ends a landing; one over a wide route is the route's alone and keeps it.
        landing = WorkTab.ListLanding.afterPress(landing, wide: wide)
        var visibility = SidebarVisibility(preference: sidebarShown, override: sidebarOverride)
        visibility.toggled(to: shown, route: ShellPaths.identity(of: detailRoot), wide: wide)
        sidebarShown = visibility.preference
        sidebarOverride = visibility.override
    }

    /// What the split last wrote of its own visibility, kept or not.
    @ObservationIgnored private var splitShows: Bool?
    /// What the split's binding answers: the shell's `sidebarVisible`, or for one turn after it strayed the split's own
    /// value, so the shell's reads as a change (`SplitAnswer`).
    private(set) var splitAnswer = SplitAnswer()

    /// The value the split's binding gives it.
    var splitShown: Bool { splitAnswer.answer(shows: sidebarVisible) }
    /// Moves when the split shows other than `sidebarVisible` after a pose settles
    /// (`ShellPose.splitStrays`): the split reads it, so its binding is read again.
    private(set) var visibilityAsk = 0

    /// When both the pose and the split's appearance have held `ShellPose.foldSettle`, and a beat more.
    private var settledAt: Date {
        max(poseChangedAt, splitOnScreen ? shownAt : Date()).addingTimeInterval(ShellPose.foldSettle + ShellPose.echoTurn)
    }

    /// The split wrote its visibility; a dropped write that leaves it showing other than
    /// `sidebarVisible` is checked again once the pose has settled.
    func splitWrote(_ shown: Bool, kept: Bool) {
        splitShows = shown
        guard !kept, ShellPose.splitStrays(pose: pose, splitShows: shown, shows: sidebarVisible) else { return }
        Task { [weak self] in
            // Once the pose and the split's own appearance have both settled; it may appear after this write (as it is built).
            // A split that never comes on screen (its tab not picked) stops waiting after a few turns.
            for _ in 0..<ShellPose.settleTries {
                guard let wait = self?.settledAt.timeIntervalSinceNow, wait > 0 else { break }
                try? await Task.sleep(for: .seconds(wait))
            }
            guard let self, self.splitAnswer.strayed(pose: self.pose, splitShows: self.splitShows, shows: self.sidebarVisible) else { return }
            // One turn on the split's own value, then the shell's: a change the split takes.
            self.visibilityAsk &+= 1
            try? await Task.sleep(for: .seconds(ShellPose.echoTurn))
            self.splitAnswer.settle()
            self.splitShows = self.sidebarVisible
            self.visibilityAsk &+= 1
        }
    }

    /// A write the split made once the pose had settled: shown at once, and his
    /// press (`showSidebar`) only if the pose and the detail's route still hold `ShellPose.foldSettle` later.
    func holdSidebarWrite(_ shown: Bool) {
        let write = HeldVisibilityWrite(shown: shown, pose: pose, at: Date(), route: ShellPaths.identity(of: detailRoot), wide: wide)
        heldWrite = write
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(ShellPose.foldSettle))
            guard let self, self.heldWrite == write else { return }
            self.heldWrite = nil
            // Only over the route it was written for, as wide as it was then: never another route's preference.
            if write.applies(pose: self.pose, poseChangedAt: self.poseChangedAt, route: ShellPaths.identity(of: self.detailRoot), wide: self.wide) {
                self.showSidebar(write.shown)
            }
        }
    }

    /// A sidebar route pushes; a detail route replaces the detail's root and
    /// clears what was pushed over the old one. A thread opens in the shell of
    /// its job, its repo or Chats, a subagent pushed over its root's.
    func open(_ route: Route) {
        switch ShellPaths.column(of: route) {
        case .sidebar:
            // Today is its tab's own page: opening it there is going back to that page.
            guard !WorkTab.isRoot(route, of: tab) else {
                if !sidebarPath.isEmpty { sidebarPath = [] }
                return
            }
            sidebarPath.append(route)
        case .detail:
            let placed = ShellPaths.place(route, hosts: hosts())
            detailRoot = placed.root
            detailStack = NavigationPath()
            if let push = placed.push { detailStack.append(push) }
            // A guest list goes at a pick, so moving between threads costs no extra press: the split closes nothing
            // the shell opens itself (spike §6), so the shell sends it back.
            desk?.picked()
            // The overlay closes on a pick, as Mail's does. A wide route already puts the sidebar away without writing
            // his toggle (`SidebarVisibility`), so opening one never saves "hidden" as the tab's choice for the list he
            // comes back to (council 13 and 14, Sol).
            // An explicit pick that closes the overlay ends a landing too, so the item he tapped shows (council 17, Sol 3).
            if ShellPose.pickHidesSidebar(pose: pose, wide: wide) {
                sidebarShown = false
                landing = nil
            }
        }
    }

    /// How many complete lists a host has had in this process; the root sets it.
    @ObservationIgnored var lists: (String) -> Int = { _ in 0 }
    /// A host's workspace and project lists' stamp; the root sets it.
    @ObservationIgnored var catalog: (String) -> Int = { _ in 0 }
    /// A thread's placing fields on its host, read untracked behind the host's stamp; the root sets it.
    @ObservationIgnored var placing: (String, String) -> String? = { _, _ in nil }
    /// A bare root its host's complete list left bare, and what decided it (`ShellPaths.awaitsListing`).
    @ObservationIgnored private var settledBare: BareSettle?

    /// The detail's root is a thread that opened bare before its host listed
    /// it, and with nothing pushed over it the lists now place it in a shell.
    /// A root a complete list left bare is checked again only on that host's
    /// next list, its workspaces or projects push, or a push that names or
    /// moves the thread; it never observes the host's whole sessions.
    var awaitsListing: Bool {
        ShellPaths.awaitsListing(detailRoot, stackEmpty: detailStack.isEmpty, settled: &settledBare, lists: lists, catalog: catalog, placing: placing, hosts: hosts)
    }

    /// That thread into its shell once the list arrives (`ShellPaths.relisted`);
    /// what the person pushed over it is never taken away.
    func placeListed() {
        guard detailStack.isEmpty, let placed = ShellPaths.relisted(detailRoot, hosts: hosts()) else { return }
        // Opened with nothing under it (a notice on a cold launch): its page goes there now that the lists name it.
        let alone = tab == .home && sidebarPath.isEmpty
        let page = alone ? detailRoot.flatMap { ShellPaths.page(under: $0, hosts: hosts()) } : nil
        detailRoot = placed.root
        if let push = placed.push { detailStack.append(push) }
        if let page { Task { await stand(on: page) } }
    }

    /// The sidebar's routes, the detail's root and the detail's stack, counted.
    var depth: Int { sidebarPath.count + (detailRoot == nil ? 0 : 1) + detailStack.count }

    /// A route over the list it belongs to, so Back is that list. In the
    /// collapsed split one change that pushes the sidebar and shows the
    /// detail keeps only the detail, so the route opens once the list's push
    /// has landed.
    func open(_ route: Route, over list: Route) async {
        if sidebarPath.last != list {
            sidebarPath.append(list)
            try? await Task.sleep(for: Self.listSettle)
        }
        open(route)
    }

    /// How long the collapsed split takes to land a list's push before the route over it may open.
    static let listSettle: Duration = .milliseconds(400)

    /// A notice's tap: the route over its list as the only thing in the sidebar (`ShellPaths.list(under:)`). A list
    /// already there stays (no pop and push of the same page), and only a list newly put there waits `listSettle`
    /// before the route opens (audit C9).
    func openNotice(_ route: Route, over list: Route) async {
        let column = WorkTab.column([list], of: tab)
        guard sidebarPath != column else { return open(route) }
        sidebarPath = column
        try? await Task.sleep(for: Self.listSettle)
        open(route)
    }

    /// Something outside this tab's lists names a route: a notice, a link, a widget, the switcher. An item opens over
    /// its list, a list he must see lands as one, and a thread opens at once with its job's or repo's page put under it,
    /// so Back is that page.
    func arrive(_ route: Route) async {
        if let list = ShellPaths.list(under: route) { return await openNotice(route, over: list) }
        if WorkTab.noticeLands(route) { return landOnList(route) }
        let page = ShellPaths.page(under: route, hosts: hosts())
        // Written only when it moves, since a write notifies even when equal.
        if page == nil, !sidebarPath.isEmpty { sidebarPath = [] }
        open(route)
        if let page { await stand(on: page) }
    }

    /// Puts `page` under the thread on screen, as the only thing in the list's column. Beside the thread it changes at
    /// once; in a stack only after the thread's own push has landed, or the two changes would keep one of them.
    private func stand(on page: Route) async {
        guard sidebarPath != [page] else { return }
        guard !pose.isSplit, let root = detailRoot else { return sidebarPath = [page] }
        try? await Task.sleep(for: Self.listSettle)
        // He has gone somewhere else meanwhile: what he sees is his.
        guard detailRoot == root || ShellPaths.identity(of: detailRoot) == ShellPaths.identity(of: root) else { return }
        Motion.withoutAnimation { sidebarPath = [page] }
    }

    /// A held item over the Outbox, so Send returns to the list and its Undo.
    func openHeld(_ route: Route) async {
        await open(route, over: .place(.outbox))
    }

    /// A press on the tab he is on: its list, at its first row. In a stack that is the tab's root; beside a list the
    /// thread he has open stays, and the list comes back over his hidden sidebar.
    func toTop() {
        if pose.isSplit {
            if !sidebarPath.isEmpty { sidebarPath = [] }
            if wide { stepInForKey() }
            landing = WorkTab.ListLanding(top: nil)
        } else if depth > 0 {
            popToRoot()
        }
        topAsk &+= 1
    }

    /// A list he must see after this landing: a list a notice names, or the day's first place opened over the tab's root. The detail is cleared; the sidebar shows over his hidden toggle, following him within it, until
    /// his press on the sidebar button writes his toggle or a pick closes an overlay, and his toggle is never written.
    func landOnList(_ route: Route? = nil) {
        popToRoot()
        if let route { open(route) }
        landing = WorkTab.ListLanding(top: sidebarPath.last)
    }

    /// The list on screen over his hidden toggle without leaving where he is, as a landing shows it: a key that lands
    /// in the sidebar (⌘K, Today, Computers; the Keys piece) reveals it first. His toggle is never written.
    func revealList() {
        landing = WorkTab.ListLanding(top: sidebarPath.last)
    }

    /// The collapsed split says its list shows. Back from the detail's root closes what was open at once; the same word
    /// at the last page's pop is answered by what stands on screen once that pop has run, or Back from a page would
    /// leave its root empty. A word that finds a detail still on its way closes nothing (`ShellPose.isOnItsWay`).
    func listShows() {
        guard let root = detailRoot else { return }
        guard !ShellPose.isRootBack(over: detailStack.count, sincePop: Date().timeIntervalSince(poppedAt), shown: detailShown) else { return closeDetail() }
        let onItsWay = ShellPose.isOnItsWay(shown: detailShown, pages: detailPages, asked: detailAsked)
        Task { [weak self] in
            // a page that leaves is counted until its slide has ended
            for _ in 0..<3 {
                try? await Task.sleep(for: .seconds(ShellPose.popSettle))
                guard let self, self.detailRoot == root else { return }
                if !onItsWay, self.detailPages == 0 { return self.closeDetail() }
            }
            guard let self, self.splitOnScreen, !self.pose.isSplit,
                  ShellPose.isOnItsWay(shown: self.detailShown, pages: self.detailPages, asked: self.detailAsked) else { return }
            self.detailAsked = true
            self.listEcho = true
            try? await Task.sleep(for: .seconds(ShellPose.echoTurn))
            self.listEcho = false
        }
    }

    private func closeDetail() {
        detailRoot = nil
        detailStack = NavigationPath()
    }

    /// Back to the tab's root with nothing open.
    func popToRoot() {
        sidebarPath = []
        closeDetail()
    }

    /// The thread at the detail's root, bare or in its shell, is this one (any row of it).
    func isOpen(environmentId: String, sessionId: String) -> Bool {
        guard let shown = ShellPaths.shown(detailRoot) else { return false }
        return shown.environmentId == environmentId && shown.sessionId == sessionId
    }

    /// What the memory keeps of this tab, as cheap values to watch: the stack's count stands for its encoding, which
    /// only `memory` builds, when the save runs (audit C2).
    var memoryKey: MemoryKey {
        MemoryKey(sidebar: sidebarPath, detailRoot: detailRoot, stackCount: detailStack.count, sidebarShown: sidebarShown, landing: landing)
    }

    struct MemoryKey: Equatable {
        let sidebar: [Route]
        let detailRoot: Route?
        let stackCount: Int
        let sidebarShown: Bool
        let landing: WorkTab.ListLanding?
    }

    /// What the memory keeps of this tab.
    var memory: ColumnMemory {
        ColumnMemory(sidebar: sidebarPath, detailRoot: detailRoot, detailStack: NavigationMemory.encode(detailStack), sidebarShown: sidebarShown, landing: landing)
    }

    /// The tab as a memory has it: an older save's places moved to where they are now (`NavigationSnapshot.joining`).
    func restore(_ memory: ColumnMemory) {
        sidebarPath = WorkTab.column(memory.sidebar, of: tab)
        detailRoot = memory.detailRoot
        detailStack = NavigationMemory.path(memory.detailStack)
        landing = WorkTab.landing(memory.landing, of: tab)
    }
}
