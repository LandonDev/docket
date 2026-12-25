import Foundation

/// Servers' own refusal (docs/agents/servers.md "Errors"): on the wire it is one line, `servers/<code>: <words>`
/// (src/shared/servers/words.ts `serversErrorOf`), so a screen acts on the code and shows the words.
public struct ServersError: Error, Hashable, Sendable {
    public let code: String
    public let words: String

    public init(code: String, words: String) {
        self.code = code
        self.words = words
    }

    /// The line read back; nil for one that is not Servers' own.
    public init?(line: String) {
        guard let match = line.wholeMatch(of: /servers\/([a-z\-]{1,40}): ([\s\S]*)/) else { return nil }
        self.init(code: String(match.1), words: String(match.2))
    }

    /// What a thrown call says: Servers' own line, or nil.
    public static func of(_ error: any Error) -> ServersError? {
        if let own = error as? ServersError { return own }
        guard case .server(_, let message)? = error as? TransportError else { return nil }
        return ServersError(line: message)
    }

    public static let outOfReach = "The computer that keeps your servers is out of reach."

    /// A failed call in words for him.
    public static func line(_ error: any Error) -> String {
        if let own = of(error) { return own.words }
        switch error as? TransportError {
        case .notConnected?, .closed?: return outOfReach
        default: return ActionError.wrap(error).message
        }
    }
}
