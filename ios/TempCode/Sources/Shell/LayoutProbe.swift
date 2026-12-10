#if DEBUG
import SwiftUI
import TempCodeClient
import UIKit

/// The layout report the iPhone Duo proof reads (DEBUG only; Release builds
/// compile none of this). Attached once at the root of `RootView` as
/// `.modifier(LayoutProbeModifier())`, it writes `Documents/layout-report.json`
/// 250 ms after any change settles — the window and screen in points, the
/// size classes, the idiom, the interface orientation, the hinge (iOS 27.1),
/// the safe area, the route, whether the transcript is at its bottom, the
/// notes any view left, and `classified`, the pose `DuoPose.classify` reads
/// off the window — and `Documents/layout-events.json`, the append log of
/// every change of `window`, `hSize`, `vSize`, `orientation`, `hinge.state`
/// and every notes key (`[{ t, key, from, to }]`, 500 at most, cleared at
/// launch; the Duo fold run's sampler merges it every 400 ms). The proof's `pose_check` holds a shot to the row for its pose;
/// the fold cycle reads the events.
///
/// The transcript's rows are counted by key (`rowInit`, `rowAppeared`,
/// `rowDisappeared`, from `rowInitProbe` on each row of TranscriptView):
/// `Documents/row-inits.json` holds every key's inits, appearances and
/// disappearances, the violations (a row whose state was made again while
/// it was on screen: an init while its appearances outnumber its
/// disappearances) and whether reduce motion was on; the layout report
/// carries the totals as `rowInits { rows, inits, violations }`.
///
/// Sibling plans make one call: `LayoutProbe.note("sidebar", "visible")`
/// from any view, a string key and value; a repeated same value is not an
/// event. `LayoutProbe.route(...)` is RootView's and ThreadScreen's.
///
/// In a performance run (`TestHooks.perf`, or the work-perf proof's `WorkPerfRun`)
/// every entry returns at once: the run times the views, not the probe's notes and its JSON writes.
@MainActor
enum LayoutProbe {
    private static let state = State()
    /// A performance run is on: nothing is noted, counted or written.
    static let off = TestHooks.perf != nil || WorkPerfRun.active

    /// A free-form fact for the report (`notes.<key>`), and an event when it changes. The value is
    /// made only when the probe is on: a body that notes runs no string work in a performance run.
    static func note(_ key: String, _ value: @autoclosure () -> String) {
        guard !off else { return }
        let value = value()
        guard state.notes[key] != value else { return }
        // The reveal's step count changes ten times a second: kept as a note, never logged as an event.
        if key != "revealedUnits" { state.event(key, from: state.notes[key], to: value) }
        state.notes[key] = value
        state.schedule()
    }

    /// The iPad's Frame piece: a note as it stands now (the columns' probe reads the panel's).
    static func noted(_ key: String) -> String? { state.notes[key] }

    /// The iPad's Frame piece: a note gone from the report (its view left the screen), and an event saying so.
    static func clear(_ key: String) {
        guard !off, state.notes[key] != nil else { return }
        state.event(key, from: state.notes[key], to: nil)
        state.notes[key] = nil
        state.schedule()
    }

    /// A frame in points as the notes carry it: "x,y,width,height", whole points.
    static func rect(_ frame: CGRect) -> String {
        [frame.minX, frame.minY, frame.width, frame.height].map { String(Int($0.rounded())) }.joined(separator: ",")
    }

    /// Counts an occurrence (`counts.<key>` in the report): how often a thing was drawn. The key, too,
    /// is made only when the probe is on.
    static func count(_ key: @autoclosure () -> String) {
        guard !off else { return }
        state.counts[key(), default: 0] += 1
        state.schedule()
    }

    /// The tab and the focused stack's depth (RootView, on every navigation change).
    static func route(tab: String, depth: Int) {
        guard !off else { return }
        guard state.tab != tab || state.depth != depth else { return }
        state.tab = tab
        state.depth = depth
        state.schedule()
    }

    /// The thread on screen and its segment (ThreadScreen; nil when it leaves).
    static func route(thread: String?, segment: String?) {
        guard !off else { return }
        guard state.thread != thread || state.segment != segment else { return }
        state.thread = thread
        state.segment = segment
        state.schedule()
    }

