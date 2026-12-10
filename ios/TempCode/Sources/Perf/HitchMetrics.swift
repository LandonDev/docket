import Foundation
import MetricKit

/// iOS's own measure of the app, kept for the Diagnostics screen: MetricKit
/// delivers a day's metrics at most once a day, on a later launch, so the
/// newest scroll hitch ratio, hang histogram and hang diagnostics are
/// stored when they come and read back whenever the screen opens. The
/// subscriber only listens.
final class HitchMetrics: NSObject, MXMetricManagerSubscriber {
    static let shared = HitchMetrics()

    /// Milliseconds of hitch per second of scrolling, over the day that ended at `end`.
    nonisolated struct Stored: Codable, Equatable, Sendable {
        var msPerSecond: Double
        var end: Date
    }

    /// Hangs over the stretch that ended at `end`: how many, and the longest in milliseconds (from the
    /// histogram, the end of the longest bucket that held one).
    nonisolated struct Hangs: Codable, Equatable, Sendable {
        var count: Int
        var worstMs: Double
        var end: Date
    }

    nonisolated private static let key = "diagnostics.scrollHitch"
    nonisolated private static let hangsKey = "diagnostics.hangs"
    nonisolated private static let diagnosedKey = "diagnostics.hangDiagnostics"

    static var stored: Stored? { read(key) }
    /// The newest day's `MXAppResponsivenessMetric` hang histogram, summed.
    static var hangs: Hangs? { read(hangsKey) }
    /// The newest diagnostics payload's hangs, each of which MetricKit kept a call stack for.
    static var diagnosedHangs: Hangs? { read(diagnosedKey) }

    private static func read<T: Decodable>(_ key: String) -> T? {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }

    nonisolated private static func store(_ value: some Encodable, _ key: String) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        UserDefaults.standard.set(data, forKey: key)
    }

    func start() {
        MXMetricManager.shared.add(self)
    }

    nonisolated func didReceive(_ payloads: [MXMetricPayload]) {
        let newest = { (has: (MXMetricPayload) -> Bool) in payloads.filter(has).max { $0.timeStampEnd < $1.timeStampEnd } }
        if let payload = newest({ $0.animationMetrics != nil }), let ratio = payload.animationMetrics?.scrollHitchTimeRatio {
            Self.store(Stored(msPerSecond: ratio.value, end: payload.timeStampEnd), Self.key)
        }
        if let payload = newest({ $0.applicationResponsivenessMetrics != nil }),
           let histogram = payload.applicationResponsivenessMetrics?.histogrammedApplicationHangTime {
            Self.store(Self.hangs(histogram, end: payload.timeStampEnd), Self.hangsKey)
        }
    }

    nonisolated func didReceive(_ payloads: [MXDiagnosticPayload]) {
        guard let newest = payloads.max(by: { $0.timeStampEnd < $1.timeStampEnd }) else { return }
        let hangs = newest.hangDiagnostics ?? []
        let worst = hangs.map { $0.hangDuration.converted(to: .milliseconds).value }.max() ?? 0
        Self.store(Hangs(count: hangs.count, worstMs: worst, end: newest.timeStampEnd), Self.diagnosedKey)
    }

    nonisolated private static func hangs(_ histogram: MXHistogram<UnitDuration>, end: Date) -> Hangs {
        var count = 0
        var worst = 0.0
        for case let bucket as MXHistogramBucket<UnitDuration> in histogram.bucketEnumerator.allObjects where bucket.bucketCount > 0 {
            count += bucket.bucketCount
            worst = max(worst, bucket.bucketEnd.converted(to: .milliseconds).value)
        }
        return Hangs(count: count, worstMs: worst, end: end)
    }
}
