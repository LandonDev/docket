import Foundation
import TempCodeContract

// The Masters page (docs/agents/master-threads.md "The Masters page",
// docs/IOS-DESIGN.md "Masters"): every live master on every host in one
// short list. The desktop's src/shared/mastersRules.ts and
// src/shared/mastersPage.ts, word for word: the brief as the phone holds it,
// whether a master is at work, what only he can do for it, which masters are
// listed, in what order, what a row says, and a sub-master under its master.
// Pure over the wire's `MasterBrief`.

/// One master as this phone holds it: its host's brief, and the failures he
/// has seen on this device (`stepToken`, `turnToken`), so one he has seen
/// does not call him again when other news makes the master unread.
public struct HeldMaster: Hashable, Sendable {
    public var brief: MasterBrief
    public var seen: Seen

    public struct Seen: Hashable, Sendable {
        public var step: String?
        public var turn: String?

        public init(step: String? = nil, turn: String? = nil) {
            self.step = step
            self.turn = turn
        }
    }

    /// What he cleared by hand of its needs.
    public var cleared: Cleared

    /// What he put away without doing it (`SessionMeta.clearedNeed`), as a reader that holds the threads' records says
    /// it (mastersRules.ts `ClearedOfMaster`): the master's own question, its own failed turn, and each batch thread
    /// whose question is, as `<host>:<id>`. A raised item needs no record: clearing it drops it from the batch.
    public struct Cleared: Hashable, Sendable {
        public var ask = false
        public var failure = false
        public var threads: Set<String> = []

        public init(ask: Bool = false, failure: Bool = false, threads: Set<String> = []) {
            self.ask = ask
            self.failure = failure
            self.threads = threads
        }
    }

    public init(_ brief: MasterBrief, seen: Seen = Seen(), cleared: Cleared = Cleared()) {
        self.brief = brief
        self.seen = seen
        self.cleared = cleared
    }

    public var id: String { brief.id }
}

/// One host's masters, in the order the host listed them.
public struct HostMasters: Hashable, Sendable {
    public let hostId: String
    public let masters: [HeldMaster]

    public init(hostId: String, masters: [HeldMaster]) {
        self.hostId = hostId
        self.masters = masters
    }
}

public enum MastersPage {
    // MARK: the rules every reader of a brief shares (mastersRules.ts)

    /// The live statuses (session-lifecycle.ts `LIVE_STATUSES`).
    static let liveStatuses: Set<String> = ["starting", "running", "waiting", "watching"]

    /// A thread still out of its batch: a turn on, queued for one, or paused.
    public static func threadOut(_ status: String) -> Bool {
        liveStatuses.contains(status) || status == "queued" || status == "paused"
    }

    /// Is the master at work: its own turn is on or paused, a thread of its batch is still out, or a step of its
    /// batch's end runs (its harness may be gone while the tests run on).
    public static func masterLive(_ brief: MasterBrief) -> Bool {
        liveStatuses.contains(brief.status) || brief.status == "paused" || brief.threads.contains { threadOut($0.status) } || brief.runningStep != nil
    }

    /// A batch thread at work: a turn on, watching, or queued for a turn. A waiting one is Needs you, a paused one is
    /// his pause, a failed or stopped one is what the board says.
    public static func threadAtWork(_ status: String) -> Bool {
        threadWorking(status) || status == "queued"
    }

    /// A thread working now: a turn starting or on, or watching. Narrower than `threadAtWork`: a queued thread keeps
    /// its master Running, and no count of working threads holds it.
    public static func threadWorking(_ status: String) -> Bool {
        status == "starting" || status == "running" || status == "watching"
    }

    /// The briefs whose master is `masterId`, on any host: a sub-master's batch is its master's work too.
    public typealias Subs = (_ masterId: String) -> [MasterBrief]

    /// `batchAtWork`'s `subs` over every brief held.
    public static func subsOf(_ briefs: [MasterBrief]) -> Subs {
        let by = Dictionary(grouping: briefs.filter { $0.parent?.isEmpty == false }) { $0.parent ?? "" }
        return { by[$0] ?? [] }
    }

