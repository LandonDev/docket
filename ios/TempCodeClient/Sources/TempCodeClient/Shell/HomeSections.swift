import Foundation
import TempCodeContract

/// One host as Home reads it: value copies of what its `EnvironmentClient`
/// holds, so the builder below is pure and the tests need no socket.
public struct HomeHostInput: Sendable, Hashable {
    public var environmentId: String
    public var name: String
    /// The host gets a status row (`HomeSections.troubled`).
    public var troubled: Bool
    /// The shell has been listed at least once this process.
    public var hasShell: Bool
    /// The pairing time (ms): threads older than it are never unseen.
    public var floor: Int
    public var workspaces: [WorkspaceMeta]
    public var projects: [ProjectMeta]
    public var sessions: [SessionMeta]
    public var seen: [String: SeenMark]
    /// The host's one-off lines (the boot-resume note); empty by default.
    public var notes: [HomeNote]
    /// The carrier's environment id for a host reached through another (the
    /// Mac through the box); nil for a host paired directly.
    public var via: String?
    /// The host's Work switch (`WorkHost.isOn`): its Work workspaces and Work Chats show only while it is on.
    public var workOn: Bool
    /// The jobs' links to repos as this host tells them (`WorkHost.links`).
    public var links: [WorkspaceLink] = []

    public init(environmentId: String, name: String, troubled: Bool = false, hasShell: Bool = true, floor: Int = 0, workspaces: [WorkspaceMeta] = [], projects: [ProjectMeta] = [], sessions: [SessionMeta] = [], seen: [String: SeenMark] = [:], notes: [HomeNote] = [], via: String? = nil, workOn: Bool = false, links: [WorkspaceLink] = []) {
        self.links = links
        self.via = via
        self.workOn = workOn
        self.environmentId = environmentId
        self.name = name
        self.troubled = troubled
        self.hasShell = hasShell
        self.floor = floor
        self.workspaces = workspaces
        self.projects = projects
        self.sessions = sessions
        self.seen = seen
        self.notes = notes
    }
}

/// A host's one-off line under its header: "3 threads resumed after restart".
public struct HomeNote: Sendable, Hashable, Identifiable {
    public var id: String
    public var text: String

    public init(id: String, text: String) {
        self.id = id
        self.text = text
    }
}

/// A workspace as Home lists it: one host's, or one copy per host when the
/// hosts linked their copies (the same `linkId`).
public struct HomeWorkspace: Sendable, Hashable, Identifiable {
    public struct Member: Sendable, Hashable {
        public var environmentId: String
        public var workspace: WorkspaceMeta

        public init(environmentId: String, workspace: WorkspaceMeta) {
            self.environmentId = environmentId
            self.workspace = workspace
        }
    }

    /// The fold key (`ProjectPairs.key`): "link:<linkId>", or "<env>:<ws>" when unlinked.
    public var id: String
    public var name: String
    public var repo: String?
    public var members: [Member]

    public init(id: String, name: String, repo: String?, members: [Member]) {
        self.id = id
        self.name = name
        self.repo = repo
        self.members = members
    }

    public var isPaired: Bool { members.count > 1 }
}

/// A project as Home lists it: one row for every host's copy of it (the same
/// `linkId`), its threads mixed by recency. The lead member (the first host
/// in registry order) is the one the header's plus and menu act on.
public struct HomeProject: Sendable, Hashable, Identifiable {
    public struct Member: Sendable, Hashable {
        public var environmentId: String
        public var group: ProjectGroup

        public init(environmentId: String, group: ProjectGroup) {
            self.environmentId = environmentId
            self.group = group
        }
    }

    /// The fold key (`ProjectPairs.key`): "link:<linkId>", or "<env>:<project id>".
    public var id: String
    public var members: [Member]

    public init(id: String, members: [Member]) {
        self.id = id
        self.members = members
    }

