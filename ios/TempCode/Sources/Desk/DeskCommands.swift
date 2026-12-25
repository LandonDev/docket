import GameController
import SwiftUI
import TempCodeClient

// The iPad's keys (docs/IOS-DESIGN.md "Keyboard"): the scene's menus built from the key table that exists as data
// (`DeskKeys.menus`), never a second list of keys. The menu bar, and the held-⌘ sheet, read one object per window,
// `DeskKeyBoard`, which RootView publishes as a focused scene value on the TabView (the spike's proven path). The
// board holds what each view knows, written by that view alone: the root's tab and frame, the thread screen's pane
// beside, the strip's threads, the front screen's Panel and Back, the front sheet's dismiss, a holder's claim on keys
// (a hosted editor, a mention list, the search field). No screen's body runs when a fact moves, and no menu is
// rebuilt by one either: the board follows its own facts (`follow`) and hands each menu, the second keys and the list
// keys only what they draw (a row's title and whether it can run), written when that differs. A key never animates
// what it moves.
//
// All of it is the iPad's. `DeskDevice.pad` is fixed for the launch: off the iPad no command group is installed (the
// system's New stays), no board exists, and every modifier here returns the view untouched, so the phone's and the
// Duo's trees are the old ones; on an iPad each one stands at every width, so a resize keeps every identity.

/// The flags the app runs under: the spike's fallbacks until a run proves Return and ⌘, (`DeskKeys.Flags`).
enum DeskKeyFlags {
    #if DEBUG
    /// The key test may run either answer (`TC_TEST_DESK_FLAGS`); a launch without it runs the shipped flags.
    static let current = TestHooks.deskFlags ?? DeskKeys.Flags()
    #else
    static let current = DeskKeys.Flags()
    #endif
}

/// Whether a hardware keyboard is attached (the list helper takes focus only then, so touch is as it was), and
/// whether the software keyboard stands on screen (it hears Escape before the shell's Close).
@MainActor @Observable
final class HardwareKeyboard {
    static let shared = HardwareKeyboard()
    private(set) var connected = HardwareKeyboard.attached
    private(set) var softwareUp = false
    /// A test's launch says whether a keyboard is attached (`TC_TEST_HARDWARE_KEYBOARD`, 1 or 0): XCUITest types
    /// hardware keys into a simulator whose own keyboard is not connected without its window, and a simulator counts the
    /// Mac's keyboard as its own.
    private static var attached: Bool {
        #if DEBUG
        if let said = TestHooks.hardwareKeyboard { return said }
        #endif
        return GCKeyboard.coalesced != nil
    }
    @ObservationIgnored private var watching: [NSObjectProtocol] = []

    /// Taller than this, the keyboard on screen is the software one; with a hardware keyboard only its shortcut bar
    /// stands, well under it.
    private static let softwareHeight: CGFloat = 120

    private init() {
        let center = NotificationCenter.default
        for name in [Notification.Name.GCKeyboardDidConnect, .GCKeyboardDidDisconnect] {
            watching.append(center.addObserver(forName: name, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { HardwareKeyboard.shared.connected = HardwareKeyboard.attached }
            })
        }
        watching.append(center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { note in
            let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue ?? .zero
            let screen = (note.object as? UIScreen)?.bounds ?? .infinite
            let up = end.intersection(screen).height > HardwareKeyboard.softwareHeight
            MainActor.assumeIsolated { HardwareKeyboard.shared.softwareUp = up }
        })
        watching.append(center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { HardwareKeyboard.shared.softwareUp = false }
        })
    }
}

/// What each act reaches, handed over once by RootView: the same calls its buttons and the foot make.
struct DeskKeyActs {
    var select: (AppTab) -> Void = { _ in }
    /// The tab a route opens in, selected, and its navigator (`RootView.show`), as a notice's tap chooses it.
    var show: (Route) -> ShellNavigator? = { _ in nil }
    /// New Thread where no strip offers its own: the presenter the bar's New Thread uses, on the tab's first workspace.
    var newThread: () -> Void = {}
    /// Some workspace of the tab's kind can take a new thread (read in the board's `follow`, so it is observed there).
    var canStartThread: () -> Bool = { false }
    var popInbox: () -> Void = {}
}

/// What a row of the menus shows now: its title and whether it can run.
struct DeskKeyShown: Equatable {
    var title: String
    var enabled: Bool
}

/// One reader's part of the board: the rows one menu draws, or the second keys'. Observed apart from the board's
/// facts and from every other part, so a menu is rebuilt only when a row of its own changes.
@MainActor @Observable
final class DeskKeysShown {
    fileprivate(set) var rows: [DeskKey.Act: DeskKeyShown] = [:]

    fileprivate static func byMenu() -> [DeskKey.Menu: DeskKeysShown] {
        DeskKey.Menu.allCases.reduce(into: [:]) { $0[$1] = DeskKeysShown() }
    }
}