    /// The transcript's position, read live at each write (TestHooks.recordTranscript hands it over).
    static func transcript(atBottom: @escaping @MainActor () -> Bool) {
        guard !off else { return }
        state.atBottom = atBottom
        state.schedule()
    }

    /// A transcript row's state was made (its `@StateObject` built): one per identity (`RowInitLedger`).
    static func rowInit(_ key: String) {
        guard !off else { return }
        state.rowLedger.inited(key, at: state.ms)
        state.schedule()
    }

    static func rowAppeared(_ key: String) {
        guard !off else { return }
        state.rowLedger.appeared(key)
        state.schedule()
    }

    static func rowDisappeared(_ key: String) {
        guard !off else { return }
        state.rowLedger.disappeared(key)
        state.schedule()
    }

    static func sizeClasses(horizontal: UserInterfaceSizeClass?, vertical: UserInterfaceSizeClass?) {
        guard !off else { return }
        state.set(\.hSize, word(horizontal), key: "hSize")
        state.set(\.vSize, word(vertical), key: "vSize")
    }

    @available(iOS 27.1, *)
    static func hinge(_ hinge: DeviceHinge?) {
        guard !off else { return }
        let status: String? = hinge.map {
            switch $0.status {
            case .closed: "closed"
            case .partiallyOpen: "partiallyOpen"
            case .fullyOpen: "fullyOpen"
            default: "unknown"
            }
        }
        state.hingeAngle = hinge.map { Int($0.angle.degrees.rounded()) }
        state.set(\.hingeState, status, key: "hinge.state")
    }

    /// What the window probe read.
    static func window(_ window: UIWindow) {
        guard !off else { return }
        let bounds = window.bounds.size
        let screen = window.screen.bounds.size
        state.screen = screen
        state.scale = window.screen.scale
        state.fps = window.screen.maximumFramesPerSecond
        state.idiom = window.traitCollection.userInterfaceIdiom == .pad ? "pad" : "phone"
        state.window = window
        state.set(\.orientation, orientationWord(window.windowScene?.interfaceOrientation), key: "orientation")
        state.set(\.windowSize, bounds, key: "window") { "\(Int($0.width.rounded()))x\(Int($0.height.rounded()))" }
    }

    private static func word(_ size: UserInterfaceSizeClass?) -> String? {
        switch size {
        case .compact: "compact"
        case .regular: "regular"
        default: nil
        }
    }

    private static func orientationWord(_ orientation: UIInterfaceOrientation?) -> String? {
        switch orientation {
        case .portrait: "portrait"
        case .portraitUpsideDown: "portraitUpsideDown"
        case .landscapeLeft: "landscapeLeft"
        case .landscapeRight: "landscapeRight"
        default: nil
        }
    }

    /// Nothing observes it: plain storage behind the debounce.
    private final class State {
        var windowSize: CGSize?
        var screen: CGSize?
        var scale: CGFloat = 0
        var fps = 0
        var idiom = "phone"
        var orientation: String?
        var hSize: String?
        var vSize: String?
        var hingeState: String?
        var hingeAngle: Int?
        /// Read at the write: the safe area settles after the window's bounds.
        weak var window: UIWindow?
        var tab = ""
        var depth = 0
        var thread: String?
        var segment: String?
        var atBottom: (@MainActor () -> Bool)?
        var notes: [String: String] = [:]
        var rowLedger = RowInitLedger()
        var counts: [String: Int] = [:]
        var events: [[String: Any]] = []
        var writes = 0
        private var pending: Task<Void, Never>?
        private let launched = Date()
        private let pose = ProcessInfo.processInfo.environment["TC_DUO_POSE"] ?? ""

        init() {
            // A new launch starts the log afresh.
            try? FileManager.default.removeItem(at: Self.url("layout-events"))
            try? FileManager.default.removeItem(at: Self.url("row-inits"))
        }

