import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

@Suite struct SessionCacheLaunchTests {
    let directory = FileManager.default.temporaryDirectory.appending(path: "tc-cache-launch-\(UUID().uuidString)")

    @Test func `the launch read returns what the four reads return, in one hop`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.replaceWorkspaces("e", [sampleWorkspace("w1")])
        try await cache.replaceProjects("e", [sampleProject("p1")])
        try await cache.upsertSessions("e", [sampleSession("s1", updatedAt: 3), sampleSession("s2", updatedAt: 7)])
        try await cache.setCursor("e", ListCursor(seq: 42, generation: "g1"))
        try await cache.markSeen("e", sessionId: "s1", at: 3, seq: 9)
        try await cache.storeIcon("e", workspaceId: "w1", CachedIcon(dataUrl: "data:image/png;base64,AA", host: "github.com"))

        let launch = try await cache.launch("e")
        #expect(launch.shell == (try await cache.shell("e")))
        #expect(launch.cursor == (try await cache.cursor("e")))
        #expect(launch.seen == (try await cache.seen("e")))
        #expect(launch.icons == (try await cache.icons("e")))
        #expect(launch.shell.sessions.map(\.id) == ["s2", "s1"])
        #expect(launch.cursor == ListCursor(seq: 42, generation: "g1"))

        let empty = try await cache.launch("nothing")
        #expect(empty == CachedLaunch(shell: .empty, cursor: nil, seen: [:], icons: [:]))
    }

    @Test func `pruning a thread drops the bodies below the rows it keeps`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("e", sessionId: "s", rows: (1...20).map { textRow("s", seq: $0) })
        for seq in [3, 12, 18] {
            try await cache.storeBody("e", sessionId: "s", seq: seq, row: textRow("s", seq: seq, text: "whole \(seq)"))
        }
        try await cache.prune("e", sessionId: "s", keep: 10)
        #expect(try await cache.oldestSeq("e", sessionId: "s") == 11)
        #expect(try await cache.body("e", sessionId: "s", seq: 3) == nil)
        #expect(try await cache.body("e", sessionId: "s", seq: 12) != nil)
        #expect(try await cache.body("e", sessionId: "s", seq: 18) != nil)
    }

    @Test func `the thread cap keeps the newest threads' rows and lists every thread`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.upsertSessions("e", (1...5).map { sampleSession("s\($0)", updatedAt: $0) })
        for n in 1...5 {
            try await cache.store("e", sessionId: "s\(n)", rows: [textRow("s\(n)", seq: 1), textRow("s\(n)", seq: 2)], moreBefore: false)
            try await cache.storeBody("e", sessionId: "s\(n)", seq: 1, row: textRow("s\(n)", seq: 1))
            try await cache.markSeen("e", sessionId: "s\(n)", at: n, seq: 2)
        }
        // Another environment is not counted against this one.
        try await cache.upsertSessions("f", [sampleSession("s1", updatedAt: 1)])
        try await cache.store("f", sessionId: "s1", rows: [textRow("s1", seq: 1)])

        try await cache.trimThreads("e", keep: 3)
        for n in 1...5 {
            let tail = try await cache.tail("e", sessionId: "s\(n)")
            let body = try await cache.body("e", sessionId: "s\(n)", seq: 1)
            #expect(tail.rows.isEmpty == (n <= 2), "s\(n)")
            #expect((body == nil) == (n <= 2), "s\(n)")
        }
        #expect(try await cache.shell("e").sessions.count == 5)
        #expect(try await cache.seen("e").count == 5)
        #expect(try await cache.tail("f", sessionId: "s1").rows.count == 1)
    }

    @Test func `a cache built without a database opens it on its first call`() async throws {
        let cache = try SessionCache(path: directory.appending(path: "nested/cache.sqlite"))
        #expect(!FileManager.default.fileExists(atPath: directory.path(percentEncoded: false)), "building the cache touches no disk")
        try await cache.upsertSessions("e", [sampleSession("s1")])
        #expect(try await cache.launch("e").shell.sessions.map(\.id) == ["s1"])
        #expect(FileManager.default.fileExists(atPath: directory.appending(path: "nested/cache.sqlite").path(percentEncoded: false)))

        let memory = try SessionCache.inMemory()
        #expect(try await memory.launch("e").shell == .empty)
    }

    @Test func `a file that is not a database is moved aside and a fresh cache opens`() async throws {
        let file = directory.appending(path: "cache.sqlite")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data(repeating: 0x5A, count: 8_192).write(to: file)

        let cache = try SessionCache(path: file)
        try await cache.upsertSessions("e", [sampleSession("s1")])
        #expect(try await cache.shell("e").sessions.map(\.id) == ["s1"])
        let aside = try Data(contentsOf: directory.appending(path: "cache.sqlite.corrupt"))
        #expect(aside == Data(repeating: 0x5A, count: 8_192))

        // The fresh file is on disk: the next run reads it.
        let reopened = try SessionCache(path: file)
        #expect(try await reopened.shell("e").sessions.map(\.id) == ["s1"])
    }

    @Test func `a key read once is held until it is set or removed`() throws {
        let memo = KeyMemo()
        var loads = 0
        let load = { () throws -> String? in
            loads += 1
            return "tc_a.secret"
        }
        #expect(try memo.key("svc\nenv_a", load: load) == "tc_a.secret")
        #expect(try memo.key("svc\nenv_a", load: load) == "tc_a.secret")
        #expect(loads == 1)

        memo.set("tc_a.new", for: "svc\nenv_a")
        #expect(try memo.key("svc\nenv_a", load: load) == "tc_a.new")
        #expect(loads == 1)

        memo.set(nil, for: "svc\nenv_a")
        #expect(try memo.key("svc\nenv_a", load: load) == "tc_a.secret")
        #expect(loads == 2)

        // A missing key is asked for again: one paired later is found.
        var missing = 0
        #expect(try memo.key("svc\nenv_b") { missing += 1; return nil } == nil)
        #expect(try memo.key("svc\nenv_b") { missing += 1; return nil } == nil)
        #expect(missing == 2)
    }
}
