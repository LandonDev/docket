import Foundation
import Observation
import TempCodeContract

/// What a terminal's stream draws on while its screen is up: the app's terminal view. Each call has drawn when it returns.
@MainActor
public protocol TerminalSink: AnyObject {
    func write(_ bytes: Data)
    func resize(cols: Int, rows: Int)
}

/// The phone's end of a terminal on a server (docs/agents/servers.md "4. Terminal stream"), the port of
/// src/renderer/src/lib/serverStream.ts: a socket of its own, opened again by itself when it drops; output that joins
/// the screen with no gap and nothing twice; the count of what was drawn, sent back; and who drives. While its screen is
/// not up nothing is parsed: what comes is kept, up to a limit, and past that the screen is asked for whole.
@MainActor @Observable
public final class TerminalStream {
    public enum Status: Hashable, Sendable {
        case opening
        case live
        /// The link dropped: the last screen stays, and it is asked for again.
        case again
        case ended(ServerStreamFrame.End)
        /// It did not open and will not by itself.
        case refused(String)
    }

    public struct Size: Hashable, Sendable {
        public let cols: Int
        public let rows: Int

        public init(cols: Int, rows: Int) {
            self.cols = cols
            self.rows = rows
        }
    }

    public private(set) var status: Status = .opening
    /// This phone has the keyboard.
    public private(set) var mine = false
    public private(set) var driver: TerminalDriver?
    /// This socket has said who drives. Its first screen comes before that, and `mine` is still the last socket's.
    public private(set) var toldDriver = false
    /// The terminal's size, its driver's; nil before the first screen.
    public private(set) var size: Size?

    /// Home, as a stream asks it.
    public struct Home {
        let attach: (_ drive: Bool) async throws -> StreamOpenAnswer
        let drive: (_ stream: String, _ take: Bool) async throws -> ServerTerminal
        let rpc: () -> URL?
        let socket: VideoStreamSocketFactory
    }

    struct Pace {
        /// Between tries, by how many failed in a row. The first is at once.
        var again: [Duration] = [.zero, .milliseconds(500), .seconds(1), .seconds(2), .seconds(4), .seconds(8)]
        /// A screen that shows nothing new for this long is asked whether it is still there.
        var beat: Duration = .seconds(5)
        var hiddenBeat: Duration = .seconds(30)
        /// After a sleep, or when home's link came back, the answer must come this fast.
        var prompt: Duration = .milliseconds(1500)
        /// Drawn bytes are told this late at most.
        var ack: Duration = .milliseconds(100)
        /// What he types while the link is down goes when it is back, unless it is older than this.
        var typed: Duration = .seconds(5)
    }

    /// Kept for a terminal nobody sees; past it the screen is asked for whole when it shows.
    static let heldMax = 256 * 1024
    static let typedMax = 4 * 1024
    /// A paste goes in pieces, so a key after it is not behind one great message.
    static let inputPiece = 32 * 1024
    /// A full reset and the new screen in one bite, and nothing painted until it is whole: no blank frame between.
    static let beforeScreen = Data("\u{1b}c\u{1b}[?2026h".utf8)
    static let afterScreen = Data("\u{1b}[?2026l".utf8)
    /// The computer the server is reached from is away: a terminal that was open there is waited for.
    private static let away: Set<String> = ["unreachable", "dropped", "timed-out"]

    public let terminalId: String
    /// Takes the keyboard when nobody has it; a thread's terminal is watched until he takes over.
    @ObservationIgnored public var drives: Bool

    private let home: Home
    private let pace: Pace
    /// The stream's id at the service, and the one it had before the link dropped.
    @ObservationIgnored private var stream: String?
    @ObservationIgnored private var before: String?
    /// Moves with every open: what an older one hears is dropped.
    @ObservationIgnored private var round = 0
    @ObservationIgnored private var tries = 0
    @ObservationIgnored private var closed = false
    @ObservationIgnored private var paused = false
    @ObservationIgnored private var line: Line?
    @ObservationIgnored private var retrying: Task<Void, Never>?
    @ObservationIgnored private var beat: Task<Void, Never>?
    @ObservationIgnored private var acking: Task<Void, Never>?
    @ObservationIgnored private var asked: UInt32 = 0
    @ObservationIgnored private var answered: UInt32 = 0