    /// Is anything of this batch at work, at any depth: a thread of it (`threadAtWork`), a step of its end, or the
    /// batch of a sub-master in it.
    public static func batchAtWork(_ brief: MasterBrief, subs: Subs = { _ in [] }, depth: Int = 0) -> Bool {
        if brief.runningStep != nil || brief.threads.contains(where: { threadAtWork($0.status) }) { return true }
        guard depth <= 8 else { return false }
        return subs(brief.id).contains { batchAtWork($0, subs: subs, depth: depth + 1) }
    }

    /// The one rule for a master's shown state: one whose own turn is over (watching, or idle) counts as running
    /// while its batch is at work, and falls back the moment the last thread of it is done.
    public static func masterRunning(_ status: String, _ brief: MasterBrief, subs: Subs = { _ in [] }) -> Bool {
        (status == "watching" || status == "idle") && batchAtWork(brief, subs: subs)
    }

    /// How many threads of a master's batch work now, each once, its sub-masters' at any depth: the count a row says.
    /// A sub-master's own row in the batch above it is a master, whose threads are the count, so it adds nothing.
    public static func workingCount(_ brief: MasterBrief, subs: Subs = { _ in [] }) -> Int {
        var seen: Set<String> = []
        func count(_ brief: MasterBrief, _ depth: Int) {
            let under = depth <= 8 ? subs(brief.id) : []
            let masters = Set(under.map(\.id))
            for thread in brief.threads where threadWorking(thread.status) && !masters.contains(thread.id) { seen.insert("\(thread.host):\(thread.id)") }
            for sub in under { count(sub, depth + 1) }
        }
        count(brief, 0)
        return seen.count
    }

    /// When a master's batch is expected done, for a row that follows it with no board open (the Masters page): the
    /// host's finish while the master is at work and its own turn has not failed. None otherwise: a batch at rest has no
    /// finish, and a failed master's would promise what it is not working toward.
    public static func finish(_ held: HeldMaster) -> Eta? {
        let brief = held.brief
        guard let eta = brief.eta, brief.failure == nil, masterLive(brief) else { return nil }
        return eta
    }

    /// Has the master news he has not seen: the host's read mark. A host with no mark never says he saw it.
    public static func unread(_ brief: MasterBrief) -> Bool {
        guard let readAt = brief.readAt else { return true }
        return brief.updatedAt > readAt
    }

    /// A failure's name for "he has seen this one": the step and when it failed; the failed turn's summary.
    public static func stepToken(_ brief: MasterBrief) -> String? {
        brief.failedStep.map { "\($0.name) \($0.at)" }
    }

    public static func turnToken(_ brief: MasterBrief) -> String? {
        guard let failure = brief.failure, !failure.cap else { return nil }
        return failure.summary + (failure.at.map { " \($0)" } ?? "")
    }

    public static func openNeeds(_ needs: [NeedsYou], now: Int) -> [NeedsYou] {
        needs.filter { $0.expiresAt.map { $0 > now } ?? true }
    }

    /// One thing only he can do for a master.
    public enum Need: Hashable, Sendable {
        /// what the master raised with `needs_you`
        case item(id: String, title: String, detail: String?, at: Int)
        /// the master's own question or approval
        case ask
        /// a thread of its batch that waits on his answer, on `host`
        case thread(id: String, host: String, title: String)
        /// its newest failed step, not yet seen
        case step(name: String, at: Int)
        /// its own failed turn, not yet seen
        case failure(summary: String)
    }

    /// Every thing only he can do for a master, in the order `needsHim` says them.
    public static func needsOf(_ held: HeldMaster, now: Int) -> [Need] {
        let brief = held.brief
        var needs: [Need] = openNeeds(brief.needs, now: now).map { .item(id: $0.id, title: $0.title, detail: $0.detail.flatMap { $0.isEmpty ? nil : $0 }, at: $0.at) }
        let cleared = held.cleared
        if brief.status == "waiting" || brief.asks == true, !cleared.ask { needs.append(.ask) }
        for thread in brief.threads where (thread.status == "waiting" || thread.asks == true) && !cleared.threads.contains("\(thread.host):\(thread.id)") { needs.append(.thread(id: thread.id, host: thread.host, title: thread.title)) }
        if let step = brief.failedStep, held.seen.step != stepToken(brief) { needs.append(.step(name: step.name, at: step.at)) }
        if let failure = brief.failure, !failure.cap, held.seen.turn != turnToken(brief), !cleared.failure { needs.append(.failure(summary: failure.summary)) }
        return needs
    }

