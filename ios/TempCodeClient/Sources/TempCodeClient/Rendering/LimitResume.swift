import Foundation
import TempCodeContract

/// Threads keep themselves alive (docs/agents/provider-traffic.md "Threads
/// resume by themselves"): the rules of the host's own resume after a usage
/// limit or a turn the provider cut, as pure functions. The desktop's
/// src/shared/limitResume.ts word for word, so the phone says a stop the way
/// the rail and the board do. The host alone resumes; the phone reads.
public enum LimitResume {
    /// Host resumes a root's tree may get in one night.
    public static let cap = 3
    /// "A night": the stretch the cap counts over, a rolling twelve hours whatever the clock says.
    public static let nightHours = 12
    public static let nightMs = nightHours * 60 * 60_000
    /// A stop older than this is never resumed by the host: nobody expects a thread to wake days later. The one
    /// exception is a limit stop that knows its reset (`staleAt`).
    public static let staleMs = 24 * 60 * 60_000
    /// The furthest reset, counted from the stop, a limit stop waits for: a weekly window and a day. One further off is no better than unknown.
    public static let longestMs = 8 * 24 * 60 * 60_000
    /// How long past a known reset the host keeps looking for room before it gives the stop up: a night.
    public static let resetMarginMs = nightMs
    /// How long after a stop the host first looks at it, by the resumes its tree has had tonight.
    public static let backoffMs = [30_000, 120_000, 600_000]
    /// The model a Fable thread goes on as when Fable runs out.
    public static let fableFallbackModel = "claude-opus-5-5"

    /// A model the fallback applies to.
    public static func isFableModel(provider: ProviderId, model: String?) -> Bool {
        provider == .claude && (model ?? "").hasPrefix("claude-fable-")
    }

    /// `limit`: a usage window is spent, and the thread goes on when the model has room again.
    /// `cut`: the provider cut the turn (overloaded, a per-minute limit, a dropped stream, a dead harness), and asking again is the fix.
    public enum StopWhy: String, Sendable, Hashable {
        case limit, cut
    }

    /// Which resume a failure is owed, or nil: a failure asking again would not change.
    public static func stopWhy(_ failure: Failure?) -> StopWhy? {
        guard let failure else { return nil }
        switch failure.kind {
        case .quota:
            return .limit
        case .rateLimited:
            guard let window = failure.limit?.window else { return .cut }
            return window == .limitBucket(.transient) ? .cut : .limit
        case .network, .harnessCrashed:
            return .cut
        default:
            return nil
        }
    }

    /// One stopped thread, as the rule reads it.
    public struct StopView: Sendable, Hashable {
        public var why: StopWhy
        public var stoppedAt: Int
        /// Host resumes the thread's tree has had inside the night.
        public var made: Int
        /// The failure still shows: nothing has cleared it (a continue, a message, the turn going on).
        public var failed: Bool
        /// Between turns, with no switch of account in flight: a continue would land.
        public var atRest: Bool
        public var archived: Bool
        public var paused: Bool
        /// Whether the thread's model has room now, on its own account or another; nil when the host cannot say.
        public var room: Bool?
        /// A Fable thread on a computer whose fallback switch is on, while Opus 5.5 has room.
        public var fallback: Bool
        /// When the account's cooldown lifts, when the gateway knows one.
        public var liftsAt: Int?
        /// A limit stop: when the thread's model has room again by the host's picture (the failure's `limit.resetsAt`); nil when no host can say.
        public var resetsAt: Int?
        /// The computer's switch (`limits.resume`).
        public var enabled: Bool

        public init(why: StopWhy, stoppedAt: Int, made: Int, failed: Bool, atRest: Bool, archived: Bool, paused: Bool, room: Bool?, fallback: Bool, liftsAt: Int?, resetsAt: Int? = nil, enabled: Bool) {
            self.why = why
            self.stoppedAt = stoppedAt
            self.made = made
            self.failed = failed
            self.atRest = atRest
            self.archived = archived
            self.paused = paused
            self.room = room
            self.fallback = fallback
            self.liftsAt = liftsAt
            self.resetsAt = resetsAt
            self.enabled = enabled
        }
    }

    public enum GaveUp: String, Sendable, Hashable {
        case cap, stale
    }

    public enum Decision: Sendable, Hashable {
        /// The thread moved on, or is gone: forget the stop.
        case drop
        /// The computer's switch is off: the stop stays on the books and the host owes it nothing.
        case off
        /// Not yet: `until` when a clock decides it, nil when something else must change first (room, a pause).
        case wait(until: Int?)
        /// `fallback`: as Opus 5.5, since Fable has no room.
        case resume(fallback: Bool)
        /// The host resumes it no more; it waits for the person.
        case giveUp(GaveUp)
    }

