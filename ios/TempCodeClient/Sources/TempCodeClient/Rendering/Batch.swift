import Foundation
import TempCodeContract

// The master board's selectors (the desktop's surfaces/threads/master/
// useMasterModel.ts, steps.ts, rulesEdit.ts, boardActions.ts), pure over the
// wire's `BatchState` and `SessionMeta`, so the phone's board draws exactly
// what the desktop's does and every rule is tested without a host. Nothing
// here knows a step by name. The groups, the folds and a row's line are
// BoardModel.swift; the timeline is BoardTimeline.swift.

// MARK: - the board

public enum MasterBoard {
    /// The metas the board's rows are made from: this device's session list, and the board answer's children
    /// for the ones the list does not hold (a long batch outruns the list). The list's metas are the live ones.
    public static func metas(listed: [SessionMeta], answered: [SessionMeta]) -> [SessionMeta] {
        guard !answered.isEmpty else { return listed }
        let held = Set(listed.map(\.id))
        return listed + answered.filter { !held.contains($0.id) }
    }

    /// Unarchived root threads carrying this master's id, oldest first (masterChildrenOf).
    public static func children(of masterId: String, in metas: [SessionMeta]) -> [SessionMeta] {
        metas
            .filter { $0.masterId == masterId && $0.parentId == nil && !$0.archived }
            .sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
    }

    /// A child on another host, from `BatchState.children`, with its host's meta when that host is paired.
    public struct RemoteChild: Hashable, Sendable {
        public let child: BatchChild
        public let meta: SessionMeta?

        public init(child: BatchChild, meta: SessionMeta?) {
            self.child = child
            self.meta = meta
        }

        public var status: SessionStatus { meta.map(MasterBoard.judged) ?? SessionStatus(rawValue: child.status) }
        public var threadType: ThreadType? { meta?.threadType ?? child.threadType.map(ThreadType.init(rawValue:)) }
        public var title: String { meta?.title ?? child.title }
        public var model: String { meta?.model ?? child.model }
        public var provider: ProviderId { meta?.provider ?? ProviderId(rawValue: child.provider) }
        public var createdAt: Int { meta?.createdAt ?? child.seenAt.map { Int($0) } ?? 0 }
        /// The key `landed`, `pending` and `held` use for a remote child.
        public var batchKey: String { "\(child.environmentId):\(child.sessionId)" }
    }

    public enum Source: Hashable, Sendable {
        case local(SessionMeta)
        case remote(RemoteChild)
    }

    /// One row of the board: a local child (a build folded with the plan it
    /// came from), or a child on another host.
    public struct Row: Hashable, Sendable, Identifiable {
        public var id: String { key }
        /// The plan's id when a plan started the build, else the thread's (a remote row: its batchKey).
        public let key: String
        public let source: Source
        /// The planning thread the build came from, when it is in this batch (local rows only).
        public let plan: SessionMeta?
        /// The plan's title, else the thread's.
        public let title: String
        /// The thread's own id on its host.
        public let sessionId: String
        /// nil = this host.
        public let environmentId: String?
        public let status: SessionStatus
        public let threadType: ThreadType?
        public let provider: ProviderId
        public let model: String
        /// The local meta, or the paired remote one.
        public let meta: SessionMeta?
        public let createdAt: Int
        /// A remote row whose host is out of reach.
        public let linkDown: Bool

        public init(key: String, source: Source, plan: SessionMeta?, title: String, sessionId: String, environmentId: String?, status: SessionStatus, threadType: ThreadType?, provider: ProviderId, model: String, meta: SessionMeta?, createdAt: Int, linkDown: Bool) {
            self.key = key
            self.source = source
            self.plan = plan
            self.title = title
            self.sessionId = sessionId
            self.environmentId = environmentId
            self.status = status
            self.threadType = threadType
            self.provider = provider
            self.model = model
            self.meta = meta
            self.createdAt = createdAt
            self.linkDown = linkDown
        }

        /// The key `landed`, `pending` and `held` use for this row.
        public var batchKey: String {
            if let environmentId { return "\(environmentId):\(sessionId)" }
            return sessionId
        }

        static func local(_ child: SessionMeta, plan: SessionMeta?, key: String? = nil) -> Row {
            Row(key: key ?? plan?.id ?? child.id, source: .local(child), plan: plan, title: (plan?.title.isEmpty == false ? plan?.title : nil) ?? child.title, sessionId: child.id, environmentId: nil, status: MasterBoard.judged(child), threadType: child.threadType, provider: child.provider, model: child.model, meta: child, createdAt: (plan ?? child).createdAt, linkDown: false)
        }

        static func remote(_ remote: RemoteChild) -> Row {
            Row(key: remote.batchKey, source: .remote(remote), plan: nil, title: remote.title, sessionId: remote.child.sessionId, environmentId: remote.child.environmentId, status: remote.status, threadType: remote.threadType, provider: remote.provider, model: remote.model, meta: remote.meta, createdAt: remote.createdAt, linkDown: remote.child.linkDown == true)
        }
    }