    /// What a master's row says of the first of them, in one line; nil when it needs nothing.
    public static func why(_ held: HeldMaster, now: Int) -> String? {
        guard let first = needsOf(held, now: now).first else { return nil }
        let need = pageNeed("", held.id, first)
        return need.kind == .thread ? "\(need.title): \(needsAnswer)" : need.title
    }

    /// Does any master need him: Home's Masters mark, which carries no count. A sub-master's need is its master's row's too, so any is enough.
    public static func anyNeeds(_ hosts: [HostMasters], now: Int) -> Bool {
        hosts.contains { $0.masters.contains { !needsOf($0, now: now).isEmpty } }
    }

    /// Each host's whole word of its threads in other hosts' batches (`MasterBriefs.out`, mastersMenu.ts
    /// `reconcileThreads`), laid over the masters' threads: each one it names is out as it says; any other thread of
    /// that host a master elsewhere holds is not out, whatever the master's host last recorded (a link down hides the
    /// push that said so). A host's word never touches its own masters.
    public static func reconciled(_ hosts: [HostMasters], outs: [(hostId: String, out: [MasterBriefs.Out])]) -> [HostMasters] {
        guard !outs.isEmpty else { return hosts }
        return hosts.map { host in
            HostMasters(hostId: host.hostId, masters: host.masters.map { held in
                var threads = held.brief.threads
                for (from, out) in outs where from != host.hostId {
                    let mine = out.filter { $0.masterId == held.id }
                    guard !mine.isEmpty || threads.contains(where: { $0.host == from }) else { continue }
                    let named = Set(out.map(\.id))
                    let arrived = Set(mine.map(\.id))
                    threads = threads.filter { $0.host != from && !arrived.contains($0.id) }
                        + threads.filter { $0.host == from && !named.contains($0.id) }.map { .init(id: $0.id, title: $0.title, status: "done", host: from) }
                        + mine.map { .init(id: $0.id, title: $0.title, status: $0.status, host: from, asks: $0.asks) }
                }
                guard threads != held.brief.threads else { return held }
                var next = held
                next.brief = held.brief.with(threads: threads)
                return next
            })
        }
    }

    /// A master's state in the status vocabulary's word, for a row whose master wrote no status line. A watching one
    /// says what it waits on, never "Watching": the brief carries no busy line, so it reads as an older host's
    /// (`RunWords.olderWatchLine`), "Waiting on background work".
    static let statusWords: [String: String] = [
        "starting": "Working",
        "running": "Working",
        "watching": RunWords.olderWatchLine(nil),
        "paused": "Paused",
        "queued": "Queued",
        "stopped": "Stopped",
    ]

    /// What a master with no status line of its own says: its state's word, else that it waits on its batch.
    public static func stateWords(_ status: String) -> String {
        statusWords[status] ?? "Waiting on its batch"
    }

    /// What it says with a step of its batch's end running while its own turn is off: that step ("Tests running"), not
    /// "Stopped" over a batch at work; at rest over a batch at work, Working (`masterRunning`).
    static func restWords(_ brief: MasterBrief, subs: Subs) -> String {
        if let step = brief.runningStep, !liveStatuses.contains(brief.status) { return "\(BoardAccount.stepWord(step.name)) running" }
        return stateWords(masterRunning(brief.status, brief, subs: subs) ? "running" : brief.status)
    }

