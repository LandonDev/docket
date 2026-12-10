import ComputerCore
import ComputerProtocol
import ComputerServiceKit
import Foundation

/// One video stream (docs/computer-protocol.md §30): the shell's side of one encoder. It paces the
/// capture's pictures to the stream's fps, keeps screen-relay's flow (frames sent and not acked, the
/// pause, the bitrate, the three seconds without an ack), sends a still picture again to sharpen it, and
/// writes each access unit to the bytes pipe as one record. A screen stream started with `input` also posts
/// the host's input records as the person's own events. Capture calls it on the window's queue, the pipe's
/// reader with acks and input, the shell's video clock with ticks; the lock orders them.
final class VideoStream: VideoOutput, @unchecked Sendable {
    let id: Int
    /// the session and window an agent's clicks are drawn for; a screen stream's are "" and 0, which none is
    let session: String
    let windowID: UInt32
    let mode: VideoMode
    /// the capture this stream joined: its end and its hold are this one's, never a newer one's
    let entry: WindowVideoEntry
    /// a screen stream's input (§30 "A whole screen"), when it took `input`: what it holds, and where it posts
    private var input: (state: ScreenInputState, poster: any ScreenEventPosting)?

    private let lock = NSLock()
    private var flow = FlowControl()
    private var pacer: FramePacer
    private var still: StillWindow
    private var generation: UInt32 = 0
    /// pictures admitted and not yet encoded or dropped: they hold places in the flow's window
    private var reserved = 0
    private var bitrate: Int
    private var over = false
    private var toldTimeout = false
    /// no frame goes out until a keyframe: at the start, in a new generation, after a frame the flow refused
    private var needKey = true
    private var broken = false
    /// the picture's size now: the start size, then each sent frame's; a click maps into it
    private var picture = PixelSize(width: 0, height: 0)
    // `budget`'s probe at the flow's edge (`probeAtTheEdge`)
    private var edgeSince: UInt64 = 0
    private var edgeAcked: UInt64 = 0
    private var edgeDrops = 0
    private var edgeTarget: UInt64 = 0
    private var lastTarget: UInt64 = 0
    private var lastCutUs: UInt64 = 0
    private(set) var encoder: (any VideoEncoder)?
    private let write: @Sendable (Data) -> Void
    private let fail: @Sendable (String) -> Void
    /// the trace's line, when tracing: each second's encode times of the frames sent (the host's proof reads them)
    private let report: (@Sendable (String) -> Void)?
    private var encodes: [UInt64] = []
    private var reportedAt: UInt64 = 0

    /// `write` puts a record on the bytes pipe; `fail` ends the stream with `error`.
    init(id: Int, session: String, windowID: UInt32, entry: WindowVideoEntry, spec: VideoEncoderSpec, input poster: (any ScreenEventPosting)? = nil,
         write: @escaping @Sendable (Data) -> Void, fail: @escaping @Sendable (String) -> Void, report: (@Sendable (String) -> Void)? = nil) {
        self.id = id
        input = poster.map { (ScreenInputState(doubleClickSeconds: $0.doubleClickSeconds), $0) }
        self.report = report
        self.session = session
        self.windowID = windowID
        self.entry = entry
        self.mode = spec.mode
        self.write = write
        self.fail = fail
        bitrate = spec.bitrate
        pacer = FramePacer(fps: spec.fps)
        still = StillWindow(fps: spec.fps)
        flow.configure(
            UInt64(ComputerDefaults.VideoStream.minBitrate), UInt64(spec.bitrate), UInt64(ComputerDefaults.VideoStream.maxBitrate), fps: spec.fps
        )
    }

    func attach(_ encoder: any VideoEncoder) {
        lock.withLock {
            self.encoder = encoder
            picture = encoder.startSize
        }
    }

    var pictureSize: PixelSize { lock.withLock { picture } }

    /// The stream is over: nothing more is admitted or written, and every key and button its input holds is
    /// let go. True the first time.
    @discardableResult
    func end() -> Bool {
        lock.withLock {
            guard !over else { return false }
            over = true
            if var held = input {
                held.poster.post(held.state.releaseAll())
                input = nil
            }
            return true
        }
    }

