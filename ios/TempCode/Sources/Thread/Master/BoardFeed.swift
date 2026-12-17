import SwiftUI
import TempCodeClient
import TempCodeContract

/// One master's account on this phone, for the app's run (docs/IOS-DESIGN.md
/// "Master: the batch is the hero", "What he has seen"; the desktop's
/// master/useTimeline.ts and master/feedSeen.ts): the timeline's pages, the
/// visit that holds the seen and unseen split still, which folds he opened,
/// and the dwell that says an update was before him. Kept outside the view,
/// so the chat and back, or another thread and back inside a minute, is one
/// visit with one split.
///
/// The host keeps the mark (`batch.seen`); this decides when the phone moves
/// it. An update is seen once its own row (the head, for the newest) has
/// been readable on screen for a second and a half during a visit, with his
/// touch on the app inside the last twenty seconds (`TouchClock`). Nothing
/// else marks one: an app brought forward, a notice, a board behind a sheet
/// or part way through a swipe, and an update folded behind "N more" mark
/// nothing, and a row that sat on screen with nobody at the glass starts its
/// dwell over at his next touch.
@MainActor @Observable
final class BoardFeed {
    let reader: BoardTimelineReader
    let visit: SeenVisit
    /// "N more" is open.
    var more = false
    /// "Earlier updates" (or "Seen updates") is open.
    var earlier = false
    /// He asked for the thread lines. Kept across visits, as he left it.
    var lines = false
    private(set) var updates: Bool
    /// His own messages are listed in Updates ("You …"). His choice for this board, kept on the device across
    /// launches; not on the wire.
    private(set) var messages: Bool
    /// A menu of the board is open over its rows: nothing under it is before him until it is gone.
    private(set) var menuOpen = false
    /// Mark seen is out: the press is busy until the host answers.
    private(set) var marking = false
    /// The Working rows whose task list he opened in place, by row key: kept while the app runs, as his folds are.
    private(set) var openTasks: Set<String> = []
    /// Why his last press on Summarize came to nothing, until the board has said it.
    private(set) var summarizeFailure: String?
    /// How he ordered Working (`MasterBoard.WorkingSort`): this device's choice for this master, kept.
    private(set) var sort: MasterBoard.WorkingSort
    /// Working's order as drawn (`MasterBoard.workingOrder`), held still until a moved time has settled.
    private(set) var order: [String]?
    /// The sort the held order was taken under. Under another (his press, the board's first draw) the order
    /// wanted is drawn at once.
    @ObservationIgnored private var orderOf: MasterBoard.WorkingSort?
    /// When a change that has just arrived may move (`BoardLive`).
    @ObservationIgnored private var motion = BoardLive()
    /// The list's rows as last drawn, each in its section: what an arrival is measured against.
    @ObservationIgnored private var drawn: [BoardLive.Place]?
    /// The update the head last drew, by its time.
    @ObservationIgnored private var headDrawn: Int?
    /// The displaced updates still owed their entrance in Updates.
    @ObservationIgnored private var risers = Set<Int>()
    /// The reach (host open, board on screen) the timeline was last read under.
    @ObservationIgnored private var timelineReach: String?
    /// His finger is on the list.
    @ObservationIgnored private var fingerOn = false
    /// The rule under the unseen updates can be read on screen.
    private(set) var ruleShown = false