    /// foldRows: a build whose planThreadId names a thread of the same batch
    /// keeps its key. A planner back at work gets its own title and a separate
    /// row. `all` is the whole store so an archived plan still lends its
    /// title. Remote children append as their own rows (never folded),
    /// oldest first with the locals by createdAt.
    public static func foldRows(children: [SessionMeta], all: [SessionMeta], masterId: String, remote: [RemoteChild] = []) -> [Row] {
        // Found in one pass of the store: a search of it for each build costs a big batch a frame at every push.
        let named = Set(children.compactMap(\.planThreadId))
        let plans = named.isEmpty ? [:] : Dictionary(all.lazy.filter { named.contains($0.id) }.map { ($0.id, $0) }) { first, _ in first }
        func planOf(_ build: SessionMeta) -> SessionMeta? {
            guard let planId = build.planThreadId, let plan = plans[planId] else { return nil }
            return plan.masterId == masterId && plan.parentId == nil ? plan : nil
        }
        var taken = Set<String>()
        var planners: [Row] = []
        var rows: [Row] = []
        for child in children {
            // A plan that started several builds lends its row to the first (children come oldest first); each
            // later build is a row of its own, so no two rows share a key.
            let plan = planOf(child).flatMap { taken.contains($0.id) ? nil : $0 }
            if let plan { taken.insert(plan.id) }
            if let plan, group(status: judged(plan), agentsOut: plan.background?.agents.isEmpty == false, wait: nil, blocked: false) != .landed {
                planners.append(.local(plan, plan: nil, key: "planner:\(plan.id)"))
                rows.append(.local(child, plan: nil, key: plan.id))
            } else {
                rows.append(.local(child, plan: plan))
            }
        }
        rows = rows.filter { !taken.contains($0.sessionId) } + planners
        rows += remote.map(Row.remote)
        return rows.sorted { ($0.createdAt, $0.key) < ($1.createdAt, $1.key) }
    }

    /// `state.children` minus this host's, each with the paired host's meta when `metaOf` finds one.
    public static func remoteChildren(_ state: BatchState, localHost: String, metaOf: (String, String) -> SessionMeta?) -> [RemoteChild] {
        (state.children ?? [])
            .filter { $0.environmentId != localHost }
            .map { RemoteChild(child: $0, meta: metaOf($0.environmentId, $0.sessionId)) }
    }

    /// The status a row is judged by (rowBody.ts `judgedStatus`). A turn that failed leaves its thread idle with the
    /// failure still to continue: the tab and the thread's own page read that as failed, and so does the board, never
    /// as a thread that finished.
    static func judged(_ meta: SessionMeta) -> SessionStatus {
        (meta.status == .idle || meta.status == .done) && meta.treeCanContinue == true && meta.treeHasPaused != true ? .error : meta.status
    }

    // MARK: agents

    /// One subagent under a board row (the desktop's master/agentSummary.ts):
    /// what it is and what it is doing, in the row's own words (`whatLine`
    /// over `Fleet.line`, from its meta alone). `environmentId` is the row's
    /// host, nil for this one.
    public struct AgentLine: Hashable, Sendable, Identifiable {
        public let id: String
        public let environmentId: String?
        public let title: String
        public let status: SessionStatus
        public let agentType: AgentType
        public let what: WhatLine?
        /// It waits on him and he put that away by hand (`NeedCleared.own`): its row asks nothing for it.
        public let cleared: Bool

        public init(id: String, environmentId: String?, title: String, status: SessionStatus, agentType: AgentType, what: WhatLine?, cleared: Bool = false) {
            self.id = id
            self.environmentId = environmentId
            self.title = title
            self.status = status
            self.agentType = agentType
            self.what = what
            self.cleared = cleared
        }

        /// At work: starting, running, or watching what it started.
        public var works: Bool { status == .starting || status == .running || status == .watching }
    }

    /// A row's live subagents as lines, the person's first and capped at
    /// `agentLineCap`; the live ones past the cap and the settled ones are
    /// counted in one quiet line.
    public struct RowAgents: Hashable, Sendable {
        public let lines: [AgentLine]
        public let more: Int
        /// How many of the ones past the cap wait on the person.
        public let moreWaiting: Int
        public let done: Int

        public init(lines: [AgentLine], more: Int, moreWaiting: Int, done: Int) {
            self.lines = lines
            self.more = more
            self.moreWaiting = moreWaiting
            self.done = done
        }

        /// "2 more, 3 done"; nil when every agent has a line.
        public var tail: String? {
            let parts = [more > 0 ? "\(more) more" : nil, done > 0 ? "\(done) done" : nil].compactMap { $0 }
            return parts.isEmpty ? nil : parts.joined(separator: ", ")
        }
    }

    /// The most lines a row lists.
    public static let agentLineCap = 3

    /// Waiting, failed, working (watching too), then paused and queued; the
    /// rest (idle, done, stopped) are settled.
    static func agentLineRank(_ status: SessionStatus) -> Int? {
        switch status {
        case .waiting: 0
        case .error: 1
        case .starting, .running, .watching: 2
        case .paused, .queued: 3
        default: nil
        }
    }