    /// What blocks a batch, in the batch's own words (batchWords.ts `blockedWords`): "Blocked: Icon set was stopped".
    public static func blockedWords(why: String, who: String?, host: String? = nil) -> String {
        let name = who?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return "Blocked: \(name.isEmpty ? "a thread" : name) \(MasterBoard.blockedReason(BatchBlocked.Why(rawValue: why), host: host))"
    }

    // MARK: the page (mastersPage.ts)

    /// How long a master whose batch finished stays listed while he has not looked at it since.
    public static let finishedStaysMs = 24 * 3_600_000
    /// A finished master's line, cut at a word.
    public static let landedLineMax = 96

    /// Where a row sits, top to bottom: something only he can do; a turn on, or a thread watching work of its own;
    /// listed but still (paused, queued); and a batch that finished since he last looked.
    public enum Tier: Int, Comparable, Sendable {
        case needs, working, quiet, finished

        public static func < (a: Tier, b: Tier) -> Bool { a.rawValue < b.rawValue }
    }

    /// One thing only he can do, as a line under its master.
    public struct PageNeed: Hashable, Sendable, Identifiable {
        public enum Kind: String, Sendable { case item, ask, thread, step, failure }
        public var id: String { key }
        public let key: String
        public let kind: Kind
        /// what he must do, or what waits on him
        public let title: String
        /// an item's second half, on the same line
        public let detail: String?
        /// the thread a press on the line opens: the master, or the batch thread that asks
        public let open: Target
        /// a failed step: Run again asks the master for this step
        public let step: String?

        public init(key: String, kind: Kind, title: String, detail: String? = nil, open: Target, step: String? = nil) {
            self.key = key
            self.kind = kind
            self.title = title
            self.detail = detail
            self.open = open
            self.step = step
        }
    }

    /// A thread on a host.
    public struct Target: Hashable, Sendable {
        public let hostId: String
        public let id: String

        public init(hostId: String, id: String) {
            self.hostId = hostId
            self.id = id
        }
    }

    /// A sub-master with something for him, under its master.
    public struct PageSub: Hashable, Sendable, Identifiable {
        public var id: String { "\(hostId):\(masterId)" }
        public let hostId: String
        public let masterId: String
        public let title: String
        public let needs: [PageNeed]

        public init(hostId: String, masterId: String, title: String, needs: [PageNeed]) {
            self.hostId = hostId
            self.masterId = masterId
            self.title = title
            self.needs = needs
        }
    }

    /// A row's lead, in the status vocabulary's states: needs him, a failure that shows, finished, at work, else how it stands still.
    public enum Mark: String, Sendable { case waiting, failed, done, working, paused, queued, stopped, idle }

    public struct PageRow: Hashable, Sendable, Identifiable {
        public var id: String { "\(hostId):\(masterId)" }
        public let hostId: String
        public let masterId: String
        public let title: String
        public let tier: Tier
        public let mark: Mark
        /// the line under the title: the master's status in its own words; a failure that shows; what landed; else its state's word
        public let line: String
        /// when the master wrote that status, or its batch finished; nil where the line carries no time
        public let at: Int?
        /// how many threads of its batch work now, its sub-masters' too (`workingCount`)
        public let working: Int
        /// when its batch is expected done, while the row's line is its own status or its state
        public let eta: Eta?
        public let needs: [PageNeed]
        public let subs: [PageSub]

        public init(hostId: String, masterId: String, title: String, tier: Tier, mark: Mark, line: String, at: Int?, working: Int = 0, eta: Eta? = nil, needs: [PageNeed] = [], subs: [PageSub] = []) {
            self.hostId = hostId
            self.masterId = masterId
            self.title = title
            self.tier = tier
            self.mark = mark
            self.line = line
            self.at = at
            self.working = working
            self.eta = eta
            self.needs = needs
            self.subs = subs
        }
    }

    static let turnOn: Set<String> = ["starting", "running"]

