import Foundation
import TempCodeContract

/// A root thread with its host and its unseen mark.
public struct HostedItem: Sendable, Hashable, Identifiable {
    public var environmentId: String
    public var item: ThreadItem

    public init(environmentId: String, item: ThreadItem) {
        self.environmentId = environmentId
        self.item = item
    }

    public var id: String { "\(environmentId):\(item.id)" }
}

/// What a strip holds, the desktop's `StripScope`: a project's roots (every
/// linked copy mixed), a workspace's loose chats (every linked copy), or the
/// chats outside every workspace on every host (Chats, and Work Chats).
public struct StripScope: Sendable, Hashable {
    public enum Kind: Sendable, Hashable {
        case project(HomeProject)
        case workspaceChats(HomeWorkspace)
        /// Chats, or Work Chats: the threads in no workspace and no project.
        case chats(work: Bool)
    }

    /// Where New thread starts: the scope's lead copy.
    public struct Lead: Sendable, Hashable {
        public var environmentId: String
        public var workspaceId: String
        public var projectId: String?
    }

    public var kind: Kind
    /// The scope's unarchived roots, every copy's, a batch thread left to its master.
    public var roots: [HostedItem]
    public var lead: Lead?
    /// The key the live row's order is saved under (`stripScopeKey`): a
    /// linked project's copies share their link id.
    public var key: String

    /// Each host copy's archived roots, for the Recent menu's foot; none for loose chats.
    public var archived: [HomeSections.ArchivedThreads] {
        guard case .project(let project) = kind else { return [] }
        return project.members.filter { $0.group.archivedCount > 0 }.map {
            HomeSections.ArchivedThreads(environmentId: $0.environmentId, projectId: $0.group.id, count: $0.group.archivedCount)
        }
    }

    /// What the shell's bar says: the project's name, or the workspace's for its loose chats.
    public var name: String {
        switch kind {
        case .project(let project): project.project.name
        case .workspaceChats(let workspace): workspace.name
        case .chats(let work): work ? "Work Chats" : "Chats"
        }
    }
}

/// One chip of the strip.
public struct StripChip: Sendable, Hashable, Identifiable {
    public var environmentId: String
    public var meta: SessionMeta
    /// The thread on screen is this chip's thread or one of its subagents.
    public var selected: Bool
    public var unseen: Bool
    /// On the live row (else the shelf).
    public var live: Bool
    /// The thread on screen from outside the scope: the live row's last
    /// chip, never saved into the order.
    public var outside: Bool
    /// A draft's first send whose meta has not landed (`DraftSending`): no
    /// tap, no menu, until the thread's own chip takes its place.
    public var sending = false

    public var id: String { "\(environmentId):\(meta.id)" }
}

/// What a chip's one glyph slot holds: the type glyph at rest, the status
/// mark while the thread has a state worth a mark (`marksAtRest`: working,
/// waiting, failed, paused, queued, watching, stopped, plan ready), as a
/// browser tab's favicon turns into a spinner. A shelf chip never marks.
public enum StripGlyph: Sendable, Hashable {
    case type(ThreadType)
    case status(CardState)
}

/// How a chip draws (ThreadHeaderStrip.tsx `StripChip`), pure.
public struct StripChipLook: Sendable, Hashable {
    public var glyph: StripGlyph
    /// The title in medium and primary: unread on the live row, never the
    /// selected chip (the fill already says it is on screen) nor the shelf.
    public var medium: Bool
    /// The muted "Master" after the title, on the live row.
    public var master: Bool
    /// The weight the title is drawn at: medium while unread on the live row.
    public var titleWeight: StripTitleWeight { medium ? .medium : .regular }
    /// The weight the title's room is measured at (the hidden copy the drawn
    /// title sits over): always the wider medium, whatever the drawn weight,
    /// so a chip never widens when it turns unread or read.
    public var widthWeight: StripTitleWeight { .medium }
}

/// A strip chip's title weight, as the view draws or measures it.
public enum StripTitleWeight: Sendable, Hashable {
    case regular
    case medium
}

extension StripChip {
    /// The row state the mark draws (`rowState`).
    public var state: CardState { CardState.row(meta) }

