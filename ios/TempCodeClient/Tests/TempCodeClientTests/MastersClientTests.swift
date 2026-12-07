import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func mastersBrief(_ id: String, status: String = "running", failedStep: MasterBrief.FailedStep? = nil, failure: MasterBrief.Failure? = nil) -> MasterBrief {
    MasterBrief(id: id, title: "Master \(id)", status: status, line: "Two lanes left", lineAt: 1, needs: [], failedStep: failedStep, threads: [], failure: failure, updatedAt: 1, readAt: 1)
}

private func answer(_ briefs: MasterBrief...) -> String { json(MasterBriefs(masters: briefs, out: [])) }

/// A client on a fake socket and a manual clock, its key of `caps`.
@MainActor
private final class MastersRig {
    let sockets = FakeSocketFactory()
    let keys = InMemoryKeyStore()
    let clock = ManualClock(random: [0])
    let client: EnvironmentClient

    init(caps: [Capability] = [.read, .operate]) throws {
        try keys.set("tc_K1.secret", for: "env_test")
        let api = RemoteAPI { request in
            let body = #"{"ticket":"t","expiresIn":30}"#
            return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        let environment = PairedEnvironment(id: "env_test", name: "box", origin: URL(string: "https://box.example")!, caps: caps, keyId: "K1", keyName: "iphone", addedAt: 0)
        client = EnvironmentClient(environment: environment, keys: keys, cache: try SessionCache.inMemory(), api: api, connect: sockets.factory, clock: clock)
    }

    func open(caps: [String] = ["read", "operate"]) async -> FakeWebSocket {
        await client.start()
        let fake = await sockets.socket(0)
        fake.hello(caps: caps)
        _ = await eventually { self.client.status.transport == .open }
        return fake
    }

    /// The `n`th `batch.masters` the socket sent (from 1), once it is sent.
    func ask(_ fake: FakeWebSocket, _ n: Int) async -> String? {
        let sent = await eventually { fake.sentRequests.filter { $0.method == "batch.masters" }.count >= n }
        return sent ? fake.sentRequests.filter { $0.method == "batch.masters" }[n - 1].id : nil
    }

    func asks(_ fake: FakeWebSocket) -> Int { fake.sentRequests.filter { $0.method == "batch.masters" }.count }

    /// Lets every task the last step woke run its course.
    func settle() async {
        for _ in 0..<20 { await Task.yield() }
    }
}

@MainActor
@Suite struct MastersClientTests {
    @Test("a socket that opens asks batch.masters, and the answer is kept as heard") func asksOnOpen() async throws {
        let rig = try MastersRig()
        let fake = await rig.open()
        #expect(!rig.client.masters.answered)
        let id = try #require(await rig.ask(fake, 1))
        fake.answer(id: id, result: answer(mastersBrief("a"), mastersBrief("b")))
        #expect(await eventually { rig.client.masters.answered })
        #expect(rig.client.masters.briefs.map(\.id) == ["a", "b"])
        #expect(rig.client.masters.out == [])
    }

    @Test("a host that refuses it (one reached through a relay) has answered with nothing, and says nothing") func refusal() async throws {
        let rig = try MastersRig()
        let fake = await rig.open()
        let id = try #require(await rig.ask(fake, 1))
        fake.refuse(id: id, error: "unknown method: batch.masters")
        #expect(await eventually { rig.client.masters.answered })
        #expect(rig.client.masters.briefs.isEmpty)
        #expect(rig.client.masters.out == nil)
    }

