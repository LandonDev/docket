#if canImport(ScreenCaptureKit)

import AppKit
import Capture
import ComputerCore
import ComputerProtocol
import ComputerServiceKit
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import VideoToolbox

/// Reproducible offscreen Mac sharpness + FPS benchmark (`swift run -c release capture-proof --sharp-bench [--content realistic|worst|both]`).
/// Measures production `VideoEncoderSession`, `FlowControl`, `FramePacer`, and `StillWindow` on identical 3456×2234 Retina
/// source frames across two explicitly labeled content modes:
///   - `realistic`: static IDE chrome (top bar, file sidebar, right inspector, status bar) + scrolling center editor (~35% area)
///   - `worst`: whole-frame 4-column scrolling dense syntax-colored code + per-frame badge
/// Compares Old window (1280/20M), Old screen (1920/20M), and New (2560/40M + 1.5x still refresh after 150 ms) over
/// 4 s of 120 Hz motion + 1 s rest, decoding output H.264 with VideoToolbox back to luma and computing Retina-scale
/// (3456×2234) SSIM and Sobel edge-contrast ratio against the uncompressed source frame at motion stop (+0 s) and +1 s.
enum VideoSharpBench {
    private struct BenchError: Error, CustomStringConvertible {
        let description: String
    }

    enum ContentKind: String {
        case realistic
        case worst
    }

    struct ModeSpec {
        let label: String
        let maxEdge: Int
        let maxBitrate: Int
        let stillBoost: Bool
        let sharpenAfterMs: Int
    }

    struct LinkSpec {
        let label: String
        let bps: Double
        let rttUs: UInt64
    }

    struct Row {
        let content: String
        let link: String
        let mode: String
        let size: PixelSize
        let motionFps: Double
        let actualMbps: Double
        let endTargetMbps: Double
        let encDrops: Int
        let flowDrops: Int
        let delayP50Ms: Double
        let delayP95Ms: Double
        let jitterDevMs: Double
        let stillDelivered: Int
        let ssimStop: Double
        let edgeStopPct: Double
        let ssimPlus1s: Double
        let edgePlus1sPct: Double
    }

    struct RecordedFrame {
        let arriveUs: UInt64
        let isStill: Bool
        let accessUnit: Data
    }

    private final class Harness: VideoOutput, @unchecked Sendable {
        struct PendingAck {
            let seq: UInt32
            let arriveUs: UInt64
            let ackUs: UInt64
        }

        private let lock = NSLock()
        private var flow = FlowControl()
        private var pacer: FramePacer
        private var still: StillWindow
        private let maxBitrate: UInt64
        private let link: LinkSpec
        private let motionEndUs: UInt64
        private var generation: UInt32 = 0
        private var reserved = 0
        private var bitrate: Int
        private var wireFreeUs: UInt64 = 0
        private var lastArriveUs: UInt64 = 0
        private var lastAckUs: UInt64 = 0
        private var pending: [PendingAck] = []
        private var motionBytes = 0
        private var motionFrames = 0
        private var stillDelivered = 0
        private var encDrops = 0
        private var flowDrops = 0
        private var delaysUs: [UInt64] = []
        private var arrivalUs: [UInt64] = []
        private var pendingAgain: [Bool] = []
        private var recorded: [RecordedFrame] = []
        private var failures: [String] = []
        weak var encoder: VideoEncoderSession?

        init(fps: Int, startBitrate: Int, maxBitrate: Int, sharpenAfterMs: Int, link: LinkSpec, motionEndUs: UInt64) {
            self.pacer = FramePacer(fps: fps)
            self.still = StillWindow(fps: fps, afterMs: sharpenAfterMs, frames: ComputerDefaults.VideoStream.sharpenFrames)
            self.maxBitrate = UInt64(maxBitrate)
            self.link = link
            self.motionEndUs = motionEndUs
            self.bitrate = startBitrate
            flow.configure(UInt64(ComputerDefaults.VideoStream.minBitrate), UInt64(startBitrate), UInt64(maxBitrate), fps: fps)
        }

        func noteLivePicture(at now: UInt64) {
            lock.withLock { still.picture(atUs: now) }
        }

        func drainAndTick(now: UInt64) {
            let (nextRate, sharpen): (Int?, Bool) = lock.withLock {
                while let first = pending.first, first.ackUs <= now {
                    pending.removeFirst()
                    _ = flow.ack(first.seq, first.ackUs, 0)
                }
                flow.update(now)
                let wanted = Int(min(max(flow.frameBitrate(), UInt64(ComputerDefaults.VideoStream.minBitrate)), maxBitrate))
                var rateChange: Int? = nil
                if wanted != bitrate {
                    bitrate = wanted
                    rateChange = wanted
                }
                return (rateChange, still.due(atUs: now))
            }
            if let nextRate { encoder?.setBitrate(nextRate) }
            if sharpen { encoder?.encodeLast() }
        }

