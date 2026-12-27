import Foundation
import Synchronization
import Testing
import TempCodeContract
@testable import TempCodeClient

func json(_ value: some Encodable) -> String {
    String(decoding: try! JSONEncoder().encode(value), as: UTF8.self)
}

/// A client on fake sockets with an in-memory cache and a manual clock.
@MainActor
private final class ClientRig {
    let clock = ManualClock(random: [0])
    let sockets = FakeSocketFactory()
    let keys = InMemoryKeyStore()
    let cache: SessionCache
    let environment: PairedEnvironment
    let client: EnvironmentClient

    init(cache: SessionCache? = nil, caps: [Capability] = [.read]) throws {
        environment = PairedEnvironment(id: "env_test", name: "box", origin: URL(string: "https://box.example")!, caps: caps, keyId: "K1", keyName: "iphone", addedAt: 0)
        self.cache = try cache ?? SessionCache.inMemory()
        try keys.set("tc_K1.secret", for: "env_test")
        let api = RemoteAPI { request in
            let body = #"{"ticket":"t","expiresIn":30}"#
            return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        client = EnvironmentClient(environment: environment, keys: keys, cache: self.cache, api: api, connect: sockets.factory, clock: clock)
    }

    /// Answers the shell listing a fresh session asks for, as the requests
    /// appear: workspaces, projects, `session.changes` (the head, `reset` by
    /// default, so the client lists whole; nil when the test answers it by
    /// hand) and one session page.
    func answerShell(_ fake: FakeWebSocket, sessions: [SessionMeta], changes: SessionChanges? = SessionChanges(reset: true, seq: 1, generation: "g0")) async {
        var answered: Set<String> = []
        // A non-reset reconcile never asks for a session page.
        let wanted = changes?.reset == false ? 3 : 4
        let deadline = ContinuousClock.now.advanced(by: waitDeadline)
        while ContinuousClock.now < deadline {
            for sent in fake.sentRequests where !answered.contains(sent.id) {
                switch sent.method {
                case "workspace.list": fake.answer(id: sent.id, result: json([sampleWorkspace("w1")]))
                case "project.list": fake.answer(id: sent.id, result: json([sampleProject("p1")]))
                case "session.changes":
                    guard let changes else { continue }
                    fake.answer(id: sent.id, result: json(changes))
                case "session.list": fake.answer(id: sent.id, result: json(SessionPage(sessions: sessions, cursor: nil)))
                default: continue
                }
                answered.insert(sent.id)
            }
            if answered.count >= wanted { return }
            try? await Task.sleep(for: .milliseconds(1))
        }
        Issue.record("the shell was never listed")
    }

    /// Waits until `predicate` holds on the main actor.
    func wait(_ predicate: () -> Bool) async -> Bool {
        let deadline = ContinuousClock.now.advanced(by: waitDeadline)
        while ContinuousClock.now < deadline {
            if predicate() { return true }
            try? await Task.sleep(for: .milliseconds(1))
        }
        return false
    }

    /// Waits until the async `predicate` holds.
    func waitAsync(_ predicate: () async -> Bool) async -> Bool {
        let deadline = ContinuousClock.now.advanced(by: waitDeadline)
        while ContinuousClock.now < deadline {
            if await predicate() { return true }
            try? await Task.sleep(for: .milliseconds(1))
        }
        return false
    }

    /// The requests of `method` sent on `fake` so far.
    func sent(_ fake: FakeWebSocket, _ method: String) -> [(id: String, method: String, params: JSONValue)] {
        fake.sentRequests.filter { $0.method == method }
    }

    func waitForRequest(_ fake: FakeWebSocket, _ method: String, count: Int = 1) async -> (id: String, method: String, params: JSONValue)? {
        let deadline = ContinuousClock.now.advanced(by: waitDeadline)
        while ContinuousClock.now < deadline {
            let matching = sent(fake, method)
            if matching.count >= count { return matching[count - 1] }
            try? await Task.sleep(for: .milliseconds(1))
        }
        return nil
    }
}

private func clientSession(_ id: String, title: String = "A thread", updatedAt: Int = 1) -> SessionMeta {
    sampleSession(id, title: title, updatedAt: updatedAt, threadType: .chat)
}

private func seqs(_ rows: [EventRow]) -> [Int] { rows.map(\.seq) }

/// A session on a host that keeps read marks.
private func markedSession(_ id: String, updatedAt: Int, readAt: Int, version: Int? = nil, lastEvent: Int? = nil) -> SessionMeta {
    let m = clientSession(id, updatedAt: updatedAt)
    return SessionMeta(id: m.id, parentId: nil, projectId: m.projectId, workspaceId: nil, threadType: m.threadType, planPath: nil, provider: m.provider, model: m.model, reasoning: m.reasoning, agentType: m.agentType, title: m.title, cwd: m.cwd, status: .idle, pinned: false, archived: false, permission: m.permission, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, lastEventAt: lastEvent, readAt: readAt, unreadVersion: version, createdAt: 1, updatedAt: updatedAt)
}

@MainActor
@Suite struct EnvironmentClientTests {
    @Test func `a thread seen on the phone is marked read on its host, and a mark from another client is the phone's too`() async throws {
        let rig = try ClientRig(caps: [.read, .operate])
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello(caps: ["read", "operate"])
        await rig.answerShell(fake, sessions: [markedSession("s1", updatedAt: 10, readAt: 0), markedSession("s2", updatedAt: 10, readAt: 10)])
        #expect(await rig.wait { rig.client.currentSessions.count == 2 })
        // The host's marks decide: s1 is unread on the phone though it never looked.
        #expect(ThreadGroups.isUnseen(rig.client.session("s1")!, seen: rig.client.currentSeen, floor: 0))
        #expect(!ThreadGroups.isUnseen(rig.client.session("s2")!, seen: rig.client.currentSeen, floor: 0))

        rig.client.threads["s1"] = ThreadState()
        rig.client.visibleThread = "s1"
        // Read at once on the phone, sent once after the quiet beat.
        #expect(!ThreadGroups.isUnseen(rig.client.session("s1")!, seen: rig.client.currentSeen, floor: 0))
        let request = await rig.waitForRequest(fake, "session.markRead")
        #expect(request?.params == .object(["items": .array([.object(["sessionId": .string("s1"), "at": .number(10)])])]))
        rig.client.markSeen("s1")
        try? await Task.sleep(for: .milliseconds(1700))
        #expect(rig.sent(fake, "session.markRead").count == 1)

        // Another client marks s2 unread: the phone reads it unread.
        fake.deliver(#"{"push":"sessions","sessions":\#(json([markedSession("s2", updatedAt: 10, readAt: 0)]))}"#)
        #expect(await rig.wait { ThreadGroups.isUnseen(rig.client.session("s2")!, seen: rig.client.currentSeen, floor: 0) })
    }

    @Test func `a read key keeps its marks on the phone`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [markedSession("s1", updatedAt: 10, readAt: 0)])
        #expect(await rig.wait { rig.client.currentSessions.count == 1 })
        rig.client.threads["s1"] = ThreadState()
        rig.client.visibleThread = "s1"
        try? await Task.sleep(for: .milliseconds(1700))
        #expect(rig.sent(fake, "session.markRead").isEmpty)
    }

    @Test func liveThreadCanObserveActivityWithoutAnEventRow() throws {
        let rig = try ClientRig()
        rig.client.adopt(markedSession("s", updatedAt: 40, readAt: 0, version: 1, lastEvent: 1_700_000_000_005))
        var thread = ThreadState()
        thread.rows = [textRow("s", seq: 1)]
        thread.isLive = true
        rig.client.threads["s"] = thread
        rig.client.visibleThread = "s"
        #expect(rig.client.currentSeen["s"] == SeenMark(at: 40, seq: 1))
    }

    @Test func focusedReadDoesNotFollowBackgroundMetadataOrOverrideUnread() async throws {
        let rig = try ClientRig(caps: [.read, .operate])
        await rig.client.start()
        let host = await rig.sockets.socket(0)
        host.hello(caps: ["read", "operate"])
        await rig.answerShell(host, sessions: [markedSession("s", updatedAt: 20, readAt: 0, version: 3, lastEvent: 1_700_000_000_002)])
        #expect(await rig.wait { rig.client.status.fresh })
        var held = ThreadState()
        held.rows = [textRow("s", seq: 1)]
        rig.client.threads["s"] = held
        rig.client.markSeen("s") // preview
        #expect(rig.client.currentSeen["s"]?.at == 0)
        rig.client.visibleThread = "s"
        #expect(rig.client.currentSeen["s"]?.at != 20)
        held.rows.append(textRow("s", seq: 2))
        rig.client.threads["s"] = held
        rig.client.markSeen("s")
        await rig.client.setForeground(false)
        rig.client.adopt(markedSession("s", updatedAt: 40, readAt: 0, version: 3))
        rig.client.visibleThread = nil
        // The lock drains only the earlier foreground observation, before any return.
        let read = try #require(await rig.waitForRequest(host, "session.markRead"))
        #expect(read.params == .object(["items": .array([.object(["sessionId": .string("s"), "at": .number(20), "unreadVersion": .number(3)])])]))
        await rig.client.setForeground(true)
        rig.client.visibleThread = "s"
        rig.client.adopt(markedSession("s", updatedAt: 40, readAt: 0, version: 4))
        host.refuse(id: read.id, error: "linkDown: offline")
        rig.client.markSeen("s")
        await rig.client.flushReads()
        #expect(rig.sent(host, "session.markRead").count == 1)
        #expect(rig.client.currentSeen["s"]?.at == 0)
    }

