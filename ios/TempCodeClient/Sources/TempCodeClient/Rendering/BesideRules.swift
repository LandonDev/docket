import CoreGraphics
import Foundation

// A thread beside its changes, in the iPad's desk (docs/IOS-DESIGN.md "iPad"): a diff opened from an edit row
// stands in a leading pane beside the chat instead of pushing over it, a file beside its chat takes the same
// share, and a board beside its chat draws a waiting card as one line. Pure values; ThreadScreen and DiffBeside
// (ios/TempCode/Sources/) read them. Outside the desk every answer is today's: the diff pushes, the columns are
// `ThreadPose.columns`, the card is the card.

/// Where an edit row's diff goes when he taps it.
public enum BesideOpen: Equatable, Sendable {
    /// In the pane beside the chat.
    case beside
    /// Pushed over the thread, as on the phone.
    case push
}

/// Where an open pane stands now that the window may have moved under it.
public enum BesidePlace: Equatable, Sendable {
    /// Beside the chat, in these columns (`hero` is the pane).
    case beside(TwoPaneColumns)
    /// Open but not drawn: the window has the room, the body not yet (the sidebar still stepping away for the wide
    /// route the pane opened, or his press brought the list back). It stands until the body has the room; no clock
    /// ever turns it into the push.
    case pending
    /// No room: the pane becomes the push of the same diff.
    case push
}

/// What a tap on an edit row does to the pane already open.
public enum BesideTap: Equatable, Sendable {
    /// The same diff: nothing moves, and the pane keeps its place.
    case keep
    /// Another diff: it takes the pane, fresh, so it never shows the first one's result.
    case replace
}

public enum BesideRules {

    /// The one action's answer for an edit row, the board's Changes and the panel's Changes: beside when the desk
    /// has room for two panes with the sidebar away (`ThreadPose.besideFits`), else the push of today.
    public static func open(frame: ShellFrame, window: CGFloat, panelShown: Bool) -> BesideOpen {
        ThreadPose.besideFits(frame: frame, window: window, panelShown: panelShown) ? .beside : .push
    }

    /// A tap while a pane is open: the same diff keeps it; any other replaces it.
    public static func tap<Key: Equatable>(_ tapped: Key, over open: Key?) -> BesideTap {
        open == tapped ? .keep : .replace
    }

    /// The columns the pane is drawn in now, from the body alone: the desk, a pane open, and a body on the two panes'
    /// line (`Desk.twoPane`), the same line `besideFits` asks of the window less its panel. The body is that window
    /// less whatever stands beside it, so a body that draws the pane always has a window that holds it: the drawing
    /// and `place` are one placement, and a shrink under the line stops the drawing in the pass the push starts.
    /// nil draws the thread as if no pane were open.
    public static func paneColumns(frame: ShellFrame, open: Bool, body: CGFloat, hairline: CGFloat) -> TwoPaneColumns? {
        guard frame.isDesk, open, body >= Desk.twoPane else { return nil }
        return ThreadPose.besideColumns(width: body, hairline: hairline)
    }

    /// Where an open pane stands, decided by the WINDOW (`ThreadPose.besideFits`), never by how soon the body widens:
    /// no room in the window (out of the desk, or a window less its panel under the two panes' line) is the push; a
    /// body that draws it (`paneColumns`) is beside; room in the window but not yet in the body is pending, for as long
    /// as that lasts. Only the window losing the room (a real shrink, a panel opened in a narrow desk, leaving the
    /// desk) pushes.
    public static func place(frame: ShellFrame, window: CGFloat, panelShown: Bool, body: CGFloat, hairline: CGFloat) -> BesidePlace {
        guard ThreadPose.besideFits(frame: frame, window: window, panelShown: panelShown) else { return .push }
        if let columns = paneColumns(frame: frame, open: true, body: body, hairline: hairline) { return .beside(columns) }
        return .pending
    }

    /// A FRESH open beside the chat (no pane stood before it) asks the list to step away, for that open alone: his
    /// press that brought the list back over this wide route (the route's `SidebarVisibility.Override`) is forgotten,
    /// so the wide route hides the list again. His saved toggle (`preference`) is never written, and another route's
    /// override is left alone. A later press brings the list back on purpose (the pane goes pending, its model kept);
    /// hiding the list again draws it.
    public static func stepAside(_ visibility: SidebarVisibility, route: String) -> SidebarVisibility {
        var visibility = visibility
        if visibility.override?.route == route { visibility.override = nil }
        return visibility
    }