    /// The lead copy: what the header draws.
    public var project: ProjectMeta { members[0].group.project }
    public var environmentId: String { members[0].environmentId }
    public var isLinked: Bool { members.count > 1 }
    /// Newest thread activity across every copy.
    public var latest: Int { members.map(\.group.latest).max() ?? 0 }
    /// Every copy's live roots, pinned first, then newest first, each with its host.
    public var threads: [(environmentId: String, item: ThreadItem)] {
        HomeSections.mixed(members.map { ($0.environmentId, $0.group.threads) })
    }
    public var threadCount: Int { members.reduce(0) { $0 + $1.group.threads.count } }
}

/// A session with the host it lives on.
public struct HostedSession: Sendable, Hashable, Identifiable {
    public var environmentId: String
    public var meta: SessionMeta

    public init(environmentId: String, meta: SessionMeta) {
        self.environmentId = environmentId
        self.meta = meta
    }

    public var id: String { "\(environmentId):\(meta.id)" }
}

/// The desktop rail's one mark per workspace (or project), loudest first:
/// paused, needs you (waiting on an answer, or failed), working, unread,
/// else none. The rules are useProjectSignals.ts `workspaceRailStatuses`
/// over projectCardModel.ts `projectCardStatus`, so the phone and the
/// desktop never disagree about a workspace.
public enum RailStatus: Sendable, Hashable {
    case paused(count: Int)
    case needsYou(count: Int)
    /// The working roots, newest first: the row names the first.
    case busy(running: [HostedSession])
    case unread(count: Int)

    /// Threads in the dominant bucket.
    public var count: Int {
        switch self {
        case .paused(let count), .needsYou(let count), .unread(let count): count
        case .busy(let running): running.count
        }
    }

    /// The dominant bucket over a set of roots; nil when nothing is going on.
    /// `seen` and `floor` give each root's host's seen marks and pairing time.
    public static func of(_ roots: [HostedSession], seen: (String) -> [String: SeenMark], floor: (String) -> Int) -> RailStatus? {
        var paused = 0, waiting = 0, failed = 0, unread = 0
        var running: [HostedSession] = []
        for root in roots {
            let meta = root.meta
            let canContinue = meta.treeCanContinue == true
            let liveWork = meta.treeHasLiveWork == true
            if meta.status == .paused || meta.treeHasPaused == true {
                paused += 1
                continue
            }
            if meta.status != .waiting, !canContinue, meta.status == .running || meta.status == .starting || liveWork {
                running.append(root)
            }
            if !canContinue, meta.status == .waiting { waiting += 1 }
            if !liveWork, meta.status == .error || canContinue { failed += 1 }
            if !canContinue, !liveWork, ThreadGroups.isUnseen(meta, seen: seen(root.environmentId), floor: floor(root.environmentId)) { unread += 1 }
        }
        if paused > 0 { return .paused(count: paused) }
        if waiting + failed > 0 { return .needsYou(count: waiting + failed) }
        if !running.isEmpty { return .busy(running: running.sorted { ($0.meta.updatedAt, $0.id) > ($1.meta.updatedAt, $1.id) }) }
        if unread > 0 { return .unread(count: unread) }
        return nil
    }
}

extension RailStatus {
    /// What a rail row draws of the status, and nothing more: a busy row names its newest working thread and
    /// counts the rest, so a working thread's age, context or activity moving draws no row again.
    public enum Shown: Sendable, Hashable {
        case paused(count: Int)
        case needsYou(count: Int)
        case busy(firstTitle: String, extraCount: Int)
        case unread(count: Int)
    }

    public var shown: Shown {
        switch self {
        case .paused(let count): .paused(count: count)
        case .needsYou(let count): .needsYou(count: count)
        case .busy(let running): .busy(firstTitle: running.first?.meta.title ?? "", extraCount: max(running.count - 1, 0))
        case .unread(let count): .unread(count: count)
        }
    }
}

/// One row of a thread list: a thread at its depth (0 a root, 1 a subagent
/// or a master's batch thread, 2 a batch thread's subagent), or the dim
/// "n more" row for the settled children left out.
public enum ShellRow: Sendable, Hashable, Identifiable {
    case thread(environmentId: String, ThreadItem, depth: Int)
    case more(environmentId: String, root: SessionMeta, hidden: Int)

