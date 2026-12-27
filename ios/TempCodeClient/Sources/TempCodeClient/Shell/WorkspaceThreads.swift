import Foundation
import TempCodeContract

/// A thread of a workspace, with its batch under it when it is a master: the desktop side column's `Item`
/// (src/renderer/src/oneDocket/features/sidebar/scope.ts), made from the hosts' own lists.
public struct TabThread: Sendable, Hashable, Identifiable {
    public var environmentId: String
    public var meta: SessionMeta
    /// The job or repo it runs in (`WorkspaceGroup.id`); nil for a chat, or while no list holds its workspace.
    public var place: String?
    /// It has news he has not seen, or a master holding a thread that has.
    public var unread: Bool
    /// Moved past his last look, whatever its state.
    public var unseen: Bool
    /// Something of it waits on him: a question, a failure, a stop, an agent's question under it, a master's own ask.
    public var needsYou: Bool
    /// What it needs, where its own rows do not say it: what a master raised, that it stopped, that something under it asks.
    public var why: String?
    /// He put its own need away and its status has not moved since.
    public var cleared: Bool
    /// Its state in a list: a master at rest over a batch at work reads running (`masterRunning`).
    public var status: SessionStatus
    public var children: [TabThread]

    public var id: String { "\(environmentId):\(meta.id)" }
}

/// Every thread of every computer, by the row of the one list it belongs to, with what the row says of it. The rules
/// are One Docket's: `threadWorkspace`, `unreadByTab`, `workingByTab` (identity/index.ts), the side column's order
/// (features/sidebar/scope.ts, column.ts) and what it shows (features/activity/membership.ts).
public struct WorkspaceThreads: Sendable, Equatable {
    /// What a row of the list says at its end.
    public struct Counts: Sendable, Hashable {
        /// Threads that wait on him.
        public var needs = 0
        public var unread = 0
        /// Threads at work, a master's batch counted thread by thread.
        public var working = 0

        public init(needs: Int = 0, unread: Int = 0, working: Int = 0) {
            self.needs = needs
            self.unread = unread
            self.working = working
        }

        static func + (a: Counts, b: Counts) -> Counts {
            Counts(needs: a.needs + b.needs, unread: a.unread + b.unread, working: a.working + b.working)
        }
    }

    public private(set) var roots: [String: [TabThread]] = [:]
    public private(set) var counts: [String: Counts] = [:]
    /// Which row each root is in, by `TabThread.id`.
    public private(set) var tabOf: [String: String] = [:]
    /// How many threads he archived, by row.
    public private(set) var archived: [String: Int] = [:]
    /// The newest activity in each job's own threads and each repo's.
    private var newest: [String: Int] = [:]

    public static let empty = WorkspaceThreads(hosts: [], identity: .empty)