/// The window's key facts and acts. One per window, on an iPad alone: RootView makes it, publishes it with
/// `.focusedSceneValue` and puts it in the environment for the views that write their facts.
@MainActor @Observable
final class DeskKeyBoard {
    /// The root's facts, written by RootView as they change.
    var tab: AppTab = .home
    var frame: ShellFrame = .stack
    var workOn = false
    /// Pushed over the Inbox's item (the split's selection is not counted).
    var inboxDepth = 0
    @ObservationIgnored var navigators: [AppTab: ShellNavigator] = [:]
    @ObservationIgnored weak var desk: DeskState?
    @ObservationIgnored var acts = DeskKeyActs()

    /// What one screen registered, by its own token, on its tab (nil: every tab, as a sheet covers them all).
    private struct Entry<Value> {
        let id: UUID
        let tab: AppTab?
        var value: Value
    }

    /// Holders that hold keys now (a hosted editor, a mention list, the search field).
    private var holds: [UUID: KeyHolder] = [:]
    /// The sheets up, the front one last, each with its own dismiss (the kit's `tcSheet`).
    private var sheets: [Entry<() -> Void>] = []
    /// The thread screens on screen, the newest last: an agent's detail over its thread speaks for it.
    private var threads: [Entry<BesideState>] = []
    private var strips: [Entry<StripKeys>] = []
    /// The Panel buttons on screen (a thread's, a reader's companion), each with its own press.
    private var panels: [Entry<() -> Void>] = []
    /// The pushes a screen keeps itself (a diff pushed by item, the Agents push), each with its own pop.
    private var backs: [Entry<() -> Void>] = []
    /// The lists with keys on screen (`listKeys`), the one that takes the window's ↑, ↓ and Return last: the newest to
    /// come on screen, or the one he last touched or pointed at.
    private var lists: [Entry<ListKeyTarget>] = []
    /// Files' and a folder's New buttons on screen, each with its own press: on the iPad they bind no ⌘N themselves.
    private var filesNew: [Entry<() -> Void>] = []
    /// Moves each time Search or Search Work asks the field: SearchView focuses it in `searchWork`'s scope.
    private(set) var searchAsks = 0
    private(set) var searchWork = false
    @ObservationIgnored private var searchPending = false

    /// What the menus' views draw, a part each (`follow` writes them). They read these and never `context`: a push,
    /// a focus change, a keyboard frame or a step of a resize moves the facts many times for each time a row changes.
    @ObservationIgnored let menuRows = DeskKeysShown.byMenu()
    @ObservationIgnored let secondKeys = DeskKeysShown()
    /// The window's plain ↑, ↓ and Return go to a list now (`ListMove.keysGoToList`).
    private(set) var listKeysOn = false
    /// The newest `follow`: an older one's change is dropped, so one loop runs however often the host appears.
    @ObservationIgnored private var following = 0
    @ObservationIgnored private var followed: DeskKeyContext?

    /// The table's rows by menu and its rows with a second key, built once for the launch's flags.
    fileprivate static let menuTable = DeskKeys.menus(DeskKeyFlags.current)
    fileprivate static let secondTable = DeskKeys.table(DeskKeyFlags.current).filter { $0.handler == .menu && $0.second != nil }

    fileprivate static func rows(of menu: DeskKey.Menu) -> [DeskKey] {
        menuTable.first { $0.menu == menu }?.rows ?? []
    }

    /// SearchView answers an ask once: true the first time it reads one that came.
    func takeSearchAsk() -> Bool {
        defer { searchPending = false }
        return searchPending
    }

    // MARK: writers

    func hold(_ id: UUID, _ holder: KeyHolder?) {
        if let holder { holds[id] = holder } else { holds[id] = nil }
    }

    func sheet(_ id: UUID, dismiss: (() -> Void)?) { Self.put(&sheets, id, nil, dismiss) }
    func thread(_ id: UUID, tab: AppTab?, beside: BesideState?) { Self.put(&threads, id, tab, beside) }
    func strip(_ id: UUID, tab: AppTab?, strip: StripKeys?) { Self.put(&strips, id, tab, strip) }
    func panel(_ id: UUID, tab: AppTab?, press: (() -> Void)?) { Self.put(&panels, id, tab, press) }
    func back(_ id: UUID, tab: AppTab?, pop: (() -> Void)?) { Self.put(&backs, id, tab, pop) }

    /// A list came on screen (it takes the keys, as the newest), or went.
    func list(_ id: UUID, tab: AppTab?, target: ListKeyTarget?) {
        let before = shownList
        lists.removeAll { $0.id == id }
        if let target { lists.append(Entry(id: id, tab: tab, value: target)) }
        if let before, before !== shownList { before.lost() }
    }

    /// He touched or pointed at a list: it takes the keys.
    func activate(list id: UUID) {
        guard let at = lists.firstIndex(where: { $0.id == id }), at != lists.count - 1 else { return }
        let before = shownList
        lists.append(lists.remove(at: at))
        if let before, before !== shownList { before.lost() }
    }

    /// The list that takes the keys on the tab on screen.
    var shownList: ListKeyTarget? { shown(lists) }

    /// The window's plain ↑, ↓ or Return, handed to that list (`ListMove.keysGoToList` said it may).
    func listKey(_ key: ListMove.Key) {
        guard ListMove.keysGoToList(context, hasList: shownList != nil) else { return }
        shownList?.press(key)
    }
    func filesNew(_ id: UUID, tab: AppTab?, press: (() -> Void)?) { Self.put(&filesNew, id, tab, press) }