    public var id: String {
        switch self {
        case .thread(let env, let item, _): "thread:\(env):\(item.id)"
        case .more(let env, let root, _): "more:\(env):\(root.id)"
        }
    }

    public var environmentId: String {
        switch self {
        case .thread(let env, _, _), .more(let env, _, _): env
        }
    }
}

/// Home's three levels, shaped like the desktop's sidebar: the workspaces
/// with their state (the far-left column), one workspace's project cards
/// and its stray chats (the middle sidebar), and one
/// project's every thread. Pure over value inputs, so each screen's body is
/// one ForEach over stable ids.
public enum HomeSections {
    /// The key of the "Chats" entry: the threads outside every workspace.
    public static let chatsKey = "chats"
    /// Settled children shown under a row before the "n more" row.
    public static let settledShown = 3

    /// How long a reconnecting host waits before it gets a row: the thread's
    /// status line and the desktop's `DEGRADED_GRACE_MS` alike, so a blink
    /// changes nothing on screen.
    public nonisolated static let holdMs: Double = 1_500

    /// A host that gets a status row: refused or offline at once; between
    /// retries, or not reached since launch (connecting with a retry pending),
    /// once it has been so for `holdMs` (`awayMs`, how long the transport has
    /// been in its state; nil counts as long enough). A host the box relays
    /// whose relay says it is locked, asleep or unreachable gets no row: its
    /// foot row's detail line already says that, in one word.
    public nonisolated static func troubled(_ status: EnvironmentStatus, awayMs: Double? = nil, relay: RelayState? = nil) -> Bool {
        if let relay, relay != .available { return false }
        let held = (awayMs ?? holdMs) >= holdMs
        switch status.transport {
        case .unauthorized, .offline: return true
        case .reconnecting: return held
        case .connecting: return held && status.nextRetryAt != nil && status.attempts > 0
        case .open, .suspended: return false
        }
    }

    // MARK: Level 1, Home: the workspaces

    /// One row of Home: a workspace (every linked copy as one), or the Chats entry.
    public struct Entry: Sendable, Hashable, Identifiable {
        public enum Kind: Sendable, Hashable {
            case workspace(HomeWorkspace)
            case chats
            /// Work Chats: Work threads outside every Work workspace (milestone 46).
            case workChats
        }

        /// The workspace's key (`ProjectPairs.key`), or `chatsKey`.
        public var id: String
        public var kind: Kind
        public var status: RailStatus?
        /// The hosts the entry spans, for the offline tint.
        public var environmentIds: [String]
    }

    /// A row and the next draw the same: the same entry, workspace and hosts, and the same status as the row
    /// shows it (`RailStatus.shown`). What only the sessions behind it moved (an age, a context figure, an
    /// activity line) draws no row again.
    public nonisolated static func rendersSame(_ a: Entry, _ b: Entry) -> Bool {
        a.id == b.id && a.kind == b.kind && a.environmentIds == b.environmentIds && a.status?.shown == b.status?.shown
    }

    /// Two Homes that draw the same screen: every entry and Work's entry `rendersSame`, the host lines equal.
    public nonisolated static func rendersSame(_ a: Home, _ b: Home) -> Bool {
        a.hosts == b.hosts
            && a.entries.count == b.entries.count && zip(a.entries, b.entries).allSatisfy { pair in rendersSame(pair.0, pair.1) }
            && a.work.count == b.work.count && zip(a.work, b.work).allSatisfy { pair in rendersSame(pair.0, pair.1) }
    }

    /// A host's own lines on Home: its status row while in trouble, its
    /// one-off notes, and the empty state when it lists nothing.
    public struct HostLines: Sendable, Hashable, Identifiable {
        public var environmentId: String
        public var name: String
        public var status: Bool
        public var notes: [HomeNote]
        /// No workspace and no chat: a spinner until `listed`, then the fact.
        public var nothing: Bool
        public var listed: Bool

