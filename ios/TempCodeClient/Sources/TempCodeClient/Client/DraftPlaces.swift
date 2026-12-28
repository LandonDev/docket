import Foundation
import TempCodeContract

/// A place a new thread can file in, the desktop's `ThreadPlace`
/// (src/renderer/src/oneDocket/features/project/places.ts): loose in a job,
/// one of the job's LifeOS projects, or a repo. A repo is one place however
/// many rows its host keeps under it.
public struct DraftPlace: Sendable, Hashable, Identifiable {
    public enum Kind: Sendable, Hashable {
        /// In the job, in no project.
        case noProject
        /// A LifeOS project. `rowId` is the home's row of it, nil until its first thread makes one.
        case project(lifeosId: String?, rowId: String?)
        case repo
    }

    /// The group's key, and a project's own after it: the same before and after its first thread.
    public var id: String
    public var name: String
    /// The job or the repo it is in.
    public var group: WorkspaceGroup
    public var kind: Kind

    public init(id: String, name: String, group: WorkspaceGroup, kind: Kind) {
        self.id = id
        self.name = name
        self.group = group
        self.kind = kind
    }
}

/// A LifeOS project as a job's home answers it (`work.projects.overview`).
public typealias LifeProject = Methods.WorkProjectsOverview.Output.Job.Project

/// The places of the one list, and which one a draft stands in. Pure.
public enum DraftPlaces {
    public static let noProject = "No project"

    /// A tab's places in the desktop's order (`placesOf`): No project, the
    /// job's LifeOS projects by target date, then its repos as they were
    /// linked; a repo with no job is its own one place.
    public static func of(_ tab: WorkspaceTab, projects: [HostedProject], lifeos: [LifeProject]) -> [DraftPlace] {
        var places: [DraftPlace] = []
        if let job = tab.job {
            places.append(DraftPlace(id: job.id, name: noProject, group: job, kind: .noProject))
            let home = job.lead
            let rows = projects.filter { $0.environmentId == home.environmentId && $0.project.workspaceId == home.workspace.id && !$0.project.archived }.map(\.project)
            places += filed(rows, lifeos: lifeos).map { row in
                DraftPlace(id: "\(job.id) \(row.lifeosId ?? row.rowId ?? "")", name: row.name, group: job, kind: .project(lifeosId: row.lifeosId, rowId: row.rowId))
            }
        }
        return places + tab.code.map { DraftPlace(id: $0.id, name: $0.label, group: $0, kind: .repo) }
    }

    /// `withLifeosCards` and `byTarget`: LifeOS's live projects, each with the home's row of it, and the job's other
    /// rows; the nearest target first, none last, then by name.
    private static func filed(_ rows: [ProjectMeta], lifeos: [LifeProject]) -> [(name: String, lifeosId: String?, rowId: String?)] {
        let live = Set(lifeos.map(\.id))
        var out: [(name: String, lifeosId: String?, rowId: String?, target: Int?)] = []
        for project in lifeos {
            let row = rows.first { $0.lifeosProjectId == project.id }
            out.append((project.name, project.id, row?.id ?? project.mirrorId, project.targetDate))
        }
        for row in rows where row.lifeosProjectId.map({ !live.contains($0) }) ?? true {
            out.append((row.name, row.lifeosProjectId, row.id, nil))
        }
        out.sort { a, b in
            if a.target != b.target { return (a.target ?? .max) < (b.target ?? .max) }
            return a.name.localizedStandardCompare(b.name) == .orderedAscending
        }
        return out.map { (name: $0.name, lifeosId: $0.lifeosId, rowId: $0.rowId) }
    }

    /// The place a shell's scope stands for: a repo's for any row under it, a LifeOS project's, or the job's own.
    public static func standing(_ scope: StripScope, places: [DraftPlace]) -> DraftPlace? {
        let copies: [WorkspaceRef]
        var project: ProjectMeta?
        switch scope.kind {
        case .chats: return nil
        case .project(let held):
            copies = held.members.map { WorkspaceRef(host: $0.environmentId, workspaceId: $0.group.project.workspaceId) }
            project = held.project
        case .workspaceChats(let workspace):
            copies = workspace.members.map { WorkspaceRef(host: $0.environmentId, workspaceId: $0.workspace.id) }
        }
        let here = places.filter { place in place.group.copies.contains { copy in copies.contains(WorkspaceRef(host: copy.environmentId, workspaceId: copy.workspace.id)) } }
        return here.first { $0.kind == .repo }
            ?? project.flatMap { project in
                here.first { place in
                    guard case .project(let lifeosId, let rowId) = place.kind else { return false }
                    return rowId == project.id || (lifeosId != nil && lifeosId == project.lifeosProjectId)
                }
            }
            ?? here.first { $0.kind == .noProject }
    }
}