    /// A screen's entry replaced in place (it keeps its place in the order), added last, or gone with nil.
    private static func put<Value>(_ list: inout [Entry<Value>], _ id: UUID, _ tab: AppTab?, _ value: Value?) {
        if let value, let at = list.firstIndex(where: { $0.id == id }) {
            list[at].value = value
        } else {
            list.removeAll { $0.id == id }
            if let value { list.append(Entry(id: id, tab: tab, value: value)) }
        }
    }

    // MARK: readers (the menus' views)

    private func shown<Value>(_ list: [Entry<Value>]) -> Value? {
        list.last { $0.tab == nil || $0.tab == tab }?.value
    }

    var facts: DeskKeyFacts {
        let navigator = navigators[tab]
        let strip = shown(strips)
        var holders = Set(holds.values)
        if HardwareKeyboard.shared.softwareUp { holders.insert(.softwareKeyboard) }
        // ⌘N is Files' while its New button is on screen (the button's own eligibility, by its registration) in the
        // column in front (`DeskKeys.filesInFront`, the routes and the sidebar's visibility); else New Thread keeps it.
        if shown(filesNew) != nil, let navigator,
           DeskKeys.filesInFront(sidebarFiles: navigator.sidebarPath.last?.isFilesList ?? false, sidebarShown: navigator.sidebarVisible, detail: navigator.detailRoot?.filesSpot, detailPushed: !navigator.detailStack.isEmpty) {
            holders.insert(.screen)
        }
        return DeskKeyFacts(
            frame: frame,
            detailStack: navigator?.detailStack.count ?? inboxDepth,
            sidebarDepth: navigator?.sidebarPath.count ?? 0,
            workOn: workOn,
            sheets: sheets.count,
            holders: holders,
            threadOnScreen: shown(threads) != nil,
            paneBeside: shown(threads)?.pane != nil,
            offersPanel: shown(panels) != nil,
            strip: strip?.ids,
            stripSelected: strip?.selected,
            sidebarPress: navigator != nil,
            frontBack: shown(backs) != nil,
            canStartThread: strip?.newThread != nil || acts.canStartThread()
        )
    }

    var context: DeskKeyContext { DeskKeyContext.of(facts) }

    /// Reads the facts once and again after each change of any of them (the registries here, the navigators' paths,
    /// the keyboard, the hosts' workspaces), and writes the parts the menus draw where they differ. The read is the
    /// only observer of the facts; a key's act reads them live (`run`, `listKey`), never these parts. Called by the
    /// host once the navigators are set.
    func follow() {
        following &+= 1
        let mine = following
        let (context, hasList) = withObservationTracking {
            (self.context, shownList != nil)
        } onChange: { [weak self] in
            Task { @MainActor in
                guard let self, self.following == mine else { return }
                self.follow()
            }
        }
        let on = ListMove.keysGoToList(context, hasList: hasList)
        if listKeysOn != on { listKeysOn = on }
        guard followed != context else { return }
        followed = context
        for (menu, rows) in Self.menuTable { show(rows, on: menuRows[menu], in: context) }
        show(Self.secondTable, on: secondKeys, in: context)
    }

    private func show(_ rows: [DeskKey], on part: DeskKeysShown?, in context: DeskKeyContext) {
        guard let part else { return }
        let next = rows.reduce(into: [DeskKey.Act: DeskKeyShown]()) {
            $0[$1.id] = DeskKeyShown(title: DeskKeys.title($1, in: context), enabled: DeskKeys.commandEnabled($1.id, in: context))
        }
        if part.rows != next { part.rows = next }
    }

    // MARK: the acts

    func run(_ act: DeskKey.Act) {
        var context = context
        // What UIKit has presented over the window, against the sheets the kit counted: more means something
        // uncounted (an alert, a prompt, a sheet outside `tcSheet`) stands in front, over a counted sheet or none.
        let presented = Self.presentedOverWindow
        context.frontUncounted = presented.count > sheets.count
        guard DeskKeys.commandEnabled(act, in: context) else { return }
        // Under an uncounted front every act waits but Close, which hands it Escape.
        guard !context.frontUncounted || act == .close else { return }
        Motion.withoutAnimation { perform(act, in: context, front: presented.last) }
    }

