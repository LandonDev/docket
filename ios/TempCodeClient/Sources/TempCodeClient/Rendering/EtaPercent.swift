import Foundation
import TempCodeContract

/// How far through its run a thread is, or a batch through its work, as a
/// whole percent (src/shared/etaPercent.ts `percentOf`, function for
/// function; docs/agents/etas.md "The percent"): the work behind it over
/// that and what the estimator expects is left, on the worked clock the
/// times are made on. The host sends what it is made of (`ThreadEta.Progress`)
/// and every reader says it with this one rule, so it counts on between
/// pushes: `rate` clocks run from `asOf`, the instant of the time it rides
/// with.
///
/// Never 100: a thread is done when it is done, and until then the most is
/// 99. Never under `floor`: a percent falls only when the host told a move
/// of the time, and holds where it stood until the work catches up.
public enum EtaPercent {
    /// The most a percent says before the work is done.
    public static let most = 99

    public static func percent(worked: Int, total: Int, rate: Int, floor: Int?, asOf: Int, now: Int) -> Int {
        let behind = worked + rate * max(now - asOf, 0)
        // Work counted back below zero is no work: the whole number under it, as the desktop's floor gives.
        let raw = total > 0 ? Int((Double(100 * behind) / Double(total)).rounded(.down)) : 0
        return min(max(raw, floor ?? 0, 0), most)
    }

    /// A thread's percent from its time; nil where the host sent none.
    public static func of(_ eta: ThreadEta?, now: Int) -> Int? {
        guard let eta, let p = eta.progress else { return nil }
        return percent(worked: p.worked, total: p.total, rate: p.rate, floor: p.floor, asOf: eta.asOf, now: now)
    }

    /// The percent as it is written: "62%".
    public static func words(_ percent: Int) -> String { "\(percent)%" }
}