    public func look(onShelf: Bool) -> StripChipLook {
        let state = state
        return StripChipLook(
            glyph: !onShelf && state.marksAtRest ? .status(state) : .type(meta.threadType ?? .chat),
            medium: !onShelf && !selected && unseen,
            master: !onShelf && meta.isMaster == true
        )
    }
}

/// The strip as drawn: the live row in its stable order with the outside
/// chip last, then the shelf, freshest first.
public struct StripModel: Sendable, Hashable {
    public var live: [StripChip]
    public var shelf: [StripChip]

    public var selected: StripChip? { (live + shelf).first(where: \.selected) }

    /// What the strip draws of a chip: its place, its title, its look and
    /// its flags, and nothing else of its meta. A meta that changes none of
    /// these (its activity, its context level, its time) redraws no chip.
    public struct Drawn: Sendable, Hashable {
        public var id: String
        public var title: String
        public var look: StripChipLook
        public var selected: Bool
        public var live: Bool
        public var outside: Bool
        public var sending: Bool
    }

    /// The strip as drawn, live row then shelf.
    public var drawn: [Drawn] {
        live.map { Drawn(id: $0.id, title: $0.meta.title, look: $0.look(onShelf: false), selected: $0.selected, live: $0.live, outside: $0.outside, sending: $0.sending) }
            + shelf.map { Drawn(id: $0.id, title: $0.meta.title, look: $0.look(onShelf: true), selected: $0.selected, live: $0.live, outside: $0.outside, sending: $0.sending) }
    }
    /// What the order may keep: the live row less the outside chip.
    public var saveIds: [String] { live.filter { !$0.outside }.map(\.id) }

    /// The chip the row scrolls into view: the selected one, else a draft's
    /// send in flight (the thread the person just sent is where they look).
    public var scrollTarget: String? { Self.scrollTarget(live + shelf) }

    /// The same rule over one row's chips.
    public static func scrollTarget(_ chips: [StripChip]) -> String? {
        chips.first(where: \.selected)?.id ?? chips.first(where: \.sending)?.id
    }

    /// New Thread leads the row, in words, when no chip is live: the row's
    /// scroll is left out so nothing pushes it off the leading edge.
    public var leadsWithNewThread: Bool { live.isEmpty }

    /// Compact width, where the shelf is the Recent menu: the thread on
    /// screen keeps a chip even when it is settled, at the live row's end
    /// like an outside chip and never saved; the menu lists the rest.
    public var compact: StripModel {
        guard let index = shelf.firstIndex(where: \.selected) else { return self }
        var chip = shelf[index]
        chip.outside = true
        var rest = shelf
        rest.remove(at: index)
        return StripModel(live: live + [chip], shelf: rest)
    }
}

/// The desktop's thread strip rules (lib/threadStripModel.ts,
/// threadHeaderModel.ts, `chipThreadsOf`), pure over the hosts' metas.
public enum ThreadStrip {
    // MARK: The scope

    /// The scope of the thread a route shows (a subagent's root's), or of a
    /// project's shell; nil for any other route or an unknown thread. A thread
    /// that names a project or a workspace its host has not listed yet has none
    /// until the lists land.
    public nonisolated static func scope(for route: Route?, hosts: [HomeHostInput]) -> StripScope? {
        if case .project(let key, _, _)? = route { return scope(key: key, hosts: hosts) }
        guard case .thread(let environmentId, let sessionId, _)? = route,
              let host = hosts.first(where: { $0.environmentId == environmentId }),
              let meta = root(of: sessionId, in: host.sessions) else { return nil }
        if let projectId = meta.projectId, let project = host.projects.first(where: { $0.id == projectId }) {
            return scope(project: ProjectPairs.key(environmentId, project), hosts: hosts)
        }
        guard let workspaceId = ThreadGroups.workspaceId(of: meta, projects: host.projects, workspaces: host.workspaces) else {
            return meta.projectId == nil ? scope(chats: HomeSections.isWork(meta), hosts: hosts) : nil
        }
        return scope(workspace: environmentId, workspaceId: workspaceId, hosts: hosts)
    }

