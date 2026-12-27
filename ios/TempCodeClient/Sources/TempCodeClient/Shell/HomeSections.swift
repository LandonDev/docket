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
}

/// A project over every host's copy of it (the same `linkId`), its threads mixed by recency. The lead member (the first
/// host in registry order) is the one its menu acts on.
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

/// The hosts' lists as Home reads them: each computer's own lines, a project over its linked copies, the keys of Chats
/// and Work Chats. The one list itself is `WorkspaceShape`. Pure over value inputs.
public enum HomeSections {
    /// The key of the "Chats" entry: the threads outside every workspace.
    public static let chatsKey = "chats"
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

    /// Each host's own lines. A host the box relays folds under the box's own row while the box is in trouble: one card
    /// says the box is down, not one per host behind it.
    public nonisolated static func lines(_ hosts: [HomeHostInput]) -> [HostLines] {
        let troubledIds = Set(hosts.filter(\.troubled).map(\.environmentId))
        return hosts.map { host in
            HostLines(
                environmentId: host.environmentId, name: host.name,
                status: host.troubled && !(host.via.map(troubledIds.contains) ?? false),
                notes: host.notes, nothing: host.workspaces.isEmpty, listed: host.hasShell
            )
        }
    }

    /// "Couldn’t list chats on the box." over the chats already here, with Try Again: the computers that answer but could
    /// not list. One that cannot answer has its own row.
    public nonisolated static func chatsFailed(_ hosts: [(name: String, failed: Bool, away: Bool)]) -> String? {
        let failed = hosts.filter { $0.failed && !$0.away }.map(\.name)
        guard !failed.isEmpty else { return nil }
        return "Couldn’t list chats on \(WorkSearch.nameInLine(ComputersState.names(failed)))."
    }

    /// A project by its key (`ProjectPairs.key`), every linked copy in one; nil when no host lists it.
    public nonisolated static func project(_ key: String, hosts: [HomeHostInput]) -> HomeProject? {
        var members: [HomeProject.Member] = []
        for host in hosts {
            let env = host.environmentId
            guard let project = host.projects.first(where: { ProjectPairs.key(env, $0) == key }) ?? host.projects.first(where: { "\(env):\($0.id)" == key }) else { continue }
            let groups = ThreadGroups.group(host.sessions, projects: host.projects, workspaces: host.workspaces, workspaceId: project.workspaceId, seen: host.seen, floor: host.floor)
            if let group = (groups.projects + groups.archived).first(where: { $0.id == project.id }) {
                members.append(HomeProject.Member(environmentId: env, group: group))
            }
        }
        return members.isEmpty ? nil : HomeProject(id: key, members: members)
    }

    /// A repo's project as its menu reads it, every computer's copy and no thread, so a push of a thread changes nothing.
    public nonisolated static func project(of repo: WorkspaceGroup, hosts: [HomeHostInput]) -> HomeProject? {
        let rows = RepoHome.rows(
            copies: repo.copies,
            projects: hosts.flatMap { host in host.projects.map { HostedProject(environmentId: host.environmentId, project: $0) } },
            sessions: hosts.flatMap { host in host.sessions.lazy.filter { $0.projectId != nil }.map { HostedSession(environmentId: host.environmentId, meta: $0) } }
        )
        guard let first = rows.first else { return nil }
        return HomeProject(id: ProjectPairs.key(first.environmentId, first.project), members: rows.map {
            .init(environmentId: $0.environmentId, group: ProjectGroup(project: $0.project, threads: [], latest: 0, archivedCount: 0))
        })
    }

    /// `nameHints` of the one list's rows, a job's or a repo's own copies standing for it.
    public nonisolated static func nameHints(_ rows: [WorkspaceRow], hostName: (String) -> String?) -> [String: String] {
        nameHints(rows.compactMap { row in row.tab.map { HomeWorkspace(id: row.id, name: row.label, repo: nil, members: $0.group.copies) } }, hostName: hostName)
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