        func set<T: Equatable>(_ path: ReferenceWritableKeyPath<State, T?>, _ value: T?, key: String, words: (T) -> String = { "\($0)" }) {
            guard self[keyPath: path] != value else { return }
            event(key, from: self[keyPath: path].map(words), to: value.map(words))
            self[keyPath: path] = value
            schedule()
        }

        func event(_ key: String, from: String?, to: String?) {
            events.append(["t": ms, "key": key, "from": from ?? NSNull(), "to": to ?? NSNull()])
            if events.count > 500 { events.removeFirst(events.count - 500) }
        }

        var ms: Int { Int(Date().timeIntervalSince(launched) * 1000) }

        /// One write 250 ms after the last change, and at least one a second
        /// while changes keep coming (a streaming transcript never goes quiet).
        func schedule() {
            if pending != nil, let since = pendingSince, Date().timeIntervalSince(since) > 1 { return }
            pending?.cancel()
            if pendingSince == nil { pendingSince = Date() }
            pending = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .milliseconds(250))
                guard !Task.isCancelled, let self else { return }
                self.pending = nil
                self.pendingSince = nil
                self.write()
            }
        }

        private var pendingSince: Date?

        private func write() {
            writes += 1
            // The iPad's Frame piece: the columns' bars, band and first content, read from UIKit as the report is written.
            if DeskDevice.pad, let window { DeskColumnsProbe.note(window) }
            let w = windowSize ?? .zero
            let safeArea = window?.safeAreaInsets ?? .zero
            let hinge: DuoPose.HingeState? = hingeState.flatMap(DuoPose.HingeState.init(rawValue:))
            let classified = DuoPose.classify(
                width: w.width, height: w.height,
                horizontal: hSize == "compact" ? .compact : .regular,
                vertical: vSize == "compact" ? .compact : .regular,
                hinge: hinge
            )
            var route: [String: Any] = ["tab": tab, "depth": depth]
            if let thread { route["thread"] = thread }
            if let segment { route["segment"] = segment }
            var report: [String: Any] = [
                "pose": pose,
                "window": ["w": Int(w.width.rounded()), "h": Int(w.height.rounded())],
                "screen": ["w": Int((screen?.width ?? 0).rounded()), "h": Int((screen?.height ?? 0).rounded())],
                "scale": Int(scale.rounded()),
                "fps": fps,
                "hSize": hSize ?? "",
                "vSize": vSize ?? "",
                "idiom": idiom,
                "orientation": orientation ?? "",
                "hinge": hingeState.map { ["state": $0, "angle": hingeAngle ?? 0] as [String: Any] } ?? NSNull(),
                "safeArea": ["top": Int(safeArea.top.rounded()), "left": Int(safeArea.left.rounded()), "bottom": Int(safeArea.bottom.rounded()), "right": Int(safeArea.right.rounded())],
                "route": route,
                "notes": notes,
                "classified": classified?.rawValue ?? NSNull(),
                "writes": writes,
                "t": ms
            ]
            if let atBottom { report["transcriptAtBottom"] = atBottom() ? 1 : 0 }
            if !counts.isEmpty { report["counts"] = counts }
            if !rowLedger.rows.isEmpty {
                report["rowInits"] = ["rows": rowLedger.rows.count, "inits": rowLedger.inits, "violations": rowLedger.violations.count]
                let perRow = rowLedger.rows.mapValues { ["inits": $0.inits, "appears": $0.appears, "disappears": $0.disappears] }
                Self.dump([
                    "rows": perRow,
                    "violations": rowLedger.violations.map { ["key": $0.key, "t": $0.at, "inits": $0.inits] as [String: Any] },
                    "reduceMotion": UIAccessibility.isReduceMotionEnabled ? 1 : 0,
                    "t": ms
                ] as [String: Any], to: "row-inits")
            }
            Self.dump(report, to: "layout-report")
            Self.dump(events, to: "layout-events")
        }

        private static func url(_ name: String) -> URL {
            let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSTemporaryDirectory())
            return documents.appending(path: "\(name).json")
        }

        private static func dump(_ object: Any, to name: String) {
            guard JSONSerialization.isValidJSONObject(object),
                  let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else { return }
            try? data.write(to: url(name), options: .atomic)
        }
    }
}