    /// Chats or Work Chats on every host: a new one starts on the computer its draft names.
    nonisolated static func scope(chats work: Bool, hosts: [HomeHostInput]) -> StripScope? {
        let halves = work ? hosts.compactMap(HomeSections.workHalf) : hosts.map(HomeSections.codeHalf)
        guard !halves.isEmpty else { return nil }
        return StripScope(
            kind: .chats(work: work),
            roots: HomeSections.mixed(halves.map { ($0.environmentId, chats($0, workspaceId: nil)) }).map { HostedItem(environmentId: $0.environmentId, item: $0.item) },
            lead: nil,
            key: work ? HomeSections.workChatsKey : HomeSections.chatsKey
        )
    }

    /// The scope a shell's key names (`StripScope.key`): Chats, Work Chats, a
    /// workspace's loose chats for a `loose:` key, else a project.
    /// A row of the one list (`WorkspaceTab.id`) is a draft in the job itself,
    /// or in the repo's own project.
    public nonisolated static func scope(key: String, hosts: [HomeHostInput]) -> StripScope? {
        if key.hasPrefix("job:") || key.hasPrefix("code:") { return scope(tab: key, hosts: hosts) }
        if key == HomeSections.chatsKey || key == HomeSections.workChatsKey { return scope(chats: key == HomeSections.workChatsKey, hosts: hosts) }
        guard key.hasPrefix(looseKeyPrefix) else { return scope(project: key, hosts: hosts) }
        // Match the key first: only the workspace it names has its chats grouped.
        guard let member = HomeSections.workspaces(of: hosts).first(where: { looseKey($0) == key })?.members[0] else { return nil }
        return scope(workspace: member.environmentId, workspaceId: member.workspace.id, hosts: hosts)
    }

    /// Where a new thread of a row starts: its home copy, in the repo's project at its own folder, the oldest.
    private nonisolated static func scope(tab key: String, hosts: [HomeHostInput]) -> StripScope? {
        let identity = WorkspaceIdentity(hosts: hosts)
        guard let tab = identity.tab(key) ?? identity.owner(key).flatMap(identity.tab) else { return nil }
        let group = tab.places.first { $0.id == key } ?? tab.group
        return scope(place: group, hosts: hosts)
    }

