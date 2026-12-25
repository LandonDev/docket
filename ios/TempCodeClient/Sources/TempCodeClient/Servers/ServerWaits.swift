import Foundation
import TempCodeContract

/// An agent's act on a server that waits for his press (docs/agents/servers.md "An act that waits"), in the words of
/// the desktop's card (surfaces/servers/WaitCard.tsx).
public struct ServerWaitWords: Hashable, Sendable {
    /// What a press on the card sends.
    public enum Answer: Hashable, Sendable {
        case once, thread, deny
    }

    public let title: String
    /// What would run, whole, with what would not show named.
    public let exactly: [OddText.Piece]
    /// One line under the words when something in them would not show.
    public let note: String?
    /// The allowing presses, the first the prominent one; empty where a password is typed instead.
    public let allows: [Answer]

    public init(_ wait: ServerWait, servers: [ServerRow]) {
        let names = wait.serverIds.map { id in servers.first { $0.id == id }?.name ?? "a removed server" }
        title = switch wait.act {
        case .owner: "Only you can allow this"
        case .secret: wait.of?.at == .key ? "A passphrase to type" : "A password to type"
        default: "\(Self.verb(wait.act)) \(Self.listed(names))"
        }
        exactly = OddText.pieces(wait.exactly, typed: wait.act == .type)
        note = OddText.hides(exactly) ? "Characters that would not show, or could be read as others, are named." : nil
        allows = switch wait.act {
        case .owner: [.once]
        case .secret: []
        default: [.once, .thread]
        }
    }

    public func label(_ answer: Answer) -> String {
        switch answer {
        case .once: allows.contains(.thread) ? "Allow once" : "Allow"
        case .thread: "Allow for this thread"
        case .deny: "Deny"
        }
    }

    /// src/shared/servers/words.ts `ACT_VERB`.
    static func verb(_ act: ServerAct) -> String {
        switch act {
        case .look: "Look at"
        case .run: "Run on"
        case .type: "Type on"
        case .read: "Read from"
        case .write: "Change files on"
        case .transfer: "Copy with"
        case .key: "Install a key on"
        case .link: "Link"
        case .web: "Open a web app on"
        case .owner: "Your decision"
        case .secret: "Type it in Docket"
        // an act a newer host names: said as it is, never guessed
        case .unknown(let name): "Allow \(name) on"
        }
    }

    static func listed(_ names: [String]) -> String {
        names.count < 2 ? names.first ?? "" : names.dropLast().joined(separator: ", ") + " and " + names[names.count - 1]
    }
}

public enum ServerWaits {
    /// A session's own id: a thread of another computer than home is written `<environment>:<id>`.
    public static func threadId(_ sessionId: String) -> String {
        sessionId.firstIndex(of: ":").map { String(sessionId[sessionId.index(after: $0)...]) } ?? sessionId
    }

    /// The computer a session runs on; nil for one of home's own.
    public static func environment(_ sessionId: String) -> String? {
        sessionId.firstIndex(of: ":").map { String(sessionId[..<$0]) }
    }

    /// A thread's waits, the oldest first: the longest wait is answered first, and a new one moves none.
    public static func of(_ threadId: String, in waits: [ServerWait]) -> [ServerWait] {
        waits.filter { self.threadId($0.sessionId) == threadId }.sorted { $0.askedAt < $1.askedAt }
    }
}