    @Test(arguments: [true, false])
    func offlineReadRechecksAuthorityAndNeverReplaysAPhoneSend(operate: Bool) async throws {
        let rig = try ClientRig(caps: [.read, .operate])
        await rig.client.start()
        let first = await rig.sockets.socket(0)
        first.hello(caps: ["read", "operate"])
        let meta = markedSession("s", updatedAt: 10, readAt: 0, version: 2)
        await rig.answerShell(first, sessions: [meta])
        #expect(await rig.wait { rig.client.status.fresh })
        rig.client.threads["s"] = ThreadState()
        rig.client.visibleThread = "s"
        let send = Task { try await rig.client.send("s", text: "local fixture") }
        let message = try #require(await rig.waitForRequest(first, "session.send"))
        first.answer(id: message.id, result: "null")
        try await send.value
        rig.client.visibleThread = nil
        first.serverClose(code: 1006)
        #expect(await rig.wait { rig.client.status.transport == .reconnecting })
        await rig.clock.advance(ms: 750)
        let next = await rig.sockets.socket(1)
        next.hello(caps: operate ? ["read", "operate"] : ["read"])
        await rig.answerShell(next, sessions: [markedSession("s", updatedAt: 12, readAt: 0, version: 2)])
        if operate {
            let mark = try #require(await rig.waitForRequest(next, "session.markRead"))
            #expect(mark.params == .object(["items": .array([.object(["sessionId": .string("s"), "at": .number(10), "unreadVersion": .number(2)])])]))
            next.answer(id: mark.id, result: "null")
        }
        #expect(await rig.wait { rig.client.status.fresh })
        #expect(rig.sent(next, "session.markRead").count == (operate ? 1 : 0))
        #expect(rig.sent(next, "session.send").isEmpty)
        #expect(rig.sent(next, "reviewPins.set").isEmpty)
        #expect(ThreadGroups.isUnseen(rig.client.currentSession("s")!, seen: rig.client.currentSeen, floor: 0))
    }