        public var id: String { environmentId }
    }

    public struct Home: Sendable, Hashable {
        public var entries: [Entry]
        public var hosts: [HostLines]
        /// The Work band (milestone 46): Work Chats, then a Work workspace per job.
        /// Empty while every host's Work switch is off, so Home is what it was.
        public var work: [Entry] = []
    }

    /// Work Chats' entry key.
    public static let workChatsKey = "work-chats"

    /// A workspace is Work's when its row says so; a thread is Work's when its scope does (never the switch).
    nonisolated static func isWork(_ workspace: WorkspaceMeta) -> Bool { workspace.kind == .work }
    nonisolated static func isWork(_ session: SessionMeta) -> Bool { session.scope == .work }

    /// A host as the code half of Home reads it: no Work workspace and no Work thread.
    nonisolated static func codeHalf(_ host: HomeHostInput) -> HomeHostInput {
        var host = host
        host.workspaces.removeAll(where: isWork)
        host.sessions.removeAll(where: isWork)
        return host
    }

    /// A host as the Work band reads it, or nil while its switch is off.
    nonisolated static func workHalf(_ host: HomeHostInput) -> HomeHostInput? {
        guard host.workOn else { return nil }
        var host = host
        host.workspaces.removeAll { !isWork($0) }
        host.sessions.removeAll { !isWork($0) }
        return host
    }

    public nonisolated static func home(hosts all: [HomeHostInput]) -> Home {
        let hosts = all.map(codeHalf)
        // A host the box relays folds under the box's own row while the box is in trouble:
        // one card says the box is down, not one per host behind it.
        let troubledIds = Set(hosts.filter(\.troubled).map(\.environmentId))
        let placed = Placed(hosts)
        let lines = hosts.map { host in
            HostLines(
                environmentId: host.environmentId,
                name: host.name,
                status: host.troubled && !(host.via.map(troubledIds.contains) ?? false),
                notes: host.notes,
                nothing: host.workspaces.isEmpty && !(placed.byHost[host.environmentId]?.loose ?? false),
                listed: host.hasShell
            )
        }

        var entries: [Entry] = []
        let chats = placed.roots(hosts.map(\.environmentId), workspaceId: nil)
        // Always, so a first chat outside every workspace has a place to start from, as Work Chats does.
        if !hosts.isEmpty {
            entries.append(Entry(id: chatsKey, kind: .chats, status: placed.status(chats), environmentIds: hosts.map(\.environmentId)))
        }
        for workspace in workspaces(of: hosts) {
            let threads = workspace.members.flatMap { placed.roots([$0.environmentId], workspaceId: $0.workspace.id) }
            entries.append(Entry(id: workspace.id, kind: .workspace(workspace), status: placed.status(threads), environmentIds: workspace.members.map(\.environmentId)))
        }
        return Home(entries: entries, hosts: lines, work: work(all.compactMap(workHalf)))
    }

    /// The Work band: Work Chats (always, so a first Work Chat has a place to
    /// start from), then each Work workspace, each with its status.
    nonisolated static func work(_ hosts: [HomeHostInput]) -> [Entry] {
        guard !hosts.isEmpty else { return [] }
        let placed = Placed(hosts)
        let chats = placed.roots(hosts.map(\.environmentId), workspaceId: nil)
        var entries = [Entry(id: workChatsKey, kind: .workChats, status: placed.status(chats), environmentIds: hosts.map(\.environmentId))]
        for workspace in workspaces(of: hosts) {
            let threads = workspace.members.flatMap { placed.roots([$0.environmentId], workspaceId: $0.workspace.id) }
            entries.append(Entry(id: workspace.id, kind: .workspace(workspace), status: placed.status(threads), environmentIds: workspace.members.map(\.environmentId)))
        }
        return entries
    }

    // MARK: Level 2, a workspace: its project cards, then the stray chats

