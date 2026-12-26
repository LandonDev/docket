import Foundation
import TempCodeContract

/// The two columns of a tab's split.
public enum ShellColumn: Sendable, Hashable {
    case sidebar
    case detail
}

/// Which column each route opens in, and where a thread lives. The lists
/// stay in the sidebar; a thread, a new one's draft, Settings and Hosts
/// take the detail (a 320 pt sidebar is no place for a settings form), and so
/// do LifeOS's places (`lifePlaces`), which carry their own lists.
/// Collapsed, both push as one stack.
public enum ShellPaths {
    public static func column(of route: Route) -> ShellColumn {
        switch route {
        case .place(let place, _):
            return lifePlaces.contains(place) ? .detail : .sidebar
        case .workspace, .masters, .archived, .archivedThreads, .archivedProjects, .outbox, .digest, .computers, .folder, .servers, .github:
            return .sidebar
        case .project, .thread, .prototypes, .look, .settings, .masterPage, .hosts, .server, .serverTerminal, .serverFolder, .serverFile, .outboxItem, .workSettings, .houseRules, .workView, .file, .chat, .person, .lifeTask, .lifeProject, .prep, .clash, .filesFile, .msformAnswers, .githubItem:
            return .detail
        }
    }

    /// The tab a route opens in when something outside a tab names it (a notice, a link, an old
    /// save): the places and what is in them in Today; every thread, job and repo on Home.
    public static func tab(of route: Route) -> AppTab {
        switch route {
        case .place, .outbox, .digest, .computers, .outboxItem, .workSettings, .houseRules, .workView, .file, .chat, .person, .lifeTask, .lifeProject, .prep, .clash, .folder, .filesFile, .msformAnswers:
            return .work
        case .thread, .project, .workspace, .archived, .archivedThreads, .archivedProjects, .prototypes, .look, .settings, .masters, .masterPage, .hosts, .servers, .server, .serverTerminal, .serverFolder, .serverFile:
            return .home
        case .github, .githubItem:
            return .inbox
        }
    }

    /// The page a thread stands on when nothing he did led to it (a notice, a link, a widget, the switcher): its job's,
    /// its repo's or Chats'; a draft on the row its scope is in. Nil while no list holds it, and for any other route.
    public nonisolated static func page(under route: Route, hosts: [HomeHostInput]) -> Route? {
        if case .project(let scope, nil, _) = route {
            return WorkspaceIdentity(hosts: hosts).resolve(scope, hosts: hosts).map { .workspace(key: $0) }
        }
        guard let shown = thread(of: route), let host = hosts.first(where: { $0.environmentId == shown.environmentId }),
              let root = ThreadStrip.root(of: shown.sessionId, in: host.sessions),
              let tab = WorkspaceIdentity(hosts: hosts).tab(of: root, on: host) else { return nil }
        return .workspace(key: tab == HomeSections.workChatsKey ? HomeSections.chatsKey : tab)
    }

    /// The list a route from outside stands on, so Back from it is that list: a held item over
    /// the Outbox. Nil for a route that opens alone.
    public static func list(under route: Route) -> Route? {
        if case .outboxItem = route { return .place(.outbox) }
        if case .chat = route { return .place(.messages) }
        if case .person = route { return .place(.people) }
        // A meeting's page and a clash are reached from Today's rows: from outside, Back is Today.
        if case .prep = route { return .place(.today) }
        if case .clash = route { return .place(.today) }
        // A project's page is reached from Today's Due rows.
        if case .lifeProject = route { return .place(.today) }
        // A folder or a file named from outside stands on Files.
        if case .folder = route { return .place(.files) }
        if case .filesFile = route { return .place(.files) }
        switch route {
        case .server, .serverTerminal, .serverFolder, .serverFile: return .servers
        case .githubItem: return .github
        default: break
        }
        return nil
    }

    /// What a detail root is as a screen: a project's shell is the same
    /// screen whichever of its threads it shows, so a chip's tap swaps the
    /// thread under the strip and keeps the strip; anything else is its route.
    public static func identity(of route: Route?) -> String {
        switch route {
        case .project(let key, _, _)?: return "project:\(key)"
        case let route?: return String(describing: route)
        case nil: return ""
        }
    }

