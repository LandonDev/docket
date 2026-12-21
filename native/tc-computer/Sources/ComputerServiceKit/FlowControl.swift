// Ported from screen-relay 0.1.2 (github.com/vercel-labs/screen-relay, `src/engine/core/flow.hpp`),
// licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
// Changed here: C++ to Swift, names in Swift's case, the unsigned sums that may wrap in C++ written with
// the wrapping operators so they wrap the same way, `Pressure` made comparable for its `>=`, and on the
// transport-less path (`bitrateWithoutTransport` / `pausedWithoutTransport` / `windowWithoutTransport`),
// added wire-only RTT tracking, timestamped encoder-drop demand (`encoderDropped(at:)`), wire-clean fast
// ramp (+25%/250 ms; post-congestion recovery clamped strictly to `provenBitrate` with +60%/250 ms below
// half), backlogged inter-ACK wire delivery rate estimation (`ackedDeliveryBps`), and bounded pause/window
// + in-flight byte pacing so thin links and squeezes settle under capacity without multi-second backlog.
// The TCP-statistics path is as it was. FlowControlTests.swift holds every case of its test.
import Foundation

/// One video stream's flow control (docs/computer-protocol.md §30): the window of frames sent and not
/// acked, the pause, the bitrate the acks and the viewer's wait move, and the timeout. Every time is
/// microseconds on the service's monotonic clock; the stream's queue owns the value.
public struct FlowControl: Sendable {
    public static let maxBytes = 8 * 1_024 * 1_024
    public static let pauseAgeUs: UInt64 = 250_000
    public static let timeoutUs: UInt64 = 3_000_000
    public static let maxFrames = Int(timeoutUs * 120 / 1_000_000)
    public static let baseWindowUs: UInt64 = 10_000_000
    public static let viewerHoldLimitUs: UInt64 = 100_000
    public enum Pressure: Int, Comparable, Sendable {
        case clear, building, congested, paused
        public static func < (a: Pressure, b: Pressure) -> Bool { a.rawValue < b.rawValue }
    }
    public static let deliveryWindowUs: UInt64 = 1_000_000
    public static let bitrateSmoothingUs: UInt64 = 500_000
    public static let sampleIntervalUs: UInt64 = 10_000
    public static let idleSampleIntervalUs: UInt64 = 100_000
    public static let fastProbeIntervalUs: UInt64 = 250_000
    public static let fastProbeMaxWireQueueUs: UInt64 = 15_000
    public static let fastProbeMaxWireSpreadUs: UInt64 = 25_000
    public static let fastProbeSpreadWindowUs: UInt64 = 1_000_000
    public static let fastProbeDeepRecoveryCooldownUs: UInt64 = 1_000_000

    public struct TransportSample: Sendable {
        public var minRttUs: UInt64 = 0, rttUs: UInt64 = 0, deliveryRateBps: UInt64 = 0
        public var notsentBytes: UInt64 = 0, bytesAcked: UInt64 = 0, applicationQueuedBytes: UInt64 = 0
        public var sndCwnd: UInt32 = 0, totalRetrans: UInt32 = 0
        public var appLimited = false
        public init() {}
    }

    public struct DeliverySample: Sendable { var timeUs: UInt64, rateBps: UInt64 }

    /// Sliding-window extreme of timestamped values: keep a span, read the smallest (or largest) value over any shorter trailing window.
    public struct WindowExtreme: Sendable {
        struct Sample: Sendable { var timeUs: UInt64, value: UInt64 }
        var samples: [Sample] = []
        var smallest = true
        public internal(set) var forgottenUs: UInt64 = 0

        init(smallest: Bool = true) {
            self.smallest = smallest
        }

        mutating func push(_ now: UInt64, _ value: UInt64, _ spanUs: UInt64) {
            while let first = samples.first, now - min(now, first.timeUs) >= spanUs { samples.removeFirst() }
            while let last = samples.last, smallest ? last.value >= value : last.value <= value { samples.removeLast() }
            samples.append(Sample(timeUs: now, value: value))
        }

        var isEmpty: Bool { samples.isEmpty }

        func overall(_ none: UInt64) -> UInt64 { samples.first?.value ?? none }

        /// Makes later reads over a window ignore anything older than `windowUs` before `now`, even if a longer window is read later.
        mutating func forget(_ now: UInt64, _ windowUs: UInt64) { forgottenUs = max(forgottenUs, now - min(now, windowUs)) }

        func over(_ now: UInt64, _ windowUs: UInt64, _ none: UInt64, _ floorUs: UInt64 = 0) -> UInt64 {
            for sample in samples where sample.timeUs > max(forgottenUs, floorUs) && now - min(now, sample.timeUs) < windowUs {
                return sample.value
            }
            return none
        }
    }

    var depth = WindowExtreme(), network = WindowExtreme(), peak = WindowExtreme(smallest: false), held = WindowExtreme(smallest: false)
    /// Age of the oldest unacknowledged frame, sampled on service ticks; lets a stall be seen while no acknowledgements arrive.
    var waiting = WindowExtreme()
    /// Wire-only send-to-ack round trip (excluding encoder time and reported viewer wait) for clean-link fast ramp.
    var minWireRtt = WindowExtreme(), peakWireRtt = WindowExtreme(smallest: false)
    var wireRttUs: Double = 0
    public internal(set) var transport = TransportSample()
    public internal(set) var transportAvailable = false
    public internal(set) var deliveryRateBps: UInt64 = 0
    var lastTransportUpdateUs: UInt64 = 0
    var deliverySamples: [DeliverySample] = []
    public internal(set) var minBitrate: UInt64 = 1_000_000, initialBitrate: UInt64 = 8_000_000, maxBitrate: UInt64 = 40_000_000

