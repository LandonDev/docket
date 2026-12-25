import Foundation
import TempCodeContract

/// What the Servers screens say of a server, a key, a terminal and the service itself: the desktop's words
/// (src/renderer/src/surfaces/servers/said.ts, ServersPlace.tsx, AccessChoice.tsx).
public enum ServerSaid {
    /// The one thing that stands in the way of everything, over the list; nil while all is well.
    public static func notice(_ service: ServersServiceState?, linked: Bool) -> (words: String, waits: Bool)? {
        if !linked { return (ServersError.outOfReach, true) }
        guard let service else { return nil }
        switch service.state {
        case .away, .starting: return (service.why ?? "Servers is starting.", true)
        case .old: return (service.why ?? "Servers is running an older version.", false)
        case .ready where service.updateWaits: return ("An update waits until nothing is open.", false)
        case .absent, .ready, .unknown: return nil
        }
    }

    public static func access(_ server: ServerRow, groups: [ServerGroup]) -> ServerAccess {
        server.access ?? groups.first { $0.id == server.groupId }?.access ?? .ask
    }

    public static func access(_ access: ServerAccess) -> String {
        switch access {
        case .off: "Off"
        case .ask: "Ask"
        case .free: "Run freely"
        case .unknown(let word): word
        }
    }

    /// What it signs in with: a key's name, a password, or this computer's own SSH.
    public static func signsIn(_ server: ServerRow, keys: [ServerKey]) -> (value: String, detail: String?) {
        switch server.auth {
        case .key(let key):
            guard let held = keys.first(where: { $0.id == key.keyId }) else { return ("A key that is gone", nil) }
            return (held.name, facts(held))
        case .password: return ("Password", nil)
        case .openssh(let host): return ("SSH config", host.configHost)
        case .unknown: return ("Another way", nil)
        }
    }

    /// "Ed25519, made Nov 3, last used 2:41 PM".
    public static func facts(_ key: ServerKey, now: Date = .now, calendar: Calendar = .current) -> String {
        let kind = switch key.kind {
        case .ed25519: "Ed25519"
        case .rsa: "RSA"
        case .ecdsa: "ECDSA"
        case .unknown(let word): word
        }
        let born = "\(key.from == .imported ? "imported" : "made") \(day(key.createdAt, now: now, calendar: calendar))"
        let used = key.lastUsedAt.map { "last used \(TimeFormat.stamp($0, now: now, calendar: calendar))" } ?? "not used yet"
        return [kind, born, used].joined(separator: ", ")
    }

    private static func day(_ ms: Int, now: Date, calendar: Calendar) -> String {
        let date = Date(timeIntervalSince1970: Double(ms) / 1000)
        var style = Date.FormatStyle.dateTime.month(.abbreviated).day()
        if !calendar.isDate(date, equalTo: now, toGranularity: .year) { style = style.year() }
        style.locale = calendar.locale ?? .current
        style.timeZone = calendar.timeZone
        return date.formatted(style)
    }

    /// The servers it can sign in to by a lasting link, and those that may sign in to it, by name.
    public static func links(_ server: ServerRow, in state: ServersState) -> (out: [String], into: [String]) {
        func names(_ ids: [String]) -> [String] { ids.compactMap { id in state.servers.first { $0.id == id }?.name }.sorted() }
        let ready = state.pairs.filter { $0.state == .ready }
        return (names(ready.filter { $0.fromId == server.id }.map(\.toId)), names(ready.filter { $0.toId == server.id }.map(\.fromId)))
    }

    /// The servers a terminal may sign in to while it is open, with a key lent to it.
    public static func lent(_ terminal: ServerTerminal?, in state: ServersState) -> [ServerRow] {
        guard let terminal, terminal.state == .open else { return [] }
        return (terminal.lends ?? []).compactMap { id in state.servers.first { $0.id == id } }
    }

