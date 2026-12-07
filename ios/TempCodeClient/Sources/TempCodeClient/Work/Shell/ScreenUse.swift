import TempCodeContract

/// Which Work screens he opens (docs/agents/work.md "Screen use"), as the desktop's lib/workScreenUse.ts counts them:
/// one `work.use.opened` a job's view, a place or the Digest opened, sent and never awaited, so nothing on screen
/// waits on it. A view goes to its workspace's host; a place and the Digest, which have no workspace, to the Work home
/// alone, so each open is one row. The host reads the device kind from the phone's key. A key that may not (no
/// operate) sends nothing, and nothing is said.
public nonisolated enum ScreenUse {
    public struct Host: Sendable, Hashable {
        public var id: String
        /// The host's platform from its hello (`linux` is the box).
        public var platform: String?
        public var workOn: Bool
        /// The key may send `work.use.opened` here (`KeyMay.useOpened`).
        public var may: Bool
        /// Its Work workspaces, to find the one a job's key names.
        public var workspaces: [WorkspaceMeta]

        public init(id: String, platform: String?, workOn: Bool, may: Bool, workspaces: [WorkspaceMeta] = []) {
            self.id = id
            self.platform = platform
            self.workOn = workOn
            self.may = may
            self.workspaces = workspaces
        }
    }

    /// One open: the host it goes to and what it says.
    public struct Send: Sendable, Hashable {
        public var environmentId: String
        public var params: Methods.WorkUseOpened.Params
    }

    /// The desktop's column views (WORK_VIEWS): a place of the phone narrowed to one job is that job's view.
    static let views: Set<String> = ["mail", "messages", "tasks", "projects", "agenda", "prep", "scheduling", "people", "money", "files", "forms", "templates", "plays", "routines"]

    /// What the host takes as a screen's name (contract-work.ts `work.use.opened`).
    static func named(_ what: String) -> Bool {
        what.wholeMatch(of: /[a-z][a-z0-9-]{0,39}/) != nil
    }

    /// The Work home (the desktop's `workHome`): of the hosts with Work on, the box, else the first.
    public static func home(_ hosts: [Host]) -> Host? {
        let on = hosts.filter(\.workOn)
        return on.first { $0.platform == "linux" } ?? on.first
    }

    /// What opening `route` sends, or nil: a route that is no Work screen, a job no host holds, or a key that may not.
    public static func of(_ route: Route, hosts: [Host]) -> Send? {
        switch route.current {
        case .workView(let environmentId, let workspaceId, let view):
            return viewSend(view, workspaceId: workspaceId, on: hosts.first { $0.id == environmentId })
        case .place(.digest, _):
            return toHome(.digest, "digest", hosts)
        case .place(let place, let job?) where views.contains(place.rawValue):
            // A job's place (its Files) is the job's view, on the host that holds the job.
            for host in hosts {
                if let workspace = host.workspaces.first(where: { $0.kind == .work && ProjectPairs.key(host.id, $0) == job }) {
                    return viewSend(place.rawValue, workspaceId: workspace.id, on: host)
                }
            }
            return nil
        case .place(let place, _):
            return toHome(.place, place.rawValue, hosts)
        default:
            return nil
        }
    }

    /// One open's one chance (S11): a screen that comes on before its host's socket or workspace list is ready waits
    /// for them and then sends, once; a reconnect while it stays on screen counts nothing more. A new latch each time
    /// the screen comes on.
    public struct OpenLatch: Sendable, Hashable {
        public private(set) var spent = false

        public init() {}

        /// The send to make now, or nil: none yet (`send` nil or its host not `ready`), or this open already counted.
        public mutating func take(_ send: Send?, ready: Bool) -> Send? {
            guard !spent, let send, ready else { return nil }
            spent = true
            return send
        }
    }

    private static func viewSend(_ what: String, workspaceId: String, on host: Host?) -> Send? {
        guard let host, host.may, named(what) else { return nil }
        return Send(environmentId: host.id, params: .init(workspaceId: workspaceId, kind: .view, what: what))
    }

    private static func toHome(_ kind: Methods.WorkUseOpened.Params.Kind, _ what: String, _ hosts: [Host]) -> Send? {
        guard let home = home(hosts), home.may, named(what) else { return nil }
        return Send(environmentId: home.id, params: .init(kind: kind, what: what))
    }
}

extension WorkHost {
    /// He opened a Work screen (`ScreenUse.of`): never waited on by the screen; a failure loses one count and nothing else.
    public func useOpened(_ params: Methods.WorkUseOpened.Params) async {
        _ = try? await socket.request(Methods.WorkUseOpened.self, params)
    }
}