    public struct Frame: Sendable {
        public var sequence: UInt32
        public var bytes: Int
        public var capturedUs: UInt64
        public var sent = false
        public var sentUs: UInt64 = 0
    }

    public internal(set) var frames: [Frame] = []
    public internal(set) var bytes = 0
    /// Largest frame this generation; capture pauses while the byte budget left could not hold one, since enqueue rejects a frame that does not fit and the server then closes the stream.
    public internal(set) var largestFrame = 0
    public internal(set) var lastEncoded: UInt32 = 0
    public internal(set) var acknowledged: UInt64 = 0, encoded: UInt64 = 0, lastProgressUs: UInt64 = 0
    public var targetBitrate: UInt64 = 8_000_000
    /// Smoothed send-to-acknowledgement time; reported by /metrics only.
    public internal(set) var ackRttUs: Double = 0
    public internal(set) var window = 1
    var sampleStartUs: UInt64 = 0, sampleBytes: UInt64 = 0, sampleAcks: UInt64 = 0, previousSentUs: UInt64 = 0
    /// Demand sample for upward probing: unlike the goodput sample, survives frame gaps caused by encoder low-latency drops.
    var probeStartUs: UInt64 = 0, probeBytes: UInt64 = 0, probeAcks: UInt64 = 0, probeDrops: UInt64 = 0
    var encoderDropTimes: [UInt64] = []
    var sawCongestion = false
    var cleanProbes = 0
    /// Highest bitrate this link actually carried on a clean wire; post-squeeze fast recovery clamps to this rate.
    var provenBitrate: UInt64 = 0
    /// Backlogged inter-ACK wire delivery rate estimator (drop-immune, RTT-independent) for thin links and squeezes.
    var lastAckUs: UInt64 = 0
    var deliverySpanStartUs: UInt64 = 0, deliverySpanFirstSentUs: UInt64 = 0
    var deliverySpanBytes: UInt64 = 0, deliverySpanFrames: UInt32 = 0, deliverySpanStretched: UInt32 = 0, deliverySpanSlowAcks: UInt32 = 0
    var deliverySpanDrops: UInt64 = 0, deliverySpanFlowLimited = false
    var ackedDeliveryBps: Double = 0
    var lastDeliveryUpdateUs: UInt64 = 0
    var lastFrameOverload = false
    var lastDecreaseUs: UInt64 = 0, lastIncreaseUs: UInt64 = 0
    /// Rate measured over the last busy sample; reported by /metrics, and caps a cut.
    public internal(set) var goodputBps: Double = 0
    public internal(set) var frameRate = 60

    public init() {}

    /// Applies the configured bitrate limits and starts at the configured initial rate.
    public mutating func configure(_ minimum: UInt64, _ initial: UInt64, _ maximum: UInt64, fps: Int = 60) {
        minBitrate = minimum; initialBitrate = initial; maxBitrate = maximum; targetBitrate = initial; frameRate = max(1, fps)
    }

    /// Restores the idle transport state while keeping the configured bitrate limits.
    /// Pass `keepingLinkMemory: true` across encoder generation resets (resizes) on the same stream so congestion
    /// memory (`sawCongestion`, `provenBitrate`, `lastDecreaseUs`) survives instead of losing cooldown or re-enabling
    /// unclamped fast probing on a thin link.
    public mutating func reset(keepingLinkMemory: Bool = false) {
        let minimum = minBitrate, initial = initialBitrate, maximum = maxBitrate
        let fps = frameRate
        let prevCongestion = sawCongestion, prevProven = provenBitrate, prevDecrease = lastDecreaseUs
        self = FlowControl()
        configure(minimum, initial, maximum, fps: fps)
        if keepingLinkMemory {
            sawCongestion = prevCongestion
            provenBitrate = prevProven
            lastDecreaseUs = prevDecrease
        }
    }

    /// Reads the viewer wait from an acknowledgement payload: 4 bytes of big-endian microseconds, or zero when absent or malformed.
    public static func ackWaitUs(_ payload: [UInt8]) -> UInt64 {
        payload.count == 4 ? UInt64(payload[0]) << 24 | UInt64(payload[1]) << 16 | UInt64(payload[2]) << 8 | UInt64(payload[3]) : 0
    }

    public func oldestAge(_ now: UInt64) -> UInt64 {
        frames.first.map { now - min(now, $0.capturedUs) } ?? 0
    }

    public func frameIntervalUs() -> UInt64 { (1_000_000 + UInt64(frameRate) - 1) / UInt64(frameRate) }

    public func serviceDeadlineUs(_ now: UInt64, _ pending: UInt64) -> UInt64 {
        let next = now + (frames.isEmpty ? Self.idleSampleIntervalUs : Self.sampleIntervalUs)
        return pending != 0 ? min(pending, next) : next
    }