/// A project's row with its computer.
public struct HostedProject: Sendable, Hashable {
    public var environmentId: String
    public var project: ProjectMeta

    public init(environmentId: String, project: ProjectMeta) {
        self.environmentId = environmentId
        self.project = project
    }
}

/// The row a repo's new thread is filed in, on every computer that holds it
/// (`homeProject`, project/home.ts): a row at the repo's own folder, never a
/// worktree's or a folder's. The one he stood in (`stood`, a `ProjectPairs.key`),
/// else the one with the newest thread he started himself, else the oldest.
public enum RepoHome {
    public static func rows(copies: [HomeWorkspace.Member], projects: [HostedProject], sessions: [HostedSession], stood: String? = nil) -> [HostedProject] {
        var homes: [String: [HostedProject]] = [:]
        var keys: [String: String] = [:]
        for row in projects where !row.project.archived && row.project.mode == .local {
            guard let copy = copies.first(where: { $0.environmentId == row.environmentId && $0.workspace.id == row.project.workspaceId }),
                  ProjectPairs.normalize(row.project.cwd) == ProjectPairs.normalize(copy.workspace.path) else { continue }
            let key = ProjectPairs.key(row.environmentId, row.project)
            keys["\(row.environmentId):\(row.project.id)"] = key
            homes[key, default: []].append(row)
        }
        if let stood, let rows = homes[stood] { return rows }
        func key(_ session: HostedSession) -> String? { session.meta.projectId.flatMap { keys["\(session.environmentId):\($0)"] } }
        // A batch thread's place is its master's choice and a subagent's its parent's.
        let newest = sessions.filter { $0.meta.parentId == nil && ($0.meta.masterId == nil || $0.meta.isMaster == true) }
            .compactMap { session in key(session).map { (key: $0, at: session.meta.createdAt) } }
            .max { ($0.at, $1.key) < ($1.at, $0.key) }
        if let newest { return homes[newest.key] ?? [] }
        return homes.min { a, b in
            (a.value.map(\.project.createdAt).min() ?? 0, a.key) < (b.value.map(\.project.createdAt).min() ?? 0, b.key)
        }?.value ?? []
    }
}

/// Which computer a draft runs on, and what each other one says: the
/// desktop's `seatOf` and `canRunOn` (project/start.ts, checkout.ts), and
/// `chooseCopy` for a repo in no job (lib/projectHostChoice.ts). Pure.
public struct DraftSeat: Sendable, Hashable {
    /// A computer as the rule reads it.
    public struct Host: Sendable, Hashable {
        public var id: String
        public var name: String
        /// Why it can take no new thread now: its link, or a key that only reads.
        public var block: String?
        /// Its key may start a job's thread in a repo (approve).
        public var approves: Bool
        public var isMac: Bool

        public init(id: String, name: String, block: String? = nil, approves: Bool = true, isMac: Bool = false) {
            self.id = id
            self.name = name
            self.block = block
            self.approves = approves
            self.isMac = isMac
        }
    }