    /// Where a new thread of a job, or of a repo in it, starts.
    public nonisolated static func scope(place group: WorkspaceGroup, hosts: [HomeHostInput]) -> StripScope? {
        let home = group.lead
        let host = hosts.first { $0.environmentId == home.environmentId }
        let project = group.isJob ? nil : host?.projects
            .filter { !$0.archived && $0.workspaceId == home.workspace.id && $0.mode == .local && ProjectPairs.normalize($0.cwd) == ProjectPairs.normalize(home.workspace.path) }
            .min { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
        if let project { return scope(project: ProjectPairs.key(home.environmentId, project), hosts: hosts) }
        return scope(workspace: home.environmentId, workspaceId: home.workspace.id, hosts: hosts)
    }

    static let looseKeyPrefix = "loose:"

    /// A workspace's `loose:` key: its link, else its lead copy's own id.
    nonisolated static func looseKey(_ workspace: HomeWorkspace) -> String {
        let first = workspace.members[0]
        let linkId = workspace.members.lazy.compactMap(\.workspace.linkId).first
        return looseKeyPrefix + (linkId ?? "\(first.environmentId):\(first.workspace.id)")
    }

    /// The scope of a project by its key (`ProjectPairs.key`).
    public nonisolated static func scope(project key: String, hosts: [HomeHostInput]) -> StripScope? {
        guard let screen = HomeSections.project(key, hosts: hosts) else { return nil }
        let project = screen.project
        let lead = StripScope.Lead(environmentId: project.environmentId, workspaceId: project.project.workspaceId, projectId: project.project.id)
        let roots = project.threads.map { HostedItem(environmentId: $0.environmentId, item: $0.item) }
        return StripScope(kind: .project(project), roots: roots, lead: lead, key: key)
    }

    /// The loose chats of a workspace on every linked copy.
    public nonisolated static func scope(workspace environmentId: String, workspaceId: String, hosts: [HomeHostInput]) -> StripScope? {
        guard let workspace = HomeSections.workspaces(of: hosts).first(where: { $0.members.contains { $0.environmentId == environmentId && $0.workspace.id == workspaceId } }) else { return nil }
        let chats = workspace.members.map { member in
            (member.environmentId, hosts.first { $0.environmentId == member.environmentId }.map { chats($0, workspaceId: member.workspace.id) } ?? [])
        }
        let first = workspace.members[0]
        return StripScope(
            kind: .workspaceChats(workspace),
            roots: HomeSections.mixed(chats).map { HostedItem(environmentId: $0.environmentId, item: $0.item) },
            lead: .init(environmentId: first.environmentId, workspaceId: first.workspace.id, projectId: nil),
            key: looseKey(workspace)
        )
    }

    // MARK: The live rule

    /// `isLiveThread`: anything not settled and seen. Working, paused,
    /// recoverable or live work in its tree, unread, or a plan ready to
    /// build. Pinned alone is not live.
    public nonisolated static func isLive(_ item: ThreadItem) -> Bool {
        let meta = item.meta
        return (meta.status != .idle && meta.status != .done)
            || meta.treeHasLiveWork == true
            || meta.treeHasPaused == true
            || meta.treeCanContinue == true
            || item.unseen
            || planReady(meta)
    }

    /// A planning thread that settled with its plan complete (`planCompletedAt`).
    public nonisolated static func planReady(_ meta: SessionMeta) -> Bool {
        meta.threadType == .planning && meta.planCompletedAt != nil && (meta.status == .idle || meta.status == .done)
    }

    // MARK: The model

    /// The strip for `scope` with `shown` on screen: the live roots in the
    /// saved `order` (new ones joining at the end, oldest first), then the
    /// thread on screen as an outside chip when the scope does not hold it,
    /// and the settled roots on the shelf, freshest first. The thread on
    /// screen (a subagent selects its root) is selected on whichever row
    /// it sits. A selected chip already on the live row keeps its place
    /// there until another is selected, though opening it marked it seen
    /// or it settled meanwhile: the touch stand-in for the desktop's hover
    /// hold, so a tapped chip never jumps away as its thread opens.
    ///
    /// `sending` is the scope's draft send in flight: a chip at the live
    /// row's end, its glyph the working mark, never saved, selected once
    /// the new thread is on screen, gone the moment its meta lands.
    public nonisolated static func model(scope: StripScope, shown: (environmentId: String, sessionId: String)?, order: [String], hosts: [HomeHostInput], sending: DraftSending? = nil) -> StripModel {
        model(roots: scope.roots, shown: shown, order: order, hosts: hosts, sending: sending)
    }

    /// The strip of a row of the one list: every live thread of the job and its repos, or of Chats (`TabStrip.roots`).
    public nonisolated static func model(roots all: [HostedItem], shown: (environmentId: String, sessionId: String)?, order: [String], hosts: [HomeHostInput], sending: DraftSending? = nil) -> StripModel {
        var shownRoot: (environmentId: String, meta: SessionMeta, unseen: Bool)?
        if let shown, let host = hosts.first(where: { $0.environmentId == shown.environmentId }), let meta = root(of: shown.sessionId, in: host.sessions) {
            shownRoot = (shown.environmentId, meta, ThreadGroups.isUnseen(meta, seen: host.seen, floor: host.floor))
        }
        func isShown(_ environmentId: String, _ id: String) -> Bool {
            shownRoot.map { $0.environmentId == environmentId && $0.meta.id == id } ?? false
        }
        let roots = all.filter { !$0.item.meta.archived && $0.item.meta.parentId == nil }.sorted(by: freshestFirst)
        var live: [StripChip] = []
        var shelf: [StripChip] = []
        let held = Set(order)
        for root in roots {
            let selected = isShown(root.environmentId, root.item.meta.id)
            let isLive = isLive(root.item) || (selected && held.contains(root.id))
            let chip = StripChip(environmentId: root.environmentId, meta: root.item.meta, selected: selected, unseen: root.item.unseen, live: isLive, outside: false)
            if isLive { live.append(chip) } else { shelf.append(chip) }
        }
        let ordered = orderChips(order, live.map { ($0.id, $0.meta.updatedAt) })
        let byId = Dictionary(uniqueKeysWithValues: live.map { ($0.id, $0) })
        var row = ordered.compactMap { byId[$0] }
        if let shownRoot, !shownRoot.meta.archived, !roots.contains(where: { $0.environmentId == shownRoot.environmentId && $0.item.meta.id == shownRoot.meta.id }) {
            let item = ThreadItem(meta: shownRoot.meta, unseen: shownRoot.unseen)
            row.append(StripChip(environmentId: shownRoot.environmentId, meta: shownRoot.meta, selected: true, unseen: shownRoot.unseen, live: isLive(item), outside: true))
        }
        if let sending, !landed(sending, hosts: hosts) {
            let selected = sending.sessionId.map { id in shown.map { $0.environmentId == sending.environmentId && $0.sessionId == id } ?? false } ?? false
            row.append(StripChip(environmentId: sending.environmentId, meta: sending.standIn, selected: selected, unseen: false, live: true, outside: true, sending: true))
        }
        return StripModel(live: row, shelf: shelf)
    }

    /// The sent draft's thread is in its host's list: its own chip takes over.
    public nonisolated static func landed(_ sending: DraftSending, hosts: [HomeHostInput]) -> Bool {
        guard let id = sending.sessionId else { return false }
        return hosts.first { $0.environmentId == sending.environmentId }?.sessions.contains { $0.id == id } ?? false
    }

    /// `orderChips`: the ids already in `order` keep their places, the ones
    /// gone drop out, new ones join at the end oldest first. A state change
    /// never moves a chip.
    public nonisolated static func orderChips(_ order: [String], _ chips: [(id: String, updatedAt: Int)]) -> [String] {
        let present = Set(chips.map(\.id))
        let kept = order.filter(present.contains)
        let known = Set(kept)
        let added = chips.filter { !known.contains($0.id) }.sorted { ($0.updatedAt, $0.id) < ($1.updatedAt, $1.id) }.map(\.id)
        return kept + added
    }

    /// The root of `id` by the parentId chain over `sessions`; nil when `id` is unknown.
    public nonisolated static func root(of id: String, in sessions: [SessionMeta]) -> SessionMeta? {
        // Most threads are roots: one scan, no map.
        guard let start = sessions.first(where: { $0.id == id }) else { return nil }
        guard start.parentId != nil else { return start }
        let byId = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var at: SessionMeta? = start
        var hops = 0
        while let parent = at?.parentId, let next = byId[parent], hops < 64 {
            at = next
            hops += 1
        }
        return at
    }

    private nonisolated static func freshestFirst(_ a: HostedItem, _ b: HostedItem) -> Bool {
        (a.item.meta.updatedAt, a.item.meta.id, a.environmentId) > (b.item.meta.updatedAt, b.item.meta.id, b.environmentId)
    }

    private nonisolated static func chats(_ host: HomeHostInput, workspaceId: String?) -> [ThreadItem] {
        ThreadGroups.group(host.sessions, projects: host.projects, workspaces: host.workspaces, workspaceId: workspaceId, seen: host.seen, floor: host.floor).chats
    }
}

/// What a thread's strip holds: every root of the row of the one list it is in, and what they were read from.
/// Pure over the hosts' lists; two equal ones draw the same strip, so a push to another job's thread moves nothing
/// (`KeptScope`).
public struct TabStrip: Sendable, Equatable {
    /// The row's key, which the strip's order is saved under.
    public var key: String
    public var name: String
    /// The row's threads, a batch's left to its master, with the thread on screen and the draft's own.
    public var hosts: [HomeHostInput]
    public var order: [String]
    public var sending: DraftSending?
    /// Every master, wherever it runs: its batch's threads are on its board, not in a strip.
    private var masters: Set<String>