    @ObservationIgnored private let client: EnvironmentClient
    @ObservationIgnored private let masterId: String
    /// What of his unseen updates can be read now, in the head and the list, and each one's dwell.
    @ObservationIgnored private var sight = SeenSight()
    /// Where each unseen update's row is on screen, by its time; none for a row the list has not drawn.
    @ObservationIgnored private var frames: [Int: CGRect] = [:]
    /// The list's window on screen.
    @ObservationIgnored private var window = CGRect.zero
    /// The dock under the board, which the thread screen keeps the top of (`DockEdge`); nil where none lies
    /// under it (the chat beside the board on an iPad), and once that screen has gone. Read when a row is
    /// judged, never by a body: the dock moves at every line wrap and every frame of the keyboard, and no row
    /// of the board is drawn from where it stands.
    @ObservationIgnored private weak var dock: DockEdge?
    /// The rows that can be read in that window, as last judged.
    @ObservationIgnored private var reads = Set<Int>()
    /// Where the rule is on screen, as the view that draws it now says (`SeenRules.RuleSight`).
    @ObservationIgnored private var ruleSight = SeenRules.RuleSight()
    /// The unseen update the head shows, once its sentence is drawn.
    @ObservationIgnored private var headAt: Int?
    /// The head is the list's first row (a large text size), and where it is on screen; pinned over the list, it
    /// is before him whenever the board is.
    @ObservationIgnored private var headInList = false
    @ObservationIgnored private var headRect: CGRect?
    /// The update the head was last judged to show where it can be read.
    @ObservationIgnored private var headRead: Int?
    /// How much of the list's top the Updates heading covers while it stays there: its own height as drawn (it
    /// grows with the text size), the desktop's 32 pt until it is measured.
    @ObservationIgnored private var cover = MasterLayout.stickyHeading
    /// When his last touch was heard here: a touch after still hands starts every dwell over.
    @ObservationIgnored private var stirredAt = 0
    @ObservationIgnored private var visiting = false
    @ObservationIgnored private var may = true
    @ObservationIgnored private var touches: UUID?
    @ObservationIgnored private var dueTask: Task<Void, Never>?
    /// The judging owed to a dock that moved.
    @ObservationIgnored private var dockTask: Task<Void, Never>?
    @ObservationIgnored private var stillTask: Task<Void, Never>?

    private static var nowMs: Int { Int(Date.now.timeIntervalSince1970 * 1000) }
    /// Rows that end their dwell together are told in one request.
    private static let settleMs = 50

    init(client: EnvironmentClient, masterId: String) {
        let reader = BoardTimelineReader()
        self.client = client
        self.masterId = masterId
        self.reader = reader
        sort = UserDefaults.standard.string(forKey: Self.sortKey(client, masterId)).flatMap(MasterBoard.WorkingSort.init(rawValue:)) ?? .board
        updates = !UserDefaults.standard.bool(forKey: Self.noUpdatesKey(client, masterId))
        let showMessages = !UserDefaults.standard.bool(forKey: Self.noMessagesKey(client, masterId))
        messages = showMessages
        reader.messages = showMessages
        visit = SeenVisit(deps: .init(
            host: { [weak client] in client?.board(masterId)?.seen },
            mark: { [weak client] at, also in
                guard let client else { throw CancellationError() }
                let answer = try await client.markSeen(masterId, at: at, also: also)
                // The newest mark the client holds: a push that passed this answer on the wire is never undone by it.
                return client.board(masterId)?.seen ?? answer
            },
            updates: { [weak client] in
                // The head shows an update the moment it is posted, ahead of any read: it counts once a read asked
                // after it has answered.
                let head = client?.board(masterId)?.status.flatMap { $0.line.isEmpty ? nil : $0.at }
                return BoardAccount.updateTimes(reader.pages.entries, headAt: head.flatMap { $0 <= reader.confirmedThrough ? $0 : nil })
            },
            whole: { reader.reaches($0) },
            now: { Self.nowMs }
        ))
        // The timeline's debt to the motion gate is paid by a read asked after it, whoever ran that read.
        reader.onCaughtUp = { [weak self] in self?.motion.caught(.timeline, now: Self.nowMs) }
    }

    /// He touched the app inside the active window.
    private var active: Bool { Self.nowMs - TouchClock.shared.lastMs <= SeenRules.activeMs }

    /// The mark the board draws from: the visit's, held still while he reads.
    var seen: FeedSeen? { visit.drawn }

    // MARK: the visit

    /// The board's rows are before him (`on`: drawn, the app in front, the page at rest, nothing over them), or
    /// stopped being so. True when a new visit began: its folds are closed again, so a long absence is never a wall.
    @discardableResult
    func attend(_ on: Bool) -> Bool {
        guard on != visiting else { return false }
        visiting = on
        guard on else {
            motion.closed()
            risers.removeAll()
            dueTask?.cancel()
            stillTask?.cancel()
            if let touches { TouchClock.shared.stop(touches) }
            touches = nil
            // However the rows left him (a page pushed, the keyboard up, the app in the back): a look of a dwell
            // or more that ends with his hands on the screen is told, as on the desktop. `at` and `also` do not move.
            visit.attend(false, active: active)
            sight.visit(false, now: Self.nowMs)
            return false
        }
        motion.opened(now: Self.nowMs)
        let fresh = visit.attend(true)
        if fresh {
            more = false
            earlier = false
        }
        touches = TouchClock.shared.observe { [weak self] in self?.stirred() }
        stirredAt = TouchClock.shared.lastMs
        sight.visit(true, now: Self.nowMs)
        armDue()
        reader.drawFrom(visit.drawn?.at)
        armStill()
        return fresh
    }