    /// The "n archived projects" row of one host's copy.
    public struct ArchivedProjects: Sendable, Hashable, Identifiable {
        public var environmentId: String
        public var workspace: WorkspaceMeta
        public var count: Int

        public var id: String { "\(environmentId):\(workspace.id)" }
    }

    public struct WorkspaceScreen: Sendable, Hashable {
        /// Nil for the Chats entry.
        public var workspace: HomeWorkspace?
        /// Each project as its card (`ProjectCards.card`), latest activity first.
        public var projects: [ProjectCard]
        /// The threads with no project, every one of them, newest first.
        public var chats: [ShellRow]
        public var archivedProjects: [ArchivedProjects]

        public var isEmpty: Bool { projects.isEmpty && chats.isEmpty && archivedProjects.isEmpty }
    }

    /// The workspace screen for an entry's key; nil when no host lists it.
    /// `shown` is the thread on screen, which no card reads as unread.
    public nonisolated static func workspace(_ key: String, hosts all: [HomeHostInput], shown: (environmentId: String, sessionId: String)? = nil) -> WorkspaceScreen? {
        // Chats is code's; Work Chats is Work's; a workspace's own threads are what its row says.
        let hosts = key == workChatsKey ? all.compactMap(workHalf) : key == chatsKey ? all.map(codeHalf) : all
        if key == chatsKey || key == workChatsKey {
            let chats = hosts.map { host in
                (host.environmentId, ThreadGroups.group(host.sessions, projects: host.projects, workspaces: host.workspaces, workspaceId: nil, seen: host.seen, floor: host.floor).chats)
            }
            return WorkspaceScreen(workspace: nil, projects: [], chats: rows(mixed(chats)), archivedProjects: [])
        }
        guard let workspace = workspaces(of: hosts).first(where: { $0.id == key }) else { return nil }
        var chats: [(String, [ThreadItem])] = []
        var projects: [(String, ProjectGroup)] = []
        var archived: [ArchivedProjects] = []
        for member in workspace.members {
            guard let host = hosts.first(where: { $0.environmentId == member.environmentId }) else { continue }
            let groups = ThreadGroups.group(host.sessions, projects: host.projects, workspaces: host.workspaces, workspaceId: member.workspace.id, seen: host.seen, floor: host.floor)
            chats.append((host.environmentId, groups.chats))
            projects += groups.projects.map { (host.environmentId, $0) }
            if !groups.archived.isEmpty { archived.append(ArchivedProjects(environmentId: host.environmentId, workspace: member.workspace, count: groups.archived.count)) }
        }
        let linked = fold(projects, key: { ProjectPairs.key($0, $1.project) }, own: { "\($0):\($1.project.id)" }) { key, members in
            HomeProject(id: key, members: members.map { HomeProject.Member(environmentId: $0.0, group: $0.1) })
        }
        .sorted { ($0.latest, $0.id) > ($1.latest, $1.id) }
        let cards = linked.map { ProjectCards.card($0, shown: shown) }
        return WorkspaceScreen(workspace: workspace, projects: cards, chats: rows(mixed(chats)), archivedProjects: archived)
    }

    /// What Work Chats says while it has no chat: empty only once every Work computer
    /// that can answer has listed its threads whole.
    public enum WorkChatsEmpty: Sendable, Hashable {
        /// A Work computer still connecting or listing: a spinner, never "No Work Chats" before its list.
        case reading
        /// A Work computer that answers could not list its threads: its failed row says so (`workChatsFailed`), and
        /// nothing says the list is empty.
        case failed
        /// Every Work computer that answers listed none; `away` names the ones that cannot answer, why the list may
        /// be empty.
        case empty(away: [String])
    }

    /// A Work computer as Work Chats waits on it: `listed` once its first thread list landed this run, `failed`
    /// while its last list did not finish (`EnvironmentClient.shellListFailed`), `away` while it cannot answer
    /// (troubled, or a relayed computer asleep or out of reach).
    public typealias WorkChatsHost = (name: String, listed: Bool, failed: Bool, away: Bool)