        func admit(captureMicros: UInt64, again: Bool) -> Bool {
            lock.withLock {
                if !again, !pacer.take(captureMicros) { return false }
                let now = monotonicMicros()
                guard !flow.paused(now), flow.frames.count + reserved < flow.window else {
                    flowDrops += 1
                    return false
                }
                if again { still.repeated() }
                reserved += 1
                pendingAgain.append(again)
                return true
            }
        }

        func encoded(_ unit: EncodedVideo) {
            lock.withLock {
                reserved = max(0, reserved - 1)
                let isStill = pendingAgain.isEmpty ? false : pendingAgain.removeFirst()
                if unit.generation != generation {
                    generation = unit.generation
                    let rate = flow.targetBitrate
                    flow.reset()
                    flow.targetBitrate = rate
                }
                let now = monotonicMicros()
                let seq = flow.lastEncoded &+ 1
                guard flow.enqueue(seq, unit.accessUnit.count, unit.captureMicros, now) else {
                    encoder?.keyframe()
                    return
                }
                flow.sent(seq, now)
                let serUs: UInt64 = link.bps > 0 ? UInt64((Double(unit.accessUnit.count) * 8_000_000.0 / link.bps).rounded(.up)) : 0
                wireFreeUs = max(wireFreeUs, now) + serUs
                let arrive = max(lastArriveUs, wireFreeUs + link.rttUs / 2)
                lastArriveUs = arrive
                let ack = max(lastAckUs, arrive + link.rttUs / 2)
                lastAckUs = ack
                pending.append(PendingAck(seq: seq, arriveUs: arrive, ackUs: ack))
                if !isStill {
                    let delay = arrive >= unit.captureMicros ? arrive - unit.captureMicros : 0
                    delaysUs.append(delay)
                    arrivalUs.append(arrive)
                    if unit.captureMicros <= motionEndUs {
                        motionBytes += unit.accessUnit.count
                        motionFrames += 1
                    }
                } else {
                    stillDelivered += 1
                }
                recorded.append(RecordedFrame(arriveUs: arrive, isStill: isStill, accessUnit: unit.accessUnit))
            }
        }

        func dropped(rateControl: Bool) {
            lock.withLock {
                reserved = max(0, reserved - 1)
                if !pendingAgain.isEmpty { pendingAgain.removeFirst() }
                if rateControl {
                    encDrops += 1
                    flow.encoderDropped(at: monotonicMicros())
                }
            }
        }

        func failed(_ why: String) { lock.withLock { failures.append(why) } }

        func finish() throws -> (
            motionFps: Double, actualMbps: Double, endTargetMbps: Double, encDrops: Int, flowDrops: Int,
            delayP50Ms: Double, delayP95Ms: Double, jitterDevMs: Double, stillDelivered: Int, recorded: [RecordedFrame]
        ) {
            try lock.withLock {
                if !failures.isEmpty { throw BenchError(description: "encoder failed: \(failures.joined(separator: "; "))") }
                let sortedDelays = delaysUs.sorted()
                let p50 = Self.pct(sortedDelays, 0.50) / 1_000.0
                let p95 = Self.pct(sortedDelays, 0.95) / 1_000.0
                var intervals: [UInt64] = []
                if arrivalUs.count > 1 {
                    intervals.reserveCapacity(arrivalUs.count - 1)
                    for i in 1..<arrivalUs.count {
                        intervals.append(arrivalUs[i] >= arrivalUs[i - 1] ? arrivalUs[i] - arrivalUs[i - 1] : 0)
                    }
                }
                let sortedIntervals = intervals.sorted()
                let jitterDev = max(0, Self.pct(sortedIntervals, 0.95) - Self.pct(sortedIntervals, 0.50)) / 1_000.0
                return (
                    motionFps: Double(motionFrames) / 4.0,
                    actualMbps: Double(motionBytes) * 8.0 / (4.0 * 1_000_000.0),
                    endTargetMbps: Double(flow.targetBitrate) / 1_000_000.0,
                    encDrops: encDrops,
                    flowDrops: flowDrops,
                    delayP50Ms: p50,
                    delayP95Ms: p95,
                    jitterDevMs: jitterDev,
                    stillDelivered: stillDelivered,
                    recorded: recorded
                )
            }
        }

        private static func pct(_ sorted: [UInt64], _ p: Double) -> Double {
            guard !sorted.isEmpty else { return 0 }
            let idx = min(sorted.count - 1, Int(Double(sorted.count - 1) * p))
            return Double(sorted[idx])
        }
    }