    /// The desktop's digestLine with no digest: an agent's line from its
    /// meta alone, its activity and its failure.
    static func metaLine(_ m: SessionMeta) -> Fleet.Line {
        switch m.status {
        case .error:
            return Fleet.Line(StatusDetail.text(m.failure?.summary) ?? "Failed", tone: .danger)
        case .waiting:
            return Fleet.Line(StatusWord.needsYou, tone: .warning, detail: StatusDetail.of(m))
        default:
            return Fleet.line(status: m.status, items: [], activity: m.activity, statusDetail: m.statusDetail, busyWith: m.busyWith)
        }
    }

    /// The live agents as lines (oldest first within a rank), capped; nil
    /// when none is live, so a row whose agents all settled shows nothing.
    public static func rowAgents(_ agents: [SessionMeta], environmentId: String? = nil, cap: Int = agentLineCap) -> RowAgents? {
        var ranked: [(meta: SessionMeta, rank: Int)] = []
        for m in agents {
            if let rank = agentLineRank(m.status) { ranked.append((m, rank)) }
        }
        guard !ranked.isEmpty else { return nil }
        ranked.sort { (a, b) -> Bool in a.rank != b.rank ? a.rank < b.rank : a.meta.createdAt < b.meta.createdAt }
        let live: [SessionMeta] = ranked.map(\.meta)
        let rest: ArraySlice<SessionMeta> = live.dropFirst(cap)
        let moreWaiting = rest.filter { (m: SessionMeta) -> Bool in m.status == .waiting }.count
        let lines: [AgentLine] = live.prefix(cap).map { (m: SessionMeta) -> AgentLine in
            let what = whatLine(status: m.status, activity: m.activity, statusDetail: m.statusDetail, busyWith: m.busyWith, updatedAt: m.updatedAt, line: metaLine(m), landed: false)
            return AgentLine(id: m.id, environmentId: environmentId, title: m.title, status: m.status, agentType: m.agentType, what: what, cleared: m.status == .waiting && NeedCleared.own(m))
        }
        return RowAgents(lines: lines, more: rest.count, moreWaiting: moreWaiting, done: agents.count - live.count)
    }

    /// Every unarchived session under `rootId` in `index` (children by parent
    /// id, archived ones included so their own children still count).
    public static func subtree(of rootId: String, index: [String: [SessionMeta]]) -> [SessionMeta] {
        var out: [SessionMeta] = []
        var seen: Set<String> = [rootId]
        var stack = [rootId]
        while let id = stack.popLast() {
            for meta in index[id] ?? [] where seen.insert(meta.id).inserted {
                stack.append(meta.id)
                if !meta.archived { out.append(meta) }
            }
        }
        return out
    }

    /// Each row's live agents by row key, from one parent index per host: a
    /// far row reads its own host's sessions (`sessionsOf(environmentId)`,
    /// nil = this host); a row with no live agents is absent.
    public static func rowAgentLines(_ rows: [Row], cap: Int = agentLineCap, sessionsOf: (String?) -> [SessionMeta]) -> [String: RowAgents] {
        var indexes: [String: [String: [SessionMeta]]] = [:]
        var out: [String: RowAgents] = [:]
        for row in rows {
            let host = row.environmentId ?? ""
            if indexes[host] == nil {
                indexes[host] = Dictionary(grouping: sessionsOf(row.environmentId).filter { $0.parentId != nil }, by: { $0.parentId ?? "" })
            }
            let index = indexes[host] ?? [:]
            if let agents = rowAgents(subtree(of: row.sessionId, index: index), environmentId: row.environmentId, cap: cap) { out[row.key] = agents }
        }
        return out
    }

    // MARK: words

    /// "Implementation", "Plan", "Project plan", "Orchestration", "Research", "Prototype", "Chat"; "" for nil/unknown.
    public static func typeWord(_ type: ThreadType?) -> String {
        switch type {
        case .implementation?: "Implementation"
        case .planning?: "Plan"
        case .projectPlan?: "Project plan"
        case .orchestration?: "Orchestration"
        case .research?: "Research"
        case .prototype?: "Prototype"
        case .chat?: "Chat"
        default: ""
        }
    }

    /// "12:08 PM" for "Landed 12:08 PM": the app's one clock time (`TimeFormat.clock`), the locale's hour and
    /// minute in the calendar's zone; `calendar` carries the zone and locale a test fixes.
    public static func clockTime(_ ms: Int, calendar: Calendar = .current) -> String {
        TimeFormat.clock(ms, locale: calendar.locale ?? .current, timeZone: calendar.timeZone)
    }

    /// A row's status: `text` in its tone, and with a `detail` the state's
    /// word (medium) before it (regular, secondary), two texts as
    /// `Fleet.Line` draws them.
    public struct WhatLine: Hashable, Sendable {
        public let text: String
        public let tone: Fleet.Tone
        public let detail: String?
        /// `text` leads one sentence the detail ends (`Fleet.Line.lead`).
        public let lead: Bool