    /// Capture-to-acknowledgement time of an uncongested frame: the network base plus the viewer's wait, so a hold the viewer adds is not read as queue; zero when unmeasured. A queue that stands for the whole window becomes the new base because nothing drains it; the pause and the 3 s timeout bound that.
    public func baseDepthUs() -> UInt64 { networkBaseDepthUs() + viewerWaitUs() }
    /// Largest capture-to-acknowledgement time over the last 10 s; sizes the frame window.
    public func peakDepthUs() -> UInt64 { peak.overall(0) }
    /// Smallest network depth (capture-to-acknowledgement minus viewer wait) over the last 10 s; zero when unmeasured.
    public func networkBaseDepthUs() -> UInt64 { network.overall(0) }
    /// Span over which the smallest queueing delay is taken: one base round trip, at least two frame intervals.
    public func standingWindowUs() -> UInt64 { max(baseDepthUs(), 2 * frameIntervalUs()) }

    /// Standing queue at which capture stops: the base plus two frame intervals (capped so a slow initial keyframe or
    /// standing backlog cannot inflate the allowed queue past 250 ms at high fps), or 250 ms before any acknowledgement.
    public func pauseQueueUs() -> UInt64 {
        depth.isEmpty ? Self.pauseAgeUs : min(baseDepthUs() + 2 * frameIntervalUs(), max(Self.pauseAgeUs, 2 * frameIntervalUs() + 100_000))
    }

    /// Oldest-frame age at which capture pauses, as /metrics reports it. Caps the base contribution so a poisoned
    /// base depth on a slow link cannot let seconds of backlog accumulate before pausing.
    public func admissionAgeUs() -> UInt64 {
        transportAvailable ? transportAgeLimitUs() : min(baseDepthUs(), 500_000) + pauseQueueUs()
    }

    /// Longest wait a viewer reported for a frame in the last 10 s, up to the 100 ms a viewer may hold one. A longer wait is a viewer falling behind and must not widen the limits.
    public func viewerWaitUs() -> UInt64 { min(Self.viewerHoldLimitUs, held.overall(0)) }

    /// Oldest-frame age at which capture stops with TCP statistics: twice the minimum round trip plus two frame intervals plus the viewer's wait, capped at 3 s, or 250 ms before a round trip is known.
    public func transportAgeLimitUs() -> UInt64 {
        if transport.minRttUs == 0 { return Self.pauseAgeUs }
        return min(Self.timeoutUs, 2 * min(transport.minRttUs, Self.timeoutUs) + 2 * frameIntervalUs() + viewerWaitUs())
    }

    /// Queueing delay present for the whole recent window: the smallest oldest-frame age or acknowledgement time in it, above the given base.
    func standingAbove(_ now: UInt64, _ acknowledgedDepths: WindowExtreme, _ base: UInt64) -> UInt64 {
        if frames.isEmpty { return 0 }
        let window = standingWindowUs()
        let lowest = min(oldestAge(now), acknowledgedDepths.over(now, window, .max), waiting.over(now, window, .max, acknowledgedDepths.forgottenUs))
        return lowest > base ? lowest - base : 0
    }

    /// The total standing queue, viewer wait included.
    public func standingQueueUs(_ now: UInt64) -> UInt64 { standingAbove(now, depth, baseDepthUs()) }
    /// The part of the standing queue that is in the network, with the time frames wait inside the viewer taken out.
    public func standingNetworkQueueUs(_ now: UInt64) -> UInt64 { standingAbove(now, network, networkBaseDepthUs()) }

    /// Classifies a standing queue against the pause limit: clear below a quarter of it, building below half, congested below the limit, paused at it.
    public func levelOf(_ queue: UInt64) -> Pressure {
        let limit = pauseQueueUs()
        if queue >= limit { return .paused }
        if queue >= limit / 2 { return .congested }
        return queue >= limit / 4 ? .building : .clear
    }

    /// Bitrate decisions without TCP statistics: the standing network queue against the same limit as the pause.
    public func networkPressure(_ now: UInt64) -> Pressure { levelOf(standingNetworkQueueUs(now)) }

    /// Smoothed wire-only RTT above the 10 s minimum wire RTT; returns `.max` before enough samples arrive.
    public func wireQueueUs() -> UInt64 {
        guard !minWireRtt.isEmpty, acknowledged > 0 else { return .max }
        let base = Double(minWireRtt.overall(0))
        return wireRttUs > base ? UInt64(wireRttUs - base) : 0
    }

    /// Recent 1 s peak wire-only RTT above the 10 s minimum wire RTT; catches serialization bursts on constrained links.
    public func wireSpreadUs(_ now: UInt64) -> UInt64 {
        guard !minWireRtt.isEmpty, acknowledged >= 4 else { return .max }
        let base = minWireRtt.overall(0)
        let hi = peakWireRtt.over(now, Self.fastProbeSpreadWindowUs, base)
        return hi > base ? hi - base : 0
    }

    /// Records a frame dropped at `now` (µs) by a low-latency rate-controlled encoder: excuses and counts only for the frame interval containing `now`.
    public mutating func encoderDropped(at now: UInt64) {
        if encoderDropTimes.count >= 64 { encoderDropTimes.removeFirst() }
        encoderDropTimes.append(now)
    }

    public func frameLimit() -> Int {
        let count = (Self.timeoutUs * UInt64(frameRate) + 999_999) / 1_000_000
        return Int(min(max(count, 2), UInt64(Self.maxFrames)))
    }

    public func notsentLowat() -> UInt64 {
        let denominator = UInt64(frameRate) * 4
        return max(16 * 1_024, (targetBitrate + denominator - 1) / denominator)
    }