// MARK: The iPad's Frame piece: notes a screen owns while it is on screen.

/// Notes a view owns (iPad only): written by the view that is on screen, gone when it leaves, so nothing a screen said
/// is carried into the next one's report. A key is cleared only by the view that last wrote it, so a screen arriving
/// before the one it covers has left keeps its own value.
@MainActor
enum PadOwnedNotes {
    private static var owners: [String: UUID] = [:]
    /// What the screen under an owner last said of a key it shares with it (`noteUnder`).
    private static var underneath: [String: String] = [:]

    static func note(_ key: String, _ value: String, owner: UUID) {
        owners[key] = owner
        LayoutProbe.note(key, value)
    }

    /// A note of a screen that a page can stand over and speak for (the root's panel under a pushed diff's own):
    /// written while no owner holds the key, else kept aside and put back when the owner leaves.
    static func noteUnder(_ key: String, _ value: String) {
        underneath[key] = value
        if owners[key] == nil { LayoutProbe.note(key, value) }
    }

    static func release(_ key: String, owner: UUID) {
        guard owners[key] == owner else { return }
        owners[key] = nil
        if let value = underneath[key] { LayoutProbe.note(key, value) } else { LayoutProbe.clear(key) }
    }
}

/// The rows of chrome under the detail's bar (a project's strip, the pager's segment bar, an agent's identity row, a
/// reader's review row): each on-screen row's foot in the window. `chrome.bottom` is the lowest of them, where the
/// detail's content must start (pad_check.py); it goes when the last row leaves. Each row also keeps its own key.
@MainActor
enum PadChromeRows {
    private static var feet: [UUID: CGFloat] = [:]

    static func set(_ owner: UUID, foot: CGFloat?) {
        feet[owner] = foot
        if let lowest = feet.values.max() {
            LayoutProbe.note("chrome.bottom", String(Int(lowest.rounded())))
        } else {
            LayoutProbe.clear("chrome.bottom")
        }
    }
}

extension View {
    /// iPad only: this view is a row of chrome under the detail's bar. Its foot, in the window, is noted under `key`
    /// and counted in `chrome.bottom` while it is on screen, and both go when it leaves (a push over its screen, a
    /// screen gone). DEBUG only, as every probe; one line at the row: `.padRowFoot("<name>.bottom")`.
    @ViewBuilder
    func padRowFoot(_ key: String) -> some View {
        if LayoutProbe.off || !DeskDevice.pad {
            self
        } else {
            modifier(PadRowFoot(key: key))
        }
    }

    /// A view's frame on screen as a note (`LayoutProbe.rect`), kept current; no observer at all in a performance run.
    /// On an iPad the note goes when the view leaves the screen (the phone's proofs read it as they always did).
    @ViewBuilder
    func layoutProbeFrame(_ key: String) -> some View {
        if LayoutProbe.off {
            self
        } else if DeskDevice.pad {
            modifier(PadOwnedFrame(key: key))
        } else {
            onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { LayoutProbe.note(key, LayoutProbe.rect($0)) }
        }
    }
}

extension View {
    /// iPad only: notes this view owns while it is on screen. `notes` is what it says now; a key it said before and no
    /// longer says is cleared, all of them go when the view leaves, and nil (off the desk, say) clears them all.
    /// DEBUG only: one line where the facts are known, `.padNotes(frame.isDesk ? [...] : nil)`.
    @ViewBuilder
    func padNotes(_ notes: [String: String]?) -> some View {
        if LayoutProbe.off || !DeskDevice.pad {
            self
        } else {
            modifier(PadNotes(notes: notes ?? [:]))
        }
    }
}

private struct PadNotes: ViewModifier {
    let notes: [String: String]
    @State private var owner = UUID()
    @State private var said: Set<String> = []

    func body(content: Content) -> some View {
        content
            .onChange(of: notes, initial: true) { _, now in write(now) }
            .onAppear { write(notes) }
            .onDisappear {
                for key in said { PadOwnedNotes.release(key, owner: owner) }
                said = []
            }
    }

