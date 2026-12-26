import Foundation
import TempCodeContract

// The one list as the phone draws it: who holds which thread, what each row says, and the names an older build saved
// for the same places.

extension WorkspaceIdentity {
    /// The identity of the hosts' own lists. A job is there while its host has Work on. The computer the others are
    /// reached through is the box.
    public init(hosts: [HomeHostInput]) {
        let box = hosts.lazy.compactMap(\.via).first
        self.init(
            copies: hosts.flatMap { host in
                host.workspaces.lazy.filter { host.workOn || $0.kind != .work }.map { HomeWorkspace.Member(environmentId: host.environmentId, workspace: $0) }
            },
            links: hosts.flatMap(\.links),
            box: box,
            order: hosts.map(\.environmentId).filter { $0 != box },
            workOn: Set(hosts.lazy.filter(\.workOn).map(\.environmentId)),
            reachable: Set(hosts.lazy.filter { !$0.troubled }.map(\.environmentId))
        )
    }

    /// The row a root thread belongs to, by the lists of the computer it is on.
    public func tab(of meta: SessionMeta, on host: HomeHostInput) -> String? {
        let workspaceId = meta.projectId.flatMap { id in host.projects.first { $0.id == id }?.workspaceId } ?? meta.workspaceId
        return tab(
            ofWorkspace: workspaceId.map { WorkspaceRef(host: host.environmentId, workspaceId: $0) },
            from: meta.linkFrom.map { WorkspaceRef(host: $0.host, workspaceId: $0.workspaceId) },
            scope: meta.scope, hasProject: meta.projectId != nil
        )
    }

    /// The threads he archived in a row, newest first.
    public func archived(_ key: String, hosts: [HomeHostInput]) -> [HostedSession] {
        guard let row = resolve(key, hosts: hosts) else { return [] }
        return hosts.flatMap { host in
            host.sessions.lazy.filter { meta in
                guard meta.archived, meta.parentId == nil, let tab = tab(of: meta, on: host) else { return false }
                return tab == row || (row == HomeSections.chatsKey && tab == HomeSections.workChatsKey && host.workOn)
            }.map { HostedSession(environmentId: host.environmentId, meta: $0) }
        }
        .sorted { ($0.meta.updatedAt, $0.id) > ($1.meta.updatedAt, $1.id) }
    }

    /// The row a key names, whoever saved it: a row's own, a repo's inside a job, Chats' two, a workspace's
    /// (`ProjectPairs.key`), its loose chats' (`loose:…`) or a project's under it. Nil while no list holds it.
    public func resolve(_ key: String, hosts: [HomeHostInput]) -> String? {
        if key == HomeSections.chatsKey || key == HomeSections.workChatsKey { return HomeSections.chatsKey }
        if tab(key) != nil { return key }
        if let owner = moves[key].flatMap(owner) ?? owner(key) { return owner }
        let named = key.hasPrefix(ThreadStrip.looseKeyPrefix) ? String(key.dropFirst(ThreadStrip.looseKeyPrefix.count)) : key
        for host in hosts {
            let env = host.environmentId
            let held = host.workspaces.first { ProjectPairs.key(env, $0) == key || $0.linkId == named || "\(env):\($0.id)" == named }?.id
                ?? host.projects.first { ProjectPairs.key(env, $0) == key || "\(env):\($0.id)" == key }?.workspaceId
            if let held, let owner = ownerTab(WorkspaceRef(host: env, workspaceId: held)) { return owner }
        }
        return nil
    }
}

/// One row of the one list, and what it says at its end.
public struct WorkspaceRow: Sendable, Hashable, Identifiable {
    /// `WorkspaceTab.id`, or Chats' key.
    public var id: String
    public var label: String
    /// Nil for Chats.
    public var tab: WorkspaceTab?
    public var counts: WorkspaceThreads.Counts
    /// The computers it spans, for the words of a row whose every computer is away.
    public var environmentIds: [String]
}

/// Every computer's lists as one: the rows, their threads and each row's page. Pure, and a value to compare.
public struct WorkspaceShape: Sendable, Equatable {
    public let identity: WorkspaceIdentity
    public let threads: WorkspaceThreads
    public let workOn: Bool
    /// Every computer in reach has listed: a row that is missing is not there, and the order may be kept.
    public let settled: Bool
    let environmentIds: [String]

    public static let empty = WorkspaceShape(hosts: [])

