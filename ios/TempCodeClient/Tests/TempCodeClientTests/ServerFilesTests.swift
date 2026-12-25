import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func file(_ name: String, _ kind: ServerFile.Kind = .file, leadsTo: ServerFile.LeadsTo? = nil) -> ServerFile {
    ServerFile(name: name, kind: kind, leadsTo: leadsTo, target: nil, size: 10, modifiedAt: 1, mode: 0o644, owner: "root", group: "root")
}

@Suite struct ServerFilesTests {
    @Test func `a path is said by its last name, and leads back to its top`() {
        #expect(ServerPath.join("/", "srv") == "/srv")
        #expect(ServerPath.join("/srv", "shop") == "/srv/shop")
        #expect(ServerPath.name("/srv/shop") == "shop")
        #expect(ServerPath.name("/") == "/")
        #expect(ServerPath.crumbs("/srv/shop").map(\.path) == ["/", "/srv", "/srv/shop"])
        #expect(ServerPath.crumbs("C:/Users").map(\.path) == ["C:", "C:/Users"])
    }

    @Test func `an upload never takes a name that is there`() {
        #expect(ServerPath.free("photo.jpg", among: []) == "photo.jpg")
        #expect(ServerPath.free("photo.jpg", among: ["photo.jpg", "photo 2.jpg"]) == "photo 3.jpg")
        #expect(ServerPath.free(".env", among: [".env"]) == ".env 2")
        #expect(ServerPath.free("Makefile", among: ["Makefile"]) == "Makefile 2")
    }

    @Test(arguments: [("", false), ("..", false), ("a/b", false), ("shop.conf", true), ("two words", true)])
    func `a name is one`(name: String, good: Bool) {
        #expect((ServerPath.problem(name) == nil) == good)
    }

    @Test func `folders stand first, and names in the order a person counts`() {
        let rows = ServerFolder.ordered([file("release 10"), file("release 9"), file("web", .link, leadsTo: .folder), file("etc", .folder)])
        #expect(rows.map(\.name) == ["etc", "web", "release 9", "release 10"])
    }

    @Test func `a file is what its name says`() {
        #expect(ServerFileKind.of(name: "shop.conf") == .text)
        #expect(ServerFileKind.of(name: ".bashrc") == .text)
        #expect(ServerFileKind.of(name: "Report.PDF") == .pdf)
        #expect(ServerFileKind.of(name: "logo.png") == .picture)
        #expect(ServerFileKind.of(name: "nginx") == .other)
        #expect(ServerFileKind.of(file("current", .link, leadsTo: .folder)) == .folder)
        #expect(["access.log", "error.log.1", "syslog", "Kern"].allSatisfy(ServerFileKind.isLog))
        #expect(!ServerFileKind.isLog("catalog.txt"))
    }

    @Test func `text goes back as it came: its line ends and its mark`() throws {
        let windows = Data([0xef, 0xbb, 0xbf]) + Data("a\r\nb\r\n".utf8)
        let read = try #require(ServerText(windows))
        #expect(read.text == "a\nb\n")
        #expect(read.mark && read.ends == .windows)
        #expect(read.bytes(read.text) == windows)
        #expect(read.bytes("a\nc\n") == Data([0xef, 0xbb, 0xbf]) + Data("a\r\nc\r\n".utf8))
        let mixed = try #require(ServerText(Data("a\r\nb\n".utf8)))
        #expect(mixed.ends == .mixed && mixed.bytes(mixed.text) == Data("a\r\nb\n".utf8))
        let plain = try #require(ServerText(Data("a\nb".utf8)))
        #expect(plain.ends == .unix && plain.bytes("a\nb") == Data("a\nb".utf8))
    }

    @Test func `a picture or a program is no text`() {
        #expect(ServerText(Data([0x89, 0x50, 0x4e, 0x47, 0xff])) == nil)
        #expect(ServerText(Data([65, 0, 66])) == nil)
        #expect(ServerText(Data())?.text == "")
    }

    private func copy(_ state: ServerTransfer.State, bytes: Int = 50, total: Int? = 100, speed: Int? = nil, error: String? = nil, clashes: [String] = [], at: Int = 1, id: String = "c", route: ServerTransfer.Route? = nil, why: String? = nil) -> ServerTransfer {
        ServerTransfer(id: id, from: [.server(.init(serverId: "a", file: "/srv/db.sql"))], to: .server(.init(serverId: "b", file: "/backup")), route: route, routeWhy: why, shape: nil, state: state, waitId: nil, clash: .ask, clashes: clashes, bytes: bytes, totalBytes: total, files: 0, totalFiles: 1, now: nil, bytesPerSecond: speed, error: error, tell: nil, by: .service(.init()), startedAt: at, endedAt: nil)
    }