    /// The thread a route shows: a bare thread, or the one a shell holds.
    public static func shown(_ route: Route?) -> (environmentId: String, sessionId: String)? {
        switch route {
        case .thread(let environmentId, let sessionId, _)?: return (environmentId, sessionId)
        case .project(_, let thread?, _)?: return split(thread)
        default: return nil
        }
    }

    /// A chip id (`<environmentId>:<sessionId>`) in its two parts. An
    /// environment id never holds a colon; a session id may.
    public static func split(_ thread: String) -> (environmentId: String, sessionId: String)? {
        guard let colon = thread.firstIndex(of: ":") else { return nil }
        let env = String(thread[..<colon])
        let id = String(thread[thread.index(after: colon)...])
        return env.isEmpty || id.isEmpty ? nil : (env, id)
    }

    /// The thread a route shows: a thread's own, or the one a project's shell has open.
    public static func thread(of route: Route) -> (environmentId: String, sessionId: String)? {
        switch route {
        case .thread(let environmentId, let sessionId, _): (environmentId, sessionId)
        case .project(_, let thread?, _): split(thread)
        default: nil
        }
    }

    /// Where a route opens: the detail's root and what to push over it.
    public struct Placement: Sendable, Hashable {
        public var root: Route
        public var push: Route?
    }

    /// Every root opens in the shell of the row it belongs to (`WorkspaceIdentity.tab`): its job's, its repo's, or
    /// Chats'; a subagent opens its root's shell and pushes over it; a thread no host lists opens bare. Any other
    /// route is itself.
    public nonisolated static func place(_ route: Route, hosts: [HomeHostInput]) -> Placement {
        guard case .thread(let environmentId, let sessionId, let seq) = route,
              let host = hosts.first(where: { $0.environmentId == environmentId }),
              let root = ThreadStrip.root(of: sessionId, in: host.sessions),
              case .workspace(let key)? = page(under: route, hosts: hosts) else { return Placement(root: route, push: nil) }
        if root.id == sessionId {
            return Placement(root: .project(key: key, thread: "\(environmentId):\(sessionId)", seq: seq), push: nil)
        }
        return Placement(root: .project(key: key, thread: "\(environmentId):\(root.id)"), push: route)
    }

    /// A thread that opened bare because its host had not listed it yet (a
    /// notification's tap on a cold launch, a thread made a moment ago),
    /// placed where `place` puts it now that the lists know it; nil while
    /// it still opens bare, and for any other route.
    public nonisolated static func relisted(_ root: Route?, hosts: [HomeHostInput]) -> Placement? {
        guard let root, case .thread = root else { return nil }
        let placed = place(root, hosts: hosts)
        return placed.root == root ? nil : placed
    }

    /// Whether the shell still waits on the lists for the bare thread at the
    /// detail's root (`relisted`), nothing pushed over it. A root still bare
    /// after its host's complete list is `settled` with what decided it: the
    /// count of that host's complete lists (`lists`, 0 before the first; a
    /// walk cut short is no list), its workspace and project lists' stamp
    /// (`catalog`: their push, or a list answer after one that failed) and
    /// how the host names the thread (`placing`: absent, or the fields that
    /// place it, `BareSettle.placing`). It is looked at again only when one
    /// of them moves. The three are the client's stamps and its untracked
    /// index (`EnvironmentClient.completeLists`, `catalogStamp`,
    /// `watchPlacing`), so a push that moves none of them re-runs nothing,
    /// and the lists (`hosts`, every host's rows) are built only then.
    public nonisolated static func awaitsListing(_ root: Route?, stackEmpty: Bool, settled: inout BareSettle?, lists: (String) -> Int, catalog: (String) -> Int, placing: (String, String) -> String?, hosts: () -> [HomeHostInput]) -> Bool {
        guard let root, case .thread(let environmentId, let sessionId, _) = root, stackEmpty else { return false }
        let now = BareSettle(root: root, lists: lists(environmentId), catalog: catalog(environmentId), placing: placing(environmentId, sessionId))
        if now == settled { return false }
        if relisted(root, hosts: hosts()) != nil { return true }
        if now.lists > 0 { settled = now }
        return false
    }
}

