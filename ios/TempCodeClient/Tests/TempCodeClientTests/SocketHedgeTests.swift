import Foundation
import Synchronization
import Testing
import TempCodeContract
@testable import TempCodeClient

/// Tickets minted and every status `statuses` carried, as the app's client loop reads them.
private final class HedgeLog: Sendable {
    let mints = Mutex(0)
    let shown = Mutex<[EnvironmentStatus]>([])
}

/// A socket under test: fake sockets, a manual clock, a counting mint.
private final class HedgeRig: Sendable {
    let clock = ManualClock(random: [0])
    let sockets = FakeSocketFactory()
    let log = HedgeLog()
    let socket: TempCodeSocket
    let watcher: Task<Void, Never>

    init(configure: (inout SocketConfiguration) -> Void = { _ in }) {
        var config = SocketConfiguration()
        configure(&config)
        let log = self.log
        socket = TempCodeSocket(environmentId: "env_test", socketURL: URL(string: "wss://host.example/ws")!, mint: { () throws(RemoteAPIError) -> String in
            "ticket-\(log.mints.withLock { $0 += 1; return $0 })"
        }, connect: sockets.factory, clock: clock, configuration: config)
        let statuses = socket.statuses
        watcher = Task {
            for await status in statuses { log.shown.withLock { $0.append(status) } }
        }
    }

    var transports: [TransportState] { log.shown.withLock { $0.map(\.transport) } }

    /// Waits until the socket's own status satisfies `predicate`.
    func wait(until predicate: @Sendable (EnvironmentStatus) -> Bool) async -> Bool {
        await eventually { predicate(await socket.status) }
    }

    /// Waits until the last status shown satisfies `predicate`.
    func waitShown(_ predicate: @Sendable (EnvironmentStatus) -> Bool) async -> Bool {
        await eventually { log.shown.withLock { $0.last.map(predicate) ?? false } }
    }

    /// Starts and opens the first session; the log then reads connecting, open.
    func openFirst() async -> FakeWebSocket {
        await socket.start()
        let first = await sockets.socket(0)
        first.hello()
        #expect(await waitShown { $0.transport == .open })
        return first
    }

    /// Leaves for two seconds, inside the grace, and comes back: the session is probed, hedged.
    func returnWithinGrace() async {
        await socket.setForeground(false)
        clock.skip(ms: 2_000)
        await socket.setForeground(true)
    }

    /// Leaves for five minutes with the process frozen and comes back: the session is replaced at once.
    func returnStale() async -> FakeWebSocket {
        await socket.setForeground(false)
        clock.skip(ms: 300_000)
        await socket.setForeground(true)
        let next = await sockets.socket(1)
        #expect(await wait { $0.transport == .reconnecting })
        return next
    }
}

@Suite struct SocketHedgeTests {
    // MARK: - one status once

    @Test func `an equal status is never shown twice`() async throws {
        let rig = HedgeRig()
        _ = await rig.openFirst()
        // The session stays up 30 s: the count resets to the 0 it already was.
        await rig.clock.advance(ms: 30_000)
        await rig.socket.markFresh(true)
        await rig.socket.markFresh(true)
        await rig.socket.setHostReachable(true, reason: nil)
        await rig.socket.stop()
        #expect(await rig.waitShown { $0.transport == .offline })
        #expect(rig.transports == [.connecting, .open, .open, .offline])
        let shown = rig.log.shown.withLock { $0 }
        #expect(zip(shown, shown.dropFirst()).allSatisfy { $0 != $1 })
    }

    // MARK: - the hedged probe

    @Test func `a silent probe opens a replacement after the hedge delay and the first to open wins`() async throws {
        let rig = HedgeRig { $0.probeHedgeMs = 150 }
        let first = await rig.openFirst()
        await rig.returnWithinGrace()
        await first.waitForSent(1)
        await rig.clock.advance(ms: 149)
        #expect(rig.sockets.sockets.count == 1)
        await rig.clock.advance(ms: 1)
        let hedge = await rig.sockets.socket(1)
        #expect(await rig.socket.status.transport == .open, "the probed session holds while the replacement opens")
        hedge.hello()
        #expect(await eventually { first.cancelledWith?.reason == "replaced" })
        #expect(await rig.wait { $0.transport == .open })
        // The old probe's deadline passes and nothing else is tried.
        await rig.clock.advance(ms: 10_000)
        #expect(rig.sockets.sockets.count == 2)
        #expect(hedge.cancelledWith == nil)
        #expect(!rig.transports.contains(.reconnecting))
        // Requests now go over the replacement.
        await rig.socket.probe(.retry)
        await hedge.waitForSent(1)
        hedge.answer(id: hedge.sentRequests[0].id, result: "[]")
        #expect(await rig.wait { $0.fresh })
    }

    @Test func `a probe the app asks for itself opens no replacement`() async throws {
        let rig = HedgeRig { $0.probeHedgeMs = 150 }
        let first = await rig.openFirst()
        await rig.socket.probe(.foreground)
        await first.waitForSent(1)
        await rig.clock.advance(ms: 1_000)
        #expect(rig.sockets.sockets.count == 1)
    }

