import Foundation
import Synchronization
import Testing
import TempCodeContract
@testable import TempCodeClient

/// Home, scripted: each ask waits for the test's answer.
@MainActor
private final class Home: SubscriptionWire {
    nonisolated var isOpen: Bool { true }
    private(set) var asked: [(method: String, params: Data)] = []
    var answers: [String: Result<Data, any Error>] = [:]
    /// An ask of this method waits until it is let go.
    var holds: CheckedContinuation<Void, Never>?
    var holding = false

    @MainActor func request<M: ContractMethod>(_ method: M.Type, _ params: M.Params) async throws -> M.Output {
        asked.append((M.name, try JSONEncoder().encode(params)))
        if holding, M.name == "servers.state" { await withCheckedContinuation { holds = $0 } }
        let data = try (answers[M.name] ?? .success(Data("null".utf8))).get()
        return try JSONDecoder().decode(M.Output.self, from: data)
    }

    func answer(_ state: ServersState) { answers["servers.state"] = .success(try! JSONEncoder().encode(state)) }
}

enum ServersSamples {
    static func state(rev: Int = 1, servers: [ServerRow] = [], groups: [ServerGroup] = [], waits: [ServerWait] = [], terminals: [ServerTerminal] = [], pairs: [ServerPair] = []) -> ServersState {
        ServersState(rev: rev, service: .init(state: .ready, why: nil, build: nil, updateWaits: false, startedAt: nil), groups: groups, servers: servers, live: [], keys: [], hostKeys: [], pairs: pairs, terminals: terminals, runs: [], waits: waits, passes: [], transfers: [], web: [])
    }
    static func server(_ id: String, _ name: String, host: String = "10.0.0.1", port: Int = 22, group: String? = nil, position: Int = 0) -> ServerRow {
        ServerRow(id: id, name: name, host: host, port: port, user: "root", auth: .password(.init()), hasPassword: true, groupId: group, access: nil, reachFrom: nil, via: nil, startIn: nil, facts: nil, position: position, createdBy: .service(.init()), createdAt: 1, updatedAt: 1)
    }
    static func terminal(_ id: String, on server: String = "a", title: String = "bash", session: String? = nil, state: ServerTerminal.State = .open, driver: TerminalDriver? = nil, lends: [String]? = nil) -> ServerTerminal {
        ServerTerminal(id: id, serverId: server, title: title, sessionId: session, cols: 80, rows: 24, driver: driver, viewers: 1, state: state, ended: nil, tmux: false, lends: lends, openedBy: .service(.init()), openedAt: 1)
    }
    static func wait(_ id: String, _ act: ServerAct = .run, on: [String] = ["a"], exactly: String = "uptime", thread: String = "t1", of: ServerWait.Of? = nil, at: Int = 1) -> ServerWait {
        ServerWait(id: id, act: act, serverIds: on, exactly: exactly, sessionId: thread, of: of, askedAt: at)
    }
}

@MainActor @Suite struct ServersStoreTests {
    private func settle(_ until: () -> Bool) async {
        for _ in 0..<400 where !until() { try? await Task.sleep(for: .milliseconds(5)) }
    }

    @Test func `asks once while watched, then follows the pushes, and asks again after one it missed`() async {
        let home = Home()
        home.answer(ServersSamples.state(rev: 4))
        let store = ServersStore(wire: home)
        store.apply(.init(rev: 9, change: .init()))
        #expect(home.asked.isEmpty, "nothing is asked before a screen watches")
        let watch = Task { await store.watch() }
        await settle { store.state != nil }
        #expect(store.state?.rev == 4)
        store.apply(.init(rev: 5, change: .init(servers: [ServersSamples.server("a", "web-1")])))
        #expect(store.state?.servers.map(\.name) == ["web-1"])
        store.apply(.init(rev: 5, change: .init(servers: [])))
        #expect(store.state?.servers.count == 1, "a push heard twice changes nothing")
        home.answer(ServersSamples.state(rev: 8))
        store.apply(.init(rev: 7, change: .init()))
        await settle { store.state?.rev == 8 }
        #expect(store.state?.rev == 8)
        watch.cancel()
    }