    /// `asking`: the masters (`<host>:<id>`) that raised something only he can do, with its words (`MastersPage.why`).
    public init(hosts: [HomeHostInput], identity: WorkspaceIdentity, asking: [String: String] = [:]) {
        // One pass to index, one to climb from what waits, one to place: 1,700 threads cost a few milliseconds.
        struct Held { var host: Int; var meta: SessionMeta }
        var held: [Held] = []
        held.reserveCapacity(hosts.reduce(0) { $0 + $1.sessions.count })
        var byId: [String: Int] = [:]
        for (at, host) in hosts.enumerated() {
            for meta in host.sessions {
                guard !meta.archived else {
                    if meta.parentId == nil, let tab = identity.tab(of: meta, on: host) { archived[tab, default: 0] += 1 }
                    continue
                }
                // A moved thread can stand on both computers for a moment: the newer row is the thread.
                if let other = byId[meta.id] {
                    if held[other].meta.updatedAt < meta.updatedAt { held[other] = Held(host: at, meta: meta) }
                    continue
                }
                byId[meta.id] = held.count
                held.append(Held(host: at, meta: meta))
            }
        }

        func isMaster(_ meta: SessionMeta) -> Bool { meta.isMaster == true && meta.parentId == nil }
        /// The master whose batch a thread is of, on any computer.
        func house(_ meta: SessionMeta) -> Int? {
            guard meta.parentId == nil, let id = meta.masterId, id != meta.id, let at = byId[id], isMaster(held[at].meta) else { return nil }
            return at
        }

        // What waits on him marks every thread above it.
        var asked: Set<String> = []
        for item in held where item.meta.status == .waiting && !NeedCleared.own(item.meta) {
            var at = item.meta
            for _ in 0..<64 {
                guard let owner = at.parentId ?? at.masterId, owner != at.id, asked.insert(owner).inserted, let next = byId[owner] else { break }
                at = held[next].meta
            }
        }

        var batch: [Int: [Int]] = [:]
        var tops: [Int] = []
        for (at, item) in held.enumerated() where item.meta.parentId == nil {
            if let master = house(item.meta) { batch[master, default: []].append(at) } else { tops.append(at) }
        }
        let projects = hosts.map { host in Dictionary(host.projects.map { ($0.id, $0.workspaceId) }, uniquingKeysWith: { a, _ in a }) }
        func workspace(_ item: Held) -> WorkspaceRef? {
            (item.meta.projectId.flatMap { projects[item.host][$0] } ?? item.meta.workspaceId).map { WorkspaceRef(host: hosts[item.host].environmentId, workspaceId: $0) }
        }

        func make(_ at: Int, housed: Bool, depth: Int) -> TabThread {
            let item = held[at], meta = item.meta, host = hosts[item.host]
            let children = depth < 8 ? (batch[at] ?? []).map { make($0, housed: true, depth: depth + 1) } : []
            let unseen = meta.updatedAt > (host.seen[meta.id]?.at ?? host.floor)
            let id = "\(host.environmentId):\(meta.id)"
            let cleared = Self.ownNeed(meta) && NeedCleared.own(meta)
            let running = isMaster(meta) && (meta.status == .watching || meta.status == .idle) && children.contains(where: Self.batchAtWork)
            // A master over a batch at work reads running, and a running thread is never unread.
            let own = unseen && !running && Self.unreadCanShow(meta) && (!housed || meta.unreported == true)
            let needsYou = meta.serverAsks == true || (Self.ownNeed(meta) && !cleared) || asked.contains(meta.id) || asking[id] != nil
            // A waiting or a failed thread's own rows say what it needs (`HomeModel.needsYou`).
            let says = Self.ownNeed(meta) && meta.status != .stopped
            return TabThread(
                environmentId: host.environmentId, meta: meta, place: workspace(item).flatMap { identity.group($0)?.id },
                unread: own || children.contains(where: \.unread), unseen: unseen,
                needsYou: needsYou, why: !needsYou ? nil : asking[id] ?? (meta.status == .stopped ? StatusWord.stopped : says ? nil : MastersPage.needsAnswer),
                cleared: cleared, status: running ? .running : meta.status, children: children
            )
        }

        for at in tops {
            let item = held[at], meta = item.meta
            let from = meta.linkFrom.map { WorkspaceRef(host: $0.host, workspaceId: $0.workspaceId) }
            guard let tab = identity.tab(ofWorkspace: workspace(item), from: from, scope: meta.scope, hasProject: meta.projectId != nil) else { continue }
            let thread = make(at, housed: false, depth: 0)
            roots[tab, default: []].append(thread)
            tabOf[thread.id] = tab
            var count = counts[tab] ?? Counts()
            if thread.unread { count.unread += 1 }
            count.working += Self.work(thread)
            if Self.shows(thread) { count.needs += Self.needs(thread).count }
            counts[tab] = count
            if let place = thread.place { newest[place] = max(newest[place] ?? 0, meta.updatedAt) }
        }
    }

    /// Each row's newest activity, a repo's counted in every job that holds it: a new row's first place in the order.
    public func latest(_ identity: WorkspaceIdentity) -> [String: Int] {
        Dictionary(uniqueKeysWithValues: identity.tabs.map { tab in (tab.id, tab.places.compactMap { newest[$0.id] }.max() ?? 0) })
    }

    // MARK: The rules, one thread at a time

    /// Stopped on a usage limit: the limit's own row asks him, not the thread (`waitOf`).
    static func limited(_ meta: SessionMeta) -> Bool {
        guard let kind = meta.failure?.kind.rawValue, kind == "rate_limited" || kind == "quota" else { return false }
        return meta.status == .error || meta.status == .stopped || meta.status == .idle || meta.status == .paused
    }

    /// The thread itself needs him: it asks, failed or stopped (`ownNeedOf`).
    static func ownNeed(_ meta: SessionMeta) -> Bool {
        meta.status == .waiting || (!limited(meta) && (meta.status == .error || meta.status == .stopped))
    }

    /// Unread is said of a thread at rest, or a master watching its batch (`unreadCanShow`, `rowUnread`).
    static func unreadCanShow(_ meta: SessionMeta) -> Bool {
        let state = CardState.row(meta)
        if meta.isMaster == true, state == .watching { return true }
        // A plan ready to build is at rest too.
        return (meta.status == .idle || meta.status == .done) && (!state.marksAtRest || state == .planReady)
    }

    /// `ownWork`: its own turn or a watch, never a queue; a master rests over its batch, whose threads are the count.
    static func ownWork(_ meta: SessionMeta) -> Int {
        guard meta.parentId == nil else { return 0 }
        if meta.isMaster == true { return meta.status == .starting || meta.status == .running ? 1 : 0 }
        let busy = meta.landing == true || meta.treeHasLiveWork == true
        switch meta.status {
        case .starting, .running, .watching: return 1
        case .idle, .done: return busy ? 1 : 0
        default: return 0
        }
    }