    private func perform(_ act: DeskKey.Act, in context: DeskKeyContext, front: UIViewController?) {
        let navigator = navigators[tab]
        switch act {
        case .newThread:
            switch DeskKeys.newTarget(context) {
            case .files: shown(filesNew)?()
            case .thread: if let compose = shown(strips)?.newThread { compose() } else { acts.newThread() }
            case nil: break
            }
        case .search, .searchWork:
            acts.select(.search)
            if let search = navigators[.search] { reveal(search) }
            searchWork = act == .searchWork
            searchPending = true
            searchAsks &+= 1
        case .toggleSidebar:
            navigator?.pressSidebar(byKey: true)
        case .togglePanel:
            // What the Panel button on screen does: a thread's opens Notes for the visit on a plain chat, a reader's
            // shows or hides its companion.
            shown(panels)?()
        case .nextThread, .previousThread, .thread1, .thread2, .thread3, .thread4, .thread5, .thread6, .thread7, .thread8, .lastThread:
            if let strip = shown(strips), let id = DeskKeys.stripTarget(act, ids: strip.ids, selected: strip.selected) { strip.open(id) }
        case .back:
            guard let navigator else { return shown(backs).map { $0() } ?? acts.popInbox() }
            switch DeskKeys.back(front: shown(backs) != nil, detailStack: navigator.detailStack.count, sidebar: navigator.sidebarPath.count) {
            case .front: shown(backs)?()
            case .detail: navigator.detailStack.removeLast()
            case .sidebar: navigator.sidebarPath.removeLast()
            case nil: break
            }
        case .today:
            open(.place(.today))
        case .computers:
            open(.place(.computers))
        case .goHome: acts.select(.home)
        case .goWork: acts.select(.work)
        case .goInbox: acts.select(.inbox)
        case .settings:
            acts.select(.home)
            navigators[.home]?.open(.settings)
        case .close:
            switch DeskKeys.closeTarget(context) {
            // Its own cancel: an alert's cancel action, a sheet's dismissal, as the system's escape asks of it.
            case .front: _ = front?.view.accessibilityPerformEscape()
            case .sheet: sheets.last?.value()
            case .pane: shown(threads)?.close()
            case nil: break
            }
        case .listUp, .listDown, .listOpen, .send, .newLine:
            break // the list helper's and the composer's own
        }
    }

    /// A sidebar route from a key: its tab's list on screen first, then the route, once.
    private func open(_ route: Route) {
        guard let navigator = acts.show(route) else { return }
        reveal(navigator)
        if navigator.sidebarPath.last != route { navigator.open(route) }
    }

    /// A hidden list brought on screen before a key lands in it (`DeskKeys.reveal`): the guest list over a standing
    /// panel in a narrow desk, else a landing over his hidden toggle. His toggle is never written.
    private func reveal(_ navigator: ShellNavigator) {
        var press: DeskSides.SidebarPress?
        if navigator.frame.isDesk, let desk {
            var sides = desk.sides(list: navigator.listAnswer)
            press = sides.pressSidebar()
        }
        switch DeskKeys.reveal(listShown: navigator.sidebarVisible, deskPress: press, wide: navigator.wide) {
        case .guest: navigator.pressSidebar(byKey: true)
        case .routeOverride: navigator.stepInForKey()
        case .landing: navigator.revealList()
        case nil: break
        }
    }

    /// The view controllers presented over the key window's root, the front one last: sheets, alerts, prompts, covers.
    private static var presentedOverWindow: [UIViewController] {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        var next = scenes.flatMap(\.windows).first { $0.isKeyWindow }?.rootViewController?.presentedViewController
        var out: [UIViewController] = []
        while let controller = next {
            out.append(controller)
            next = controller.presentedViewController
        }
        return out
    }
}

/// A strip's threads in its order, the one on screen, its own way to open one (the chip's tap) and New Thread in its
/// project (the strip's own button).
struct StripKeys {
    var ids: [String]
    var selected: String?
    var open: (String) -> Void
    var newThread: (() -> Void)?
}

extension FocusedValues {
    /// The window's keys, published by RootView on its TabView (spike §5).
    @Entry var deskKeys: DeskKeyBoard?
}

// MARK: - writing facts (each a no-op off the iPad)

extension View {
    /// This view holds `holder`'s keys while it is on screen and `on` holds: the menus yield the keys that holder
    /// takes first (`DeskKeys.hearer`).
    @ViewBuilder
    func holdsDeskKeys(_ holder: KeyHolder, while on: @autoclosure () -> Bool = true) -> some View {
        if DeskDevice.pad { modifier(HoldsDeskKeys(holder: holder, on: on())) } else { self }
    }

    /// The front sheet and its own dismiss, for Escape's Close (the kit's `tcSheet`).
    @ViewBuilder
    func deskSheetKeys() -> some View {
        if DeskDevice.pad { modifier(DeskSheetKeys()) } else { self }
    }

    /// The thread screen on screen, with its pane beside (Close): one line on ThreadScreen.
    @ViewBuilder
    func deskThreadKeys(_ beside: BesideState) -> some View {
        if DeskDevice.pad { modifier(DeskThreadKeys(beside: beside)) } else { self }
    }

    /// The strip's threads for Next, Previous, Thread 1 to 8 and Last, and its New Thread. The strip is built only on
    /// the iPad.
    @ViewBuilder
    func deskStripKeys(_ strip: @autoclosure () -> StripKeys) -> some View {
        if DeskDevice.pad { modifier(DeskStripKeys(strip: strip())) } else { self }
    }

    /// The Panel button on screen and its own press, for ⇧⌘R (on the button itself, so the key is enabled exactly
    /// while the button shows).
    @ViewBuilder
    func deskPanelKey(_ press: @escaping () -> Void) -> some View {
        if DeskDevice.pad { modifier(DeskEntryKey(kind: .panel, action: press)) } else { self }
    }