    // MARK: - Synthetic Retina 3456×2234 source frames

    private struct SourceFrames {
        let buffers: [CVPixelBuffer]
        let refY: [UInt8]
        let width: Int
        let height: Int
    }

    private static func makeSourceFrames(kind: ContentKind, width: Int, height: Int, count: Int) throws -> SourceFrames {
        let scrollW = kind == .realistic ? Int(Double(width) * 0.48) : width
        let scrollX0 = kind == .realistic ? Int(Double(width) * 0.18) : 0
        let scrollY0 = kind == .realistic ? Int(Double(height) * 0.08) : 0
        let scrollH = kind == .realistic ? Int(Double(height) * 0.72) : height
        let stripeH = max(height, scrollH) + count * 12

        // Render base static chrome (for realistic) or dark background (for worst)
        let cs = CGColorSpaceCreateDeviceRGB()
        var chromeRGBA = [UInt8](repeating: 0, count: width * height * 4)
        guard let chromeCtx = CGContext(
            data: &chromeRGBA, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        ) else { throw BenchError(description: "CGContext chrome failed") }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: chromeCtx, flipped: false)
        NSColor(calibratedRed: 0.08, green: 0.09, blue: 0.11, alpha: 1).setFill()
        NSRect(x: 0, y: 0, width: width, height: height).fill()
        if kind == .realistic {
            // Left sidebar, top toolbar, right inspector, bottom terminal (static real-IDE chrome)
            NSColor(calibratedRed: 0.11, green: 0.12, blue: 0.15, alpha: 1).setFill()
            NSRect(x: 0, y: 0, width: scrollX0, height: height).fill()
            NSRect(x: scrollX0 + scrollW, y: 0, width: width - (scrollX0 + scrollW), height: height).fill()
            NSColor(calibratedRed: 0.13, green: 0.14, blue: 0.18, alpha: 1).setFill()
            NSRect(x: 0, y: height - scrollY0, width: width, height: scrollY0).fill()
            NSRect(x: 0, y: 0, width: width, height: height - (scrollY0 + scrollH)).fill()
            let uiFont = NSFont.monospacedSystemFont(ofSize: max(18, CGFloat(height) / 92.0), weight: .regular)
            let uiAttr: [NSAttributedString.Key: Any] = [.font: uiFont, .foregroundColor: NSColor(calibratedWhite: 0.82, alpha: 1)]
            let sideFiles = [
                "src/main/server/video/", "  relay.ts", "  published.ts", "  sockets.ts", "  screen.ts",
                "src/renderer/src/lib/video/", "  pacing.ts", "  player.ts", "  streams.ts", "  support.ts",
                "native/tc-computer/Sources/", "  FlowControl.swift", "  VideoCapture.swift", "  Video.swift",
                "docs/agents/live-video.md", "scripts/e2e-screens-bench.ts"
            ]
            for (i, label) in sideFiles.enumerated() {
                let y = CGFloat(height - scrollY0 - 44 - i * 42)
                (label as NSString).draw(at: NSPoint(x: 28, y: y), withAttributes: uiAttr)
            }
            for i in 0..<18 {
                let y = CGFloat(height - scrollY0 - 44 - i * 42)
                let note = "Inspect \(i + 1): target=2560px flow=clear rtt=12ms ssim=0.98"
                (note as NSString).draw(at: NSPoint(x: CGFloat(scrollX0 + scrollW + 24), y: y), withAttributes: uiAttr)
            }
            ("Docket — Alpha · FlowControl.swift · main · 2560×1654@120 · Sharp by default" as NSString)
                .draw(at: NSPoint(x: 32, y: CGFloat(height - scrollY0 / 2 - 12)), withAttributes: uiAttr)
            ("$ bun test src/renderer/src/lib/video/  —  48 passed, 0 failed (182 ms)" as NSString)
                .draw(at: NSPoint(x: CGFloat(scrollX0 + 24), y: 96), withAttributes: uiAttr)
        }
        NSGraphicsContext.restoreGraphicsState()