    /// `key` is whatever the shell was opened by; the thread on screen says its own row.
    public init?(key: String, shown: (environmentId: String, sessionId: String)?, hosts: [HomeHostInput], identity: WorkspaceIdentity, order: (String) -> [String], sending: DraftSending? = nil) {
        let own = shown.flatMap { shown -> String? in
            guard let host = hosts.first(where: { $0.environmentId == shown.environmentId }), let root = ThreadStrip.root(of: shown.sessionId, in: host.sessions) else { return nil }
            return identity.tab(of: root, on: host)
        }
        guard let tab = own ?? identity.resolve(key, hosts: hosts) else { return nil }
        let chats = tab == HomeSections.chatsKey || tab == HomeSections.workChatsKey
        self.key = chats ? HomeSections.chatsKey : tab
        name = chats ? "Chats" : identity.tab(tab)?.label ?? ""
        self.order = order(self.key)
        self.sending = sending
        masters = Set(hosts.lazy.flatMap(\.sessions).filter { $0.isMaster == true && !$0.archived }.map(\.id))
        let row = self.key
        self.hosts = hosts.map { host in
            var out = host
            let index = Dictionary(host.projects.map { ($0.id, $0.workspaceId) }, uniquingKeysWith: { a, _ in a })
            out.sessions = host.sessions.filter { meta in
                if shown?.environmentId == host.environmentId, shown?.sessionId == meta.id { return true }
                if sending?.environmentId == host.environmentId, sending?.sessionId == meta.id { return true }
                guard meta.parentId == nil else { return false }
                let workspaceId = meta.projectId.flatMap { index[$0] } ?? meta.workspaceId
                let at = identity.tab(ofWorkspace: workspaceId.map { WorkspaceRef(host: host.environmentId, workspaceId: $0) },
                                      from: meta.linkFrom.map { WorkspaceRef(host: $0.host, workspaceId: $0.workspaceId) }, scope: meta.scope, hasProject: meta.projectId != nil)
                return at == row || (chats && at == HomeSections.workChatsKey && host.workOn)
            }
            return out
        }
        // A subagent on screen stands in its root's strip: the climb needs the rows between.
        if let shown, let at = self.hosts.firstIndex(where: { $0.environmentId == shown.environmentId }), let all = hosts.first(where: { $0.environmentId == shown.environmentId })?.sessions {
            var held = Set(self.hosts[at].sessions.map(\.id))
            var next = all.first { $0.id == shown.sessionId }?.parentId
            while let id = next, held.insert(id).inserted, let meta = all.first(where: { $0.id == id }) {
                self.hosts[at].sessions.append(meta)
                next = meta.parentId
            }
        }
    }