    public struct Choice: Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        /// Why the thread cannot run there; nil when it can.
        public var why: String?
    }

    /// Where it runs; nil only while no computer is known.
    public var host: String?
    public var choices: [Choice]

    public init(host: String?, choices: [Choice]) {
        self.host = host
        self.choices = choices
    }

    public var current: Choice? { choices.first { $0.id == host } }

    /// A place's seat. `picked` is his choice and wins while the thread can run there.
    public static func of(_ place: DraftPlace, in tab: WorkspaceTab, links: [WorkspaceLink], identity: WorkspaceIdentity, hosts: [Host], projects: [HostedProject], picked: String?, startOnMac: Bool = false) -> DraftSeat {
        let repo = place.kind == .repo
        let home = tab.job.flatMap { DraftJob.home($0, hosts: hosts.map(\.id)) }
        func name(_ id: String?) -> String { hosts.first { $0.id == id }?.name ?? "That computer" }
        // A job's own threads, and those of a job LifeOS does not know, run where the job is kept.
        let only: (host: String?, job: String)? = tab.job.flatMap { job in
            !repo || (home?.workspace.sector ?? "").isEmpty ? (home?.environmentId, job.label) : nil
        }
        let held = Set(place.group.copies.map(\.environmentId))
        let source = RepoFetch.source(place.group, projects: projects)
        let choices = hosts.map { host in
            var why = host.block
            if let only, host.id != only.host {
                why = "Only \(name(only.host)) runs \(only.job)"
            } else if why == nil, repo, !held.contains(host.id), source == nil {
                why = "It doesn’t have \(place.name)"
            } else if why == nil, repo, tab.job != nil, !host.approves {
                why = ActionBlock.noApprove.text(now: 0)
            } else if why == nil, repo, let home, let job = tab.job, host.id == home.environmentId, !DraftJob.knows(place.group, job: home, links: links, identity: identity) {
                why = "It can’t tell that its copy is the repo \(job.label) uses"
            }
            return Choice(id: host.id, name: host.name, why: why)
        }
        func can(_ id: String?) -> String? { choices.first { $0.id == id && $0.why == nil }?.id }
        // Unasked, only a computer that has the repo or can surely fetch it.
        func sure(_ id: String) -> String? { held.contains(id) || source?.clones == true ? can(id) : nil }
        let host: String?
        if let only {
            host = only.host
        } else if let home {
            host = can(picked) ?? sure(home.environmentId) ?? choices.first { held.contains($0.id) && $0.why == nil }?.id
                ?? choices.lazy.compactMap { sure($0.id) }.first ?? picked ?? home.environmentId
        } else {
            let copies = hosts.filter { held.contains($0.id) }
            let named = copies.first { $0.isMac == startOnMac }
            host = can(picked) ?? can(named?.id) ?? copies.first { can($0.id) != nil }?.id ?? named?.id ?? copies.first?.id
        }
        return DraftSeat(host: host, choices: choices)
    }
}

/// A job as a new thread in one of its repos needs it.
public enum DraftJob {
    /// The copy that keeps the job, out of reach or not: a sleeping home is named, never swapped for a stand-in.
    public static func home(_ job: WorkspaceGroup, hosts: [String]) -> HomeWorkspace.Member? {
        if let home = job.home { return home }
        let marks = Set(job.copies.compactMap(\.workspace.home))
        guard marks.count <= 1 else { return nil }
        let own = job.copies.filter { $0.workspace.home == nil && hosts.contains($0.environmentId) }
        return marks.isEmpty ? (own.count == 1 ? own[0] : nil) : own.first { marks.contains($0.environmentId) }
    }

    /// Whether the job's home can tell that its copy is the repo it links (`homeKnows`): a link made on another
    /// computer's copy, before the repo had one at home, names that copy alone.
    public static func knows(_ repo: WorkspaceGroup, job home: HomeWorkspace.Member, links: [WorkspaceLink], identity: WorkspaceIdentity) -> Bool {
        let rows = links.filter { link in
            link.workHost == home.environmentId && link.workWorkspaceId == home.workspace.id
                && (identity.group(WorkspaceRef(host: link.codeHost, workspaceId: link.codeWorkspaceId))?.id ?? link.codeLinkId.map { "code:\($0)" }) == repo.id
        }
        return rows.isEmpty || rows.contains { $0.codeHost == home.environmentId || !($0.codeLinkId ?? "").isEmpty }
    }
}

/// What gets a repo onto a computer that lacks it: a row both computers can name. With a GitHub remote it can be
/// fetched there (`clones`); without one that computer has to hold a checkout of its own already.
public enum RepoFetch {
    public static func source(_ repo: WorkspaceGroup, projects: [HostedProject]) -> (params: Methods.ProjectEnsureLinked.Params, clones: Bool)? {
        var held: (params: Methods.ProjectEnsureLinked.Params, clones: Bool)?
        for copy in repo.copies {
            let github = copy.workspace.githubRepo.flatMap { $0.isEmpty ? nil : $0 }
            guard held == nil || github != nil,
                  let row = projects.first(where: { $0.environmentId == copy.environmentId && $0.project.workspaceId == copy.workspace.id && !$0.project.archived && !($0.project.linkId ?? "").isEmpty
                      && $0.project.mode == .local && ProjectPairs.normalize($0.project.cwd) == ProjectPairs.normalize(copy.workspace.path) })?.project,
                  let params = ProjectDrafts.ensureLinkedParams(project: row, workspace: copy.workspace, github: github) else { continue }
            held = (params, github != nil)
            if github != nil { break }
        }
        return held
    }
}