    @ObservationIgnored private weak var sink: (any TerminalSink)?
    /// Every byte before this is here; before `told`, the service knows it is drawn.
    @ObservationIgnored private var have = 0
    @ObservationIgnored private var told = 0
    /// The screen lacks something only a new one gives it.
    @ObservationIgnored private var stale = true
    @ObservationIgnored private var held: [Data] = []
    @ObservationIgnored private var heldBytes = 0
    @ObservationIgnored private var typed: (bytes: Data, since: ContinuousClock.Instant)?
    @ObservationIgnored private var wanted: Size?

    /// One socket: what goes out keeps its order.
    private struct Line {
        let socket: any VideoStreamSocket
        let out: AsyncStream<Data>.Continuation
        let tasks: [Task<Void, Never>]

        func end() {
            out.finish()
            tasks.forEach { $0.cancel() }
            socket.cancel()
        }
    }

    init(terminalId: String, drives: Bool, home: Home, pace: Pace = Pace()) {
        self.terminalId = terminalId
        self.drives = drives
        self.home = home
        self.pace = pace
        open()
    }

    // MARK: - the screen

    /// Its terminal view is on screen. `blank`: it holds nothing of this terminal yet.
    public func show(_ sink: any TerminalSink, blank: Bool) {
        self.sink = sink
        if blank { stale = true }
        if stale {
            redraw()
        } else {
            for bytes in held { sink.write(bytes) }
            drewOne()
        }
        dropHeld()
        pulse()
    }

    /// Nobody sees it: nothing is parsed from here on.
    public func hide(_ sink: any TerminalSink) {
        // a new screen may have come up before the old one went
        guard self.sink === sink else { return }
        self.sink = nil
        pulse()
    }

    private func redraw() {
        dropHeld()
        stale = true
        say(.redraw)
    }

    private func dropHeld() {
        held = []
        heldBytes = 0
    }

    private func screen(seq: Int, cols: Int, rows: Int, codes: Data) {
        set(\.size, Size(cols: cols, rows: rows))
        // back after a drop, with everything that screen stands for already here: his place in it and his selection stay
        if !stale, seq <= have { return resized(cols, rows) }
        have = seq
        dropHeld()
        guard let sink else {
            stale = true
            return
        }
        stale = false
        sink.resize(cols: cols, rows: rows)
        sink.write(Self.beforeScreen + codes + Self.afterScreen)
        told = min(told, seq)
        ack()
    }

    /// In its place among the bytes; one that comes while nobody looks is in the screen asked for next.
    private func resized(_ cols: Int, _ rows: Int) {
        guard let sink else {
            stale = true
            return
        }
        if !stale { sink.resize(cols: cols, rows: rows) }
    }

    private func output(seq: Int, bytes: Data) {
        switch ServerStreamFrame.news(have: have, seq: seq, bytes: bytes) {
        case .none: return
        case .gap:
            if sink != nil { redraw() }
            stale = true
        case .bytes(let new, let next):
            have = next
            if stale { return }
            if let sink {
                sink.write(new)
                return drewOne()
            }
            held.append(new)
            heldBytes += new.count
            if heldBytes > Self.heldMax {
                dropHeld()
                stale = true
            }
        }
    }

    /// Something was drawn: told at once when it is much, else in a moment.
    private func drewOne() {
        if have - told >= ServerStreamFrame.ackEvery { return ack() }
        guard acking == nil, have > told else { return }
        acking = Task { [weak self, pace] in
            try? await Task.sleep(for: pace.ack)
            guard !Task.isCancelled else { return }
            self?.ack()
        }
    }

    private func ack() {
        acking?.cancel()
        acking = nil
        guard !closed, !stale, sink != nil else { return }
        told = have
        say(.ack(upTo: have))
    }

    // MARK: - his keys

    /// At once, on the terminal's own socket, or in their order as soon as it says who drives. A watcher's go nowhere:
    /// neither from here nor past the service.
    public func type(_ bytes: Data) {
        if toldDriver {
            if mine { input(bytes) }
            return
        }
        guard status == .again || status == .opening || status == .live, !paused else { return }
        let now = ContinuousClock.now
        var waiting = typed.flatMap { now - $0.since > pace.typed ? nil : $0 } ?? (bytes: Data(), since: now)
        guard waiting.bytes.count + bytes.count <= Self.typedMax else { return }
        waiting.bytes.append(bytes)
        typed = waiting
    }

    private func input(_ bytes: Data) {
        var rest = bytes
        while !rest.isEmpty {
            say(.input(rest.prefix(Self.inputPiece)))
            rest = rest.dropFirst(Self.inputPiece)
        }
    }

