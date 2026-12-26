import Foundation
import TempCodeContract

// A Needs you he cleared by hand (src/shared/needEnds.ts `needCleared`): the
// record is the host's (`SessionMeta.clearedNeed`), so a need he put away on
// one of his computers is away on every one. Clearing hides a need and never
// answers it: the question stays in its thread. The host drops the mark when
// the thread's status moves, so the next need shows again.

/// One thread's own need, as a press on Clear names it: the thread, and the status he saw it at.
public struct NeedPress: Hashable, Sendable {
    public let sessionId: String
    public let own: SessionStatus

    public init(sessionId: String, own: SessionStatus) {
        self.sessionId = sessionId
        self.own = own
    }

    /// As `session.clearNeed` takes it.
    public var item: Methods.SessionClearNeed.Params.Item { .init(sessionId: sessionId, own: own) }
}

public enum NeedCleared {
    /// His hand put this thread's own need away, and its status has not moved since.
    public static func own(_ meta: SessionMeta) -> Bool {
        meta.clearedNeed?.own.map { $0 == meta.status } ?? false
    }

    /// The control's words, on a row's cross and in its menu.
    public static let clearWords = "Clear Needs you"
    /// The way back, in the menu of a thread whose need he put away.
    public static let bringBackWords = "Bring back Needs you"
}

extension MastersPage {
    /// What he put away of a master's needs, read off the threads' own records (`SessionMeta.clearedNeed`), wherever
    /// this phone holds them. `metaOf` finds a thread by its host and id; `askersOf` its subagents that wait on him. A
    /// question counts as cleared only where the record here says so: the brief can lag the thread.
    public static func cleared(_ brief: MasterBrief, hostId: String, metaOf: (String, String) -> SessionMeta?, askersOf: (String, String) -> [SessionMeta]) -> HeldMaster.Cleared {
        func away(_ status: String, _ asks: Bool?, host: String, id: String) -> Bool {
            guard status == "waiting" || asks == true else { return false }
            if status == "waiting", metaOf(host, id).map(NeedCleared.own) != true { return false }
            guard asks == true else { return true }
            let askers = askersOf(host, id)
            return !askers.isEmpty && askers.allSatisfy(NeedCleared.own) && metaOf(host, id)?.serverAsks != true
        }
        var out = HeldMaster.Cleared()
        out.ask = away(brief.status, brief.asks, host: hostId, id: brief.id)
        out.failure = brief.failure != nil && metaOf(hostId, brief.id).map(NeedCleared.own) == true
        for thread in brief.threads where away(thread.status, thread.asks, host: thread.host, id: thread.id) {
            out.threads.insert("\(thread.host):\(thread.id)")
        }
        return out
    }
}