    /// One input record from the host: posted when the stream took `input`, else dropped, as is one that does
    /// not decode. Posted under the lock, so nothing this stream sent lands after the end's release.
    func input(_ record: VideoRecord) {
        lock.withLock {
            guard !over, var held = input, let bounds = held.poster.displayBounds(),
                  let decoded = try? ScreenInputRecord.decode(record.payload) else { return }
            held.poster.post(held.state.apply(decoded, bounds: bounds, micros: monotonicMicros()))
            input = held
        }
    }

    // MARK: VideoOutput

    func admit(captureMicros: UInt64, again: Bool) -> Bool {
        lock.withLock {
            guard !over else { return false }
            if !again {
                still.picture(atUs: captureMicros)
                guard pacer.take(captureMicros) else { return false }
            }
            let now = monotonicMicros()
            guard !flow.paused(now), flow.frames.count + reserved < flow.window else { return false }
            if again { still.repeated() }
            reserved += 1
            return true
        }
    }

    func encoded(_ unit: EncodedVideo) {
        let record: Data? = lock.withLock {
            reserved = max(0, reserved - 1)
            guard !over else { return nil }
            if unit.generation != generation {
                // a new encoder starts its sequence at 1: the flow starts again, keeping the bitrate it learned
                generation = unit.generation
                let rate = flow.targetBitrate
                flow.reset()
                flow.targetBitrate = rate
                edgeAcked = 0
                needKey = true
            }
            // a frame that leans on one never sent waits for the next keyframe
            if needKey && !unit.keyframe {
                encoder?.keyframe()
                return nil
            }
            let now = monotonicMicros()
            let sequence = flow.lastEncoded &+ 1
            guard flow.enqueue(sequence, unit.accessUnit.count, unit.captureMicros, now) else {
                needKey = true
                encoder?.keyframe()
                return nil
            }
            needKey = false
            picture = unit.size
            if report != nil { encodes.append(unit.encodeMicros) }
            flow.sent(sequence, now)
            let frame = VideoFrame(
                generation: generation, sequence: sequence, keyframe: unit.keyframe, width: unit.size.width, height: unit.size.height,
                captureMicros: unit.captureMicros, accessUnit: unit.accessUnit
            )
            return try? VideoRecord.frame(stream: UInt32(id), frame)
        }
        // the window's queue calls one at a time, so records leave in the order they were encoded
        if let record { write(record) }
    }

    func dropped() {
        lock.withLock {
            reserved = max(0, reserved - 1)
            edgeDrops += 1
        }
    }

    func failed(_ why: String) {
        lock.withLock { broken = true }
        fail(why)
    }

    /// The encoder failed for good, perhaps before the stream was in the table.
    var hasFailed: Bool { lock.withLock { broken } }

    // MARK: Acks and the clock

    /// An ack from the host: of this generation, for the oldest frame out. An ack for a later frame
    /// credits every frame before it too, so a viewer that skipped one does not stall the stream.
    func ack(_ record: VideoRecord) {
        lock.withLock {
            guard !over, record.generation == generation else { return }
            let now = monotonicMicros()
            let wait = record.ackWaitMicros
            while let oldest = flow.frames.first, oldest.sent, oldest.sequence < record.sequence {
                guard flow.ack(oldest.sequence, now, wait) else { break }
            }
            flow.ack(record.sequence, now, wait)
        }
    }

    enum Tick: Equatable { case running, timedOut }