    /// `hosts`: the Work computers (`workOn`).
    public nonisolated static func workChatsEmpty(_ hosts: [WorkChatsHost]) -> WorkChatsEmpty {
        if hosts.contains(where: { !$0.listed && !$0.away }) { return .reading }
        if workChatsFailed(hosts) != nil { return .failed }
        return .empty(away: hosts.filter { $0.away }.map { $0.name })
    }

    /// The failed row over Work Chats, above any chats already on the phone: the computers that answer but could
    /// not list ("Couldn’t list chats on the box."), or nil. One that cannot answer is the empty line's, not this.
    public nonisolated static func workChatsFailed(_ hosts: [WorkChatsHost]) -> String? {
        let failed = hosts.filter { $0.listed && $0.failed && !$0.away }.map { $0.name }
        guard !failed.isEmpty else { return nil }
        return "Couldn’t list chats on \(WorkSearch.nameInLine(ComputersState.names(failed)))."
    }

    // MARK: Level 3, a project: every thread

    /// The "n archived" row of one host's copy.
    public struct ArchivedThreads: Sendable, Hashable, Identifiable {
        public var environmentId: String
        public var projectId: String
        public var count: Int

        public var id: String { "\(environmentId):\(projectId)" }
    }

    public struct ProjectScreen: Sendable, Hashable {
        public var project: HomeProject
        /// The live threads (`isActive`), pinned first.
        public var active: [ShellRow]
        /// Settled and seen: the rest, newest first.
        public var dormant: [ShellRow]
        public var archived: [ArchivedThreads]

        public var isEmpty: Bool { active.isEmpty && dormant.isEmpty && archived.isEmpty }
    }

    /// The project screen for a project row's key (`HomeProject.id`); nil when no host lists it.
    public nonisolated static func project(_ key: String, hosts: [HomeHostInput]) -> ProjectScreen? {
        var members: [HomeProject.Member] = []
        for host in hosts {
            let env = host.environmentId
            guard let project = host.projects.first(where: { ProjectPairs.key(env, $0) == key }) ?? host.projects.first(where: { "\(env):\($0.id)" == key }) else { continue }
            let groups = ThreadGroups.group(host.sessions, projects: host.projects, workspaces: host.workspaces, workspaceId: project.workspaceId, seen: host.seen, floor: host.floor)
            if let group = (groups.projects + groups.archived).first(where: { $0.id == project.id }) {
                members.append(HomeProject.Member(environmentId: env, group: group))
            }
        }
        guard !members.isEmpty else { return nil }
        let project = HomeProject(id: key, members: members)
        let threads = project.threads
        return ProjectScreen(
            project: project,
            active: rows(threads.filter { isActive($0.item) }),
            dormant: rows(threads.filter { !isActive($0.item) }),
            archived: members.filter { $0.group.archivedCount > 0 }.map { ArchivedThreads(environmentId: $0.environmentId, projectId: $0.group.id, count: $0.group.archivedCount) }
        )
    }

    // MARK: The rules

    /// `ThreadGroups.isLive`: what the middle sidebar keeps in view.
    public nonisolated static func isActive(_ item: ThreadItem) -> Bool {
        ThreadGroups.isLive(item)
    }

    /// Roots of several hosts in the order given, each with what is housed
    /// under it (subagents, a master's batch) one step in per level: every
    /// live or needs-you child, a few settled ones, and one dim row for the rest.
    public nonisolated static func rows(_ items: [(environmentId: String, item: ThreadItem)]) -> [ShellRow] {
        var out: [ShellRow] = []
        for entry in items { append(entry.item, environmentId: entry.environmentId, depth: 0, into: &out) }
        return out
    }

