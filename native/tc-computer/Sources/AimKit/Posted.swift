import Foundation

/// An event a program posted, not his hand (§32.4): the aim takes nothing from one. A thread with computer use posts
/// ⌘ ⌘, clicks, words and Return; were they heard, it could aim, mark, write in the sheet and send as him. An event
/// from the keyboard or the mouse carries no source process; one a program posts carries its process id, and
/// `tc-computer`'s Input marks its own besides. A proof opts in with `--accept-posted`, which Docket passes only in a
/// build that is not packaged and only when the harness asks.
public enum Posted {
    /// Input's mark in `eventSourceUserData` ("tccp", `TC_EVENT_MARK`); AimRulesTests holds the two equal.
    public static let inputMark: Int64 = 0x7463_6370

    public static func isPosted(sourcePid: Int64, userData: Int64) -> Bool {
        sourcePid != 0 || userData == inputMark
    }

    /// Whether the aim hears an event: his own always, a program's only under a proof's opt-in.
    public static func heard(sourcePid: Int64, userData: Int64, acceptPosted: Bool) -> Bool {
        acceptPosted || !isPosted(sourcePid: sourcePid, userData: userData)
    }

    /// The same for a watched event whose source may be unreadable: an event with no source to read (an `NSEvent`
    /// with no `cgEvent`) is never taken for his.
    public static func heard(source: (pid: Int64, userData: Int64)?, acceptPosted: Bool) -> Bool {
        guard let source else { return acceptPosted }
        return heard(sourcePid: source.pid, userData: source.userData, acceptPosted: acceptPosted)
    }
}
