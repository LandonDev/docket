import Foundation

/// The category a notice shows under, from its own `tc`: the hosts name Approve and Deny themselves and send every
/// other thread's notice under `tc.thread`, with no buttons. What a question or a held act needs is in the payload
/// already, so the phone gives those two theirs, whichever version the host runs. Compiled into the notification
/// service extension, which has no other code of the app's; the ids are `PushCategories`' (a test holds them equal).
nonisolated enum NoticeCategory {
    static let question = "tc.question"
    static let held = "tc.held"

    /// The category to show it under; nil leaves the host's own.
    static func of(_ tc: [AnyHashable: Any]) -> String? {
        guard tc["event"] as? String == "needs_you" else { return nil }
        if tc["held"] != nil { return held }
        if tc["kind"] as? String == "question" { return question }
        return nil
    }

    /// Whether `new` says `old` is met: a thread that finished or failed after its prompt no longer asks, and one that
    /// says anything is no longer silent. A held act and a master's item wait on him whatever their thread does.
    static func met(_ old: [AnyHashable: Any], by new: [AnyHashable: Any]) -> Bool {
        guard let thread = new["threadId"] as? String, old["threadId"] as? String == thread,
              old["environmentId"] as? String == new["environmentId"] as? String,
              (old["ts"] as? NSNumber)?.doubleValue ?? 0 < (new["ts"] as? NSNumber)?.doubleValue ?? 0 else { return false }
        if old["event"] as? String == "stuck" { return new["event"] as? String != "stuck" }
        guard old["event"] as? String == "needs_you", old["kind"] as? String != "waiting" else { return false }
        return ["finished", "failed"].contains(new["event"] as? String) && new["kind"] as? String != "batch"
    }
}