    /// When the host gives a stop up. A day after it, as ever; but a limit stop that knows its reset waits to that
    /// reset and a night past it, however many days that is. A reset further from the stop than the longest wait is
    /// none: no old thread wakes by surprise. The stop's stamp carries this time (`Failure.resume.until`), so the
    /// strip promises "resume then" only of a reset inside it.
    public static func staleAt(why: StopWhy, stoppedAt: Int, resetsAt: Int?) -> Int {
        let day = stoppedAt + staleMs
        guard why == .limit, let reset = resetsAt, reset <= stoppedAt + longestMs else { return day }
        return max(day, reset + resetMarginMs)
    }

    /// What the host does about one stop now. A limit's first resume waits
    /// for room alone (room appearing is the change); a cut turn, and every
    /// later resume of the night, also waits out a clock that grows with each
    /// try. A Fable thread with no room goes on as Opus 5.5 where that switch
    /// is on, whatever the resume switch says.
    public static func decide(_ v: StopView, now: Int, waits: [Int] = backoffMs) -> Decision {
        if v.archived || !v.failed { return .drop }
        let fallback = v.why == .limit && v.room != true && v.fallback
        if !v.enabled && !fallback { return .off }
        if v.paused || !v.atRest { return .wait(until: nil) }
        if now > staleAt(why: v.why, stoppedAt: v.stoppedAt, resetsAt: v.resetsAt) { return .giveUp(.stale) }
        if v.made >= cap { return .giveUp(.cap) }
        let backoff = v.why == .limit && v.made == 0 ? 0 : waits[min(v.made, waits.count - 1)]
        let due = max(v.stoppedAt + backoff, v.why == .cut ? (v.liftsAt ?? 0) : 0)
        if now < due { return .wait(until: due) }
        if v.why == .limit && v.room != true && !fallback { return .wait(until: nil) }
        return .resume(fallback: fallback)
    }

    /// Whether the cap leaves room for one more host resume of a tree.
    public static func underCap(_ made: Int) -> Bool { made < cap }

    /// The words a limit window goes by in a line he reads: "Fable", "5-hour", "weekly"; a Codex model's own bucket
    /// by the model's name ("GPT-6.3 Astra").
    public static func limitName(_ window: LimitWindow?) -> String {
        switch window {
        case nil: "usage"
        case .limitModel(let model): CodexBuckets.limitModelName(model.model)
        case .limitBucket(.fiveHours): "5-hour"
        case .limitBucket(.weekly): "weekly"
        case .limitBucket(.credits): "credits"
        default: "per-minute"
        }
    }

    /// The settings row's one line under its name.
    public static let capWords = "Up to \(cap) times in \(nightHours) hours"

    /// The notice row for one host resume: "Resumed after a usage limit, 2 of 3 in 12 hours". A Fable thread that
    /// went on as Opus 5.5 says so in the same line. One line, no period, as every notice reads.
    public static func resumedWords(_ why: StopWhy?, fallback: Bool = false, made: Int) -> String {
        let after = fallback ? "on Opus 5.5 after Fable ran out" : why == .cut ? "after a dropped turn" : "after a usage limit"
        return "Resumed \(after), \(made) of \(cap) in \(nightHours) hours"
    }

    /// The notice row when the host stops resuming a thread.
    public static func gaveUpWords(_ why: GaveUp, made: Int) -> String {
        why == .cap
            ? "Stopped again after \(made) \(made == 1 ? "resume" : "resumes") in \(nightHours) hours, waiting for you"
            : "Stopped more than a day ago, waiting for you"
    }

    /// A thread as the limit rules read it: what the strip and the board need of a `SessionMeta`.
    public struct Stopped: Sendable, Hashable {
        public var id: String
        public var provider: ProviderId
        public var archived: Bool
        public var failure: Failure?
        public var canContinue: Bool?
        public var parentId: String?
        /// Its tree is paused, as its root last published it: counted on its line, and no press's target.
        public var treeHasPaused: Bool

        public init(id: String, provider: ProviderId, archived: Bool = false, failure: Failure? = nil, canContinue: Bool? = nil, parentId: String? = nil, treeHasPaused: Bool = false) {
            self.id = id
            self.provider = provider
            self.archived = archived
            self.failure = failure
            self.canContinue = canContinue
            self.parentId = parentId
            self.treeHasPaused = treeHasPaused
        }