    @Test(arguments: [true, false])
    func resultLinkReadsOnlyItsHostAndEndsTheWatch(supported: Bool) async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let host = await rig.sockets.socket(0)
        host.hello(features: supported ? ["reviewPins"] : nil)
        await rig.answerShell(host, sessions: [markedSession("s", updatedAt: 20, readAt: 0)])
        #expect(await rig.wait { rig.client.status.fresh })
        let ref = ResultRef(host: "env_test", sessionId: "s", seq: 9)
        #expect(await rig.client.resolve(.result(.init(host: "other", sessionId: "s", seq: 9))) == nil)
        let open = Task { await rig.client.resolve(.result(ref)) }
        if supported {
            let list = try #require(await rig.waitForRequest(host, "reviewPins.list"))
            host.answer(id: list.id, result: json(ReviewPinsSnapshot(revision: 1, pins: [.init(ref: ref, ts: 10, available: true)])))
            #expect(await open.value == .thread(environmentId: "env_test", sessionId: "s", seq: 9))
            let stop = try #require(await rig.waitForRequest(host, "reviewPins.list", count: 2))
            #expect(stop.params == .object(["watch": .bool(false)]))
            host.answer(id: stop.id, result: "null")
        } else {
            #expect(await open.value == nil)
            #expect(rig.sent(host, "reviewPins.list").isEmpty)
        }
        #expect(rig.sent(host, "session.markRead").isEmpty)
        #expect(rig.sent(host, "reviewPins.set").isEmpty)
    }

    @Test func `a cold launch paints the cached shell and tail before the socket is up`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.replaceProjects("env_test", [sampleProject("p1")])
        try await cache.upsertSessions("env_test", [clientSession("s1", updatedAt: 3), clientSession("s2", updatedAt: 1)])
        try await cache.store("env_test", sessionId: "s1", rows: (1...50).map { textRow("s1", seq: $0) }, moreBefore: true)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        #expect(rig.client.currentSessions.map(\.id) == ["s1", "s2"])
        #expect(rig.client.projects.map(\.id) == ["p1"])
        #expect(await rig.wait { rig.client.status.transport == .connecting })
        await rig.client.openThread("s1")
        #expect(seqs(rig.client.threads["s1"]?.rows ?? []) == Array(1...50))
        #expect(rig.client.threads["s1"]?.moreBefore == true)
        #expect(rig.client.threads["s1"]?.isLive == false)
    }

    @Test func `the first session lists the shell, resumes the open thread from its cursor and marks fresh`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...50).map { textRow("s1", seq: $0) }, moreBefore: true)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        await rig.client.openThread("s1")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1"), clientSession("s3")])
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        // One ask: the subscription rides the read, which names the time of the cursor's row.
        #expect(events.params == .object(["sessionId": .string("s1"), "afterSeq": .number(50), "afterTs": .number(1_700_000_000_050), "subscribe": .bool(true)]))
        #expect(rig.sent(fake, "session.subscribe").isEmpty)
        // The host replays what followed seq 50, with one row the cache already had.
        fake.answer(id: events.id, result: json(EventsPage(rows: (50...60).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 60 })
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...60))
        #expect(rig.client.threads["s1"]?.isLive == true)
        #expect(rig.client.threads["s1"]?.isLoading == false)
        #expect(await rig.wait { rig.client.status.fresh })
        #expect(rig.client.currentSessions.map(\.id).sorted() == ["s1", "s3"])
        #expect(rig.client.workspaces.map(\.id) == ["w1"])
        #expect(try await cache.cursor("env_test", sessionId: "s1") == 60)
    }

    @Test func `a push heard while the list is out is never undone by the page, and its new thread is never gone`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        // The host pushed after it answered; the phone handled the push first.
        _ = try #require(await rig.waitForRequest(fake, "session.list"))
        fake.deliver(json(ServerPush.sessions(SessionsPush(sessions: [clientSession("s1", title: "Renamed", updatedAt: 5), clientSession("s9", title: "Born", updatedAt: 6)]))))
        #expect(await rig.wait { rig.client.session("s9") != nil })
        await rig.answerShell(fake, sessions: [clientSession("s1", title: "Old"), clientSession("s2", title: "Listed")])
        #expect(await rig.wait { rig.client.shellSource == .list })
        #expect(rig.client.session("s1")?.title == "Renamed")
        #expect(rig.client.session("s2")?.title == "Listed")
        #expect(rig.client.session("s9")?.title == "Born")
        // The next walk starts after the push: its page is the host's word again.
        fake.deliver(#"{"push":"resync"}"#)
        let changes = try #require(await rig.waitForRequest(fake, "session.changes", count: 2))
        fake.answer(id: changes.id, result: json(SessionChanges(reset: false, seq: 2, generation: "g0", sessions: [clientSession("s1", title: "Renamed again")], removed: ["s9"])))
        for method in ["workspace.list", "project.list"] {
            let sent = try #require(await rig.waitForRequest(fake, method, count: 2))
            fake.answer(id: sent.id, result: method == "workspace.list" ? json([sampleWorkspace("w1")]) : json([sampleProject("p1")]))
        }
        #expect(await rig.wait { rig.client.shellSource == .changes })
        #expect(rig.client.session("s1")?.title == "Renamed again")
        #expect(rig.client.session("s9") == nil)
    }

    @Test func `a resync reconciles the list and open thread on the same socket`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        #expect(await rig.wait { rig.client.status.fresh })
        await rig.client.openThread("s1")
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: events.id, result: json(EventsPage(rows: [textRow("s1", seq: 1)], moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 1 })

        fake.deliver(#"{"push":"resync"}"#)
        let changes = try #require(await rig.waitForRequest(fake, "session.changes", count: 2))
        #expect(changes.params == .object(["afterSeq": .number(1), "generation": .string("g0")]))
        let workspaces = try #require(await rig.waitForRequest(fake, "workspace.list", count: 2))
        fake.answer(id: workspaces.id, result: json([sampleWorkspace("w1")]))
        let projects = try #require(await rig.waitForRequest(fake, "project.list", count: 2))
        fake.answer(id: projects.id, result: json([sampleProject("p1")]))
        fake.answer(id: changes.id, result: json(SessionChanges(reset: false, seq: 2, generation: "g0", sessions: [clientSession("s1", title: "Renamed")], removed: [])))
        let replay = try #require(await rig.waitForRequest(fake, "session.events", count: 2))
        // Live on this socket: the replay reads without subscribing again.
        #expect(replay.params == .object(["sessionId": .string("s1"), "afterSeq": .number(1), "afterTs": .number(1_700_000_000_001)]))
        fake.answer(id: replay.id, result: json(EventsPage(rows: [textRow("s1", seq: 2)], moreBefore: false, moreAfter: false, reset: false)))
        #expect(await rig.wait { rig.client.session("s1")?.title == "Renamed" && rig.client.threads["s1"]?.rows.count == 2 })
        #expect(rig.client.listCursor == ListCursor(seq: 2, generation: "g0"))
        #expect(rig.sent(fake, "session.subscribe").isEmpty)
        #expect(rig.sent(fake, "session.events").filter { $0.params["subscribe"] == .bool(true) }.count == 1)
        #expect(rig.client.status.fresh)
    }

    @Test func `a cold thread opens with a tail and pushes append without duplicates`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        #expect(await rig.wait { rig.client.hasShell })
        await rig.client.openThread("s1")
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        #expect(events.params == .object(["sessionId": .string("s1"), "tail": .number(300), "subscribe": .bool(true)]))
        fake.answer(id: events.id, result: json(EventsPage(rows: (101...110).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 10 })
        #expect(rig.client.threads["s1"]?.moreBefore == true)

        fake.deliver(json(["push": "events"]).dropLast() + #","sessionId":"s1","rows":\#(json([textRow("s1", seq: 110, text: "final"), textRow("s1", seq: 111), textRow("s1", seq: 112, ephemeral: true)]))}"#)
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 12 })
        let rows = rig.client.threads["s1"]!.rows
        #expect(seqs(rows) == Array(101...112))
        if case .assistantText(let text) = rows[9].event { #expect(text.text == "final") }
        // The ephemeral row stayed out of the cache; the rest landed.
        #expect(await rig.waitAsync { (try? await rig.cache.cursor("env_test", sessionId: "s1")) == 111 })
        let cached = try await rig.cache.tail("env_test", sessionId: "s1")
        #expect(seqs(cached.rows) == Array(101...111))
        #expect(cached.moreBefore)
    }

    @Test func `a drop and a new session resume from the last seq without duplicates`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let first = await rig.sockets.socket(0)
        first.hello()
        await rig.answerShell(first, sessions: [clientSession("s1")])
        await rig.client.openThread("s1")
        let events = try #require(await rig.waitForRequest(first, "session.events"))
        first.answer(id: events.id, result: json(EventsPage(rows: (1...5).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 5 })

        first.serverClose(code: 1006)
        #expect(await rig.wait { rig.client.threads["s1"]?.isLive == false })
        #expect(await rig.wait { rig.client.status.transport == .reconnecting })
        await rig.clock.advance(ms: 750)
        let second = await rig.sockets.socket(1)
        second.hello()
        await rig.answerShell(second, sessions: [clientSession("s1")])
        let resume = try #require(await rig.waitForRequest(second, "session.events"))
        #expect(resume.params == .object(["sessionId": .string("s1"), "afterSeq": .number(5), "afterTs": .number(1_700_000_000_005), "subscribe": .bool(true)]))
        second.answer(id: resume.id, result: json(EventsPage(rows: (4...9).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 9 })
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...9))
        #expect(rig.client.threads["s1"]?.isLive == true)
        // Sessions still open on the old socket are not replayed: one ask per socket, and it subscribes.
        #expect(rig.sent(second, "session.events").count == 1)
        #expect(rig.sent(second, "session.subscribe").isEmpty)
    }

    @Test func `pushes during the subscribing read stay behind the fixed resume cursor`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...50).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        await rig.client.openThread("s1")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        // The list answer lands before the pushes below, or it would overwrite their title.
        #expect(await rig.wait { rig.client.hasShell })
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        #expect(events.params["afterSeq"] == .number(50))
        #expect(events.params["subscribe"] == .bool(true))
        fake.deliver(#"{"push":"events","sessionId":"s1","rows":\#(json([textRow("s1", seq: 100)]))}"#)
        // A shell push after the events push proves the push loop consumed it.
        fake.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("s1", title: "push consumed")]))}"#)
        #expect(await rig.wait { rig.client.session("s1")?.title == "push consumed" })
        #expect(rig.client.threads["s1"]?.cursor == 50)
        let preview = EventRow(sessionId: "s1", seq: -1, ts: 102, event: .toolCall(ToolCallEvent(callId: "partial", name: "Read", partial: true)), ephemeral: true)
        let final = EventRow(sessionId: "s1", seq: 103, ts: 103, event: .toolCall(ToolCallEvent(callId: "partial", name: "Read", partial: false)))
        fake.deliver(#"{"push":"events","sessionId":"s1","rows":\#(json([textRow("s1", seq: 102), textRow("s1", seq: 101), textRow("s1", seq: 100), preview, final]))}"#)
        fake.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("s1", title: "second push consumed")]))}"#)
        #expect(await rig.wait { rig.client.session("s1")?.title == "second push consumed" })
        #expect(rig.client.threads["s1"]?.cursor == 50)
        fake.answer(id: events.id, result: json(EventsPage(rows: (51...100).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 103 })
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...103))
        #expect(await rig.waitAsync { (try? await cache.cursor("env_test", sessionId: "s1")) == 103 })
        await rig.client.stop()
    }

    @Test func `a failed replay discards held pushes so retry still fetches the gap`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...50).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        await rig.client.openThread("s1")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.deliver(#"{"push":"events","sessionId":"s1","rows":\#(json([textRow("s1", seq: 100)]))}"#)
        fake.refuse(id: events.id, error: "replay failed")
        // The host may have subscribed before it failed: the phone lets that go.
        #expect(await rig.waitForRequest(fake, "session.unsubscribe") != nil)
        #expect(await rig.wait { rig.client.status.fresh })
        #expect(rig.client.threads["s1"]?.cursor == 50)
        let retry = rig.client.subscriptions.resume("s1")
        let replay = try #require(await rig.waitForRequest(fake, "session.events", count: 2))
        #expect(replay.params["afterSeq"] == .number(50))
        #expect(replay.params["subscribe"] == .bool(true))
        fake.answer(id: replay.id, result: json(EventsPage(rows: (51...100).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        _ = try await retry.value
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...100))
        await rig.client.stop()
    }

    @Test func `a thread whose resume was refused, or never answered, goes on by itself on the same socket`() async throws {
        for refused in [true, false] {
            let rig = try ClientRig()
            let (link, resume) = try await returned(rig, rows: (1...5).map { textRow("s1", seq: $0) })
            if refused {
                link.refuse(id: resume.id, error: "replay failed")
            } else {
                #expect(await rig.wait { rig.clock.wakes.contains(rig.clock.now + 20_000) })
                await rig.clock.advance(ms: 20_000)
            }
            #expect(await rig.waitForRequest(link, "session.unsubscribe") != nil)
            #expect(await rig.wait { rig.clock.wakes.contains(rig.clock.now + 1_000) })
            link.deliver(json(ServerPush.events(EventsPush(sessionId: "s1", rows: [textRow("s1", seq: 9)]))))
            await rig.clock.advance(ms: 1_000)
            let again = try #require(await rig.waitForRequest(link, "session.events", count: 2))
            #expect(again.params["afterSeq"] == .number(5))
            link.answer(id: again.id, result: json(EventsPage(rows: (6...9).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
            #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 9 })
            link.deliver(json(ServerPush.events(EventsPush(sessionId: "s1", rows: [textRow("s1", seq: 10)]))))
            #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 10 })
            #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...10))
            #expect(rig.client.threads["s1"]?.isLive == true)
            await rig.client.stop()
        }
    }

    @Test func `a resync whose list is never answered holds up no push`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        await rig.client.openThread("s1")
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: events.id, result: json(EventsPage(rows: [textRow("s1", seq: 1)], moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 1 })
        fake.deliver(#"{"push":"resync"}"#)
        let replay = try #require(await rig.waitForRequest(fake, "session.events", count: 2))
        fake.answer(id: replay.id, result: json(EventsPage(rows: [textRow("s1", seq: 2)], moreBefore: false, moreAfter: false, reset: false)))
        fake.deliver(json(ServerPush.events(EventsPush(sessionId: "s1", rows: [textRow("s1", seq: 3)]))))
        #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 3 })
        await rig.client.stop()
    }

    @Test func `a page that joins under a reader who is up folds only what it adds, however much it repeats`() {
        var state = ThreadState()
        state.append((1...4_000).map { textRow("s1", seq: $0) }, trim: false)
        let folds = state.refolds
        let page = EventsPage(rows: (3_701...4_010).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: true)
        let joined = state.join(page, readerAt: 3_900, trim: false, keeping: nil)
        #expect(joined)
        #expect(seqs(state.rows) == Array(1...4_010))
        #expect(state.refolds == folds)
        // Rows out of order still find their place, and one held already takes the newer words.
        state.append([textRow("s1", seq: 4_012), textRow("s1", seq: 4_011), textRow("s1", seq: 7, text: "again"), textRow("s1", seq: 4_011, text: "twice")], trim: false)
        #expect(seqs(state.rows) == Array(1...4_012))
        #expect(state.rows[6] == textRow("s1", seq: 7, text: "again"))
        #expect(state.rows[4_010] == textRow("s1", seq: 4_011, text: "twice"))
        #expect(state.refolds == folds + 1)
    }

    @Test func `a reset page throws the fold away`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...20).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        await rig.client.openThread("s1")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: events.id, result: json(EventsPage(rows: (900...905).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: true, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.first?.seq == 900 })
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(900...905))
        #expect(rig.client.threads["s1"]?.moreBefore == true)
        #expect(await rig.waitAsync { (try? await cache.oldestSeq("env_test", sessionId: "s1")) == 900 })
    }

    /// A thread open on `rows`, its link lost and made again; the resume's ask on the new socket.
    private func returned(_ rig: ClientRig, rows: [EventRow], while away: (FakeWebSocket) async throws -> Void = { _ in }) async throws -> (FakeWebSocket, (id: String, method: String, params: JSONValue)) {
        await rig.client.start()
        let first = await rig.sockets.socket(0)
        first.hello(caps: ["read", "operate"])
        await rig.answerShell(first, sessions: [clientSession("s1")])
        await rig.client.openThread("s1")
        let events = try #require(await rig.waitForRequest(first, "session.events"))
        first.answer(id: events.id, result: json(EventsPage(rows: rows, moreBefore: true, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == rows.count })
        try await away(first)
        first.serverClose(code: 1006)
        #expect(await rig.wait { rig.client.status.transport == .reconnecting })
        await rig.clock.advance(ms: 750)
        let second = await rig.sockets.socket(1)
        second.hello(caps: ["read", "operate"])
        await rig.answerShell(second, sessions: [clientSession("s1")])
        return (second, try #require(await rig.waitForRequest(second, "session.events")))
    }

    @Test func `a fresh tail joins under a reader who is up, and what lies between is fetched`() async throws {
        let rig = try ClientRig()
        rig.client.readerPlace("s1", seq: { 12 }, lost: { Issue.record("the reader's row was kept") })
        let (link, resume) = try await returned(rig, rows: (1...40).map { textRow("s1", seq: $0) })
        let keys = rig.client.threads["s1"]!.entries.map(\.key)
        link.answer(id: resume.id, result: json(EventsPage(rows: (700...720).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: true, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 720 })
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...40) + Array(700...720), "the rows on screen stay as the tail lands")
        let upper = try #require(await rig.waitForRequest(link, "session.events", count: 2))
        #expect(upper.params["beforeSeq"] == .number(700))
        link.answer(id: upper.id, result: json(EventsPage(rows: (300...699).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: false)))
        let lower = try #require(await rig.waitForRequest(link, "session.events", count: 3))
        #expect(lower.params["beforeSeq"] == .number(300))
        // The host lost row 40 and wrote another in its place: its own stands.
        let written = EventRow(sessionId: "s1", seq: 40, ts: 9, event: .assistantText(AssistantTextEvent(text: "as written", delta: false, msgId: "w", blockIndex: 0)))
        link.answer(id: lower.id, result: json(EventsPage(rows: (20...39).map { textRow("s1", seq: $0) } + [written] + (41...299).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: false)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 720 })
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...720))
        #expect(rig.client.threads["s1"]?.rows[39] == written)
        #expect(Array(rig.client.threads["s1"]!.entries.map(\.key).prefix(39)) == Array(keys.prefix(39)), "no row on screen is made again")
        #expect(rig.client.threads["s1"]?.moreBefore == true)
        await rig.client.stop()
    }

    @Test func `a fresh tail takes the place of the rows held for a reader at the bottom, or one too far behind it`() async throws {
        for (place, first) in [(nil, 700), (12, 40_000)] as [(Int?, Int)] {
            let rig = try ClientRig()
            var lost = 0
            rig.client.readerPlace("s1", seq: { place }, lost: { lost += 1 })
            let (link, resume) = try await returned(rig, rows: (1...40).map { textRow("s1", seq: $0) })
            link.answer(id: resume.id, result: json(EventsPage(rows: (first...first + 9).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: true, subscribed: true)))
            #expect(await rig.wait { rig.client.threads["s1"]?.cursor == first + 9 })
            #expect(seqs(rig.client.threads["s1"]!.rows) == Array(first...first + 9))
            #expect(lost == (place == nil ? 0 : 1), "only a reader who lost their row is told")
            await rig.client.stop()
        }
    }

    /// The host's tail is three hundred rows of the transcript, however many pieces a reply streamed since: most often it
    /// begins above the reader.
    @Test func `a reader who is up keeps their place under a fresh tail that begins above them`() async throws {
        let rig = try ClientRig()
        rig.client.readerPlace("s1", seq: { 30 }, lost: { Issue.record("the reader's row was kept") })
        let (link, resume) = try await returned(rig, rows: (1...40).map { textRow("s1", seq: $0) })
        let keys = rig.client.threads["s1"]!.entries.map(\.key)
        link.answer(id: resume.id, result: json(EventsPage(rows: (20...720).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: true, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 720 })
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...720))
        #expect(Array(rig.client.threads["s1"]!.entries.map(\.key).prefix(40)) == keys, "no row on screen is made again")
        #expect(rig.sent(link, "session.events").count == 1, "nothing lies between")
        await rig.client.stop()
    }

    /// The host died with rows 37 to 40 unwritten and gave their seqs to the rows that came next.
    @Test func `a reader who is up keeps their place over a host that lost rows, unless it lost theirs`() async throws {
        for (place, kept) in [(30, true), (38, false)] {
            let rig = try ClientRig()
            var lost = 0
            rig.client.readerPlace("s1", seq: { place }, lost: { lost += 1 })
            let (link, resume) = try await returned(rig, rows: (1...40).map { textRow("s1", seq: $0) })
            let later = (37...38).map { EventRow(sessionId: "s1", seq: $0, ts: 1_800_000_000_000 + $0, event: .assistantText(AssistantTextEvent(text: "later \($0)", delta: false, msgId: "l\($0)", blockIndex: 0))) }
            link.answer(id: resume.id, result: json(EventsPage(rows: (20...36).map { textRow("s1", seq: $0) } + later, moreBefore: true, moreAfter: false, reset: true, subscribed: true)))
            #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 38 })
            let rows = rig.client.threads["s1"]!.rows
            #expect(seqs(rows) == Array((kept ? 1 : 20)...38))
            #expect(Array(rows.suffix(2)) == later, "the rows the host lost are gone")
            #expect(lost == (kept ? 0 : 1))
            await rig.client.stop()
        }
    }

    @Test func `a message sent as the link drops is sent once when the host has it, and given back when it has not`() async throws {
        // A computer reached through the box fails the ask in the relay's words before its lane closes.
        for (took, relayed) in [(true, false), (false, false), (true, true)] {
            let rig = try ClientRig(caps: [.read, .operate])
            var sending: Task<Void, any Error>?
            let (link, resume) = try await returned(rig, rows: (1...5).map { textRow("s1", seq: $0) }) { first in
                sending = Task { try await rig.client.send("s1", text: "Go on") }
                let sent = try #require(await rig.waitForRequest(first, "session.send"))
                if relayed { first.refuse(id: sent.id, error: "linkDown: the Mac is unreachable since 09:14") }
            }
            #expect(rig.client.threads["s1"]?.pending.map(\.text) == ["Go on"], "it stands as sending until the host says")
            let echo = EventRow(sessionId: "s1", seq: 6, ts: 9, event: .userText(UserTextEvent(text: "Go on")))
            link.answer(id: resume.id, result: json(EventsPage(rows: took ? [echo] : [], moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
            let sent = try #require(sending)
            if took {
                try await sent.value
                #expect(rig.client.threads["s1"]?.entries.count == 6)
            } else {
                await #expect(throws: (any Error).self) { try await sent.value }
                #expect(rig.client.threads["s1"]?.entries.count == 5)
            }
            #expect(rig.client.threads["s1"]?.pending.isEmpty == true)
            #expect(rig.sent(link, "session.send").isEmpty, "the phone never sends it again by itself")
            await rig.client.stop()
        }
    }

    /// A tap on a notification: the cache paints a reply mid-stream, the tap looks for its row, and the resume brings
    /// the rest over it, as Claude's hosts up to 1.0.574 number it (pieces under block 1, the whole row under 0).
    @Test func `a thread opened on a row while its cache paints shows the reply once, under one key`() async throws {
        func text(_ seq: Int, _ text: String, delta: Bool) -> EventRow {
            EventRow(sessionId: "s1", seq: seq, ts: seq, event: .assistantText(AssistantTextEvent(text: text, delta: delta, msgId: "m1", blockIndex: delta ? 1 : 0)))
        }
        let cache = try SessionCache.inMemory()
        let painted = [EventRow(sessionId: "s1", seq: 1, ts: 1, event: .userText(UserTextEvent(text: "Go"))), text(2, "One ", delta: true), text(3, "two ", delta: true)]
        try await cache.store("env_test", sessionId: "s1", rows: painted, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        await rig.client.openThread("s1")
        let drawn = try #require(rig.client.threads["s1"]?.entries.map(\.key))
        #expect(drawn.count == 2)
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        let landing = Task { await rig.client.reveal("s1", seq: 4) }
        let page = [painted[2], text(4, "One two three", delta: false)]
        fake.answer(id: events.id, result: json(EventsPage(rows: page, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 4 })
        _ = await landing.value
        let entries = rig.client.threads["s1"]!.entries
        #expect(entries.map(\.key) == drawn)
        #expect(entries.compactMap { if case .assistant(let block) = $0.item { block.text } else { nil } } == ["One two three"])
        #expect(await rig.client.reveal("s1", seq: 4) != nil)
        await rig.client.stop()
    }

    @Test func `older rows come from the cache first and then from the host`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...400).map { textRow("s1", seq: $0) }, moreBefore: true)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        await rig.client.openThread("s1")
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(101...400))
        await rig.client.loadOlder("s1")
        #expect(rig.client.threads["s1"]!.rows.first?.seq == 1)
        #expect(rig.client.threads["s1"]!.rows.count == 400)
        #expect(rig.client.threads["s1"]?.moreBefore == true)

        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: events.id, result: json(EventsPage(rows: [], moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.isLive == true })

        let loading = Task { await rig.client.loadOlder("s1") }
        let older = try #require(await rig.waitForRequest(fake, "session.events", count: 2))
        #expect(older.params == .object(["sessionId": .string("s1"), "beforeSeq": .number(1), "tail": .number(200)]))
        fake.answer(id: older.id, result: json(EventsPage(rows: [], moreBefore: false, moreAfter: false, reset: false)))
        await loading.value
        #expect(rig.client.threads["s1"]?.moreBefore == false)
    }

    @Test func `an old search hit pages backwards and resolves its merged text item`() async throws {
        let cache = try SessionCache.inMemory()
        var history = (1...800).map { textRow("s1", seq: $0) }
        history[49] = EventRow(sessionId: "s1", seq: 50, ts: 50, event: .assistantText(AssistantTextEvent(text: "first", delta: true, msgId: "merged", blockIndex: 0)))
        history[50] = EventRow(sessionId: "s1", seq: 51, ts: 51, event: .assistantText(AssistantTextEvent(text: "whole", delta: false, msgId: "merged", blockIndex: 0)))
        try await cache.store("env_test", sessionId: "s1", rows: history, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        await rig.client.openThread("s1")
        rig.client.threads["s1"]?.isLoading = false
        #expect(rig.client.threads["s1"]?.rows.first?.seq == 501)
        let preview = EventRow(sessionId: "s1", seq: -1, ts: 801, event: .toolCall(ToolCallEvent(callId: "live", name: "Read", partial: true)), ephemeral: true)
        rig.client.threads["s1"]?.rows.append(preview)
        rig.client.threads["s1"]?.fold.apply(preview)
        #expect(await rig.client.reveal("s1", seq: 51) == 50)
        #expect(rig.client.threads["s1"]?.rows.first?.seq == 1)
        #expect(rig.client.threads["s1"]?.rows.last?.ephemeral == true)
        #expect(await rig.client.reveal("s1", seq: 0) == nil)
        await rig.client.stop()
    }

    @Test func `search paging stops at its bound and never substitutes a newer row`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...800).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.openThread("s1")
        rig.client.threads["s1"]?.isLoading = false
        #expect(await rig.client.reveal("s1", seq: 51, maxPages: 1) == nil)
        #expect(rig.client.threads["s1"]?.rows.first?.seq == 301)
        #expect(await rig.client.reveal("s1", seq: 900) == nil)
    }

    @Test(arguments: [ThreadType.implementation, .research, .orchestration, .planning])
    func `a board paints its tail then folds history beyond the transcript memory cap`(_ type: ThreadType) async throws {
        let rig = try ClientRig()
        var history = (1...2_500).map { textRow("s1", seq: $0) }
        history[0] = EventRow(sessionId: "s1", seq: 1, ts: 1, event: user("first round"))
        history[1] = EventRow(sessionId: "s1", seq: 2, ts: 2, event: todoWrite("old-todo", [("Keep the early task", "completed")]))
        history[2] = EventRow(sessionId: "s1", seq: 3, ts: 3, event: .researchSource(ResearchSourceEvent(callId: "source", url: "https://example.com", agentId: "s1", agentLabel: "main", title: "Early source")))
        history[1_199] = EventRow(sessionId: "s1", seq: 1200, ts: 1200, event: .turnComplete(TurnCompleteEvent()))
        history[1_200] = EventRow(sessionId: "s1", seq: 1201, ts: 1201, event: user("second round", newPass: true))
        history[1_201] = EventRow(sessionId: "s1", seq: 1202, ts: 1202, event: todoWrite("new-todo", [("Keep the current task", "in_progress")]))
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [sampleSession("s1", threadType: type)])
        #expect(await rig.wait { rig.client.hasShell })
        await rig.client.openThread("s1")
        let tail = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: tail.id, result: json(EventsPage(rows: Array(history.suffix(300)), moreBefore: true, moreAfter: false, reset: false, subscribed: true)))
        let firstPage = try #require(await rig.waitForRequest(fake, "session.events", count: 2))
        #expect(rig.client.threads["s1"]?.isLoading == false)
        #expect(rig.client.threads["s1"]?.isLoadingHistory == true)
        #expect(rig.client.threads["s1"]?.rows.count == 300)
        #expect(firstPage.params["beforeSeq"] == .number(2201))
        fake.deliver(#"{"push":"events","sessionId":"s1","rows":\#(json([textRow("s1", seq: 2501)]))}"#)
        var count = 2
        while true {
            let request = try #require(await rig.waitForRequest(fake, "session.events", count: count))
            guard case .number(let raw)? = request.params["beforeSeq"] else { Issue.record("not an older page"); break }
            let before = Int(raw)
            let page = Array(history.filter { $0.seq < before }.suffix(200))
            fake.answer(id: request.id, result: json(EventsPage(rows: page, moreBefore: page.first?.seq != 1, moreAfter: false, reset: false)))
            if page.first?.seq == 1 { break }
            count += 1
        }
        #expect(await rig.wait { rig.client.threads["s1"]?.isLoadingHistory == false })
        let state = try #require(rig.client.threads["s1"])
        #expect(state.rows.count == 2501)
        #expect(state.moreBefore == false)
        #expect(state.fold.board.rounds.first?.first?.content == "Keep the early task")
        #expect(state.fold.board.todos.first?.content == "Keep the current task")
        #expect(state.fold.board.sources.first?.title == "Early source")
        fake.deliver(#"{"push":"events","sessionId":"s1","rows":\#(json([textRow("s1", seq: 2502)]))}"#)
        #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 2502 })
        #expect(rig.client.threads["s1"]?.fold.board.rounds.count == 1)
        await rig.client.stop()
    }

    @Test func `a board folds the history the cache holds before asking the host`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...800).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [sampleSession("s1")])
        #expect(await rig.wait { rig.client.hasShell })
        await rig.client.openThread("s1")
        #expect(rig.client.threads["s1"]?.rows.first?.seq == 501)
        let resume = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: resume.id, result: json(EventsPage(rows: [], moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 800 && rig.client.threads["s1"]?.isLoadingHistory == false })
        #expect(rig.client.threads["s1"]?.moreBefore == false)
        // The cache held it all: the host was asked only for the resume.
        #expect(rig.sent(fake, "session.events").count == 1)
        await rig.client.stop()
    }

    @Test func `a board's history joins above and every row on screen keeps the key it is drawn under`() async throws {
        let cache = try SessionCache.inMemory()
        // The tail the screen opens on starts inside a reply: its first pieces are in the history.
        let log = (1...800).map { seq in
            guard (499...505).contains(seq) else { return textRow("s1", seq: seq) }
            return EventRow(sessionId: "s1", seq: seq, ts: seq, event: .assistantText(AssistantTextEvent(text: "\(seq) ", delta: true, msgId: "long", blockIndex: 0)))
        }
        try await cache.store("env_test", sessionId: "s1", rows: log, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [sampleSession("s1")])
        #expect(await rig.wait { rig.client.hasShell })
        await rig.client.openThread("s1")
        let drawn = try #require(rig.client.threads["s1"]?.entries.map(\.key))
        #expect(drawn.first == 501)
        let resume = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: resume.id, result: json(EventsPage(rows: [], moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 800 && rig.client.threads["s1"]?.isLoadingHistory == false })
        #expect(Array(rig.client.threads["s1"]!.entries.map(\.key).suffix(drawn.count)) == drawn)
        await rig.client.stop()
    }

    @Test func `a board's history goes into the cache, and a drop mid-load goes on from the page it reached`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let first = await rig.sockets.socket(0)
        first.hello()
        await rig.answerShell(first, sessions: [sampleSession("s1")])
        #expect(await rig.wait { rig.client.hasShell })
        await rig.client.openThread("s1")
        let tail = try #require(await rig.waitForRequest(first, "session.events"))
        first.answer(id: tail.id, result: json(EventsPage(rows: (301...600).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: false, subscribed: true)))
        let page = try #require(await rig.waitForRequest(first, "session.events", count: 2))
        #expect(page.params["beforeSeq"] == .number(301))
        first.answer(id: page.id, result: json(EventsPage(rows: (101...300).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: false)))
        let cut = try #require(await rig.waitForRequest(first, "session.events", count: 3))
        #expect(cut.params["beforeSeq"] == .number(101))

        first.serverClose(code: 1006)
        #expect(await rig.wait { rig.client.status.transport == .reconnecting })
        await rig.clock.advance(ms: 750)
        let second = await rig.sockets.socket(1)
        second.hello()
        await rig.answerShell(second, sessions: [sampleSession("s1")])
        let resume = try #require(await rig.waitForRequest(second, "session.events"))
        second.answer(id: resume.id, result: json(EventsPage(rows: [], moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        // Rows 101...300 came before the drop: the load asks only for what is still missing.
        let rest = try #require(await rig.waitForRequest(second, "session.events", count: 2))
        #expect(rest.params["beforeSeq"] == .number(101))
        second.answer(id: rest.id, result: json(EventsPage(rows: (1...100).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 600 && rig.client.threads["s1"]?.isLoadingHistory == false })
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...600))
        #expect(await rig.waitAsync { (try? await rig.cache.oldestSeq("env_test", sessionId: "s1")) == 1 })
        await rig.client.stop()
    }

    @Test func `a reconnect whose resume fails leaves an empty thread loading`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let first = await rig.sockets.socket(0)
        first.hello()
        await rig.answerShell(first, sessions: [clientSession("s1")])
        #expect(await rig.wait { rig.client.status.fresh })
        await rig.client.openThread("s1")
        let events = try #require(await rig.waitForRequest(first, "session.events"))
        first.refuse(id: events.id, error: "replay failed")
        first.serverClose(code: 1006)
        #expect(await rig.wait { rig.client.status.transport == .reconnecting })
        await rig.clock.advance(ms: 750)
        let second = await rig.sockets.socket(1)
        second.hello()
        await rig.answerShell(second, sessions: [clientSession("s1")])
        let resume = try #require(await rig.waitForRequest(second, "session.events"))
        second.refuse(id: resume.id, error: "replay failed")
        try await Task.sleep(for: .milliseconds(60))
        // Ended here, an empty thread read as loaded and empty.
        #expect(rig.client.threads["s1"]?.rows.isEmpty == true)
        #expect(rig.client.threads["s1"]?.isLoading == true)
        #expect(rig.client.threads["s1"]?.isLive == false)
        await rig.client.stop()
    }

    @Test func `a stalled history page leaves the board marked incomplete and keeps the tail`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [sampleSession("s1")])
        #expect(await rig.wait { rig.client.hasShell })
        await rig.client.openThread("s1")
        let tail = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: tail.id, result: json(EventsPage(rows: (701...1000).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: false, subscribed: true)))
        let older = try #require(await rig.waitForRequest(fake, "session.events", count: 2))
        fake.answer(id: older.id, result: json(EventsPage(rows: [], moreBefore: true, moreAfter: false, reset: false)))
        #expect(await rig.wait { rig.client.threads["s1"]?.historyError != nil })
        #expect(rig.client.threads["s1"]?.moreBefore == true)
        #expect(rig.client.threads["s1"]?.rows.count == 300)
        #expect(rig.client.threads["s1"]?.isLoadingHistory == false)
        await rig.client.stop()
    }

    @Test func `sessions pushes merge newest first and removals drop the thread`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1", updatedAt: 1), clientSession("s2", updatedAt: 2)])
        #expect(await rig.wait { rig.client.currentSessions.count == 2 })
        #expect(rig.client.currentSessions.map(\.id) == ["s2", "s1"])
        fake.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("s1", title: "Renamed", updatedAt: 9)]))}"#)
        #expect(await rig.wait { rig.client.currentSessions.first?.title == "Renamed" })
        await rig.client.openThread("s2")
        fake.deliver(#"{"push":"session-removed","sessionIds":["s2"]}"#)
        #expect(await rig.wait { rig.client.currentSessions.count == 1 })
        #expect(rig.client.threads["s2"] == nil)
        #expect(!rig.client.subscriptions.has("s2"))
    }

    @Test func `a moved push records the destination for the root and each subagent, then the sessions are gone`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("root", updatedAt: 2), clientSession("child", updatedAt: 1), clientSession("other", updatedAt: 3)])
        #expect(await rig.wait { rig.client.currentSessions.count == 3 })
        await rig.client.openThread("root")
        let before = Int(Date().timeIntervalSince1970 * 1000)
        fake.deliver(#"{"push":"session-moved","id":"root","sessionIds":["root","child"],"to":"env_mac"}"#)
        #expect(await rig.wait { rig.client.currentSessions.count == 1 })
        #expect(rig.client.currentSessions.map(\.id) == ["other"])
        #expect(rig.client.threads["root"] == nil)
        let record = try #require(rig.client.moved["root"])
        #expect(record.to == "env_mac")
        #expect(record.sessionId == "root")
        #expect(record.subagents == ["child"])
        #expect(record.at >= before)
        #expect(rig.client.moved["child"] == record)
        #expect(rig.client.moved["other"] == nil)
        // Moved back: listed here again, the record goes.
        fake.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("root", updatedAt: 9)]))}"#)
        #expect(await rig.wait { rig.client.currentSessions.count == 2 })
        #expect(rig.client.moved["root"] == nil)
        #expect(rig.client.moved["child"] == record)
    }

    @Test func `a body comes from the host once and from the cache after`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [])
        #expect(await rig.wait { rig.client.hasShell })
        let fetching = Task { await rig.client.body(sessionId: "s1", seq: 8) }
        let request = try #require(await rig.waitForRequest(fake, "session.rowBody"))
        #expect(request.params == .object(["sessionId": .string("s1"), "seq": .number(8)]))
        fake.answer(id: request.id, result: json(["row": textRow("s1", seq: 8, text: "the whole body")]))
        let row = await fetching.value
        if case .assistantText(let text)? = row?.event { #expect(text.text == "the whole body") } else { Issue.record("no body") }
        let again = await rig.client.body(sessionId: "s1", seq: 8)
        #expect(again == row)
        #expect(rig.sent(fake, "session.rowBody").count == 1)
    }

    // MARK: - the return flow

    @Test func `a painted tail is not loading; only an empty thread is`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...10).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        await rig.client.openThread("s1")
        #expect(rig.client.threads["s1"]?.isLoading == false)
        #expect(rig.client.threads["s1"]?.rows.count == 10)
        await rig.client.openThread("s9")
        #expect(rig.client.threads["s9"]?.isLoading == true)
    }

    @Test func `a session.list walk cut short counts no complete list; a whole one does`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        let workspaces = try #require(await rig.waitForRequest(fake, "workspace.list"))
        fake.answer(id: workspaces.id, result: json([sampleWorkspace("w1")]))
        let projects = try #require(await rig.waitForRequest(fake, "project.list"))
        fake.answer(id: projects.id, result: json([sampleProject("p1")]))
        let changes = try #require(await rig.waitForRequest(fake, "session.changes"))
        fake.answer(id: changes.id, result: json(SessionChanges(reset: true, seq: 1, generation: "g0")))
        let first = try #require(await rig.waitForRequest(fake, "session.list"))
        fake.answer(id: first.id, result: json(SessionPage(sessions: [clientSession("s1")], cursor: "c2")))
        let second = try #require(await rig.waitForRequest(fake, "session.list", count: 2))
        #expect(second.params["cursor"] == .string("c2"))
        fake.refuse(id: second.id, error: "internal: gone")
        // The walk ended early: the shell is up, but no list was whole.
        #expect(await rig.wait { rig.client.hasShell })
        #expect(rig.client.completeLists == 0)
        // The next session lists whole (the cursor was dropped), and that one counts.
        fake.deliver(#"{"push":"resync"}"#)
        for method in ["workspace.list", "project.list"] {
            let sent = try #require(await rig.waitForRequest(fake, method, count: 2))
            fake.answer(id: sent.id, result: method == "workspace.list" ? json([sampleWorkspace("w1")]) : json([sampleProject("p1")]))
        }
        let again = try #require(await rig.waitForRequest(fake, "session.changes", count: 2))
        fake.answer(id: again.id, result: json(SessionChanges(reset: true, seq: 2, generation: "g0")))
        // The live pages alone: the archived walk asks beside them.
        var live: [(id: String, method: String, params: JSONValue)] = []
        #expect(await rig.wait {
            live = rig.sent(fake, "session.list").filter { $0.params["archived"] != .bool(true) }
            return live.count >= 3
        })
        let whole = try #require(live.count >= 3 ? live[2] : nil)
        fake.answer(id: whole.id, result: json(SessionPage(sessions: [clientSession("s1"), clientSession("s2")], cursor: nil)))
        #expect(await rig.wait { rig.client.completeLists == 1 })
    }

    @Test func `a watched thread's placing stamp moves only when its place does; the lists' stamp on their push`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1"), clientSession("s2")])
        #expect(await rig.wait { rig.client.completeLists == 1 })
        #expect(rig.client.watchPlacing("s1") == BareSettle.placing(of: clientSession("s1")))
        #expect(rig.client.watchPlacing("s9") == nil)
        let stamp = rig.client.placingStamp
        let catalog = rig.client.catalogStamp
        // Another thread's push, and the watched one's that moves nothing of its place: no stamp.
        fake.deliver(json(ServerPush.sessions(SessionsPush(sessions: [clientSession("s2", title: "Renamed", updatedAt: 5), clientSession("s1", title: "Also renamed", updatedAt: 6)]))))
        #expect(await rig.wait { rig.client.session("s1")?.title == "Also renamed" })
        #expect(rig.client.placingStamp == stamp)
        // The watched thread named for the first time (s9 lands), and moved into a project: the stamp moves.
        let moved = sampleSession("s1", projectId: "p2", updatedAt: 7, threadType: .chat)
        fake.deliver(json(ServerPush.sessions(SessionsPush(sessions: [clientSession("s9", updatedAt: 8), moved]))))
        #expect(await rig.wait { rig.client.session("s9") != nil && rig.client.session("s1")?.projectId == "p2" })
        #expect(rig.client.placingStamp > stamp)
        #expect(rig.client.watchPlacing("s9") != nil)
        // The workspaces push moves the lists' stamp.
        #expect(rig.client.catalogStamp == catalog)
        fake.deliver(#"{"push":"workspaces","workspaces":\#(json([sampleWorkspace("w1"), sampleWorkspace("w2")]))}"#)
        #expect(await rig.wait { rig.client.catalogStamp > catalog })
    }

    @Test func `on a new session the open thread catches up before the shell has listed`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...50).map { textRow("s1", seq: $0) }, moreBefore: true)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        await rig.client.openThread("s1")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        // The shell's three requests stay unanswered while the thread resumes.
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        #expect(events.params == .object(["sessionId": .string("s1"), "afterSeq": .number(50), "afterTs": .number(1_700_000_000_050), "subscribe": .bool(true)]))
        fake.answer(id: events.id, result: json(EventsPage(rows: (51...55).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 55 })
        #expect(rig.client.threads["s1"]?.isLive == true)
        #expect(rig.client.status.fresh == false)
        #expect(rig.client.hasShell == false)
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        #expect(await rig.wait { rig.client.status.fresh })
    }

    @Test func `the open of a kept thread is one transcript ask, and a push after it folds once`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...50).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        #expect(await rig.wait { rig.client.status.fresh })
        rig.client.visibleThread = "s1"
        await rig.client.openThread("s1")
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        #expect(events.params == .object(["sessionId": .string("s1"), "afterSeq": .number(50), "afterTs": .number(1_700_000_000_050), "subscribe": .bool(true), "shown": .bool(true)]))
        // The host subscribed before it read: a row it pushed meanwhile is in the page as well.
        fake.deliver(#"{"push":"events","sessionId":"s1","rows":\#(json([textRow("s1", seq: 52)]))}"#)
        fake.answer(id: events.id, result: json(EventsPage(rows: (51...52).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.isLive == true })
        fake.deliver(#"{"push":"events","sessionId":"s1","rows":\#(json([textRow("s1", seq: 52), textRow("s1", seq: 53)]))}"#)
        #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 53 })
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...53))
        #expect(rig.sent(fake, "session.events").count == 1)
        #expect(rig.sent(fake, "session.subscribe").isEmpty)
        await rig.client.stop()
    }

    @Test func `the thread on screen resumes ahead of the other open ones`() async throws {
        let cache = try SessionCache.inMemory()
        for id in ["s1", "s2", "s3"] {
            try await cache.store("env_test", sessionId: id, rows: (1...5).map { textRow(id, seq: $0) }, moreBefore: false)
        }
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        for id in ["s1", "s2", "s3"] { await rig.client.openThread(id) }
        rig.client.visibleThread = "s3"
        let fake = await rig.sockets.socket(0)
        fake.hello()
        let first = try #require(await rig.waitForRequest(fake, "session.events"))
        #expect(first.params == .object(["sessionId": .string("s3"), "afterSeq": .number(5), "afterTs": .number(1_700_000_000_005), "subscribe": .bool(true), "shown": .bool(true)]))
        // It leaves ahead of the shell's lists.
        _ = try #require(await rig.waitForRequest(fake, "workspace.list"))
        let methods = fake.sentRequests.map(\.method)
        let shownAsk = try #require(methods.firstIndex(of: "session.events"))
        let shellAsk = try #require(methods.firstIndex(of: "workspace.list"))
        #expect(shownAsk < shellAsk)
        #expect(rig.sent(fake, "session.subscribe").isEmpty)
    }

    @Test func `rows land with motion only on the thread on screen; elsewhere quietly`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...5).map { textRow("s1", seq: $0) }, moreBefore: false)
        try await cache.store("env_test", sessionId: "s2", rows: (1...5).map { textRow("s2", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        var quiet = 0
        rig.client.quietly = { body in
            quiet += 1
            body()
        }
        await rig.client.start()
        await rig.client.openThread("s1")
        await rig.client.openThread("s2")
        #expect(quiet == 2, "the first paint of each thread lands quietly")
        rig.client.visibleThread = "s1"
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1"), clientSession("s2")])
        // Both threads resume in one batch: one subscribing read each.
        for n in 1...2 {
            let events = try #require(await rig.waitForRequest(fake, "session.events", count: n))
            let id = events.params.objectValue?["sessionId"]?.stringValue ?? ""
            fake.answer(id: events.id, result: json(EventsPage(rows: [textRow(id, seq: 6)], moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        }
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 6 && rig.client.threads["s2"]?.rows.count == 6 })
        #expect(await rig.wait { rig.client.status.fresh })
        let afterCatchUp = quiet
        fake.deliver(#"{"push":"events","sessionId":"s1","rows":\#(json([textRow("s1", seq: 7)]))}"#)
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 7 })
        #expect(quiet == afterCatchUp, "the thread on screen publishes with the view's own motion")
        fake.deliver(#"{"push":"events","sessionId":"s2","rows":\#(json([textRow("s2", seq: 7)]))}"#)
        #expect(await rig.wait { rig.client.threads["s2"]?.rows.count == 7 })
        #expect(quiet == afterCatchUp + 1, "a thread nobody is looking at publishes quietly")
    }

    @Test func `a catch-up that confirms the list republishes nothing`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.replaceWorkspaces("env_test", [sampleWorkspace("w1")])
        try await cache.replaceProjects("env_test", [sampleProject("p1")])
        try await cache.upsertSessions("env_test", [clientSession("s3", updatedAt: 5), clientSession("s1", updatedAt: 2)])
        let rig = try ClientRig(cache: cache)
        var quiet = 0
        rig.client.quietly = { body in
            quiet += 1
            body()
        }
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s3", updatedAt: 5), clientSession("s1", updatedAt: 2)])
        #expect(await rig.wait { rig.client.status.fresh })
        #expect(quiet == 0, "nothing changed, nothing moved")
        fake.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("s1", updatedAt: 9)]))}"#)
        #expect(await rig.wait { quiet == 1 }, "a list nobody is looking at changes quietly")
        #expect(rig.client.listedSessions.first?.id == "s1")
        rig.client.listVisible = true
        fake.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("s3", updatedAt: 12)]))}"#)
        #expect(await rig.wait { rig.client.listedSessions.first?.id == "s3" })
        #expect(quiet == 2, "a new order lands quietly on Home too")
        fake.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("s4", updatedAt: 14)]))}"#)
        #expect(await rig.wait { rig.client.listedSessions.first?.id == "s4" })
        #expect(quiet == 2, "a thread that comes moves with Home's own motion")
    }

    // MARK: - the list reconciles from its cursor

    @Test func `a saved cursor reconciles the list with one session.changes and no session.list`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.upsertSessions("env_test", [clientSession("s1", updatedAt: 5), clientSession("s2", updatedAt: 2)])
        try await cache.store("env_test", sessionId: "s2", rows: (1...5).map { textRow("s2", seq: $0) }, moreBefore: false)
        try await cache.setCursor("env_test", ListCursor(seq: 10, generation: "g1"))
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        #expect(rig.client.shellSource == .cache)
        #expect(rig.client.listCursor == ListCursor(seq: 10, generation: "g1"))
        await rig.client.openThread("s2")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        let changes = try #require(await rig.waitForRequest(fake, "session.changes"))
        #expect(changes.params == .object(["afterSeq": .number(10), "generation": .string("g1")]))
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: events.id, result: json(EventsPage(rows: [], moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        await rig.answerShell(fake, sessions: [], changes: SessionChanges(reset: false, seq: 12, generation: "g1", sessions: [clientSession("s1", title: "Renamed", updatedAt: 5)], removed: ["s2"]))
        #expect(await rig.wait { rig.client.status.fresh })
        #expect(rig.sent(fake, "session.list").isEmpty, "a cursor never lists whole")
        #expect(rig.client.shellSource == .changes)
        #expect(rig.client.hasShell)
        // The changed meta updated in place; the removed one took its thread and subscription with it.
        #expect(rig.client.currentSessions.map(\.id) == ["s1"])
        #expect(rig.client.session("s1")?.title == "Renamed")
        #expect(rig.client.threads["s2"] == nil)
        #expect(!rig.client.subscriptions.has("s2"))
        #expect(rig.client.listCursor == ListCursor(seq: 12, generation: "g1"))
        #expect(await rig.waitAsync { (try? await cache.cursor("env_test")) == ListCursor(seq: 12, generation: "g1") })
        #expect(await rig.waitAsync { (try? await cache.shell("env_test"))?.sessions.map(\.id) == ["s1"] })
    }

    @Test func `a reconcile that confirms the list republishes nothing`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.upsertSessions("env_test", [clientSession("s1", updatedAt: 5), clientSession("s2", updatedAt: 2)])
        // The workspaces and projects the rig answers, so they confirm the cache too.
        try await cache.replaceWorkspaces("env_test", [sampleWorkspace("w1")])
        try await cache.replaceProjects("env_test", [sampleProject("p1")])
        try await cache.setCursor("env_test", ListCursor(seq: 10, generation: "g1"))
        let rig = try ClientRig(cache: cache)
        var quiet = 0
        rig.client.quietly = { body in
            quiet += 1
            body()
        }
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [], changes: SessionChanges(reset: false, seq: 10, generation: "g1", sessions: [], removed: []))
        #expect(await rig.wait { rig.client.status.fresh })
        #expect(rig.client.shellSource == .changes)
        #expect(rig.client.currentSessions.map(\.id) == ["s1", "s2"])
        #expect(quiet == 0, "nothing changed, nothing moved")
    }

    @Test func `a reset answer lists whole and keeps the head as the cursor`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.upsertSessions("env_test", [clientSession("s1", updatedAt: 5), clientSession("s9", updatedAt: 1)])
        try await cache.setCursor("env_test", ListCursor(seq: 10, generation: "g1"))
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        let changes = try #require(await rig.waitForRequest(fake, "session.changes"))
        #expect(changes.params["generation"] == .string("g1"))
        #expect(rig.sent(fake, "session.list").isEmpty, "with a cursor the whole list is asked only after a reset")
        await rig.answerShell(fake, sessions: [clientSession("s1", updatedAt: 5), clientSession("s2", updatedAt: 7)], changes: SessionChanges(reset: true, seq: 30, generation: "g2"))
        #expect(await rig.wait { rig.client.status.fresh })
        #expect(rig.client.shellSource == .list)
        #expect(rig.client.currentSessions.map(\.id) == ["s2", "s1"], "the whole walk replaced the list; s9 was not listed and is gone")
        #expect(rig.client.listCursor == ListCursor(seq: 30, generation: "g2"))
        #expect(await rig.waitAsync { (try? await cache.cursor("env_test")) == ListCursor(seq: 30, generation: "g2") })
    }

    @Test func `no cursor asks for the head beside the whole list and stores it`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        #expect(rig.client.shellSource == .none)
        #expect(rig.client.listCursor == nil)
        let fake = await rig.sockets.socket(0)
        fake.hello()
        let changes = try #require(await rig.waitForRequest(fake, "session.changes"))
        #expect(changes.params == .object(["afterSeq": .number(0)]))
        #expect(await rig.waitForRequest(fake, "session.list") != nil, "the first page goes out alongside: no extra round trip")
        await rig.answerShell(fake, sessions: [clientSession("s1")], changes: SessionChanges(reset: true, seq: 5, generation: "g1"))
        #expect(await rig.wait { rig.client.status.fresh })
        #expect(rig.client.shellSource == .list)
        #expect(rig.client.currentSessions.map(\.id) == ["s1"])
        #expect(rig.client.listCursor == ListCursor(seq: 5, generation: "g1"))
        #expect(await rig.waitAsync { (try? await rig.cache.cursor("env_test")) == ListCursor(seq: 5, generation: "g1") })
    }

    @Test func `a host without session.changes lists whole and leaves no cursor`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.setCursor("env_test", ListCursor(seq: 10, generation: "g1"))
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        let changes = try #require(await rig.waitForRequest(fake, "session.changes"))
        fake.refuse(id: changes.id, error: "unknown method session.changes")
        await rig.answerShell(fake, sessions: [clientSession("s1")], changes: nil)
        #expect(await rig.wait { rig.client.status.fresh })
        #expect(rig.client.shellSource == .list)
        #expect(rig.client.currentSessions.map(\.id) == ["s1"])
        #expect(rig.client.listCursor == nil)
        #expect(await rig.waitAsync { (try? await cache.cursor("env_test")) == nil })
    }

    @Test func `the thread on screen stays seen when its rows land before its meta`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.upsertSessions("env_test", [clientSession("s1", updatedAt: 5)])
        try await cache.store("env_test", sessionId: "s1", rows: (1...5).map { textRow("s1", seq: $0) }, moreBefore: false)
        try await cache.markSeen("env_test", sessionId: "s1", at: 5, seq: 5)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        rig.client.visibleThread = "s1"
        await rig.client.openThread("s1")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: events.id, result: json(EventsPage(rows: (6...8).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 8 })
        // The rows are on screen; the mark follows them, still against the old meta.
        #expect(rig.client.currentSeen["s1"] == SeenMark(at: 5, seq: 8))
        await rig.answerShell(fake, sessions: [clientSession("s1", updatedAt: 9)])
        #expect(await rig.wait { rig.client.status.fresh })
        // The fresh meta re-marks the thread the person is looking at.
        #expect(rig.client.currentSeen["s1"] == SeenMark(at: 9, seq: 8))
        #expect(await rig.waitAsync { (try? await cache.seen("env_test"))?["s1"] == SeenMark(at: 9, seq: 8) })
        // A thread nobody is looking at is left as it was.
        fake.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("s2", updatedAt: 11)]))}"#)
        #expect(await rig.wait { rig.client.session("s2") != nil })
        #expect(rig.client.currentSeen["s2"] == nil)
    }

    @Test func `a reset page lands quietly even on the thread on screen`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...20).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        var quiet = 0
        rig.client.quietly = { body in
            quiet += 1
            body()
        }
        await rig.client.start()
        rig.client.visibleThread = "s1"
        await rig.client.openThread("s1")
        #expect(quiet == 1, "the first paint from the cache")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        #expect(await rig.wait { rig.client.hasShell })
        let listed = quiet   // the list, which nobody is looking at, landed quietly
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: events.id, result: json(EventsPage(rows: (900...905).map { textRow("s1", seq: $0) }, moreBefore: true, moreAfter: false, reset: true, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.first?.seq == 900 })
        #expect(quiet == listed + 1, "a replaced tail is a fresh paint, not rows arriving")
        fake.deliver(#"{"push":"events","sessionId":"s1","rows":\#(json([textRow("s1", seq: 906)]))}"#)
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.count == 7 })
        #expect(quiet == listed + 1, "rows arriving on the thread on screen keep the view's motion")
    }

    @Test func `rows missed while away land as a page with no motion, and rows arriving after it with the view's own`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.upsertSessions("env_test", [clientSession("s1")])
        try await cache.store("env_test", sessionId: "s1", rows: (1...3).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        var quiet = 0
        rig.client.quietly = { body in
            quiet += 1
            body()
        }
        await rig.client.start()
        rig.client.visibleThread = "s1"
        await rig.client.openThread("s1")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        #expect(await rig.wait { rig.client.hasShell })
        let listed = quiet, pages = rig.client.threads["s1"]?.pages ?? 0
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: events.id, result: json(EventsPage(rows: (4...9).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 9 })
        #expect(rig.client.threads["s1"]?.pages == pages + 1)
        #expect(quiet == listed + 1, "missed rows are not rows arriving")
        fake.deliver(#"{"push":"events","sessionId":"s1","rows":\#(json([textRow("s1", seq: 10)]))}"#)
        #expect(await rig.wait { rig.client.threads["s1"]?.cursor == 10 })
        #expect(rig.client.threads["s1"]?.pages == pages + 1)
        #expect(quiet == listed + 1)
        await rig.client.stop()
    }

    @Test func `the boot-resume push surfaces once per boot, across launches`() async throws {
        let cache = try SessionCache.inMemory()
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        #expect(rig.client.bootResume == nil)
        fake.deliver(#"{"push":"boot-resume","count":3,"at":1700}"#)
        #expect(await rig.wait { rig.client.bootResume == BootResumeNotice(count: 3, at: 1700) })
        rig.client.dismissBootResume()
        #expect(rig.client.bootResume == nil)
        // The host repeats it after every hello; the same boot shows nothing.
        fake.deliver(#"{"push":"boot-resume","count":3,"at":1700}"#)
        fake.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("s1", title: "after the repeat")]))}"#)
        #expect(await rig.wait { rig.client.session("s1")?.title == "after the repeat" })
        #expect(rig.client.bootResume == nil)
        // Another boot surfaces again.
        fake.deliver(#"{"push":"boot-resume","count":1,"at":1800}"#)
        #expect(await rig.wait { rig.client.bootResume == BootResumeNotice(count: 1, at: 1800) })
        await rig.client.stop()
        // The next launch on the same cache still knows that boot.
        let next = try ClientRig(cache: cache)
        await next.client.start()
        let socket = await next.sockets.socket(0)
        socket.hello()
        socket.deliver(#"{"push":"boot-resume","count":1,"at":1800}"#)
        socket.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("s1", title: "next launch")]))}"#)
        #expect(await next.wait { next.client.session("s1")?.title == "next launch" })
        #expect(next.client.bootResume == nil)
        await next.client.stop()
    }

    @Test func `a peeked tail refreshes once the thread's meta moves past it`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.upsertSessions("env_test", [clientSession("s1", updatedAt: 5)])
        try await cache.store("env_test", sessionId: "s1", rows: (1...3).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        // No socket yet: the cache is the answer.
        #expect(seqs(await rig.client.peekTail("s1")) == [1, 2, 3])
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1", updatedAt: 5)])
        #expect(await rig.wait { rig.client.status.fresh })
        // The socket is up and the tail was never fetched for this meta: one page from the host.
        let peeking = Task { await rig.client.peekTail("s1") }
        let first = try #require(await rig.waitForRequest(fake, "session.events"))
        #expect(first.params == .object(["sessionId": .string("s1"), "tail": .number(24)]))
        fake.answer(id: first.id, result: json(EventsPage(rows: (1...4).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false)))
        #expect(seqs(await peeking.value) == [1, 2, 3, 4])
        // The same meta again: the cache, no request.
        #expect(seqs(await rig.client.peekTail("s1")) == [1, 2, 3, 4])
        #expect(rig.sent(fake, "session.events").count == 1)
        // The thread moved on (a second approval): the tail is fetched again.
        fake.deliver(#"{"push":"sessions","sessions":\#(json([clientSession("s1", updatedAt: 9)]))}"#)
        #expect(await rig.wait { rig.client.session("s1")?.updatedAt == 9 })
        let again = Task { await rig.client.peekTail("s1") }
        let second = try #require(await rig.waitForRequest(fake, "session.events", count: 2))
        fake.answer(id: second.id, result: json(EventsPage(rows: (1...5).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false)))
        #expect(seqs(await again.value) == [1, 2, 3, 4, 5])
        #expect(await rig.waitAsync { (try? await cache.cursor("env_test", sessionId: "s1")) == 5 })
    }

    @Test func `an incoming meta equal to the one held publishes nothing, calls no observer and writes no cache`() async throws {
        let cache = try SessionCache.inMemory()
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1", updatedAt: 5)])
        #expect(await rig.wait { rig.client.session("s1") != nil })
        await rig.client.cacheWrites.drained()
        // A copy in the cache that the equal meta would overwrite if it wrote.
        try await cache.upsertSessions("env_test", [clientSession("s1", title: "Only in the cache", updatedAt: 5)])
        var observed: [[String]] = []
        rig.client.sessionObserver = { _, metas in observed.append(metas.map(\.id)) }
        // A list on screen, so a publish would land at once and not 250 ms later.
        rig.client.listVisible = true
        let listed = rig.client.listedSessions
        let listChanged = Mutex(false)
        withObservationTracking { _ = rig.client.listedSessions } onChange: { listChanged.withLock { $0 = true } }
        fake.deliver(json(ServerPush.sessions(SessionsPush(sessions: [clientSession("s1", updatedAt: 5)]))))
        // A push behind it that touches no session: once it lands, the meta was handled.
        fake.deliver(json(ServerPush.workspaces(WorkspacesPush(workspaces: [sampleWorkspace("w1"), sampleWorkspace("w2")]))))
        #expect(await rig.wait { rig.client.workspaces.count == 2 })
        #expect(!listChanged.withLock { $0 })
        #expect(rig.client.listedSessions == listed)
        #expect(rig.client.currentSessions == listed)
        #expect(observed.isEmpty)
        await rig.client.cacheWrites.drained()
        #expect(try await cache.shell("env_test").sessions.first { $0.id == "s1" }?.title == "Only in the cache")
        await rig.client.stop()
    }

    @Test func `a held paused thread's meta with the same status still ends Sending`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [sampleSession("s1", updatedAt: 5, threadType: .chat, status: .paused)])
        #expect(await rig.wait { rig.client.session("s1")?.status == .paused })
        await rig.client.openThread("s1")
        _ = rig.client.threads["s1"]?.beginSend(status: .paused, at: 5)
        #expect(rig.client.threads["s1"]?.sending == true)
        // The host holds the message: the status stays paused, the meta moves on.
        fake.deliver(json(ServerPush.sessions(SessionsPush(sessions: [sampleSession("s1", updatedAt: 6, threadType: .chat, status: .paused)]))))
        #expect(await rig.wait { rig.client.threads["s1"]?.sending == false })
        #expect(rig.client.threads["s1"]?.sentAt == nil)
        await rig.client.stop()
    }

    @Test func `a thread whose type is not known yet is never trimmed, and trims once its meta says chat`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        // Opened before the list names it.
        await rig.client.openThread("s1")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [])
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: events.id, result: json(EventsPage(rows: [textRow("s1", seq: 1)], moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.isLive == true })
        let past = threadRowsInMemory + threadRowsSlack + 100
        for start in stride(from: 2, through: past, by: 500) {
            let rows = (start..<min(start + 500, past + 1)).map { textRow("s1", seq: $0) }
            fake.deliver(json(ServerPush.events(EventsPush(sessionId: "s1", rows: rows))))
        }
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.last?.seq == past })
        #expect(rig.client.threads["s1"]?.rows.count == past)
        // The meta lands: a chat, so the next row past the slack cuts it back.
        fake.deliver(json(ServerPush.sessions(SessionsPush(sessions: [clientSession("s1", updatedAt: 9)]))))
        #expect(await rig.wait { rig.client.session("s1") != nil })
        fake.deliver(json(ServerPush.events(EventsPush(sessionId: "s1", rows: [textRow("s1", seq: past + 1)]))))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.last?.seq == past + 1 })
        #expect(rig.client.threads["s1"]?.rows.count == threadRowsInMemory)
        await rig.client.stop()
    }

    @Test func `a resume that fails leaves an empty thread loading, and the next page ends it`() async throws {
        let rig = try ClientRig()
        await rig.client.start()
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        #expect(await rig.wait { rig.client.status.fresh })
        // Opened with the socket up and nothing cached: the open asks for its own page.
        await rig.client.openThread("s1")
        #expect(rig.client.threads["s1"]?.isLoading == true)
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.refuse(id: events.id, error: "replay failed")
        try await Task.sleep(for: .milliseconds(60))
        // No page came: the thread holds nothing and still says so, where it once read as loaded and empty.
        #expect(rig.client.threads["s1"]?.rows.isEmpty == true)
        #expect(rig.client.threads["s1"]?.isLoading == true)
        let retry = rig.client.subscriptions.resume("s1", tail: 300)
        let replay = try #require(await rig.waitForRequest(fake, "session.events", count: 2))
        fake.answer(id: replay.id, result: json(EventsPage(rows: (1...5).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: false, subscribed: true)))
        _ = try await retry.value
        #expect(rig.client.threads["s1"]?.isLoading == false)
        #expect(seqs(rig.client.threads["s1"]!.rows) == Array(1...5))
        await rig.client.stop()
    }

    @Test func `a reset page and the rows pushed after it reach the cache in that order`() async throws {
        let cache = try SessionCache.inMemory()
        try await cache.store("env_test", sessionId: "s1", rows: (1...20).map { textRow("s1", seq: $0) }, moreBefore: false)
        let rig = try ClientRig(cache: cache)
        await rig.client.start()
        await rig.client.openThread("s1")
        let fake = await rig.sockets.socket(0)
        fake.hello()
        await rig.answerShell(fake, sessions: [clientSession("s1")])
        let events = try #require(await rig.waitForRequest(fake, "session.events"))
        fake.answer(id: events.id, result: json(EventsPage(rows: (900...905).map { textRow("s1", seq: $0) }, moreBefore: false, moreAfter: false, reset: true, subscribed: true)))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.first?.seq == 900 })
        fake.deliver(json(ServerPush.events(EventsPush(sessionId: "s1", rows: (906...908).map { textRow("s1", seq: $0) }))))
        #expect(await rig.wait { rig.client.threads["s1"]?.rows.last?.seq == 908 })
        await rig.client.cacheWrites.drained()
        #expect(seqs(try await cache.tail("env_test", sessionId: "s1").rows) == Array(900...908))
        await rig.client.stop()
    }
}
