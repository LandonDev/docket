import Foundation
import Observation
import TempCodeClient

/// A thread on a host, as the screens name what they show.
struct ThreadKey: Hashable {
    let environmentId: String
    let sessionId: String
}

/// A master's needs-you item a notice was tapped for: the master's board opens at its row once the batch that
/// holds it is read (`MasterView`), by the item's id, else by the notice's words. `board`: the notice was the
/// master's own post, so its board comes forward with no row named.
struct PendingNeed: Hashable {
    let thread: ThreadKey
    let id: String?
    let words: String?
    var board = false
}

/// Where a notification or Live Activity tap goes, and what is on screen
/// now. `RootView` consumes `pending` by replacing the Home stack with the
/// thread; `ThreadScreen` keeps `visible` current so a notification for the
/// thread on screen shows nothing extra.
@MainActor @Observable
final class NavigationRouter {
    var pending: Route?
    /// The needs-you item the last tapped notice named, until its master's board took it.
    private(set) var pendingNeed: PendingNeed?
    var visible: ThreadKey?
    /// The switcher's sheet is up (Shell/Switcher.swift).
    var switching = false
    // The tab can change under a LifeKit sheet. Only the uncovered thread is visible.
    var lifeSheets = LifeSheetVisibility()
    /// A sheet the last run had up, published once after the first frame of
    /// a cold launch; the view that owns it opens it and clears this.
    var restoredSheet: SheetMemory?
    /// The Home stack's list screens on screen now (Home, a workspace, a
    /// project), by id: while any is, the clients publish list changes with motion.
    var lists: Set<String> = []

    /// Open the thread and land on the card the push named; a master's needs-you item is kept for its board
    /// (`pendingNeed`). A held act's notice opens the item it names,
    /// where Send, Edit and Discard are (milestone 46); a notice of Work's opens its tell's target or the
    /// Digest (`PushTarget.route`).
    func open(_ target: PushTarget) {
        pending = target.route
        let thread = ThreadKey(environmentId: target.environmentId, sessionId: target.sessionId)
        pendingNeed = target.need.map { PendingNeed(thread: thread, id: $0.id, words: $0.words) }
            ?? (target.board ? PendingNeed(thread: thread, id: nil, words: nil, board: true) : nil)
        // A thread's request: its sheet over the Outbox, where he answers it (Outbox 2).
        if let request = target.request { OutboxRequestCenter.shared.open(environmentId: target.environmentId, id: request) }
    }

    /// The item waiting for this master's board, if the last tapped notice was of one.
    func need(for thread: ThreadKey) -> PendingNeed? {
        pendingNeed?.thread == thread ? pendingNeed : nil
    }

    /// The board read its batch and took the item (or found it gone).
    func took(_ need: PendingNeed) {
        if pendingNeed == need { pendingNeed = nil }
    }

    func isVisible(_ target: PushTarget) -> Bool {
        !target.work && visible == ThreadKey(environmentId: target.environmentId, sessionId: target.sessionId)
    }

    /// The Digest is on screen: a notice of Work's goes to the list alone.
    var digestShows: Bool { lists.contains(DigestScreen.listId) }
}
