import CoreGraphics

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

    /// The proof's `beside` note: the diff's pane, a file at the share beside its chat, or nothing beside.
    /// `diff` and `file` are written only once the pane is DRAWN, so the proof can wait for one before it shoots; a
    /// diff open but not yet drawn (the list still stepping away) is `pending`.
    public static func note(frame: ShellFrame, paneOpen: Bool, paneDrawn: Bool, hero: ThreadSegment?, mode: ThreadLayoutMode) -> String {
        guard frame.isDesk else { return "none" }
        if paneDrawn { return "diff" }
        if paneOpen { return "pending" }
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
    public struct Ledger: Equatable, Sendable {
        private var open: Set<String> = []

        public init() {}

        private static func key(owner: Int, environmentId: String, sessionId: String) -> String {
            "\(owner)|\(environmentId)|\(sessionId)"
        }

        public mutating func set(_ isOpen: Bool, owner: Int, environmentId: String, sessionId: String) {
            let key = Self.key(owner: owner, environmentId: environmentId, sessionId: sessionId)
            if isOpen { open.insert(key) } else { open.remove(key) }
        }

        public func isOpen(owner: Int, environmentId: String, sessionId: String) -> Bool {
            open.contains(Self.key(owner: owner, environmentId: environmentId, sessionId: sessionId))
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
