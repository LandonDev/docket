import Foundation
import TempCodeContract

/// A workspace on one computer, by its ids.
public struct WorkspaceRef: Sendable, Hashable {
    public var host: String
    public var workspaceId: String

    public init(host: String, workspaceId: String) {
        self.host = host
        self.workspaceId = workspaceId
    }
}

/// A job or a repo on every computer that holds it, the desktop's `WorkspaceGroup`
/// (src/renderer/src/oneDocket/identity/groups.ts).
public struct WorkspaceGroup: Sendable, Hashable, Identifiable {
    /// `job:<sector>`, `job:<host>:<id>`, `code:<linkId>` or `code:<host>:<id>` (src/shared/workspaceKey.ts).
    public var id: String
    public var isJob: Bool
    public var label: String
    /// Every computer's copy: a repo's oldest first, a job's as they were met.
    public var copies: [HomeWorkspace.Member]
    /// The copy that serves it: a repo's oldest, a job's home; nil for a job whose home cannot be told or reached.
    public var home: HomeWorkspace.Member?

    /// The copy its name, its mark and its pages come from: its home, else the first one held.
    public var lead: HomeWorkspace.Member { home ?? copies[0] }
}

/// One row of the one list: a job with its repos inside it, or a repo with no job.
public struct WorkspaceTab: Sendable, Hashable, Identifiable {
    public var id: String
    public var label: String
    public var job: WorkspaceGroup?
    /// The job's repos in the order they were linked, or the one repo.
    public var code: [WorkspaceGroup]

    /// What the page reads by: the job's own threads, then each repo's.
    public var places: [WorkspaceGroup] { (job.map { [$0] } ?? []) + code }
    /// The group that names it.
    public var group: WorkspaceGroup { job ?? code[0] }
}

/// Every workspace of every computer as one list, and which row each thread belongs to: One Docket's identity rules
/// (src/renderer/src/oneDocket/identity/, docs/agents/one-docket.md), over the hosts' own lists. Pure. The desktop's
/// cases hold it (Fixtures/identity.json, scripts/ios-identity-fixture.test.ts).
public struct WorkspaceIdentity: Sendable, Equatable {
    public static let empty = WorkspaceIdentity(copies: [])

    public private(set) var tabs: [WorkspaceTab] = []
    private var groups: [String: WorkspaceGroup] = [:]
    private var members: [WorkspaceRef: String] = [:]
    /// The rows that hold each group, the job of the repo's oldest link first.
    private var owners: [String: [String]] = [:]
    /// A key an earlier list gave a workspace, to the one it has now.
    public private(set) var moves: [String: String] = [:]

    /// `box` is the computer the others are reached through; `order` is the owner's order of the rest. `workOn` and
    /// `reachable` say which may serve a job's pages.
    public init(copies: [HomeWorkspace.Member], links: [WorkspaceLink] = [], box: String? = nil, order: [String] = [], workOn: Set<String> = [], reachable: Set<String> = []) {
        var keys: [String] = []
        func add(_ group: WorkspaceGroup) {
            if groups[group.id] == nil { keys.append(group.id) }
            groups[group.id] = group
        }

        // A repo's stamp is held by the oldest copy on each computer; a younger one there stands alone.
        let code = copies.filter { $0.workspace.kind != .work }
        var holders: [String: [String: HomeWorkspace.Member]] = [:]
        for copy in code {
            guard let link = copy.workspace.linkId, !link.isEmpty else { continue }
            if let held = holders[link]?[copy.environmentId], !Self.older(copy, held) { continue }
            holders[link, default: [:]][copy.environmentId] = copy
        }
        for copy in code {
            let ref = Self.ref(copy)
            guard members[ref] == nil else { continue }
            let solo = Self.soloKey(copy)
            guard let link = copy.workspace.linkId, let held = holders[link], held[copy.environmentId]?.workspace.id == copy.workspace.id else {
                members[ref] = solo
                add(WorkspaceGroup(id: solo, isJob: false, label: copy.workspace.name, copies: [copy], home: copy))
                continue
            }
            let all = held.values.sorted(by: Self.older)
            let key = "code:\(link)"
            add(WorkspaceGroup(id: key, isJob: false, label: all[0].workspace.name, copies: all, home: all[0]))
            for one in all {
                members[Self.ref(one)] = key
                moves[Self.soloKey(one)] = key
            }
        }

        var jobs: [(key: String, copies: [HomeWorkspace.Member])] = []
        for copy in copies where copy.workspace.kind == .work {
            let key = Self.jobKey(copy)
            if let at = jobs.firstIndex(where: { $0.key == key }) { jobs[at].copies.append(copy) } else { jobs.append((key, [copy])) }
        }
        for job in jobs {
            let home = Self.jobHome(job.copies, box: box, order: order, workOn: workOn, reachable: reachable)
            add(WorkspaceGroup(id: job.key, isJob: true, label: (home ?? job.copies[0]).workspace.name, copies: job.copies, home: home))
            for copy in job.copies { members[Self.ref(copy)] = job.key }
        }

        // The links, oldest first: the order of a job's repos, and a repo's oldest link names its first owner.
        var joined: [String: [String]] = [:]
        var eldest: [String: String] = [:]
        var met: Set<String> = []
        for link in links.sorted(by: { ($0.madeAt, $0.id) < ($1.madeAt, $1.id) }) where met.insert(link.id).inserted {
            let work = members[WorkspaceRef(host: link.workHost, workspaceId: link.workWorkspaceId)] ?? link.workSector.map { "job:\($0)" }
            let repo = members[WorkspaceRef(host: link.codeHost, workspaceId: link.codeWorkspaceId)] ?? link.codeLinkId.map { "code:\($0)" }
            guard let work, let repo, groups[work]?.isJob == true, groups[repo]?.isJob == false else { continue }
            if joined[work]?.contains(repo) != true { joined[work, default: []].append(repo) }
            if eldest[repo] == nil { eldest[repo] = work }
        }
        for key in keys {
            guard let group = groups[key], group.isJob || eldest[key] == nil else { continue }
            let inside = group.isJob ? (joined[key] ?? []) : [key]
            tabs.append(WorkspaceTab(id: key, label: group.label, job: group.isJob ? group : nil, code: inside.compactMap { groups[$0] }))
            if group.isJob { owners[key] = [key] }
            for repo in inside {
                if group.isJob, eldest[repo] == key { owners[repo, default: []].insert(key, at: 0) } else { owners[repo, default: []].append(key) }
            }
        }
    }