    public func senderQueueUs() -> UInt64 {
        var queued = Double(transport.notsentBytes) + Double(transport.applicationQueuedBytes)
        for frame in frames where !frame.sent { queued += Double(frame.bytes) }
        let rate = deliveryRateBps != 0 ? deliveryRateBps : max(1, targetBitrate)
        return UInt64((queued * 8_000_000.0 / Double(rate)).rounded(.up))
    }

    public static func headroomBitrate(_ target: UInt64, _ maximum: UInt64, _ elapsedUs: UInt64, _ queuedUs: UInt64, _ intervalUs: UInt64, _ oldestUs: UInt64, _ ageLimitUs: UInt64) -> UInt64 {
        if queuedUs >= (intervalUs + 1) / 2 || oldestUs >= ageLimitUs { return target }
        return UInt64(min(Double(maximum), Double(target) * pow(1.25, Double(elapsedUs) / 1_000_000.0)).rounded())
    }

    public func frameBitrate() -> UInt64 {
        if !transportAvailable { return targetBitrate }
        let interval = frameIntervalUs()
        let queued = min(max(senderQueueUs(), interval), 3 * interval)
        return UInt64(Double(targetBitrate) * (1.0 - 0.75 * Double(queued - interval) / Double(2 * interval)))
    }

    func pausedWithTransport(_ now: UInt64) -> Bool {
        oldestAge(now) >= transportAgeLimitUs() || frames.count >= window || senderQueueUs() >= 3 * frameIntervalUs()
    }

    func pausedWithoutTransport(_ now: UInt64) -> Bool {
        if levelOf(standingQueueUs(now)) == .paused { return true }
        if !frames.isEmpty && oldestAge(now) >= admissionAgeUs() { return true }
        // When backlogged wire delivery has been measured and queueing is building or link is slower than target,
        // bound queued bytes to the wire's actual drain rate so oversized/overshooting frames cannot pile seconds of backlog.
        if !frames.isEmpty && ackedDeliveryBps > 0 {
            let state = networkPressure(now)
            let overLink = ackedDeliveryBps < Double(targetBitrate) * 0.80
            if state >= .building || (overLink && wireQueueUs() >= 50_000) {
                let wireRate = max(Double(minBitrate) * 0.5, ackedDeliveryBps)
                let queuedWireUs = UInt64(Double(bytes) * 8_000_000.0 / wireRate)
                let budgetUs = (state >= .congested || (overLink && wireQueueUs() >= 50_000) || wireQueueUs() >= 100_000)
                    ? min(pauseQueueUs(), 150_000)
                    : admissionAgeUs()
                if queuedWireUs >= budgetUs { return true }
            }
        }
        return false
    }

    public func paused(_ now: UInt64) -> Bool {
        bytes + largestFrame > Self.maxBytes || (transportAvailable ? pausedWithTransport(now) : pausedWithoutTransport(now))
    }

    public func timedOut(_ now: UInt64) -> Bool {
        !frames.isEmpty && (now - min(now, lastProgressUs) >= Self.timeoutUs || oldestAge(now) >= Self.timeoutUs)
    }

    @discardableResult
    public mutating func enqueue(_ seq: UInt32, _ size: Int, _ captured: UInt64, _ now: UInt64) -> Bool {
        if seq == 0 || seq != lastEncoded &+ 1 || frames.count >= frameLimit() || size == 0 || size > Self.maxBytes || size > Self.maxBytes - bytes { return false }
        if frames.isEmpty { lastProgressUs = now }
        frames.append(Frame(sequence: seq, bytes: size, capturedUs: captured)); bytes += size; largestFrame = max(largestFrame, size); lastEncoded = seq; encoded += 1
        return true
    }

    @discardableResult
    public mutating func sent(_ seq: UInt32, _ now: UInt64) -> Bool {
        for i in frames.indices {
            if frames[i].sent { continue }
            if frames[i].sequence != seq { return false }
            frames[i].sent = true; frames[i].sentUs = now; return true
        }
        return false
    }