    static func batchAtWork(_ thread: TabThread) -> Bool {
        switch thread.meta.status {
        case .starting, .running, .watching, .queued: true
        default: thread.children.contains(where: batchAtWork)
        }
    }

    /// Threads at work that a row stands for, those listed apart (`needs`) left to where they are listed.
    static func work(_ thread: TabThread, lifted: Set<String> = []) -> Int {
        thread.children.reduce(ownWork(thread.meta)) { $0 + (lifted.contains($1.id) ? 0 : work($1, lifted: lifted)) }
    }

    /// The threads of a family whose own row needs him, itself and at any depth of its batch.
    static func needs(_ thread: TabThread) -> [TabThread] {
        (thread.needsYou || (thread.status == .waiting && !thread.cleared) ? [thread] : [])
            + thread.children.filter(shows).flatMap(needs)
    }

    /// Whether a list shows a thread before he asks for the finished ones (`visibleByDefault`).
    static func shows(_ thread: TabThread) -> Bool {
        let meta = thread.meta
        if meta.isMaster == true { return true }
        if meta.serverAsks == true || limited(meta) || meta.status == .queued || meta.treeHasPaused == true { return true }
        if meta.status == .error || meta.status == .stopped { return thread.unseen || meta.treeHasLiveWork == true }
        if thread.needsYou || thread.cleared || thread.unread || meta.treeHasLiveWork == true { return true }
        return meta.status != .idle && meta.status != .done
    }

    /// Where a family stands in its place's order: a need, at work, unread, waiting, then the rest.
    static func rank(_ thread: TabThread) -> Int {
        var family = [thread]
        var at = 0
        while at < family.count { family += family[at].children; at += 1 }
        if family.contains(where: { $0.needsYou || ($0.meta.status == .waiting && !$0.cleared) }) { return 0 }
        if family.contains(where: { !limited($0.meta) && [.running, .starting, .watching].contains($0.status) }) { return 1 }
        if thread.unread { return 2 }
        if family.contains(where: { limited($0.meta) || $0.cleared || [.queued, .paused, .stopped, .error].contains($0.meta.status) }) { return 3 }
        return 5
    }

    /// A place's threads in the desktop's order: its masters lead and hold still, those at work or asking newest made
    /// first, then those at rest; the others by what they need, each kind in the order it began or, at rest, newest first.
    static func ordered(_ threads: [TabThread]) -> [TabThread] {
        threads.map { thread -> (rank: Int, stamp: Int, thread: TabThread) in
            let meta = thread.meta
            if meta.isMaster == true {
                var read = thread
                read.unread = false
                let rested = rank(read) == 5 && meta.serverAsks != true
                return rested ? (-1, -meta.updatedAt, thread) : (-2, -meta.createdAt, thread)
            }
            let rank = rank(thread)
            return (rank, rank == 2 || rank == 5 ? -meta.updatedAt : meta.busySince ?? 0, thread)
        }
        .sorted { ($0.rank, $0.stamp, $0.thread.id) < ($1.rank, $1.stamp, $1.thread.id) }
        .map(\.thread)
    }
}

// MARK: - A workspace's page

/// A job's or a repo's page, or Chats: what needs him, what runs, then each place's other threads.
public struct WorkspacePage: Sendable, Equatable {
    /// One thread's row. A master's batch is on its board; its row says how many are at work.
    public struct Row: Sendable, Hashable, Identifiable {
        public var environmentId: String
        public var meta: SessionMeta
        public var unread: Bool
        /// The repo it runs in, where the row stands apart from that repo's heading.
        public var repo: String?
        /// A master's threads at work.
        public var batch: Int
        /// It stands under "Needs you".
        public var needs = false
        /// What it needs (`TabThread.why`).
        public var why: String?

        public var id: String { "\(environmentId):\(meta.id)" }
    }

    /// The job's own threads, or one repo's.
    public struct Place: Sendable, Hashable, Identifiable {
        /// Its group's key (`WorkspaceGroup.id`), or Chats' own.
        public var id: String
        public var label: String
        /// The copy a new thread starts on; nil for chats.
        public var lead: HomeWorkspace.Member?
        /// What the list shows before he asks for more.
        public var rows: [Row]
        /// The finished threads he has read, newest first, behind one row.
        public var rest: [Row]
    }

    public var key: String
    public var label: String
    /// Nil for chats.
    public var tab: WorkspaceTab?
    public var needs: [Row]
    public var running: [Row]
    public var places: [Place]
    /// The threads he archived, on a page of their own.
    public var archived = 0

