import Foundation
import Observation
import TempCodeContract

/// What the host detail's Activity sections read about one host (iOS thread
/// 21): its devices (when it is a Mac, or the Macs linked to it), the deploy
/// job and its log, its agent apps, and, on a Mac, the Mac bridge's calls past
/// the prompt. On the box's client it also holds the fleet (plan two's J2):
/// every computer's facts, its sync records and the open update wants. One per `EnvironmentClient`, built from its
/// socket, so it needs nothing else of the client.
///
/// Nothing polls on its own: a view runs `run(_:)` from `.task` while it is on
/// screen and the task's cancellation ends the loop (the devices watch and the
/// fleet's last loop send their unwatch on the way out). An answer that says
/// what is already held changes nothing, so no view draws again for it; the
/// first answer lands as plain state and the views decide what animates. Words live in HostExtrasText.swift.
@MainActor @Observable
public final class HostExtras {
    /// What a view keeps fresh while it shows.
    public enum Poll: Hashable, Sendable {
        /// `host.devices.hosts`: the Macs whose devices this host can show.
        case deviceHosts
        /// `host.devices.watch` for one Mac, re-sent when the reports stop.
        case devices(String)
        /// `host.deployStatus`, and the log once a run exists.
        case deploy
        /// `macBridge.activity` (a Mac's client).
        case macBridge
        /// `hosts.facts` once (the `hosts` pushes keep it), `sync.status` and `fleet.wants` (the box's client): the
        /// Computers list and every page. `hosts.unwatch` when the last such loop ends.
        case fleet
        /// The thread menu needs only the box’s hosts watch.
        case moveTargets
        /// `doctor.get { updates }`: this computer's agent apps.
        case apps
        /// `macBridge.far.list`: asks on his other computers this key may answer (a box's client; lane D1a).
        case farAsks
        /// `running.get`: what runs on this computer, thread by thread.
        case running
    }

    public nonisolated static let deviceHostsEveryMs: Double = 15_000
    /// The watch's own cadence on the host is 30 s; a report older than
    /// `devicesStaleMs` means the watch was lost and is sent again.
    public nonisolated static let devicesEveryMs: Double = 30_000
    public nonisolated static let devicesStaleMs: Double = 45_000
    public nonisolated static let deployEveryMs: Double = 5_000
    public nonisolated static let macBridgeEveryMs: Double = 5_000
    /// The sync records and the wants are asked again this often.
    public nonisolated static let fleetEveryMs: Double = 15_000
    /// The facts move by the `hosts` push and are asked at open and after a reconnect; again this often in case a
    /// computer went, which no push says.
    public nonisolated static let fleetHostsEveryMs: Double = 300_000
    /// Reading the agent apps asks each vendor for its newest version: once a minute is plenty.
    public nonisolated static let appsEveryMs: Double = 60_000
    /// The box pushes each change; the list is asked again this often in case a push was lost.
    public nonisolated static let farAsksEveryMs: Double = 30_000
    /// A look costs the computer about 20 ms; what runs moves by the minute.
    public nonisolated static let runningEveryMs: Double = 10_000
    /// While the socket is not open a loop looks again this often and sends nothing.
    public nonisolated static let waitForOpenMs: Double = 1_000
    /// The deploy log kept in memory; the sheet shows the last `LogTail.lines`.
    public nonisolated static let logLinesInMemory = 400

    /// One Mac's devices as this host last reported them.
    public struct DevicesState: Sendable, Hashable {
        public var report: HostDevicesReport?
        /// Why the last watch failed, when no report came instead.
        public var error: String?
        /// Clock milliseconds of the last report.
        public var lastReportAt: Double?
        /// A shutdown, delete or Open in Xcode is out for this device (the Mac's id for Open in Xcode).
        public var busy: String?

        public init(report: HostDevicesReport? = nil, error: String? = nil, lastReportAt: Double? = nil, busy: String? = nil) {
            self.report = report
            self.error = error
            self.lastReportAt = lastReportAt
            self.busy = busy
        }
    }

    /// The deploy log as the sheet reads it.
    public struct DeployLog: Sendable, Hashable {
        public var text: String = ""
        public var status: HostJobStatus?
        /// `host.log` answered and this socket hears the pushes.
        public var following = false