    /// Whether his key may move the mark (it may not while the host is out of reach, or for a key that only reads).
    /// A visit that began without it starts telling once it can.
    func allow(_ may: Bool) {
        guard may != self.may else { return }
        self.may = may
        visit.allow(may)
        if may, visiting { restart() }
    }

    /// The host's mark moved or first arrived.
    func hostMoved() {
        visit.hostMoved()
        if visiting { reader.drawFrom(visit.drawn?.at) }
    }

    /// His touch on the app during a visit.
    private func stirred() {
        guard visiting else { return }
        let now = Self.nowMs
        let was = now - stirredAt <= SeenRules.activeMs
        stirredAt = now
        // After still hands every row's dwell starts over: what was on screen with nobody at it was not read.
        if was { armDue() } else { restart() }
        armStill()
    }

    /// Every update that can be read starts its dwell now.
    private func restart() {
        sight.restart(now: Self.nowMs)
        armDue()
    }

    /// Where an unseen update's row is on screen now; nil once the list no longer draws it. Judged against the
    /// list's window here, with every other row, whenever a row or the window moves: a row drawn before the window
    /// was known, or one that never moved while others scrolled, is judged all the same.
    func rowFrame(_ at: Int, _ frame: CGRect?) {
        guard frames[at] != frame else { return }
        frames[at] = frame
        judge()
    }

    /// The list's window on screen.
    func listWindow(_ rect: CGRect) {
        guard rect != window else { return }
        window = rect
        judge()
    }

    /// The dock that lies under this board's list, as the screen that draws both says; nil for none. The feed
    /// asks to be told when its top moves: a dock first measured after the rows were, or one that grew over a
    /// row, changes what he can read though no row moved.
    func under(_ edge: DockEdge?) {
        guard edge !== dock else { return }
        dock?.moved = nil
        dock = edge
        edge?.moved = { [weak self] in self?.dockMoved() }
        judge()
    }

    /// The dock's top moved. One judging for however many moves a turn of the main actor holds (the keyboard
    /// moves it at every frame).
    private func dockMoved() {
        guard dockTask == nil else { return }
        dockTask = Task { [weak self] in
            await Task.yield()
            guard let self else { return }
            self.dockTask = nil
            self.judge()
        }
    }

    /// Where the list stops being readable, in the same screen coordinates as the list: the dock's top as it
    /// stands now, or the list's own foot with no dock under it.
    private var foot: CGFloat { min(window.maxY, dock?.top ?? .greatestFiniteMagnitude) }

    /// Where the rule under the unseen updates is on screen, as the rule's view `view` says; nil as that view goes. A
    /// view that goes after its successor has reported takes nothing away.
    func ruleFrame(_ view: Int, _ frame: CGRect?) {
        guard ruleSight.report(view, frame) else { return }
        judge()
    }

    /// The head shows the unseen update of time `at` with its sentence drawn; nil when it shows none he has not seen.
    func headReadable(_ at: Int?) {
        guard at != headAt else { return }
        headAt = at
        judge()
    }

    /// The head is the list's first row (a large text size) or pinned over the list. The text size alone says which.
    func headInList(_ inList: Bool) {
        guard inList != headInList else { return }
        headInList = inList
        judge()
    }

    /// Where the head is on screen as the list's first row; nil while the list does not draw it. The row alone
    /// says this, and it changes nothing of which place the head is in.
    func headFrame(_ frame: CGRect?) {
        guard frame != headRect else { return }
        headRect = frame
        judge()
    }

    /// The Updates heading's height as drawn: what it covers of the list's top while it stays there.
    func heading(_ height: CGFloat) {
        guard height > 0, height != cover else { return }
        cover = height
        judge()
    }