    /// A page of one place has one list and no heading.
    public var headed: Bool { places.count > 1 }
    public var isEmpty: Bool { needs.isEmpty && running.isEmpty && places.allSatisfy { $0.rows.isEmpty && $0.rest.isEmpty } && archived == 0 }

    /// Work Chats' heading on the Chats page, the desktop's words (words.ts).
    public static let acrossJobs = "Chats across jobs"
}

extension WorkspaceThreads {
    /// The page for a row of the list; nil when no computer lists it. `workOn`: some computer has Work on.
    public func page(_ key: String, identity: WorkspaceIdentity, workOn: Bool) -> WorkspacePage? {
        if key == HomeSections.chatsKey || key == HomeSections.workChatsKey {
            let across = workOn ? [(HomeSections.workChatsKey, WorkspacePage.acrossJobs)] : []
            let names = [(HomeSections.chatsKey, "Chats")] + across
            return page(HomeSections.chatsKey, "Chats", nil, names.map { ($0.0, $0.1, nil, roots[$0.0] ?? []) })
        }
        guard let tab = identity.tab(key) else { return nil }
        let places = tab.places
        var threads: [String: [TabThread]] = [:]
        let known = Set(places.map(\.id))
        for root in roots[key] ?? [] {
            threads[root.place.flatMap { known.contains($0) ? $0 : nil } ?? places[0].id, default: []].append(root)
        }
        return page(key, tab.label, tab, places.map { ($0.id, $0.label, $0.lead, threads[$0.id] ?? []) })
    }

    /// The rows of the threads he names by id, in that order, each saying the job or repo it is in; one no list holds, or
    /// that he archived, is left out.
    func rows(of ids: [String], identity: WorkspaceIdentity) -> [WorkspacePage.Row] {
        let wanted = Set(ids)
        var found: [String: WorkspacePage.Row] = [:]
        for (tab, threads) in roots {
            var family = threads, at = 0
            while at < family.count {
                let thread = family[at]
                if wanted.contains(thread.id) { found[thread.id] = row(thread, repo: identity.tab(tab)?.label ?? "Chats") }
                family += thread.children
                at += 1
            }
        }
        return ids.compactMap { found[$0] }
    }

    private func page(_ key: String, _ label: String, _ tab: WorkspaceTab?, _ sources: [(id: String, label: String, lead: HomeWorkspace.Member?, roots: [TabThread])]) -> WorkspacePage {
        var out = WorkspacePage(key: key, label: label, tab: tab, needs: [], running: [], places: [])
        let names = Dictionary(tab?.code.map { ($0.id, $0.label) } ?? [], uniquingKeysWith: { a, _ in a })
        // A repo's own page names no repo: every thread of it runs there.
        let named = sources.count > 1 && tab != nil
        var needs: [(since: Int, row: WorkspacePage.Row)] = []
        for source in sources {
            var place = WorkspacePage.Place(id: source.id, label: source.label, lead: source.lead, rows: [], rest: [])
            for thread in Self.ordered(source.roots) {
                guard Self.shows(thread) else {
                    place.rest.append(row(thread, repo: nil))
                    continue
                }
                let lifted = Self.needs(thread)
                let ids = Set(lifted.map(\.id))
                for one in lifted {
                    var asks = row(one, repo: named ? one.place.flatMap { names[$0] } : nil, lifted: ids)
                    asks.needs = true
                    asks.why = one.why
                    needs.append((one.meta.busySince ?? thread.meta.busySince ?? 0, asks))
                }
                guard !ids.contains(thread.id) else { continue }
                if Self.work(thread, lifted: ids) > 0 {
                    out.running.append(row(thread, repo: named ? thread.place.flatMap { names[$0] } : nil, lifted: ids))
                } else {
                    place.rows.append(row(thread, repo: thread.place == source.id ? nil : thread.place.flatMap { names[$0] }, lifted: ids))
                }
            }
            place.rest.sort { ($0.meta.updatedAt, $0.id) > ($1.meta.updatedAt, $1.id) }
            out.places.append(place)
        }
        out.archived = (tab == nil ? sources.map(\.id) : [key]).reduce(0) { $0 + (archived[$1] ?? 0) }
        out.needs = needs.sorted { ($0.since, $0.row.id) < ($1.since, $1.row.id) }.map(\.row)
        return out
    }

    private func row(_ thread: TabThread, repo: String?, lifted: Set<String> = []) -> WorkspacePage.Row {
        WorkspacePage.Row(environmentId: thread.environmentId, meta: thread.meta, unread: thread.unread, repo: repo,
                          batch: thread.children.reduce(0) { $0 + (lifted.contains($1.id) ? 0 : Self.work($1, lifted: lifted)) })
    }
}