        public init() {}
    }

    /// The fleet as the box answers it: each computer's facts, kept fresh by the `hosts` push, its sync records, and
    /// the open update wants and the versions held.
    public struct FleetState: Sendable, Hashable {
        /// `hosts.facts` by environment id; nil before the first answer.
        public var hosts: [String: HostEntry]?
        /// His order of computers (environment ids, first is first).
        public var order: [String] = []
        /// `sync.status` by environment id; nil before the first answer.
        public var sync: [String: SyncComputer]?
        public var wants: FleetWantsAnswer?
        public var error: String?
        /// A Sync now is out: for every computer (`all`), or for these.
        public var syncingAll = false
        public var syncing: Set<String> = []

        public init() {}
    }

    public let environment: PairedEnvironment
    public private(set) var devices: [String: DevicesState] = [:]
    /// `host.devices.hosts`; nil before the first answer.
    public private(set) var deviceHosts: [HostDevicesHost]?
    public private(set) var deviceHostsError: String?
    public private(set) var deploy: DeployStatus?
    public private(set) var deployForbidden = false
    public private(set) var deployError: String?
    public private(set) var log = DeployLog()
    public private(set) var fleet = FleetState()
    /// `doctor.get`'s agent apps; nil before the first answer.
    public private(set) var apps: DoctorApps?
    public private(set) var appsError: String?
    public private(set) var macBridge: MacBridgeActivity?
    public private(set) var macBridgeForbidden = false
    public private(set) var macBridgeError: String?
    /// Asks waiting on his other computers that this key may answer, oldest first; nil before the first answer.
    public private(set) var farAsks: [FarAsk]?
    public private(set) var farAsksForbidden = false
    /// `running.get`'s last answer; nil before the first. A computer from before the call says so once (`runningUnknown`).
    public private(set) var running: RunningReport?
    public private(set) var runningUnknown = false
    /// The asks an answer is out for, by id.
    public private(set) var answering: Set<String> = []

    @ObservationIgnored private let socket: TempCodeSocket
    @ObservationIgnored private let clock: any SocketClock
    /// The `.fleet` loops running (the list, a page over it): the last to end sends `hosts.unwatch`.
    @ObservationIgnored private var fleetLoops = 0
    /// Clock milliseconds of the last `hosts.facts` answer; nil until one, and again once the pushes stop.
    @ObservationIgnored private var hostsAskedAt: Double?
    /// The unwatch on its way, which a loop starting meanwhile waits out so its own ask lands after it.
    @ObservationIgnored private var unwatching: Task<Void, Never>?

    public init(socket: TempCodeSocket, environment: PairedEnvironment, clock: any SocketClock) {
        self.socket = socket
        self.environment = environment
        self.clock = clock
    }

    // MARK: - derived

    /// Where the deploy is: the log's status once following (it moves with the
    /// pushes), else the last poll's.
    public var deployJob: HostJobStatus? {
        if let status = log.status { return status }
        guard let deploy else { return nil }
        return HostJobStatus(job: .deploy, phase: deploy.phase, target: deploy.target, startedAt: deploy.startedAt, finishedAt: deploy.finishedAt, exit: deploy.exit, stoppable: deploy.stoppable)
    }

    // MARK: - the connection

    /// The session closed: what it held on the host (the `host-log`
    /// subscription, the devices watch) is gone with it. The next round of
    /// each loop asks again, however quickly the socket comes back.
    public func connectionLost() {
        log.following = false
        hostsAskedAt = nil
        for mac in devices.keys { devices[mac]?.lastReportAt = nil }
    }

    // MARK: - pushes

    /// `host.devices`, `host-log`, `hosts` and `hosts-order`; everything else is the client's.
    public func applyPush(_ push: ServerPush) {
        switch push {
        case .hosts(let value):
            // Only a socket that asked `hosts.facts` hears it; an entry it did not list yet joins at the end.
            guard let hosts = fleet.hosts, hosts[value.host.environmentId] != value.host else { return }
            fleet.hosts?[value.host.environmentId] = value.host
        case .hostsOrder(let value):
            guard fleet.order != value.order else { return }
            fleet.order = value.order
        case .hostDevices(let value):
            land(value.report)
        case .macBridgeFar(let value):
            farAsks = FarAskWords.sorted(value.asks)
        case .hostLog(let value):
            guard value.job == .deploy else { return }
            let text = LogTail.apply(log.text, append: value.append, reset: value.reset ?? false)
            log.text = LogTail.cap(text, lines: Self.logLinesInMemory)
            log.status = value.status
        default:
            break
        }
    }