        // Render scrolling code canvas of width `scrollW` and height `stripeH`
        var scrollRGBA = [UInt8](repeating: 0, count: scrollW * stripeH * 4)
        guard let scrollCtx = CGContext(
            data: &scrollRGBA, width: scrollW, height: stripeH, bitsPerComponent: 8, bytesPerRow: scrollW * 4,
            space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        ) else { throw BenchError(description: "CGContext scroll failed") }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: scrollCtx, flipped: false)
        NSColor(calibratedRed: 0.08, green: 0.09, blue: 0.11, alpha: 1).setFill()
        NSRect(x: 0, y: 0, width: scrollW, height: stripeH).fill()
        let fontSize = max(18.0, Double(height) / 88.0)
        let font = NSFont.monospacedSystemFont(ofSize: CGFloat(fontSize), weight: .regular)
        let lineH = Int((fontSize * 1.45).rounded())
        let palette: [NSColor] = [
            NSColor(calibratedRed: 0.92, green: 0.94, blue: 0.97, alpha: 1),
            NSColor(calibratedRed: 0.48, green: 0.80, blue: 1.00, alpha: 1),
            NSColor(calibratedRed: 0.62, green: 0.92, blue: 0.66, alpha: 1),
            NSColor(calibratedRed: 1.00, green: 0.78, blue: 0.45, alpha: 1),
            NSColor(calibratedRed: 0.98, green: 0.56, blue: 0.64, alpha: 1)
        ]
        let snippets = [
            "let wireClean = state == .clear && wireQueueUs() <= 5_000 && wireSpreadUs(now) <= 10_000",
            "if again && !sharpening { applyBitrate(session, overrideRate: min(maxBitrate, bitrate * 3 / 2)) }",
            "const nextEdge = Math.min(cap, Math.max(room.width, room.height) * window.devicePixelRatio)",
            "guard !flow.paused(now), flow.frames.count + reserved < flow.window else { return false }",
            "pub fn ack(&mut self, seq: u32, now: u64, viewer_wait_us: u64) -> bool { self.update(now) }"
        ]
        let cols = kind == .realistic ? 1 : 2
        let colW = scrollW / cols
        var y = 0
        var rowIdx = 0
        while y + lineH < stripeH {
            if rowIdx % 7 == 0 {
                NSColor(calibratedRed: 0.11, green: 0.18, blue: 0.14, alpha: 1).setFill()
                NSRect(x: 0, y: y, width: scrollW, height: lineH).fill()
            } else if rowIdx % 11 == 0 {
                NSColor(calibratedRed: 0.20, green: 0.12, blue: 0.13, alpha: 1).setFill()
                NSRect(x: 0, y: y, width: scrollW, height: lineH).fill()
            }
            for col in 0..<cols {
                let text = String(format: "%04d  %@  #%02X", rowIdx + col * 31, snippets[(rowIdx + col) % snippets.count], (rowIdx * 17 + col) & 0xFF)
                let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: palette[(rowIdx + col) % palette.count]]
                (text as NSString).draw(at: NSPoint(x: CGFloat(col * colW + 18), y: CGFloat(y + 3)), withAttributes: attrs)
            }
            y += lineH
            rowIdx += 1
        }
        NSGraphicsContext.restoreGraphicsState()

        // Composite into `count` NV12 CVPixelBuffers, and retain exact full-res Y luma of the final (stopped) frame.
        let attrs = [kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary] as CFDictionary
        var buffers: [CVPixelBuffer] = []
        buffers.reserveCapacity(count)
        var lastRefY = [UInt8](repeating: 0, count: width * height)

        for f in 0..<count {
            var pbOpt: CVPixelBuffer?
            let st = CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, attrs, &pbOpt)
            guard st == kCVReturnSuccess, let pb = pbOpt else { throw BenchError(description: "CVPixelBufferCreate failed \(st)") }
            CVPixelBufferLockBaseAddress(pb, [])
            let yBase = CVPixelBufferGetBaseAddressOfPlane(pb, 0)!.assumingMemoryBound(to: UInt8.self)
            let yStride = CVPixelBufferGetBytesPerRowOfPlane(pb, 0)
            let uvBase = CVPixelBufferGetBaseAddressOfPlane(pb, 1)!.assumingMemoryBound(to: UInt8.self)
            let uvStride = CVPixelBufferGetBytesPerRowOfPlane(pb, 1)
            let yShift = f * 12
            let saveRef = (f == count - 1)

            for py in 0..<height {
                let dstY = yBase.advanced(by: py * yStride)
                let dstUV = (py & 1) == 0 ? uvBase.advanced(by: (py >> 1) * uvStride) : nil
                let inScrollY = py >= scrollY0 && py < scrollY0 + scrollH
                let srcScrollY = (py - scrollY0 + yShift) % stripeH
                let chromeRow = py * width * 4
                let scrollRow = srcScrollY * scrollW * 4
                for px in 0..<width {
                    let b, g, r: Int
                    if inScrollY && px >= scrollX0 && px < scrollX0 + scrollW {
                        let off = scrollRow + (px - scrollX0) * 4
                        b = Int(scrollRGBA[off]); g = Int(scrollRGBA[off + 1]); r = Int(scrollRGBA[off + 2])
                    } else {
                        let off = chromeRow + px * 4
                        b = Int(chromeRGBA[off]); g = Int(chromeRGBA[off + 1]); r = Int(chromeRGBA[off + 2])
                    }
                    let yVal = UInt8(clamping: ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16)
                    dstY[px] = yVal
                    if saveRef { lastRefY[py * width + px] = yVal }
                    if let dstUV, (px & 1) == 0 {
                        dstUV[px] = UInt8(clamping: ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128)
                        dstUV[px + 1] = UInt8(clamping: ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128)
                    }
                }
            }
            CVPixelBufferUnlockBaseAddress(pb, [])
            buffers.append(pb)
        }
        return SourceFrames(buffers: buffers, refY: lastRefY, width: width, height: height)
    }

    // MARK: - H.264 Annex B VideoToolbox decode + Retina SSIM / Sobel edge contrast

    private static func splitAnnexB(_ data: Data) -> [Data] {
        var nals: [Data] = []
        let bytes = [UInt8](data)
        let n = bytes.count
        var i = 0
        var starts: [(start: Int, len: Int)] = []
        while i + 3 <= n {
            if i + 4 <= n && bytes[i] == 0 && bytes[i + 1] == 0 && bytes[i + 2] == 0 && bytes[i + 3] == 1 {
                starts.append((i, 4)); i += 4
            } else if bytes[i] == 0 && bytes[i + 1] == 0 && bytes[i + 2] == 1 {
                starts.append((i, 3)); i += 3
            } else {
                i += 1
            }
        }
        for k in 0..<starts.count {
            let bodyStart = starts[k].start + starts[k].len
            let bodyEnd = k + 1 < starts.count ? starts[k + 1].start : n
            if bodyEnd > bodyStart { nals.append(Data(bytes[bodyStart..<bodyEnd])) }
        }
        return nals
    }

    private final class PicSlot: @unchecked Sendable {
        var pic: VideoPicture?
    }

    private final class DecodeSlot: @unchecked Sendable {
        var luma: (y: [UInt8], w: Int, h: Int)?
    }

    private final class LumaDecoder {
        private var format: CMVideoFormatDescription?
        private var session: VTDecompressionSession?
        private var lastLuma: (y: [UInt8], w: Int, h: Int)?

        deinit {
            if let session { VTDecompressionSessionInvalidate(session) }
        }

        func decode(_ annexB: Data) throws -> (y: [UInt8], w: Int, h: Int)? {
            let nals = splitAnnexB(annexB)
            var sps: [UInt8]? = nil
            var pps: [UInt8]? = nil
            var slices: [Data] = []
            for nal in nals {
                guard let first = nal.first else { continue }
                let typ = first & 0x1F
                if typ == 7 { sps = [UInt8](nal) }
                else if typ == 8 { pps = [UInt8](nal) }
                else if typ == 1 || typ == 5 { slices.append(nal) }
            }
            if let sps, let pps {
                var fmt: CMVideoFormatDescription?
                let st: OSStatus = sps.withUnsafeBufferPointer { sBuf in
                    pps.withUnsafeBufferPointer { pBuf in
                        let ptrs: [UnsafePointer<UInt8>] = [sBuf.baseAddress!, pBuf.baseAddress!]
                        let sizes: [Int] = [sBuf.count, pBuf.count]
                        return CMVideoFormatDescriptionCreateFromH264ParameterSets(
                            allocator: nil, parameterSetCount: 2, parameterSetPointers: ptrs,
                            parameterSetSizes: sizes, nalUnitHeaderLength: 4, formatDescriptionOut: &fmt
                        )
                    }
                }
                guard st == noErr, let fmt else { throw BenchError(description: "CMVideoFormatDescriptionCreate failed \(st)") }
                if let old = session { VTDecompressionSessionInvalidate(old); session = nil }
                format = fmt
                let attrs: [CFString: Any] = [kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]
                var dec: VTDecompressionSession?
                let dst = VTDecompressionSessionCreate(
                    allocator: nil, formatDescription: fmt, decoderSpecification: nil,
                    imageBufferAttributes: attrs as CFDictionary, outputCallback: nil, decompressionSessionOut: &dec
                )
                guard dst == noErr, let dec else { throw BenchError(description: "VTDecompressionSessionCreate failed \(dst)") }
                session = dec
            }
            guard let format, let session, !slices.isEmpty else { return lastLuma }
            var avcc = Data()
            for s in slices {
                var len = UInt32(s.count).bigEndian
                avcc.append(Data(bytes: &len, count: 4))
                avcc.append(s)
            }
            var block: CMBlockBuffer?
            let bst = CMBlockBufferCreateWithMemoryBlock(
                allocator: nil, memoryBlock: nil, blockLength: avcc.count, blockAllocator: nil,
                customBlockSource: nil, offsetToData: 0, dataLength: avcc.count, flags: 0, blockBufferOut: &block
            )
            guard bst == noErr, let block else { throw BenchError(description: "CMBlockBuffer failed \(bst)") }
            _ = avcc.withUnsafeBytes { raw in
                CMBlockBufferReplaceDataBytes(with: raw.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: avcc.count)
            }
            var sample: CMSampleBuffer?
            var sampleSize = avcc.count
            let sst = CMSampleBufferCreateReady(
                allocator: nil, dataBuffer: block, formatDescription: format, sampleCount: 1,
                sampleTimingEntryCount: 0, sampleTimingArray: nil, sampleSizeEntryCount: 1, sampleSizeArray: &sampleSize,
                sampleBufferOut: &sample
            )
            guard sst == noErr, let sample else { throw BenchError(description: "CMSampleBufferCreateReady failed \(sst)") }
            let slot = DecodeSlot()
            let flags: VTDecodeFrameFlags = []
            let decStatus = VTDecompressionSessionDecodeFrame(session, sampleBuffer: sample, flags: flags, infoFlagsOut: nil) { status, _, imageBuffer, _, _ in
                guard status == noErr, let pb = imageBuffer else { return }
                CVPixelBufferLockBaseAddress(pb, .readOnly)
                let w = CVPixelBufferGetWidthOfPlane(pb, 0)
                let h = CVPixelBufferGetHeightOfPlane(pb, 0)
                let stride = CVPixelBufferGetBytesPerRowOfPlane(pb, 0)
                let base = CVPixelBufferGetBaseAddressOfPlane(pb, 0)!.assumingMemoryBound(to: UInt8.self)
                var out = [UInt8](repeating: 0, count: w * h)
                for row in 0..<h {
                    memcpy(&out[row * w], base.advanced(by: row * stride), w)
                }
                CVPixelBufferUnlockBaseAddress(pb, .readOnly)
                slot.luma = (out, w, h)
            }
            if decStatus == noErr { VTDecompressionSessionWaitForAsynchronousFrames(session) }
            if let decoded = slot.luma { lastLuma = decoded }
            return lastLuma
        }
    }

    private static func upscaleBilinear(_ src: [UInt8], sw: Int, sh: Int, dw: Int, dh: Int) -> [UInt8] {
        if sw == dw && sh == dh { return src }
        var dst = [UInt8](repeating: 0, count: dw * dh)
        let xRatio = Double(sw - 1) / Double(max(1, dw - 1))
        let yRatio = Double(sh - 1) / Double(max(1, dh - 1))
        for y in 0..<dh {
            let fy = Double(y) * yRatio
            let y0 = Int(fy)
            let y1 = min(sh - 1, y0 + 1)
            let wy = fy - Double(y0)
            let r0 = y0 * sw
            let r1 = y1 * sw
            let dRow = y * dw
            for x in 0..<dw {
                let fx = Double(x) * xRatio
                let x0 = Int(fx)
                let x1 = min(sw - 1, x0 + 1)
                let wx = fx - Double(x0)
                let v00 = Double(src[r0 + x0])
                let v10 = Double(src[r0 + x1])
                let v01 = Double(src[r1 + x0])
                let v11 = Double(src[r1 + x1])
                let top = v00 + (v10 - v00) * wx
                let bot = v01 + (v11 - v01) * wx
                dst[dRow + x] = UInt8(clamping: Int((top + (bot - top) * wy).rounded()))
            }
        }
        return dst
    }

    /// Computes global 8×8-block SSIM and Sobel edge-contrast retention (%) on luma planes.
    private static func scoreLuma(ref: [UInt8], test: [UInt8], w: Int, h: Int) -> (ssim: Double, edgePct: Double) {
        let c1 = (0.01 * 255.0) * (0.01 * 255.0)
        let c2 = (0.03 * 255.0) * (0.03 * 255.0)
        var ssimSum = 0.0
        var blocks = 0
        // Stride by 16 for fast, deterministic full-frame sampling across all text regions
        var y = 0
        while y + 8 <= h {
            var x = 0
            while x + 8 <= w {
                var sx = 0.0, sy = 0.0, sxx = 0.0, syy = 0.0, sxy = 0.0
                for dy in 0..<8 {
                    let row = (y + dy) * w + x
                    for dx in 0..<8 {
                        let a = Double(ref[row + dx])
                        let b = Double(test[row + dx])
                        sx += a; sy += b; sxx += a * a; syy += b * b; sxy += a * b
                    }
                }
                let n = 64.0
                let mx = sx / n, my = sy / n
                let vx = max(0.0, sxx / n - mx * mx)
                let vy = max(0.0, syy / n - my * my)
                let cov = sxy / n - mx * my
                ssimSum += ((2 * mx * my + c1) * (2 * cov + c2)) / ((mx * mx + my * my + c1) * (vx + vy + c2))
                blocks += 1
                x += 16
            }
            y += 16
        }
        var refEdge = 0.0, testEdge = 0.0
        var ey = 1
        while ey + 1 < h {
            var ex = 1
            while ex + 1 < w {
                let i = ey * w + ex
                let rgx = abs(Int(ref[i + 1]) - Int(ref[i - 1]))
                let rgy = abs(Int(ref[i + w]) - Int(ref[i - w]))
                let tgx = abs(Int(test[i + 1]) - Int(test[i - 1]))
                let tgy = abs(Int(test[i + w]) - Int(test[i - w]))
                refEdge += Double(rgx + rgy)
                testEdge += Double(tgx + tgy)
                ex += 4
            }
            ey += 4
        }
        let ssim = blocks > 0 ? ssimSum / Double(blocks) : 0
        let edgePct = refEdge > 0 ? min(100.0, (testEdge / refEdge) * 100.0) : 0
        return (ssim, edgePct)
    }

    // MARK: - Scenario runner

    private static func runCase(content: ContentKind, source: SourceFrames, link: LinkSpec, mode: ModeSpec) throws -> Row {
        let fps = 120
        let queue = DispatchQueue(label: "tc.proof.sharp.enc")
        let size = VideoGeometry.picture(PixelSize(width: source.width, height: source.height), maxEdge: mode.maxEdge)
        let startUs = monotonicMicros()
        let motionEndUs = startUs + 4_000_000
        let totalEndUs = startUs + 5_000_000

        let harness = Harness(
            fps: fps,
            startBitrate: ComputerDefaults.VideoStream.startBitrate,
            maxBitrate: mode.maxBitrate,
            sharpenAfterMs: mode.sharpenAfterMs,
            link: link,
            motionEndUs: motionEndUs
        )
        let lastSlot = PicSlot()
        let spec = VideoEncoderSpec(maxEdge: mode.maxEdge, fps: fps, mode: .budget, bitrate: ComputerDefaults.VideoStream.startBitrate, size: size)
        let session = VideoEncoderSession(spec: spec, stillBoost: mode.stillBoost, output: harness, queue: queue) { lastSlot.pic }
        harness.encoder = session
        try queue.sync { try session.open(size: size) }

        let slotUs: UInt64 = 8_333
        var nextFrameUs = startUs
        var idx = 0
        let nFrames = source.buffers.count
        var stoppedSubmitted = false

        while true {
            let now = monotonicMicros()
            if now >= totalEndUs { break }
            harness.drainAndTick(now: now)
            if now < motionEndUs && now >= nextFrameUs {
                // During motion: cycle frames; on the final motion slot, pin to the reference stopped frame (`count - 1`)
                let pb: CVPixelBuffer
                if now + slotUs >= motionEndUs {
                    pb = source.buffers[nFrames - 1]
                    stoppedSubmitted = true
                } else {
                    pb = source.buffers[idx % (nFrames - 1)]
                    idx += 1
                }
                let capUs = monotonicMicros()
                let pic = VideoPicture(buffer: pb, captureMicros: capUs, enteredMicros: capUs)
                harness.noteLivePicture(at: capUs)
                queue.sync {
                    lastSlot.pic = pic
                    session.offer(pic, again: false)
                }
                nextFrameUs = max(nextFrameUs + slotUs, now)
            } else {
                if now >= motionEndUs && !stoppedSubmitted {
                    let capUs = monotonicMicros()
                    let pic = VideoPicture(buffer: source.buffers[nFrames - 1], captureMicros: capUs, enteredMicros: capUs)
                    stoppedSubmitted = true
                    harness.noteLivePicture(at: capUs)
                    queue.sync {
                        lastSlot.pic = pic
                        session.offer(pic, again: false)
                    }
                }
                usleep(2_000)
            }
        }

        // Drain pending acks for 150 ms before closing
        let drainEnd = monotonicMicros() + 150_000
        while monotonicMicros() < drainEnd {
            harness.drainAndTick(now: monotonicMicros())
            usleep(2_000)
        }
        queue.sync { session.close() }
        let res = try harness.finish()

        // Decode all recorded frames in order; snapshot decoded luma at motion stop (+0 s, last non-still frame arriving <= motionEnd + 200 ms)
        // and at +1 s (last frame arriving <= totalEndUs).
        let decoder = LumaDecoder()
        var stopLuma: (y: [UInt8], w: Int, h: Int)? = nil
        var plus1Luma: (y: [UInt8], w: Int, h: Int)? = nil
        for rf in res.recorded {
            let dec = try decoder.decode(rf.accessUnit)
            if !rf.isStill { stopLuma = dec }
            if rf.arriveUs <= totalEndUs { plus1Luma = dec }
        }
        let stopScore: (ssim: Double, edgePct: Double)
        if let s = stopLuma {
            let up = upscaleBilinear(s.y, sw: s.w, sh: s.h, dw: source.width, dh: source.height)
            stopScore = scoreLuma(ref: source.refY, test: up, w: source.width, h: source.height)
        } else {
            stopScore = (0, 0)
        }
        let plus1Score: (ssim: Double, edgePct: Double)
        if let p = plus1Luma {
            let up = upscaleBilinear(p.y, sw: p.w, sh: p.h, dw: source.width, dh: source.height)
            plus1Score = scoreLuma(ref: source.refY, test: up, w: source.width, h: source.height)
        } else {
            plus1Score = stopScore
        }

        return Row(
            content: content.rawValue,
            link: link.label,
            mode: mode.label,
            size: size,
            motionFps: res.motionFps,
            actualMbps: res.actualMbps,
            endTargetMbps: res.endTargetMbps,
            encDrops: res.encDrops,
            flowDrops: res.flowDrops,
            delayP50Ms: res.delayP50Ms,
            delayP95Ms: res.delayP95Ms,
            jitterDevMs: res.jitterDevMs,
            stillDelivered: res.stillDelivered,
            ssimStop: stopScore.ssim,
            edgeStopPct: stopScore.edgePct,
            ssimPlus1s: plus1Score.ssim,
            edgePlus1sPct: plus1Score.edgePct
        )
    }

    static func run(content: String) -> Int32 {
        let kinds: [ContentKind]
        switch content {
        case "realistic": kinds = [.realistic]
        case "worst": kinds = [.worst]
        default: kinds = [.realistic, .worst]
        }
        let links: [LinkSpec] = [
            LinkSpec(label: "Unlimited (0ms)", bps: 0, rttUs: 0),
            LinkSpec(label: "100M / 50ms", bps: 100_000_000, rttUs: 50_000),
            LinkSpec(label: "8M / 50ms", bps: 8_000_000, rttUs: 50_000),
            LinkSpec(label: "5M / 60ms", bps: 5_000_000, rttUs: 60_000)
        ]
        let modes: [ModeSpec] = [
            ModeSpec(label: "Old window (1280/20M)", maxEdge: 1_280, maxBitrate: 20_000_000, stillBoost: false, sharpenAfterMs: 250),
            ModeSpec(label: "Old screen (1920/20M)", maxEdge: 1_920, maxBitrate: 20_000_000, stillBoost: false, sharpenAfterMs: 250),
            ModeSpec(label: "New (2560/40M+still)", maxEdge: 2_560, maxBitrate: 40_000_000, stillBoost: true, sharpenAfterMs: 150)
        ]

        let srcW = 3_456, srcH = 2_234
        for kind in kinds {
            fputs("VideoSharpBench: rendering 45 Retina \(srcW)x\(srcH) frames (\(kind.rawValue))...\n", stderr)
            let source: SourceFrames
            do {
                source = try makeSourceFrames(kind: kind, width: srcW, height: srcH, count: 45)
            } catch {
                fputs("VideoSharpBench failed: \(error)\n", stderr)
                return 1
            }
            print("\n=== Mac VideoToolbox Sharp+FPS Bench (content=\(kind.rawValue), source=\(srcW)x\(srcH) Retina, 4s motion + 1s rest) ===")
            print("| Link | Mode | Encoded | Out FPS | Actual / End Mbps | Drops (enc/flow) | Delay p50/p95 ms | Jitter p95-p50 ms | Still | +0s SSIM / Edge% | +1s SSIM / Edge% |")
            print("|---|---|---|---:|---|---:|---|---:|---:|---|---|")
            for link in links {
                for mode in modes {
                    do {
                        let r = try runCase(content: kind, source: source, link: link, mode: mode)
                        print(String(
                            format: "| %@ | %@ | %dx%d | %.1f | %.2f / %.2f | %d / %d | %.1f / %.1f | %.1f | %d | %.3f / %.1f%% | %.3f / %.1f%% |",
                            r.link, r.mode, r.size.width, r.size.height, r.motionFps, r.actualMbps, r.endTargetMbps,
                            r.encDrops, r.flowDrops, r.delayP50Ms, r.delayP95Ms, r.jitterDevMs, r.stillDelivered,
                            r.ssimStop, r.edgeStopPct, r.ssimPlus1s, r.edgePlus1sPct
                        ))
                    } catch {
                        fputs("VideoSharpBench failed (\(kind.rawValue) \(link.label) \(mode.label)): \(error)\n", stderr)
                        return 1
                    }
                }
            }
        }
        return 0
    }
}

#endif