        public init(text: String, tone: Fleet.Tone, detail: String? = nil, lead: Bool = false) {
            self.text = text
            self.tone = tone
            self.detail = StatusDetail.text(detail)
            self.lead = lead
        }

        init(_ line: Fleet.Line) {
            self.init(text: line.text, tone: line.tone, detail: line.detail, lead: line.lead)
        }

        public var line: Fleet.Line { Fleet.Line(text, tone: tone, detail: detail, lead: lead) }
    }

    /// rowBody.ts whatLine: waiting/error → `line` when it has text; paused →
    /// "Paused"; queued/starting/running → what the host says the state is
    /// about (`statusDetail`, else an older host's activity past its lead)
    /// else line.text, muted; watching → the host's busy line (`busyWith`),
    /// else an older host's subject after "Waiting on", its lead as the text
    /// (`Fleet.Line.busy`), never "Watching"; stopped → "Stopped"; else
    /// "Landed hh:mm" when landed, else nil.
    public static func whatLine(status: SessionStatus, activity: String?, statusDetail: String? = nil, busyWith: SessionMeta.BusyWith? = nil, updatedAt: Int, line: Fleet.Line, landed: Bool, calendar: Calendar = .current) -> WhatLine? {
        switch status {
        case .waiting, .error:
            return line.text.isEmpty ? nil : WhatLine(text: line.text, tone: line.tone, detail: line.detail)
        case .paused:
            return WhatLine(text: "Paused", tone: .muted)
        case .watching:
            return WhatLine(.busy(StatusDetail.text(busyWith?.line) ?? RunWords.olderWatchLine(StatusDetail.of(status: status, statusDetail: statusDetail, activity: activity))))
        case .queued, .starting, .running:
            let own = StatusDetail.of(status: status, statusDetail: statusDetail, activity: activity)
            return WhatLine(text: own ?? line.text, tone: .muted, detail: own == nil ? line.detail : nil)
        case .stopped:
            return WhatLine(text: "Stopped", tone: .muted)
        default:
            return landed ? WhatLine(text: "Landed \(clockTime(updatedAt, calendar: calendar))", tone: .muted) : nil
        }
    }

    public struct Tally: Hashable, Sendable {
        public let done: Int
        public let total: Int

        public init(done: Int, total: Int) {
            self.done = done
            self.total = total
        }

        public var text: String { "\(done)/\(total)" }
    }

    /// The rules as one plain sentence from the master's step list.
    public static func rulesSentence(_ rules: BatchRules) -> String {
        let steps = rules.steps
        let merges = steps.contains { $0.kind == .land }
        let landing = !merges
            ? "The branches are left unmerged"
            : rules.land == .allAtOnce
                ? "Branches land together once every thread is done"
                : "Branches land as they finish"
        let after = steps.filter { $0.kind != .land }.map { step in
            let name = step.name.trimmingCharacters(in: .whitespacesAndNewlines)
            return name.isEmpty ? step.id : name
        }
        let first = after.isEmpty ? "\(landing), nothing runs after." : "\(landing), then \(listWords(after))."
        let then = rules.then == .archiveChildren ? "Then the threads are archived." : "Then you are notified."
        return "\(first) \(then)"
    }

    /// One name alone, "A and B", "A, B and C".
    static func listWords(_ parts: [String]) -> String {
        if parts.count <= 1 { return parts.joined() }
        return "\(parts.dropLast().joined(separator: ", ")) and \(parts[parts.count - 1])"
    }

}

extension BatchState {
    /// The batch nobody has run yet: the default rules (land, gate, release), three pending steps, nothing landed.
    public static func empty(masterId: String) -> BatchState {
        let specs = [
            BatchStepSpec(id: "land", name: "Land", kind: .land),
            BatchStepSpec(id: "gate", name: "Gate", kind: .gate),
            BatchStepSpec(id: "release", name: "Release", kind: .release)
        ]
        return BatchState(
            masterId: masterId,
            rules: BatchRules(land: .asTheyFinish, steps: specs, then: .notify),
            steps: specs.map { BatchStep(id: $0.id, name: $0.name, kind: $0.kind, status: .pending, detail: "", at: nil, log: []) },
            landed: [],
            pending: [],
            held: [],
            blocked: nil,
            finishedAt: nil
        )
    }
}

// MARK: - the steps

public enum BatchSteps {
    public struct LiveStep: Hashable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let kind: BatchStepKind
        public let run: String?
        public let status: BatchStepStatus
        public let detail: String
        public let startedAt: Int?
        public let endedAt: Int?
        public let progress: BatchStep.Progress?
        public let log: [String]
        public let resolved: Bool

