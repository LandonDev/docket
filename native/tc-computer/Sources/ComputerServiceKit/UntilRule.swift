import ComputerProtocol

/// §7.1: a `wait` with `until`. Where the smart wait ends when the window goes quiet, this one ends the moment its thing
/// happens: any change, a new title or tab address, a new window of the app, or `named` showing or gone. The runner
/// (ComputerService `UntilWait`) looks every tick and feeds what it read; a field left nil was not read this look.
/// Pure, so each condition and the time limit are tested without an app.
public struct UntilRule: Sendable {
    /// What the step saw at its start: change, title and window are judged against it.
    public struct Baseline: Sendable, Equatable {
        public var signature: UInt64
        public var title: String?
        public var address: String?
        public var windows: Set<Int>

        public init(signature: UInt64, title: String?, address: String?, windows: Set<Int>) {
            self.signature = signature
            self.title = title
            self.address = address
            self.windows = windows
        }
    }

    /// One look, at `at` ms from the step's start.
    public struct Sample: Sendable, Equatable {
        public var at: Int
        /// the last AX notification after the start, ms from it
        public var axLastChange: Int?
        /// the last counted pixel change after the start, ms from it
        public var pixelLastChange: Int?
        public var signature: UInt64?
        public var title: String?
        public var address: String?
        public var windows: [Int]?
        /// `named` shows in the window, read this look
        public var present: Bool?
        /// the target window closed, or the app quit
        public var gone: Bool

        public init(at: Int, axLastChange: Int? = nil, pixelLastChange: Int? = nil, signature: UInt64? = nil, title: String? = nil,
                    address: String? = nil, windows: [Int]? = nil, present: Bool? = nil, gone: Bool = false) {
            self.at = at
            self.axLastChange = axLastChange
            self.pixelLastChange = pixelLastChange
            self.signature = signature
            self.title = title
            self.address = address
            self.windows = windows
            self.present = present
            self.gone = gone
        }
    }

    public enum Verdict: Sendable, Equatable {
        case waiting
        /// it happened; `opened` is the new window's id for `window`
        case met(at: Int, opened: Int?)
        /// the time ran out with it not there
        case timedOut(at: Int)
        /// the window or app went, and what it waits for can no longer show there
        case lost(at: Int)
    }

    /// the signature, the title and the windows are read about this often; the tab's address less often (a tab scan)
    public static let lookEveryMs = 100
    public static let addressEveryMs = 500
    public static let windowsEveryMs = 250
    /// names are a walk of the window: read at once, then after a change at most this often, and this often regardless
    public static let namesAfterChangeMs = 250
    public static let namesIdleMs = 1_000

    public let until: ComputerAction.Until
    public let maxMs: Int
    public let baseline: Baseline
    private var namesAt: Int?
    /// a change was heard since the names were last read
    private var heard = true
    private var lastSignature: UInt64

    public init(until: ComputerAction.Until, maxMs: Int, baseline: Baseline) {
        self.until = until
        self.maxMs = maxMs
        self.baseline = baseline
        self.lastSignature = baseline.signature
    }

    /// The conditions this build knows; an unknown one is refused before it runs.
    public static func known(_ until: ComputerAction.Until) -> Bool {
        if case .unknown = until { return false }
        return true
    }

    /// Whether this look should read the names: only `shown` and `gone` read them.
    public func wantsNames(at: Int) -> Bool {
        guard until == .shown || until == .gone else { return false }
        guard let last = namesAt else { return true }
        return at - last >= Self.namesIdleMs || (heard && at - last >= Self.namesAfterChangeMs)
    }

    public mutating func take(_ s: Sample) -> Verdict {
        let changed = (s.axLastChange.map { $0 > (namesAt ?? -1) } ?? false) || (s.pixelLastChange.map { $0 > (namesAt ?? -1) } ?? false)
            || (s.signature.map { $0 != lastSignature } ?? false)
        if changed { heard = true }
        if let sig = s.signature { lastSignature = sig }
        if s.present != nil {
            namesAt = s.at
            heard = false
        }
        if s.gone { return until == .change || until == .gone ? .met(at: s.at, opened: nil) : .lost(at: s.at) }
        switch until {
        case .change:
            if s.axLastChange != nil || s.pixelLastChange != nil || (s.signature.map { $0 != baseline.signature } ?? false) { return .met(at: s.at, opened: nil) }
        case .title:
            if let title = s.title, title != baseline.title { return .met(at: s.at, opened: nil) }
            if let address = s.address, baseline.address != nil, address != baseline.address { return .met(at: s.at, opened: nil) }
        case .window:
            if let ids = s.windows, let new = ids.first(where: { !baseline.windows.contains($0) }) { return .met(at: s.at, opened: new) }
        case .shown:
            if s.present == true { return .met(at: s.at, opened: nil) }
        case .gone:
            if s.present == false { return .met(at: s.at, opened: nil) }
        case .unknown:
            return .lost(at: s.at)
        }
        return s.at >= maxMs ? .timedOut(at: s.at) : .waiting
    }

    /// The step's report: `met` when it happened, else `max` at the limit.
    public static func report(_ verdict: Verdict) -> WaitReport {
        switch verdict {
        case .met(let at, _): WaitReport(waitedMs: max(0, at), settled: false, busy: false, reason: .met)
        case .timedOut(let at), .lost(let at): WaitReport(waitedMs: max(0, at), settled: false, busy: false, reason: .max)
        case .waiting: WaitReport(waitedMs: 0, settled: false, busy: false, reason: .max)
        }
    }
}