    /// Files' or a folder's New button and its ⌘N. Off the iPad the button binds ⌘N itself, exactly as before; on the
    /// iPad it binds none and registers its press, so the scene's one ⌘N runs it while the button stands in front
    /// (`DeskKeys.newTarget`), and New Thread keeps the key everywhere else.
    @ViewBuilder
    func filesNewKey(_ press: @escaping () -> Void) -> some View {
        if DeskDevice.pad { modifier(DeskEntryKey(kind: .filesNew, action: press)) } else { keyboardShortcut("n", modifiers: .command) }
    }

    /// A push this screen keeps itself (a destination by item or by a flag), and its own pop, for ⌘[: on the pushed
    /// view, so it counts while that view shows.
    @ViewBuilder
    func deskBack(_ pop: @escaping () -> Void) -> some View {
        if DeskDevice.pad { modifier(DeskEntryKey(kind: .back, action: pop)) } else { self }
    }
}

private struct HoldsDeskKeys: ViewModifier {
    @Environment(DeskKeyBoard.self) private var board: DeskKeyBoard?
    let holder: KeyHolder
    let on: Bool
    @State private var id = UUID()
    @State private var shown = false

    func body(content: Content) -> some View {
        content
            .onAppear { shown = true; board?.hold(id, on ? holder : nil) }
            .onDisappear { shown = false; board?.hold(id, nil) }
            .onChange(of: on) { board?.hold(id, on && shown ? holder : nil) }
    }
}

private struct DeskSheetKeys: ViewModifier {
    @Environment(DeskKeyBoard.self) private var board: DeskKeyBoard?
    @Environment(\.dismiss) private var dismiss
    @State private var id = UUID()

    func body(content: Content) -> some View {
        content
            .onAppear { board?.sheet(id, dismiss: { dismiss() }) }
            .onDisappear { board?.sheet(id, dismiss: nil) }
            // The sheet's own Escape, a key command of the sheet's controller: it is in the responder chain whenever the
            // sheet is in front, so Escape shuts it even while the scene's menus cannot see the window's board. An
            // alert over the sheet is nearer and takes Escape first.
            .background {
                Button("Close") { dismiss() }
                    .keyboardShortcut(.cancelAction)
                    .frame(width: 0, height: 0)
                    .opacity(0)
                    .accessibilityHidden(true)
                    .allowsHitTesting(false)
            }
    }
}

private struct DeskThreadKeys: ViewModifier {
    @Environment(DeskKeyBoard.self) private var board: DeskKeyBoard?
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?
    let beside: BesideState
    @State private var id = UUID()

    func body(content: Content) -> some View {
        content
            .onAppear { board?.thread(id, tab: navigator?.tab, beside: beside) }
            .onDisappear { board?.thread(id, tab: nil, beside: nil) }
    }
}

private struct DeskStripKeys: ViewModifier {
    @Environment(DeskKeyBoard.self) private var board: DeskKeyBoard?
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?
    let strip: StripKeys
    @State private var id = UUID()

    func body(content: Content) -> some View {
        content
            .onAppear { board?.strip(id, tab: navigator?.tab, strip: strip) }
            .onChange(of: "\(strip.selected ?? "")|\(strip.ids.joined(separator: ","))") { board?.strip(id, tab: navigator?.tab, strip: strip) }
            .onDisappear { board?.strip(id, tab: nil, strip: nil) }
    }
}

/// A Panel button's press or a push's pop, registered while its view shows.
private struct DeskEntryKey: ViewModifier {
    enum Kind { case panel, back, filesNew }
    @Environment(DeskKeyBoard.self) private var board: DeskKeyBoard?
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?
    let kind: Kind
    let action: () -> Void
    @State private var id = UUID()

    func body(content: Content) -> some View {
        content
            .onAppear { write(action) }
            .onDisappear { write(nil) }
    }

    private func write(_ action: (() -> Void)?) {
        switch kind {
        case .panel: board?.panel(id, tab: navigator?.tab, press: action)
        case .back: board?.back(id, tab: navigator?.tab, pop: action)
        case .filesNew: board?.filesNew(id, tab: navigator?.tab, press: action)
        }
    }
}

// MARK: - the menus

/// The scene's menus, from `DeskKeys.menus`: File's New Thread in place of the system's New, View's rows before the
/// system's sidebar group, Go and Thread as menus of their own, Settings in the app menu once ⌘, is proven ours.
/// Installed on an iPad alone (`TempCodeApp`).
struct DeskCommands: Commands {
    @FocusedValue(\.deskKeys) private var board: DeskKeyBoard?
    private let flags = DeskKeyFlags.current

    var body: some Commands {
        CommandGroup(replacing: .newItem) { DeskMenuRows(menu: .file, board: board) }
        CommandGroup(before: .sidebar) { DeskMenuRows(menu: .view, board: board) }
        CommandMenu(DeskKey.Menu.go.rawValue) { DeskMenuRows(menu: .go, board: board) }
        CommandMenu(DeskKey.Menu.thread.rawValue) { DeskMenuRows(menu: .thread, board: board) }
        if flags.settingsKey {
            CommandGroup(replacing: .appSettings) { DeskMenuRows(menu: .app, board: board) }
        }
    }
}