    /// The video clock: the flow's own update, the bitrate it asks for, the still window and the timeout.
    func tick(now: UInt64 = monotonicMicros()) -> Tick {
        let (result, newRate, sharpen, encoder, line) = lock.withLock { () -> (Tick, Int?, Bool, (any VideoEncoder)?, String?) in
            guard !over else { return (.running, nil, false, nil, nil) }
            var line: String?
            if report != nil, now >= reportedAt + 1_000_000 {
                if reportedAt != 0 { line = "video \(id) encode us: " + encodes.map(String.init).joined(separator: " ") }
                encodes.removeAll(keepingCapacity: true)
                reportedAt = now
            }
            if flow.timedOut(now) {
                defer { toldTimeout = true }
                return (toldTimeout ? .running : .timedOut, nil, false, nil, line)
            }
            flow.update(now)
            var newRate: Int?
            if mode == .budget {
                probeAtTheEdge(now)
                let wanted = Int(min(max(flow.frameBitrate(), UInt64(ComputerDefaults.VideoStream.minBitrate)), UInt64(ComputerDefaults.VideoStream.maxBitrate)))
                if wanted != bitrate {
                    bitrate = wanted
                    newRate = wanted
                }
            }
            return (.running, newRate, still.due(atUs: now), self.encoder, line)
        }
        if let line { report?(line) }
        if let newRate { encoder?.setBitrate(newRate) }
        if sharpen { encoder?.encodeLast() }
        return result
    }

    /// Not in screen-relay, under the lock: `budget`'s bitrate rising while the encoder drops frames.
    ///
    /// The flow raises its bitrate only from a sample of steady demand, and it starts the sample again
    /// whenever two sent frames are more than three frame intervals apart (`ack`'s gap test, meant for a
    /// source that went idle). screen-relay's x264 never drops a frame, so for it a gap is idleness. Our
    /// encoder in `budget` holds the bitrate with low-latency rate control, which drops most frames of a
    /// busy window: the gaps are the cap at work, not idleness, and the flow never probes. So the stream
    /// keeps the flow exactly as it is and applies the flow's own probe beside it, with the flow's numbers:
    /// a second in which the encoder dropped pictures the flow had admitted (the demand the flow cannot
    /// see), at least 8 acks came, the flow's network pressure is clear, the flow did not rise itself, and
    /// it made no cut in the last 2 s, raises `targetBitrate` by a tenth, up to the flow's maximum. Cuts
    /// stay the flow's own.
    private func probeAtTheEdge(_ now: UInt64) {
        if flow.targetBitrate < lastTarget { lastCutUs = now }
        defer { lastTarget = flow.targetBitrate }
        if edgeSince == 0 {
            edgeSince = now
            edgeTarget = flow.targetBitrate
            return
        }
        guard now >= edgeSince + 1_000_000 else { return }
        let acked = flow.acknowledged >= edgeAcked ? flow.acknowledged - edgeAcked : flow.acknowledged
        let drops = edgeDrops, rose = flow.targetBitrate > edgeTarget
        edgeSince = now
        edgeAcked = flow.acknowledged
        edgeDrops = 0
        edgeTarget = flow.targetBitrate
        guard drops > 0, acked >= 8, !rose, flow.networkPressure(now) == .clear, now >= lastCutUs + 2_000_000 else { return }
        flow.targetBitrate = min(flow.maxBitrate, flow.targetBitrate + flow.targetBitrate / 10)
        edgeTarget = flow.targetBitrate
    }

    /// What the stream has done, for the proof and a debug log.
    var counts: (sent: UInt64, acked: UInt64, bitrate: Int) {
        lock.withLock { (flow.encoded, flow.acknowledged, bitrate) }
    }
}

/// What a capture in the table shows: a window, or the main display whole (§30 "A whole screen").
enum VideoSource: Hashable {
    case window(UInt32)
    case screen
}

/// One window's (or the screen's) capture and the streams on it. `holds` counts its streams and the starts that
/// wait for it: the last to let go stops the capture.
final class WindowVideoEntry: @unchecked Sendable {
    let source: VideoSource
    let start: Task<any WindowVideo, any Error>
    var holds = 0
    var watching = false

    init(source: VideoSource, start: Task<any WindowVideo, any Error>) {
        self.source = source
        self.start = start
    }
}