    @Test func `pushes that overtake the answer are laid over it in order`() async {
        let home = Home()
        home.holding = true
        home.answer(ServersSamples.state(rev: 4))
        let store = ServersStore(wire: home)
        let watch = Task { await store.watch() }
        await settle { home.holds != nil }
        store.apply(.init(rev: 4, change: .init(waits: [ServersSamples.wait("old")])))
        store.apply(.init(rev: 5, change: .init(waits: [ServersSamples.wait("w1")])))
        home.holds?.resume()
        await settle { store.state != nil }
        #expect(store.state?.rev == 5)
        #expect(store.state?.waits.map(\.id) == ["w1"])
        watch.cancel()
    }

    @Test func `a refusal is said, and the rows it has stay while the link is down`() async {
        let home = Home()
        home.answers["servers.state"] = .failure(TransportError.server(method: "servers.state", message: "servers/service-away: Servers is not answering."))
        let store = ServersStore(wire: home)
        let watch = Task { await store.watch() }
        await settle { store.refused != nil }
        #expect(store.refused == "Servers is not answering.")
        home.answer(ServersSamples.state(rev: 2))
        await store.again()
        #expect(store.refused == nil)
        store.disconnected()
        #expect(!store.linked)
        #expect(store.state?.rev == 2)
        watch.cancel()
    }

    @Test func `an answer names the thread only when he allows it, and one answered elsewhere is no error`() async throws {
        let home = Home()
        let store = ServersStore(wire: home)
        try await store.decide("w1", .once)
        try await store.decide("w1", .thread)
        try await store.decide("w1", .deny)
        let sent = try home.asked.map { try JSONDecoder().decode(JSONValue.self, from: $0.params) }
        #expect(sent == [
            .object(["waitId": .string("w1"), "allow": .bool(true)]),
            .object(["waitId": .string("w1"), "allow": .bool(true), "thread": .bool(true)]),
            .object(["waitId": .string("w1"), "allow": .bool(false)])
        ])
        home.answers["servers.waits.decide"] = .failure(TransportError.server(method: "servers.waits.decide", message: "servers/not-found: There is no such wait here now."))
        try await store.decide("w1", .once)
        home.answers["servers.waits.decide"] = .failure(TransportError.server(method: "servers.waits.decide", message: "servers/his-press: Only the owner can do this."))
        await #expect(throws: ServersError(code: "his-press", words: "Only the owner can do this.")) { try await store.decide("w1", .once) }
    }
}

@Suite struct ServerWaitTests {
    private let servers = [ServersSamples.server("a", "web-1"), ServersSamples.server("b", "db")]

    @Test func `the card's words are the desktop's`() {
        let run = ServerWaitWords(ServersSamples.wait("w", on: ["a", "b"]), servers: servers)
        #expect(run.title == "Run on web-1 and db")
        #expect(run.allows.map(run.label) == ["Allow once", "Allow for this thread"])
        #expect(ServerWaitWords(ServersSamples.wait("w", .write, on: ["gone"]), servers: servers).title == "Change files on a removed server")
        let odd = ServerWaitWords(ServersSamples.wait("w", exactly: "s\u{443}stemctl"), servers: servers)
        #expect(odd.note != nil)
        #expect(run.note == nil)
    }

    @Test func `his one-time yes has no Allow for this thread, and a password no Allow at all`() {
        let owner = ServerWaitWords(ServersSamples.wait("w", .owner, on: []), servers: servers)
        #expect(owner.title == "Only you can allow this")
        #expect(owner.allows == [.once])
        #expect(owner.label(.once) == "Allow")
        let secret = ServerWaitWords(ServersSamples.wait("w", .secret, on: [], of: .init(at: .server, id: "a")), servers: servers)
        #expect(secret.title == "A password to type")
        #expect(secret.allows.isEmpty)
        #expect(ServerWaitWords(ServersSamples.wait("w", .secret, on: [], of: .init(at: .key, id: "k")), servers: servers).title == "A passphrase to type")
    }

    @Test func `a thread's waits are its own, the oldest first, wherever it runs`() {
        let waits = [ServersSamples.wait("2", thread: "env_mac:t1", at: 5), ServersSamples.wait("1", thread: "t1", at: 2), ServersSamples.wait("x", thread: "t2")]
        #expect(ServerWaits.of("t1", in: waits).map(\.id) == ["1", "2"])
        #expect(ServerWaits.environment("env_mac:t1") == "env_mac")
        #expect(ServerWaits.environment("t1") == nil)
    }