    /// `covered`: the points of the window's top a heading stands over. An update's row and the rule sit under
    /// the Updates heading; the head, as the list's first row, has no heading over it.
    private func canRead(_ frame: CGRect, covered: CGFloat) -> Bool {
        SeenRules.readable(top: frame.minY, bottom: frame.maxY, windowTop: window.minY, windowBottom: foot, covered: covered)
    }

    /// What can be read now, told to the sight: rows that came into the window start their dwell, rows that left
    /// stop, and the head's update the same. The dock's top is sampled here (`foot`): asked whenever a row, the
    /// list's window or a heading moves, and again as a dwell ends (`armDue`), so a dock that grew over a row
    /// since takes the row out before it can count as read.
    private func judge() {
        let now = Self.nowMs
        let foot = self.foot
        let seen = Set(frames.filter { canRead($0.value, covered: cover) }.keys)
        for at in reads.subtracting(seen) { sight.row(at, false, now: now) }
        let came = seen.subtracting(reads)
        for at in came { sight.row(at, true, now: now) }
        reads = seen
        let head = headAt.flatMap { !headInList || (headRect.map { canRead($0, covered: 0) } ?? false) ? $0 : nil }
        let headMoved = head != headRead
        if headMoved {
            headRead = head
            sight.head(head, now: now)
        }
        // The rule counts as shown while its words are in the pane's visible area (`SeenRules.visible`), not by the
        // dwell's four fifths: its presses at the pane's foot do not hide it.
        let rule = ruleSight.frame.map { SeenRules.visible(top: $0.minY, bottom: $0.maxY, windowTop: window.minY, windowBottom: foot, covered: cover) } ?? false
        if rule != ruleShown { ruleShown = rule }
        #if DEBUG
        // The proof reads what the rule was judged against (R3-S6 on the iPad).
        LayoutProbe.note("board.ruleSight", ruleSight.frame.map { "rule \(Int($0.minY))-\(Int($0.maxY)) window \(Int(window.minY))-\(Int(window.maxY)) foot \(Int(foot)) cover \(Int(cover)) shown \(rule)" } ?? "no rule")
        #endif
        // A new dwell began: one wake at its end. A scroll that changes nothing readable arms nothing.
        if !came.isEmpty || headMoved { armDue() }
    }

    /// A page arrived, or the head's update was confirmed: the mark may reach further now.
    func pagesMoved() {
        if visiting { visit.advance() }
    }

