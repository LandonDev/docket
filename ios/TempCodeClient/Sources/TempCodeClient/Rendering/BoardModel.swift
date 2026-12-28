import Foundation
import TempCodeContract

// The master board's rules (the desktop's surfaces/threads/master/
// boardModel.ts and rowBody.ts, docs/LAYOUT.md "Master"): its four groups,
// the master's account between Needs you and the work (Updates,
// Rendering/BoardAccount.swift), the rows that are not threads, what has not
// started, the two folds, a row's line and clock, and the head's age. A thread sits by what it needs from him: Needs you only
// for what only he can do, a row that only waits under Waiting with its
// cause, and a limit as one Needs you row with the threads it holds under
// Waiting. The batch's own steps are rows too: a running one under Working,
// a failed one under Needs you. Pure over the wire's `BatchState`,
// `SessionMeta` and `BoardDigest`, so every rule is tested without a host.

extension MasterBoard {
    // MARK: groups

    public enum Group: String, CaseIterable, Sendable, Hashable {
        case needs, working, waiting, landed

        public var label: String {
            switch self {
            case .needs: StatusWord.needsYou
            case .working: StatusWord.working
            case .waiting: "Waiting"
            // Settled, merged or not: the heading claims no merge, each row says its own (`line`).
            case .landed: "Finished"
            }
        }
    }

    /// The failures that stop a thread on a usage limit (the host's own list, boardDigest.ts).
    static let limitKinds: Set<FailureKind> = [.rateLimited, .quota]

    /// Why a thread only waits: the host's word (the digest's `wait`), else
    /// what the meta alone says before a digest is in: stopped on a usage
    /// limit, or queued for a sibling or a slot. A child whose host the batch
    /// cannot reach waits on the link.
    public static func wait(status: SessionStatus, failure: FailureKind?, after: String?, digest: BoardWait?, linkDown: Bool = false) -> BoardWait? {
        if linkDown { return BoardWait(kind: .hostLink) }
        let working = status == .running || status == .starting || status == .watching || status == .queued || status == .done
        if let digest, digest.kind != .limit || !working { return digest }
        if let failure, limitKinds.contains(failure), !working { return BoardWait(kind: .limit) }
        if status == .queued { return after.map { BoardWait(kind: .sibling, sessionId: $0) } ?? BoardWait(kind: .slot) }
        return nil
    }

    /// The desktop's `groupOf` "running": at work, watching, paused, or settled with subagents still out.
    static func runs(_ status: SessionStatus, agentsOut: Bool) -> Bool {
        switch status {
        case .starting, .running, .watching, .paused: true
        case .idle, .done: agentsOut
        default: false
        }
    }

    /// Which group a thread sits in. A question or an approval is his alone.
    /// A thread stopped on a limit only waits: the limit's own row asks him.
    /// A failed or stopped thread, and the one the batch says blocks its end,
    /// need a press nobody else will make; so does a prototype showing looks,
    /// whose pick is his (docs/agents/prototype-threads.md). Then whatever
    /// only waits (the gate queue, a sibling, a slot, a host out of reach),
    /// then what works, then the rest.
    /// `preview`: a root prototype watching no more than the preview it left running has stopped (`LookRules.watchesPreview`).
    /// `open`: at rest between turns with its job still open (`openJob`): it stays under Working, with its time.
    /// `asks`: a subagent under it waits on his answer, which he alone can give whatever the thread itself does.
    public static func group(status: SessionStatus, agentsOut: Bool = false, wait: BoardWait.Kind?, blocked: Bool, showing: Bool = false, preview: Bool = false, open: Bool = false, asks: Bool = false) -> Group {
        if status == .waiting || asks || showing { return .needs }
        if wait == .limit { return .waiting }
        if status == .error || status == .stopped || blocked { return .needs }
        if wait != nil || status == .queued { return .waiting }
        return (runs(status, agentsOut: agentsOut) || open) && !preview ? .working : .landed
    }

    /// A row that waits in the queue for nothing but its turn: the fold's tail.
    static func inQueue(_ wait: BoardWait.Kind?) -> Bool { wait == .slot }

    /// Why a row only waits, in words (batchWords.ts `waitWords`): "Waiting
    /// to merge, 2 ahead", "Waiting for Inbox", "Waiting for a free slot",
    /// "Stopped on a usage limit until 3:10 PM", "Waiting on the link to the
    /// Mac". `time` writes a clock time the way he reads them.
    public static func waitWords(_ wait: BoardWait, time: (Int) -> String) -> String {
        func named(_ text: String?) -> String? {
            let name = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return name.isEmpty ? nil : name
        }
        switch wait.kind {
        case .gateQueue:
            // A batch's gate and its release are one turn at the queue: a landing behind them says which it waits on.
            let behind: String
            switch wait.behind {
            case .gate?: behind = " behind a gate"
            case .release?: behind = " behind a release"
            default: behind = ""
            }
            if let ahead = wait.ahead, ahead > (behind.isEmpty ? 0 : 1) { return "Waiting to merge\(behind), \(ahead) ahead" }
            return "Waiting to merge\(behind)"
        case .sibling: return "Waiting for \(named(wait.title) ?? "a sibling")"
        // `host` only where a second host of its kind would leave the row's glyph ambiguous (`line`'s `named`).
        case .slot: return "Waiting for a free slot\(named(wait.host).map { " on \($0)" } ?? "")"
        case .limit: return wait.until.map { "Stopped on a usage limit until \(time($0))" } ?? "Stopped on a usage limit"
        case .hostLink: return "Waiting on the link to \(named(wait.host) ?? "another host")"
        case .unknown: return "Waiting"
        }
    }