    /// Credits the oldest frame. The viewer's wait is untrusted: one longer than the frame's whole capture-to-acknowledgement time counts as zero.
    @discardableResult
    public mutating func ack(_ seq: UInt32, _ now: UInt64, _ viewerWaitUs: UInt64 = 0) -> Bool {
        guard let frame = frames.first, frame.sent, frame.sequence == seq else { return false }
        let rawRtt = now - min(now, frame.sentUs)
        let rtt = Double(rawRtt)
        ackRttUs = acknowledged != 0 ? ackRttUs * 0.875 + rtt * 0.125 : rtt
        let wireWait = viewerWaitUs <= rawRtt ? viewerWaitUs : 0
        let wireRtt = rawRtt - wireWait
        // Asymmetric smoothing: drains swiftly when a FIFO queue clears (snapping only when wireRttUs actually
        // recovered from >= 100 ms elevated queueing back within 25 ms of minWireRtt with <= 1 frame left, so
        // permanent thin links keep pacing), rises at 0.25 so bursts register.
        let baseWire = minWireRtt.overall(wireRtt)
        let excessWireUs = wireRtt > baseWire ? wireRtt - baseWire : 0
        let busyBytes = UInt64(bytes) >= min(targetBitrate / 80, 65_536)
        let flowLimitedBeforePop = !transportAvailable && busyBytes
            && (bytes + largestFrame > Self.maxBytes || pausedWithoutTransport(now) || (acknowledged < 4 && frames.count >= window))
        if acknowledged == 0 {
            wireRttUs = Double(wireRtt)
        } else if wireRtt <= baseWire + Self.fastProbeMaxWireSpreadUs && frames.count <= 1
            && wireRttUs >= Double(baseWire) + 100_000 {
            wireRttUs = Double(wireRtt)
            ackedDeliveryBps = 0
            lastFrameOverload = false
        } else if Double(wireRtt) < wireRttUs {
            wireRttUs = wireRttUs * 0.25 + Double(wireRtt) * 0.75
        } else {
            wireRttUs = wireRttUs * 0.75 + Double(wireRtt) * 0.25
        }
        minWireRtt.push(now, wireRtt, Self.baseWindowUs)
        // A large initial IDR keyframe (>= 128 KB) serializes far longer than P-frames even on 100M fiber;
        // omit it from peakWireRtt so it does not poison wireSpreadUs for the entire first second.
        if acknowledged > 0 || frame.bytes < 131_072 {
            peakWireRtt.push(now, wireRtt, Self.fastProbeSpreadWindowUs)
        }
        recordDepth(frame.capturedUs, now, viewerWaitUs)
        // Sample continuous demand only: idle gaps and tiny updates are not capacity evidence.
        if !transportAvailable {
            let gap = previousSentUs != 0 && frame.sentUs &- previousSentUs > 3 * frameIntervalUs()
            if previousSentUs != 0 {
                while let first = encoderDropTimes.first, first <= previousSentUs {
                    encoderDropTimes.removeFirst()
                }
            }
            var dropsInInterval: UInt64 = 0
            var firstDropInInterval: UInt64 = 0
            for t in encoderDropTimes where (previousSentUs == 0 || t > previousSentUs) && t <= frame.sentUs {
                if dropsInInterval == 0 { firstDropInInterval = t }
                dropsInInterval += 1
            }

            // Backlogged inter-ACK wire delivery rate: only sampled when the sender was flow-limited or
            // actively demanding bitrate (>= 50% of target or encoder-dropped) AND the wire genuinely
            // bottlenecked (flow-limited or multiple stretched ACKs with real queue excess), preventing
            // app-limited relayed streams or single RTT jitter steps from cutting bitrate.
            if lastAckUs != 0 && frame.sentUs <= lastAckUs && now >= lastAckUs {
                if deliverySpanStartUs == 0 {
                    deliverySpanStartUs = lastAckUs
                    deliverySpanFirstSentUs = previousSentUs != 0 ? previousSentUs : frame.sentUs
                    deliverySpanBytes = 0; deliverySpanFrames = 0; deliverySpanStretched = 0; deliverySpanSlowAcks = 0
                    deliverySpanDrops = 0; deliverySpanFlowLimited = false
                }
                let ackDelta = now - lastAckUs
                let sendDelta = previousSentUs != 0 && frame.sentUs >= previousSentUs ? frame.sentUs - previousSentUs : 0
                if ackDelta > sendDelta + 2_000 { deliverySpanStretched += 1 }
                if ackDelta >= max(frameIntervalUs() * 3 / 2, 15_000) { deliverySpanSlowAcks += 1 }
                deliverySpanBytes += UInt64(frame.bytes)
                deliverySpanFrames += 1
                deliverySpanDrops += dropsInInterval
                if flowLimitedBeforePop { deliverySpanFlowLimited = true }
                let ackSpan = now - min(now, deliverySpanStartUs)
                let sendSpan = frame.sentUs > deliverySpanFirstSentUs ? frame.sentUs - deliverySpanFirstSentUs : 0
                // Gate single-frame backlogged sampling strictly on flow-limited <=2-frame queues so a short
                // hiccup on a healthy multi-frame stream never collapses bitrate (M3).
                let singleHeavyBacklogged = deliverySpanFlowLimited && frames.count <= 2
                    && deliverySpanFrames == 1 && deliverySpanBytes >= 65_536
                    && ackSpan >= 200_000 && ackSpan >= sendSpan + 150_000
                    && (excessWireUs >= 150_000 || ackSpan >= sendSpan + 250_000)
                if ackSpan >= 200_000 && (deliverySpanFrames >= 2 || singleHeavyBacklogged) {
                    let sendRate = sendSpan > 0 ? Double(deliverySpanBytes) * 8_000_000.0 / Double(sendSpan) : Double(targetBitrate)
                    let senderDemanding = deliverySpanFlowLimited || deliverySpanDrops > 0 || sendRate >= Double(targetBitrate) * 0.5
                    // When flow-limited, require >=2 slow-draining ACKs (>= max(frameInterval, 10 ms)) so a single
                    // transient stall followed by a fast wire burst does not poison capacity (S2), while a steadily
                    // window-paced thin link still samples. When not flow-limited nor dropped, require stronger stretch (S6).
                    let wireBottlenecked = singleHeavyBacklogged
                        || (deliverySpanFlowLimited && deliverySpanSlowAcks >= 2)
                        || (deliverySpanDrops > 0 && deliverySpanStretched >= 2
                            && ((excessWireUs >= 50_000 && ackSpan >= sendSpan + 30_000) || ackSpan >= sendSpan + 100_000))
                        || (deliverySpanStretched >= 3 && excessWireUs >= 100_000 && ackSpan >= sendSpan + 100_000)
                    if senderDemanding && wireBottlenecked {
                        let rate = Double(deliverySpanBytes) * 8_000_000.0 / Double(ackSpan)
                        if ackedDeliveryBps == 0 || rate < ackedDeliveryBps {
                            ackedDeliveryBps = ackedDeliveryBps == 0 ? rate : ackedDeliveryBps * 0.5 + rate * 0.5
                        } else {
                            ackedDeliveryBps = ackedDeliveryBps * 0.75 + rate * 0.25
                        }
                        lastDeliveryUpdateUs = now
                    }
                    if ackSpan >= 500_000 {
                        deliverySpanStartUs = 0; deliverySpanFirstSentUs = 0
                        deliverySpanBytes = 0; deliverySpanFrames = 0; deliverySpanStretched = 0; deliverySpanSlowAcks = 0
                        deliverySpanDrops = 0; deliverySpanFlowLimited = false
                    }
                }
            } else {
                deliverySpanStartUs = 0; deliverySpanFirstSentUs = 0
                deliverySpanBytes = 0; deliverySpanFrames = 0; deliverySpanStretched = 0; deliverySpanSlowAcks = 0
                deliverySpanDrops = 0; deliverySpanFlowLimited = false
                // Single-frame serialization fallback: divide by excess above propagation floor (`excessWireUs`)
                // only after the first ACK (`acknowledged >= 1`) so high-RTT fast links never look thin.
                let minExcessUs: UInt64 = sawCongestion ? 250_000 : 400_000
                if acknowledged >= 1 && excessWireUs >= minExcessUs && frame.bytes >= 65_536 {
                    let bound = Double(frame.bytes) * 8_000_000.0 / Double(excessWireUs)
                    if bound < Double(targetBitrate) * 0.75 {
                        ackedDeliveryBps = ackedDeliveryBps == 0 ? bound : min(ackedDeliveryBps * 0.5 + bound * 0.5, bound)
                        lastDeliveryUpdateUs = now
                        lastFrameOverload = true
                    }
                }
            }
            lastAckUs = now

            let dropInGap = previousSentUs != 0 && dropsInInterval > 0
            if gap {
                sampleStartUs = 0; sampleBytes = 0; sampleAcks = 0
                if !dropInGap {
                    probeStartUs = 0; probeBytes = 0; probeAcks = 0; probeDrops = 0
                }
            }
            if sampleStartUs == 0 { sampleStartUs = frame.sentUs }
            if probeStartUs == 0 {
                let floorUs = max(lastIncreaseUs, lastDecreaseUs)
                if dropsInInterval > 0 {
                    probeStartUs = min(frame.sentUs, max(firstDropInInterval, floorUs))
                } else if previousSentUs != 0 && !gap {
                    probeStartUs = min(frame.sentUs, max(previousSentUs, floorUs))
                } else {
                    probeStartUs = frame.sentUs
                }
            }
            previousSentUs = frame.sentUs
            sampleBytes += UInt64(frame.bytes); sampleAcks += 1
            probeBytes += UInt64(frame.bytes); probeAcks += 1; probeDrops += dropsInInterval
        }
        bytes -= frame.bytes; frames.removeFirst(); acknowledged += 1; lastProgressUs = now
        update(now)
        return true
    }