    public var roots: [HostedItem] {
        hosts.flatMap { host in
            host.sessions.lazy.filter { meta in
                meta.parentId == nil && !(meta.masterId.map { $0 != meta.id && masters.contains($0) } ?? false)
            }.map { HostedItem(environmentId: host.environmentId, item: ThreadItem(meta: $0, unseen: ThreadGroups.isUnseen($0, seen: host.seen, floor: host.floor))) }
        }
    }

    public func model(shown: (environmentId: String, sessionId: String)?) -> StripModel {
        ThreadStrip.model(roots: roots, shown: shown, order: order, hosts: hosts, sending: sending)
    }

    /// Each project's finished threads he archived, for the Recent menu's foot: one row a repo and computer that has any.
    public var archived: [HomeSections.ArchivedThreads] {
        hosts.flatMap { host in
            Dictionary(grouping: host.sessions.lazy.filter { $0.archived && $0.parentId == nil }.compactMap(\.projectId)) { $0 }
                .map { HomeSections.ArchivedThreads(environmentId: host.environmentId, projectId: $0.key, count: $0.value.count) }
                .sorted { ($0.count, $0.projectId) > ($1.count, $1.projectId) }
        }
    }
}

/// The live row's order per scope key, the desktop's saved strip order: the
/// first 64 chip ids of each scope, and a scope not drawn for 30 days
/// forgotten. Persisted in UserDefaults by `ThreadStripStore`.
public struct StripOrders: Codable, Sendable, Hashable {
    public struct Entry: Codable, Sendable, Hashable {
        public var ids: [String]
        /// When the scope was last drawn, ms.
        public var seenAt: Int
    }

    public static let maxIds = 64
    public static let maxAgeMs = 30 * 24 * 3_600 * 1_000

    public var entries: [String: Entry] = [:]

    public init() {}

    public func order(_ key: String) -> [String] { entries[key]?.ids ?? [] }

