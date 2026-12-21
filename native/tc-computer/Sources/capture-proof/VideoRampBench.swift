#if canImport(ScreenCaptureKit)

import AppKit
import Capture
import ComputerCore
import ComputerProtocol
import ComputerServiceKit
import CoreGraphics
import CoreVideo
import Foundation

/// Reproducible offscreen VideoToolbox + FlowControl ramp benchmark (`swift run capture-proof --video-ramp`).
/// Uses synthetic scrolling dense-text NV12 frames (no window, no Screen Recording permission needed) and runs
/// the production `VideoEncoderSession`, `FlowControl`, and `FramePacer` through token-bucket link schedules.
enum VideoRampBench {
    private struct BenchError: Error, CustomStringConvertible {
        let description: String
    }

    struct LinkPhase {
        let untilUs: UInt64
        /// Bits per second (0 = unlimited).
        let bps: Double
        let rttUs: UInt64
    }

    struct Scenario {
        let name: String
        let phases: [LinkPhase]
        let squeezeStartUs: UInt64?
        let squeezeEndUs: UInt64?
    }

    struct Metrics {
        let name: String
        let size: PixelSize
        let fps: Double
        let actualMbps: Double
        let endTargetMbps: Double
        let encDrops: Int
        let flowDrops: Int
        let delayP50Ms: Double
        let delayP95Ms: Double
        /// Frame arrival interval jitter deviation: p95 − p50 of inter-arrival intervals (ms).
        let jitterDevMs: Double
        let squeezeDelayP95Ms: Double?
        let recoverySec: Double?
    }

    private final class Harness: VideoOutput, @unchecked Sendable {
        struct PendingAck {
            let seq: UInt32
            let arriveUs: UInt64
            let ackUs: UInt64
            let captureUs: UInt64
        }

        private let lock = NSLock()
        private var flow = FlowControl()
        private var pacer: FramePacer
        private let maxBitrate: UInt64
        private let legacyRamp: Bool
        private let phases: [LinkPhase]
        private let startUs: UInt64
        private let squeezeStartUs: UInt64?
        private let squeezeEndUs: UInt64?
        private var generation: UInt32 = 0
        private var reserved = 0
        private var bitrate: Int
        private var wireFreeUs: UInt64 = 0
        private var lastArriveUs: UInt64 = 0
        private var lastAckUs: UInt64 = 0
        private var pending: [PendingAck] = []
        private var totalBytes = 0
        private var sentCount = 0
        private var encDrops = 0
        private var flowDrops = 0
        private var delaysUs: [UInt64] = []
        private var squeezeDelaysUs: [UInt64] = []
        private var arrivalUs: [UInt64] = []
        private var recoveredUs: UInt64?
        private var failures: [String] = []
        // Legacy baseline (+10%/s + probeAtTheEdge) state when `--legacy-ramp` is passed
        private var legacyTarget: UInt64
        private var legacyEdgeSince: UInt64 = 0
        private var legacyEdgeAcked: UInt64 = 0
        private var legacyEdgeDrops = 0
        private var legacyLastCutUs: UInt64 = 0
        private var legacyLastIncreaseUs: UInt64 = 0
        weak var encoder: VideoEncoderSession?

        init(fps: Int, startBitrate: Int, maxBitrate: Int, legacyRamp: Bool, phases: [LinkPhase], startUs: UInt64, squeezeStartUs: UInt64?, squeezeEndUs: UInt64?) {
            self.pacer = FramePacer(fps: fps)
            self.maxBitrate = UInt64(maxBitrate)
            self.legacyRamp = legacyRamp
            self.phases = phases
            self.startUs = startUs
            self.squeezeStartUs = squeezeStartUs
            self.squeezeEndUs = squeezeEndUs
            self.bitrate = startBitrate
            self.legacyTarget = UInt64(startBitrate)
            flow.configure(UInt64(ComputerDefaults.VideoStream.minBitrate), UInt64(startBitrate), UInt64(maxBitrate), fps: fps)
        }