    mutating func recordDepth(_ captured: UInt64, _ now: UInt64, _ viewerWaitUs: UInt64) {
        let total = now - min(now, captured)
        let wait = viewerWaitUs <= total ? viewerWaitUs : 0
        let keptBefore = transportAvailable ? 2 * frameIntervalUs() : standingWindowUs()
        network.forget(now, keptBefore)
        depth.push(now, total, Self.baseWindowUs)
        peak.push(now, total, Self.baseWindowUs)
        held.push(now, wait, Self.baseWindowUs)
        network.push(now, total - wait, Self.baseWindowUs)
        depth.forget(now, transportAvailable ? 2 * frameIntervalUs() : standingWindowUs())
    }

    mutating func expireDelivery(_ now: UInt64) {
        while let first = deliverySamples.first, now - min(now, first.timeUs) >= Self.deliveryWindowUs {
            deliverySamples.removeFirst()
        }
        deliveryRateBps = deliverySamples.first?.rateBps ?? 0
    }

    public mutating func sampleTransport(_ sample: TransportSample, _ now: UInt64) {
        let progress = !transportAvailable || sample.bytesAcked > transport.bytesAcked
        if !transportAvailable { lastTransportUpdateUs = now }
        transport = sample; transportAvailable = true
        expireDelivery(now)
        if progress && !sample.appLimited && sample.deliveryRateBps != 0 {
            if deliverySamples.isEmpty { lastTransportUpdateUs = now }
            while let last = deliverySamples.last, last.rateBps <= sample.deliveryRateBps {
                deliverySamples.removeLast()
            }
            deliverySamples.append(DeliverySample(timeUs: now, rateBps: sample.deliveryRateBps))
        }
        update(now)
    }

    public mutating func clearTransport() {
        if !transportAvailable { return }
        transport = TransportSample(); transportAvailable = false; deliveryRateBps = 0; lastTransportUpdateUs = 0
        deliverySamples.removeAll()
        sampleStartUs = 0; sampleBytes = 0; sampleAcks = 0; previousSentUs = 0
        probeStartUs = 0; probeBytes = 0; probeAcks = 0; probeDrops = 0; encoderDropTimes.removeAll()
        lastAckUs = 0; deliverySpanStartUs = 0; deliverySpanFirstSentUs = 0
        deliverySpanBytes = 0; deliverySpanFrames = 0; deliverySpanStretched = 0; deliverySpanSlowAcks = 0
        deliverySpanDrops = 0; deliverySpanFlowLimited = false
        ackedDeliveryBps = 0; lastDeliveryUpdateUs = 0; lastFrameOverload = false
        goodputBps = 0
        updateWindow()
    }