/// One tab's place: the sidebar's routes, the route at the detail's root,
/// and whatever the detail pushed over it (the app's own routes, encoded by
/// the app as a `NavigationPath.CodableRepresentation`, opaque here).
public struct ColumnMemory: Codable, Hashable, Sendable {
    public var sidebar: [Route]
    public var detailRoot: Route?
    public var detailStack: Data?
    /// This tab's own sidebar toggle; nil in a save from before each tab kept its own.
    public var sidebarShown: Bool?
    /// A landing still showing its list over his hidden sidebar (`WorkTab.ListLanding`), so a same-day relaunch comes
    /// back on the list he saw; nil in an older save, and when none is in force.
    public var landing: WorkTab.ListLanding?

    public init(sidebar: [Route] = [], detailRoot: Route? = nil, detailStack: Data? = nil, sidebarShown: Bool? = nil, landing: WorkTab.ListLanding? = nil) {
        self.sidebar = sidebar
        self.detailRoot = detailRoot
        self.detailStack = detailStack
        self.sidebarShown = sidebarShown
        self.landing = landing
    }

    /// Nothing open and nothing pushed: the tab at its root.
    public var isRoot: Bool { sidebar.isEmpty && detailRoot == nil }

    private enum CodingKeys: String, CodingKey { case sidebar, detailRoot, detailStack, sidebarShown, landing }

    /// A route this build cannot read (a later contract changed one of its bodies) costs only itself: the sidebar
    /// keeps the routes before it, and a detail root it cannot read goes with what was pushed over it. The other
    /// tabs, and the rest of this one, come back.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        var sidebar: [Route] = []
        if var list = try? c.nestedUnkeyedContainer(forKey: .sidebar) {
            while !list.isAtEnd, let route = try? list.decode(Route.self) { sidebar.append(route) }
        }
        self.sidebar = sidebar
        let saved = c.contains(.detailRoot) && (try? c.decodeNil(forKey: .detailRoot)) == false
        let root = try? c.decode(Route.self, forKey: .detailRoot)
        // Restore the job, never repeat a tap. Reopening its sheet can cover a cold thread link.
        if case .lifeTask(let host, let job, _, _)? = root {
            detailRoot = .workView(environmentId: host, workspaceId: job, view: "tasks")
        } else {
            detailRoot = saved ? root : nil
        }
        detailStack = saved && root == nil ? nil : (try? c.decodeIfPresent(Data.self, forKey: .detailStack)) ?? nil
        sidebarShown = (try? c.decodeIfPresent(Bool.self, forKey: .sidebarShown)) ?? nil
        landing = (try? c.decodeIfPresent(WorkTab.ListLanding.self, forKey: .landing)) ?? nil
    }
}

/// Where the person was, shape-independent: the same snapshot opens a
/// thread on top of the Project list folded and in the detail beside it
/// unfolded. The app writes it on every navigator change under
/// `navigation.memory.v3` and restores it before the first frame.
public struct NavigationSnapshot: Codable, Hashable, Sendable {
    public static let key = "navigation.memory.v3"
    /// v2 kept a thread at the detail's root and a project's list in the
    /// sidebar; its routes mean other screens now.
    public static let v2Key = "navigation.memory.v2"

    /// What a launch restores: the v3 snapshot whole, else v2's tab and
    /// toggle with every column at its root (mapping a v2 thread to its
    /// project needs the session cache, which the restore runs before).
    public static func restore(v3: Data?, v2: Data?) -> NavigationSnapshot? {
        if let v3, let snapshot = try? JSONDecoder().decode(NavigationSnapshot.self, from: v3) { return snapshot }
        struct Old: Decodable {
            var tab: AppTab
            var sidebarShown: Bool?
        }
        guard let v2, let old = try? JSONDecoder().decode(Old.self, from: v2) else { return nil }
        return NavigationSnapshot(tab: old.tab, sidebarShown: old.sidebarShown ?? true, hasWorkTab: nil, oneList: nil)
    }

    public var tab: AppTab
    public var columns: [AppTab: ColumnMemory]
    /// The sidebar toggle of a save from before each tab kept its own (`ColumnMemory.sidebarShown`);
    /// still written, as Home's.
    public var sidebarShown: Bool
    /// True in a save made with the Work tab. One without it keeps Work's screens on Home, and
    /// `movingWork` moves them once the lists can say which are Work's.
    public var hasWorkTab: Bool?
    /// True in a save made since jobs and repos are one list. One without it can keep a job's page and its threads in
    /// the Work tab, and `joining` moves them once the lists can say whose they are.
    public var oneList: Bool?