    /// Does anything of the master run now: its own turn, or a thread of its batch (a turn on, or watching work of its
    /// own), or a step of its batch's end. A master at rest counts a queued thread too: its batch is not done
    /// (`masterRunning`); a batch of paused threads leaves it still. One watching with no thread out watches work of its own (a build, a deploy, the batch's gate),
    /// unless the engine names a thread that blocks the batch: then it watches a batch that cannot go on.
    static func working(_ brief: MasterBrief, subs: Subs) -> Bool {
        if turnOn.contains(brief.status) || brief.runningStep != nil { return true }
        if brief.threads.contains(where: { threadWorking($0.status) }) { return true }
        if masterRunning(brief.status, brief, subs: subs) { return true }
        return brief.status == "watching" && brief.blocked == nil && !brief.threads.contains { threadOut($0.status) }
    }

    /// A master no longer at work whose batch the engine finished after he last looked at it (the host's read mark; a
    /// host with no mark never says he looked), for a day at most. A batch with landings that has not finished is not
    /// this: its master is listed while it works or needs him, and at rest it has nothing new to say.
    public static func finishedUnseen(_ brief: MasterBrief, now: Int) -> Bool {
        guard let at = brief.landed?.at, !masterLive(brief) else { return false }
        return (brief.readAt.map { $0 < at } ?? true) && now - at < finishedStaysMs
    }

    /// What landed, in one line: "Landed Settings sheet", "Landed Settings sheet and Pricing tiers", "Landed Settings
    /// sheet, Pricing tiers and 7 more"; with no thread left to name (a batch archived at its end), "Landed 6 threads".
    /// Nil when nothing landed.
    public static func landedLine(_ landed: MasterBrief.Landed) -> String? {
        let first = landed.titles.first
        let second = landed.titles.count > 1 ? landed.titles[1] : nil
        if landed.count == 0 { return nil }
        guard let first else { return "Landed \(landed.count) \(landed.count == 1 ? "thread" : "threads")" }
        let rest = landed.count - (second == nil ? 1 : 2)
        let more = rest > 0 ? " and \(rest) more" : ""
        let names = second.map { rest > 0 ? "\(first), \($0)\(more)" : "\(first) and \($0)" } ?? "\(first)\(more)"
        return fitLine("Landed \(names)", max: landedLineMax)
    }

    /// One line of at most `max` characters, cut at a word with an ellipsis when longer, never mid-word (fitLine.ts).
    public static func fitLine(_ text: String, max: Int) -> String {
        let line = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard line.count > max else { return line }
        let head = String(line.prefix(max - 1))
        let cut = head.lastIndex(of: " ").flatMap { $0 > head.startIndex ? String(head[..<$0]) : nil } ?? head
        let trailing: Set<Character> = [" ", ",", ";", ":", ".", "-"]
        return String(cut.reversed().drop { trailing.contains($0) || $0.isWhitespace }.reversed()) + "…"
    }

    /// A question that waits on him, in the status vocabulary's own word for it.
    static let needsAnswer = "Needs your answer"

    static func pageNeed(_ hostId: String, _ masterId: String, _ need: Need) -> PageNeed {
        let master = Target(hostId: hostId, id: masterId)
        switch need {
        case .item(let id, let title, let detail, _):
            return PageNeed(key: "item:\(id)", kind: .item, title: title, detail: detail, open: master)
        case .ask:
            return PageNeed(key: "ask", kind: .ask, title: needsAnswer, open: master)
        case .thread(let id, let host, let title):
            return PageNeed(key: "thread:\(host):\(id)", kind: .thread, title: title.isEmpty ? "Untitled" : title, detail: needsAnswer, open: Target(hostId: host, id: id))
        case .step(let name, _):
            // Said as a person reads the step ("Tests failed" for the stored "Gate"); Run again names it as stored.
            return PageNeed(key: "step:\(name)", kind: .step, title: "\(BoardAccount.stepWord(name)) failed", open: master, step: name)
        case .failure(let summary):
            return PageNeed(key: "failure", kind: .failure, title: summary, open: master)
        }
    }

    /// How a master that only stands still stands: paused, queued, stopped.
    static func stillMark(_ brief: MasterBrief) -> Mark {
        func has(_ status: String) -> Bool { brief.status == status || brief.threads.contains { $0.status == status } }
        return has("paused") ? .paused : has("queued") ? .queued : brief.status == "stopped" ? .stopped : .idle
    }