    /// The same request in a narrow desk: a guest list docked in the standing panel's place goes back
    /// (`DeskSides.picked`), as a pick in the list sends it. Nothing is written.
    public static func stepAside(_ sides: DeskSides) -> DeskSides {
        var sides = sides
        sides.picked()
        return sides
    }

    /// The proof's launch hook (`TC_TEST_BESIDE`) holds this long for its thread's edits or item to arrive: time its
    /// target screen stands on screen (`HookClock`); past it the hook gives up and notes `none`.
    public static let hookLimit: TimeInterval = 30

    /// The launch hook's target: the thread the launch route opened (`launchThread`, recorded once by the root), its
    /// screen at the front of the selected tab's detail (no push over it, the tab's route naming it) and on screen. No
    /// other screen acts, another thread opened later included.
    public static func isLaunchTarget(performsLaunchAction: Bool, tabFocused: Bool, onScreen: Bool, pushedOver: Bool,
                                      routeThread: String?, launchThread: String?, thread: String) -> Bool {
        performsLaunchAction && tabFocused && onScreen && !pushedOver && routeThread == thread && launchThread == thread
    }

    /// The hook's clock, on the monotonic uptime the caller passes: only time its target stands on screen counts, so a
    /// thread hidden for a while is not spent by the wait; its deadline is `hookLimit` of shown time.
    public struct HookClock: Equatable, Sendable {
        public private(set) var spent: TimeInterval = 0
        public private(set) var shownSince: TimeInterval?

        public init() {}

        /// The target came on screen (`on`) or left it, at `now`.
        public mutating func shown(_ on: Bool, at now: TimeInterval) {
            if on {
                if shownSince == nil { shownSince = now }
            } else if let since = shownSince {
                spent += max(0, now - since)
                shownSince = nil
            }
        }

        public func elapsed(at now: TimeInterval) -> TimeInterval {
            spent + (shownSince.map { max(0, now - $0) } ?? 0)
        }

        public func expired(at now: TimeInterval) -> Bool {
            elapsed(at: now) > BesideRules.hookLimit
        }

        /// How long until the deadline while the target shows; nil while hidden (the clock stands still).
        public func remaining(at now: TimeInterval) -> TimeInterval? {
            shownSince == nil ? nil : max(0, BesideRules.hookLimit - elapsed(at: now))
        }
    }

    /// A diff pushed over its thread in the desk draws the thread's panel, as an agent's detail does: the page offers
    /// a panel (`DeskSides.offered`), so the side that stood beside the thread (the panel, upright) stays, the list does
    /// not come back, and nothing on the leading edge moves. Off the desk a pushed diff is master's page.
    public static func pushedDiffOffersPanel(frame: ShellFrame) -> Bool {
        frame.isDesk
    }

    /// The pushed diff's own Changes list: the files of the diff's source thread, with the active file kept in it even
    /// when the source lists none (its edits not loaded, or a board or Work thread whose panel offers no Changes), in
    /// the panel's order.
    public static func pushedFiles(_ files: [ThreadChanges.File], active: ThreadChanges.File) -> [ThreadChanges.File] {
        guard !files.contains(where: { $0.path == active.path }) else { return files }
        return (files + [active]).sorted { a, b in
            let la = a.path.lowercased(), lb = b.path.lowercased()
            return la == lb ? a.path < b.path : la < lb
        }
    }

    /// Who must hear a pane's registration move: the navigator it leaves and the one it joins, each once.
    public static func navigatorsToTell(leaving: ObjectIdentifier?, joining: ObjectIdentifier?) -> [ObjectIdentifier] {
        var tell: [ObjectIdentifier] = []
        if let leaving { tell.append(leaving) }
        if let joining, joining != leaving { tell.append(joining) }
        return tell
    }

    /// The Changes row a pushed diff marks chosen: its file in the panel's own spelling (`ThreadChanges.files`, relative
    /// to the thread's folder), so `a.swift`, `./a.swift` and `<root>/a.swift` are one row.
    public static func chosenFile(path: String, root: String?) -> String? {
        ThreadChanges.files([ThreadChanges.Edit(path: path, additions: 0, deletions: 0, seq: 0)], root: root).first?.path
    }

    /// The item a launch asks for (`TC_TEST_ITEM`, a kind's raw value or a part of a title), as `ItemPage` picks its own:
    /// the first of that kind, else the first whose title holds it; with nothing asked, the first item. nil while the
    /// asked item is not there yet, so a hook waits for it rather than taking another.
    public static func pickItem<Item>(_ items: [Item], want: String?, kind: (Item) -> String, title: (Item) -> String) -> Item? {
        guard let want, !want.isEmpty else { return items.first }
        return items.first { kind($0) == want } ?? items.first { title($0).localizedCaseInsensitiveContains(want) }
    }