    @Test("a host out of reach keeps its masters as last heard") func keptWhenDown() async throws {
        let rig = try MastersRig()
        let fake = await rig.open()
        fake.answer(id: try #require(await rig.ask(fake, 1)), result: answer(mastersBrief("a")))
        #expect(await eventually { rig.client.masters.briefs.count == 1 })
        fake.drop()
        #expect(await eventually { rig.client.status.transport != .open })
        #expect(!(await rig.client.loadMasters()))
        #expect(rig.client.masters.briefs.map(\.id) == ["a"])
    }

    @Test("the page on screen asks at once and every 45 s; off screen it stops") func renews() async throws {
        let rig = try MastersRig()
        let fake = await rig.open()
        fake.answer(id: try #require(await rig.ask(fake, 1)), result: answer())
        rig.client.showMasters(true)
        fake.answer(id: try #require(await rig.ask(fake, 2)), result: answer())
        await rig.settle()
        await rig.clock.advance(ms: Double(EnvironmentClient.mastersRenewMs - 1))
        await rig.settle()
        #expect(rig.asks(fake) == 2)
        await rig.clock.advance(ms: 1)
        fake.answer(id: try #require(await rig.ask(fake, 3)), result: answer(mastersBrief("a")))
        #expect(await eventually { rig.client.masters.briefs.count == 1 })
        rig.client.showMasters(false)
        await rig.clock.advance(ms: Double(EnvironmentClient.mastersRenewMs * 2))
        await rig.settle()
        #expect(rig.asks(fake) == 3)
    }

    @Test("while the page shows, a burst of pushes is one ask a second after the first; off screen none") func pushesAskOnce() async throws {
        let rig = try MastersRig()
        let fake = await rig.open()
        fake.answer(id: try #require(await rig.ask(fake, 1)), result: answer())
        // Off screen: a push asks nothing.
        fake.deliver(json(ServerPush.batch(BatchPush(state: BatchState.empty(masterId: "a")))))
        await rig.settle()
        await rig.clock.advance(ms: Double(EnvironmentClient.mastersSettleMs))
        await rig.settle()
        #expect(rig.asks(fake) == 1)
        rig.client.showMasters(true)
        fake.answer(id: try #require(await rig.ask(fake, 2)), result: answer())
        await rig.settle()
        fake.deliver(json(ServerPush.batch(BatchPush(state: BatchState.empty(masterId: "a")))))
        fake.deliver(json(ServerPush.sessionRemoved(SessionRemovedPush(sessionIds: ["x"]))))
        fake.deliver(json(ServerPush.batch(BatchPush(state: BatchState.empty(masterId: "b")))))
        #expect(await eventually { rig.client.mastersLater != nil })
        await rig.clock.advance(ms: Double(EnvironmentClient.mastersSettleMs - 1))
        await rig.settle()
        #expect(rig.asks(fake) == 2)
        await rig.clock.advance(ms: 1)
        fake.answer(id: try #require(await rig.ask(fake, 3)), result: answer(mastersBrief("a")))
        #expect(await eventually { rig.client.masters.briefs.count == 1 })
        await rig.settle()
        #expect(rig.asks(fake) == 3)
        rig.client.showMasters(false)
    }

    @Test("Run again sends the board's words to the master and drops the step's line until it fails again") func runAgain() async throws {
        let rig = try MastersRig()
        let fake = await rig.open()
        let failed = mastersBrief("a", failedStep: .init(name: "Gate", at: 5))
        fake.answer(id: try #require(await rig.ask(fake, 1)), result: answer(failed))
        #expect(await eventually { rig.client.masters.answered })
        #expect(MastersPage.needsOf(rig.client.masters.held[0], now: 10).count == 1)
        let run = Task { try await rig.client.runStepAgain(masterId: "a", step: "Gate") }
        let sent = try #require(await eventually { fake.sentRequests.contains { $0.method == "queue.add" } } ? fake.sentRequests.first { $0.method == "queue.add" } : nil)
        #expect(sent.params == .object(["sessionId": .string("a"), "text": .string(MasterBoard.runAgainWords("Gate"))]))
        fake.answer(id: sent.id, result: #"{"kind":"steered","id":"q1"}"#)
        try await run.value
        #expect(MastersPage.needsOf(rig.client.masters.held[0], now: 10).isEmpty)
        // The step fails again: its line is back.
        rig.client.masters.briefs = [mastersBrief("a", failedStep: .init(name: "Gate", at: 9))]
        #expect(MastersPage.needsOf(rig.client.masters.held[0], now: 10).count == 1)
    }

    @Test("his press on a master sees its failed step and failed turn; a read key may not Run again") func sawMaster() async throws {
        let rig = try MastersRig(caps: [.read])
        rig.client.masters.briefs = [mastersBrief("a", failedStep: .init(name: "Gate", at: 5), failure: .init(summary: "Died", cap: false))]
        #expect(MastersPage.needsOf(rig.client.masters.held[0], now: 10).count == 2)
        rig.client.sawMaster("a")
        #expect(MastersPage.needsOf(rig.client.masters.held[0], now: 10).isEmpty)
        await #expect(throws: (any Error).self) { try await rig.client.runStepAgain(masterId: "a", step: "Gate") }
    }

    @Test("bones while no row is known and a host in reach, or making its first connection, has not answered") func loading() {
        #expect(MastersPage.loading(rowsEmpty: true, hosts: [(.open, false)]))
        #expect(MastersPage.loading(rowsEmpty: true, hosts: [(.connecting, false), (.open, true)]))
        #expect(!MastersPage.loading(rowsEmpty: true, hosts: [(.open, true), (.reconnecting, false), (.offline, false)]))
        #expect(!MastersPage.loading(rowsEmpty: false, hosts: [(.open, false)]))
        #expect(!MastersPage.loading(rowsEmpty: true, hosts: []))
    }
}