    // MARK: - the loops

    /// Keeps `poll` fresh until the calling task is cancelled, or until the
    /// key turns out not to be allowed to read it. While the socket is not
    /// open it sends nothing; when it opens again, what a lost connection
    /// dropped is asked again (the devices watch, the deploy log).
    public func run(_ poll: Poll) async {
        if poll == .fleet || poll == .moveTargets {
            await unwatching?.value
            fleetLoops += 1
        }
        var wasOpen = false
        while !Task.isCancelled {
            guard await socket.isOpen else {
                wasOpen = false
                do { try await clock.sleep(ms: Self.waitForOpenMs) } catch { break }
                continue
            }
            let reopened = !wasOpen
            wasOpen = true
            guard await tick(poll, reopened: reopened) else { break }
            do { try await clock.sleep(ms: Self.every(poll)) } catch { break }
        }
        if case .devices(let mac) = poll {
            // Best effort, on a task of its own: this one is cancelled.
            let socket = self.socket
            Task { _ = try? await socket.request(Methods.HostDevicesUnwatch.self, .init(environmentId: mac)) }
        }
        if poll == .fleet || poll == .moveTargets {
            fleetLoops -= 1
            if fleetLoops == 0 { unwatchHosts() }
        }
    }

    /// No loop shows the fleet: the box stops pushing it here. Best effort; a box without the method keeps pushing.
    private func unwatchHosts() {
        hostsAskedAt = nil
        let socket = self.socket
        unwatching = Task {
            if await socket.isOpen { _ = try? await socket.request(Methods.HostsUnwatch.self, .init()) }
        }
    }

    nonisolated static func every(_ poll: Poll) -> Double {
        switch poll {
        case .deviceHosts: deviceHostsEveryMs
        case .devices: devicesEveryMs
        case .deploy: deployEveryMs
        case .macBridge: macBridgeEveryMs
        case .fleet, .moveTargets: fleetEveryMs
        case .apps: appsEveryMs
        case .farAsks: farAsksEveryMs
        case .running: runningEveryMs
        }
    }

    /// One round of `poll`; false stops the loop (the key may not read it).
    private func tick(_ poll: Poll, reopened: Bool) async -> Bool {
        switch poll {
        case .deviceHosts:
            await refreshDeviceHosts()
            return true
        case .devices(let mac):
            let last = devices[mac]?.lastReportAt
            if reopened || last == nil || clock.now - (last ?? 0) > Self.devicesStaleMs { await watch(mac) }
            return true
        case .deploy:
            await refreshDeploy()
            guard !deployForbidden else { return false }
            if let deploy, deploy.phase != .idle {
                // A run exists: take its log once, again after a reconnect (the
                // box restarts into the new build mid-deploy) or for a new run.
                let newRun = log.status?.startedAt != deploy.startedAt && deploy.phase != .done
                if !log.following || reopened || newRun { await followDeployLog() }
            }
            return true
        case .macBridge:
            await refreshMacBridge()
            return !macBridgeForbidden
        case .fleet, .moveTargets:
            let stale = hostsAskedAt.map { clock.now - $0 >= Self.fleetHostsEveryMs } ?? true
            if poll == .fleet {
                await refreshFleet(facts: reopened || stale)
            } else if reopened || stale, let answer = try? await socket.request(Methods.HostsFacts.self, .init()), !Task.isCancelled {
                applyHosts(answer, to: &fleet)
            }
            return true
        case .apps:
            await refreshApps()
            return true
        case .farAsks:
            await refreshFarAsks()
            return !farAsksForbidden
        case .running:
            await refreshRunning()
            return !runningUnknown
        }
    }

    // MARK: - reads