    @Test func `a probe that answers after the hedge started keeps its session and closes the replacement`() async throws {
        let rig = HedgeRig { $0.probeHedgeMs = 150 }
        let first = await rig.openFirst()
        await rig.returnWithinGrace()
        await first.waitForSent(1)
        await rig.clock.advance(ms: 150)
        let hedge = await rig.sockets.socket(1)
        first.answer(id: first.sentRequests[0].id, result: "[]")
        #expect(await rig.wait { $0.fresh })
        #expect(await eventually { hedge.cancelledWith != nil })
        await rig.clock.advance(ms: 10_000)
        #expect(rig.sockets.sockets.count == 2)
        #expect(first.cancelledWith == nil)
        #expect(await rig.socket.status.transport == .open)
    }

    @Test func `a probe that runs out with the hedge still opening lets the hedge be the reconnect`() async throws {
        let rig = HedgeRig { $0.probeHedgeMs = 150 }
        let first = await rig.openFirst()
        await rig.socket.setOnline(true)
        await first.waitForSent(1)
        await rig.clock.advance(ms: 4_999)
        let hedge = await rig.sockets.socket(1)
        await rig.clock.advance(ms: 1)
        #expect(await rig.wait { $0.transport == .reconnecting && $0.nextRetryAt == nil })
        #expect(first.cancelledWith?.reason == "local")
        #expect(rig.sockets.sockets.count == 2, "no third socket beside the hedge")
        #expect(rig.log.mints.withLock { $0 } == 2)
        hedge.hello()
        #expect(await rig.wait { $0.transport == .open })
    }

    @Test func `offline, a probe opens no replacement`() async throws {
        let rig = HedgeRig { $0.probeHedgeMs = 150 }
        let first = await rig.openFirst()
        await rig.socket.setOnline(false)
        await first.waitForSent(1)
        await rig.clock.advance(ms: 1_000)
        #expect(rig.sockets.sockets.count == 1)
        #expect(rig.log.mints.withLock { $0 } == 1)
    }

    // MARK: - a stale replace holds "Reconnecting…" back

    @Test func `a replacement that opens within the hold never shows reconnecting`() async throws {
        let rig = HedgeRig { $0.quietReplaceMs = 1_000 }
        let first = await rig.openFirst()
        let next = await rig.returnStale()
        #expect(await eventually { first.cancelledWith?.reason == "local" })
        await rig.clock.advance(ms: 900)
        next.hello()
        #expect(await rig.wait { $0.transport == .open })
        await rig.clock.advance(ms: 5_000)
        // A marker after the hold, so the log has caught up before it is read.
        await rig.socket.markFresh(true)
        #expect(await rig.waitShown { $0.fresh })
        #expect(rig.transports == [.connecting, .open, .open])
    }

    @Test func `a replacement slower than the hold shows reconnecting when the hold ends`() async throws {
        let rig = HedgeRig { $0.quietReplaceMs = 1_000 }
        _ = await rig.openFirst()
        let next = await rig.returnStale()
        await rig.clock.advance(ms: 999)
        await rig.clock.settle()
        #expect(rig.transports == [.connecting, .open])
        await rig.clock.advance(ms: 1)
        #expect(await rig.waitShown { $0.transport == .reconnecting })
        #expect(rig.log.shown.withLock { $0.last?.lastError } == "stale after 300 s in the background")
        next.hello()
        #expect(await rig.waitShown { $0.transport == .open })
        #expect(rig.transports == [.connecting, .open, .reconnecting, .open])
    }

    @Test func `a refusal during the hold shows at once`() async throws {
        let rig = HedgeRig { $0.quietReplaceMs = 1_000 }
        _ = await rig.openFirst()
        let next = await rig.returnStale()
        next.refuseUpgrade(status: 401)
        #expect(await rig.waitShown { $0.transport == .unauthorized })
        #expect(rig.transports == [.connecting, .open, .unauthorized])
    }

    // MARK: - one decode per answer

    @Test func `an answer's result decodes as the output, and one left out reads as null`() async throws {
        let socket = FakeWebSocket()
        let transport = Transport(url: URL(string: "wss://host.example/ws?ticket=x")!, connect: { _ in socket }, clock: ManualClock())
        let opening = Task { try await transport.open() }
        socket.hello()
        _ = try await opening.value

        let read = Task { try await transport.request(Methods.FileRead.self, .init(path: "a")) }
        await socket.waitForSent(1)
        socket.answer(id: socket.sentRequests[0].id, result: #""text""#)
        #expect(try await read.value == "text")

        let missing = Task { try await transport.request(Methods.FileRead.self, .init(path: "b")) }
        await socket.waitForSent(2)
        socket.deliver(#"{"id":"\#(socket.sentRequests[1].id)","ok":true}"#)
        #expect(try await missing.value == nil)

        let subscribe = Task { try await transport.request(Methods.SessionSubscribe.self, .init(sessionId: "s")) }
        await socket.waitForSent(3)
        socket.answer(id: socket.sentRequests[2].id, result: "null")
        #expect(try await subscribe.value == NoOutput())

        // A frame that does not parse is dropped; the pushes after it still come.
        socket.deliver("{not json")
        socket.deliver(#"{"push":"session-removed","sessionIds":["a"]}"#)
        var pushes = transport.pushes.makeAsyncIterator()
        guard case .sessionRemoved(let removed)? = await pushes.next() else {
            Issue.record("the push after a bad frame never came")
            return
        }
        #expect(removed.sessionIds == ["a"])
    }
}