    private func write(_ now: [String: String]) {
        for key in said.subtracting(now.keys) { PadOwnedNotes.release(key, owner: owner) }
        for (key, value) in now { PadOwnedNotes.note(key, value, owner: owner) }
        said = Set(now.keys)
    }
}

private struct PadRowFoot: ViewModifier {
    let key: String
    @State private var owner = UUID()
    /// The last foot read: noted again when the row comes back on screen (a push over it popped), whose geometry
    /// did not change and so is not read again.
    @State private var last: CGFloat?

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { foot in
                last = foot
                noted(foot)
            }
            .onAppear { if let last { noted(last) } }
            .onDisappear {
                PadOwnedNotes.release(key, owner: owner)
                PadChromeRows.set(owner, foot: nil)
            }
    }

    private func noted(_ foot: CGFloat) {
        PadOwnedNotes.note(key, String(Int(foot.rounded())), owner: owner)
        PadChromeRows.set(owner, foot: foot)
    }
}

private struct PadOwnedFrame: ViewModifier {
    let key: String
    @State private var owner = UUID()
    @State private var last: CGRect?

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame in
                last = frame
                PadOwnedNotes.note(key, LayoutProbe.rect(frame), owner: owner)
            }
            .onAppear { if let last { PadOwnedNotes.note(key, LayoutProbe.rect(last), owner: owner) } }
            .onDisappear { PadOwnedNotes.release(key, owner: owner) }
    }
}

// MARK: The iPad's Frame piece: the columns as UIKit lays them (pad_check.py --explain).