    private nonisolated static func append(_ item: ThreadItem, environmentId: String, depth: Int, into rows: inout [ShellRow]) {
        rows.append(.thread(environmentId: environmentId, item, depth: depth))
        var settled = 0
        var hidden = 0
        for child in item.children {
            if ThreadGroups.rank(child.meta.status) < 3 {
                append(child, environmentId: environmentId, depth: depth + 1, into: &rows)
            } else if settled < settledShown {
                settled += 1
                append(child, environmentId: environmentId, depth: depth + 1, into: &rows)
            } else {
                hidden += 1
            }
        }
        if hidden > 0 { rows.append(.more(environmentId: environmentId, root: item.meta, hidden: hidden)) }
    }

    /// One host's unarchived roots in a workspace (nil: outside every
    /// workspace), leaving out the threads of archived projects, as the
    /// desktop's status fold does.
    nonisolated static func roots(_ host: HomeHostInput, workspaceId: String?) -> [HostedSession] {
        HostRoots(host).roots(workspaceId)
    }

    /// One host's unarchived roots bucketed by workspace in one pass over
    /// its sessions, so Home costs O(sessions + projects + workspaces), not
    /// a scan of every session per workspace.
    struct HostRoots {
        var chats: [HostedSession] = []
        var byWorkspace: [String: [HostedSession]] = [:]
        /// A root outside every workspace, of an archived project or not: the host is not empty.
        var loose = false
        var seen: [String: SeenMark]
        var floor: Int

        init(_ host: HomeHostInput) {
            seen = host.seen
            floor = host.floor
            let index = ThreadGroups.WorkspaceIndex(projects: host.projects, workspaces: host.workspaces)
            let archivedProjects = Set(host.projects.lazy.filter(\.archived).map(\.id))
            for meta in host.sessions where meta.parentId == nil && !meta.archived {
                let workspaceId = index.workspaceId(of: meta)
                if workspaceId == nil { loose = true }
                guard !(meta.projectId.map(archivedProjects.contains) ?? false) else { continue }
                let root = HostedSession(environmentId: host.environmentId, meta: meta)
                if let workspaceId {
                    byWorkspace[workspaceId, default: []].append(root)
                } else {
                    chats.append(root)
                }
            }
        }

        func roots(_ workspaceId: String?) -> [HostedSession] {
            workspaceId.map { byWorkspace[$0] ?? [] } ?? chats
        }
    }

    /// Every host's `HostRoots`, keyed by environment id (the first host of an id wins).
    struct Placed {
        var byHost: [String: HostRoots] = [:]

        init(_ hosts: [HomeHostInput]) {
            for host in hosts where byHost[host.environmentId] == nil { byHost[host.environmentId] = HostRoots(host) }
        }

        /// The roots in `workspaceId` on each named host, in the order given.
        func roots(_ environmentIds: [String], workspaceId: String?) -> [HostedSession] {
            environmentIds.flatMap { byHost[$0]?.roots(workspaceId) ?? [] }
        }

        func status(_ roots: [HostedSession]) -> RailStatus? {
            RailStatus.of(roots, seen: { byHost[$0]?.seen ?? [:] }, floor: { byHost[$0]?.floor ?? 0 })
        }
    }

    /// What tells same-named workspaces apart on Home, by workspace id: for
    /// a name two or more rows share across computers, the computer's name,
    /// and where two copies on one computer still tie, the shortest run of
    /// parent folders that differs before it ("work on Mac"); on one
    /// computer alone, the folders ("work", "u/old"). Nothing for a name only
    /// one row has.
    public nonisolated static func nameHints(_ workspaces: [HomeWorkspace], hostName: (String) -> String?) -> [String: String] {
        var out: [String: String] = [:]
        let groups = Dictionary(grouping: workspaces) { $0.name.lowercased() }.values.filter { $0.count > 1 }
        for group in groups {
            let byHost = Dictionary(grouping: group) { $0.members.first?.environmentId ?? "" }
            guard byHost.count > 1 else {
                out.merge(folderHints(group)) { first, _ in first }
                continue
            }
            for (host, copies) in byHost {
                let name = hostName(host)
                let folders = copies.count > 1 ? folderHints(copies) : [:]
                for copy in copies {
                    switch (folders[copy.id], name) {
                    case let (folder?, name?): out[copy.id] = "\(folder) on \(name)"
                    case let (folder?, nil): out[copy.id] = folder
                    case let (nil, name): out[copy.id] = name
                    }
                }
            }
        }
        return out
    }