    /// The order drawn for `key` at `now`; true when anything changed. Old scopes leave.
    @discardableResult
    public mutating func save(_ key: String, ids: [String], now: Int) -> Bool {
        let entry = Entry(ids: Array(ids.prefix(Self.maxIds)), seenAt: now)
        let before = entries
        entries[key] = entry
        entries = entries.filter { now - $0.value.seenAt <= Self.maxAgeMs }
        return entries != before
    }
}

/// `StripOrders` in UserDefaults under one key.
@MainActor
public final class ThreadStripStore {
    public static let defaultsKey = "strip.order.v1"
    public static let shared = ThreadStripStore()
    private let defaults: UserDefaults
    public private(set) var orders: StripOrders

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        orders = defaults.data(forKey: Self.defaultsKey).flatMap { try? JSONDecoder().decode(StripOrders.self, from: $0) } ?? StripOrders()
    }

    public func order(_ key: String) -> [String] { orders.order(key) }

    /// Saves what the strip drew for `key`; writes only on a change.
    public func save(_ key: String, model: StripModel, now: Int = Int(Date().timeIntervalSince1970 * 1_000)) {
        let ids = model.saveIds
        if orders.order(key) == ids, let seen = orders.entries[key]?.seenAt, now - seen < 24 * 3_600 * 1_000 { return }
        guard orders.save(key, ids: ids, now: now), let data = try? JSONEncoder().encode(orders) else { return }
        defaults.set(data, forKey: Self.defaultsKey)
    }
}

/// The desktop's `activeLanding` (lib/projectLanding.ts): the thread a
/// scope comes back to over its remembered one, the most recent active root
/// of the scope on any linked copy (working, waiting, paused, queued or
/// watching) by its last event, else when it went busy, else when it was
/// made. A batch thread stands in for its master, whose board is where the
/// person watches it; a subagent never counts. Nil when nothing is active,
/// or when the thread on screen is already in the scope: a thread turning
/// active never takes the person's place.
public enum ProjectLanding {
    public struct Landing: Sendable, Hashable {
        public var environmentId: String
        public var meta: SessionMeta
    }

    public nonisolated static func active(scope: StripScope, hosts: [HomeHostInput], shown: (environmentId: String, sessionId: String)? = nil) -> Landing? {
        let inScope = Set(scope.roots.map(\.id))
        if let shown, let host = hosts.first(where: { $0.environmentId == shown.environmentId }),
           let root = ThreadStrip.root(of: shown.sessionId, in: host.sessions), inScope.contains("\(shown.environmentId):\(root.id)") {
            return nil
        }
        var best: Landing?
        var bestAt = Int.min
        for root in scope.roots {
            let candidates = [root.item] + root.item.children.filter { $0.meta.masterId == root.item.meta.id }
            for item in candidates where !item.meta.archived && isActive(item.meta) {
                // A batch thread lands on its master.
                let lands = item.meta.masterId == root.item.meta.id ? root.item.meta : item.meta
                let at = item.meta.lastEventAt ?? item.meta.busySince ?? item.meta.createdAt
                if at > bestAt {
                    best = Landing(environmentId: root.environmentId, meta: lands)
                    bestAt = at
                }
            }
        }
        return best
    }

    /// `rowState` is working, waiting, paused, queued or watching.
    public nonisolated static func isActive(_ meta: SessionMeta) -> Bool {
        if meta.status == .paused || meta.treeHasPaused == true { return true }
        if meta.status == .waiting, meta.treeCanContinue != true { return true }
        if meta.treeHasLiveWork != true, meta.status == .error || meta.treeCanContinue == true { return false }
        if ThreadStrip.planReady(meta) { return false }
        let settled = meta.status == .idle || meta.status == .done
        if settled, !(meta.background?.agents ?? []).isEmpty { return true }
        if settled, meta.treeHasLiveWork == true { return true }
        switch meta.status {
        case .running, .starting, .waiting, .paused, .queued, .watching: return true
        default: return false
        }
    }
}

/// When the strip draws its Recent menu: compact, for the shelf or the
/// archive; split, where the shelf is its own row, for the archive alone.
public enum ThreadStripRules {
    public static func showsRecent(split: Bool, shelf: Bool, archived: Bool, prototypes: Bool = false) -> Bool {
        archived || prototypes || (!split && shelf)
    }
}