    /// A failed read's line. None while the link is on its way: the computer's own state says that at the top of its page,
    /// and the read is made again once it opens.
    static func said(_ error: ActionError) -> String? {
        switch error {
        case .blocked(.connecting), .blocked(.reconnecting), .blocked(.suspended): nil
        default: error.message
        }
    }

    public func refreshDeviceHosts() async {
        do {
            deviceHosts = try await call(Methods.HostDevicesHosts.self, .init())
            deviceHostsError = nil
        } catch {
            if Task.isCancelled { return }
            deviceHostsError = Self.said(error)
        }
    }

    /// Opens (or renews) this socket's watch of one Mac; the answer is a report.
    public func watch(_ mac: String) async {
        do {
            land(try await call(Methods.HostDevicesWatch.self, .init(environmentId: mac)))
        } catch {
            if Task.isCancelled { return }
            devices[mac, default: DevicesState()].error = Self.said(error)
        }
    }

    public func refreshDeploy() async {
        do {
            deploy = try await call(Methods.HostDeployStatus.self, .init())
            deployError = nil
        } catch {
            if Task.isCancelled { return }
            if error.isForbidden { deployForbidden = true } else { deployError = error.message }
        }
    }

    /// `host.log { job: deploy }`: the whole log so far replaces what is held,
    /// and this socket hears the `host-log` pushes from now on.
    public func followDeployLog() async {
        do {
            let answer = try await call(Methods.HostLog.self, .init(job: .deploy))
            log.text = LogTail.cap(answer.text, lines: Self.logLinesInMemory)
            log.status = answer.status
            log.following = true
        } catch {
            if Task.isCancelled { return }
            if error.isForbidden { deployForbidden = true } else { deployError = error.message }
        }
    }

    public func refreshMacBridge() async {
        do {
            macBridge = try await call(Methods.MacBridgeActivity.self, .init())
            macBridgeError = nil
        } catch {
            if Task.isCancelled { return }
            if error.isForbidden { macBridgeForbidden = true } else { macBridgeError = error.message }
        }
    }

    /// `macBridge.far.list`; this socket hears `macBridge.far` from then on.
    public func refreshFarAsks() async {
        do {
            farAsks = FarAskWords.sorted(try await call(Methods.MacBridgeFarList.self, .init()))
        } catch {
            if Task.isCancelled { return }
            if error.isForbidden { farAsksForbidden = true }
        }
    }

    /// `running.get`: a read that fails keeps the last one.
    public func refreshRunning() async {
        do {
            let next = try await socket.request(Methods.RunningGet.self, .init())
            if next != running { running = next }
        } catch {
            if HostCan.saysUnknown(error) { runningUnknown = true }
        }
    }

    /// `macBridge.far.decide`: his answer, carried by the box to the computer the ask waits on. `faceId`: an
    /// always-ask was answered after Face ID (FarAskWords.needsFaceID); the box and the computer refuse it without.
    public func answerFarAsk(_ ask: FarAsk, allow: Bool, faceId: Bool) async throws {
        try gate(.farAnswer)
        answering.insert(ask.request.id)
        defer { answering.remove(ask.request.id) }
        _ = try await call(Methods.MacBridgeFarDecide.self, .init(computer: ask.computer, id: ask.request.id, allow: allow, faceId: faceId ? true : nil))
        farAsks?.removeAll { $0.computer == ask.computer && $0.request.id == ask.request.id }
    }

    private func applyHosts(_ answer: Methods.HostsFacts.Output, to state: inout FleetState) {
        state.hosts = Dictionary(answer.hosts.map { ($0.environmentId, $0) }, uniquingKeysWith: { _, last in last })
        state.order = answer.order
        hostsAskedAt = clock.now
    }