    // MARK: Asking it

    public func tab(_ key: String) -> WorkspaceTab? { tabs.first { $0.id == key } }

    /// The first row that holds a job or a repo, by its group's key.
    func owner(_ group: String) -> String? { owners[group]?.first }

    /// The job or repo a computer's workspace is a copy of.
    public func group(_ ref: WorkspaceRef) -> WorkspaceGroup? { members[ref].flatMap { groups[$0] } }

    /// A shared repo follows the job its thread was started from; else the job of the repo's oldest link.
    public func ownerTab(_ ref: WorkspaceRef, from: WorkspaceRef? = nil) -> String? {
        guard let key = members[ref], let rows = owners[key] else { return nil }
        if let job = from.flatMap({ members[$0] }), rows.contains(job), groups[job]?.isJob == true { return job }
        return rows.first
    }

    /// The row a thread belongs to (`threadWorkspace`); nil for one filed in a workspace or a project no list holds yet.
    public func tab(ofWorkspace ref: WorkspaceRef?, from: WorkspaceRef?, scope: SessionScope?, hasProject: Bool, sector: String? = nil) -> String? {
        guard let ref else { return hasProject ? nil : scope == .work ? HomeSections.workChatsKey : HomeSections.chatsKey }
        if let owner = ownerTab(ref, from: from) { return owner }
        // A job's thread can name its sector before that computer's list arrives.
        guard scope == .work, let sector, groups["job:\(sector)"] != nil else { return nil }
        return "job:\(sector)"
    }

    // MARK: The keys

    static func ref(_ copy: HomeWorkspace.Member) -> WorkspaceRef { WorkspaceRef(host: copy.environmentId, workspaceId: copy.workspace.id) }

    static func soloKey(_ copy: HomeWorkspace.Member) -> String { "code:\(copy.environmentId):\(copy.workspace.id)" }

    static func jobKey(_ copy: HomeWorkspace.Member) -> String {
        if let sector = copy.workspace.sector, !sector.isEmpty { return "job:\(sector)" }
        return "job:\(copy.environmentId):\(copy.workspace.id)"
    }

    static func older(_ a: HomeWorkspace.Member, _ b: HomeWorkspace.Member) -> Bool {
        (a.workspace.createdAt, a.workspace.id) < (b.workspace.createdAt, b.workspace.id)
    }

    /// The copy that serves a job's pages (`jobHome`): the computer its copies name as home, else the box, else the
    /// first of the owner's order; only one with Work on and in reach. Copies that name two homes have none.
    static func jobHome(_ copies: [HomeWorkspace.Member], box: String?, order: [String], workOn: Set<String>, reachable: Set<String>) -> HomeWorkspace.Member? {
        let order = (box.map { [$0] } ?? []) + order
        let marks = Set(copies.filter { order.contains($0.environmentId) }.compactMap(\.workspace.home))
        guard marks.count <= 1 else { return nil }
        for host in order where workOn.contains(host) && reachable.contains(host) && (marks.isEmpty || marks.contains(host)) {
            if let copy = copies.first(where: { $0.environmentId == host && $0.workspace.home == nil }) { return copy }
        }
        return nil
    }
}

// MARK: - The order

/// The one list's order, the desktop's tabs' (src/renderer/src/oneDocket/frame/rows.ts `workspaceOrder`): the first
/// time by latest activity; after that a new job stands after the last job and a new repo at the end, and nothing a
/// thread does moves a row. A row away for a while keeps its place.
public enum WorkspaceOrder {
    /// `latest`: each row's newest thread activity.
    public static func next(_ saved: [String], tabs: [WorkspaceTab], moves: [String: String], latest: [String: Int]) -> [String] {
        var seen: Set<String> = []
        let known = saved.map { moves[$0] ?? $0 }.filter { seen.insert($0).inserted }
        let added = tabs.filter { !seen.contains($0.id) }.sorted {
            let a = latest[$0.id] ?? 0, b = latest[$1.id] ?? 0
            if a != b { return a > b }
            let names = $0.label.localizedStandardCompare($1.label)
            return names == .orderedSame ? $0.id < $1.id : names == .orderedAscending
        }.map(\.id)
        guard !added.isEmpty else { return known }
        let end = (known.lastIndex { $0.hasPrefix("job:") } ?? -1) + 1
        return known[..<end] + added.filter { $0.hasPrefix("job:") } + known[end...] + added.filter { $0.hasPrefix("code:") }
    }

    public static func sorted(_ tabs: [WorkspaceTab], by order: [String]) -> [WorkspaceTab] {
        let rank = Dictionary(order.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
        return tabs.enumerated().sorted { (rank[$0.element.id] ?? order.count, $0.offset) < (rank[$1.element.id] ?? order.count, $1.offset) }.map(\.element)
    }
}