    public init(hosts: [HomeHostInput], asking: Set<String> = []) {
        identity = WorkspaceIdentity(hosts: hosts)
        threads = WorkspaceThreads(hosts: hosts, identity: identity, asking: asking)
        workOn = hosts.contains(where: \.workOn)
        settled = hosts.allSatisfy { $0.hasShell || $0.troubled }
        environmentIds = hosts.map(\.environmentId)
    }

    /// Chats: the threads outside every workspace and every job's, one row for the two.
    public var chats: WorkspaceRow {
        let both = [HomeSections.chatsKey] + (workOn ? [HomeSections.workChatsKey] : [])
        return WorkspaceRow(id: HomeSections.chatsKey, label: "Chats", tab: nil,
                            counts: both.reduce(.init()) { $0 + (threads.counts[$1] ?? .init()) }, environmentIds: environmentIds)
    }

    /// The jobs and the repos with no job in the saved order; `order` is what to save.
    public func rows(saved: [String]) -> (rows: [WorkspaceRow], order: [String]) {
        let order = WorkspaceOrder.next(saved, tabs: identity.tabs, moves: identity.moves, latest: threads.latest(identity))
        let rows = WorkspaceOrder.sorted(identity.tabs, by: order).map { tab in
            WorkspaceRow(id: tab.id, label: tab.label, tab: tab, counts: threads.counts[tab.id] ?? .init(),
                         environmentIds: Array(Set(tab.places.flatMap { $0.copies.map(\.environmentId) })).sorted())
        }
        return (rows, order)
    }

    public func page(_ key: String) -> WorkspacePage? {
        threads.page(key == HomeSections.workChatsKey ? HomeSections.chatsKey : key, identity: identity, workOn: workOn)
    }

    /// Every thread that waits on him, longest waiting first.
    public var needs: [WorkspacePage.Row] { threads.needing(identity) }
}

/// The saved order of the one list (`WorkspaceOrder`).
@MainActor
public final class WorkspaceOrderStore {
    public static let defaultsKey = "workspace.order.v1"
    public static let shared = WorkspaceOrderStore()
    private let defaults: UserDefaults
    public private(set) var order: [String]

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        order = defaults.stringArray(forKey: Self.defaultsKey) ?? []
    }

    /// Kept only once every computer in reach has listed: a first launch that heard one of them would put the others'
    /// rows last for good.
    public func save(_ next: [String], settled: Bool) {
        guard settled, next != order, !next.isEmpty else { return }
        order = next
        defaults.set(next, forKey: Self.defaultsKey)
    }
}

/// The threads he had open last, newest first: the switcher's first rows, and the way back to the one before.
public struct ThreadTrail: Codable, Sendable, Hashable {
    public static let maxEntries = 24
    /// Chip ids, `<environmentId>:<sessionId>`.
    public private(set) var ids: [String] = []

    public init(ids: [String] = []) { self.ids = ids }

    /// True when it moved.
    @discardableResult
    public mutating func opened(_ id: String) -> Bool {
        guard ids.first != id else { return false }
        ids.removeAll { $0 == id }
        ids.insert(id, at: 0)
        if ids.count > Self.maxEntries { ids.removeLast(ids.count - Self.maxEntries) }
        return true
    }

    /// The last threads but the one on screen: those a computer still lists and has not archived.
    public func recent(except shown: String?, hosts: [HomeHostInput], limit: Int = 4) -> [HostedSession] {
        var out: [HostedSession] = []
        for id in ids where id != shown {
            guard let ref = ShellPaths.split(id), let host = hosts.first(where: { $0.environmentId == ref.environmentId }),
                  let meta = host.sessions.first(where: { $0.id == ref.sessionId }), !meta.archived else { continue }
            out.append(HostedSession(environmentId: ref.environmentId, meta: meta))
            if out.count == limit { break }
        }
        return out
    }
}

@MainActor
public final class ThreadTrailStore {
    public static let defaultsKey = "thread.trail.v1"
    public static let shared = ThreadTrailStore()
    private let defaults: UserDefaults
    public private(set) var trail: ThreadTrail

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        trail = defaults.data(forKey: Self.defaultsKey).flatMap { try? JSONDecoder().decode(ThreadTrail.self, from: $0) } ?? ThreadTrail()
    }

    /// The thread a route shows is on screen; any other route changes nothing.
    public func opened(_ route: Route?) {
        guard let shown = ShellPaths.shown(route), trail.opened("\(shown.environmentId):\(shown.sessionId)"),
              let data = try? JSONEncoder().encode(trail) else { return }
        defaults.set(data, forKey: Self.defaultsKey)
    }
}