extension ComputerService {
    func registerVideo(pipe: VideoPipe) {
        pipe.start(
            onRecord: { [weak self] record in
                guard let stream = self?.lock.withLock({ self?.videos[Int(record.stream)] }) else { return }
                switch record.type {
                case NSL1.ackType: stream.ack(record)
                case NSL1.inputType: stream.input(record)
                default: break
                }
            },
            onLost: { [weak self] why in
                guard let self else { return }
                log(.warn, "video: \(why); every video stream ends")
                let all = lock.withLock { Array(videos.keys) }
                for id in all { Task { await self.endVideo(id, reason: .error(why), tell: true) } }
            }
        )
        router.on("capture.video.start") { [self] (p: Methods.CaptureVideoStart.Params, ctx) in try await startVideo(p, pipe: pipe, ctx) }
        router.on("capture.screen.start") { [self] (p: Methods.CaptureScreenStart.Params, ctx) in try await startScreen(p, pipe: pipe, ctx) }
        router.on("capture.video.stop") { [self] (p: Methods.CaptureVideoStop.Params, _) -> Empty in
            await endVideo(p.stream, reason: nil, tell: false)
            return Empty()
        }
    }

    /// A video stream on the window: its own encoder on the window's one capture.
    private func startVideo(_ p: Methods.CaptureVideoStart.Params, pipe: VideoPipe, _ ctx: RequestContext) async throws -> Methods.CaptureVideoStart.Output {
        let target = try await resolveTarget(session: p.session, app: p.app, window: p.window, launch: p.launch ?? false, axTimeoutMs: p.axTimeoutMs, ctx: ctx)
        try await captureGuard(target)
        guard !pipe.isLost else { throw ComputerError(kind: .captureFailed, message: "The bytes pipe for video is closed; restart the service.") }
        guard let lease = await slots.slot(target.pid).acquire(.shared, timeout: nil) else { throw Router.cancelledError }
        defer { lease.release() }

        let ask = VideoAsk(maxEdge: p.maxEdge, fps: p.fps, bitrate: p.bitrate, mode: p.mode)
        let (stream, encoder, video) = try await openStream(.window(target.windowID), ask: ask, session: target.session, windowID: target.windowID, input: nil, pipe: pipe)
        // a close that came while the stream started fences it out, and so does the capture's own end
        enum Kept { case kept(ClickCarry.Click?), closed, ended }
        let now = env.system.now()
        let kept = lock.withLock { () -> Kept in
            guard book.isOpen(target.session) && !ctx.cancel.isSet else { return .closed }
            // the capture may have ended before its watcher took the entry out
            guard videoCaptures[stream.entry.source] === stream.entry, !video.isOver, !stream.hasFailed else { return .ended }
            videos[stream.id] = stream
            // a click still carried on the window is taken in the same turn of the lock (P2), as for a preview
            return .kept(clicks.pending(session: target.session, windowID: target.windowID, now: now))
        }
        if case .kept(let carried?) = kept {
            ctx.afterAnswer { [self] in sendClick(carried, onVideo: stream) }
        }
        if case .kept = kept {} else {
            await dropStream(stream, encoder: encoder, video: video)
            if case .ended = kept { throw ComputerError(kind: .windowNotFound, message: "The window's capture ended while the stream started.") }
            throw Router.cancelledError
        }
        startVideoClock()
        return Methods.CaptureVideoStart.Output(stream: stream.id, width: encoder.startSize.width, height: encoder.startSize.height)
    }