    mutating func windowWithTransport() {
        let count = transport.minRttUs != 0
            ? ((2 * min(transport.minRttUs, Self.timeoutUs) + viewerWaitUs()) * UInt64(frameRate) + 999_999) / 1_000_000 + 2
            : (Self.pauseAgeUs * UInt64(frameRate) + 999_999) / 1_000_000
        window = Int(min(max(count, 2), UInt64(frameLimit())))
    }

    mutating func windowWithoutTransport() {
        let cappedPeak = min(peakDepthUs(), admissionAgeUs())
        let raw = acknowledged != 0 ? Int(min(max((Double(cappedPeak) * Double(frameRate) / 1_000_000.0).rounded(.up) + 2.0, 2.0), Double(frameLimit()))) : 1
        // Slow-start the frame window after a slow initial IDR (>= 250 ms) until 4 frames are acked (2 frames
        // while measuring the first backlogged inter-ACK rate) so a single slow keyframe cannot blast a burst.
        window = (acknowledged < 4 && peakDepthUs() >= Self.pauseAgeUs) ? min(raw, acknowledged <= 2 ? 2 : 3) : raw
    }

    mutating func updateWindow() { transportAvailable ? windowWithTransport() : windowWithoutTransport() }

    mutating func bitrateWithTransport(_ now: UInt64) {
        expireDelivery(now)
        let elapsed = now - min(now, lastTransportUpdateUs)
        lastTransportUpdateUs = now
        let probe = transport.appLimited || deliveryRateBps == 0
            ? Self.headroomBitrate(targetBitrate, maxBitrate, elapsed, senderQueueUs(), frameIntervalUs(), oldestAge(now), transportAgeLimitUs())
            : 0
        if deliveryRateBps != 0 {
            let desired = min(max(Double(deliveryRateBps) * 0.85, Double(minBitrate)), Double(maxBitrate))
            if !transport.appLimited || desired > Double(targetBitrate) {
                let weight = 1.0 - exp(-Double(elapsed) / Double(Self.bitrateSmoothingUs))
                targetBitrate = min(max(UInt64((Double(targetBitrate) + (desired - Double(targetBitrate)) * weight).rounded()), minBitrate), maxBitrate)
            }
        }
        targetBitrate = max(targetBitrate, probe)
    }

