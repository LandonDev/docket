import Foundation
import TempCodeContract

/// Only native identifiers cross devices. Legacy activity links still use PushTarget.
public enum ContinuityLink: Equatable, Sendable {
    case workspace(host: String, id: String)
    case task(host: String, workspace: String, id: String)
    case result(ResultRef)

    public var host: String {
        switch self {
        case .workspace(let host, _), .task(let host, _, _): host
        case .result(let ref): ref.host
        }
    }

    public init?(url: URL) {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "tempcode", parts.user == nil, parts.password == nil, parts.port == nil,
              parts.fragment == nil, parts.query == nil, parts.path.hasPrefix("/") else { return nil }
        let ids = parts.percentEncodedPath.dropFirst().split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")
        guard ids.allSatisfy({ (1...256).contains($0.utf8.count) && $0.rangeOfCharacter(from: allowed.inverted) == nil }) else { return nil }
        switch (parts.host, ids.count) {
        case ("workspace", 2): self = .workspace(host: ids[0], id: ids[1])
        case ("task", 3) where ids[2].utf8.count <= 200: self = .task(host: ids[0], workspace: ids[1], id: ids[2])
        case ("result", 3):
            guard let seq = Int(ids[2]), seq > 0, seq <= 9_007_199_254_740_991, String(seq) == ids[2] else { return nil }
            self = .result(ResultRef(host: ids[0], sessionId: ids[1], seq: seq))
        default: return nil
        }
    }

    /// Repeat at presentation. A saved route can outlive its workspace's link.
    public static func permitsTask(in job: WorkspaceMeta, sector: String, workOn: Bool) -> Bool {
        workOn && job.kind == .work && !sector.isEmpty && job.sector == sector
    }

    /// Names and local paths never choose a copy. A pin must still name an available event.
    public func route(on source: HomeHostInput, pins: ReviewPinsSnapshot? = nil) -> Route? {
        guard source.environmentId == host else { return nil }
        switch self {
        case .result(let ref):
            guard ref.seq > 0, ref.seq <= 9_007_199_254_740_991, let session = source.sessions.first(where: { $0.id == ref.sessionId }), !session.archived,
                  session.scope != .work || source.workOn,
                  let pins, pins.revision >= 0,
                  pins.pins.contains(where: { $0.available && $0.ts >= 0 && $0.ref == ref }) else { return nil }
            return .thread(environmentId: host, sessionId: ref.sessionId, seq: ref.seq)
        case .workspace(_, let id):
            guard let workspace = source.workspaces.first(where: { $0.id == id }),
                  workspace.kind != .work || source.workOn else { return nil }
            return .workspace(key: ProjectPairs.key(host, workspace))
        case .task(_, let workspace, let id):
            guard let job = source.workspaces.first(where: { $0.id == workspace }), let sector = job.sector,
                  Self.permitsTask(in: job, sector: sector, workOn: source.workOn) else { return nil }
            return .lifeTask(environmentId: host, workspaceId: workspace, sector: sector, taskId: id)
        }
    }
}

extension EnvironmentClient {
    /// On a cold launch the caller waits for this host to list. Recheck after the pin read.
    public func resolve(_ link: ContinuityLink) async -> Route? {
        guard link.host == environment.id, status.transport == .open, status.fresh,
              status.lastHello?.environmentId == environment.id else { return nil }
        var pins: ReviewPinsSnapshot?
        if case .result = link {
            guard status.lastHello?.features?.contains("reviewPins") == true else { return nil }
            // list installs a watch on this socket. A link needs just one snapshot.
            defer { Task { [socket] in _ = try? await socket.request(Methods.ReviewPinsList.self, .init(watch: false)) } }
            pins = try? await request(Methods.ReviewPinsList.self, .init(watch: true))
        }
        guard !Task.isCancelled, status.transport == .open, status.fresh, !shellListFailed,
              status.lastHello?.environmentId == environment.id else { return nil }
        return link.route(on: HomeHostInput(environmentId: environment.id, name: environment.name,
                                            workspaces: workspaces, sessions: currentSessions, workOn: work.isOn), pins: pins)
    }
}

/// Navigation while a link waits for its host. A fold changes no route, and
/// placing a restored bare thread in its project is still the same visit.
public struct HandoffPosition: Equatable, Sendable {
    let sidebar: [Route]
    let root: Route?
    let depth: Int

    public init(sidebar: [Route], root: Route?, depth: Int) {
        self.sidebar = sidebar
        self.root = root
        self.depth = depth
    }

    public func moved(to next: Self, hosts: () -> [HomeHostInput]) -> Bool {
        guard self != next else { return false }
        guard sidebar == next.sidebar, depth == 0, case .thread = root,
              let placed = ShellPaths.relisted(root, hosts: hosts()) else { return true }
        return placed.root != next.root || next.depth != (placed.push == nil ? 0 : 1)
    }
}

/// One window's LifeKit presentations. A late dismissal cannot clear a sheet
/// that another view has since put in front of the thread.
public struct LifeSheetVisibility: Equatable, Sendable {
    private var owners: Set<UUID> = []
    public init() {}
    public var uncovered: Bool { owners.isEmpty }

    public mutating func set(_ owner: UUID, presented: Bool) {
        if presented { owners.insert(owner) } else { owners.remove(owner) }
    }
}