    /// A video stream of the main display, whole (§30 "A whole screen"): no session, no app, the pointer drawn in;
    /// with `input`, the host's input records under its number are posted as the person's own events.
    private func startScreen(_ p: Methods.CaptureScreenStart.Params, pipe: VideoPipe, _ ctx: RequestContext) async throws -> Methods.CaptureScreenStart.Output {
        guard currentPermissions.screenRecording else {
            pokePermissions()
            throw ComputerError(kind: .permissionMissing, message: "TempCode needs the Screen Recording permission to capture the screen.", which: .screenRecording)
        }
        // events posted without the grant go nowhere, so a stream that would drive the Mac asks for it first
        if p.input == true { try requireAccessibility() }
        guard !pipe.isLost else { throw ComputerError(kind: .captureFailed, message: "The bytes pipe for video is closed; restart the service.") }

        let ask = VideoAsk(maxEdge: p.maxEdge, fps: p.fps, bitrate: p.bitrate, mode: p.mode, linkEdge: ComputerDefaults.ScreenStream.sharpEdge)
        let (stream, encoder, video) = try await openStream(.screen, ask: ask, session: "", windowID: 0, input: p.input == true ? screenInput : nil, pipe: pipe)
        enum Kept { case kept, cancelled, ended }
        let kept = lock.withLock { () -> Kept in
            guard !ctx.cancel.isSet else { return .cancelled }
            guard videoCaptures[.screen] === stream.entry, !video.isOver, !stream.hasFailed else { return .ended }
            videos[stream.id] = stream
            return .kept
        }
        guard kept == .kept else {
            await dropStream(stream, encoder: encoder, video: video)
            if kept == .ended { throw ComputerError(kind: .captureFailed, message: "The screen's capture ended while the stream started.") }
            throw Router.cancelledError
        }
        startVideoClock()
        return Methods.CaptureScreenStart.Output(stream: stream.id, width: encoder.startSize.width, height: encoder.startSize.height)
    }

    /// What a start asks, held to the wire's bounds: `budget` keeps to the link's edge (a window's, or the screen's
    /// larger one), `quality` to its own bitrate.
    private struct VideoAsk {
        let fps: Int
        let edge: Int
        let mode: VideoMode
        let bitrate: Int

        init(maxEdge: Int, fps: Int?, bitrate: Int?, mode: VideoMode, linkEdge: Int = ComputerDefaults.VideoStream.linkMaxEdge) {
            let defaults = ComputerDefaults.VideoStream.self
            self.fps = min(max(fps ?? defaults.defaultFps, defaults.minFps), defaults.maxFps)
            edge = min(max(maxEdge, defaults.minMaxEdge), mode == .budget ? linkEdge : defaults.maxMaxEdge)
            self.bitrate = mode == .quality ? defaults.qualityBitrate : min(max(bitrate ?? defaults.startBitrate, defaults.minBitrate), defaults.maxBitrate)
            self.mode = mode
        }
    }

    /// One more stream on the source's capture: a hold on it, its own encoder, not yet in the table.
    private func openStream(_ source: VideoSource, ask: VideoAsk, session: String, windowID: UInt32, input: (any ScreenEventPosting)?, pipe: VideoPipe) async throws -> (VideoStream, any VideoEncoder, any WindowVideo) {
        let entry = try await holdVideo(source, fps: ask.fps, maxEdge: ask.edge)
        let video: any WindowVideo
        do {
            video = try await entry.start.value
        } catch {
            await releaseVideo(entry)
            throw error
        }
        let spec = VideoEncoderSpec(maxEdge: ask.edge, fps: ask.fps, mode: ask.mode, bitrate: ask.bitrate, size: VideoGeometry.picture(video.pixels, maxEdge: ask.edge))
        let id = lock.withLock { () -> Int in
            nextVideo += 1
            return nextVideo
        }
        let trace = self.trace
        var report: (@Sendable (String) -> Void)?
        if trace.enabled { report = { @Sendable line in trace.note(line) } }
        let stream = VideoStream(
            id: id, session: session, windowID: windowID, entry: entry, spec: spec, input: input,
            write: { pipe.write($0) },
            fail: { [weak self] why in Task { await self?.endVideo(id, reason: .error(why), tell: true) } },
            report: report
        )
        let encoder: any VideoEncoder
        do {
            encoder = try video.addEncoder(spec, output: stream)
        } catch {
            await releaseVideo(entry)
            throw ComputerService.failure(error, or: .captureFailed)
        }
        stream.attach(encoder)
        return (stream, encoder, video)
    }

    /// A stream fenced out before it reached the table: its encoder and its hold go.
    private func dropStream(_ stream: VideoStream, encoder: any VideoEncoder, video: any WindowVideo) async {
        stream.end()
        video.removeEncoder(encoder)
        await releaseVideo(stream.entry)
    }