    /// Where the chat's rows start and end in the detail's own space, for the proof's `measure.left`/`measure.right`
    /// (pad_check.py --explain): a chat page `chat` wide beginning `origin` points in (after a pane or a hero and its
    /// hairline), its rows `inset` in from each side of the page.
    public static func measureEdges(origin: CGFloat, chat: CGFloat, inset: CGFloat) -> (left: CGFloat, right: CGFloat) {
        (origin + inset, origin + chat - inset)
    }

    /// Where a page of the thread's body starts in the detail (the body starts at the detail's leading edge): in two
    /// panes the hero at 0 and each page after it past the hero, its gap and the chat pages before it; a lone page a
    /// pane stands beside, past the pane and its hairline; any other page (the pager's, a lone chat) at 0.
    public static func pageOrigin(index: Int, twoPane: Bool, lone: Bool, paneDrawn: Bool, columns: TwoPaneColumns) -> CGFloat {
        if twoPane { return index == 0 ? 0 : columns.hero + columns.gap + CGFloat(index - 1) * columns.chat }
        return lone && paneDrawn ? columns.hero + columns.gap : 0
    }

    /// Whether the thread's body is the pager's tree (`ThreadScreen.posed`): a kind that pages somewhere, and on an
    /// iPad a Work chat whether or not an item is open, so a host push that opens its first item or closes its last
    /// (with a diff beside it, say) never moves the transcript to another subtree. Off the iPad it is today's rule.
    public static func paged(kindSegments: Int, work: Bool, pad: Bool) -> Bool {
        kindSegments > 1 || (pad && work)
    }

    /// One ask of the chat to bring a row into view (a board's line): its row and a number that grows with every ask,
    /// so each tap is its own landing, the same row again included, and only the newest landing runs.
    public struct ChatLanding: Equatable, Sendable {
        public let seq: Int
        public let ask: Int

        public init(seq: Int, ask: Int) {
            self.seq = seq
            self.ask = ask
        }

        /// The ask after `last` for `seq`.
        public static func next(after last: ChatLanding?, seq: Int) -> ChatLanding {
            ChatLanding(seq: seq, ask: (last?.ask ?? 0) + 1)
        }
    }

    /// Where a diff's column goes back to when a second view draws the same model (the push a pane became): the
    /// place the first one left, or nil at the top, where a new column opens anyway.
    public static func restoreY(_ y: CGFloat) -> CGFloat? {
        y > 1 ? y : nil
    }

    /// The body's mode with a pane drawn: a pager's segments stand as two panes so the pane can lie over the hero
    /// beside the chat (the pager's ids hold, as through a fold); a lone chat stays one segment and gains the pane.
    public static func mode(_ mode: ThreadLayoutMode, paneDrawn: Bool) -> ThreadLayoutMode {
        paneDrawn && mode == .pager ? .twoPane : mode
    }

    /// The body's columns: the pane's when one is drawn; in the desk, a file beside its chat (the Item hero in two
    /// panes) takes the desktop's share (`besideColumns`, the body less a 420 pt chat); anything else, and every
    /// width outside the desk, the columns of today with the Duo's band.
    public static func columns(frame: ShellFrame, hero: ThreadSegment?, mode: ThreadLayoutMode, pane: TwoPaneColumns?,
                               width: CGFloat, hairline: CGFloat, division: CGRect?, fit: CGFloat?) -> TwoPaneColumns {
        if let pane { return pane }
        if frame.isDesk, mode == .twoPane, hero == .item, let share = ThreadPose.besideColumns(width: width, hairline: hairline) {
            return share
        }
        return ThreadPose.columns(width: width, hairline: hairline, division: division, fit: fit)
    }

    /// The proof's `beside` note, terminal once decided: `diff` (the diff's pane drawn beside the chat), `file` (the
    /// file beside its chat at the share), `pushed` (the open diff pushed: the window had no room), `none` (nothing
    /// beside: none asked, a file the size pages, or the launch hook gave up); `pending` only while undecided (the
    /// launch hook still waiting, or a pane open and not yet drawn). The pushed screen notes `pushed` itself while it
    /// shows (`besidePushedNote`); this rule says so too while the thread screen still does.
    public static func note(frame: ShellFrame, hookWaiting: Bool = false, pushed: Bool = false, paneOpen: Bool, paneDrawn: Bool,
                            hero: ThreadSegment?, mode: ThreadLayoutMode) -> String {
        guard frame.isDesk else { return "none" }
        if paneDrawn { return "diff" }
        if pushed { return "pushed" }
        if paneOpen || hookWaiting { return "pending" }
        return mode == .twoPane && hero == .item ? "file" : "none"
    }

