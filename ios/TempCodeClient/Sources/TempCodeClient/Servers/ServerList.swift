import Foundation
import TempCodeContract

/// The list of servers as it is drawn: groups in his order, what each row says, what a find keeps. The port of
/// src/renderer/src/surfaces/servers/rows.ts.
public enum ServerList {
    public struct Group: Identifiable, Hashable, Sendable {
        /// nil: the servers in no group.
        public let group: ServerGroup?
        public let servers: [ServerRow]

        public var id: String { group?.id ?? "none" }
        public var name: String { group?.name ?? "No group" }
    }

    public enum Mark: Hashable, Sendable {
        case open, connecting, needsYou
    }

    /// What stands in a row's mark slot, and the one word that matters more than its address.
    public struct RowState: Hashable, Sendable {
        public let mark: Mark?
        public let word: String?

        public init(mark: Mark? = nil, word: String? = nil) {
            self.mark = mark
            self.word = word
        }
    }

    /// The codes of a login that was refused or cannot be made: the server answers, and only he can mend it.
    static let signInCodes: Set<String> = ["wrong-login", "no-login", "key-locked", "key-elsewhere", "needs-openssh"]
    /// The server, or the way to it, does not answer.
    static let offlineCodes: Set<String> = ["unreachable", "timed-out", "dropped"]

    public static func rowState(_ live: ServerLive?, asks: Bool) -> RowState {
        let code = live?.state == .failed ? live?.error?.code ?? "unreachable" : nil
        if code == "host-key-changed" { return RowState(mark: .needsYou, word: "Key changed") }
        let word = code.map { signInCodes.contains($0) ? "Can't sign in" : offlineCodes.contains($0) ? "Offline" : "Failed" }
        if asks { return RowState(mark: .needsYou, word: word) }
        let mark: Mark? = switch live?.state {
        case .ready?: .open
        case .connecting?: .connecting
        default: nil
        }
        return RowState(mark: mark, word: word)
    }

    /// Every word he typed is somewhere in its name, its address, its login or its group.
    static func finds(_ server: ServerRow, group: String, query: String) -> Bool {
        let text = "\(server.name)\n\(server.host)\n\(server.user)@\(server.host):\(server.port)\n\(group)".lowercased()
        return query.lowercased().split(whereSeparator: \.isWhitespace).allSatisfy { text.contains($0) }
    }

    /// The groups in his order with their servers in theirs, then the ungrouped. An empty group stands, so it can take
    /// one; a find hides it.
    public static func groups(_ groups: [ServerGroup], servers: [ServerRow], find query: String = "") -> [Group] {
        let finding = !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let names = Dictionary(groups.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        var by: [String?: [ServerRow]] = [:]
        for server in servers {
            let id = server.groupId.flatMap { names[$0] == nil ? nil : $0 }
            if !finding || finds(server, group: id.flatMap { names[$0] } ?? "", query: query) { by[id, default: []].append(server) }
        }
        let inOrder = { (rows: [ServerRow]?) in (rows ?? []).sorted { $0.position < $1.position } }
        let all = groups.sorted { $0.position < $1.position }.map { Group(group: $0, servers: inOrder(by[$0.id])) }
            + [Group(group: nil, servers: inOrder(by[nil]))]
        return all.filter { !$0.servers.isEmpty || ($0.group != nil && !finding) }
    }

    /// `user@host`, with its port where it is not 22.
    public static func address(_ server: ServerRow) -> String {
        let host = server.host.contains(":") && !server.host.hasPrefix("[") ? "[\(server.host)]" : server.host
        return "\(server.user)@\(host)" + (server.port == 22 ? "" : ":\(server.port)")
    }
}