    /// The reads side by side, `hosts.facts` only with `facts`; one that fails keeps what the last one said, and the
    /// first failure is the error. Answers that say what is held already leave `fleet` untouched.
    public func refreshFleet(facts: Bool = true) async {
        let socket = self.socket
        async let hosts: Result<Methods.HostsFacts.Output, ActionError>? = facts ? Self.attempt { try await socket.request(Methods.HostsFacts.self, .init()) } : nil
        async let sync = Self.attempt { try await socket.request(Methods.SyncStatus.self, .init()) }
        async let wants = Self.attempt { try await socket.request(Methods.FleetWants.self, .init()) }
        let (h, s, w) = await (hosts, sync, wants)
        guard !Task.isCancelled else { return }
        var next = fleet
        if case .success(let answer)? = h {
            applyHosts(answer, to: &next)
        }
        if case .success(let answer) = s { next.sync = Self.byComputer(answer) }
        if case .success(let answer) = w { next.wants = answer }
        // A facts read that failed is asked again on the next round: no answer moved `hostsAskedAt`.
        next.error = [h?.failure, s.failure, w.failure].compactMap { $0 }.first.flatMap(Self.said)
        if next != fleet { fleet = next }
    }

    public func refreshApps() async {
        do {
            apps = try await call(Methods.DoctorGet.self, .init(updates: true))
            appsError = nil
        } catch {
            if Task.isCancelled { return }
            appsError = Self.said(error)
        }
    }

    // MARK: - actions

    /// `host.deploy { ref: master }`, then the log from its first line.
    public func startDeploy() async throws {
        try gate(.deploy)
        deploy = try await call(Methods.HostDeploy.self, .init(ref: "master"))
        log = DeployLog()
        await followDeployLog()
    }

    /// The device's row shows a spinner while `busy` names it; the answer is the Mac's report after the act.
    public func shutdownSimulator(mac: String, udid: String) async throws {
        try gate(.deviceActions)
        devices[mac, default: DevicesState()].busy = udid
        defer { devices[mac]?.busy = nil }
        land(try await call(Methods.HostSimulatorShutdown.self, .init(environmentId: mac, udid: udid)))
    }

    public func deleteSimulator(mac: String, udid: String) async throws {
        try gate(.deviceActions)
        devices[mac, default: DevicesState()].busy = udid
        defer { devices[mac]?.busy = nil }
        land(try await call(Methods.HostSimulatorDelete.self, .init(environmentId: mac, udid: udid)))
    }

    /// Opens Xcode's Devices and Simulators window on the Mac.
    public func openXcode(mac: String) async throws {
        try gate(.deviceActions)
        devices[mac, default: DevicesState()].busy = mac
        defer { devices[mac]?.busy = nil }
        _ = try await call(Methods.HostDeviceOpenXcode.self, .init(environmentId: mac))
    }

    /// `sync.now` on the box: one computer's legs (`host`), or every computer's (Sync all). The answer is the fresh
    /// records; the other computers report through their facts and the next read.
    public func syncNow(host: String? = nil) async throws {
        try gate(.sync)
        if let host { fleet.syncing.insert(host) } else { fleet.syncingAll = true }
        defer { if let host { fleet.syncing.remove(host) } else { fleet.syncingAll = false } }
        fleet.sync = Self.byComputer(try await call(Methods.SyncNow.self, .init(host: host)))
    }

    /// `fleet.update.run`: his press of Update all… or a page's Update…; the answer is the wants as written.
    public func runUpdate(_ targets: [Methods.FleetUpdateRun.Params.Target]) async throws {
        try gate(.update)
        fleet.wants = try await call(Methods.FleetUpdateRun.self, .init(targets: targets))
    }

    /// `fleet.update.cancel`: drops a computer's open want.
    public func cancelUpdate(environmentId: String) async throws {
        try gate(.update)
        fleet.wants = try await call(Methods.FleetUpdateCancel.self, .init(environmentId: environmentId))
    }

    /// `macBridge.stop`: what the Mac's own Stop does for a running or held
    /// call. Called on the Mac's client; then one refresh.
    public func stopMacCall(id: String) async throws {
        try gate(.macStop)
        _ = try await call(Methods.MacBridgeStop.self, .init(id: id))
        await refreshMacBridge()
    }

    // MARK: - landing

    private func land(_ report: HostDevicesReport) {
        var state = devices[report.environmentId] ?? DevicesState()
        state.report = report
        state.error = nil
        state.lastReportAt = clock.now
        devices[report.environmentId] = state
    }

    private nonisolated static func byComputer(_ answer: SyncAnswer) -> [String: SyncComputer] {
        Dictionary(answer.computers.map { ($0.environmentId, $0) }, uniquingKeysWith: { _, last in last })
    }

