import Foundation
import TempCodeContract

// The master board's rules (the desktop's surfaces/threads/master/
// boardModel.ts and rowBody.ts, docs/LAYOUT.md "Master"): its four groups,
// the rows that are not threads, the two folds, a row's line and clock, and
// the head's age. A thread sits by what it needs from him: Needs you only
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
            case .landed: "Landed"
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
        if let digest { return digest }
        let working = status == .running || status == .starting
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
    /// need a press nobody else will make. Then whatever only waits (the gate
    /// queue, a sibling, a slot, a host out of reach), then what works, then
    /// the rest.
    public static func group(status: SessionStatus, agentsOut: Bool = false, wait: BoardWait.Kind?, blocked: Bool) -> Group {
        if status == .waiting { return .needs }
        if wait == .limit { return .waiting }
        if status == .error || status == .stopped || blocked { return .needs }
        if wait != nil || status == .queued { return .waiting }
        return runs(status, agentsOut: agentsOut) ? .working : .landed
    }

    /// A row that waits in the queue for nothing but its turn: the fold's tail.
    static func inQueue(_ wait: BoardWait.Kind?) -> Bool { wait == .slot }

    /// Why a row only waits, in words (batchWords.ts `waitWords`): "In the
    /// gate queue behind 2", "Waiting for Inbox", "Waiting for a free slot",
    /// "Stopped on a usage limit until 3:10 PM", "Waiting on the link to the
    /// Mac". `time` writes a clock time the way he reads them.
    public static func waitWords(_ wait: BoardWait, time: (Int) -> String) -> String {
        func named(_ text: String?) -> String? {
            let name = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return name.isEmpty ? nil : name
        }
        switch wait.kind {
        case .gateQueue:
            if let ahead = wait.ahead, ahead > 0 { return "In the gate queue behind \(ahead)" }
            return "In the gate queue"
        case .sibling: return "Waiting for \(named(wait.title) ?? "a sibling")"
        case .slot: return "Waiting for a free slot"
        case .limit: return wait.until.map { "Stopped on a usage limit until \(time($0))" } ?? "Stopped on a usage limit"
        case .hostLink: return "Waiting on the link to \(named(wait.host) ?? "another host")"
        case .unknown: return "Waiting"
        }
    }

    /// A waiting row's cause, one line: the host's words for the gate queue,
    /// a sibling, a slot or the link; for a limit the model's name alone
    /// ("Fable 5.2 limit"), since the limit's own row says until when.
    /// `fallback` is the thread's own detail ("Waiting for Home"), used where
    /// the wait names no title of its own.
    public static func causeWords(_ wait: BoardWait, model: String, fallback: String = "", hostName: String = "", time: (Int) -> String) -> String {
        switch wait.kind {
        case .limit:
            return model.isEmpty ? "Usage limit" : "\(model) limit"
        case .sibling where (wait.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !fallback.isEmpty:
            return fallback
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
        /// When it took its state: the digest's `since`, else the meta's last change. A Landed row's clock and order.
        public let at: Int

        public init(row: Row, group: Group, wait: BoardWait?, digest: BoardDigest?, blocked: String?, landed: Bool, at: Int) {
            self.row = row
            self.group = group
            self.wait = wait
            self.digest = digest
            self.blocked = blocked
            self.landed = landed
            self.at = at
        }
    }

    /// Every row placed. `digestOf` reads a row's digest from its own host's
    /// board; `hostName` names a host for the words of a row out of reach.
    public static func place(_ rows: [Row], state: BatchState, digestOf: (Row) -> BoardDigest?, hostName: (String) -> String? = { _ in nil }) -> [Placed] {
        let landed = Set(state.landed)
        return rows.map { row in
            let digest = digestOf(row)
            let wait = wait(status: row.status, failure: row.meta?.failure?.kind, after: row.meta?.after, digest: digest?.wait, linkDown: row.linkDown)
            // 'unreachable' is the link's to say (the row waits on it); every other reason is his to act on.
            var blocked: String?
            if let b = state.blocked, b.sessionId == row.sessionId || b.sessionId == row.batchKey, b.why != .unreachable {
                blocked = blockedReason(b.why, host: b.environmentId.flatMap(hostName))
            }
            let group = group(status: row.status, agentsOut: row.meta?.background?.agents.isEmpty == false, wait: wait?.kind, blocked: blocked != nil)
            return Placed(row: row, group: group, wait: wait, digest: digest, blocked: blocked, landed: landed.contains(row.batchKey), at: digest?.since ?? row.meta?.updatedAt ?? row.createdAt)
        }
    }

    // MARK: the rows that are not threads

    /// A model's limit as one Needs you row: the threads it holds, and until when if the host knows.
    public struct LimitRow: Hashable, Sendable, Identifiable {
        public var id: String { "limit:\(model)" }
        public let model: String
        /// The threads it holds, as rows: Resume asks each one's own host.
        public let rows: [Row]
        public let title: String
        public let detail: String
        public let until: Int?

        public init(model: String, rows: [Row], title: String, detail: String, until: Int?) {
            self.model = model
            self.rows = rows
            self.title = title
            self.detail = detail
            self.until = until
        }
    }

    /// The limit rows: one a model, in the order the first thread of each
    /// stopped. "Fable 5.2 limit", "3 threads wait until 10:00 PM".
    public static func limitRows(_ threads: [Placed], time: (Int) -> String) -> [LimitRow] {
        var order: [String] = []
        var by: [String: [Placed]] = [:]
        for placed in threads where placed.wait?.kind == .limit {
            let model = ModelName.short(placed.row.model)
            if by[model] == nil { order.append(model) }
            by[model, default: []].append(placed)
        }
        return order.map { model in
            let held = by[model] ?? []
            let until = held.compactMap { $0.wait?.until ?? $0.row.meta?.failure?.limit?.resetsAt.map { Int($0) } }.min()
            let first = held.first?.row.title ?? ""
            let who = held.count == 1 ? "\(first.isEmpty ? "A thread" : first) waits" : "\(held.count) threads wait"
            return LimitRow(model: model, rows: held.map(\.row), title: model.isEmpty ? "Usage limit" : "\(model) limit", detail: until.map { "\(who) until \(time($0))" } ?? who, until: until)
        }
    }

    /// The steps of the batch that are rows now: the running ones, and the
    /// failed ones. The land step at work is the landings themselves (its
    /// rows are the threads); failed, it is his to see.
    public static func stepRows(_ steps: [BatchSteps.LiveStep]) -> (working: [BatchSteps.LiveStep], needs: [BatchSteps.LiveStep]) {
        var working: [BatchSteps.LiveStep] = []
        var needs: [BatchSteps.LiveStep] = []
        for step in steps {
            if step.kind == .land, step.status != .failed { continue }
            if step.status == .running { working.append(step) } else if step.status == .failed { needs.append(step) }
        }
        return (working, needs)
    }

    static let gatePartWords = ["vitest": "Tests failed", "typecheck": "Typecheck failed", "build": "Build failed", "guards": "Guards failed"]

    /// A failed step's line, in words (steps.ts `gateFailureWords`, then
    /// `failureWords`): a gate says which part failed ("Tests failed") when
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
    /// say failed ("Tests failed"), so the row never reads "Failed Tests failed".
    public static func stepFailureLine(_ step: BatchSteps.LiveStep) -> (word: String?, detail: String) {
        let words = stepFailure(step)
        let says = words.range(of: #"\bfailed\b"#, options: [.regularExpression, .caseInsensitive]) != nil
        return (says ? nil : StatusWord.failed, words)
    }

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

    /// Landed, newest first: what landed since he last looked, then the rest.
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
        /// A thread. Live rows take two lines; a Waiting or Landed row is one dense line. `fresh`: landed since his last look.
        case thread(Placed, dense: Bool, fresh: Bool)
        case need(NeedsYou)
        case limit(LimitRow)
        case step(BatchSteps.LiveStep)
        case fold(Fold, count: Int, open: Bool)

        /// Stable across renders: `r:<row key>`, `n:<need id>`, `limit:<model>`, `s:<step id>`, `f:queue`, `f:landed`.
        public var id: String {
            switch self {
            case .thread(let placed, _, _): "r:\(placed.id)"
            case .need(let need): "n:\(need.id)"
            case .limit(let limit): limit.id
            case .step(let step): "s:\(step.id)"
            case .fold(let fold, _, _): "f:\(fold.rawValue)"
            }
        }
    }

    public struct Section: Hashable, Sendable, Identifiable {
        public let id: Group
        public let items: [Item]

        public init(id: Group, items: [Item]) {
            self.id = id
            self.items = items
        }
    }

    /// The board's list, top to bottom, a group with nothing in it left out.
    /// Needs you: what the master raised, the threads that wait on him, each
    /// limit, each failed step. Working: the running steps first (they keep
    /// their place while threads come and go), then the threads. Waiting and
    /// Landed fold (`waitingFold`, `landedFold`); an opened fold lists its
    /// rows after its line.
    public static func sections(threads: [Placed], needs: [NeedsYou], limits: [LimitRow], steps: (working: [BatchSteps.LiveStep], needs: [BatchSteps.LiveStep]), open: Opened, lookedAt: Int) -> [Section] {
        func of(_ group: Group) -> [Placed] { threads.filter { $0.group == group } }
        var out: [Section] = []

        let top = needs.map(Item.need) + of(.needs).map { .thread($0, dense: false, fresh: false) } + limits.map(Item.limit) + steps.needs.map(Item.step)
        if !top.isEmpty { out.append(Section(id: .needs, items: top)) }

        let working = steps.working.map(Item.step) + of(.working).map { .thread($0, dense: false, fresh: false) }
        if !working.isEmpty { out.append(Section(id: .working, items: working)) }

        let waiting = of(.waiting)
        if !waiting.isEmpty {
            let fold = waitingFold(waiting)
            var items = fold.shown.map { Item.thread($0, dense: true, fresh: false) }
            if !fold.rest.isEmpty {
                items.append(.fold(.queue, count: fold.rest.count, open: open.queue))
                if open.queue { items += fold.rest.map { .thread($0, dense: true, fresh: false) } }
            }
            out.append(Section(id: .waiting, items: items))
        }

        let landed = of(.landed)
        if !landed.isEmpty {
            let fold = landedFold(landed, lookedAt: lookedAt)
            var items = fold.shown.map { Item.thread($0, dense: true, fresh: fold.fresh.contains($0.id)) }
            if !fold.earlier.isEmpty {
                items.append(.fold(.landed, count: fold.earlier.count, open: open.landed))
                if open.landed { items += fold.earlier.map { .thread($0, dense: true, fresh: false) } }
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

    /// The subagents under each row that wait on him, by row key: a
    /// question or an approval of a subagent is his alone, so it is the one
    /// agent line the phone's board keeps (the working ones are in the
    /// thread). A row with none is absent.
    public static func waitingAgents(_ rows: [Row], sessionsOf: (String?) -> [SessionMeta]) -> [String: [AgentLine]] {
        rowAgentLines(rows, sessionsOf: sessionsOf).compactMapValues { agents in
            let waiting = agents.lines.filter { $0.status == .waiting }
            return waiting.isEmpty ? nil : waiting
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
        StatusDetail.text(digest?.todos?.first { $0.status == .inProgress }?.content)
    }

    /// The notes' State line, else the last words.
    static func summaryLine(_ digest: BoardDigest?) -> String? {
        StatusDetail.text(digest?.state) ?? StatusDetail.text(digest?.last)
    }

    /// The thread types whose rows carry the task tally: the ones that work through a task list toward a branch.
    static let tallyTypes: Set<ThreadType> = [.implementation, .orchestration]

    /// A row's state and what that state is about (rowBody.ts `rowStatus`):
    /// while working the thread's own status (the first line under its
    /// notes' State, which a review's round and score ride too), else the
    /// task in hand or the activity; the question or the approval while
    /// waiting; the failure; what it watches or waits for in the queue; what
    /// a paused thread was doing; for the child that blocks the batch's end
    /// the reason; when it landed; else a research thread's summary once
    /// done. A detail ends without a full stop.
    static func rowStatus(_ placed: Placed, time: (Int) -> String) -> (state: RowState, detail: String) {
        let meta = placed.row.meta
        let digest = placed.digest
        let state = rowState(placed.row.status, agentsOut: meta?.background?.agents.isEmpty == false)
        let activity = meta?.activity?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let implementation = placed.row.threadType == .implementation
        let why = StatusDetail.sentenceStart(StatusDetail.text(placed.blocked))
        let detail: String?
        switch state {
        case .working:
            detail = StatusDetail.text(digest?.state) ?? (implementation ? taskInHand(digest) : nil) ?? StatusDetail.text(meta?.statusDetail) ?? activity
        case .waiting:
            detail = StatusDetail.text(digest?.question) ?? (activity.isEmpty ? nil : "Approve \(activity)")
        case .failed:
            detail = StatusDetail.text(digest?.failure) ?? StatusDetail.text(meta?.failure?.summary) ?? why
        case .watching:
            let phrase = WatchWords.watchPhrase(meta?.background)
            detail = StatusDetail.text(meta?.statusDetail) ?? (phrase.isEmpty ? nil : phrase) ?? StatusDetail.of(status: .watching, statusDetail: nil, activity: activity)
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

    /// A settled thread whose branch the batch has not landed.
    public static let notLanded = "Not landed"

    /// What a board row's line says, as the row draws it: the mark's state,
    /// the state's word where the group's heading does not say it, the
    /// detail, and whether the detail takes the state's tone (amber or red).
    public struct BoardLine: Hashable, Sendable {
        public let state: RowState
        public let word: String?
        public let detail: String
        public let toned: Bool

        public init(state: RowState, word: String?, detail: String, toned: Bool) {
            self.state = state
            self.word = word
            self.detail = detail
            self.toned = toned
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
    /// thread's own status line, under Watching or Paused where it is not
    /// plain work. Waiting: the cause alone (`causeWords`). Landed: nothing,
    /// the clock says when; a research thread says its summary, a thread
    /// whose branch the batch never landed "Not landed". A master's line is
    /// its own status wherever it is not asking him something.
    public static func line(_ placed: Placed, hostName: String? = nil, time: (Int) -> String) -> BoardLine {
        let status = rowStatus(placed, time: time)
        let own = placed.row.meta?.isMaster == true ? (summaryLine(placed.digest) ?? "") : ""
        switch placed.group {
        case .waiting:
            let cause = placed.wait.map { causeWords($0, model: ModelName.short(placed.row.model), fallback: status.state == .queued ? status.detail : "", hostName: hostName ?? "", time: time) } ?? status.detail
            return BoardLine(state: .queued, word: nil, detail: cause, toned: false)
        case .landed:
            // "Landed 9:31 PM" is the clock's to say; what is left is a summary, or nothing. A thread that works toward
            // a branch and settled without the batch landing it says so: under this heading its time would read as a landing.
            let tallied = placed.row.threadType.map(tallyTypes.contains) ?? false
            let detail = !own.isEmpty ? own : placed.landed ? "" : !status.detail.isEmpty ? status.detail : tallied ? notLanded : ""
            return BoardLine(state: .done, word: nil, detail: detail, toned: false)
        case .needs:
            switch status.state {
            case .waiting: return BoardLine(state: .waiting, word: nil, detail: status.detail, toned: true)
            case .failed: return BoardLine(state: .failed, word: StatusWord.failed, detail: status.detail, toned: true)
            case .stopped, .paused: return BoardLine(state: status.state, word: status.state.word, detail: status.detail, toned: false)
            // Settled, yet the batch cannot end for it: his to move, so it reads as Needs you does.
            default: return BoardLine(state: .waiting, word: nil, detail: status.detail, toned: true)
            }
        case .working:
            // A master watching its batch is at its plain work: its own line needs no word before it.
            let plain = status.state == .working || (!own.isEmpty && status.state == .watching)
            return BoardLine(state: status.state, word: plain ? nil : status.state.word, detail: own.isEmpty ? status.detail : own, toned: false)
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

    /// A row's clock (rowBody.ts `rowClock`): its time in its state ("41m");
    /// for a Landed row when it settled. "" before the host says.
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

    /// "just now", "12m ago", "1h 10m ago": the status's age, short for the head's one line. `coarse` (a stale
    /// status, which shares its line with Ask) says whole hours past the first, whole days past the second day:
    /// "1h ago", "11h ago", "3d ago". The minutes say nothing once it is stale.
    public static func ageWords(ms: Int, coarse: Bool = false) -> String {
        let minutes = max(0, ms) / 60_000
        if minutes < 1 { return "just now" }
        guard coarse, minutes >= 60 else { return "\(minuteAge(ms: ms)) ago" }
        let hours = minutes / 60
        return hours < 48 ? "\(hours)h ago" : "\(hours / 24)d ago"
    }
}

/// When he last looked at a master's board on this device, kept across
/// launches (the desktop's `readLooked` / `writeLooked`): a landing after it
/// is new to him. A board never looked at starts with nothing new, so a
/// first open of a long batch is not a wall of bright rows.
public struct BoardLooks {
    let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    static func key(_ environmentId: String, _ masterId: String) -> String { "docket.board.looked.\(environmentId).\(masterId)" }

    /// nil before the first look.
    public func read(environmentId: String, masterId: String) -> Int? {
        let at = defaults.integer(forKey: Self.key(environmentId, masterId))
        return at > 0 ? at : nil
    }

    public func write(environmentId: String, masterId: String, at: Int) {
        defaults.set(at, forKey: Self.key(environmentId, masterId))
    }
}