    mutating func bitrateWithoutTransport(_ now: UInt64) {
        if !frames.isEmpty {
            waiting.push(now, oldestAge(now), Self.baseWindowUs)
            depth.forget(now, standingWindowUs())
            network.forget(now, standingWindowUs())
        }
        let busy = sampleStartUs != 0 && sampleAcks >= 8 && sampleBytes >= 65_536
        let interval = sampleStartUs != 0 ? now - min(now, sampleStartUs) : 0
        if busy && interval >= 500_000 { goodputBps = Double(sampleBytes) * 8_000_000.0 / Double(interval) }
        let probeInterval = probeStartUs != 0 ? now - min(now, probeStartUs) : 0
        let state = networkPressure(now)
        let wireClean = state == .clear && standingNetworkQueueUs(now) == 0
            && wireQueueUs() <= Self.fastProbeMaxWireQueueUs
            && wireSpreadUs(now) <= Self.fastProbeMaxWireSpreadUs
        if !wireClean { cleanProbes = 0 }
        // Clear stale squeeze delivery estimate once the wire is genuinely clear or idle for >= 2 s (S5).
        if ackedDeliveryBps > 0 && (wireClean || (frames.isEmpty && now &- lastDeliveryUpdateUs >= 2_000_000)) {
            ackedDeliveryBps = 0
            lastFrameOverload = false
            deliverySpanStartUs = 0; deliverySpanFirstSentUs = 0
            deliverySpanBytes = 0; deliverySpanFrames = 0; deliverySpanStretched = 0; deliverySpanSlowAcks = 0
            deliverySpanDrops = 0; deliverySpanFlowLimited = false
        }
        // Wire-clean gating (queue <= 15 ms, 1 s spread <= 25 ms) guards fast probing before congestion.
        // Once congestion has occurred (`sawCongestion`), fast probing ONLY recovers back to `provenBitrate`
        // (highest clean carried rate before congestion, after 1 wire-clean slow probe, with a 1 s cooldown below
        // half) and clamps strictly there; permanent thin links (`provenBitrate == 0`) and probing above
        // `provenBitrate` stay strictly on conservative +10%/s.
        let recoveringToProven = wireClean && sawCongestion && provenBitrate > targetBitrate
        let deepRecovery = recoveringToProven && targetBitrate < provenBitrate / 2
        let cooldownUs: UInt64 = deepRecovery ? Self.fastProbeDeepRecoveryCooldownUs : 2_000_000
        let decCooldownOk = !sawCongestion || now &- lastDecreaseUs >= cooldownUs
        let fastAllowed = wireClean && (!sawCongestion || (recoveringToProven && cleanProbes >= 1))
        let probeRateBps = probeInterval > 0 ? Double(probeBytes) * 8_000_000.0 / Double(probeInterval) : 0
        // Continuously record honest carried bitrate on a clean uncongested wire so a sudden squeeze
        // does not lose link memory (e.g., if congestion hits before the next probe step).
        if wireClean && !sawCongestion {
            if busy && interval >= 500_000 {
                provenBitrate = max(provenBitrate, min(targetBitrate, UInt64(max(0, goodputBps))))
            }
            if probeAcks >= 2 && probeBytes >= 65_536 && probeInterval >= Self.fastProbeIntervalUs {
                provenBitrate = max(provenBitrate, min(targetBitrate, UInt64(max(0, probeRateBps))))
            }
        }
        // When low-latency rate control is actively dropping frames (`probeDrops`), either 2 acked frames or
        // 1 substantial (>=16 KB) acked frame after >=4 drops proves starvation even below 1 fps after a squeeze
        // (never true on app-limited streams where `probeDrops == 0`).
        let starved = probeDrops >= 4 && probeAcks >= 1 && probeBytes >= 16_384
        let demandFast = probeStartUs != 0
            && ((probeAcks >= 4 && probeBytes >= 16_384 && probeRateBps >= Double(targetBitrate) * 0.5)
                || (probeDrops > 0 && probeAcks >= 2) || starved)
        let demandSlow = probeStartUs != 0
            && ((probeAcks >= 8 && probeBytes >= 65_536) || (probeDrops > 0 && probeAcks >= 2) || starved)

        let baseCapUs = min(baseDepthUs(), 1_000_000)
        let oldestSentAgeUs: UInt64 = frames.first.flatMap { $0.sent ? now - min(now, $0.sentUs) : nil } ?? 0
        let queueCongested = frames.count >= 2 && UInt64(bytes) >= min(targetBitrate / 80, 65_536) && state >= .congested
        let deliveryCongested = ackedDeliveryBps > 0 && ackedDeliveryBps < Double(targetBitrate) * 0.80
            && (state >= .building || wireQueueUs() >= 50_000 || lastFrameOverload
                || (!frames.isEmpty && oldestAge(now) >= baseCapUs + pauseQueueUs() / 2))
        // Require at least one acknowledged frame, exactly 1 frame in flight (multi-frame queues belong to
        // queueCongested with viewer-wait subtraction), and sentUs age above max(base+pauseQueue, base+viewerHoldLimit+250ms)
        // so LAN jitter blips, normal viewer holds, slow initial IDRs, and high-RTT fast links never trip it (M2/M5/M7).
        let singleFrameOverload = acknowledged > 0 && frames.count == 1 && bytes >= 65_536
            && oldestSentAgeUs >= max(baseCapUs + pauseQueueUs(), baseCapUs + Self.viewerHoldLimitUs + 250_000)

        if (queueCongested || deliveryCongested || singleFrameOverload) && (lastDecreaseUs == 0 || now &- lastDecreaseUs >= 500_000) {
            var next = targetBitrate * 3 / 4
            if busy && interval >= 500_000 { next = min(next, UInt64(goodputBps * 0.9)) }
            if ackedDeliveryBps > 0 && (deliveryCongested || state >= .congested) {
                next = min(next, UInt64(ackedDeliveryBps * 0.85))
            }
            targetBitrate = max(minBitrate, next); lastDecreaseUs = now
            lastIncreaseUs = now
            sawCongestion = true
            cleanProbes = 0
            lastFrameOverload = false
            probeStartUs = 0; probeBytes = 0; probeAcks = 0; probeDrops = 0
        } else if fastAllowed && demandFast && probeInterval >= Self.fastProbeIntervalUs
            && (lastIncreaseUs == 0 || now &- lastIncreaseUs >= Self.fastProbeIntervalUs) && decCooldownOk {
            // Before congestion, record actual clean carried rate as proven; during post-squeeze recovery, clamp strictly at provenBitrate.
            let carried = min(targetBitrate, UInt64(max(0, probeRateBps)))
            if !sawCongestion {
                provenBitrate = max(provenBitrate, carried)
            }
            let cap = sawCongestion ? min(maxBitrate, provenBitrate) : maxBitrate
            let step = deepRecovery ? (targetBitrate * 3) / 5 : targetBitrate / 4
            targetBitrate = min(cap, targetBitrate + step)
            lastIncreaseUs = now
            probeStartUs = 0; probeBytes = 0; probeAcks = 0; probeDrops = 0
        } else if demandSlow && probeInterval >= 1_000_000 && state == .clear
            && (lastIncreaseUs == 0 || now &- lastIncreaseUs >= 1_000_000) && decCooldownOk {
            // Conservative +10%/s probe after congestion (above provenBitrate or on thin links) or when wire spread is high.
            if wireClean && !sawCongestion && probeRateBps >= Double(targetBitrate) * 0.5 {
                provenBitrate = max(provenBitrate, min(targetBitrate, UInt64(max(0, probeRateBps))))
            }
            targetBitrate = min(maxBitrate, targetBitrate + targetBitrate / 10)
            lastIncreaseUs = now
            if wireClean { cleanProbes += 1 }
            probeStartUs = 0; probeBytes = 0; probeAcks = 0; probeDrops = 0
        } else if probeInterval >= (probeDrops > 0 ? 2_000_000 : 1_000_000) {
            probeStartUs = 0; probeBytes = 0; probeAcks = 0; probeDrops = 0
        }
        if interval >= 1_000_000 { sampleStartUs = now; sampleBytes = 0; sampleAcks = 0 }
    }

    public mutating func update(_ now: UInt64) {
        updateWindow()
        transportAvailable ? bitrateWithTransport(now) : bitrateWithoutTransport(now)
    }
}