    /// The room this phone has. Only the driver's shapes the terminal: a phone that watches never reshapes another's.
    /// It is remembered for when he takes over.
    public func fit(_ room: Size) {
        wanted = room
        if toldDriver, mine, size != room { say(.resize(cols: room.cols, rows: room.rows)) }
    }

    /// Take over, or Hand back.
    public func drive(_ take: Bool) async throws {
        guard let stream else { return }
        let round = round
        let terminal = try await home.drive(stream, take)
        guard round == self.round else { return }
        var held = false
        if case .owner(let owner)? = terminal.driver { held = owner.stream == stream }
        driven(held, terminal.driver)
    }

    private func driven(_ now: Bool, _ driver: TerminalDriver?) {
        // the keyboard this phone had before its link dropped, held by a socket that is gone; or nobody's
        var left = false
        if case .owner(let owner)? = driver { left = owner.stream == before }
        if !now, left || (driver == nil && drives) {
            before = nil
            let round = round
            Task {
                do {
                    try await drive(true)
                } catch {
                    // a link that dropped under the question says nothing of the socket after it
                    if round == self.round { settle(false, driver) }
                }
            }
            return
        }
        settle(now, driver)
    }

    private func settle(_ now: Bool, _ driver: TerminalDriver?) {
        let new = !toldDriver || !mine
        set(\.mine, now)
        set(\.driver, driver)
        // answered after its link dropped: the next socket asks for the keyboard, and what he typed waits for it
        guard line != nil else { return }
        set(\.toldDriver, true)
        let waiting = typed
        typed = nil
        guard now else { return }
        before = nil
        if new, let wanted { fit(wanted) }
        if let waiting, ContinuousClock.now - waiting.since <= pace.typed { input(waiting.bytes) }
    }

    // MARK: - the socket

    /// Asked again after a refusal, or now instead of after the wait.
    public func retry() {
        guard !closed, status != .live else { return }
        tries = 0
        paused = false
        set(\.status, size == nil ? .opening : .again)
        open()
    }

    /// The phone woke, or home's link came back: a socket that does not answer at once is given up.
    public func check() {
        if closed { return }
        if paused { return retry() }
        if status == .live { ping(within: pace.prompt) } else if retrying != nil { retry() }
    }

    /// The phone sleeps: the socket goes, so the shell is not left to a phone nobody holds. The screen stays as it was.
    public func pause() {
        guard !closed, !paused, status == .live || status == .again || status == .opening else { return }
        paused = true
        round += 1
        retrying?.cancel()
        retrying = nil
        leave()
        if status == .live { set(\.status, .again) }
    }

    public func close() {
        closed = true
        round += 1
        for task in [retrying, acking] { task?.cancel() }
        sink = nil
        leave()
    }

    private func open() {
        retrying?.cancel()
        retrying = nil
        round += 1
        let mine = round
        leave()
        Task { await self.attach(mine) }
    }

    private func attach(_ round: Int) async {
        let answer: StreamOpenAnswer
        do {
            answer = try await home.attach(drives || mine)
        } catch {
            guard round == self.round else { return }
            return refused(error)
        }
        guard round == self.round else { return }
        guard let rpc = home.rpc(), let url = ServerStreamFrame.url(rpc: rpc, stream: answer.stream, ticket: answer.ticket) else { return later() }
        if let stream, mine { before = stream }
        stream = answer.stream
        let socket = home.socket(url)
        let (frames, out) = AsyncStream<Data>.makeStream()
        let sender = Task.detached { for await frame in frames { try? await socket.send(frame) } }
        let reader = Task { [weak self] in
            while let message = try? await socket.receive() {
                guard let self, round == self.round else { return }
                if let frame = ServerStreamFrame(message) { self.heard(frame) }
            }
            guard let self, round == self.round, !Task.isCancelled else { return }
            if case .ended = self.status { return }
            self.later()
        }
        line = Line(socket: socket, out: out, tasks: [sender, reader])
    }

    private func refused(_ error: any Error) {
        let own = ServersError.of(error)
        if own?.code == "ended" {
            set(\.mine, false)
            return set(\.status, .ended(.init()))
        }
        // a link that dropped, or a service that restarts: neither says anything of the terminal
        let waits: Bool
        if let own {
            waits = own.code == "service-away" || (Self.away.contains(own.code) && size != nil)
        } else if case .server(_, let message)? = error as? TransportError {
            waits = message.prefixMatch(of: /(?i)(forbidden|refused|unknown method)\b/) == nil
        } else {
            waits = true
        }
        if waits { return later() }
        set(\.mine, false)
        set(\.status, .refused(own?.words ?? "This terminal could not be opened."))
    }