/// Each column's navigation bar and first content, and the band the system's tab bar keeps above them, read once per
/// report write (debounced; never per frame). `tabs.band` is what the detail column's navigation controller reserves
/// above its bar beyond the window's own top inset: 54 under the system's pill, 0 once the band is back (the bar still
/// draws its own 10 pt below the column's top, spike §1). `<col>` is `sidebar` or `detail` of the split on screen, the
/// Inbox's and Search's included.
@MainActor
enum DeskColumnsProbe {
    static func note(_ window: UIWindow) {
        // The iPad's notes alone: the phone's and the Duo's reports keep the fields their proofs compare.
        guard window.traitCollection.userInterfaceIdiom == .pad else { return }
        // No split on screen, or one collapsed to a stack (compact width): none of its columns' facts stand.
        guard let split = visibleSplit(in: window.rootViewController), !split.isCollapsed else {
            for name in ["sidebar", "detail"] { clear(name) }
            return
        }
        let windowTop = window.safeAreaInsets.top
        // The sidebar's span while it shows (read first: the detail's room is measured against it), and the panel's own
        // measured bounds (its `panel.frame` note, written while it stands and gone when it leaves).
        var sidebarSpan: ClosedRange<CGFloat>?
        let panelSpan = LayoutProbe.noted("panel.frame").flatMap(Self.span(ofRect:))
        for (column, name) in [(UISplitViewController.Column.primary, "sidebar"), (.secondary, "detail")] {
            guard let navigation = navigation(of: split.viewController(for: column)), let view = navigation.view,
                  view.window != nil, !view.isHidden else {
                clear(name)
                continue
            }
            // Each column's width as UIKit lays it, at the moment the report is written: the split on screen's own (the
            // Inbox's too), never a width another tab's split read during a push or before its tab was chosen. A
            // column laid out off the window (a hidden sidebar) keeps no bar, width or content note.
            let frame = view.convert(view.bounds, to: window)
            guard ProbeRules.columnShows(minX: frame.minX, maxX: frame.maxX, windowWidth: window.bounds.width) else {
                clear(name)
                continue
            }
            // The room between the sides (`ProbeRules.room`): the detail's span less what the visible sidebar and the
            // panel's measured bounds cover; the sidebar's own span is its room.
            let span = frame.minX...max(frame.minX, frame.maxX)
            // A pushed page's panel writes no frame note: while the panel stands, its width at the trailing edge.
            let panel = panelSpan ?? (name == "detail" ? ProbeRules.standingPanel(
                column: span, shown: LayoutProbe.noted("panel.shown") == "1",
                width: LayoutProbe.noted("panel.width").flatMap(Double.init).map { CGFloat($0) } ?? Desk.panel) : nil)
            let room = name == "detail" ? ProbeRules.room(column: span, sidebar: sidebarSpan, panel: panel) : span
            // The content is the chat's while a pane stands beside it (`chat.width`), else the room's.
            let chat = name == "detail" ? LayoutProbe.noted("chat.width").flatMap(Double.init).map { CGFloat($0) } : nil
            let reading = ProbeRules.contentRoom(room, chatBeside: chat)
            if name == "sidebar" { sidebarSpan = span }
            if name == "detail" {
                LayoutProbe.note("tabs.band", points(max(0, frame.minY + view.safeAreaInsets.top - windowTop)))
                LayoutProbe.note("detail.width", points(room.upperBound - room.lowerBound))
            } else {
                LayoutProbe.note("sidebar.width", points(frame.width))
            }
            let bar = navigation.navigationBar.convert(navigation.navigationBar.bounds, to: window)
            LayoutProbe.note("bar.bottom.\(name)", points(bar.maxY))
            if let top = navigation.topViewController?.view, let scroll = firstScroll(in: top, window: window, room: reading) {
                // Two values (pad_check.py --explain): the chrome clearance, judged against the bar or the lowest row of
                // chrome, and the first drawn row, which says what was drawn. Then the list's whole adjusted line.
                let visibleTop = scroll.convert(CGPoint(x: 0, y: scroll.bounds.minY), to: window).y
                LayoutProbe.note("content.top.\(name)", points(ProbeRules.clearance(visibleTop: visibleTop, safeTop: scroll.safeAreaInsets.top)))
                LayoutProbe.note("inset.top.\(name)", points(visibleTop + scroll.adjustedContentInset.top))
                if let row = firstRowTop(scroll, in: window) { LayoutProbe.note("row.top.\(name)", points(row)) } else { LayoutProbe.clear("row.top.\(name)") }
            } else {
                // Nothing scrolls in the column now (an empty detail): no first content, and none carried from before.
                for key in ["content.top", "inset.top", "row.top"] { LayoutProbe.clear("\(key).\(name)") }
            }
            // A search field in the column's bar (the Search tab's sidebar): its foot, scope bar included, and whether the
            // scope bar shows, so a first result under the field's edge is seen in the report.
            if let field = navigation.topViewController?.navigationItem.searchController?.searchBar, field.window != nil {
                LayoutProbe.note("search.bottom.\(name)", points(field.convert(field.bounds, to: window).maxY))
                LayoutProbe.note("search.scopes.\(name)", field.showsScopeBar ? "1" : "0")
            } else {
                LayoutProbe.clear("search.bottom.\(name)")
                LayoutProbe.clear("search.scopes.\(name)")
            }
        }
    }

    private static func clear(_ name: String) {
        for key in ProbeRules.columnKeys(name) { LayoutProbe.clear(key) }
        for key in ["inset.top", "row.top", "search.bottom", "search.scopes"] { LayoutProbe.clear("\(key).\(name)") }
    }

    private static func points(_ value: CGFloat) -> String { String(Int(value.rounded())) }

    /// A frame note ("x,y,width,height") as its horizontal span.
    private static func span(ofRect note: String) -> ClosedRange<CGFloat>? {
        let parts = note.split(separator: ",").compactMap { Double($0) }
        guard parts.count == 4, parts[2] > 0 else { return nil }
        return CGFloat(parts[0])...CGFloat(parts[0] + parts[2])
    }

    /// The top of the highest drawn row, in the window, unclamped; nil with none: a list's highest visible cell, or a
    /// plain scroll view's content origin (its content's own top: the hosting view inside spans more than the content).
    private static func firstRowTop(_ scroll: UIScrollView, in window: UIWindow) -> CGFloat? {
        let visibleTop = scroll.convert(CGPoint(x: 0, y: scroll.bounds.minY), to: window).y
        let rows: [UIView]
        if let collection = scroll as? UICollectionView {
            rows = collection.visibleCells
        } else if let table = scroll as? UITableView {
            rows = table.visibleCells
        } else {
            return scroll.contentSize.height > 0 ? scroll.convert(CGPoint.zero, to: window).y : nil
        }
        let shown = rows.filter { !$0.isHidden && $0.alpha > 0 && $0.bounds.height > 0 }
            .map { $0.convert($0.bounds, to: window) }
            .filter { $0.maxY > visibleTop }
        return shown.map(\.minY).min()
    }

