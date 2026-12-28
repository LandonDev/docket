import Foundation
import Observation
import Synchronization
import Testing
import TempCodeContract
@testable import TempCodeClient

/// A client on fake sockets with a manual clock, its socket opened with a
/// hello, for the host detail's stores (Client/HostExtras.swift).
@MainActor
private final class ExtrasRig {
    let clock = ManualClock(now: 1_000_000, random: [0])
    let sockets = FakeSocketFactory()
    let keys = InMemoryKeyStore()
    let client: EnvironmentClient
    var extras: HostExtras { client.extras }

    init(caps: [Capability]) throws {
        try keys.set("tc_K1.secret", for: "env_test")
        let environment = PairedEnvironment(id: "env_test", name: "box", origin: URL(string: "https://box.example")!, caps: caps, keyId: "K1", keyName: "iphone", addedAt: 0)
        let api = RemoteAPI { request in
            let body = #"{"ticket":"t","expiresIn":30}"#
            return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        client = EnvironmentClient(environment: environment, keys: keys, cache: try SessionCache.inMemory(), api: api, connect: sockets.factory, clock: clock)
    }

    /// Starts the client and opens its first socket.
    func open(caps: [String]) async -> FakeWebSocket {
        await client.start()
        let fake = await sockets.socket(0)
        fake.hello(caps: caps)
        _ = await waitAsync { await self.client.socket.isOpen }
        return fake
    }

    func wait(_ predicate: () -> Bool) async -> Bool {
        let deadline = ContinuousClock.now.advanced(by: waitDeadline)
        while ContinuousClock.now < deadline {
            if predicate() { return true }
            try? await Task.sleep(for: .milliseconds(1))
        }
        return false
    }

    func waitAsync(_ predicate: () async -> Bool) async -> Bool {
        let deadline = ContinuousClock.now.advanced(by: waitDeadline)
        while ContinuousClock.now < deadline {
            if await predicate() { return true }
            try? await Task.sleep(for: .milliseconds(1))
        }
        return false
    }

    /// The `count`-th request of `method` on `fake`, once it was sent.
    func request(_ fake: FakeWebSocket, _ method: String, count: Int = 1) async -> (id: String, method: String, params: JSONValue)? {
        let deadline = ContinuousClock.now.advanced(by: waitDeadline)
        while ContinuousClock.now < deadline {
            let matching = fake.sentRequests.filter { $0.method == method }
            if matching.count >= count { return matching[count - 1] }
            try? await Task.sleep(for: .milliseconds(1))
        }
        return nil
    }

    func sentCount(_ fake: FakeWebSocket, _ method: String) -> Int {
        fake.sentRequests.filter { $0.method == method }.count
    }
}

private func report(_ mac: String, load: Double) -> HostDevicesReport {
    HostDevicesReport(
        environmentId: mac,
        at: 1,
        simulators: [Simulator(udid: "U1", name: "iPhone 17 Pro", runtime: "iOS 26.0", state: .booted, cpu: 12, holder: nil)],
        phones: [],
        xcode: nil,
        load: HostLoad(oneMinute: load, cores: 10),
        problems: []
    )
}

private func status(_ phase: String, exit: String = "null", startedAt: String = "100") -> String {
    #"{"job":"deploy","phase":"\#(phase)","target":"master","startedAt":\#(startedAt),"finishedAt":null,"exit":\#(exit),"stoppable":false}"#
}

private func deployStatus(_ phase: String, exit: String = "null") -> String {
    #"{"job":"deploy","phase":"\#(phase)","target":"master","startedAt":100,"finishedAt":null,"exit":\#(exit),"stoppable":false,"installed":true,"installHint":"x","version":"1.0.270"}"#
}

private let forbiddenDeploy = "forbidden: host.deployStatus needs admin"

/// A computer as `hosts.facts` answers it, running `threads`.
private func fleetHost(_ id: String, threads: Int) -> String {
    #"{"environmentId":"\#(id)","name":"Mac mini","platform":"darwin","link":"up","since":1,"screen":"unlocked","power":"awake","lastSeenAt":1,"build":null,"kind":"own","facts":{"threads":{"at":1,"running":\#(threads),"waiting":0,"cap":8,"free":6}}}"#
}

private let fleetSync = #"{"computers":[]}"#
private func fleetWants(_ id: String) -> String { #"{"wants":{"env_mini":{"id":"\#(id)","docket":{"when":"idle"},"at":1}},"holds":[]}"# }
private func fleetFacts(threads: Int) -> String { #"{"hosts":[\#(fleetHost("env_mini", threads: threads))],"order":["env_mini"]}"# }

private func decode<T: Decodable>(_ json: String, as type: T.Type = T.self) throws -> T {
    try JSONDecoder().decode(T.self, from: Data(json.utf8))
}

/// True when a reader of `fleet` was told of a change `change` made.
@MainActor
private func hearsFleet(_ extras: HostExtras, when change: () async -> Void) async -> Bool {
    let told = Mutex(false)
    withObservationTracking { _ = extras.fleet } onChange: { told.withLock { $0 = true } }
    await change()
    return told.withLock { $0 }
}

/// Set when a poll loop returned on its own.
@MainActor
private final class Flag {
    var on = false
}

@MainActor
@Suite struct HostExtrasTests {
    @Test func moveTargets() throws {
        let box = try ExtrasRig(caps: [.admin]).client.environment
        func host(_ id: String, _ kind: HostEntry.Kind?, up: Bool = true, features: [String]? = ["threads.move"]) -> HostEntry {
            HostEntry(environmentId: id, name: id, platform: "test", link: up ? .up : .down, since: 0,
                      screen: .unlocked, power: .awake, lastSeenAt: nil, build: nil, features: features, kind: kind, facts: .init())
        }
        var fleet = HostExtras.FleetState()
        #expect(ThreadMove.targets(from: box.id, box: box, fleet: fleet).isEmpty)
        let hosts = [host(box.id, .own), host("a", .own), host("b", .giver), host("c", .given),
                     host("d", .managed), host("e", .own, up: false), host("f", .own, features: nil),
                     host("g", .giver, features: ["threads.projectMove"]), host("h", nil)]
        fleet.hosts = Dictionary(uniqueKeysWithValues: hosts.map { ($0.environmentId, $0) })
        fleet.order = ["b", "a"]
        #expect(ThreadMove.targets(from: box.id, box: box, fleet: fleet).map(\.id) == ["b", "a"])
        #expect(ThreadMove.targets(from: "a", box: box, fleet: fleet).map(\.id) == [box.id, "b"])
        let read = try ExtrasRig(caps: [.read]).client.environment
        #expect(ThreadMove.targets(from: "a", box: read, fleet: fleet).isEmpty)
    }

    @Test func moveBetweenPeersUsesBoxAndKeepsRefusal() async throws {
        let rig = try ExtrasRig(caps: [.admin])
        let fake = await rig.open(caps: ["admin"])
        let watch = Task { await rig.extras.run(.moveTargets) }
        defer { watch.cancel() }
        let facts = try #require(await rig.request(fake, "hosts.facts"))
        fake.answer(id: facts.id, result: fleetFacts(threads: 1))
        #expect(await rig.wait { rig.extras.fleet.hosts != nil })
        #expect(rig.sentCount(fake, "sync.status") == 0)
        let preview = Task { await rig.client.previewMove("s", from: "a") }
        let ask = try #require(await rig.request(fake, "session.move.preview"))
        #expect(ask.params == .object(["sessionId": .string("s"), "from": .string("a")]))
        fake.answer(id: ask.id, result: #"{"branch":"topic","dirty":0,"detached":false,"worktree":true,"origin":true}"#)
        #expect(await preview.value == ["Branch topic travels too"])
        let move = Task { try await rig.client.moveThread("s", from: "a", to: "b") }
        let request = try #require(await rig.request(fake, "session.move"))
        #expect(request.params == .object(["sessionId": .string("s"), "from": .string("a"), "to": .string("b")]))
        let reason = "forbidden: a managed computer neither gives nor takes threads"
        fake.refuse(id: request.id, error: reason)
        do {
            try await move.value
            Issue.record("Expected the box to refuse the move")
        } catch {
            #expect(ActionError.wrap(error).message == reason)
        }
        #expect(rig.client.moved(of: "s") == nil)

        let retry = Task { try await rig.client.moveThread("s", from: "a", to: "b") }
        let second = try #require(await rig.request(fake, "session.move", count: 2))
        fake.answer(id: second.id, result: #"{"sessionId":"s","from":"a","to":"b"}"#)
        try await retry.value
        // Only the source's session-moved push changes the thread.
        #expect(rig.client.moved(of: "s") == nil)
    }

    @Test func `the devices watch names the Mac, lands its report and the pushes, and unwatches on cancel`() async throws {
        let rig = try ExtrasRig(caps: [.read])
        let fake = await rig.open(caps: ["read"])
        let run = Task { await rig.extras.run(.devices("env_mac")) }
        let watch = try #require(await rig.request(fake, "host.devices.watch"))
        #expect(watch.params == .object(["environmentId": .string("env_mac")]))
        fake.answer(id: watch.id, result: json(report("env_mac", load: 2.1)))
        #expect(await rig.wait { rig.extras.devices["env_mac"]?.report?.load.oneMinute == 2.1 })
        #expect(rig.extras.devices["env_mac"]?.lastReportAt == rig.clock.now)
        fake.deliver(#"{"push":"host.devices","report":\#(json(report("env_mac", load: 3.4)))}"#)
        #expect(await rig.wait { rig.extras.devices["env_mac"]?.report?.load.oneMinute == 3.4 })
        // Fresh reports: no second watch on the next round.
        await rig.clock.advance(ms: HostExtras.devicesEveryMs)
        #expect(rig.sentCount(fake, "host.devices.watch") == 1)
        run.cancel()
        let unwatch = try #require(await rig.request(fake, "host.devices.unwatch"))
        #expect(unwatch.params == .object(["environmentId": .string("env_mac")]))
    }

    @Test func `a lost watch is sent again once the reports go stale`() async throws {
        let rig = try ExtrasRig(caps: [.read])
        let fake = await rig.open(caps: ["read"])
        let run = Task { await rig.extras.run(.devices("env_mac")) }
        let first = try #require(await rig.request(fake, "host.devices.watch"))
        fake.answer(id: first.id, result: json(report("env_mac", load: 2.1)))
        #expect(await rig.wait { rig.extras.devices["env_mac"]?.report != nil })
        await rig.clock.advance(ms: HostExtras.devicesEveryMs)
        await rig.clock.advance(ms: HostExtras.devicesEveryMs)
        #expect(await rig.request(fake, "host.devices.watch", count: 2) != nil)
        run.cancel()
    }

    @Test func `a read cut by the link says nothing, a refusal says why`() {
        #expect(HostExtras.said(.blocked(.reconnecting(retryAt: nil))) == nil)
        #expect(HostExtras.said(.blocked(.connecting)) == nil)
        #expect(HostExtras.said(.refused(message: "xcrun is not here", forbidden: false)) == "xcrun is not here")
    }

    @Test func `the deploy poll runs on its cadence and stops at a forbidden answer`() async throws {
        let rig = try ExtrasRig(caps: [.read])
        let fake = await rig.open(caps: ["read"])
        let finished = Flag()
        let run = Task {
            await rig.extras.run(.deploy)
            finished.on = true
        }
        let first = try #require(await rig.request(fake, "host.deployStatus"))
        fake.answer(id: first.id, result: deployStatus("idle"))
        #expect(await rig.wait { rig.extras.deploy?.phase == .idle })
        await rig.clock.advance(ms: HostExtras.deployEveryMs)
        let second = try #require(await rig.request(fake, "host.deployStatus", count: 2))
        fake.refuse(id: second.id, error: forbiddenDeploy)
        #expect(await rig.wait { finished.on })
        #expect(rig.extras.deployForbidden)
        // An idle deploy never asked for the log.
        #expect(rig.sentCount(fake, "host.log") == 0)
        _ = run
    }

    @Test func `a deploy with a run takes its log, and the pushes reset and append it`() async throws {
        let rig = try ExtrasRig(caps: [.read, .admin])
        let fake = await rig.open(caps: ["read", "admin"])
        let run = Task { await rig.extras.run(.deploy) }
        let poll = try #require(await rig.request(fake, "host.deployStatus"))
        fake.answer(id: poll.id, result: deployStatus("running"))
        let log = try #require(await rig.request(fake, "host.log"))
        #expect(log.params == .object(["job": .string("deploy")]))
        fake.answer(id: log.id, result: #"{"text":"one\ntwo\n","status":\#(status("running"))}"#)
        #expect(await rig.wait { rig.extras.log.text == "one\ntwo\n" })
        #expect(rig.extras.log.following)
        #expect(rig.extras.deployJob?.phase == .running)
        fake.deliver(#"{"push":"host-log","job":"deploy","append":"three\n","status":\#(status("running"))}"#)
        #expect(await rig.wait { rig.extras.log.text == "one\ntwo\nthree\n" })
        fake.deliver(#"{"push":"host-log","job":"deploy","append":"fresh\n","reset":true,"status":\#(status("running", startedAt: "200"))}"#)
        #expect(await rig.wait { rig.extras.log.text == "fresh\n" })
        // The publish job's log is not the phone's.
        fake.deliver(#"{"push":"host-log","job":"publish","append":"nope\n","status":{"job":"publish","phase":"running","target":null,"startedAt":null,"finishedAt":null,"exit":null,"stoppable":true}}"#)
        fake.deliver(#"{"push":"host-log","job":"deploy","status":\#(status("done", exit: "0", startedAt: "200"))}"#)
        #expect(await rig.wait { rig.extras.deployJob?.phase == .done })
        #expect(rig.extras.log.text == "fresh\n")
        // Following already: the next poll does not ask the log again.
        await rig.clock.advance(ms: HostExtras.deployEveryMs)
        let next = try #require(await rig.request(fake, "host.deployStatus", count: 2))
        fake.answer(id: next.id, result: deployStatus("done", exit: "0"))
        await rig.clock.settle()
        #expect(rig.sentCount(fake, "host.log") == 1)
        run.cancel()
    }

    @Test func `startDeploy asks for master and follows the log; a lesser key is refused before the wire`() async throws {
        let rig = try ExtrasRig(caps: [.read, .operate, .approve, .admin])
        let fake = await rig.open(caps: ["read", "operate", "approve", "admin"])
        let start = Task { try await rig.extras.startDeploy() }
        let deploy = try #require(await rig.request(fake, "host.deploy"))
        #expect(deploy.params == .object(["ref": .string("master")]))
        fake.answer(id: deploy.id, result: deployStatus("pending"))
        let log = try #require(await rig.request(fake, "host.log"))
        fake.answer(id: log.id, result: #"{"text":"","status":\#(status("pending"))}"#)
        try await start.value
        #expect(rig.extras.deploy?.phase == .pending)
        #expect(rig.extras.log.following)

        let reader = try ExtrasRig(caps: [.read, .operate])
        let readerSocket = await reader.open(caps: ["read", "operate"])
        await #expect(throws: ActionError.refused(message: HostExtrasAccess.deploy.reason, forbidden: true)) {
            try await reader.extras.startDeploy()
        }
        #expect(reader.sentCount(readerSocket, "host.deploy") == 0)
    }

    @Test func `stopMacCall sends macBridge.stop with the id, then refreshes the activity`() async throws {
        let rig = try ExtrasRig(caps: [.read, .operate])
        let fake = await rig.open(caps: ["read", "operate"])
        let stop = Task { try await rig.extras.stopMacCall(id: "mb_1") }
        let sent = try #require(await rig.request(fake, "macBridge.stop"))
        #expect(sent.params == .object(["id": .string("mb_1")]))
        fake.answer(id: sent.id, result: #"{"ok":true}"#)
        let activity = try #require(await rig.request(fake, "macBridge.activity"))
        fake.answer(id: activity.id, result: #"{"hosts":[],"load":{"load":1.5,"cores":10,"limit":20,"pinned":false,"resumeBelow":15,"busy":false,"sampledAt":1},"calls":[],"at":2}"#)
        try await stop.value
        #expect(rig.extras.macBridge?.load.load == 1.5)
    }

    @Test func `the Mac bridge poll stops when the key may not read it`() async throws {
        let rig = try ExtrasRig(caps: [.read])
        let fake = await rig.open(caps: ["read"])
        let finished = Flag()
        let run = Task {
            await rig.extras.run(.macBridge)
            finished.on = true
        }
        let first = try #require(await rig.request(fake, "macBridge.activity"))
        fake.refuse(id: first.id, error: "forbidden: macBridge.activity is local-only")
        #expect(await rig.wait { finished.on })
        #expect(rig.extras.macBridgeForbidden)
        _ = run
    }

    @Test func `the fleet poll reads facts, sync and wants together, and the hosts push moves one computer`() async throws {
        let rig = try ExtrasRig(caps: [.read])
        let fake = await rig.open(caps: ["read"])
        let run = Task { await rig.extras.run(.fleet) }
        let facts = try #require(await rig.request(fake, "hosts.facts"))
        let sync = try #require(await rig.request(fake, "sync.status"))
        let wants = try #require(await rig.request(fake, "fleet.wants"))
        fake.answer(id: facts.id, result: #"{"hosts":[\#(fleetHost("env_mini", threads: 2))],"order":["env_mini"]}"#)
        fake.answer(id: sync.id, result: #"{"computers":[{"environmentId":"env_mini","name":"Mac mini","link":"up","records":[{"kind":"memory","host":"env_mini","state":"behind","at":5,"tried":5,"pending":3,"detail":null}]}]}"#)
        fake.answer(id: wants.id, result: #"{"wants":{"env_mini":{"id":"w1","docket":{"when":"idle"},"at":1}},"holds":[]}"#)
        #expect(await rig.wait { rig.extras.fleet.wants != nil && rig.extras.fleet.sync != nil && rig.extras.fleet.hosts != nil })
        #expect(rig.extras.fleet.hosts?["env_mini"]?.facts.threads?.running == 2)
        #expect(rig.extras.fleet.order == ["env_mini"])
        #expect(rig.extras.fleet.sync?["env_mini"]?.records.first?.pending == 3)
        #expect(rig.extras.fleet.wants?.wants["env_mini"]?.docket?.when == .idle)
        fake.deliver(#"{"push":"hosts","host":\#(fleetHost("env_mini", threads: 5))}"#)
        #expect(await rig.wait { rig.extras.fleet.hosts?["env_mini"]?.facts.threads?.running == 5 })
        fake.deliver(#"{"push":"hosts-order","order":["env_box","env_mini"]}"#)
        #expect(await rig.wait { rig.extras.fleet.order == ["env_box", "env_mini"] })
        run.cancel()
    }

    @Test func `the fleet asks hosts.facts at open and every five minutes; the rounds between read sync and wants alone`() async throws {
        let rig = try ExtrasRig(caps: [.read])
        let fake = await rig.open(caps: ["read"])
        let run = Task { await rig.extras.run(.fleet) }
        let facts = try #require(await rig.request(fake, "hosts.facts"))
        fake.answer(id: facts.id, result: fleetFacts(threads: 2))
        fake.answer(id: try #require(await rig.request(fake, "sync.status")).id, result: fleetSync)
        fake.answer(id: try #require(await rig.request(fake, "fleet.wants")).id, result: fleetWants("w1"))
        #expect(await rig.wait { rig.extras.fleet.wants?.wants["env_mini"]?.id == "w1" && rig.extras.fleet.hosts != nil })
        let between = Int(HostExtras.fleetHostsEveryMs / HostExtras.fleetEveryMs)
        for round in 2...between {
            await rig.clock.advance(ms: HostExtras.fleetEveryMs)
            fake.answer(id: try #require(await rig.request(fake, "sync.status", count: round)).id, result: fleetSync)
            fake.answer(id: try #require(await rig.request(fake, "fleet.wants", count: round)).id, result: fleetWants("w\(round)"))
            #expect(await rig.wait { rig.extras.fleet.wants?.wants["env_mini"]?.id == "w\(round)" })
        }
        #expect(rig.sentCount(fake, "hosts.facts") == 1)
        // Five minutes after the answer: asked again, in case a computer went.
        await rig.clock.advance(ms: HostExtras.fleetEveryMs)
        #expect(await rig.request(fake, "hosts.facts", count: 2) != nil)
        run.cancel()
    }

    @Test func `an answer or a push that says what is held leaves the fleet untouched`() async throws {
        let rig = try ExtrasRig(caps: [.read])
        let fake = await rig.open(caps: ["read"])
        func round(threads: Int, count: Int) async throws {
            let read = Task { await rig.extras.refreshFleet() }
            fake.answer(id: try #require(await rig.request(fake, "hosts.facts", count: count)).id, result: fleetFacts(threads: threads))
            fake.answer(id: try #require(await rig.request(fake, "sync.status", count: count)).id, result: fleetSync)
            fake.answer(id: try #require(await rig.request(fake, "fleet.wants", count: count)).id, result: fleetWants("w1"))
            await read.value
        }
        try await round(threads: 2, count: 1)
        #expect(!(await hearsFleet(rig.extras) { try? await round(threads: 2, count: 2) }))
        let same = try decode(#"{"push":"hosts","host":\#(fleetHost("env_mini", threads: 2))}"#, as: ServerPush.self)
        #expect(!(await hearsFleet(rig.extras) { rig.extras.applyPush(same) }))
        let order = try decode(#"{"push":"hosts-order","order":["env_mini"]}"#, as: ServerPush.self)
        #expect(!(await hearsFleet(rig.extras) { rig.extras.applyPush(order) }))
        let moved = try decode(#"{"push":"hosts","host":\#(fleetHost("env_mini", threads: 3))}"#, as: ServerPush.self)
        #expect(await hearsFleet(rig.extras) { rig.extras.applyPush(moved) })
        #expect(await hearsFleet(rig.extras) { try? await round(threads: 4, count: 3) })
        #expect(rig.extras.fleet.hosts?["env_mini"]?.facts.threads?.running == 4)
    }

    @Test func `the last fleet loop to end sends hosts.unwatch, and a loop starting after it asks once the unwatch is answered`() async throws {
        let rig = try ExtrasRig(caps: [.read])
        let fake = await rig.open(caps: ["read"])
        // The list, and a page over it.
        let list = Task { await rig.extras.run(.fleet) }
        let page = Task { await rig.extras.run(.fleet) }
        for count in 1...2 {
            fake.answer(id: try #require(await rig.request(fake, "hosts.facts", count: count)).id, result: fleetFacts(threads: 2))
            fake.answer(id: try #require(await rig.request(fake, "sync.status", count: count)).id, result: fleetSync)
            fake.answer(id: try #require(await rig.request(fake, "fleet.wants", count: count)).id, result: fleetWants("w1"))
        }
        await rig.clock.advance(ms: 0)
        list.cancel()
        await list.value
        await rig.clock.advance(ms: 0)
        #expect(rig.sentCount(fake, "hosts.unwatch") == 0)
        page.cancel()
        await page.value
        let unwatch = try #require(await rig.request(fake, "hosts.unwatch"))
        // Back to the list before the box answered: its ask waits for the unwatch, so it is not undone by it.
        let again = Task { await rig.extras.run(.fleet) }
        await rig.clock.advance(ms: 0)
        #expect(rig.sentCount(fake, "hosts.facts") == 2)
        fake.answer(id: unwatch.id, result: #"{"ok":true}"#)
        #expect(await rig.request(fake, "hosts.facts", count: 3) != nil)
        again.cancel()
    }

    @Test func `Sync all and a computer's Sync now name the host or none; updates need an admin key`() async throws {
        let rig = try ExtrasRig(caps: [.read, .admin])
        let fake = await rig.open(caps: ["read", "admin"])
        let all = Task { try await rig.extras.syncNow() }
        let first = try #require(await rig.request(fake, "sync.now"))
        #expect(first.params == .object([:]))
        #expect(rig.extras.fleet.syncingAll)
        fake.answer(id: first.id, result: #"{"computers":[]}"#)
        try await all.value
        #expect(!rig.extras.fleet.syncingAll)
        let one = Task { try await rig.extras.syncNow(host: "env_mini") }
        let second = try #require(await rig.request(fake, "sync.now", count: 2))
        #expect(second.params == .object(["host": .string("env_mini")]))
        #expect(rig.extras.fleet.syncing == ["env_mini"])
        fake.answer(id: second.id, result: #"{"computers":[]}"#)
        try await one.value
        let update = Task { try await rig.extras.runUpdate([.init(environmentId: "env_mini", docket: .init(when: .now))]) }
        let run = try #require(await rig.request(fake, "fleet.update.run"))
        #expect(run.params == .object(["targets": .array([.object(["environmentId": .string("env_mini"), "docket": .object(["when": .string("now")])])])]))
        fake.answer(id: run.id, result: #"{"wants":{"env_mini":{"id":"w2","docket":{"when":"now"},"at":2}},"holds":[]}"#)
        try await update.value
        #expect(rig.extras.fleet.wants?.wants["env_mini"]?.id == "w2")

        let reader = try ExtrasRig(caps: [.read])
        _ = await reader.open(caps: ["read"])
        await #expect(throws: ActionError.self) { try await reader.extras.runUpdate([.init(environmentId: "env_mini")]) }
        await #expect(throws: ActionError.self) { try await reader.extras.syncNow() }
    }

    @Test func `the apps poll reads doctor.get with updates`() async throws {
        let rig = try ExtrasRig(caps: [.read])
        let fake = await rig.open(caps: ["read"])
        let run = Task { await rig.extras.run(.apps) }
        let doctor = try #require(await rig.request(fake, "doctor.get"))
        #expect(doctor.params == .object(["updates": .bool(true)]))
        fake.answer(id: doctor.id, result: #"{"claude":{"found":true,"version":"2.1.280","update":{"installer":"bundled","behind":false,"canUpdate":false}},"codex":{"found":false},"java":{"found":true,"jdtls":false},"loop":{}}"#)
        #expect(await rig.wait { rig.extras.apps != nil })
        #expect(rig.extras.apps?.claude?.version == "2.1.280")
        #expect(rig.extras.apps?.codex?.found == false)
        run.cancel()
    }

    @Test func `a closed session drops what it held: the log is followed again and the watch renewed on the next round`() async throws {
        let rig = try ExtrasRig(caps: [.read, .admin])
        let fake = await rig.open(caps: ["read", "admin"])
        let follow = Task { await rig.extras.followDeployLog() }
        let log = try #require(await rig.request(fake, "host.log"))
        fake.answer(id: log.id, result: #"{"text":"one\n","status":\#(status("running"))}"#)
        await follow.value
        fake.deliver(#"{"push":"host.devices","report":\#(json(report("env_mac", load: 2.1)))}"#)
        #expect(await rig.wait { rig.extras.devices["env_mac"]?.lastReportAt != nil })
        #expect(rig.extras.log.following)
        rig.extras.connectionLost()
        #expect(rig.extras.log.following == false)
        #expect(rig.extras.devices["env_mac"]?.lastReportAt == nil)
        // What was shown stays until the host answers again.
        #expect(rig.extras.log.text == "one\n")
        #expect(rig.extras.devices["env_mac"]?.report != nil)
    }

    @Test func `a device action marks the device busy and lands the report after it`() async throws {
        let rig = try ExtrasRig(caps: [.read, .operate])
        let fake = await rig.open(caps: ["read", "operate"])
        let act = Task { try await rig.extras.shutdownSimulator(mac: "env_mac", udid: "U1") }
        let sent = try #require(await rig.request(fake, "host.simulator.shutdown"))
        #expect(sent.params == .object(["environmentId": .string("env_mac"), "udid": .string("U1")]))
        #expect(rig.extras.devices["env_mac"]?.busy == "U1")
        fake.answer(id: sent.id, result: json(report("env_mac", load: 1.0)))
        try await act.value
        #expect(rig.extras.devices["env_mac"]?.busy == nil)
        #expect(rig.extras.devices["env_mac"]?.report?.load.oneMinute == 1.0)
    }
}