        public init(id: String, name: String, kind: BatchStepKind, run: String? = nil, status: BatchStepStatus, resolved: Bool = false, detail: String = "", startedAt: Int? = nil, endedAt: Int? = nil, progress: BatchStep.Progress? = nil, log: [String] = []) {
            self.id = id
            self.name = name
            self.kind = kind
            self.run = run
            self.status = status
            self.resolved = resolved
            self.detail = detail
            self.startedAt = startedAt
            self.endedAt = endedAt
            self.progress = progress
            self.log = log
        }
    }

    /// The rules' list as written (an empty list is empty: "nothing runs after").
    public static func specs(_ rules: BatchRules) -> [BatchStepSpec] { rules.steps }

    /// The spec of a step the state names: the rules' row, else one made from
    /// the id (its kind when the id is one, else a shell step).
    static func spec(of id: String, in specs: [BatchStepSpec]) -> BatchStepSpec {
        if let spec = specs.first(where: { $0.id == id }) { return spec }
        let kind = BatchStepKind(rawValue: id)
        if case .unknown = kind { return BatchStepSpec(id: id, name: id, kind: .shell) }
        return BatchStepSpec(id: id, name: id, kind: kind)
    }

    static func ended(_ status: BatchStepStatus) -> Bool {
        status == .passed || status == .failed || status == .skipped
    }

    /// steps.ts liveSteps: the state's steps in the state's order, each
    /// described by the state's own name and kind (an older host's blank
    /// name falls to the rules' row for the id, else a spec made from the
    /// id); a land step with no progress borrows landed of (landed + pending)
    /// when > 0; then every rules step the state lacks, pending at the end.
    public static func liveSteps(_ state: BatchState) -> [LiveStep] {
        let specs = specs(state.rules)
        var seen = Set<String>()
        var out: [LiveStep] = []
        for step in state.steps {
            seen.insert(step.id)
            let spec = spec(of: step.id, in: specs)
            let kind: BatchStepKind = { if case .unknown = step.kind { return spec.kind } else { return step.kind } }()
            let status: BatchStepStatus = step.status == .unknown("done") ? .passed : step.status
            let started = step.startedAt ?? (status == .running ? step.at : nil)
            let endedAt = step.endedAt ?? (ended(status) ? step.at : nil)
            var progress = step.progress
            if progress == nil, kind == .land {
                let total = state.landed.count + state.pending.count
                if total > 0 { progress = BatchStep.Progress(done: state.landed.count, total: total) }
            }
            out.append(LiveStep(id: step.id, name: step.name.isEmpty ? spec.name : step.name, kind: kind, run: spec.run, status: status, resolved: step.resolved == true, detail: step.detail, startedAt: started, endedAt: endedAt, progress: progress, log: step.log))
        }
        for spec in specs where !seen.contains(spec.id) {
            out.append(LiveStep(id: spec.id, name: spec.name, kind: spec.kind, run: spec.run, status: .pending))
        }
        return out
    }

    /// "4m 12s" finished, the elapsed at `now` running, nil before it started.
    public static func time(_ step: LiveStep, now: Int) -> String? {
        guard let started = step.startedAt else { return nil }
        if step.status == .running { return TimeFormat.duration(ms: max(0, now - started)) }
        guard let endedAt = step.endedAt else { return nil }
        return TimeFormat.duration(ms: max(0, endedAt - started))
    }

    public struct Progress: Hashable, Sendable {
        public let count: String
        public let label: String?
        public let fraction: Double?

        public init(count: String, label: String?, fraction: Double?) {
            self.count = count
            self.label = label
            self.fraction = fraction
        }
    }

    /// "3 of 7" + label + 3/7; total 0 → count "3", fraction nil.
    public static func progress(_ step: LiveStep) -> Progress? {
        guard let p = step.progress else { return nil }
        let label = p.label?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard p.total > 0 else { return Progress(count: "\(p.done)", label: label.flatMap { $0.isEmpty ? nil : $0 }, fraction: nil) }
        return Progress(count: "\(p.done) of \(p.total)", label: label.flatMap { $0.isEmpty ? nil : $0 }, fraction: min(1, Double(p.done) / Double(p.total)))
    }

    /// The running step, else a failed one not in `folded`, else nil.
    public static func consoleStep(_ steps: [LiveStep], folded: Set<String>) -> LiveStep? {
        steps.first { $0.status == .running } ?? steps.first { $0.status == .failed && !folded.contains($0.id) }
    }

    /// The last `limit` console lines, oldest first.
    public static func tail(_ log: [String], limit: Int = 200) -> [String] {
        log.count > limit ? Array(log.suffix(limit)) : log
    }

    /// "failed" / "skipped" / nil.
    public static func statusWord(_ status: BatchStepStatus) -> String? {
        switch status {
        case .failed: "failed"
        case .skipped: "skipped"
        default: nil
        }
    }

    /// Stop reaches a running shell or publish step (batch.ts stopStep); a gate or release runs to its end.
    public static func stoppable(_ step: LiveStep) -> Bool {
        step.status == .running && (step.kind == .shell || step.kind == .publish)
    }

    /// What the console's follow keys on: the count and the newest line (the
    /// log is a 200-line ring, so the count alone stalls once full).
    public static func logKey(_ log: [String]) -> String {
        "\(log.count)|\(log.last ?? "")"
    }
}