    /// A waiting row's cause, one line: the host's words for the gate queue,
    /// a sibling, a slot or the link; for a limit the model's name alone
    /// ("Fable 5.2 limit"), since the limit's own row says until when.
    /// `fallback` is the thread's own detail ("Waiting for Home"), used where
    /// the wait names no title of its own. A wait on the link to a host this phone also finds unable to take work says
    /// that host's one state (`hostSaid`: "Mac mini is asleep", "Reconnecting to the box…"), as the desktop's does.
    public static func causeWords(_ wait: BoardWait, model: String, fallback: String = "", hostName: String = "", hostSaid: String = "", time: (Int) -> String) -> String {
        switch wait.kind {
        case .limit:
            return model.isEmpty ? "Usage limit" : "\(model) limit"
        case .sibling where (wait.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !fallback.isEmpty:
            return fallback
        case .hostLink where !hostSaid.isEmpty:
            return hostSaid
        case .hostLink:
            return waitWords(BoardWait(kind: .hostLink, host: wait.host ?? hostName), time: time)
        default:
            return waitWords(wait, time: time)
        }
    }

    /// Why one child blocks the batch's end, after its name (batchWords.ts
    /// `blockedReason`): "ended its turn without completing", "was stopped",
    /// "errored"; the board row of that child says it.
    public static func blockedReason(_ why: BatchBlocked.Why, host: String? = nil) -> String {
        switch why {
        case .noTurn: "ended its turn without completing"
        case .interrupted: "was stopped"
        case .unreachable: "is out of reach on \(host.flatMap { $0.isEmpty ? nil : $0 } ?? "another host")"
        default: why.rawValue
        }
    }

    // MARK: a thread on the board

    /// One thread as the board lays it out: where it sits, why it waits,
    /// what its host says of it, and when it settled.
    public struct Placed: Hashable, Sendable, Identifiable {
        public var id: String { row.key }
        public let row: Row
        public let group: Group
        public let wait: BoardWait?
        public let digest: BoardDigest?
        /// The batch's reason when it names this row as what blocks its end ("ended its turn without completing").
        public let blocked: String?
        /// The batch landed its branch.
        public let landed: Bool
        /// When it took its state: the digest's `since`, else the meta's last change. A Finished row's clock and order.
        public let at: Int
        /// What Clear on the row puts away: its own need at the status he sees, and each of its subagents' that waits on
        /// him. Empty on a row that asks nothing of him.
        public let clears: [NeedPress]
        /// He put its own need away by hand: it left Needs you, and its menu brings it back.
        public let cleared: Bool

        public init(row: Row, group: Group, wait: BoardWait?, digest: BoardDigest?, blocked: String?, landed: Bool, at: Int, clears: [NeedPress] = [], cleared: Bool = false) {
            self.row = row
            self.group = group
            self.wait = wait
            self.digest = digest
            self.blocked = blocked
            self.landed = landed
            self.at = at
            self.clears = clears
            self.cleared = cleared
        }
    }

    /// Every row placed. `digestOf` reads a row's digest from its own host's
    /// board; `hostName` names a host for the words of a row out of reach;
    /// `agents` are the rows' subagents (`boardAgents`): one that waits on
    /// him puts its row under Needs you. A need he put away by hand
    /// (`NeedCleared`) asks nothing: a question waits under Waiting with its
    /// words, anything settled goes to Finished.
    public static func place(_ rows: [Row], state: BatchState, digestOf: (Row) -> BoardDigest?, hostName: (String) -> String? = { _ in nil }, agents: [String: [AgentLine]] = [:]) -> [Placed] {
        let landed = Set(state.landed)
        return rows.map { row in
            let digest = digestOf(row)
            let wait = wait(status: row.status, failure: row.meta?.failure?.kind, after: row.meta?.after, digest: digest?.wait, linkDown: row.linkDown)
            // 'unreachable' is the link's to say (the row waits on it); every other reason is his to act on.
            var blocked: String?
            if let b = state.blocked, b.sessionId == row.sessionId || b.sessionId == row.batchKey, b.why != .unreachable {
                let moving = [.starting, .running, .queued, .watching, .done].contains(row.status)
                if !moving || ![.errored, .failed, .stopped, .interrupted].contains(b.why) {
                    blocked = blockedReason(b.why, host: b.environmentId.flatMap(hostName))
                }
            }
            let at = row.meta?.failure?.at ?? digest?.since ?? row.meta?.updatedAt ?? row.createdAt
            let when = state.landedAt?[row.batchKey] ?? 0
            let sinceFailure = landed.contains(row.batchKey) && when > 0 && at <= when
            let resolved = (row.status == .error || row.status == .stopped) && (sinceFailure || state.finishedAt.map { at <= $0 } == true)
            if resolved && digest?.looks?.showing != true {
                return Placed(row: row, group: .landed, wait: nil, digest: digest, blocked: nil, landed: landed.contains(row.batchKey), at: at)
            }
            // The need of its own, told apart from its subagents': a press on Clear names each by its own thread.
            let base = MasterBoard.group(status: row.status, agentsOut: row.meta?.background?.agents.isEmpty == false, wait: wait?.kind, blocked: blocked != nil, showing: digest?.looks?.showing == true, preview: row.meta.map(LookRules.watchesPreview) ?? false, open: openJob(status: row.status, eta: digest?.eta))
            let waiting = (agents[row.key] ?? []).filter { $0.status == .waiting }
            // Agents this phone does not list (a host just reached) still ask: only a record seen here puts one away.
            let asks = row.meta?.agentAsks == true && (row.meta?.serverAsks == true || waiting.isEmpty || waiting.contains { !$0.cleared })
            let cleared = base == .needs && row.meta.map(NeedCleared.own) == true
            let group: Group = asks ? .needs : !cleared ? base : row.status == .waiting ? .waiting : .landed
            let own = base == .needs && !cleared ? row.meta.map { [NeedPress(sessionId: row.sessionId, own: $0.status)] } ?? [] : []
            let clears = group == .needs ? own + waiting.filter { !$0.cleared }.map { NeedPress(sessionId: $0.id, own: .waiting) } : []
            return Placed(row: row, group: group, wait: wait, digest: digest, blocked: blocked, landed: landed.contains(row.batchKey), at: digest?.since ?? row.meta?.updatedAt ?? row.createdAt, clears: clears, cleared: cleared)
        }
    }

    // MARK: the rows that are not threads

    /// A limit that is out as one row: what is out and until when over how
    /// many threads it stopped, in the limits strip's words
    /// (`LimitStrip.lines`), with the threads each press would move. A row
    /// that asks him sits under Needs you; one its host clears by itself
    /// with no press on offer (`quiet`) heads Waiting. The threads
    /// themselves sit under Waiting.
    public struct LimitRow: Hashable, Sendable, Identifiable {
        /// `limit:<provider>:<what is out>`; `limit:<model>` for a row an older host's threads keep.
        public let id: String
        /// What is out ("Fable", "5-hour"); the model's short name on an older host's row.
        public let model: String
        /// The threads it holds, as rows.
        public let rows: [Row]
        public let title: String
        public let detail: String
        public let until: Int?
        /// The threads each of the strip's presses moves, each on its own
        /// host; nil on a row whose threads' hosts stamped no limit (an older
        /// host), whose one press resumes each thread by itself.
        public let targets: [LimitStrip.Press: [Row]]?
        /// Its host resumes every thread by itself and no press is offered: it asks nothing of him.
        public let quiet: Bool

        public init(id: String, model: String, rows: [Row], title: String, detail: String, until: Int?, targets: [LimitStrip.Press: [Row]]? = nil, quiet: Bool = false) {
            self.id = id
            self.model = model
            self.rows = rows
            self.title = title
            self.detail = detail
            self.until = until
            self.targets = targets
            self.quiet = quiet
        }

        /// One of the row's presses: its words and the threads it moves.
        public struct Press: Hashable, Sendable, Identifiable {
            public var id: LimitStrip.Press { press }
            public let press: LimitStrip.Press
            public let label: String
            public let rows: [Row]
            /// No thread of the press can be moved from here now (a read key, a host away): drawn off.
            public let off: Bool
        }

        /// The presses on offer, Resume first: the strip's two where its
        /// rule read the threads ("Resume all", "Resume 2", "Resume as
        /// Opus"), none on a quiet row, and the one old Resume all where no
        /// host stamped the limit.
        public var presses: [Press] { presses(able: { _ in true }) }

        /// The presses as this phone can send them. `able` says whether a
        /// thread's own host takes the press from here now. A press reaches
        /// and counts only the threads that can be moved (the desktop's
        /// rule: the label and the send name one set, so "Resume all" never
        /// stands over a press that leaves a host's threads behind); with
        /// none it keeps its words and is drawn off.
        public func presses(able: (Row) -> Bool) -> [Press] {
            func press(_ kind: LimitStrip.Press, _ moved: [Row]) -> Press {
                let reach = moved.filter(able)
                let sent = reach.isEmpty ? moved : reach
                return Press(press: kind, label: LimitStrip.pressLabel(kind, count: sent.count, total: rows.count), rows: sent, off: reach.isEmpty)
            }
            // A row with no stamp: Resume over its threads, never one whose tree he paused (his tree Resume is its way on);
            // that one still counts.
            guard let targets else {
                let moved = rows.filter { $0.meta?.treeHasPaused != true && $0.meta?.status != .paused }
                return quiet || moved.isEmpty ? [] : [press(.resume, moved)]
            }
            return LimitStrip.Press.allCases.compactMap { kind in
                guard let moved = targets[kind], !moved.isEmpty else { return nil }
                return press(kind, moved)
            }
        }
    }

    /// One thread a limit holds, as the limit rows read it: the meta the
    /// strip's rule judges, and whether that rule alone decides (`ruled`: its
    /// host stamped the limit on the failure, or it has moved on since the
    /// board's word of it). A row with no meta is known by its digest alone,
    /// which still waits, so it keeps the row by its model.
    static func limitStop(_ row: Row) -> (stopped: LimitResume.Stopped?, ruled: Bool) {
        guard let meta = row.meta else { return (nil, false) }
        var stopped = LimitResume.Stopped(meta)
        // One batch may hold two threads of one id on two hosts: a row's key tells them apart.
        stopped.id = row.key
        return (stopped, meta.failure == nil || meta.failure?.limit != nil)
    }

    /// The limit rows as the limits strip says them (the desktop's
    /// `limitRowsOf`): one row per limit that is out, "Fable is out until
    /// 3:10 PM" over "3 threads stopped", so the board, the rail and the
    /// phone say one thing and press one way. A held thread no line covers
    /// keeps the old row by its model ("Fable 5.2 limit", "3 threads wait
    /// until 10:00 PM") only when its host stamped no limit on the failure;
    /// one the strip's rule let go (a press has just continued it) is in no
    /// row. `time` prints the old row's clock, `clock` a reset's.
    public static func limitRows(_ threads: [Placed], time: (Int) -> String, clock: (Int) -> String, now: Int) -> [LimitRow] {
        let held = threads.filter { $0.wait?.kind == .limit }
        let read = held.map { limitStop($0.row) }
        var byKey: [String: Row] = [:]
        for placed in held where byKey[placed.row.key] == nil { byKey[placed.row.key] = placed.row }
        func rows(_ ids: [String]) -> [Row] { ids.compactMap { byKey[$0] } }
        var covered = Set<String>()
        let said = LimitStrip.lines(read.compactMap(\.stopped), clock: clock, now: now).map { line in
            covered.formUnion(line.ids)
            return LimitRow(
                id: "limit:\(line.key)",
                model: line.name,
                rows: rows(line.ids),
                title: line.title,
                detail: line.detail,
                until: line.resetsAt,
                targets: [.resume: rows(line.resume), .fallback: rows(line.fallback)],
                // Only a limit the host will not clear by itself asks him (`needsHim`): Resume as Opus while the host waits
                // for Fable stays on the muted row, his to take or leave (the desktop's rule, R1-S10).
                quiet: !line.needsHim || rows(line.ids).allSatisfy { row in
                    let failure = row.meta?.failure
                    return failure?.resume?.state == .owed || failure?.limit?.room == true || failure?.limit?.resetsAt.map { $0 <= Double(now) } == true
                }
            )
        }
        let old = zip(held, read).filter { !covered.contains($0.0.row.key) && !$0.1.ruled }.map(\.0)
        return said + modelLimitRows(old, time: time)
    }

    /// The rows of threads whose hosts stamped no limit: one a model, in the
    /// order the first thread of each stopped. "Fable 5.2 limit", "3 threads
    /// wait until 10:00 PM".
    static func modelLimitRows(_ held: [Placed], time: (Int) -> String) -> [LimitRow] {
        var order: [String] = []
        var by: [String: [Placed]] = [:]
        for placed in held {
            let model = ModelName.short(placed.row.model)
            if by[model] == nil { order.append(model) }
            by[model, default: []].append(placed)
        }
        return order.map { model in
            let held = by[model] ?? []
            let until = held.compactMap { $0.wait?.until ?? $0.row.meta?.failure?.limit?.resetsAt.map { Int($0) } }.min()
            let first = held.first?.row.title ?? ""
            let who = held.count == 1 ? "\(first.isEmpty ? "A thread" : first) waits" : "\(held.count) threads wait"
            return LimitRow(id: "limit:\(model)", model: model, rows: held.map(\.row), title: model.isEmpty ? "Usage limit" : "\(model) limit", detail: until.map { "\(who) until \(time($0))" } ?? who, until: until)
        }
    }

    /// The steps of the batch that are rows now: the running ones, and the
    /// failed ones. The land step at work is the landings themselves (its
    /// rows are the threads); failed, it is his to see.
    public static func stepRows(_ steps: [BatchSteps.LiveStep]) -> (working: [BatchSteps.LiveStep], needs: [BatchSteps.LiveStep]) {
        var working: [BatchSteps.LiveStep] = []
        var needs: [BatchSteps.LiveStep] = []
        for step in steps {
            if step.resolved || (step.kind == .land && step.status != .failed) { continue }
            if step.status == .running { working.append(step) } else if step.status == .failed { needs.append(step) }
        }
        return (working, needs)
    }

    static let gatePartWords = ["vitest": "Failed", "typecheck": "Typecheck failed", "build": "Build failed", "guards": "Guards failed"]

    /// A failed step's line, in words (steps.ts `gateFailureWords`, then
    /// `failureWords`): a gate says which part failed ("Typecheck failed"; the
    /// tests part "Failed" alone, since the row's title is "Tests" already) when
    /// its own log names that part failing, since the detail's path and
    /// test name are the log's to show; any other step its detail as
    /// written, a missing script as that. "" with nothing to say.
    public static func stepFailure(_ step: BatchSteps.LiveStep) -> String {
        let detail = step.detail.trimmingCharacters(in: .whitespacesAndNewlines)
        if step.kind == .gate, let match = detail.range(of: #"^[a-z0-9][a-z0-9-]*: \S"#, options: .regularExpression) {
            let part = String(detail[match].dropLast(3))
            let named = step.log.contains { line in
                let text = line.trimmingCharacters(in: .whitespaces)
                return text.hasPrefix("✗ \(part) ") || text == "✗ \(part)" || text.hasPrefix("gate failed: \(part) ") || text.hasPrefix("gate failed: \(part),")
            }
            if named { return gatePartWords[part] ?? "\(part.prefix(1).uppercased())\(part.dropFirst()) failed" }
        }
        return StatusDetail.sentenceStart(StatusDetail.text(BoardTimeline.failureWords(detail))) ?? ""
    }

    /// A failed step's line as the row draws it: "Failed" and what failed, or the words alone where they already
    /// say failed ("Guards failed"), so the row never reads "Failed Guards failed".
    public static func stepFailureLine(_ step: BatchSteps.LiveStep) -> (word: String?, detail: String) {
        let words = stepFailure(step)
        let says = words.range(of: #"\bfailed\b"#, options: [.regularExpression, .caseInsensitive]) != nil
        return (says ? nil : StatusWord.failed, words)
    }

    /// Something on the board waits on him: what the master raised, a thread that asks, a limit that asks him, a
    /// failed step. The host's finish counts none of his time, so a finish drawn beside one says so (`needsFirst`).
    /// A limit its host clears by itself asks him nothing.
    public static func needsHim(needs: [NeedsYou], placed: [Placed], limits: [LimitRow], steps: [BatchSteps.LiveStep]) -> Bool {
        !needs.isEmpty || placed.contains { $0.group == .needs } || limits.contains { !$0.quiet } || steps.contains { $0.status == .failed && !$0.resolved }
    }

    /// Under a finish while something waits on him: the time holds only once he has acted.
    public static let needsFirst = "needs you first"

    /// The items he has not let expire: a client hides one the moment it is past.
    public static func openNeeds(_ needs: [NeedsYou]?, now: Int) -> [NeedsYou] {
        (needs ?? []).filter { $0.expiresAt.map { $0 > now } ?? true }
    }

    /// What Run again sends the master for a failed step: his message, as if typed (MasterView.tsx `runAgainWords`).
    public static func runAgainWords(_ step: String) -> String { "Run the batch's \(step) step again." }

    /// What Ask sends the master for a stale status (MasterView.tsx `ASK_STATUS`).
    public static let askStatus = "Update your status now: one sentence, what is happening and the one thing you need from me, if any."

    // MARK: the folds

    /// How many rows of the queue show before the fold, and how many seen landings.
    public static let queueShown = 3
    public static let landedShown = 3

    /// Waiting: the rows with a cause of their own first (the gate queue, a
    /// sibling, a limit, a host), then the queue in order: its next three
    /// shown and the rest folded behind "57 more in the queue". A fold of one
    /// row is no fold.
    public static func waitingFold(_ rows: [Placed], next: Int = queueShown) -> (shown: [Placed], rest: [Placed]) {
        let named = rows.filter { !inQueue($0.wait?.kind) }
        let queue = rows.filter { inQueue($0.wait?.kind) }
        return queue.count > next + 1 ? (named + queue.prefix(next), Array(queue.dropFirst(next))) : (named + queue, [])
    }

    /// Finished, newest first: what settled since he last looked, then the rest.
    /// The rest folds behind "64 earlier" once it is more than three rows;
    /// under that it shows.
    public static func landedFold(_ rows: [Placed], lookedAt: Int, keep: Int = landedShown) -> (shown: [Placed], earlier: [Placed], fresh: Set<String>) {
        // Stable: landings of one millisecond keep the board's order, as the desktop's sort does.
        let sorted = rows.enumerated().sorted { $0.element.at != $1.element.at ? $0.element.at > $1.element.at : $0.offset < $1.offset }.map(\.element)
        let fresh = Set(sorted.filter { $0.at > lookedAt }.map(\.id))
        let seen = sorted.filter { !fresh.contains($0.id) }
        return seen.count > keep ? (sorted.filter { fresh.contains($0.id) }, seen, fresh) : (sorted, [], fresh)
    }

    public enum Fold: String, Sendable, Hashable {
        case queue, landed

        /// "57 more in the queue", "64 earlier".
        public func words(_ count: Int) -> String {
            switch self {
            case .queue: "\(count) more in the queue"
            case .landed: "\(count) earlier"
            }
        }
    }

    /// Which of the two folds he opened.
    public struct Opened: Hashable, Sendable {
        public var queue = false
        public var landed = false

        public init(queue: Bool = false, landed: Bool = false) {
            self.queue = queue
            self.landed = landed
        }
    }

    // MARK: the list

    public enum Item: Hashable, Sendable, Identifiable {
        /// A thread. Live rows take two lines; a Waiting or Finished row is one dense line. `fresh`: landed since his
        /// last look. `times`: its clock is its finish (or nothing, with no time), as its group's heading says.
        case thread(Placed, dense: Bool, fresh: Bool, times: Bool)
        case need(NeedsYou)
        /// `times`: it stands under a heading that says "Done by": its clock is no finish, so it says none.
        case limit(LimitRow, times: Bool)
        case step(BatchSteps.LiveStep, times: Bool)
        /// What has not started, under Waiting.
        case coming(ComingRow)
        case fold(Fold, count: Int, open: Bool)
        /// One row of the Updates section, the master's account (Rendering/BoardAccount.swift).
        case account(BoardAccount.Item)

        /// Stable across renders: `r:<row key>`, `n:<need id>`, `limit:<what is out>`, `s:<step id>`, `c:<coming id>`,
        /// `f:queue`, `f:landed`, an account row's own key (`a:…`).
        public var id: String {
            switch self {
            case .thread(let placed, _, _, _): "r:\(placed.id)"
            case .need(let need): "n:\(need.id)"
            case .limit(let limit, _): limit.id
            case .step(let step, _): "s:\(step.id)"
            case .coming(let coming): "c:\(coming.id)"
            case .fold(let fold, _, _): "f:\(fold.rawValue)"
            case .account(let item): item.id
            }
        }
    }

    // MARK: Working by finish

    /// How the Working group is ordered (boardModel.ts `WorkingSort`; Landon: "an option to sort the working
    /// threads by estimate done time each way", then "an option to sort threads by percent done as well"): the
    /// board's own order; by each row's expected finish, soonest or latest first; or by how far through its work
    /// each row is, most or least done first. One choice: a sort by the one is no sort by the other. A choice of
    /// this device, kept per master.
    public enum WorkingSort: String, Sendable, Hashable, CaseIterable {
        case board, soonest, latest, most, least

        /// What a sort goes by, which is the heading's word that is its press: "Done by" (the finish) or "Done"
        /// (the percent).
        public enum By: Sendable, Hashable {
            case finish, percent

            var ways: [WorkingSort] { self == .finish ? [.board, .soonest, .latest] : [.board, .most, .least] }
        }

        /// What this sort goes by; nil for the board's own order.
        public var by: By? {
            switch self {
            case .board: nil
            case .soonest, .latest: .finish
            case .most, .least: .percent
            }
        }

        /// A press on a heading's word (boardModel.ts `nextSort`): its first way (soonest first; most done first),
        /// its other way, then the board's own order again. A press on the other word starts that word's sort at
        /// its first way.
        public func next(_ by: By = .finish) -> WorkingSort {
            let ways = by.ways
            return ways[((ways.firstIndex(of: self) ?? 0) + 1) % ways.count]
        }

        /// What the order is called: the control's name says the order on.
        public var name: String {
            switch self {
            case .board: "In the board's order"
            case .soonest: "Soonest first"
            case .latest: "Latest first"
            case .most: "Most done first"
            case .least: "Least done first"
            }
        }
    }

    /// A Working row's finish as the sort and the clock judge it: its host gave one that still stands, and the
    /// master's host (`untimed`) and its own (`away`) are in reach. nil with none.
    public static func sortDue(_ placed: Placed, untimed: Bool, away: Bool, now: Int) -> Int? {
        guard !untimed, !away, timed(placed, now: now) else { return nil }
        return placed.digest?.eta?.at
    }

    /// What a sort goes by for a row, as the row shows it: its finish in view, or its percent done on this clock;
    /// nil with none, and for the board's own order.
    public static func sortValue(_ placed: Placed, sort: WorkingSort, untimed: Bool, away: Bool, now: Int) -> Int? {
        switch sort.by {
        case .finish?: sortDue(placed, untimed: untimed, away: away, now: now)
        case .percent?: untimed || away ? nil : percent(placed, now: now)
        case nil: nil
        }
    }

    /// The Working threads' keys in the order a sort draws them; nil for the board's own order (boardModel.ts
    /// `workingOrder`). `valueOf` says what the sort goes by for a row, or nil with none. A row with a value goes
    /// by it (soonest or least first, or latest or most); two with the same keep the board's order; a row with
    /// none comes after every one that has, in the board's order, whichever way the sort runs. Nothing else
    /// moves a row: a thread that may be stuck keeps the place its value gives it.
    public static func workingOrder(_ rows: [Placed], sort: WorkingSort, valueOf: (Placed) -> Int?) -> [String]? {
        if sort == .board { return nil }
        let working = rows.filter { $0.group == .working }.enumerated().map { (key: $0.element.id, place: $0.offset, value: valueOf($0.element)) }
        let rising = sort == .soonest || sort == .least
        return working.sorted { a, b in
            guard let x = a.value, let y = b.value else { return a.value == nil && b.value == nil ? a.place < b.place : a.value != nil }
            if x == y { return a.place < b.place }
            return rising ? x < y : x > y
        }.map(\.key)
    }

    /// Rows in a held order (`workingOrder`, as the view holds it): the ones it names, in its order; any it does
    /// not name yet (a thread that just began to work) after them, in the board's own.
    public static func inOrder(_ rows: [Placed], order: [String]?) -> [Placed] {
        guard let order else { return rows }
        let place = Dictionary(order.enumerated().map { ($0.element, $0.offset) }, uniquingKeysWith: { first, _ in first })
        let known = rows.filter { place[$0.id] != nil }.sorted { place[$0.id]! < place[$1.id]! }
        return known + rows.filter { place[$0.id] == nil }
    }

    public struct Section: Hashable, Sendable, Identifiable {
        public enum Kind: Hashable, Sendable {
            case group(Group)
            /// The master's account. `lines`: he asked for the thread lines; `switchable`: the timeline holds
            /// something the press can show.
            case updates(lines: Bool)
        }

        public let kind: Kind
        public let items: [Item]
        /// What the clock column under the heading holds ("Done by"), when its rows show finish times.
        public let times: Bool

        public init(kind: Kind, items: [Item], times: Bool = false) {
            self.kind = kind
            self.items = items
            self.times = times
        }

        public init(id: Group, items: [Item], times: Bool = false) {
            self.init(kind: .group(id), items: items, times: times)
        }

        public var id: String {
            switch kind {
            case .group(let group): group.rawValue
            case .updates: "updates"
            }
        }

        /// The group, for a group's section; nil for Updates.
        public var group: Group? {
            if case .group(let group) = kind { return group }
            return nil
        }

        public var label: String { group?.label ?? BoardAccount.heading }
    }

    /// The board's list, top to bottom, a group with nothing in it left out
    /// (the desktop's `boardItems`). Needs you: what the master raised, the
    /// threads that wait on him, each limit that asks him, each failed step.
    /// Updates: the master's account (`account`, Rendering/BoardAccount.swift),
    /// under Needs you and over the work, since it is what is for him.
    /// Working: the running steps first (they keep their place while threads
    /// come and go), then the threads. Waiting: first each limit its host
    /// clears by itself (`quiet`), the cause its threads wait on, then the
    /// threads, then what has not started (`eta`'s `coming`): the threads the
    /// master will start and the batch's steps, in the order they will run.
    /// Waiting and Finished fold (`waitingFold`, `landedFold`); an opened fold
    /// lists its rows after its line. Where a row of Working or Waiting has a
    /// finish time, the group's heading says "Done by" over the clock column
    /// and every row under it shows its finish or nothing: an elapsed time
    /// under that word would lie. `untimed`: the master's host is out of
    /// reach, so every time it gave is from when it was last heard and none
    /// is drawn; `away` says the same of one row's own host. `order`: the
    /// Working threads as he sorted them (`workingOrder`); nil is the
    /// board's own order. Waiting is never sorted.
    public static func sections(
        threads: [Placed], needs: [NeedsYou], limits: [LimitRow], steps: (working: [BatchSteps.LiveStep], needs: [BatchSteps.LiveStep]), open: Opened, lookedAt: Int,
        account: [BoardAccount.Item] = [], eta: BatchEta? = nil, settled: [String] = [], untimed: Bool = false, away: (Row) -> Bool = { _ in false }, now: Int = 0,
        order: [String]? = nil
    ) -> [Section] {
        func of(_ group: Group) -> [Placed] { threads.filter { $0.group == group } }
        func timed(_ placed: Placed) -> Bool { !untimed && !away(placed.row) && MasterBoard.timed(placed, now: now) }
        var out: [Section] = []
        // A running step's own finish, by its id.
        let stepTimed = Set(untimed ? [] : (eta?.coming ?? []).filter { $0.kind == .step && EtaWords.etaLive(at: $0.eta?.at, now: now) }.map(\.id))
        let listed = comingRows(eta?.coming, skip: Set(steps.working.map(\.id) + steps.needs.map(\.id) + settled))
        let coming = untimed ? listed.map { ComingRow(id: $0.id, kind: $0.kind, title: $0.title, cause: $0.cause, eta: nil) } : listed

        let asking = limits.filter { !$0.quiet }
        let quiet = limits.filter(\.quiet)
        let top = needs.map(Item.need) + of(.needs).map { .thread($0, dense: false, fresh: false, times: false) } + asking.map { .limit($0, times: false) } + steps.needs.map { .step($0, times: false) }
        if !top.isEmpty { out.append(Section(id: .needs, items: top)) }

        // The heading is the section's own; its rows are the rest.
        if let head = account.first, case .head(let lines) = head {
            out.append(Section(kind: .updates(lines: lines), items: account.dropFirst().map(Item.account)))
        }

        // His order for Working (`workingOrder`, as the view holds it); the running steps stay first.
        let working = inOrder(of(.working), order: order)
        if !working.isEmpty || !steps.working.isEmpty {
            let times = working.contains(where: timed) || steps.working.contains { stepTimed.contains($0.id) }
            out.append(Section(id: .working, items: steps.working.map { .step($0, times: times) } + working.map { .thread($0, dense: false, fresh: false, times: times) }, times: times))
        }

        let waiting = of(.waiting)
        if !waiting.isEmpty || !quiet.isEmpty || !coming.isEmpty {
            let fold = waitingFold(waiting)
            // The word needs a finish in view under it: a row behind the queue's closed fold is not one.
            let times = fold.shown.contains(where: timed) || (open.queue && fold.rest.contains(where: timed)) || coming.contains { EtaWords.etaLive(at: $0.eta?.at, now: now) }
            var items = quiet.map { Item.limit($0, times: times) } + fold.shown.map { Item.thread($0, dense: true, fresh: false, times: times) }
            if !fold.rest.isEmpty {
                items.append(.fold(.queue, count: fold.rest.count, open: open.queue))
                if open.queue { items += fold.rest.map { .thread($0, dense: true, fresh: false, times: times) } }
            }
            items += coming.map(Item.coming)
            out.append(Section(id: .waiting, items: items, times: times))
        }

        let landed = of(.landed)
        if !landed.isEmpty {
            let fold = landedFold(landed, lookedAt: lookedAt)
            var items = fold.shown.map { Item.thread($0, dense: true, fresh: fold.fresh.contains($0.id), times: false) }
            if !fold.earlier.isEmpty {
                items.append(.fold(.landed, count: fold.earlier.count, open: open.landed))
                if open.landed { items += fold.earlier.map { .thread($0, dense: true, fresh: false, times: false) } }
            }
            out.append(Section(id: .landed, items: items))
        }
        return out
    }

    /// The row a needs-you notice opens the board at: the item the push
    /// names (`tc.need`), and none once that item is gone. Only a notice
    /// with no id (a push through a hub that drops it) is matched by its
    /// words, which are the item's title: a named item that was cleared
    /// never opens another that took its title.
    public static func needRow(_ needs: [NeedsYou], id: String?, words: String?) -> String? {
        if let id { return needs.first { $0.id == id }.map { Item.need($0).id } }
        let said = words?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !said.isEmpty, let match = needs.first(where: { $0.title.trimmingCharacters(in: .whitespacesAndNewlines) == said }) else { return nil }
        return Item.need(match).id
    }

    /// The subagents under each row the phone's board may list, by row key: the ones that wait on him (a
    /// question or an approval of a subagent is his alone), then the ones at work, each oldest first and none
    /// capped yet. Which of the working ones get a line is the row's to say, at its tick, by their times
    /// (`agentLines`). A row with neither is absent.
    public static func boardAgents(_ rows: [Row], sessionsOf: (String?) -> [SessionMeta]) -> [String: [AgentLine]] {
        rowAgentLines(rows, cap: .max, sessionsOf: sessionsOf).compactMapValues { agents in
            // A working line never draws what it does (its time, or no line at all): carried without those words,
            // a push of a subagent's activity changes nothing a row is given, and the row is not drawn again for it.
            let working = agents.lines.filter(\.works).map { AgentLine(id: $0.id, environmentId: $0.environmentId, title: $0.title, status: $0.status, agentType: $0.agentType, what: nil) }
            let kept = agents.lines.filter { $0.status == .waiting } + working
            return kept.isEmpty ? nil : kept
        }
    }

    // MARK: a row's line

    /// A thread's state in the status vocabulary (the desktop's `ThreadState`).
    public enum RowState: String, Sendable, Hashable {
        case working, waiting, failed, watching, queued, paused, stopped, done

        public var word: String {
            switch self {
            case .working: StatusWord.working
            case .waiting: StatusWord.needsYou
            case .failed: StatusWord.failed
            case .watching: StatusWord.watching
            case .queued: StatusWord.queued
            case .paused: StatusWord.paused
            case .stopped: StatusWord.stopped
            case .done: StatusWord.done
            }
        }
    }

    /// An idle thread on the board has had a turn, so it is done; one whose subagents still work is watching them.
    static func rowState(_ status: SessionStatus, agentsOut: Bool) -> RowState {
        switch status {
        case .starting, .running: .working
        case .waiting: .waiting
        case .error: .failed
        case .watching: .watching
        case .queued: .queued
        case .paused: .paused
        case .stopped: .stopped
        default: agentsOut ? .watching : .done
        }
    }

    /// The task in hand: the one in progress; nil when none is.
    static func taskInHand(_ digest: BoardDigest?) -> String? {
        // Without the minutes its name ends with: its time says them.
        StatusDetail.text((digest?.todos?.first { $0.status == .inProgress }?.content).map(stripEstimate))
    }

    /// The notes' State line, else the last words.
    static func summaryLine(_ digest: BoardDigest?) -> String? {
        StatusDetail.text(digest?.state) ?? StatusDetail.text(digest?.last)
    }

    /// The thread types whose rows carry the task tally: the ones that work through a task list toward a branch.
    static let tallyTypes: Set<ThreadType> = [.implementation, .orchestration]

    /// A row's state and what that state is about (rowBody.ts `rowStatus`):
    /// while working the thread's own status (the first line under its
    /// notes' State, which a review's round and score ride too), else what
    /// it runs (the host's `busyWith.line`), the task in hand or the
    /// activity; the question or the approval while waiting; the failure;
    /// for a thread busy without talking (the `watching` state) its own
    /// status again, else the whole line of what it runs or waits on
    /// ("Running the whole suite", "Waiting on 3 of 7 threads": the host's
    /// line, or from an older host the subject behind "Waiting on"), never
    /// the state's name; what a queued thread waits for; what
    /// a paused thread was doing; for the child that blocks the batch's end
    /// the reason; when it landed; else a research thread's summary once
    /// done. A detail ends without a full stop.
    static func rowStatus(_ placed: Placed, time: (Int) -> String) -> (state: RowState, detail: String) {
        let meta = placed.row.meta
        let digest = placed.digest
        // Between turns with its job open: the thread's own status or nothing, never "Done" (rowBody.ts).
        if placed.group == .working, openJob(status: placed.row.status, eta: digest?.eta) { return (.watching, StatusDetail.text(digest?.state) ?? "") }
        let state = rowState(placed.row.status, agentsOut: meta?.background?.agents.isEmpty == false)
        let activity = meta?.activity?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let implementation = placed.row.threadType == .implementation
        let why = StatusDetail.sentenceStart(StatusDetail.text(placed.blocked))
        let detail: String?
        switch state {
        case .working:
            // With no status of its own, what it runs now comes before the task it is on: the line and its fact say
            // the thread is alive.
            detail = StatusDetail.text(digest?.state) ?? StatusDetail.text(meta?.busyWith?.line) ?? (implementation ? taskInHand(digest) : nil) ?? StatusDetail.text(meta?.statusDetail) ?? activity
        case .waiting:
            detail = StatusDetail.text(digest?.question) ?? (activity.isEmpty ? nil : "Approve \(activity)")
        case .failed:
            detail = StatusDetail.text(digest?.failure) ?? StatusDetail.text(meta?.failure?.summary) ?? why
        case .watching:
            // Where the work stands is the thread's to say; with no status of its own, what it runs says it is alive.
            let phrase = WatchWords.watchPhrase(meta?.background)
            detail = StatusDetail.text(digest?.state) ?? StatusDetail.text(meta?.busyWith?.line)
                ?? RunWords.olderWatchLine(StatusDetail.text(meta?.statusDetail) ?? (phrase.isEmpty ? nil : phrase) ?? StatusDetail.of(status: .watching, statusDetail: nil, activity: activity))
        case .queued:
            detail = StatusDetail.of(status: .queued, statusDetail: meta?.statusDetail, activity: activity)
        case .paused:
            // What it was doing; the host's bare "Paused" would repeat the word.
            detail = (implementation ? taskInHand(digest) : nil) ?? (activity.lowercased().hasPrefix("paused") ? nil : activity)
        case .stopped:
            detail = why
        case .done:
            if let why {
                detail = why
            } else if placed.landed {
                detail = "Landed \(time(meta?.updatedAt ?? placed.at))"
            } else {
                detail = placed.row.threadType == .research || placed.row.threadType == .orchestration ? summaryLine(digest) : nil
            }
        }
        return (state, StatusDetail.text(detail) ?? "")
    }

    /// A prototype's ask over the strip of its newest round (rowBody.ts `pickWords`): "Pick a look" while every look is
    /// a picture under it, "Pick a look, 3 more in the thread" when the strip leaves some out. Never the count he sees.
    static func pickWords(count: Int, shown: Int) -> String {
        count > shown ? "Pick a look, \(count - shown) more in the thread" : "Pick a look"
    }

    /// A settled thread whose branch the batch has not landed.
    public static let notLanded = "Not landed"
    /// A settled Work build: it owes no branch (rowBody.ts `FINISHED`).
    public static let finished = "Finished"

    /// What a board row's line says, as the row draws it: the mark's state,
    /// the state's word where the group's heading does not say it, the
    /// detail, and whether the detail takes the state's tone (amber or red).
    public struct BoardLine: Hashable, Sendable {
        public let state: RowState
        public let word: String?
        public let detail: String
        public let toned: Bool
        /// A Working row's line is the thread's own status (its notes' State), not what it runs: it reads new while
        /// it was written after his last look, and the quieter facts of what it runs are left off it.
        public let own: Bool
        /// "on Mac mini" where another host of the row's kind is linked, said after the line and its run fact
        /// (`withHost`); empty otherwise.
        public let place: String

        public init(state: RowState, word: String?, detail: String, toned: Bool, own: Bool = false, place: String = "") {
            self.state = state
            self.word = word
            self.detail = detail
            self.toned = toned
            self.own = own
            self.place = place
        }

        /// Whether the line would only say what the heading over its row already says ("Needs you" under Needs you):
        /// it is left off and the mark stands alone (FleetView's rule, `ActivityLine.restates`). What the thread waits
        /// on, when known, is its detail, and stays.
        public func restates(_ group: Group) -> Bool {
            detail.isEmpty && (word ?? state.word) == group.label
        }

        /// The line as one string, for an accessibility label.
        public var plain: String {
            guard let word else { return detail }
            return StatusDetail.plain(word: word, detail: detail)
        }
    }

    /// A row's line by the group it sits in (rowBody.ts `boardLine`). Needs
    /// you: the question or the approval in amber, a failure in red under
    /// its word, a stopped thread under its word, and the thread that blocks
    /// the batch's end as a thing he must act on, in amber. Working: the
    /// thread's own status line, else what it runs, with no word before it;
    /// under Paused where it is paused. Waiting: the cause alone (`causeWords`). Finished: nothing,
    /// the clock says when; a research thread says its summary, a thread
    /// whose branch the batch never landed "Not landed", a Work build "Finished", a prototype the look
    /// he picked ("Picked Two modes"). A prototype showing looks says how many
    /// ("Showing you 4 looks", the pictures under the line), toned as a
    /// question is: the row draws its words in foreground beside the amber
    /// mark. A master's line is its own status
    /// wherever it is not asking him something. A thread busy without
    /// talking is at its plain work: its line is whole ("Running …",
    /// "Waiting on …", or its own status) and needs no word before it.
    ///
    /// `named` is the row's host where another linked host draws the same glyph (`namedHost`): a line with words
    /// that is not toned says it after the run fact ("on Mac mini"), a slot wait in its own words, and a wait for
    /// the link names it already. A question, an approval, a failure and a pick keep their words alone.
    public static func line(_ placed: Placed, hostName: String? = nil, named: String = "", hostSaid: String = "", time: (Int) -> String) -> BoardLine {
        let named = named.trimmingCharacters(in: .whitespacesAndNewlines)
        let line = lineOf(placed, hostName: hostName, named: named, hostSaid: hostSaid, time: time)
        let said = placed.group == .waiting && (placed.wait?.kind == .slot || placed.wait?.kind == .hostLink)
        guard !named.isEmpty, !line.detail.isEmpty, !line.toned, !said else { return line }
        return BoardLine(state: line.state, word: line.word, detail: line.detail, toned: line.toned, own: line.own, place: "on \(named)")
    }

    /// A line and the facts after it as one sentence, the host last (rowBody.ts `withHost`).
    public static func withHost(_ text: String, _ place: String) -> String {
        text.isEmpty || place.isEmpty ? text : "\(text), \(place)"
    }

    /// The host's name where another of `hosts` draws the same glyph, so the glyph alone would not tell them apart
    /// (hostPlatform.ts `namedHost`); empty with one host of its kind or an unknown host. `kindOf` answers nil
    /// for a host whose kind is not known yet (never heard from: no platform): it names no host and stands
    /// beside none, so a row never reads "on The box" for the moment before a second host says it is a Mac.
    public static func namedHost(_ environmentId: String?, hosts: [(id: String, name: String)], kindOf: (String) -> HostKind?) -> String {
        guard let environmentId, hosts.count > 1, let kind = kindOf(environmentId) else { return "" }
        guard hosts.contains(where: { $0.id != environmentId && kindOf($0.id) == kind }) else { return "" }
        return hosts.first { $0.id == environmentId }?.name ?? ""
    }

    /// A host's kind by the platform it said; nil for one that has said none (`namedHost`'s unknown).
    public static func hostKind(platform: String?) -> HostKind? {
        platform.map { HostKind(platform: $0) }
    }

    private static func lineOf(_ placed: Placed, hostName: String?, named: String, hostSaid: String, time: (Int) -> String) -> BoardLine {
        let status = rowStatus(placed, time: time)
        let own = placed.row.meta?.isMaster == true ? (summaryLine(placed.digest) ?? "") : ""
        switch placed.group {
        case .waiting:
            // A slot wait names its host in its own words.
            let wait = placed.wait.map { $0.kind == .slot && !named.isEmpty ? BoardWait(kind: .slot, host: named) : $0 }
            let cause = wait.map { causeWords($0, model: ModelName.short(placed.row.model), fallback: status.state == .queued ? status.detail : "", hostName: hostName ?? "", hostSaid: hostSaid, time: time) } ?? status.detail
            return BoardLine(state: .queued, word: nil, detail: cause, toned: false)
        case .landed:
            // "Landed 9:31 PM" is the clock's to say; what is left is a summary, or nothing. The heading says only
            // Finished: a thread that works toward a branch and settled without the batch landing it says so on its row,
            // and a Work build, which is never landed (batch.ts `canLand`), says it finished.
            let tallied = placed.row.threadType.map(tallyTypes.contains) ?? false
            let unlanded = !tallied ? "" : placed.row.meta?.scope == .work ? finished : notLanded
            let picked = placed.digest?.looks?.picked.map { "Picked \($0)" } ?? ""
            // A failure or a stop he put away still says which it is: the heading over it says only Finished.
            let ended = placed.cleared && (status.state == .failed || status.state == .stopped) ? StatusDetail.plain(word: status.state.word, detail: status.detail) : ""
            let detail = !ended.isEmpty ? ended : !own.isEmpty ? own : !picked.isEmpty ? picked : placed.landed ? "" : !status.detail.isEmpty ? status.detail : unlanded
            return BoardLine(state: .done, word: nil, detail: detail, toned: false)
        case .needs:
            switch status.state {
            case .waiting: return BoardLine(state: .waiting, word: nil, detail: status.detail, toned: true)
            case .failed: return BoardLine(state: .failed, word: StatusWord.failed, detail: status.detail, toned: true)
            case .stopped, .paused: return BoardLine(state: status.state, word: status.state.word, detail: status.detail, toned: false)
            default:
                // A prototype showing looks: the pick is his, and the row says how many wait on it.
                if let looks = placed.digest?.looks, looks.showing {
                    return BoardLine(state: .waiting, word: nil, detail: pickWords(count: looks.count, shown: looks.thumbs.count), toned: true)
                }
                // At its work while a subagent of it asks him: its own line stays plain, and the agent's line under it
                // carries the amber, so the ask is said once and where it is.
                if status.state == .working || status.state == .watching {
                    return BoardLine(state: status.state, word: nil, detail: own.isEmpty ? status.detail : own, toned: false)
                }
                // Settled, yet the batch cannot end for it: his to move, so it reads as Needs you does.
                return BoardLine(state: .waiting, word: nil, detail: status.detail, toned: true)
            }
        case .working:
            let plain = status.state == .working || status.state == .watching
            // The line is the status the thread posted, by where its words came from and never by their text
            // (rowBody.ts `ownStatusLine`): a master's wherever it has posted one, any other thread's at its plain work.
            let said = StatusDetail.text(placed.digest?.state) != nil && (plain || placed.row.meta?.isMaster == true)
            return BoardLine(state: status.state, word: plain ? nil : status.state.word, detail: own.isEmpty ? status.detail : own, toned: false, own: said)
        }
    }

    /// "3/7" for a thread that works through a task list, once it has one; nil for every other row.
    public static func tally(_ placed: Placed) -> Tally? {
        guard let type = placed.row.threadType, tallyTypes.contains(type) else { return nil }
        if let todos = placed.digest?.todos, !todos.isEmpty { return Tally(done: todos.count { $0.status == .completed }, total: todos.count) }
        if let tasks = placed.row.meta?.tasks, tasks.total > 0 { return Tally(done: tasks.done, total: tasks.total) }
        return nil
    }

    /// The state's one verb on a row (MasterRow.tsx `rowVerb`): Start now for
    /// a queued thread, Continue for a paused one, Resume for one whose
    /// harness is gone; nil otherwise (Pause lives in the row's menu).
    public enum Verb: String, Sendable, Hashable {
        case start = "Start now", resume = "Continue", revive = "Resume"
    }

    public static func verb(_ status: SessionStatus) -> Verb? {
        switch status {
        case .queued: .start
        case .paused: .resume
        case .stopped: .revive
        default: nil
        }
    }

    // MARK: clocks

    /// "<1m", "14m", "2h 5m", "2h": a row's time in its state.
    public static func minuteAge(ms: Int) -> String {
        let m = max(0, ms) / 60_000
        if m < 1 { return "<1m" }
        if m < 60 { return "\(m)m" }
        return m % 60 == 0 ? "\(m / 60)h" : "\(m / 60)h \(m % 60)m"
    }

    /// When a row landed: "9:31 PM" today, the day alone before ("Dec 4"). `calendar` carries the zone and locale a test fixes.
    public static func landedWhen(_ at: Int, now: Int, calendar: Calendar = .current) -> String {
        let date = Date(timeIntervalSince1970: Double(at) / 1000)
        if calendar.isDate(date, inSameDayAs: Date(timeIntervalSince1970: Double(now) / 1000)) { return clockTime(at, calendar: calendar) }
        var style = Date.FormatStyle.dateTime.month(.abbreviated).day()
        style.locale = calendar.locale ?? .current
        style.timeZone = calendar.timeZone
        style.calendar = calendar
        return date.formatted(style)
    }

    /// Whether a Working row's own status line is new to him: written after his last look (`BoardDigest.stateAt`
    /// against the later of the drawn mark's `at` and `lookedAt`). The one sign of something new on a thread, which
    /// never raises a mark of its own. False on a host that keeps no mark.
    public static func newLine(_ placed: Placed, line: BoardLine, lookedAt: Int?) -> Bool {
        guard line.own, placed.group == .working, let lookedAt, let at = placed.digest?.stateAt else { return false }
        return at > lookedAt
    }

    /// When a status was posted, as a row's time column says it (rowBody.ts `statusWhen`): how long ago under an
    /// hour, in the head's words for an age ("just now", "4 min ago"), then its clock time today ("3:40 AM"),
    /// "Yesterday", the short weekday inside a week ("Sat") and the day alone before that ("Dec 1"). The Updates
    /// list's rule (`BoardAccount.timeWords`) with the day said in the column, since a row has no day's heading
    /// over it. A time ahead of this clock reads "just now". `calendar` carries the zone and locale a test fixes.
    public static func statusWhen(_ at: Int, now: Int, calendar: Calendar = .current) -> String {
        if now - at < BoardAccount.agoMs { return agoWords(ms: now - at) }
        let date = Date(timeIntervalSince1970: Double(at) / 1000)
        let today = calendar.startOfDay(for: Date(timeIntervalSince1970: Double(now) / 1000))
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: today).day ?? 0
        if days <= 0 { return clockTime(at, calendar: calendar) }
        if days == 1 { return "Yesterday" }
        if days >= 7 { return landedWhen(at, now: now, calendar: calendar) }
        var style = Date.FormatStyle.dateTime.weekday(.abbreviated)
        style.locale = calendar.locale ?? .current
        style.timeZone = calendar.timeZone
        style.calendar = calendar
        return date.formatted(style)
    }

    /// When the thread posted the status its row shows (`statusWhen`, from `BoardDigest.stateAt`), which stands
    /// first on the line in a column of its own, the sentence alone after it (Landon: "separate the latest status
    /// from the rest of the stuff on the board and make it easier what time it came in"). Only on a Working row
    /// whose line is the thread's own status (`BoardLine.own`; rowBody.ts `ownStatusLine`): a line of what it runs,
    /// a task in hand or a question has no time and reads as another kind of thing. nil on a host that sends no
    /// time for it.
    public static func statusWhen(of placed: Placed, line: BoardLine, now: Int, calendar: Calendar = .current) -> String? {
        guard line.own, placed.group == .working, let at = placed.digest?.stateAt, at > 0 else { return nil }
        return statusWhen(at, now: now, calendar: calendar)
    }

    /// When he last looked at the board, by the mark it draws from: the later of what he has seen and when one of
    /// his screens last said he looked. nil on a host that keeps no mark: nothing reads new there.
    public static func lookedAt(_ seen: FeedSeen?) -> Int? {
        seen.map { max($0.at, $0.lookedAt) }
    }

    /// A row's clock (rowBody.ts `rowClock`): its time in its state ("41m");
    /// for a Finished row when it settled. "" before the host says. Under a
    /// heading that says "Done by" the row draws `due` in its place.
    public static func clock(_ placed: Placed, now: Int, calendar: Calendar = .current) -> String {
        if placed.group == .landed { return placed.at > 0 ? landedWhen(placed.at, now: now, calendar: calendar) : "" }
        guard let since = placed.digest?.since ?? (placed.group == .working ? placed.row.meta?.busySince : nil), since > 0 else { return "" }
        return minuteAge(ms: now - since)
    }

    // MARK: the head

    /// How old a master's status may grow, once its batch has moved since, before it reads stale (contract-batch.ts).
    public static let statusStaleMs = 10 * 60_000

    /// The stale rule, ticked on this side from the host's two times: the
    /// batch moved after the status was written, and the status is older
    /// than ten minutes.
    public static func isStale(_ status: MasterStatus, now: Int) -> Bool {
        guard let moved = status.movedAt else { return false }
        return moved > status.at && now - status.at > statusStaleMs
    }

    /// The head's age, in the board's own words (boardModel.ts `ageWords`): "Updated just now", "Updated 20 min
    /// ago", "Updated 1 hr 10 min ago"; past a day the hours alone, past two the days ("Updated 3 days ago"), since
    /// the minutes of a day-old update say nothing.
    /// A summary he asked for says so in the one word that changes ("Summarized 2 min ago", boardParts.tsx
    /// `StatusAge`): it stands for the updates before it.
    public static func updatedWords(ms: Int, summary: Bool = false) -> String {
        "\(summary ? "Summarized" : "Updated") \(agoWords(ms: ms))"
    }

    /// An age in the board's own words: "just now", "20 min ago", "1 hr 10 min ago", "3 days ago". The head's age
    /// and a row's status age say it alike.
    public static func agoWords(ms: Int) -> String {
        let minutes = max(0, ms) / 60_000
        if minutes < 1 { return "just now" }
        if minutes < 60 { return "\(minutes) min ago" }
        let hours = minutes / 60
        if hours >= 48 { return "\(hours / 24) days ago" }
        if hours >= 24 || minutes % 60 == 0 { return "\(hours) hr ago" }
        return "\(hours) hr \(minutes % 60) min ago"
    }
}