        private func phase(at now: UInt64) -> LinkPhase {
            let rel = now >= startUs ? now - startUs : 0
            for ph in phases where rel < ph.untilUs { return ph }
            return phases.last!
        }

        func drainAcksAndTick(now: UInt64) {
            let nextRate: Int? = lock.withLock {
                let beforeAck = flow.targetBitrate
                while let first = pending.first, first.ackUs <= now {
                    pending.removeFirst()
                    _ = flow.ack(first.seq, first.ackUs, 0)
                    if legacyRamp && flow.targetBitrate > legacyTarget { flow.targetBitrate = legacyTarget }
                }
                flow.update(now)
                if legacyRamp {
                    // Emulates only the pre-ramp upward probing rule (+10%/s + Video.swift probeAtTheEdge) on top of
                    // the current FlowControl cuts and pausing. Full before/after thin-link delay comparisons run
                    // against the baseline commit (see r9-screens-smooth-flow-handoff.md).
                    if flow.targetBitrate < beforeAck {
                        legacyTarget = flow.targetBitrate
                        legacyLastCutUs = now
                        legacyLastIncreaseUs = now
                    } else if flow.targetBitrate > legacyTarget {
                        flow.targetBitrate = legacyTarget
                    }
                    if legacyEdgeSince == 0 {
                        legacyEdgeSince = now
                    } else if now >= legacyEdgeSince + 1_000_000 {
                        let acked = flow.acknowledged >= legacyEdgeAcked ? flow.acknowledged - legacyEdgeAcked : flow.acknowledged
                        let drops = legacyEdgeDrops
                        legacyEdgeSince = now
                        legacyEdgeAcked = flow.acknowledged
                        legacyEdgeDrops = 0
                        if (drops > 0 || acked >= 8), acked >= 8, flow.networkPressure(now) == .clear,
                           now >= legacyLastIncreaseUs + 1_000_000, now >= legacyLastCutUs + 2_000_000 {
                            legacyTarget = min(maxBitrate, legacyTarget + legacyTarget / 10)
                            legacyLastIncreaseUs = now
                        }
                        flow.targetBitrate = legacyTarget
                    }
                }
                if let sqEnd = squeezeEndUs, recoveredUs == nil, now >= startUs + sqEnd, flow.targetBitrate >= 16_000_000 {
                    recoveredUs = now - (startUs + sqEnd)
                }
                let wanted = Int(min(max(flow.frameBitrate(), UInt64(ComputerDefaults.VideoStream.minBitrate)), maxBitrate))
                if wanted != bitrate {
                    bitrate = wanted
                    return wanted
                }
                return nil
            }
            if let nextRate { encoder?.setBitrate(nextRate) }
        }

        func admit(captureMicros: UInt64, again: Bool) -> Bool {
            lock.withLock {
                if !again, !pacer.take(captureMicros) { return false }
                let now = monotonicMicros()
                guard !flow.paused(now), flow.frames.count + reserved < flow.window else {
                    flowDrops += 1
                    return false
                }
                reserved += 1
                return true
            }
        }