/// Where a draft's first send goes: the row it files in, and the one step that makes the row when there is none yet.
public struct DraftDestination: Sendable, Hashable {
    public enum Step: Sendable, Hashable {
        /// A LifeOS project's first thread on its job's home (`work.project.open`).
        case openProject(lifeosId: String, name: String)
        /// A repo with no row at its own folder (`project.create`).
        case makeRow(name: String)
        /// A repo this computer lacks (`project.ensureLinked`, fetched).
        case fetch(Methods.ProjectEnsureLinked.Params)
    }

    public var environmentId: String
    public var workspaceId: String?
    public var projectId: String?
    /// The job a thread in its repo was started from.
    public var fromJob: WorkspaceRef?
    public var step: Step?

    public init(environmentId: String, workspaceId: String?, projectId: String?, fromJob: WorkspaceRef? = nil, step: Step? = nil) {
        self.environmentId = environmentId
        self.workspaceId = workspaceId
        self.projectId = projectId
        self.fromJob = fromJob
        self.step = step
    }

    /// `place` on the computer its seat answered; nil when that computer has neither the place nor a way to it.
    public static func of(_ place: DraftPlace, in tab: WorkspaceTab, on host: String, projects: [HostedProject], sessions: [HostedSession], stood: String? = nil) -> DraftDestination? {
        let home = tab.job.flatMap { DraftJob.home($0, hosts: [host] + $0.copies.map(\.environmentId)) }
        switch place.kind {
        case .noProject:
            guard let home else { return nil }
            return .init(environmentId: home.environmentId, workspaceId: home.workspace.id, projectId: nil)
        case .project(let lifeosId, let rowId):
            guard let home else { return nil }
            let step = rowId == nil ? lifeosId.map { Step.openProject(lifeosId: $0, name: place.name) } : nil
            return .init(environmentId: home.environmentId, workspaceId: home.workspace.id, projectId: rowId, step: step)
        case .repo:
            let from = tab.job == nil ? nil : home.map { WorkspaceRef(host: $0.environmentId, workspaceId: $0.workspace.id) }
            guard let copy = place.group.copies.first(where: { $0.environmentId == host }) else {
                return RepoFetch.source(place.group, projects: projects).map { .init(environmentId: host, workspaceId: nil, projectId: nil, fromJob: from, step: .fetch($0.params)) }
            }
            // The home project's copy here, else this computer's own root row, else one made at the send.
            let row = RepoHome.rows(copies: place.group.copies, projects: projects, sessions: sessions, stood: stood).first { $0.environmentId == host }
                ?? RepoHome.rows(copies: [copy], projects: projects, sessions: sessions, stood: stood).first
            return .init(environmentId: host, workspaceId: copy.workspace.id, projectId: row?.project.id, fromJob: from, step: row == nil ? .makeRow(name: place.name) : nil)
        }
    }
}

extension DraftSeat {
    /// "New threads start on" for a repo in no job (`startOnOf`): its copies' newest setting, else his for every thread, else the box.
    public static func startsOnMac(_ repo: WorkspaceGroup, projects: [HostedProject], global: ThreadDefaults.StartOn?) -> Bool {
        let rows = projects.filter { row in !row.project.archived && repo.copies.contains { $0.environmentId == row.environmentId && $0.workspace.id == row.project.workspaceId } }
        let newest = rows.max { ($0.project.settingsUpdatedAt ?? -1) < ($1.project.settingsUpdatedAt ?? -1) }
        return (newest?.project.startOn?.rawValue ?? global?.rawValue) == "mac"
    }

    /// Chats' and Work Chats' seat (`ChatSeat`), each computer with why it cannot take one.
    public static func chats(_ hosts: [Host], picked: String?, settled: String?) -> DraftSeat {
        DraftSeat(host: ChatSeat.host(picked: picked, settled: settled, among: hosts.map { .init(id: $0.id, takes: $0.block == nil) }),
                  choices: hosts.map { .init(id: $0.id, name: $0.name, why: $0.block) })
    }
}