/// One menu's rows: a view that reads its own part of the board (`DeskKeyBoard.menuRows`), so these buttons are
/// redrawn, and the system's menu rebuilt, only when a title or an enabled state in this menu changes.
private struct DeskMenuRows: View {
    let menu: DeskKey.Menu
    let board: DeskKeyBoard?

    var body: some View {
        let shown = board?.menuRows[menu]?.rows
        ForEach(DeskKeyBoard.rows(of: menu)) { row in
            Button(shown?[row.id]?.title ?? row.title) { board?.run(row.id) }
                .deskShortcut(row.key)
                .disabled(shown?[row.id]?.enabled != true)
        }
    }
}

/// The table's second keys (⌃Tab beside ⇧⌘], ⌃⇧Tab beside ⇧⌘[): a menu lists an act once, so these are bound by
/// buttons of no size in the root's background, under the same rule as the menu's row. If the system keeps ⌃Tab for
/// itself on iPadOS 27 (the Mac's proof), this view is the one place to remove.
struct DeskSecondKeys: View {
    let board: DeskKeyBoard

    var body: some View {
        let shown = board.secondKeys.rows
        ZStack {
            ForEach(DeskKeyBoard.secondTable) { row in
                Button(row.title) { board.run(row.id) }
                    .deskShortcut(row.second)
                    .disabled(shown[row.id]?.enabled != true)
            }
        }
        .frame(width: 0, height: 0)
        .opacity(0)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

extension View {
    /// The table's key as SwiftUI's shortcut; nothing for a row with none.
    @ViewBuilder
    func deskShortcut(_ combo: KeyCombo?) -> some View {
        if let combo { keyboardShortcut(combo.equivalent, modifiers: combo.eventModifiers) } else { self }
    }
}

extension KeyCombo {
    var equivalent: KeyEquivalent {
        switch key {
        case .character(let c): KeyEquivalent(c)
        case .return: .return
        case .escape: .escape
        case .tab: .tab
        case .up: .upArrow
        case .down: .downArrow
        }
    }

    var eventModifiers: EventModifiers {
        var out: EventModifiers = []
        if modifiers.contains(.control) { out.insert(.control) }
        if modifiers.contains(.option) { out.insert(.option) }
        if modifiers.contains(.shift) { out.insert(.shift) }
        if modifiers.contains(.command) { out.insert(.command) }
        return out
    }
}

extension KeyCombo.Key {
    /// The table's key for a key press's; nil for one the table does not name.
    init?(_ key: KeyEquivalent) {
        switch key {
        case .return: self = .return
        case .escape: self = .escape
        case .tab: self = .tab
        case .upArrow: self = .up
        case .downArrow: self = .down
        default: return nil
        }
    }
}

// MARK: - the root's part

/// The root's facts the keys read: its tab, frame, Work's tab, the Inbox's depth.
struct DeskKeyRootFacts: Equatable {
    var tab: AppTab
    var frame: ShellFrame
    var workOn: Bool
    var inboxDepth: Int
}

extension View {
    /// RootView's line on its TabView: the board in the environment and as the scene's focused value, the second
    /// keys in the background, the root's facts written as they move, the acts handed over once. Nothing off the iPad,
    /// where there is no board.
    @ViewBuilder
    func deskKeysHost(_ board: DeskKeyBoard?, root: @autoclosure () -> DeskKeyRootFacts, navigators: [ShellNavigator], desk: DeskState?, acts: @escaping () -> DeskKeyActs) -> some View {
        // Both exist on an iPad alone (`DeskDevice.pad`): the board and the desk come and go together.
        if let board, let desk {
            modifier(DeskKeysHost(board: board, root: root(), navigators: navigators, desk: desk, acts: acts))
        } else {
            self
        }
    }

    /// The board for what RootView presents outside its TabView (its own sheets count themselves too).
    @ViewBuilder
    func deskKeysEnvironment(_ board: DeskKeyBoard?) -> some View {
        if let board { environment(board) } else { self }
    }
}

private struct DeskKeysHost: ViewModifier {
    let board: DeskKeyBoard
    let root: DeskKeyRootFacts
    let navigators: [ShellNavigator]
    let desk: DeskState
    let acts: () -> DeskKeyActs

    func body(content: Content) -> some View {
        content
            .environment(board)
            .focusedSceneValue(\.deskKeys, board)
            .background { DeskSecondKeys(board: board) }
            .background { DeskListKeys(board: board) }
            .onChange(of: root, initial: true) {
                board.tab = root.tab
                board.frame = root.frame
                board.workOn = root.workOn
                board.inboxDepth = root.inboxDepth
            }
            .onAppear {
                board.navigators = Dictionary(uniqueKeysWithValues: navigators.map { ($0.tab, $0) })
                board.desk = desk
                board.acts = acts()
                board.follow()
            }
    }
}

// MARK: - Return and Escape in the composer

/// What a hardware Return in a thread's composer can do, set by the composer on its box and read by its field: the
/// Send button's own action, whether it can act now (Send or Steer with its checks), whether the mention list is open,
/// and how Escape shuts that list.
struct ComposerReturnAction {
    var canSend: () -> Bool
    var mentionListOpen: () -> Bool
    var send: () -> Void
    var shutMention: () -> Void
}

extension EnvironmentValues {
    /// Nil for a field with no Return of its own (the project's draft, any field off the iPad): the system's Return.
    @Entry var composerReturn: ComposerReturnAction? = nil
}

extension View {
    /// The thread composer's keys for the field inside: on the iPad alone, built only there.
    @ViewBuilder
    func composerReturn(_ action: @autoclosure () -> ComposerReturnAction) -> some View {
        if DeskDevice.pad { environment(\.composerReturn, action()) } else { self }
    }

    /// The field's handler for Return and Escape (`ComposerReturnKeys`): on the iPad alone.
    @ViewBuilder
    func composerReturnKeys(focused: FocusState<Bool>.Binding) -> some View {
        if DeskDevice.pad { modifier(ComposerReturnKeys(focused: focused)) } else { self }
    }
}

/// The field's key handler (`DeskKeys.returnAct`): key-down acts, a held Return after a send is swallowed, ⇧Return
/// types a line where Return sends, and marked text, marks that could not be read, the mention list and anything
/// else are the system's. Escape shuts an open mention list. A software keyboard's Return is typed text, not a key
/// press, so it never comes here.
struct ComposerReturnKeys: ViewModifier {
    @Environment(\.composerReturn) private var action
    /// At a regular width alone.
    @Environment(\.shellFrame) private var frame
    let focused: FocusState<Bool>.Binding

    func body(content: Content) -> some View {
        content
            .onKeyPress(keys: [.return], phases: [.down, .repeat, .up]) { press in
                let phase: DeskKeys.KeyPhase = press.phase == .down ? .down : press.phase == .repeat ? .repeat : .up
                let modifiers = KeyCombo.Modifiers(press.modifiers)
                #if DEBUG
                // First, before any guard: the next run reads whether a key reached the field at all.
                KeyLog.write("return heard phase=\(phase) mods=\(KeyCombo(.return, modifiers).text) action=\(action != nil) frame=\(frame)")
                #endif
                // ⌘Return is the composer's key command (`composerSendKey`), which UIKit asks before the field.
                guard let action, frame != .stack, !modifiers.contains(.command) else { return .ignored }
                let marks = FieldInput.marks
                let mentions = action.mentionListOpen()
                let canSend = action.canSend()
                let act = DeskKeys.returnAct(key: .return, modifiers: modifiers, phase: phase, hardware: true, marks: marks,
                                             mentionListOpen: mentions, returnSends: DeskKeyFlags.current.returnSends, canSend: canSend)
                #if DEBUG
                KeyLog.write("return phase=\(phase) mods=\(KeyCombo(.return, modifiers).text) marks=\(marks) mention=\(mentions) canSend=\(canSend) -> \(act)")
                #endif
                switch act {
                case .send:
                    action.send()
                    return .handled
                case .swallow:
                    return .handled
                case .newLine:
                    FieldInput.insert("\n")
                    return .handled
                case .system:
                    return .ignored
                }
            }
            // Escape over an open mention list shuts it, the words kept; anything else is the system's.
            .onKeyPress(.escape) {
                guard let action, action.mentionListOpen() else { return .ignored }
                action.shutMention()
                return .handled
            }
            // ⌘Return as the composer's key command, the Send button's own action (the thread's composer alone).
            .composerSendKey(focused: focused.wrappedValue && action != nil && frame != .stack, canSend: action?.canSend() ?? false) { action?.send() }
            // While the field has the keys the window's list keys stand aside (`ListMove.keysGoToList`).
            .holdsDeskKeys(.field, while: focused.wrappedValue)
            #if DEBUG
            .task {
                // The marked case with no input method: the words set as marked text in this field once it has the keys.
                guard let text = TestHooks.markedText, action != nil else { return }
                for _ in 0..<40 {
                    try? await Task.sleep(for: .milliseconds(250))
                    guard !Task.isCancelled else { return }
                    if focused.wrappedValue, FieldInput.setMarked(text) { return KeyLog.write("marked set=\(text)") }
                }
            }
            #endif
    }
}

extension KeyCombo.Modifiers {
    /// The four the table names; Caps Lock and the keypad's flag are left out.
    init(_ event: EventModifiers) {
        self = []
        if event.contains(.control) { insert(.control) }
        if event.contains(.option) { insert(.option) }
        if event.contains(.shift) { insert(.shift) }
        if event.contains(.command) { insert(.command) }
    }
}

/// The text field that has the keys, through UIKit: SwiftUI says nothing of marked text. A multiline field is a
/// text view; anything else that has the keys is not the composer's field, and its marks are unknown.
enum FieldInput {
    private static weak var found: UIResponder?

    /// The first responder now, found by an action sent to nil (the responder chain's own answer).
    static var current: UIResponder? {
        found = nil
        UIApplication.shared.sendAction(#selector(UIResponder.tcNoteFirstResponder(_:)), to: nil, from: nil, for: nil)
        return found
    }

    static func note(_ responder: UIResponder) { found = responder }

    /// The composer's field read three ways: marked words waiting, none, or no field to read (never taken for none).
    static var marks: DeskKeys.FieldMarks {
        // The field's text input, whatever class carries it (a multiline field's text view, or the system's own).
        guard let field = current as? UITextInput else { return .unknown }
        return field.markedTextRange != nil ? .marked : .clear
    }

    /// Types `text` at the caret, as a key would.
    static func insert(_ text: String) { (current as? UITextView)?.insertText(text) }

    #if DEBUG
    /// DEBUG's marked text: true once it is set in the field that has the keys. Not compiled in Release.
    @discardableResult
    static func setMarked(_ text: String) -> Bool {
        guard let field = current as? UITextView else { return false }
        field.setMarkedText(text, selectedRange: NSRange(location: (text as NSString).length, length: 0))
        return field.markedTextRange != nil
    }
    #endif
}

extension UIResponder {
    @objc fileprivate func tcNoteFirstResponder(_ sender: Any?) { FieldInput.note(self) }
}

#if DEBUG
/// The Return handler's log for the key test (`TC_TEST_KEYLOG`): one line a press, appended.
enum KeyLog {
    static func write(_ line: String) {
        guard let url = TestHooks.keyLog, let data = (line + "\n").data(using: .utf8) else { return }
        if let handle = try? FileHandle(forWritingTo: url) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: data)
        } else {
            try? data.write(to: url)
        }
    }
}
#endif

// MARK: - The window's list keys and the composer's ⌘Return (key commands, not focus)

/// One list's part in the window's ↑, ↓ and Return (`ListKeys`): how it moves its mark and opens a row, and how it
/// lets its mark go when another list takes the keys. A plain reference the list refreshes as it draws.
@MainActor
final class ListKeyTarget {
    var press: (ListMove.Key) -> Void = { _ in }
    var lost: () -> Void = {}
}

/// The window's plain ↑, ↓ and Return as key commands, handed to the list that takes them (`DeskKeyBoard.listKey`).
/// A key command needs no focus, so a list answers with no tap first; UIKit's text input keeps its arrows and Return
/// before any key command, and the rule disables these while a field, the search field or a mention list holds them.
private struct DeskListKeys: View {
    let board: DeskKeyBoard