    /// Is the master listed for what it does or waits to do: at work by the menu bar item's rule, or queued for its own turn.
    static func live(_ brief: MasterBrief) -> Bool { masterLive(brief) || brief.status == "queued" }

    /// A batch nobody works on that cannot finish: its master is at rest and the engine names the thread that blocks
    /// its end. It answers "is anything stuck", so its master stays listed, standing still, and says what blocks it.
    /// It does not call him, and it leaves as a finished one does, once he has looked at the master or a day has
    /// passed since its last news.
    static func stuck(_ brief: MasterBrief, now: Int) -> Bool {
        brief.blocked != nil && !live(brief) && unread(brief) && now - brief.updatedAt < finishedStaysMs
    }

    /// A master's own tier, its sub-masters left out; nil when it is not listed for itself.
    static func tierOf(_ brief: MasterBrief, needs: [PageNeed], now: Int, subs: Subs) -> Tier? {
        if !needs.isEmpty { return .needs }
        if live(brief) { return working(brief, subs: subs) ? .working : .quiet }
        if stuck(brief, now: now) { return .quiet }
        return finishedUnseen(brief, now: now) ? .finished : nil
    }

    /// A blocked batch's lead: failed where its thread errored, the master's own standing where the thread is only paused, else stopped.
    static func blockedMark(_ why: String, _ brief: MasterBrief) -> Mark {
        why == "errored" || why == "failed" ? .failed : why == "paused" ? stillMark(brief) : .stopped
    }

    static func better(_ a: Tier?, _ b: Tier?) -> Tier? {
        guard let a else { return b }
        guard let b else { return a }
        return min(a, b)
    }

    static func byTitle(_ a: (title: String, id: String), _ b: (title: String, id: String)) -> Bool {
        switch a.title.compare(b.title, options: [.caseInsensitive, .diacriticInsensitive], locale: .current) {
        case .orderedAscending: true
        case .orderedDescending: false
        case .orderedSame: a.id < b.id
        }
    }

    private final class Node {
        let hostId: String
        let held: HeldMaster
        var needs: [PageNeed]
        var tier: Tier?

        init(hostId: String, held: HeldMaster, needs: [PageNeed]) {
            self.hostId = hostId
            self.held = held
            self.needs = needs
        }

        var brief: MasterBrief { held.brief }
    }