// MARK: - editing the rules

public enum RulesEdit {
    public static let kindLabel: [BatchStepKind: String] = [
        .land: "Merge the branches",
        .gate: "Gate the merged tree",
        .release: "Release",
        .publish: "Publish the Mac release",
        .deploy: "Deploy to the box",
        .shell: "Shell command"
    ]

    public static let kindOrder: [BatchStepKind] = [.land, .gate, .release, .publish, .deploy, .shell]

    /// The kinds the list may still take: one of each built-in kind, any number of shell steps.
    public static func addableKinds(_ steps: [BatchStepSpec]) -> [BatchStepKind] {
        let taken = Set(steps.map(\.kind))
        return kindOrder.filter { $0 == .shell || !taken.contains($0) }
    }

    /// What a built-in step is called until the person renames it; a shell step is named by hand.
    public static func defaultName(_ kind: BatchStepKind) -> String {
        if kind == .shell { return "" }
        return kindLabel[kind]?.split(separator: " ").first.map(String.init) ?? kind.rawValue
    }

    /// The muted line under a step's name: its kind's label, or a shell step's command.
    public static func stepLine(_ spec: BatchStepSpec) -> String {
        if spec.kind == .shell {
            let run = spec.run?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return run.isEmpty ? "no command" : run
        }
        return kindLabel[spec.kind] ?? spec.kind.rawValue
    }

    /// The line under a step named `name`, or nil when it would say the name
    /// again ("Release" over "Release"): the same words, case and the ends'
    /// spaces aside, as the desktop's `sameWords`.
    public static func stepLine(_ spec: BatchStepSpec, under name: String) -> String? {
        let line = stepLine(spec)
        let words = { (text: String) in text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
        return words(line) == words(name) ? nil : line
    }

    /// An id no step in the list has: the kind, then kind-2, kind-3.
    public static func newStepId(_ kind: BatchStepKind, in steps: [BatchStepSpec]) -> String {
        let taken = Set(steps.map(\.id))
        if !taken.contains(kind.rawValue) { return kind.rawValue }
        var n = 2
        while taken.contains("\(kind.rawValue)-\(n)") { n += 1 }
        return "\(kind.rawValue)-\(n)"
    }

    public struct ShellDraft: Hashable, Sendable {
        public var name = ""
        public var run = ""
        public var cwd = ""

        public init(name: String = "", run: String = "", cwd: String = "") {
            self.name = name
            self.run = run
            self.cwd = cwd
        }
    }

    static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    public static func add(_ kind: BatchStepKind, to steps: [BatchStepSpec], shell: ShellDraft? = nil) -> [BatchStepSpec] {
        let id = newStepId(kind, in: steps)
        let step: BatchStepSpec
        if kind == .shell {
            let cwd = trimmed(shell?.cwd ?? "")
            step = BatchStepSpec(id: id, name: trimmed(shell?.name ?? ""), kind: .shell, run: trimmed(shell?.run ?? ""), cwd: cwd.isEmpty ? nil : cwd)
        } else {
            step = BatchStepSpec(id: id, name: defaultName(kind), kind: kind)
        }
        return steps + [step]
    }

    /// The List's onMove shape: the rows at `from` land before the row that
    /// was at `to` (SwiftUI's `move(fromOffsets:toOffset:)`, which this
    /// package has no SwiftUI for).
    public static func move(_ steps: [BatchStepSpec], from: IndexSet, to: Int) -> [BatchStepSpec] {
        let moving = from.filter { $0 < steps.count }.map { steps[$0] }
        var rest = steps.enumerated().filter { !from.contains($0.offset) }.map(\.element)
        let at = min(rest.count, max(0, to - from.filter { $0 < to }.count))
        rest.insert(contentsOf: moving, at: at)
        return rest
    }

    /// By id, never by index.
    public static func remove(_ steps: [BatchStepSpec], ids: Set<String>) -> [BatchStepSpec] {
        steps.filter { !ids.contains($0.id) }
    }

    public static func rename(_ steps: [BatchStepSpec], id: String, to name: String) -> [BatchStepSpec] {
        steps.map { step in
            guard step.id == id else { return step }
            return BatchStepSpec(id: step.id, name: name, kind: step.kind, run: step.run, cwd: step.cwd, when: step.when)
        }
    }

    static func plainId(_ id: String) -> Bool {
        guard let first = id.unicodeScalars.first, first.isASCII, first.properties.isAlphabetic || (first.value >= 48 && first.value <= 57) else { return false }
        return id.unicodeScalars.dropFirst().allSatisfy { scalar in
            scalar.isASCII && (scalar.properties.isAlphabetic || (scalar.value >= 48 && scalar.value <= 57) || scalar == "_" || scalar == "." || scalar == "-")
        }
    }

    /// contract-batch.ts stepsProblem, ported with its exact messages.
    public static func stepsProblem(_ steps: [BatchStepSpec]) -> String? {
        var ids = Set<String>()
        var kinds = Set<BatchStepKind>()
        for step in steps {
            if !plainId(step.id) { return "step id \"\(step.id)\" must be letters, digits, dots, dashes or underscores" }
            if ids.contains(step.id) { return "step id \"\(step.id)\" is used twice" }
            ids.insert(step.id)
            if step.kind == .shell {
                if trimmed(step.run ?? "").isEmpty { return "shell step \"\(step.id)\" has no run" }
            } else {
                if kinds.contains(step.kind) { return "two \(step.kind.rawValue) steps; one per built-in kind" }
                kinds.insert(step.kind)
                if let run = step.run, !run.isEmpty { return "step \"\(step.id)\" is \(step.kind.rawValue), which takes no run" }
            }
        }
        return nil
    }

    /// Every step named, within the contract's lengths and stepsProblem nil (Save).
    public static func stepsValid(_ steps: [BatchStepSpec]) -> Bool {
        guard steps.count <= 32 else { return false }
        for step in steps {
            let name = trimmed(step.name)
            if name.isEmpty || name.count > 80 { return false }
            if step.id.isEmpty || step.id.count > 64 { return false }
            if (step.run?.count ?? 0) > 4_000 { return false }
            if (step.cwd?.count ?? 0) > 2_000 { return false }
        }
        return stepsProblem(steps) == nil
    }

    /// A shell draft the Add button takes: a name and a command.
    public static func shellDraftValid(_ draft: ShellDraft) -> Bool {
        !trimmed(draft.name).isEmpty && !trimmed(draft.run).isEmpty
    }

    /// The whole rules the sheet saves: land, the edited steps, then, the trimmed summary (nil when empty).
    public static func rules(land: BatchLand, steps: [BatchStepSpec], then: BatchThen, summary: String) -> BatchRules {
        let line = trimmed(summary)
        return BatchRules(land: land, steps: steps, then: then, summary: line.isEmpty ? nil : line)
    }

    /// What `batch.setRules` takes: every field of `rules` set (the partial is the whole).
    public static func params(masterId: String, rules: BatchRules) -> Methods.BatchSetRules.Params {
        .init(masterId: masterId, rules: .init(land: rules.land, steps: rules.steps, then: rules.then, summary: rules.summary))
    }
}

// MARK: - the board's switches

public enum BoardActions {
    /// A batch switch some threads refused: the alert's title says what did
    /// not happen to how many ("Couldn't pause 2 threads"), its message why
    /// (the first refusal, with its thread's title). The limits strip's two
    /// presses resume, the fallback's as Opus (the desktop's toast words).
    public static func failureWords(_ action: Methods.SessionBatch.Params.Action, failed: Int, firstTitle: String, firstError: String) -> (title: String, message: String) {
        let verb = switch action {
        case .pause: "pause"
        case .resume, .continueLimit, .continueAsFallback: "resume"
        case .stop: "stop"
        case .unqueue: "remove"
        case .archive: "archive"
        case .unknown: "change"
        }
        let how = switch action {
        case .continueAsFallback: " as Opus"
        case .unqueue: " from the queue"
        default: ""
        }
        return ("Couldn't \(verb) \(failed) \(failed == 1 ? "thread" : "threads")\(how)", "\(firstTitle): \(firstError)")
    }