        /// The thread's own copy of its tree's pause; `rootPaused` reads its root's when the root is loaded.
        public init(_ meta: SessionMeta) {
            self.init(id: meta.id, provider: meta.provider, archived: meta.archived, failure: meta.failure, canContinue: meta.canContinue, parentId: meta.parentId, treeHasPaused: meta.treeHasPaused == true)
        }
    }

    /// Whether a thread's tree is paused, read from its ROOT's own meta as its host last pushed it; the thread's own
    /// copy only when the root is not among `byId` (a push of the root alone moves it).
    public static func rootPaused(_ meta: SessionMeta, in byId: [String: SessionMeta]) -> Bool {
        rootPaused(meta) { byId[$0] }
    }

    /// The same, reading each parent through `lookup` (a client's own sessions).
    public static func rootPaused(_ meta: SessionMeta, lookup: (String) -> SessionMeta?) -> Bool {
        var root = meta
        var steps = 0
        while let parent = root.parentId, let up = lookup(parent), steps < 64 {
            root = up
            steps += 1
        }
        return (root.treeHasPaused ?? meta.treeHasPaused) == true
    }

    /// Threads stopped on one limit, for a line like "Fable is out until 3:10 PM, 3 threads stopped on it".
    public struct StopGroup: Sendable, Hashable {
        public var provider: ProviderId
        /// What is out: "Fable", "5-hour", "weekly", "credits".
        public var name: String
        /// When the first of them has room again; nil when no host can say.
        public var resetsAt: Int?
        public var accounts: [String]
        public var sessionIds: [String]
    }

    /// Every thread stopped on a usage limit, grouped by what is out, most threads first.
    /// The board, the limits strip and the timeline read stops through this.
    public static func stops(_ sessions: [Stopped]) -> [StopGroup] {
        var order: [String] = []
        var groups: [String: StopGroup] = [:]
        for s in sessions {
            guard !s.archived, let failure = s.failure, let limit = failure.limit, stopWhy(failure) == .limit else { continue }
            let name = limitName(limit.window)
            let key = "\(s.provider.rawValue)\n\(name)"
            if groups[key] == nil {
                groups[key] = StopGroup(provider: s.provider, name: name, resetsAt: nil, accounts: [], sessionIds: [])
                order.append(key)
            }
            groups[key]?.sessionIds.append(s.id)
            if let account = failure.account, !account.isEmpty, groups[key]?.accounts.contains(account) == false { groups[key]?.accounts.append(account) }
            if let at = limit.resetsAt.map({ Int($0) }), groups[key]?.resetsAt.map({ at < $0 }) ?? true { groups[key]?.resetsAt = at }
        }
        // Most threads first, then by name; two that tie keep the order their first thread came in.
        return order.enumerated().compactMap { index, key in groups[key].map { (index, $0) } }
            .sorted { a, b in
                if a.1.sessionIds.count != b.1.sessionIds.count { return a.1.sessionIds.count > b.1.sessionIds.count }
                let names = a.1.name.compare(b.1.name, options: [.caseInsensitive])
                return names == .orderedSame ? a.0 < b.0 : names == .orderedAscending
            }
            .map(\.1)
    }

    /// What is out, as a sentence's subject: a model's cap goes by the model's name ("Fable"), a window by its
    /// usage ("5-hour usage", "Weekly usage"): it is the usage that runs out, and "Fable is out" means out of Fable.
    public static func limitSubject(_ name: String) -> String {
        if name == "usage" { return "Usage" }
        if name == "credits" { return "Credits" }
        return ["5-hour", "weekly", "per-minute"].contains(name) ? "\(name.prefix(1).uppercased())\(name.dropFirst()) usage" : name
    }

    /// "Fable is out", "Credits are out".
    public static func limitOutWords(_ name: String) -> String {
        "\(limitSubject(name)) \(name == "credits" ? "are" : "is") out"
    }

    /// "Fable is out until 3:10 PM, 3 threads stopped on it"; `clock` prints the time in the reader's zone, and a reset already past is left out.
    public static func stopWords(_ group: StopGroup, clock: (Int) -> String, now: Int) -> String {
        let n = group.sessionIds.count
        let until = group.resetsAt.flatMap { $0 > now ? " until \(clock($0))" : nil } ?? ""
        return "\(limitOutWords(group.name))\(until), \(n) \(n == 1 ? "thread" : "threads") stopped on it"
    }
}