    private func heard(_ frame: ServerStreamFrame) {
        answered = asked
        switch frame {
        case .screen(let seq, let cols, let rows, let codes):
            tries = 0
            set(\.status, .live)
            screen(seq: seq, cols: cols, rows: rows, codes: codes)
            pulse()
        case .output(let seq, let bytes):
            output(seq: seq, bytes: bytes)
        case .size(let cols, let rows):
            set(\.size, Size(cols: cols, rows: rows))
            resized(cols, rows)
        case .driver(let mine, let driver):
            driven(mine, driver)
        case .end(let end):
            typed = nil
            set(\.mine, false)
            set(\.driver, nil)
            set(\.status, .ended(end))
            pulse()
        case .pong, .input, .resize, .redraw, .ack, .ping:
            break
        }
    }

    private func later() {
        guard !closed, !paused else { return }
        leave()
        if status != .opening { set(\.status, .again) }
        guard retrying == nil else { return }
        let wait = pace.again[min(tries, pace.again.count - 1)]
        tries += 1
        retrying = Task { [weak self] in
            try? await Task.sleep(for: wait)
            guard !Task.isCancelled, let self else { return }
            self.retrying = nil
            self.open()
        }
    }

    private func leave() {
        beat?.cancel()
        beat = nil
        line?.end()
        line = nil
        set(\.toldDriver, false)
    }

    /// A half-dead link says nothing: the socket is asked now and then, and one that does not answer is opened again.
    private func pulse() {
        beat?.cancel()
        beat = nil
        guard !closed, status == .live else { return }
        let wait = sink == nil ? pace.hiddenBeat : pace.beat
        beat = Task { [weak self] in
            try? await Task.sleep(for: wait)
            guard !Task.isCancelled, let self else { return }
            self.ping(within: self.pace.beat)
        }
    }

    private func ping(within limit: Duration) {
        beat?.cancel()
        asked &+= 1
        let nonce = asked
        say(.ping(nonce))
        beat = Task { [weak self] in
            try? await Task.sleep(for: limit)
            guard !Task.isCancelled, let self else { return }
            if self.answered == nonce { return self.pulse() }
            self.round += 1
            self.later()
        }
    }

    private func say(_ frame: ServerStreamFrame) {
        if let line, let message = frame.message { line.out.yield(message) }
    }

    /// Written only when it moves, so nothing is drawn again for a frame that changed nothing.
    private func set<V: Equatable>(_ path: ReferenceWritableKeyPath<TerminalStream, V>, _ value: V) {
        if self[keyPath: path] != value { self[keyPath: path] = value }
    }
}

/// The streams this phone holds, one a terminal, so a screen he leaves and comes back to is there at once. A stream no
/// screen holds is let go after a while, and its keyboard with it.
@MainActor
public final class ServerTerminals {
    static let grace: Duration = .seconds(30)

    private struct Held {
        let stream: TerminalStream
        var holders = 0
        var going: Task<Void, Never>?
    }

    private var held: [String: Held] = [:]
    private let make: (_ terminalId: String, _ drives: Bool) -> TerminalStream

    init(make: @escaping (_ terminalId: String, _ drives: Bool) -> TerminalStream) {
        self.make = make
    }

    /// Lives while the caller holds it: every `take` has its `release`.
    public func take(_ terminalId: String, drives: Bool) -> TerminalStream {
        var entry = held[terminalId] ?? Held(stream: make(terminalId, drives))
        entry.going?.cancel()
        entry.going = nil
        entry.holders += 1
        if drives { entry.stream.drives = true }
        held[terminalId] = entry
        return entry.stream
    }

    public func release(_ terminalId: String) {
        guard var entry = held[terminalId] else { return }
        entry.holders -= 1
        if entry.holders <= 0 {
            entry.going = Task { [weak self] in
                try? await Task.sleep(for: Self.grace)
                guard !Task.isCancelled, let self, let entry = self.held[terminalId], entry.holders <= 0 else { return }
                entry.stream.close()
                self.held[terminalId] = nil
            }
        }
        held[terminalId] = entry
    }

    /// The stream a screen holds now, for a bar beside it.
    public func of(_ terminalId: String) -> TerminalStream? { held[terminalId]?.stream }

    public func check() { held.values.forEach { $0.stream.check() } }

    public func pause() { held.values.forEach { $0.stream.pause() } }
}