    public enum Which: String, Sendable {
        case done, all

        var wire: Methods.BatchArchive.Params.Which {
            switch self {
            case .done: .done
            case .all: .all
            }
        }
    }

    /// What Archive all or Archive done says beyond what was archived (the board's `archiveToasts`): the threads
    /// not archived (`failed`, the first's reason), threads out of the batch whose host is out of reach, which Docket tries to
    /// archive there when the host answers, if at rest (`away`), far starts an older host took without answering, out of the batch here alone
    /// with their outcome there unknown (`unknown`), and threads at work again that stay (`left`). Nil when all that
    /// was asked was archived.
    public static func archiveWords(_ result: SessionBatchResult) -> String? {
        var words: [String] = []
        if let first = result.failed.first {
            // The host's reason may come without a full stop; the sentence after it needs one.
            let reason = first.error.trimmingCharacters(in: .whitespaces)
            words.append("\(result.failed.count) not archived: \(reason)\(reason.hasSuffix(".") ? "" : ".")")
        }
        let away = result.away ?? []
        if away.count == 1 {
            words.append("1 left the batch here: its host is out of reach; Docket tries to archive it there when the host answers, if at rest.")
        } else if away.count > 1 {
            words.append("\(away.count) left the batch here: their hosts are out of reach; Docket tries to archive them there when the hosts answer, if at rest.")
        }
        let unknown = result.unknown ?? []
        if unknown.count == 1 {
            words.append("1 left the batch here alone: its host runs an older Docket, so whether it started there is unknown.")
        } else if unknown.count > 1 {
            words.append("\(unknown.count) left the batch here alone: their hosts run an older Docket, so whether they started there is unknown.")
        }
        let left = result.left ?? []
        if left.count == 1 {
            words.append("1 is at work again, so it stays in the batch.")
        } else if left.count > 1 {
            words.append("\(left.count) are at work again, so they stay in the batch.")
        }
        return words.isEmpty ? nil : words.joined(separator: " ")
    }

