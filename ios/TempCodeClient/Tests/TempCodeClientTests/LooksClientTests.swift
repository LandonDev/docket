import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// A client on a fake socket, the shell listed and `s1` open (NotesClientTests' rig, for the looks).
@MainActor
private final class LooksRig {
    let clock = ManualClock(random: [0])
    let sockets = FakeSocketFactory()
    let keys = InMemoryKeyStore()
    let environment: PairedEnvironment
    let client: EnvironmentClient

    init(caps: [Capability] = [.read, .operate]) throws {
        environment = PairedEnvironment(id: "env_test", name: "box", origin: URL(string: "https://box.example")!, caps: caps, keyId: "K1", keyName: "iphone", addedAt: 0)
        try keys.set("tc_K1.secret", for: "env_test")
        let api = RemoteAPI { request in
            (Data(#"{"ticket":"t","expiresIn":30}"#.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        client = EnvironmentClient(environment: environment, keys: keys, cache: try SessionCache.inMemory(), api: api, connect: sockets.factory, clock: clock)
    }

    /// Answers the shell's reads on `fake` until `done` holds.
    func answerShell(_ fake: FakeWebSocket, until done: () -> Bool) async throws {
        var answered: Set<String> = []
        let deadline = ContinuousClock.now.advanced(by: waitDeadline)
        while ContinuousClock.now < deadline {
            for sent in fake.sentRequests where !answered.contains(sent.id) {
                switch sent.method {
                case "workspace.list": fake.answer(id: sent.id, result: json([sampleWorkspace("w1")]))
                case "project.list": fake.answer(id: sent.id, result: json([sampleProject("p1")]))
                case "session.changes": fake.answer(id: sent.id, result: json(SessionChanges(reset: true, seq: 1, generation: "g")))
                case "session.list": fake.answer(id: sent.id, result: json(SessionPage(sessions: [sampleSession("s1", threadType: .prototype), sampleSession("s2", threadType: .prototype)], cursor: nil)))
                case "session.subscribe": fake.answer(id: sent.id, result: "null")
                case "session.events": fake.answer(id: sent.id, result: json(EventsPage(rows: [textRow("s1", seq: 1)], moreBefore: false, moreAfter: false, reset: false)))
                default: continue
                }
                answered.insert(sent.id)
            }
            if done() { return }
            try? await Task.sleep(for: .milliseconds(1))
        }
        throw TransportError.notConnected
    }

    func open() async throws -> FakeWebSocket {
        await client.start()
        await client.openThread("s1")
        let fake = await sockets.socket(0)
        fake.hello(caps: environment.caps.map(\.rawValue))
        try await answerShell(fake) { client.threads["s1"]?.isLive == true && client.status.transport == .open }
        return fake
    }

    func request(_ fake: FakeWebSocket, _ method: String, count: Int = 1) async -> (id: String, method: String, params: JSONValue)? {
        guard await eventually({ fake.sentRequests.filter { $0.method == method }.count >= count }) else { return nil }
        return fake.sentRequests.filter { $0.method == method }[count - 1]
    }

    func wait(_ predicate: () -> Bool) async -> Bool { await eventually(predicate) }

    func sent(_ fake: FakeWebSocket, _ method: String) -> Int {
        fake.sentRequests.filter { $0.method == method }.count
    }
}

private func look(_ id: String, round: Int = 1) -> Look {
    Look(id: id, round: round, title: "Look \(id)", note: "n", picture: "/att/looks/\(id)-1.png", thumb: "/att/looks/\(id)-1.thumb.png", width: 1280, height: 800, url: nil, branch: nil, at: 1)
}

private let shown = ThreadLooks(sessionId: "s1", looks: [look("a"), look("b")], picks: [], notes: [])
private func noted(_ notes: [LookNote], picks: [LookPick] = []) -> ThreadLooks {
    ThreadLooks(sessionId: "s1", looks: shown.looks, picks: picks, notes: notes)
}

@MainActor
@Suite struct LooksClientTests {
    @Test func `loadLooks asks the host each time a view shows, holds the answer, and a read already out is not doubled`() async throws {
        let rig = try LooksRig()
        let fake = try await rig.open()
        let first = Task { await rig.client.loadLooks("s1") }
        let second = Task { await rig.client.loadLooks("s1") }
        let request = try #require(await rig.request(fake, "looks.get"))
        #expect(request.params == .object(["sessionId": .string("s1")]))
        #expect(rig.client.looks["s1"]?.isLoading == true)
        fake.answer(id: request.id, result: json(shown))
        #expect(await first.value == shown)
        _ = await second.value
        #expect(rig.sent(fake, "looks.get") == 1)
        #expect(rig.client.looks["s1"] == LooksState(doc: shown))
        let again = Task { await rig.client.loadLooks("s1") }
        let reread = try #require(await rig.request(fake, "looks.get", count: 2))
        fake.answer(id: reread.id, result: json(shown))
        _ = await again.value
        await rig.client.stop()
    }

    @Test func `the looks push replaces the held doc for its thread alone; a removed thread drops its looks`() async throws {
        let rig = try LooksRig()
        let fake = try await rig.open()
        fake.deliver(json(ServerPush.looks(LooksPush(sessionId: "s1", looks: shown))))
        #expect(await rig.wait { rig.client.looks["s1"]?.doc == shown })
        #expect(rig.client.looks["s2"] == nil)
        let picked = ThreadLooks(sessionId: "s1", looks: shown.looks, picks: [LookPick(lookId: "b", threadId: "build-b", at: 2)], notes: [])
        fake.deliver(json(ServerPush.looks(LooksPush(sessionId: "s1", looks: picked))))
        #expect(await rig.wait { rig.client.looks["s1"]?.doc == picked })
        fake.deliver(json(ServerPush.sessionRemoved(SessionRemovedPush(sessionIds: ["s1"]))))
        #expect(await rig.wait { rig.client.looks["s1"] == nil })
        await rig.client.stop()
    }

    @Test func `the socket reopening reads every held thread's looks again`() async throws {
        let rig = try LooksRig()
        let fake = try await rig.open()
        fake.deliver(json(ServerPush.looks(LooksPush(sessionId: "s1", looks: shown))))
        #expect(await rig.wait { rig.client.looks["s1"]?.doc == shown })
        fake.serverClose(code: 1006)
        #expect(await rig.wait { rig.client.status.transport == .reconnecting })
        await rig.clock.advance(ms: 750)
        let second = await rig.sockets.socket(1)
        second.hello(caps: rig.environment.caps.map(\.rawValue))
        let reading = Task { try await rig.answerShell(second) { second.sentRequests.contains { $0.method == "looks.get" } } }
        try await reading.value
        let request = try #require(await rig.request(second, "looks.get"))
        #expect(request.params == .object(["sessionId": .string("s1")]))
        let newer = noted([LookNote(id: "n1", lookId: "a", text: "Tighter", point: nil, size: nil, theme: nil, at: 3, sentAt: nil)])
        second.answer(id: request.id, result: json(newer))
        #expect(await rig.wait { rig.client.looks["s1"]?.doc == newer })
        await rig.client.stop()
    }

    @Test func `a note, its removal and Send notes each hold the host's answer at once`() async throws {
        let rig = try LooksRig()
        let fake = try await rig.open()
        let note = LookNote(id: "n1", lookId: "a", text: "Tighter rows", point: nil, size: nil, theme: nil, at: 3, sentAt: nil)
        let adding = Task { try await rig.client.noteLook("s1", lookId: "a", text: "Tighter rows") }
        let add = try #require(await rig.request(fake, "looks.note"))
        #expect(add.params == .object(["sessionId": .string("s1"), "lookId": .string("a"), "text": .string("Tighter rows")]))
        fake.answer(id: add.id, result: json(noted([note])))
        try await adding.value
        #expect(rig.client.looks["s1"]?.doc?.notes == [note])

        let sending = Task { try await rig.client.sendLookNotes("s1") }
        let send = try #require(await rig.request(fake, "looks.notes.send"))
        #expect(send.params == .object(["sessionId": .string("s1")]))
        let sent = LookNote(id: "n1", lookId: "a", text: "Tighter rows", point: nil, size: nil, theme: nil, at: 3, sentAt: 9)
        fake.answer(id: send.id, result: json(noted([sent])))
        try await sending.value
        let held = rig.client.looks["s1"]?.doc
        #expect(LookRules.unsentNotes(held).isEmpty)

        let removing = Task { try await rig.client.removeLookNote("s1", noteId: "n2") }
        let remove = try #require(await rig.request(fake, "looks.note.remove"))
        #expect(remove.params == .object(["sessionId": .string("s1"), "noteId": .string("n2")]))
        fake.refuse(id: remove.id, error: "A sent note stays")
        await #expect(throws: ActionError.refused(message: "A sent note stays", forbidden: false)) { try await removing.value }
        await rig.client.stop()
    }

    @Test func `Build this asks the host and answers the build's thread; a read key is refused before the wire`() async throws {
        let rig = try LooksRig()
        let fake = try await rig.open()
        let building = Task { try await rig.client.buildLook("s1", lookId: "b", rev: "r2") }
        let build = try #require(await rig.request(fake, "looks.build"))
        #expect(build.params == .object(["sessionId": .string("s1"), "lookId": .string("b"), "rev": .string("r2")]))
        fake.answer(id: build.id, result: json(LookBuilt(threadId: "build-b", title: "Build Look b")))
        #expect(try await building.value == LookBuilt(threadId: "build-b", title: "Build Look b"))
        await rig.client.stop()

        let reader = try LooksRig(caps: [.read])
        let readerFake = try await reader.open()
        await #expect(throws: ActionError.blocked(.readOnly)) { try await reader.client.buildLook("s1", lookId: "b", rev: nil) }
        await #expect(throws: ActionError.blocked(.readOnly)) { try await reader.client.noteLook("s1", lookId: "a", text: "x") }
        #expect(reader.sent(readerFake, "looks.build") == 0)
        #expect(reader.sent(readerFake, "looks.note") == 0)
        await reader.client.stop()
    }

    @Test func `the Prototypes page's read holds each thread's looks`() async throws {
        let rig = try LooksRig()
        let fake = try await rig.open()
        let other = ThreadLooks(sessionId: "s2", looks: [look("c")], picks: [], notes: nil)
        let listing = Task { try await rig.client.loadProjectLooks("p1") }
        let list = try #require(await rig.request(fake, "looks.list"))
        #expect(list.params == .object(["projectId": .string("p1")]))
        fake.answer(id: list.id, result: json([shown, other]))
        #expect(try await listing.value == [shown, other])
        #expect(rig.client.looks["s2"]?.doc == other)
        await rig.client.stop()
    }

    @Test func `a picture is read once by path and kept in memory; a failed read is not asked again until the socket reopens`() async throws {
        let rig = try LooksRig()
        let fake = try await rig.open()
        let pictures = rig.client.lookPictures
        let first = Task { await pictures.read("/att/looks/a-1.thumb.png") }
        let second = Task { await pictures.read("/att/looks/a-1.thumb.png") }
        let read = try #require(await rig.request(fake, "attachment.read"))
        #expect(read.params == .object(["path": .string("/att/looks/a-1.thumb.png")]))
        fake.answer(id: read.id, result: json("data:image/png;base64,AAEC"))
        #expect(await first.value == Data([0, 1, 2]))
        #expect(await second.value == Data([0, 1, 2]))
        #expect(rig.sent(fake, "attachment.read") == 1)
        #expect(pictures.held("/att/looks/a-1.thumb.png") == Data([0, 1, 2]))
        #expect(await pictures.read("/att/looks/a-1.thumb.png") == Data([0, 1, 2]))
        #expect(rig.sent(fake, "attachment.read") == 1)

        let failing = Task { await pictures.read("/att/looks/gone.png") }
        let gone = try #require(await rig.request(fake, "attachment.read", count: 2))
        fake.refuse(id: gone.id, error: "ENOENT")
        #expect(await failing.value == nil)
        #expect(pictures.didFail("/att/looks/gone.png"))
        #expect(await pictures.read("/att/looks/gone.png") == nil)
        #expect(rig.sent(fake, "attachment.read") == 2)
        pictures.forgetFailures()
        #expect(!pictures.didFail("/att/looks/gone.png"))
        await rig.client.stop()
    }
}
