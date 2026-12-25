import Foundation
import Observation
import TempCodeContract

/// His servers as home's service keeps them (docs/agents/servers.md "Home"): asked once with `servers.state {watch}`
/// while a screen shows them, then kept by the `servers` push. A missed push or a new socket asks again; nothing here
/// polls. One per `EnvironmentClient`; only home's is ever asked (the app's `serversHome`), since the phone's relay
/// carries no server call. The port of src/renderer/src/lib/servers.ts.
@MainActor @Observable
public final class ServersStore {
    /// nil until home has answered once; kept while its link is down, so a screen comes back with what it showed.
    public private(set) var state: ServersState?
    /// Whether home answers now.
    public private(set) var linked = false
    /// Why there is no state: the ask was refused.
    public private(set) var refused: String?

    private static let grace: Duration = .seconds(2)
    private let wire: any SubscriptionWire
    /// Home's RPC address, whose host a terminal's own socket is opened on; the client sets it.
    @ObservationIgnored public var rpcURL: () -> URL? = { nil }
    /// The terminals this phone shows, each on a socket of its own.
    @ObservationIgnored public private(set) lazy var terminals = ServerTerminals { [weak self] id, drives in
        TerminalStream(terminalId: id, drives: drives, home: .init(
            attach: { try await Self.reach(self).call(Methods.ServersTerminalAttach.self, .init(terminalId: id, drive: $0)) },
            drive: { try await Self.reach(self).call(Methods.ServersTerminalDrive.self, .init(terminalId: id, stream: $0, take: $1)) },
            rpc: { self?.rpcURL() },
            socket: URLSessionVideoSocket.terminal
        ))
    }
    /// The folders he looked in, as they were (`folder(_:on:)`).
    @ObservationIgnored var folders: [String: ServerFolder] = [:]
    @ObservationIgnored private var watchers = 0
    @ObservationIgnored private var asking = 0
    /// Pushes that came while an answer is on its way.
    @ObservationIgnored private var held: [ServersPush]?

    public init(wire: any SubscriptionWire) {
        self.wire = wire
    }

    /// Kept fresh while the calling task lives: a view's `.task`.
    public func watch() async {
        watchers += 1
        // Off this task: a screen that leaves at once must not take the ask of the one that follows with it.
        if watchers == 1 { Task { await ask() } }
        // Woken by the cancellation alone.
        while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
        watchers -= 1
        guard watchers == 0 else { return }
        // A moment's grace: going from one Servers screen to the next lets nothing go.
        Task {
            try? await Task.sleep(for: Self.grace)
            guard watchers == 0 else { return }
            asking += 1
            held = nil
            _ = try? await wire.request(Methods.ServersState.self, .init(watch: false))
        }
    }

    /// Asks home again, after a refusal.
    public func again() async {
        refused = nil
        await ask()
    }

    /// One call to home. Throws `ServersError` where the refusal is Servers' own.
    public func call<M: ContractMethod>(_ method: M.Type, _ params: M.Params) async throws -> M.Output {
        do {
            return try await wire.request(method, params)
        } catch {
            throw ServersError.of(error) ?? error
        }
    }

    /// His answer to a wait. One that was answered elsewhere counts as answered: the push that takes it away is on its way.
    public func decide(_ waitId: String, _ answer: ServerWaitWords.Answer) async throws {
        do {
            _ = try await call(Methods.ServersWaitsDecide.self, .init(waitId: waitId, allow: answer != .deny, thread: answer == .thread ? true : nil))
        } catch let error as ServersError where error.code == "not-found" {}
    }

    // MARK: - what the client hears

    func connected() {
        linked = true
        terminals.check()
        guard watchers > 0 else { return }
        Task { await ask() }
    }

    func disconnected() {
        asking += 1
        held = nil
        if linked { linked = false }
    }

    func apply(_ push: ServersPush) {
        guard watchers > 0 else { return }
        if held != nil {
            held?.append(push)
            return
        }
        guard let state else { return }
        guard let next = Self.applying(push, to: state) else {
            Task { await ask() }
            return
        }
        if next != state { self.state = next }
    }

    /// A computer forgotten while a terminal of its was up is one that does not answer.
    private static func reach(_ store: ServersStore?) throws -> ServersStore {
        guard let store else { throw TransportError.notConnected }
        return store
    }

    private func ask() async {
        asking += 1
        let mine = asking
        held = []
        do {
            var now: ServersState? = try await wire.request(Methods.ServersState.self, .init(watch: true))
            guard mine == asking else { return }
            for push in held ?? [] {
                guard let read = now, push.rev > read.rev else { continue }
                now = Self.applying(push, to: read)
            }
            held = nil
            linked = true
            refused = nil
            guard let now else { return await ask() }
            if now != state { state = now }
        } catch {
            guard mine == asking else { return }
            held = nil
            // A socket that went asks again as it opens; only a refusal is an answer.
            switch error as? TransportError {
            case .notConnected?, .closed?, .cancelled?: break
            default: refused = ServersError.line(error)
            }
        }
    }

    /// src/shared/servers/state.ts `applyServers`: nil when a push was missed.
    nonisolated static func applying(_ push: ServersPush, to state: ServersState) -> ServersState? {
        if push.rev == state.rev { return state }
        guard push.rev == state.rev + 1 else { return nil }
        let c = push.change
        return ServersState(
            rev: push.rev, service: c.service ?? state.service, groups: c.groups ?? state.groups, servers: c.servers ?? state.servers,
            live: c.live ?? state.live, keys: c.keys ?? state.keys, hostKeys: c.hostKeys ?? state.hostKeys, pairs: c.pairs ?? state.pairs,
            terminals: c.terminals ?? state.terminals, runs: c.runs ?? state.runs, waits: c.waits ?? state.waits,
            passes: c.passes ?? state.passes, transfers: c.transfers ?? state.transfers, web: c.web ?? state.web
        )
    }
}