    /// The page's rows. A master is listed while it needs him or is at work (the menu bar item's rule), or while its
    /// batch finished with news he has not seen. A sub-master is no row of its own: its work counts as its master's,
    /// and it shows under that master only while it needs him. Sorted by need, then by title, so a row keeps its place
    /// between looks.
    public static func pageRows(_ hosts: [HostMasters], now: Int) -> [PageRow] {
        var nodes: [Node] = []
        for host in hosts {
            for held in host.masters { nodes.append(Node(hostId: host.hostId, held: held, needs: needsOf(held, now: now).map { pageNeed(host.hostId, held.id, $0) })) }
        }
        // A master that asks is a thread of the batch above it too: it is said once, as that master (a sub-master's
        // line, or its own row), never also as a thread of the batch it sits in, at any depth.
        let asking = Set(nodes.filter { !$0.needs.isEmpty }.map { "\($0.hostId):\($0.brief.id)" })
        // A sub-master's batch at work, at any depth, is its master's work too (`masterRunning`).
        let held = subsOf(nodes.map(\.brief))
        for node in nodes {
            node.needs.removeAll { $0.kind == .thread && asking.contains("\($0.open.hostId):\($0.open.id)") }
            node.tier = tierOf(node.brief, needs: node.needs, now: now, subs: held)
        }
        // A sub-master names its master by id alone; one on its own host is preferred, as a thread's is.
        func parentOf(_ node: Node) -> Node? {
            guard let id = node.brief.parent, id != node.brief.id else { return nil }
            return nodes.first { $0.brief.id == id && $0.hostId == node.hostId } ?? nodes.first { $0.brief.id == id }
        }
        func topOf(_ node: Node) -> Node {
            var chain = [node]
            var up = parentOf(node)
            while let next = up {
                // Masters that name each other in a ring have no top: the ring's first by id stands for it, the same from every start.
                if let at = chain.firstIndex(where: { $0 === next }) {
                    return chain[at...].reduce(chain[at]) { $0.brief.id <= $1.brief.id ? $0 : $1 }
                }
                chain.append(next)
                up = parentOf(next)
            }
            return chain[chain.count - 1]
        }
        let tops = nodes.map(topOf)
        var under: [ObjectIdentifier: [Node]] = [:]
        for (node, top) in zip(nodes, tops) where top !== node { under[ObjectIdentifier(top), default: []].append(node) }
        var rows: [PageRow] = []
        for (node, top) in zip(nodes, tops) where top === node {
            let subs = under[ObjectIdentifier(node)] ?? []
            // A sub-master that finished is its master's news, not his: only its needs and its work count above it.
            guard let tier = subs.reduce(node.tier, { better($0, $1.tier == .finished ? nil : $1.tier) }) else { continue }
            let brief = node.brief
            // A failure listed under the row is not said twice; one that only shows (a usage cap, or one he has seen) is the line.
            let failed = brief.failure.flatMap { failure in node.needs.contains { $0.kind == .failure } ? nil : failure.summary }
            let finished = tier == .finished ? brief.landed : nil
            let status = brief.line.flatMap { line in line.isEmpty || brief.lineAt == nil ? nil : line }
            // A finished batch says what landed; one that landed nothing says the master's own words only if it wrote
            // them after the finish (an older status beside the check would read as the batch's end), else that it finished.
            let landed = finished.map { finished in
                landedLine(finished) ?? (status.flatMap { status in (brief.lineAt ?? 0) >= (finished.at ?? 0) ? status : nil } ?? "Finished")
            }
            // Standing still with a thread that blocks its batch (at rest and stuck, or watching a batch that cannot go
            // on): the row says what blocks it, in the status's place.
            let blocked = tier == .quiet ? brief.blocked : nil
            let mark: Mark =
                tier == .needs ? .waiting
                : finished != nil ? .done
                : failed != nil ? .failed
                : blocked.map { blockedMark($0.why, brief) } ?? (tier == .working ? .working : stillMark(brief))
            rows.append(PageRow(
                hostId: node.hostId,
                masterId: brief.id,
                title: brief.title.isEmpty ? "Untitled" : brief.title,
                tier: tier,
                mark: mark,
                line: landed ?? failed ?? blocked.map { blockedWords(why: $0.why, who: $0.title) } ?? status ?? restWords(brief, subs: held),
                at: finished != nil ? finished?.at : failed == nil && blocked == nil && status != nil ? brief.lineAt : nil,
                working: finished == nil ? workingCount(brief, subs: held) : 0,
                // Beside what landed, a failure or a thread that blocks the batch, a finish would promise against the line.
                eta: finished == nil && failed == nil && blocked == nil ? finish(node.held) : nil,
                needs: node.needs,
                subs: subs
                    .filter { !$0.needs.isEmpty }
                    .map { PageSub(hostId: $0.hostId, masterId: $0.brief.id, title: $0.brief.title.isEmpty ? "Untitled" : $0.brief.title, needs: $0.needs) }
                    .sorted { byTitle(($0.title, $0.masterId), ($1.title, $1.masterId)) }
            ))
        }
        return rows.sorted { $0.tier != $1.tier ? $0.tier < $1.tier : byTitle(($0.title, $0.masterId), ($1.title, $1.masterId)) }
    }
}

extension MasterBrief {
    /// The brief with other threads out.
    func with(threads: [Thread]) -> MasterBrief {
        MasterBrief(id: id, title: title, asks: asks, status: status, line: line, lineAt: lineAt, needs: needs, failedStep: failedStep, runningStep: runningStep, threads: threads, failure: failure, landedAt: landedAt, updatedAt: updatedAt, readAt: readAt, parent: parent, eta: eta, blocked: blocked, landed: landed, doneAt: doneAt)
    }
}