    /// The shortest run of parent folders, one depth for the whole set, that tells these copies apart.
    nonisolated static func folderHints(_ copies: [HomeWorkspace]) -> [String: String] {
        var out: [String: String] = [:]
        let parents = copies.map { workspace -> [String] in
            let parts = (workspace.members.first?.workspace.path ?? "").split(separator: "/").map(String.init)
            return Array(parts.dropLast())
        }
        let deepest = parents.map(\.count).max() ?? 0
        for depth in 1...max(1, deepest) {
            let hints = parents.map { $0.suffix(depth).joined(separator: "/") }
            if Set(hints).count == hints.count || depth == deepest {
                for (workspace, hint) in zip(copies, hints) where !hint.isEmpty { out[workspace.id] = hint }
                break
            }
        }
        return out
    }

    /// Every workspace keyed by its link (`ProjectPairs.key`), in first-seen
    /// order across the hosts in registry order: a link on several hosts is
    /// one workspace with a member per host.
    public nonisolated static func workspaces(of hosts: [HomeHostInput]) -> [HomeWorkspace] {
        fold(hosts.flatMap { host in host.workspaces.map { (host.environmentId, $0) } }, key: { ProjectPairs.key($0, $1) }, own: { "\($0):\($1.id)" }) { key, members in
            HomeWorkspace(id: key, name: members[0].1.name, repo: members.lazy.compactMap { $0.1.githubRepo }.first, members: members.map { HomeWorkspace.Member(environmentId: $0.0, workspace: $0.1) })
        }
    }

    /// Folds rows of several hosts by `key`, in first-seen order, one member
    /// per host: a second row of one host under a key already holding that
    /// host stays its own, under `own`.
    nonisolated static func fold<Row, Out>(_ rows: [(String, Row)], key: (String, Row) -> String, own: (String, Row) -> String, make: (String, [(String, Row)]) -> Out) -> [Out] {
        var order: [String] = []
        var byKey: [String: [(String, Row)]] = [:]
        for row in rows {
            var rowKey = key(row.0, row.1)
            if byKey[rowKey]?.contains(where: { $0.0 == row.0 }) == true { rowKey = own(row.0, row.1) }
            if byKey[rowKey] == nil { order.append(rowKey) }
            byKey[rowKey, default: []].append(row)
        }
        return order.map { make($0, byKey[$0] ?? []) }
    }

    /// Several hosts' roots as one list: pinned first, then newest first, each with its host.
    public nonisolated static func mixed(_ lists: [(String, [ThreadItem])]) -> [(environmentId: String, item: ThreadItem)] {
        lists
            .flatMap { list in list.1.map { (environmentId: list.0, item: $0) } }
            .sorted {
                if $0.item.meta.pinned != $1.item.meta.pinned { return $0.item.meta.pinned }
                return ($0.item.meta.updatedAt, $0.item.meta.id, $0.environmentId) > ($1.item.meta.updatedAt, $1.item.meta.id, $1.environmentId)
            }
    }
}

/// The last answer for the last input. A body that runs again on the same hosts reads it back instead of working
/// it out: equal inputs that share their storage (a client's unchanged session list) compare at once.
public final class LastAnswer<Input: Equatable, Output> {
    private var last: (input: Input, output: Output)?

    public init() {}

    public func value(_ input: Input, _ make: (Input) -> Output) -> Output {
        if let last, last.input == input { return last.output }
        let output = make(input)
        last = (input, output)
        return output
    }

    /// The answer held for this input, when it is the last one.
    public func held(_ input: Input) -> Output? { last.flatMap { $0.input == input ? $0.output : nil } }

    /// An answer worked out elsewhere (off the main thread).
    public func keep(_ input: Input, _ output: Output) { last = (input, output) }
}