    /// The samples and their pieces are src/shared/servers/oddText.ts's own answers.
    @Test func `what would not show is named as the desktop names it`() throws {
        let samples = try JSONDecoder().decode([JSONValue].self, from: Data(#"""
        [
        ["uptime",false,[["uptime",null]]],
        ["s\u0443stemctl stop",false,[["s",null],["\u0443","\u0443 U+0443"],["stemctl stop",null]]],
        ["echo \u202etxt.exe",false,[["echo ",null],["\u202e","Right-to-left override"],["txt.exe",null]]],
        ["a\tb\r\nc",false,[["a\tb",null],["\r","Return"],["\nc",null]]],
        ["ls -la\r",true,[["ls -la",null],["\r","Enter"]]],
        ["\u0003\u001b[A",true,[["\u0003","Ctrl+C"],["\u001b","Escape"],["[A",null]]],
        ["\u041f\u0440\u0438\u0432\u0435\u0442 \u043c\u0438\u0440",false,[["\u041f\u0440\u0438\u0432\u0435\u0442 \u043c\u0438\u0440",null]]],
        ["a\u200bb\u00a0c",false,[["a",null],["\u200b","Zero-width space"],["b",null],["\u00a0","No-break space"],["c",null]]],
        ["caf\u00e9 e\u0301",false,[["caf\u00e9 e\u0301",null]]],
        ["x\udb40\udd01y\ufe0f",false,[["x",null],["\udb40\udd01","U+E0101"],["y",null],["\ufe0f","U+FE0F"]]],
        ["a\r\nb\tc",true,[["a",null],["\r","Enter"],["b",null],["\t","Tab"],["c",null]]],
        ["na\u00efve\u65e5\u672c",false,[["na\u00efve",null],["\u65e5","\u65e5 U+65E5"],["\u672c","\u672c U+672C"]]]
        ]
        """#.utf8))
        for case .array(let sample) in samples {
            guard case .string(let text) = sample[0], case .bool(let typed) = sample[1], case .array(let want) = sample[2] else {
                Issue.record("a sample of another shape")
                continue
            }
            let got = OddText.pieces(text, typed: typed).map { JSONValue.array([.string($0.text), $0.odd.map(JSONValue.string) ?? .null]) }
            #expect(got == want, "\(text.debugDescription)")
        }
    }
}

@Suite struct ServerListTests {
    @Test func `groups stand in his order, the ungrouped last, and a find keeps the rows every word is in`() {
        let groups = [ServerGroup(id: "g2", name: "Staging", access: nil, position: 2), ServerGroup(id: "g1", name: "Production", access: nil, position: 1)]
        let servers = [ServersSamples.server("b", "db", host: "db.example.com", group: "g1", position: 2), ServersSamples.server("a", "web-1", port: 2222, group: "g1", position: 1), ServersSamples.server("c", "pi", group: "gone")]
        let all = ServerList.groups(groups, servers: servers)
        #expect(all.map(\.name) == ["Production", "Staging", "No group"])
        #expect(all.map { $0.servers.map(\.id) } == [["a", "b"], [], ["c"]])
        #expect(ServerList.groups(groups, servers: servers, find: "prod EXAMPLE").map { $0.servers.map(\.id) } == [["b"]])
        #expect(ServerList.groups(groups, servers: servers, find: "root@10.0.0.1:2222").flatMap(\.servers).map(\.id) == ["a"])
        #expect(ServerList.groups(groups, servers: servers, find: "nothing").isEmpty)
        #expect(ServerList.groups([], servers: []).isEmpty)
        #expect(ServerList.address(servers[1]) == "root@10.0.0.1:2222")
        #expect(ServerList.address(ServersSamples.server("d", "six", host: "::1")) == "root@[::1]")
    }

    @Test func `a row says what stands in the way, in place of its address`() {
        func live(_ state: ServerLive.State, _ code: String? = nil) -> ServerLive { ServerLive(serverId: "a", state: state, error: code.map { .init(code: $0, words: "") }, latencyMs: nil, since: 1) }
        #expect(ServerList.rowState(nil, asks: false) == .init(mark: nil, word: nil))
        #expect(ServerList.rowState(live(.ready), asks: false) == .init(mark: .open, word: nil))
        #expect(ServerList.rowState(live(.connecting), asks: false) == .init(mark: .connecting, word: nil))
        #expect(ServerList.rowState(live(.failed, "wrong-login"), asks: false) == .init(mark: nil, word: "Can't sign in"))
        #expect(ServerList.rowState(live(.failed), asks: true) == .init(mark: .needsYou, word: "Offline"))
        #expect(ServerList.rowState(live(.failed, "disk-full"), asks: false) == .init(mark: nil, word: "Failed"))
        #expect(ServerList.rowState(live(.failed, "host-key-changed"), asks: false) == .init(mark: .needsYou, word: "Key changed"))
    }

    @Test func `a sign-in names what it wants, and a touch the computer it is given at`() {
        let far = ServerRow(id: "b", name: "db-1", host: "10.0.0.2", port: 22, user: "root", auth: .openssh(.init(configHost: "db")), hasPassword: false, groupId: nil, access: nil, reachFrom: "env_mac", via: nil, startIn: nil, facts: nil, position: 0, createdBy: .service(.init()), createdAt: 1, updatedAt: 1)
        func ask(_ kind: ServerLive.Asks.Kind, _ what: String = "", on: String = "a") -> ServerSignIn? {
            let live = ServerLive(serverId: on, state: .connecting, error: nil, latencyMs: nil, since: 1, asks: .init(id: "q", kind: kind, what: what, until: 61_000))
            return ServerSignIn(live, servers: [ServersSamples.server("a", "web-1"), far]) { $0 == "env_mac" ? "MacBook" : "Studio" }
        }
        #expect(ask(.touch, on: "b")?.title == "Touch your security key to sign in to db-1")
        #expect(ask(.touch, on: "b")?.detail == "Touch it at MacBook, where it is plugged in.")
        #expect(ask(.touch)?.detail == "Touch it at Studio, where it is plugged in." && ask(.touch)?.field == nil)
        #expect(ask(.pin, on: "b")?.detail == "The key is plugged into MacBook." && ask(.pin)?.field == "PIN")
        #expect(ask(.passphrase, "id_ed25519")?.title == "Passphrase for id_ed25519, to sign in to web-1")
        #expect(ask(.passphrase)?.title == "Passphrase, to sign in to web-1")
        #expect(ask(.code, "Verification code:")?.detail == "Verification code:")
        #expect(ask(.unknown("face"))?.detail == "Answer it in Docket on Studio." && ask(.unknown("face"))?.field == nil)
        #expect(ask(.touch)?.left(Date(timeIntervalSince1970: 1.5)) == 60)
        #expect(ask(.touch)?.left(Date(timeIntervalSince1970: 99)) == 0)
        #expect(ServerSignIn.of(ServersSamples.state()) { _ in "" }.isEmpty)
    }

    @Test func `a server's links are named both ways, and a lent key only while its terminal is open`() {
        func pair(_ from: String, _ to: String, _ state: ServerPair.State = .ready) -> ServerPair {
            ServerPair(id: from + to, fromId: from, toId: to, alias: to, host: "10.0.0.1", port: 22, onlyFrom: nil, command: nil, fingerprint: nil, state: state, error: nil, checkedAt: nil, createdBy: .service(.init()), createdAt: 1)
        }
        let servers = [ServersSamples.server("a", "web-1"), ServersSamples.server("b", "db-1", port: 2222), ServersSamples.server("c", "backup")]
        let state = ServersSamples.state(servers: servers, pairs: [pair("a", "b"), pair("a", "c"), pair("c", "a"), pair("b", "a", .making)])
        #expect(ServerSaid.links(servers[0], in: state).out == ["backup", "db-1"])
        #expect(ServerSaid.links(servers[0], in: state).into == ["backup"], "one still being made lets nobody in")
        #expect(ServerSaid.lent(ServersSamples.terminal("t", lends: ["b", "gone"]), in: state).map(\.name) == ["db-1"])
        #expect(ServerSaid.lent(ServersSamples.terminal("t", state: .ended, lends: ["b"]), in: state).isEmpty)
        #expect(ServerSaid.ssh(servers[1]) == "ssh root@10.0.0.1 -p 2222")
    }

    @Test func `Servers' own refusal reads as its code and its words`() {
        #expect(ServersError(line: "servers/no-file: That file is not there.") == ServersError(code: "no-file", words: "That file is not there."))
        #expect(ServersError(line: "forbidden: servers.run needs approve") == nil)
        #expect(ServersError.line(TransportError.notConnected) == ServersError.outOfReach)
    }
}
