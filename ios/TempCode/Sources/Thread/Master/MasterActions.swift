import SwiftUI
import TempCodeClient
import TempCodeContract

/// What the board asks of the thread screen. One reference the screen makes once and keeps in `@State`: the
/// board's inputs then compare equal through every pass of the screen, so SwiftUI skips the board. The screen
/// may set the closures again on any pass; nothing observes them.
@MainActor
final class MasterActions {
    /// The answer to what the master asked goes in its chat: the thread screen brings it forward.
    var reply: () -> Void = {}
    /// A notice opened the board at a row: the thread screen brings the board forward.
    var show: () -> Void = {}
    /// He began or ended selecting: the select foot takes the dock's place, so the thread screen puts the dock away.
    var selecting: (Bool) -> Void = { _ in }
    /// His own message in the account: the thread screen brings the chat forward at that row.
    var jump: (Int) -> Void = { _ in }
}

/// Where the dock starts, in global space. The thread screen writes it as the dock moves (a line wrap, the
/// keyboard) and the board samples it when it judges which rows he can read. No body reads it, so a wrap or a
/// keyboard frame re-runs nothing.
@MainActor
@Observable
final class DockEdge {
    @ObservationIgnored var top: CGFloat = 0 {
        didSet { if top != oldValue { moved?() } }
    }
    /// Told when the top moves: the board's feed, which then judges again what he can read (a dock measured
    /// after the rows were, or one that grew over a row). No view: nothing is drawn for the telling.
    @ObservationIgnored var moved: (() -> Void)?
}

/// One press of his on the board, as the row or the head he pressed says it. The board's own view answers it
/// (`MasterView.took`): it holds the sheets, the selection and the alerts a press may change.
enum BoardPress {
    // The head and the batch's menu.
    /// Retry, where no read of the batch answered.
    case retryBoard
    /// Show unseen: the row it lands on.
    case showUnseen(String)
    case add
    case adopt
    case select
    case pause
    case resume
    case archive(BoardActions.Which)
    case rules
    case askStatus

    // The Updates heading and the folds.
    case toggleLines
    case fold(MasterBoard.Fold)

    // A thread's row.
    /// A tick on or off while he selects, by the thread's id.
    case tick(String)
    /// End review and land: his words to the master for the thread of this batch key.
    case tell(batchKey: String, words: String)

    // The rows that are not threads.
    /// The answer goes in the master's chat.
    case reply
    /// Clear on an item the master raised (`batch.clearNeed`).
    case dismiss(NeedsYou)
    /// Clear on a thread's row: its own need and its subagents', on the row's own host (nil: the master's).
    /// `undo`: its menu's way back.
    case clear([NeedPress], environmentId: String?, undo: Bool = false)
    case limit(MasterBoard.LimitRow, MasterBoard.LimitRow.Press)
    case toggleStep(String)
    case stopStep(String)
    /// Run again, by the step's name.
    case runAgain(String)

    // The master's account.
    /// His own message: its row in the chat, or the chat alone from a host that names none.
    case jump(Int?)
    /// One of the master's updates: its time, and its row in the chat.
    case update(at: Int, seq: Int)
    /// Mark seen, up to the newest update known at the press.
    case markSeen(Int)
    case summarize
    case older(retry: Bool)
    case retryFeed

    // The select foot.
    /// Select all, or none: the threads that can take a tick.
    case selectAll([String])
    case endReviews
    case doneSelecting
    /// The threads still drawn: one that left the list leaves the selection.
    case prune([String])

    // The list's own.
    /// The wash on the row a notice opened has stood its time.
    case unmark
    /// The list has scrolled to the row it was asked to bring into view.
    case revealed
}

/// His presses on the board, as one reference its rows hold in place of closures. The board sets the two
/// closures again at each of its passes; a row compares the reference alone, so a pass that changes nothing a
/// row draws leaves the row as it is (docs/IOS-DESIGN.md "Master: the batch is the hero").
@MainActor
final class BoardPresses {
    private(set) var send: (BoardPress) -> Void = { _ in }
    /// Remove from queue, on the thread's own host, by its id. The board's own, not the row's: a refusal's alert
    /// stays on the board if the thread starts meanwhile and its row moves to another section.
    private(set) var onUnqueue: (EnvironmentClient, String) -> Void = { _, _ in }

    /// The board's answers, set again at each of its passes. A closure kept from an older pass would still
    /// reach the board's state; one from this pass also has what this pass read.
    func bind(send: @escaping (BoardPress) -> Void, onUnqueue: @escaping (EnvironmentClient, String) -> Void) {
        self.send = send
        self.onUnqueue = onUnqueue
    }
}