    /// The source's capture, started by the first stream and shared by the rest; one more hold on it.
    private func holdVideo(_ source: VideoSource, fps: Int, maxEdge: Int) async throws -> WindowVideoEntry {
        let capture = self.capture
        let (entry, fresh) = lock.withLock { () -> (WindowVideoEntry, Bool) in
            if let running = videoCaptures[source] {
                running.holds += 1
                return (running, false)
            }
            let entry = WindowVideoEntry(source: source, start: Task {
                switch source {
                case .window(let windowID): try await capture.startVideo(windowID: windowID, fps: fps, maxEdge: maxEdge)
                case .screen: try await capture.startScreenVideo(fps: fps, maxEdge: maxEdge)
                }
            })
            entry.holds = 1
            videoCaptures[source] = entry
            return (entry, true)
        }
        if fresh {
            Task { [weak self] in
                guard let video = try? await entry.start.value else {
                    self?.lock.withLock { if self?.videoCaptures[source] === entry { self?.videoCaptures[source] = nil } }
                    return
                }
                let reason = await video.ended()
                await self?.videoCaptureEnded(entry, reason: reason)
            }
        }
        return entry
    }

    /// One hold let go; the last stops the capture.
    private func releaseVideo(_ entry: WindowVideoEntry) async {
        let last = lock.withLock { () -> Bool in
            entry.holds -= 1
            guard entry.holds <= 0 else { return false }
            if videoCaptures[entry.source] === entry { videoCaptures[entry.source] = nil }
            return true
        }
        if last, let video = try? await entry.start.value { await video.stop() }
    }

    /// The capture ended on its own: every stream on it ends with its reason.
    private func videoCaptureEnded(_ entry: WindowVideoEntry, reason: StreamEndReason) async {
        let ids = lock.withLock { () -> [Int] in
            if videoCaptures[entry.source] === entry { videoCaptures[entry.source] = nil }
            return videos.values.filter { $0.entry === entry }.map(\.id)
        }
        for id in ids { await endVideo(id, reason: reason, tell: true, capturing: false) }
    }

    /// Ends one stream: its encoder goes, its hold on the capture goes, and `capture/videoEnded` is sent
    /// when `tell` (an end of its own). `capturing` false: the capture is over already.
    func endVideo(_ id: Int, reason: StreamEndReason?, tell: Bool, capturing: Bool = true) async {
        guard let stream = lock.withLock({ videos.removeValue(forKey: id) }), stream.end() else { return }
        if capturing {
            let entry = stream.entry
            if let video = try? await entry.start.value, let encoder = stream.encoder { video.removeEncoder(encoder) }
            await releaseVideo(entry)
        }
        if tell, let reason {
            notify("capture/videoEnded", CaptureVideoEndedNotification.Params(stream: id, reason: .init(rawValue: reason.wire.rawValue)))
        }
    }

    /// Every stream of the session, or every stream, ended without a notice. A screen stream has no session, so
    /// only the service's own end takes it.
    func endVideos(session: String?) async {
        let ids = lock.withLock { videos.values.filter { session == nil || $0.session == session }.map(\.id) }
        for id in ids { await endVideo(id, reason: nil, tell: false) }
    }

    /// The clock every stream's flow runs on (`FlowControl.sampleIntervalUs`); it stops with the last stream.
    private func startVideoClock() {
        let clock: DispatchSourceTimer? = lock.withLock {
            guard videoClock == nil else { return nil }
            let clock = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "tc-computer.video.clock"))
            videoClock = clock
            return clock
        }
        guard let clock else { return }
        let every = Int(FlowControl.sampleIntervalUs)
        clock.schedule(deadline: .now() + .microseconds(every), repeating: .microseconds(every))
        clock.setEventHandler { [weak self] in self?.videoTick() }
        clock.resume()
    }

    private func videoTick() {
        let streams = lock.withLock { () -> [VideoStream] in
            if videos.isEmpty, let clock = videoClock {
                clock.cancel()
                videoClock = nil
            }
            return Array(videos.values)
        }
        let now = monotonicMicros()
        for stream in streams where stream.tick(now: now) == .timedOut {
            Task { await endVideo(stream.id, reason: .error("no ack for \(FlowControl.timeoutUs / 1_000_000) s"), tell: true) }
        }
    }
}