        func encoded(_ unit: EncodedVideo) {
            lock.withLock {
                reserved = max(0, reserved - 1)
                if unit.generation != generation {
                    generation = unit.generation
                    let rate = flow.targetBitrate
                    flow.reset(keepingLinkMemory: true)
                    flow.targetBitrate = rate
                }
                let now = monotonicMicros()
                let seq = flow.lastEncoded &+ 1
                guard flow.enqueue(seq, unit.accessUnit.count, unit.captureMicros, now) else {
                    encoder?.keyframe()
                    return
                }
                flow.sent(seq, now)
                let ph = phase(at: now)
                let serUs: UInt64 = ph.bps > 0 ? UInt64((Double(unit.accessUnit.count) * 8_000_000.0 / ph.bps).rounded(.up)) : 0
                wireFreeUs = max(wireFreeUs, now) + serUs
                let arrive = max(lastArriveUs, wireFreeUs + ph.rttUs / 2)
                lastArriveUs = arrive
                let ack = max(lastAckUs, arrive + ph.rttUs / 2)
                lastAckUs = ack
                pending.append(PendingAck(seq: seq, arriveUs: arrive, ackUs: ack, captureUs: unit.captureMicros))
                let delay = arrive >= unit.captureMicros ? arrive - unit.captureMicros : 0
                delaysUs.append(delay)
                if let sqStart = squeezeStartUs, let sqEnd = squeezeEndUs {
                    let rel = now >= startUs ? now - startUs : 0
                    if rel >= sqStart && rel < sqEnd { squeezeDelaysUs.append(delay) }
                }
                arrivalUs.append(arrive)
                totalBytes += unit.accessUnit.count
                sentCount += 1
            }
        }

        func dropped(rateControl: Bool) {
            lock.withLock {
                reserved = max(0, reserved - 1)
                if rateControl {
                    encDrops += 1
                    if legacyRamp {
                        legacyEdgeDrops += 1
                    } else {
                        flow.encoderDropped(at: monotonicMicros())
                    }
                }
            }
        }

        func failed(_ why: String) { lock.withLock { failures.append(why) } }

        func failureMessage() -> String? {
            lock.withLock { failures.isEmpty ? nil : failures.joined(separator: "; ") }
        }

        func summary(name: String, size: PixelSize, durationSec: Double) -> Metrics {
            lock.withLock {
                let sortedDelays = delaysUs.sorted()
                let p50 = Self.pct(sortedDelays, 0.50) / 1_000.0
                let p95 = Self.pct(sortedDelays, 0.95) / 1_000.0
                var intervals: [UInt64] = []
                if arrivalUs.count > 1 {
                    intervals.reserveCapacity(arrivalUs.count - 1)
                    for i in 1..<arrivalUs.count {
                        let dt = arrivalUs[i] >= arrivalUs[i - 1] ? arrivalUs[i] - arrivalUs[i - 1] : 0
                        intervals.append(dt)
                    }
                }
                let sortedIntervals = intervals.sorted()
                let jitterDev = max(0, Self.pct(sortedIntervals, 0.95) - Self.pct(sortedIntervals, 0.50)) / 1_000.0
                let sqP95 = squeezeDelaysUs.isEmpty ? nil : Self.pct(squeezeDelaysUs.sorted(), 0.95) / 1_000.0
                return Metrics(
                    name: name,
                    size: size,
                    fps: Double(sentCount) / durationSec,
                    actualMbps: Double(totalBytes) * 8.0 / (durationSec * 1_000_000.0),
                    endTargetMbps: Double(flow.targetBitrate) / 1_000_000.0,
                    encDrops: encDrops,
                    flowDrops: flowDrops,
                    delayP50Ms: p50,
                    delayP95Ms: p95,
                    jitterDevMs: jitterDev,
                    squeezeDelayP95Ms: sqP95,
                    recoverySec: recoveredUs.map { Double($0) / 1_000_000.0 }
                )
            }
        }

        private static func pct(_ sorted: [UInt64], _ p: Double) -> Double {
            guard !sorted.isEmpty else { return 0 }
            let idx = min(sorted.count - 1, Int(Double(sorted.count - 1) * p))
            return Double(sorted[idx])
        }
    }