    public init(tab: AppTab = .home, columns: [AppTab: ColumnMemory] = [:], sidebarShown: Bool = true, hasWorkTab: Bool? = true, oneList: Bool? = true) {
        self.tab = tab
        self.columns = columns
        self.sidebarShown = sidebarShown
        self.hasWorkTab = hasWorkTab
        self.oneList = oneList
    }

    /// A tab's sidebar toggle: its own, else the old save's one toggle.
    public func sidebarShown(in tab: AppTab) -> Bool { self[tab].sidebarShown ?? sidebarShown }

    /// A save from before jobs and repos were one list, in the new shape (docs/IOS-DESIGN.md "Saved places move over").
    /// Each tab's place moves whole, by where it starts: one that starts at a place (Mail, the Outbox) is Today's; one
    /// that starts at a job, a repo or a thread is Home's. The tab follows him. Where both tabs held a place of Home's,
    /// the one he was looking at stays and `left` is the thread the other had open. `resolve` names the row that holds a
    /// key now (`WorkspaceIdentity.resolve`), so this waits for the lists; a key no list holds stays as it was.
    public func joining(resolve: (String) -> String?) -> (snapshot: NavigationSnapshot, left: Route?) {
        guard oneList != true else { return (self, nil) }
        var next = self
        next.oneList = true
        next.hasWorkTab = true
        func renamed(_ route: Route) -> Route {
            switch route.current {
            case .workspace(let key): return .workspace(key: resolve(key) ?? key)
            case .archivedThreads(let env, let id), .archivedProjects(let env, let id): return .archived(key: resolve("\(env):\(id)") ?? "\(env):\(id)")
            // A thread's shell takes its row's key; a draft keeps its own, which its words are saved under.
            case .project(let key, let thread?, let seq): return .project(key: resolve(key) ?? key, thread: thread, seq: seq)
            case let route: return route
            }
        }
        func moved(_ column: ColumnMemory) -> ColumnMemory {
            var column = column
            column.sidebar = column.sidebar.map(renamed)
            column.detailRoot = column.detailRoot.map(renamed)
            // Masters is a list now: it stands in the list's column.
            if column.detailRoot == .masters {
                column.sidebar = [.masters]
                column.detailRoot = nil
                column.detailStack = nil
            }
            return column
        }
        func start(_ column: ColumnMemory) -> AppTab? { (column.sidebar.first ?? column.detailRoot).map(ShellPaths.tab) }
        let home = moved(self[.home]), work = moved(self[.work])
        let homeStays = start(home) != .work, workMoves = start(work) == .home
        switch (homeStays, workMoves) {
        case (true, false):
            next[.home] = home
            if columns[.work] != nil { next[.work] = work }
            return (next, nil)
        case (false, true):
            // Each held the other's: they change places.
            next[.home] = work
            next[.work] = home
            next.tab = tab == .home ? .work : tab == .work ? .home : tab
            return (next, nil)
        case (true, true):
            let keepsWork = tab == .work || home.isRoot
            next[.home] = keepsWork ? work : home
            next.columns[.work] = nil
            if tab == .work { next.tab = .home }
            return (next, keepsWork ? home.detailRoot : work.detailRoot)
        case (false, false):
            // Home held one of Work's places (a save from before that tab): Work's own, when it has one, is newer.
            next[.home] = ColumnMemory(sidebarShown: home.sidebarShown)
            next[.work] = work.isRoot ? home : work
            if tab == .home { next.tab = .work }
            return (next, nil)
        }
    }

    public subscript(tab: AppTab) -> ColumnMemory {
        get { columns[tab] ?? ColumnMemory() }
        set { columns[tab] = newValue }
    }
}

/// What left a bare thread bare (`ShellPaths.awaitsListing`): its route, the
/// host's complete lists so far, its workspace and project lists' stamp, and
/// the fields its place reads, nil while the host has not named it.
public struct BareSettle: Sendable, Hashable {
    public var root: Route
    public var lists: Int
    public var catalog: Int
    public var placing: String?

    public init(root: Route, lists: Int, catalog: Int = 0, placing: String?) {
        self.root = root
        self.lists = lists
        self.catalog = catalog
        self.placing = placing
    }

    /// The meta's fields `ShellPaths.place` reads: its project, workspace, parent and folder.
    public static func placing(of meta: SessionMeta) -> String {
        [meta.projectId ?? "", meta.workspaceId ?? "", meta.parentId ?? "", meta.cwd].joined(separator: "\u{1F}")
    }
}