    /// "ssh deploy@db.example.com -p 2222": what signs in from a session with the key lent to it.
    public static func ssh(_ server: ServerRow) -> String { "ssh \(server.user)@\(server.host)\(server.port == 22 ? "" : " -p \(server.port)")" }

    /// "2 open terminals": what a Disconnect ends.
    public static func openTerminals(_ count: Int) -> String { "\(count) open terminal\(count == 1 ? "" : "s")" }

    /// The question before a connection with something open on it is let go.
    public static func disconnect(_ server: ServerRow, open: Int) -> (title: String, body: String) {
        ("Disconnect \(server.name)?", "\(openTerminals(open)) on it, and what runs there, will end.")
    }
}

/// The terminals open on a server, the newest first.
public enum ServerTerminalList {
    public static func open(on serverId: String, in state: ServersState) -> [ServerTerminal] {
        state.terminals.filter { $0.serverId == serverId && $0.state == .open }.sorted { $0.openedAt > $1.openedAt }
    }

    /// A thread as home's rows name it (`farThread`, src/shared/servers/peer.ts): by its own id where it runs on home,
    /// else with its computer's.
    public static func key(_ sessionId: String, on environmentId: String, home: String) -> String {
        environmentId == home ? sessionId : "\(environmentId):\(sessionId)"
    }

    /// The thread a row names, and the computer it runs on.
    public static func place(_ key: String, home: String) -> (environmentId: String, sessionId: String) {
        ShellPaths.split(key) ?? (home, key)
    }

    /// The open terminals of a thread, the newest first, each with whose it is.
    public static func of(_ work: ServerWork, on environmentId: String, home: String, in state: ServersState) -> [ServerWork.Terminal] {
        let threads = Dictionary(work.threads.map { (key($0.key, on: environmentId, home: home), $0.value) }, uniquingKeysWith: { first, _ in first })
        return state.terminals.filter { $0.state == .open }.sorted { $0.openedAt > $1.openedAt }.compactMap { terminal in
            guard let thread = terminal.sessionId, let title = threads[thread], let server = state.servers.first(where: { $0.id == terminal.serverId }) else { return nil }
            return .init(id: terminal.id, server: server.name, label: work.made[terminal.id] ?? title ?? terminal.title, his: his(terminal))
        }
    }

    /// He has the keyboard of a shell an agent opened, so the agent waits until he hands it back.
    private static func his(_ terminal: ServerTerminal) -> Bool {
        guard case .agent = terminal.openedBy, case .owner? = terminal.driver else { return false }
        return true
    }
}

/// Whose terminals on servers stand beside a thread (servers.md section 9): its own, and a master's batch threads'. Home
/// names a subagent's by its root, so which subagent opened one is read off the subagent's own row.
public struct ServerWork: Hashable, Sendable {
    /// Each thread that used a server, with its title; nil for the thread itself.
    public let threads: [String: String?]
    /// A terminal or a command, and the subagent that started it.
    public let made: [String: String]

    public struct Terminal: Identifiable, Hashable, Sendable {
        public let id: String
        public let server: String
        /// The subagent or batch thread it belongs to, else its own title.
        public let label: String
        public let his: Bool
    }

    @MainActor static func of(_ rootId: String, in store: SessionStore) -> ServerWork {
        let roots = store.sorted.filter { $0.id == rootId || ($0.masterId == rootId && $0.parentId == nil) }
        let threads = roots.filter { $0.servers?.isEmpty == false }.map { meta -> (String, String?) in (meta.id, meta.id == rootId ? nil : meta.title) }
        let made = threads.flatMap { root, _ in
            store.descendants(of: root).flatMap { kid in (kid.servers ?? []).flatMap { use in use.made.map { ($0, kid.title) } } }
        }
        return .init(threads: Dictionary(threads, uniquingKeysWith: { first, _ in first }), made: Dictionary(made, uniquingKeysWith: { first, _ in first }))
    }
}