    /// The split of the selected tab (Home's, Work's, Search's or the Inbox's own).
    private static func visibleSplit(in controller: UIViewController?) -> UISplitViewController? {
        guard let controller else { return nil }
        if let split = controller as? UISplitViewController, split.view.window != nil { return split }
        if let tabs = controller as? UITabBarController { return visibleSplit(in: tabs.selectedViewController) }
        for child in controller.children where child.view.window != nil {
            if let found = visibleSplit(in: child) { return found }
        }
        return nil
    }

    private static func navigation(of controller: UIViewController?) -> UINavigationController? {
        guard let controller else { return nil }
        if let navigation = controller as? UINavigationController { return navigation }
        for child in controller.children {
            if let found = navigation(of: child) { return found }
        }
        return nil
    }

    /// The first scroll view, breadth first, that holds rows up and down (`ProbeRules.holdsRows`: never a horizontal
    /// pager, however tall; the search goes on inside it), that is on screen in the window, and whose every ancestor
    /// up to the column's page is shown.
    /// The scroll view that holds the column's content: of every vertical scroll view (never a horizontal pager)
    /// that is on screen and whose ancestors up to the page are shown, the one that holds the most of the room
    /// (`ProbeRules.widest`): the transcript or the document, never a panel's or a reader's Comments column beside it.
    private static func firstScroll(in view: UIView, window: UIWindow, room: ClosedRange<CGFloat>) -> UIScrollView? {
        var queue: [UIView] = [view]
        var found: [(scroll: UIScrollView, span: ClosedRange<CGFloat>)] = []
        while !queue.isEmpty {
            let next = queue.removeFirst()
            // A hidden or clear view hides all it holds: nothing under it is searched.
            guard !next.isHidden, next.alpha > 0 else { continue }
            if let scroll = next as? UIScrollView,
               ProbeRules.holdsRows(contentSize: scroll.contentSize, bounds: scroll.bounds.size, paging: scroll.isPagingEnabled) {
                let frame = scroll.convert(scroll.bounds, to: window)
                if frame.intersects(window.bounds) { found.append((scroll, frame.minX...max(frame.minX, frame.maxX))) }
            }
            queue.append(contentsOf: next.subviews)
        }
        return ProbeRules.widest(found.map(\.span), in: room).map { found[$0].scroll }
    }
}

/// On RootView's root: the size classes from the environment, the window
/// through a UIKit view laid out with the root, the hinge on iOS 27.1.
struct LayoutProbeModifier: ViewModifier {
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.verticalSizeClass) private var vertical

    func body(content: Content) -> some View {
        let probed = content
            .background { LayoutProbeWindowView().allowsHitTesting(false).ignoresSafeArea() }
            .onChange(of: horizontal, initial: true) { LayoutProbe.sizeClasses(horizontal: horizontal, vertical: vertical) }
            .onChange(of: vertical) { LayoutProbe.sizeClasses(horizontal: horizontal, vertical: vertical) }
        if #available(iOS 27.1, *) {
            probed.onHingeChange { _, context in LayoutProbe.hinge(context.hinge) }
        } else {
            probed
        }
    }
}

/// Fills the root's frame so every change of the window lays it out again.
private struct LayoutProbeWindowView: UIViewRepresentable {
    func makeUIView(context: Context) -> ProbeView { ProbeView() }
    func updateUIView(_ view: ProbeView, context: Context) { view.report() }

    final class ProbeView: UIView {
        override func didMoveToWindow() {
            super.didMoveToWindow()
            report()
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            report()
        }

        override func safeAreaInsetsDidChange() {
            super.safeAreaInsetsDidChange()
            report()
        }

        func report() {
            guard let window else { return }
            LayoutProbe.window(window)
        }
    }
}
#endif