    var body: some View {
        ZStack {
            // gone, not disabled: a disabled one may still keep the key from the view that is typed in
            if board.listKeysOn {
                Button("Previous Row") { board.listKey(.step(.up)) }.keyboardShortcut(.upArrow, modifiers: [])
                Button("Next Row") { board.listKey(.step(.down)) }.keyboardShortcut(.downArrow, modifiers: [])
                Button("Open Row") { board.listKey(.open) }.keyboardShortcut(.return, modifiers: [])
            }
        }
        .frame(width: 0, height: 0)
        .opacity(0)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

extension View {
    /// The thread composer's ⌘Return: a key command (as every Send of the app's own is), so it reaches the composer
    /// whatever view holds key focus inside the field, enabled while the field has the keys and the button could
    /// send. The Send button's own action; marked text read in the field is left to the input method. iPad alone.
    @ViewBuilder
    func composerSendKey(focused: Bool, canSend: Bool, send: @escaping () -> Void) -> some View {
        if DeskDevice.pad {
            background {
                Button("Send") {
                    #if DEBUG
                    KeyLog.write("cmd-return marks=\(FieldInput.marks) canSend=\(canSend)")
                    #endif
                    guard FieldInput.marks != .marked else { return }
                    send()
                }
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(!(focused && canSend))
                .frame(width: 0, height: 0)
                .opacity(0)
                .accessibilityHidden(true)
                .allowsHitTesting(false)
            }
        } else {
            self
        }
    }
}

// MARK: - Escape over the mention list (the iPad's adapter; a phone's Composer and MentionPanel are master's)

/// The `@words` Escape shut a composer's mention list over: the list stays shut until the words change. One per draft,
/// made on the iPad alone when a key first asks.
@MainActor @Observable
final class MentionShut {
    var words: String?
    private static var byDraft: [ObjectIdentifier: MentionShut] = [:]

    static func of(_ draft: ComposerDraft) -> MentionShut {
        if let shut = byDraft[ObjectIdentifier(draft)] { return shut }
        let shut = MentionShut()
        byDraft[ObjectIdentifier(draft)] = shut
        return shut
    }

    /// The list stands open: words after `@`, and not the words Escape shut it over.
    static func open(_ draft: ComposerDraft) -> Bool {
        guard let words = draft.mention else { return false }
        return words != of(draft).words
    }

    static func shut(_ draft: ComposerDraft) { of(draft).words = draft.mention }
}

extension View {
    /// The mention panel hidden while Escape keeps it shut over its words. Nothing off the iPad.
    @ViewBuilder
    func deskMentionShut(_ draft: ComposerDraft) -> some View {
        if DeskDevice.pad { modifier(MentionShutGate(draft: draft)) } else { self }
    }
}

private struct MentionShutGate: ViewModifier {
    let draft: ComposerDraft

    func body(content: Content) -> some View {
        if draft.mention != nil, draft.mention == MentionShut.of(draft).words {
            EmptyView()
        } else {
            content
        }
    }
}