    /// One wake at the next row's dwell end; the rows read are told to the host together.
    private func armDue() {
        dueTask?.cancel()
        guard visiting, may, let wait = sight.next(now: Self.nowMs) else { return }
        dueTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(wait + Self.settleMs))
            guard let self, !Task.isCancelled, self.visiting else { return }
            // Nobody at the glass: the rows wait, and his next touch starts each over (`stirred`).
            guard self.active else { return }
            // The dock is where it is now, not where it was when the row came into view.
            self.judge()
            let read = self.sight.due(now: Self.nowMs, active: true)
            for at in read { self.visit.shown(at) }
            if !read.isEmpty { self.visit.advance() }
            self.armDue()
        }
    }

    /// His hands still for the active window: the look is told as of then, not as of whenever the board leaves.
    /// Only after a real touch: a board nobody touched tells the host nothing (`SeenRules.stillIn`).
    private func armStill() {
        stillTask?.cancel()
        guard visiting, let wait = SeenRules.stillIn(lastTouch: TouchClock.shared.lastMs, now: Self.nowMs) else { return }
        stillTask = Task { [weak self] in
            var left = wait
            // By his latest touch: a touch since the wait began moves it on, and a late waker still tells.
            while left > 0 {
                try? await Task.sleep(for: .milliseconds(left))
                guard let self, !Task.isCancelled, self.visiting else { return }
                left = SeenRules.stillLeft(lastTouch: TouchClock.shared.lastMs, now: Self.nowMs)
            }
            guard let self, !Task.isCancelled, self.visiting else { return }
            self.visit.looked()
        }
    }

    // MARK: his presses

    /// He pressed an update to go to that moment: it has been before him by his own act, and counts as seen.
    func see(_ at: Int) {
        visit.see(at)
    }

    // MARK: motion

    /// Whether a change that has just arrived may move: it is no act of his, the board has stood a moment, and he
    /// has been looking. Asked at the moment the change is drawn, and it reads nothing a view is drawn again for.
    func live() -> Bool {
        !fingerOn && motion.live(now: Self.nowMs, touchedAt: TouchClock.shared.lastMs)
    }

    /// Whether the list's rows may travel for the change to `places`: a live change with something drawn before
    /// it, and no more than three new rows (a page read comes in still).
    func travels(to places: [BoardLive.Place]) -> Bool {
        live() && BoardLive.arrival(old: drawn, new: places)
    }

    /// The list drew these rows.
    func drew(_ places: [BoardLive.Place]) { drawn = places }
    /// The rows as last drawn, for the board to tell which change section (`BoardLive.crossers`).
    var drawnPlaces: [BoardLive.Place]? { drawn }

    /// The updates whose rows join Updates on the head's own entrance in this draw: the one the head held as a
    /// newer one arrives while he looks, and any displaced earlier whose row the timeline had not handed over yet
    /// (two posts in quick succession). None while the gate is shut: a row that first shows because he opened a
    /// fold comes in still. Read in the body: it writes nothing.
    func rising(headAt: Int?) -> Set<Int> {
        guard live() else { return [] }
        guard let headAt, let old = headDrawn, headAt > old else { return risers }
        return risers.union([old])
    }

    /// The head drew this update. The one it held before, displaced while he looked, stays owed its entrance
    /// only while the timeline does not hold its row yet (`held`: the updates it holds); one it holds was drawn,
    /// or folded away, in this same pass.
    func headDrew(_ at: Int?, held: Set<Int>) {
        if let at, let old = headDrawn, at > old, !held.contains(old), live() { risers.insert(old) }
        headDrawn = at
    }

    /// The timeline holds these updates now: an entrance owed to one of them is spent, drawn or not.
    func rose(_ held: Set<Int>) {
        if !risers.isDisjoint(with: held) { risers.subtract(held) }
    }

    /// The board's read is owed again (its host back in reach, the board back in front), and has answered.
    func boardOwed() { motion.owe(.board) }
    func boardRead() {
        motion.caught(.board, now: Self.nowMs)
        // A visit begun on the mark held from before draws from the host's answer now, and holds it.
        visit.read()
        if visiting { reader.drawFrom(visit.drawn?.at) }
    }
    /// The timeline is read under `reach`: owed again when the reach changed, never because the batch moved.
    /// The debt is paid by the reader itself, when a read asked after it answers (`onCaughtUp`), whoever ran it.
    func timelineOwed(reach: String) {
        guard reach != timelineReach else { return }
        timelineReach = reach
        motion.owe(.timeline)
        reader.owe()
    }

    /// A request of his own is out (a row's verb, Dismiss, older pages): what its answer changes is his act,
    /// however late it comes, and nothing moves for it.
    func asking() { motion.asked() }
    func answered() { motion.answered(now: Self.nowMs) }
    /// The app came to the front: what arrives now is catching up.
    func cameForward() { motion.shown(now: Self.nowMs) }
    /// The list scrolled, by his hand (`finger`: it is on the list) or the board's own.
    func scrolled(finger: Bool) {
        fingerOn = finger
        motion.input(now: Self.nowMs)
    }

    /// A menu of the board opened over its rows, or closed. A row it covers cannot be read, though the list's
    /// geometry says it is in view and the press that opened it counted as a touch: the visit rests while it is
    /// up. Told by the menu's own presenter (`MenuPress`), so it holds however the menu was opened: a finger,
    /// VoiceOver's double tap elsewhere, a key.
    func menu(_ open: Bool) {
        if menuOpen != open { menuOpen = open }
    }

    /// His press on a row's tally: its task list opens in place, or closes.
    func toggleTasks(_ key: String) {
        if openTasks.contains(key) { openTasks.remove(key) } else { openTasks.insert(key) }
    }

    // MARK: Updates

    private static func noUpdatesKey(_ client: EnvironmentClient, _ masterId: String) -> String {
        "board.noUpdates.\(client.environment.id).\(masterId)"
    }

    func toggleUpdates() {
        updates.toggle()
        UserDefaults.standard.set(!updates, forKey: Self.noUpdatesKey(client, masterId))
    }

    private static func noMessagesKey(_ client: EnvironmentClient, _ masterId: String) -> String {
        "board.noMessages.\(client.environment.id).\(masterId)"
    }

    /// The Updates menu's one row: list his own messages, or leave them out.
    func toggleMessages() {
        messages.toggle()
        reader.messages = messages
        UserDefaults.standard.set(!messages, forKey: Self.noMessagesKey(client, masterId))
    }

    // MARK: Working by finish

    private static func sortKey(_ client: EnvironmentClient, _ masterId: String) -> String {
        "board.workingSort.\(client.environment.id).\(masterId)"
    }

    /// His press on one of Working's two words: "Done by" (soonest first, latest first, the board's own order) or
    /// "Done" (most done first, least done first, the board's own). A press on the other word starts that
    /// word's sort.
    func cycleSort(_ by: MasterBoard.WorkingSort.By = .finish) {
        sort = sort.next(by)
        UserDefaults.standard.set(sort.rawValue, forKey: Self.sortKey(client, masterId))
    }

    /// Whether the held order belongs to the sort in use; false after his press and on a first draw.
    var orderSettled: Bool { orderOf == sort }

    /// The order Working is drawn in: the held one, or `wanted` at once where none was taken under this sort.
    func held(_ wanted: [String]?) -> [String]? {
        orderSettled ? order : wanted
    }

    /// Take `wanted` as the order drawn.
    func settle(_ wanted: [String]?) {
        if order != wanted { order = wanted }
        orderOf = sort
    }

    /// Mark seen: everything up to the newest update known at the press. The split goes with the host's answer; a
    /// refusal is thrown and leaves it.
    func markSeen(_ newest: Int) async throws {
        guard !marking else { return }
        marking = true
        // What the answer changes is his own act, however late it comes: nothing moves for it.
        motion.asked()
        defer {
            marking = false
            motion.answered(now: Self.nowMs)
        }
        try await visit.markSeen(newest)
        reader.drawFrom(visit.drawn?.at)
        #if DEBUG
        // The proof reads what held Summarize's receipt when Mark seen took the last unseen update (R3-S4).
        LayoutProbe.note("board.markSeen", "asking \(reader.summary?.asking != nil) ordering \(reader.ordering) unconfirmed \(reader.unconfirmed)")
        #endif
    }

    /// Summarize: his order to the master to sum its past updates up in one (`BoardTimelineReader.summarize`).
    /// Nothing on the board moves for the press itself: the summary arrives as any update of the master's does.
    /// A press that comes to nothing is kept in `summarizeFailure` until the board has said it: the host's
    /// refusal in its own words (the master is stopped, paused or waiting on a question; nothing to sum up), or
    /// that the master wrote nothing in the time the host gives it, which is known minutes after the press and
    /// perhaps with the board off screen.
    func summarize() {
        Task {
            do {
                if try await reader.summarize(client, masterId: masterId) == false { summarizeFailure = BoardAccount.summarizeLateWords }
            } catch is Unconfirmed {
                summarizeFailure = OrderReceipts.summaryUnconfirmed
            } catch {
                summarizeFailure = ActionError.wrap(error).message
            }
        }
    }

    /// The board has said why his press on Summarize came to nothing.
    func saidSummarizeFailure() { summarizeFailure = nil }

    /// Show thread lines, or hide them. Turned on while every line is behind a fold, it opens the fold that holds
    /// the newest one too, so a press always shows something.
    func toggleLines(_ input: BoardAccount.Input) {
        lines.toggle()
        guard lines else { return }
        switch BoardAccount.linesWant(input, moveWords: BoardFeed.moveWords) {
        case .more?: more = true
        case .earlier?: earlier = true
        case nil: break
        }
    }

    /// A moved time as a thread line says it, on this phone's clock.
    static func moveWords(_ e: TimelineEntry, _ now: Int) -> String {
        let text = e.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return EtaWords.etaMoveWords(eta: e.eta ?? e.at, was: e.was, why: e.why, text: text.isEmpty ? nil : text, cause: e.cause, now: now)
    }
}

/// Every master's feed, by its host and id, for the app's run.
@MainActor
enum BoardFeeds {
    private static var feeds: [String: BoardFeed] = [:]

    static func of(_ client: EnvironmentClient, _ masterId: String) -> BoardFeed {
        let key = "\(client.environment.id):\(masterId)"
        if let kept = feeds[key] { return kept }
        let feed = BoardFeed(client: client, masterId: masterId)
        feeds[key] = feed
        return feed
    }
}