    /// Pre-renders 60 complex scrolling UI/code NV12 frames once so the bench exercises realistic VideoToolbox
    /// bitrate demand (~16–22 Mbit/s at 2560×1654@120: fixed sidebar/header + multi-column syntax-colored
    /// scrolling code + diff highlights + per-frame changing text badges) without CPU overhead during encode.
    private static func makeTextFrames(width: Int, height: Int, count: Int) throws -> [CVPixelBuffer] {
        let cs = CGColorSpaceCreateDeviceRGB()
        var out: [CVPixelBuffer] = []
        out.reserveCapacity(count)
        let tallH = height + count * 22 + 128
        guard let ctx = CGContext(
            data: nil, width: width, height: tallH, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        ) else {
            throw BenchError(description: "CGContext failed")
        }
        ctx.setFillColor(red: 0.07, green: 0.08, blue: 0.10, alpha: 1)
        ctx.fill(CGRect(x: 0, y: 0, width: width, height: tallH))
        let mono = NSFont.monospacedSystemFont(ofSize: 14, weight: .regular)
        let palette: [NSColor] = [
            NSColor(calibratedRed: 0.92, green: 0.94, blue: 0.98, alpha: 1),
            NSColor(calibratedRed: 0.54, green: 0.82, blue: 0.99, alpha: 1),
            NSColor(calibratedRed: 0.62, green: 0.90, blue: 0.62, alpha: 1),
            NSColor(calibratedRed: 0.98, green: 0.78, blue: 0.48, alpha: 1),
            NSColor(calibratedRed: 0.95, green: 0.56, blue: 0.68, alpha: 1)
        ]
        let nsCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = nsCtx
        let cols = 3
        let colW = (width - 240) / cols
        var seed: UInt64 = 0x9E37_79B9_7F4A_7C15
        let alphabet = Array("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_(){}[]:;.,=+-*/<>\"'")
        for row in 0..<(tallH / 18) {
            let y = CGFloat(row * 18 + 2)
            if row % 7 == 0 {
                ctx.setFillColor(red: 0.10, green: 0.18, blue: 0.13, alpha: 1)
                ctx.fill(CGRect(x: 220, y: y, width: CGFloat(width - 240), height: 17))
            } else if row % 11 == 0 {
                ctx.setFillColor(red: 0.22, green: 0.11, blue: 0.13, alpha: 1)
                ctx.fill(CGRect(x: 220, y: y, width: CGFloat(width - 240), height: 17))
            }
            for col in 0..<cols {
                var chars: [Character] = []
                chars.reserveCapacity(68)
                for _ in 0..<68 {
                    seed = seed &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
                    chars.append(alphabet[Int((seed >> 33) % UInt64(alphabet.count))])
                }
                let text = String(format: "%04d ", row) + String(chars)
                let attrs: [NSAttributedString.Key: Any] = [.font: mono, .foregroundColor: palette[(row + col) % palette.count]]
                (text as NSString).draw(at: NSPoint(x: CGFloat(228 + col * colW), y: y), withAttributes: attrs)
            }
        }
        NSGraphicsContext.restoreGraphicsState()
        guard let base = ctx.data?.assumingMemoryBound(to: UInt8.self) else {
            throw BenchError(description: "CGContext data missing")
        }
        let bgraStride = width * 4
        let pbAttrs = [kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary] as CFDictionary
        for f in 0..<count {
            var made: CVPixelBuffer?
            guard CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, pbAttrs, &made) == kCVReturnSuccess,
                  let pb = made else {
                throw BenchError(description: "CVPixelBufferCreate failed")
            }
            CVPixelBufferLockBaseAddress(pb, [])
            let yBase = CVPixelBufferGetBaseAddressOfPlane(pb, 0)!.assumingMemoryBound(to: UInt8.self)
            let yStride = CVPixelBufferGetBytesPerRowOfPlane(pb, 0)
            let uvBase = CVPixelBufferGetBaseAddressOfPlane(pb, 1)!.assumingMemoryBound(to: UInt8.self)
            let uvStride = CVPixelBufferGetBytesPerRowOfPlane(pb, 1)
            let offsetRow = f * 22
            // Keep a fixed left sidebar (x < 216) and top chrome (y < 48) with a moving highlight bar
            // so the encoder sees real split-pane scroll + non-uniform UI changes.
            let barY = 64 + (f * 23) % max(1, height - 100)
            for y in 0..<height {
                let srcRow = base + (offsetRow + y) * bgraStride
                let dstY = yBase + y * yStride
                let doUV = (y & 1) == 0
                let dstUV = doUV ? uvBase + (y >> 1) * uvStride : nil
                let inHeader = y < 48
                let inBar = y >= barY && y < barY + 20
                var x = 0
                while x < width {
                    let b: Int, g: Int, r: Int
                    if inHeader {
                        r = 26; g = 30; b = 38
                    } else if x < 216 {
                        let stripe = ((y / 28) == (f % 18))
                        r = stripe ? 44 : 20; g = stripe ? 56 : 22; b = stripe ? 88 : 28
                    } else if inBar && x >= 220 && x < width - 20 {
                        b = min(255, Int(srcRow[x * 4]) + 32)
                        g = min(255, Int(srcRow[x * 4 + 1]) + 22)
                        r = min(255, Int(srcRow[x * 4 + 2]) + 18)
                    } else {
                        b = Int(srcRow[x * 4])
                        g = Int(srcRow[x * 4 + 1])
                        r = Int(srcRow[x * 4 + 2])
                    }
                    dstY[x] = UInt8(clamping: ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16)
                    if let dstUV, (x & 1) == 0 {
                        dstUV[x] = UInt8(clamping: ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128)
                        dstUV[x + 1] = UInt8(clamping: ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128)
                    }
                    x += 1
                }
            }
            CVPixelBufferUnlockBaseAddress(pb, [])
            out.append(pb)
        }
        return out
    }

    private static func runScenario(_ sc: Scenario, frames: [CVPixelBuffer], size: PixelSize, maxEdge: Int, maxBitrate: Int, legacyRamp: Bool) throws -> Metrics {
        let fps = 120
        let queue = DispatchQueue(label: "tc.proof.ramp.enc")
        let startUs = monotonicMicros()
        let totalUs = sc.phases.last!.untilUs
        let harness = Harness(
            fps: fps,
            startBitrate: ComputerDefaults.VideoStream.startBitrate,
            maxBitrate: maxBitrate,
            legacyRamp: legacyRamp,
            phases: sc.phases,
            startUs: startUs,
            squeezeStartUs: sc.squeezeStartUs,
            squeezeEndUs: sc.squeezeEndUs
        )
        let spec = VideoEncoderSpec(maxEdge: maxEdge, fps: fps, mode: .budget, bitrate: ComputerDefaults.VideoStream.startBitrate, size: size)
        let session = VideoEncoderSession(spec: spec, output: harness, queue: queue) { nil }
        harness.encoder = session
        try queue.sync { try session.open(size: size) }

        let slotUs: UInt64 = 8_333
        let endUs = startUs + totalUs
        var nextFrameUs = startUs
        var idx = 0
        while true {
            let now = monotonicMicros()
            if now >= endUs { break }
            harness.drainAcksAndTick(now: now)
            if now >= nextFrameUs {
                let pb = frames[idx % frames.count]
                idx += 1
                let capUs = monotonicMicros()
                queue.sync { session.offer(VideoPicture(buffer: pb, captureMicros: capUs, enteredMicros: capUs), again: false) }
                nextFrameUs = max(nextFrameUs + slotUs, now)
            } else {
                let wait = min(nextFrameUs - now, 2_000)
                usleep(useconds_t(wait))
            }
        }
        // Drain pending ACKs for 100 ms before closing
        let drainEnd = monotonicMicros() + 100_000
        while monotonicMicros() < drainEnd {
            harness.drainAcksAndTick(now: monotonicMicros())
            usleep(2_000)
        }
        queue.sync { session.close() }
        if let err = harness.failureMessage() {
            throw BenchError(description: "encoder failed: \(err)")
        }
        return harness.summary(name: sc.name, size: size, durationSec: Double(totalUs) / 1_000_000.0)
    }

    static func run(maxEdge: Int, maxBitrate: Int?, legacyRamp: Bool = false) -> Int32 {
        let cap = maxBitrate ?? ComputerDefaults.VideoStream.maxBitrate
        let size = VideoGeometry.picture(PixelSize(width: 3_456, height: 2_234), maxEdge: maxEdge)
        fputs("VideoRampBench: rendering 60 dense-text scrolling frames at \(size.width)x\(size.height)...\n", stderr)
        let frames: [CVPixelBuffer]
        do {
            frames = try makeTextFrames(width: size.width, height: size.height, count: 60)
        } catch {
            fputs("VideoRampBench failed: \(error)\n", stderr)
            return 1
        }
        let scenarios: [Scenario] = [
            Scenario(name: "Unlimited (0ms)", phases: [LinkPhase(untilUs: 4_000_000, bps: 0, rttUs: 0)], squeezeStartUs: nil, squeezeEndUs: nil),
            Scenario(name: "100M / 50ms RTT", phases: [LinkPhase(untilUs: 4_000_000, bps: 100_000_000, rttUs: 50_000)], squeezeStartUs: nil, squeezeEndUs: nil),
            Scenario(name: "8M / 50ms RTT", phases: [LinkPhase(untilUs: 5_000_000, bps: 8_000_000, rttUs: 50_000)], squeezeStartUs: nil, squeezeEndUs: nil),
            Scenario(name: "5M / 60ms RTT", phases: [LinkPhase(untilUs: 5_000_000, bps: 5_000_000, rttUs: 60_000)], squeezeStartUs: nil, squeezeEndUs: nil),
            Scenario(name: "2M / 80ms RTT", phases: [LinkPhase(untilUs: 5_000_000, bps: 2_000_000, rttUs: 80_000)], squeezeStartUs: nil, squeezeEndUs: nil),
            Scenario(
                name: "Squeeze 100->2->100M",
                phases: [
                    LinkPhase(untilUs: 2_000_000, bps: 100_000_000, rttUs: 10_000),
                    LinkPhase(untilUs: 5_000_000, bps: 2_000_000, rttUs: 80_000),
                    LinkPhase(untilUs: 10_000_000, bps: 100_000_000, rttUs: 10_000)
                ],
                squeezeStartUs: 2_000_000,
                squeezeEndUs: 5_000_000
            )
        ]

        let modeTag = legacyRamp ? "legacy +10%/s" : "fast-ramp"
        print("\n=== Mac VideoToolbox Flow-Ramp Bench (\(modeTag), size=\(size.width)x\(size.height), maxBitrate=\(cap / 1_000_000)M) ===")
        print("| Scenario | Out FPS | Actual Mbps | End Target Mbps | Enc Drops | Flow Drops | Delay p50/p95 ms | Jitter p95-p50 ms | Squeeze p95 / Rec |")
        print("|---|---:|---:|---:|---:|---:|---|---:|---|")
        for sc in scenarios {
            do {
                let m = try runScenario(sc, frames: frames, size: size, maxEdge: maxEdge, maxBitrate: cap, legacyRamp: legacyRamp)
                let sq = m.squeezeDelayP95Ms.map { p95 in
                    let rec = m.recoverySec.map { String(format: "%.2fs", $0) } ?? ">5s"
                    return String(format: "%.1fms / %@", p95, rec)
                } ?? "—"
                print(String(
                    format: "| %@ | %.1f | %.2f | %.2f | %d | %d | %.1f / %.1f | %.1f | %@ |",
                    m.name, m.fps, m.actualMbps, m.endTargetMbps, m.encDrops, m.flowDrops, m.delayP50Ms, m.delayP95Ms, m.jitterDevMs, sq
                ))
            } catch {
                fputs("Scenario \(sc.name) failed: \(error)\n", stderr)
                return 1
            }
        }
        return 0
    }
}

#endif