    /// A card the chat shows (an approval, a question) is one line on the board that brings the chat to it: only
    /// where the board and its chat stand in two panes in the desk. In the pager, the split and on the Duo the
    /// board draws the card as now.
    public static func cardIsLine(frame: ShellFrame, mode: ThreadLayoutMode) -> Bool {
        frame.isDesk && mode == .twoPane
    }

    /// Which open panes make a route wide (`ShellNavigator.beside`): each thread screen with a pane open says so for
    /// its own navigator while it is on screen, and takes it back as it leaves.
    /// Each screen (`holder`) says only for itself: two screens of one thread in one navigator (a stack the launch
    /// restored and the route it opened, a thread pushed over itself) never undo each other, so a screen leaving
    /// cannot take back the pane another still shows.
    public struct Ledger: Equatable, Sendable {
        private struct Key: Hashable, Sendable {
            let owner: ObjectIdentifier
            let environmentId: String
            let sessionId: String
        }

        private var open: [Key: Set<ObjectIdentifier>] = [:]

        public init() {}

        /// `owner` is the navigator, `holder` the screen's own pane state: identities, never hashes.
        public mutating func set(_ isOpen: Bool, owner: ObjectIdentifier, environmentId: String, sessionId: String, holder: ObjectIdentifier) {
            let key = Key(owner: owner, environmentId: environmentId, sessionId: sessionId)
            var holders = open[key] ?? []
            if isOpen { holders.insert(holder) } else { holders.remove(holder) }
            open[key] = holders.isEmpty ? nil : holders
        }

        public func isOpen(owner: ObjectIdentifier, environmentId: String, sessionId: String) -> Bool {
            open[Key(owner: owner, environmentId: environmentId, sessionId: sessionId)] != nil
        }
    }
}

/// The open diff of a thread screen and where it stands: in the pane beside the chat or pushed over the thread, with
/// ONE model (`DiffLoad` in the app) for as long as it is open, so its hunk, its place and a load under way survive the
/// pane turning into the push. `Diff` is the diff's value (`EditPush`), `Model` the object both presentations draw.
public struct BesideSlot<Diff: Hashable, Model: AnyObject> {
    public enum Where: Hashable, Sendable {
        case pane
        case push
    }

    /// The open diff: what it is, its one model, where it stands. Hashed by the diff, the model's identity and the
    /// place, so a push destination bound to it sees a new value whenever any of them changes.
    public struct Open: Hashable, Identifiable {
        public let diff: Diff
        public let model: Model
        public fileprivate(set) var at: Where

        public var id: Self { self }

        public static func == (a: Open, b: Open) -> Bool {
            a.diff == b.diff && a.model === b.model && a.at == b.at
        }

        public func hash(into hasher: inout Hasher) {
            hasher.combine(diff)
            hasher.combine(ObjectIdentifier(model))
            hasher.combine(at)
        }
    }

    public private(set) var open: Open?

    public init() {}

    /// The diff in the pane; nil when none stands there.
    public var pane: Diff? { open?.at == .pane ? open?.diff : nil }
    /// The open diff while it is pushed.
    public var pushed: Open? { open?.at == .push ? open : nil }

    /// A tap on an edit row with the one action's answer. The diff already open keeps its model and goes where the
    /// answer says; another diff gets a model of its own (`make`).
    public mutating func tap(_ diff: Diff, answer: BesideOpen, make: () -> Model) {
        let at: Where = answer == .beside ? .pane : .push
        if let current = open, current.diff == diff {
            open?.at = at
            return
        }
        open = Open(diff: diff, model: make(), at: at)
    }

    /// A pick in the pushed diff's own panel: the open diff is replaced in the push, at every width, never moved to a
    /// pane (which would pop the page under him); the same diff keeps its model, its place and its hunk.
    public mutating func replacePush(_ diff: Diff, make: () -> Model) {
        if let current = open, current.diff == diff {
            open?.at = .push
            return
        }
        open = Open(diff: diff, model: make(), at: .push)
    }

    /// The pane's close: the open diff ends. A pushed one is left to its Back.
    public mutating func close() {
        if open?.at == .pane { open = nil }
    }

    /// The window no longer holds the pane: the same diff, the same model, pushed.
    public mutating func toPush() {
        if open?.at == .pane { open?.at = .push }
    }

    /// The push was popped (Back, a swipe): the open diff ends.
    public mutating func popped() {
        if open?.at == .push { open = nil }
    }
}
