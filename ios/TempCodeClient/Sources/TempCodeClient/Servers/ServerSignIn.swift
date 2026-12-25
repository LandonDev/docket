import Foundation
import TempCodeContract

/// A sign-in that waits for him (docs/agents/servers.md "13. OpenSSH fallback and import"), in the words of the
/// desktop's card (surfaces/servers/SignInCard.tsx, `signInWords`): a touch of a security key, or something he types,
/// until its time is up. A touch is given where the key is plugged in, never here, so the phone names that computer.
public struct ServerSignIn: Identifiable, Hashable, Sendable {
    /// The question's own id: another one is another card.
    public let id: String
    public let serverId: String
    public let title: String
    /// Where the key is, or the server's own question, which is shown and never trusted.
    public let detail: String?
    /// What its field takes; nil where nothing can be typed here.
    public let field: String?
    /// When it gives up, in home's milliseconds.
    public let until: Int

    /// `computer`: the name of the one a server is reached from; nil stands for home.
    init?(_ live: ServerLive, servers: [ServerRow], computer: (String?) -> String) {
        guard let ask = live.asks else { return nil }
        let server = servers.first { $0.id == live.serverId }
        let on = server?.name ?? "a server"
        let place = computer(server?.reachFrom)
        id = ask.id
        serverId = live.serverId
        until = ask.until
        switch ask.kind {
        case .touch: (title, detail, field) = ("Touch your security key to sign in to \(on)", "Touch it at \(place), where it is plugged in.", nil)
        case .pin: (title, detail, field) = ("PIN of your security key, to sign in to \(on)", "The key is plugged into \(place).", "PIN")
        case .passphrase: (title, detail, field) = ("Passphrase\(ask.what.isEmpty ? "" : " for \(ask.what)"), to sign in to \(on)", nil, "Passphrase")
        case .password: (title, detail, field) = ("Password to sign in to \(on)", nil, "Password")
        case .code: (title, detail, field) = ("\(on) asks before it lets you in", ask.what.isEmpty ? nil : ask.what, "Answer")
        // a kind a newer host names: never guessed
        case .unknown: (title, detail, field) = ("Signing in to \(on) needs you", "Answer it in Docket on \(place).", nil)
        }
    }

    public static func of(_ state: ServersState, computer: (String?) -> String) -> [ServerSignIn] {
        state.live.compactMap { ServerSignIn($0, servers: state.servers, computer: computer) }
    }

    /// Whole seconds left, never below none.
    public func left(_ now: Date) -> Int { max(0, Int((Double(until) / 1000 - now.timeIntervalSince1970).rounded(.up))) }
}

extension ServersStore {
    /// His answer; nil is no. One that was answered elsewhere, or whose time was up, counts as answered.
    public func answer(_ ask: ServerSignIn, _ typed: String?) async throws {
        do {
            _ = try await call(Methods.ServersSignInAnswer.self, .init(serverId: ask.serverId, ask: ask.id, secret: typed))
        } catch let error as ServersError where error.code == "not-found" {}
    }
}