    @Test func `a copy says its way, how far it is, and what it waits on`() {
        let servers = [ServersSamples.server("a", "db-1"), ServersSamples.server("b", "db-2")]
        #expect(CopyWords.name(copy(.running)) == "db.sql")
        #expect(CopyWords.route(copy(.running), servers: servers) { _ in nil } == "db-1 to db-2")
        #expect(CopyWords.route(copy(.running, route: .through, why: "db-1 could not reach db-2."), servers: servers) { _ in nil } == "db-1 to db-2, through Docket")
        #expect(CopyWords.route(copy(.running, route: .through), servers: servers) { _ in nil } == "db-1 to db-2", "a small file always comes through here, and says nothing")
        #expect(CopyWords.left(copy(.running, speed: 25)) == "2 s left")
        #expect(CopyWords.left(copy(.running, bytes: 0, total: 9000, speed: 25)) == "6 min left")
        #expect(CopyWords.line(copy(.paused)) == "Paused at 50%")
        #expect(CopyWords.line(copy(.clash, clashes: ["db.sql"])) == "“db.sql” is already there")
        #expect(CopyWords.line(copy(.failed, error: "The disk is full.")) == "The disk is full.")
        #expect(CopyWords.touches(copy(.running), "b") && !CopyWords.touches(copy(.running), "c"))
        #expect(CopyWords.ordered([copy(.done, at: 9, id: "ended"), copy(.running, at: 1, id: "old"), copy(.clash, at: 2, id: "new")]).map(\.id) == ["new", "old", "ended"])
    }
}

@Suite struct ServerSaidTests {
    private func terminal(_ id: String, _ thread: String?, at: Int, state: ServerTerminal.State = .open, driver: TerminalDriver? = nil) -> ServerTerminal {
        ServerTerminal(id: id, serverId: "a", title: "bash \(id)", sessionId: thread, cols: 80, rows: 24, driver: driver, viewers: 0, state: state, ended: nil, tmux: false, openedBy: .agent(.init(sessionId: "t", jobs: nil)), openedAt: at)
    }

    @Test func `a thread on another computer is named with it, and found by that name`() {
        #expect(ServerTerminalList.key("s1", on: "box", home: "box") == "s1")
        #expect(ServerTerminalList.key("s1", on: "mac", home: "box") == "mac:s1")
        #expect(ServerTerminalList.place("mac:s1", home: "box") == ("mac", "s1"))
        #expect(ServerTerminalList.place("s1", home: "box") == ("box", "s1"))
    }

    @Test func `beside a thread stand its own open terminals and its batch threads', each with whose it is`() {
        let state = ServersSamples.state(
            servers: [ServersSamples.server("a", "web-1")],
            terminals: [terminal("own", "mac:t", at: 1, driver: .owner(.init(stream: "s"))), terminal("kid", "mac:t", at: 2), terminal("batch", "mac:b", at: 3), terminal("other", "mac:x", at: 4), terminal("over", "mac:t", at: 5, state: .ended), terminal("none", nil, at: 6)]
        )
        let work = ServerWork(threads: ["t": nil, "b": "Fix the cart"], made: ["kid": "Read the logs"])
        let shown = ServerTerminalList.of(work, on: "mac", home: "box", in: state)
        #expect(shown.map(\.id) == ["batch", "kid", "own"])
        #expect(shown.map(\.label) == ["Fix the cart", "Read the logs", "bash own"])
        #expect(shown.map(\.his) == [false, false, true])
        #expect(ServerTerminalList.of(work, on: "box", home: "box", in: state).isEmpty)
        #expect(ServerTerminalList.open(on: "a", in: state).map(\.id) == ["none", "other", "batch", "kid", "own"])
    }

    @MainActor @Test func `a thread's work on servers is its own, its batch threads', and what each subagent started`() throws {
        func session(_ id: String, _ more: [String: Any]) throws -> SessionMeta {
            var row = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(sampleSession(id, title: "The \(id)"))) as? [String: Any])
            row.merge(more) { $1 }
            return try JSONDecoder().decode(SessionMeta.self, from: JSONSerialization.data(withJSONObject: row))
        }
        func used(_ made: String...) -> [[String: Any]] { [["id": "server_1", "made": made]] }
        let store = SessionStore()
        store.put(try session("root", ["servers": used("t1", "t2")]))
        store.put(try session("kid", ["parentId": "root", "servers": used("t2")]))
        store.put(try session("batch", ["masterId": "root", "servers": used("t3")]))
        store.put(try session("idle", ["masterId": "root"]))
        store.put(try session("other", ["servers": used("t4")]))
        #expect(ServerWork.of("root", in: store) == ServerWork(threads: ["root": nil, "batch": "The batch"], made: ["t2": "The kid"]))
        #expect(ServerWork.of("idle", in: store).threads.isEmpty)
    }

    @Test func `a server follows its group's access, and Ask with neither`() {
        let group = ServerGroup(id: "g", name: "Production", access: .free, jobs: nil, position: 0)
        #expect(ServerSaid.access(ServersSamples.server("a", "web", group: "g"), groups: [group]) == .free)
        #expect(ServerSaid.access(ServersSamples.server("a", "web"), groups: [group]) == .ask)
    }

    @Test func `out of reach stands over the list, and a ready service says nothing`() {
        #expect(ServerSaid.notice(nil, linked: false)?.words == ServersError.outOfReach)
        #expect(ServerSaid.notice(.init(state: .ready, why: nil, build: nil, updateWaits: false, startedAt: nil), linked: true) == nil)
        #expect(ServerSaid.notice(.init(state: .away, why: nil, build: nil, updateWaits: false, startedAt: nil), linked: true)?.waits == true)
    }
}