    // MARK: - the wire

    /// Refused before the wire when the key lacks the capability, with the sentence the section shows.
    private func gate(_ access: HostExtrasAccess) throws {
        guard access.allowed(environment) else { throw ActionError.refused(message: access.reason, forbidden: true) }
    }

    private func call<M: ContractMethod>(_ method: M.Type, _ params: M.Params) async throws(ActionError) -> M.Output {
        do {
            return try await socket.request(method, params)
        } catch {
            throw ActionError.wrap(error)
        }
    }

    /// One request as a result, so several can run side by side.
    private nonisolated static func attempt<T: Sendable>(_ body: @Sendable () async throws -> T) async -> Result<T, ActionError> {
        do {
            return .success(try await body())
        } catch {
            return .failure(ActionError.wrap(error))
        }
    }
}

extension ActionError {
    /// The key's capabilities said no (`forbidden: … needs …`).
    public var isForbidden: Bool {
        if case .refused(_, let forbidden) = self { return forbidden }
        return false
    }
}

private extension Result {
    var failure: Failure? {
        if case .failure(let error) = self { return error }
        return nil
    }
}

// MARK: - master's release

/// Master's release.json, read by the phone itself from GitHub (the desktop's
/// `deploy.master` is local-only): fetched while a drift mark or a host
/// detail is on screen, every ten minutes, and again when the app comes
/// forward after fifteen idle minutes, the desktop's cadence
/// (src/main/deployDrift.ts). A failure keeps the last value. Several
/// runners share one fetch.
@MainActor @Observable
public final class MasterReleaseWatcher {
    public static let shared = MasterReleaseWatcher()

    public nonisolated static let url = URL(string: "https://raw.githubusercontent.com/LandonDev/docket/master/release.json")!
    public nonisolated static let everyMs: Double = 600_000
    public nonisolated static let focusRecheckMs: Double = 900_000
    public nonisolated static let timeoutSeconds: TimeInterval = 15

    public typealias Fetch = @Sendable (URL) async throws -> Data

    public private(set) var release: MasterRelease?
    /// The last attempt failed (network, a non-200, JSON without `n`).
    public private(set) var fetchFailed = false
    /// Clock milliseconds of the last attempt.
    public private(set) var fetchedAt: Double?

    @ObservationIgnored private var inflight: Task<Void, Never>?
    @ObservationIgnored private let fetch: Fetch
    @ObservationIgnored private let clock: any SocketClock

    public init(clock: any SocketClock = SystemClock(), fetch: @escaping Fetch = MasterReleaseWatcher.urlSessionFetch) {
        self.clock = clock
        self.fetch = fetch
    }

    /// GET with no cache and a 15 s timeout; anything but a 200 is a failure.
    public nonisolated static let urlSessionFetch: Fetch = { url in
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeoutSeconds)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }

    /// Fetches when due, then sleeps until the next due moment, until cancelled.
    public func run() async {
        while !Task.isCancelled {
            if let at = fetchedAt {
                let wait = at + Self.everyMs - clock.now
                if wait > 0 {
                    do { try await clock.sleep(ms: wait) } catch { return }
                    continue
                }
            }
            await refresh()
        }
    }

    /// The app came forward: fetch only when the last attempt is older than the focus recheck.
    public func foreground() async {
        if let at = fetchedAt, clock.now - at <= Self.focusRecheckMs { return }
        await refresh()
    }

    /// One fetch, shared with any runner that asks while it is out.
    public func refresh() async {
        if let inflight {
            await inflight.value
            return
        }
        fetchedAt = clock.now
        let fetch = self.fetch
        let task = Task { [weak self] in
            let result: Result<Data, any Error>
            do { result = .success(try await fetch(Self.url)) } catch { result = .failure(error) }
            self?.land(result)
        }
        inflight = task
        await task.value
        inflight = nil
    }

    private func land(_ result: Result<Data, any Error>) {
        guard case .success(let data) = result, let parsed = MasterRelease.parse(data, now: clock.now) else {
            fetchFailed = true
            return
        }
        release = parsed
        fetchFailed = false
    }
}