    /// Finished, by the batch engine's rule (done, or idle after a turn); a stopped or errored row stays.
    public static func doneRows(_ rows: [MasterBoard.Row]) -> [MasterBoard.Row] {
        rows.filter { $0.status == .idle || $0.status == .done }
    }

    /// The id a row answers to in the host's batch lists: a far row as `<env>:<sessionId>`, a local one by its id.
    public static func batchId(_ row: MasterBoard.Row) -> String {
        row.environmentId.map { "\($0):\(row.sessionId)" } ?? row.sessionId
    }

    /// Finished by the host's own eligibility list when it says one (`BatchState.done`, the batch engine's
    /// `archivable`): an explicit empty list disables Archive done — an idle prototype waiting on his pick is not
    /// done, and a picked one watching its preview is, whatever their statuses say. Nil (an older host that sends no
    /// list): the status rule above stands in.
    public static func doneRows(_ rows: [MasterBoard.Row], listed: [String]?) -> [MasterBoard.Row] {
        guard let listed else { return doneRows(rows) }
        return rows.filter { listed.contains(batchId($0)) || listed.contains($0.sessionId) }
    }

    public static func pausedRows(_ rows: [MasterBoard.Row]) -> [MasterBoard.Row] {
        rows.filter { $0.status == .paused }
    }

    /// ThreadBatch.hasRunningTurn on the row's meta: this host's own, or the paired host's. A row whose host this phone
    /// is not paired with has none, and no switch reaches it.
    public static func pausableRows(_ rows: [MasterBoard.Row]) -> [MasterBoard.Row] {
        rows.filter { $0.meta.map(ThreadBatch.hasRunningTurn) ?? false }
    }

    /// The rows each host's own `session.batch` takes for the two switches (nil: the master's host), in the rows' order.
    /// A thread is switched on the host that runs it, wherever its master is.
    public static func byHost(_ rows: [MasterBoard.Row]) -> [(environmentId: String?, rows: [MasterBoard.Row])] {
        var order: [String?] = []
        var held: [String?: [MasterBoard.Row]] = [:]
        for row in rows {
            if held[row.environmentId] == nil { order.append(row.environmentId) }
            held[row.environmentId, default: []].append(row)
        }
        return order.map { ($0, held[$0] ?? []) }
    }

    public struct ConfirmCopy: Hashable, Sendable {
        public let title: String
        public let body: String
        public let confirmLabel: String

        public init(title: String, body: String, confirmLabel: String) {
            self.title = title
            self.body = body
            self.confirmLabel = confirmLabel
        }
    }

    /// "thread" / "threads".
    static func threadWord(_ n: Int) -> String { n == 1 ? "thread" : "threads" }

    /// The archive confirm's words (boardActions.ts archiveCopy). No clean-up clause (I R15):
    /// a batch archive never deletes anything.
    public static func archiveCopy(_ which: Which, count: Int) -> ConfirmCopy {
        let threads = threadWord(count)
        let title = which == .done ? "Archive \(count) done \(threads)?" : "Archive all \(count) \(threads)?"
        let body = which == .done
            ? "They leave the board and stay in the archive list. The master stays."
            : "A running thread is stopped first. Every one leaves the board and stays in the archive list. The master stays."
        return ConfirmCopy(title: title, body: body, confirmLabel: "Archive \(count)")
    }

    /// "Pause 3 running threads?" (lib/threadBatch.ts batchConfirm, scope-less).
    public static func pauseCopy(count: Int) -> ConfirmCopy {
        ConfirmCopy(
            title: "Pause \(count) running \(threadWord(count))?",
            body: "Each thread keeps its place and picks up where it was when you resume it.",
            confirmLabel: "Pause \(count)"
        )
    }

    /// The project's unarchived roots on the master's host in no batch and no master themselves, oldest first.
    public static func adoptCandidates(_ metas: [SessionMeta], master: SessionMeta) -> [SessionMeta] {
        guard let projectId = master.projectId else { return [] }
        return metas
            .filter { $0.id != master.id && $0.projectId == projectId && $0.parentId == nil && !$0.archived && $0.masterId == nil && $0.isMaster != true }
            .sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
    }

    /// The desktop's After list: every child row, oldest first.
    public static func afterChoices(_ rows: [MasterBoard.Row]) -> [MasterBoard.Row] {
        rows.sorted { ($0.createdAt, $0.key) < ($1.createdAt, $1.key) }
    }

    /// 1M is offered for a Claude model whose catalog `context` is at least 1,000,000 (catalog.ts supportsContext1m).
    public static func supportsContext1m(provider: ProviderId, model: ModelInfo?) -> Bool {
        provider == .claude && (model?.context ?? 0) >= 1_000_000
    }
}
