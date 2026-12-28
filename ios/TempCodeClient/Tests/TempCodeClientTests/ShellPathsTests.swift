import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// An open file, as its host lists it.
private let openFile = try! JSONDecoder().decode(CanvasItem.self, from: Data(#"{"id":"i1","sessionId":"s1","workspaceId":"w1","kind":"pdf","title":"Rules","source":{"at":"file","host":"box","path":"/w/rules.pdf"},"state":"open","position":0,"rev":1,"createdAt":1,"updatedAt":1}"#.utf8))

/// One instance of every `Route` case: a new case must be listed here and given a column.
private let everyRoute: [Route] = [
    .thread(environmentId: "e", sessionId: "s", seq: nil),
    .workspace(key: "w"),
    .project(key: "p", thread: nil, seq: nil),
    .archived(key: "w"),
    .archivedThreads(environmentId: "e", projectId: "p"),
    .archivedProjects(environmentId: "e", workspaceId: "w"),
    .settings,
    .masters,
    .hosts,
    .place(.outbox),
    .place(.mail, job: "link:w"),
    .outbox,
    .digest,
    .computers,
    .outboxItem(environmentId: "e", ref: "host:h1"),
    .workSettings,
    .houseRules(environmentId: "e", workspaceId: "w"),
    .workView(environmentId: "e", workspaceId: "w", view: "mail"),
    .file(environmentId: "e", item: openFile, sessionId: nil),
    .chat(environmentId: "e", workspaceId: "w", chatId: "c"),
    .person(environmentId: "e", workspaceId: "w", personId: "p"),
    .prep(environmentId: "e", workspaceId: "w", eventId: "ev"),
    .clash(environmentId: "e", clashId: "a-b"),
    .folder(environmentId: "e", workspaceId: "w", placeId: "folder", at: .file(.init(host: "box", path: "/w/Budgets")), title: "Budgets"),
    .filesFile(environmentId: "e", workspaceId: "w", placeId: "folder", entry: FileEntry(key: "file:box:/w/A.pdf", ref: .file(.init(host: "box", path: "/w/A.pdf")), folder: nil, name: "A.pdf", kind: .pdf)),
    .msformAnswers(environmentId: "e", workspaceId: "w", formId: "f")
]

private let serverRoutes: [Route] = [
    .servers,
    .server(id: "server_1"),
    .serverTerminal(id: "terminal_1"),
    .serverFolder(serverId: "server_1", path: nil),
    .serverFile(serverId: "server_1", path: "/srv/shop.conf")
]

@Suite struct ShellPathsTests {
    @Test func `every route has a column: the lists in the sidebar, the project's shell and the screens in the detail`() {
        #expect(everyRoute.count == 26)
        let sidebar = everyRoute.filter { ShellPaths.column(of: $0) == .sidebar }
        let detail = everyRoute.filter { ShellPaths.column(of: $0) == .detail }
        #expect(sidebar.count + detail.count == everyRoute.count)
        #expect(sidebar == [.workspace(key: "w"), .archived(key: "w"), .archivedThreads(environmentId: "e", projectId: "p"), .archivedProjects(environmentId: "e", workspaceId: "w"), .masters, .place(.outbox), .outbox, .digest, .computers, everyRoute[23]])
        // LifeOS's places carry their own lists, so they take the detail (`ShellPaths.lifePlaces`).
        #expect(detail.count == 16)
        #expect(detail.contains(.place(.mail, job: "link:w")))
        // A conversation is the detail over Messages' list, which stays in the sidebar.
        #expect(ShellPaths.column(of: .chat(environmentId: "e", workspaceId: "w", chatId: "c")) == .detail)
        #expect(ShellPaths.column(of: .place(.messages)) == .sidebar)
        #expect(ShellPaths.list(under: .chat(environmentId: "e", workspaceId: "w", chatId: "c")) == .place(.messages))
        #expect(ShellPaths.tab(of: .chat(environmentId: "e", workspaceId: "w", chatId: "c")) == .work)
        // A person over People's list; a meeting's page and a clash, reached from Today, stand on Today from outside.
        #expect(ShellPaths.list(under: .person(environmentId: "e", workspaceId: "w", personId: "p")) == .place(.people))
        #expect(ShellPaths.list(under: .prep(environmentId: "e", workspaceId: "w", eventId: "ev")) == .place(.today))
        #expect(ShellPaths.list(under: .clash(environmentId: "e", clashId: "a-b")) == .place(.today))
        // A Microsoft form's answers (M5b) are a Work screen in the detail, kept through a relaunch.
        let answers = Route.msformAnswers(environmentId: "e", workspaceId: "w", formId: "f")
        #expect(ShellPaths.column(of: answers) == .detail)
        #expect(ShellPaths.tab(of: answers) == .work)
        #expect(try! JSONDecoder().decode(Route.self, from: JSONEncoder().encode(answers)) == answers)
        for route in everyRoute.dropLast(3).suffix(3) {
            #expect(ShellPaths.column(of: route) == .detail)
            #expect(ShellPaths.tab(of: route) == .work)
            #expect(try! JSONDecoder().decode(Route.self, from: JSONEncoder().encode(route)) == route)
        }
        #expect(ShellPaths.column(of: .file(environmentId: "e", item: openFile, sessionId: "s1")) == .detail)
        #expect(ShellPaths.column(of: .outboxItem(environmentId: "e", ref: "host:h1")) == .detail)
        #expect(ShellPaths.column(of: .project(key: "p", thread: "e:s")) == .detail)
        #expect(ShellPaths.column(of: .settings) == .detail)
        #expect(ShellPaths.column(of: .hosts) == .detail)
    }

    @Test func `a Files folder is a sidebar route a launch restores, and a file picked in it takes the detail`() throws {
        let folder = everyRoute[23]
        let file = everyRoute[24]
        #expect(ShellPaths.column(of: folder) == .sidebar)
        #expect(ShellPaths.column(of: file) == .detail)
        #expect(ShellPaths.tab(of: folder) == .work)
        #expect(ShellPaths.list(under: file) == .place(.files))
        let far = Route.folder(environmentId: "e", workspaceId: "w", placeId: "pc1", at: .file(.init(host: "pc", path: "J:\\Esports")), title: "Esports", through: "pc")
        var snapshot = NavigationSnapshot(tab: .work)
        snapshot[.work] = ColumnMemory(sidebar: [.place(.files), folder, far], detailRoot: file)
        let back = try JSONDecoder().decode(NavigationSnapshot.self, from: JSONEncoder().encode(snapshot))
        #expect(back == snapshot)
        #expect(back[.work].sidebar.last == far)
        // A folder saved before `through` was a field reads as one of the job's own host.
        let old = #"{"folder":{"environmentId":"e","workspaceId":"w","placeId":"folder","at":{"at":"place","id":"folder"},"title":"Dummy Esports"}}"#
        #expect(try JSONDecoder().decode(Route.self, from: Data(old.utf8)) == .folder(environmentId: "e", workspaceId: "w", placeId: "folder", at: .place(.init(id: "folder")), title: "Dummy Esports"))
    }

    @Test func `Servers is a list in the sidebar of Home; a server, its terminals and its files take the detail and come back after a launch`() throws {
        #expect(serverRoutes.map(ShellPaths.column) == [.sidebar, .detail, .detail, .detail, .detail])
        #expect(serverRoutes.allSatisfy { ShellPaths.tab(of: $0) == .home })
        #expect(serverRoutes.dropFirst().allSatisfy { ShellPaths.list(under: $0) == .servers })
        #expect(try JSONDecoder().decode([Route].self, from: JSONEncoder().encode(serverRoutes)) == serverRoutes)
    }

    @Test func `a LifeOS project's page from Today is a Work detail route a launch restores, standing on Today`() throws {
        let route = Route.lifeProject(environmentId: "e", workspaceId: "w", projectId: "proj-1")
        #expect(ShellPaths.column(of: route) == .detail)
        #expect(ShellPaths.tab(of: route) == .work)
        #expect(ShellPaths.list(under: route) == .place(.today))
        #expect(try JSONDecoder().decode(Route.self, from: JSONEncoder().encode(route)) == route)
        var snapshot = NavigationSnapshot(tab: .work)
        snapshot[.work] = ColumnMemory(sidebar: [.place(.today)], detailRoot: route)
        #expect(try JSONDecoder().decode(NavigationSnapshot.self, from: JSONEncoder().encode(snapshot)) == snapshot)
    }

    @Test func `GitHub's inbox is a list of Needs You, its items beside it`() throws {
        let item = GithubInboxItem(kind: .pr, repo: "acme/app", number: 1, title: "Fix", url: "https://github.com/acme/app/pull/1", state: .open, draft: false, updatedAt: "2026-10-20T10:00:00Z", author: nil, assignees: [], labels: [], reviewDecision: .init(rawValue: "NONE"), headRefName: "fix", baseRefName: "main", checks: nil, reviewRequested: [])
        let route = Route.githubItem(environmentId: "e", item: item)
        #expect(ShellPaths.column(of: .github) == .sidebar)
        #expect(ShellPaths.column(of: route) == .detail)
        #expect(ShellPaths.list(under: route) == .github)
        #expect(ShellPaths.tab(of: route) == .inbox)
        #expect(try JSONDecoder().decode(Route.self, from: JSONEncoder().encode(route)) == route)
    }

    @Test func `an open file's page is a route a launch restores`() throws {
        let route = Route.file(environmentId: "e", item: openFile, sessionId: "s1")
        #expect(try JSONDecoder().decode(Route.self, from: JSONEncoder().encode(route)) == route)
    }

    @Test func `a snapshot round-trips through JSON with a detail open`() throws {
        var snapshot = NavigationSnapshot(tab: .inbox, sidebarShown: false)
        snapshot[.home] = ColumnMemory(sidebar: [.workspace(key: "w")], detailRoot: .project(key: "p", thread: "e:s", seq: 12), detailStack: Data([1, 2, 3]))
        snapshot[.search] = ColumnMemory(detailRoot: .thread(environmentId: "e", sessionId: "hit", seq: 4))
        let data = try JSONEncoder().encode(snapshot)
        let back = try JSONDecoder().decode(NavigationSnapshot.self, from: data)
        #expect(back == snapshot)
        #expect(back[.home].sidebar == [.workspace(key: "w")])
        #expect(back[.home].detailRoot == .project(key: "p", thread: "e:s", seq: 12))
        #expect(back[.home].detailStack == Data([1, 2, 3]))
        #expect(back[.search].detailRoot == .thread(environmentId: "e", sessionId: "hit", seq: 4))
        // The tabs key the object by name, so a hand-read snapshot is legible.
        let text = String(decoding: data, as: UTF8.self)
        #expect(text.contains("\"home\""))
        #expect(text.contains("\"search\""))
    }

    @Test func `a snapshot round-trips with no detail and reads empty columns for a tab it never saw`() throws {
        var snapshot = NavigationSnapshot()
        snapshot[.home] = ColumnMemory(sidebar: [.workspace(key: "w")])
        let back = try JSONDecoder().decode(NavigationSnapshot.self, from: JSONEncoder().encode(snapshot))
        #expect(back == snapshot)
        #expect(back.tab == .home)
        #expect(back.sidebarShown)
        #expect(back[.home].detailRoot == nil)
        #expect(back[.home].detailStack == nil)
        #expect(back[.inbox] == ColumnMemory())
    }

    @Test func `a project route saved without its thread decodes as the draft`() throws {
        let data = Data(#"{"project":{"key":"link:pl_1"}}"#.utf8)
        #expect(try JSONDecoder().decode(Route.self, from: data) == .project(key: "link:pl_1", thread: nil, seq: nil))
    }

    @Test func `a shell is one screen whichever thread it shows`() {
        #expect(ShellPaths.identity(of: .project(key: "k", thread: "e:a")) == ShellPaths.identity(of: .project(key: "k", thread: "e:b")))
        #expect(ShellPaths.identity(of: .project(key: "k")) == ShellPaths.identity(of: .project(key: "k", thread: "e:b")))
        #expect(ShellPaths.identity(of: .project(key: "k")) != ShellPaths.identity(of: .project(key: "j")))
        #expect(ShellPaths.identity(of: open("e", "a")) != ShellPaths.identity(of: open("e", "b")))
        #expect(ShellPaths.shown(.project(key: "k", thread: "env_x:s:1"))! == ("env_x", "s:1"))
        #expect(ShellPaths.shown(.project(key: "k")) == nil)
        #expect(ShellPaths.shown(open("e", "a"))! == ("e", "a"))
    }

    @Test func `every root opens in its repo's or job's shell, whatever project it is filed in; a subagent pushes over its root's`() {
        let hosts = [fixture()]
        // A card's line, a notification and a search hit all name a thread; each places it the same way.
        #expect(ShellPaths.place(open("e", "a", seq: 7), hosts: hosts) == .init(root: .project(key: "code:e:wa", thread: "e:a", seq: 7), push: nil))
        #expect(ShellPaths.place(open("e", "kid", seq: 3), hosts: hosts) == .init(root: .project(key: "code:e:wa", thread: "e:a"), push: open("e", "kid", seq: 3)))
        let loose = ShellPaths.place(open("e", "loose"), hosts: hosts)
        #expect(loose.root == .project(key: "code:e:wa", thread: "e:loose"))
        #expect(ThreadStrip.scope(key: "loose:e:wa", hosts: hosts)?.roots.map(\.item.meta.id) == ["loose"])
        // A chat outside every workspace opens in Chats' shell; a thread no host lists opens bare.
        #expect(ShellPaths.place(open("e", "stray"), hosts: hosts).root == .project(key: HomeSections.chatsKey, thread: "e:stray"))
        #expect(ThreadStrip.scope(key: HomeSections.chatsKey, hosts: hosts)?.roots.map(\.item.meta.id) == ["stray"])
        #expect(ShellPaths.place(open("e", "unknown"), hosts: hosts).root == open("e", "unknown"))
        // An archived thread stands on its repo's page too, so Back from it is that page.
        #expect(ShellPaths.place(open("e", "gone"), hosts: hosts).root == .project(key: "code:e:wa", thread: "e:gone"))
        #expect(ShellPaths.place(.settings, hosts: hosts).root == .settings)
    }

    @Test func `a bare thread a complete list left bare is looked at again only when its host lists or names it`() {
        let listed = fixture()
        let empty = HomeHostInput(environmentId: "e", name: "e", workspaces: [], projects: [], sessions: [])
        var settled: BareSettle?
        var built = 0
        func awaits(_ root: Route, lists: Int, hosts: HomeHostInput, stack: Bool = true) -> Bool {
            ShellPaths.awaitsListing(root, stackEmpty: stack, settled: &settled, lists: { _ in lists }, catalog: { _ in 0 }, placing: { _, id in hosts.sessions.first { $0.id == id }.map { BareSettle.placing(of: $0) } }, hosts: { built += 1; return [hosts] })
        }
        // Before the first complete list: looked for on every pass, and placed once it lands.
        #expect(!awaits(open("e", "a"), lists: 0, hosts: empty))
        #expect(!awaits(open("e", "a"), lists: 0, hosts: empty))
        #expect(settled == nil)
        #expect(awaits(open("e", "a"), lists: 1, hosts: listed))
        #expect(built == 3)
        // A thread its host does not list: one look after the list, then none on unrelated pushes.
        #expect(!awaits(open("e", "unknown"), lists: 1, hosts: listed))
        #expect(settled?.root == open("e", "unknown"))
        for _ in 0..<5 { #expect(!awaits(open("e", "unknown"), lists: 1, hosts: listed)) }
        #expect(built == 4)
        // The host's next complete list looks once more.
        #expect(!awaits(open("e", "unknown"), lists: 2, hosts: listed))
        #expect(built == 5)
        // Another root is looked at again; something pushed over the root waits on nothing.
        #expect(awaits(open("e", "a"), lists: 2, hosts: listed))
        #expect(!awaits(open("e", "a"), lists: 2, hosts: listed, stack: false))
        #expect(built == 6)
    }

    @Test func `a walk cut short settles nothing, and a later push naming the thread places it`() {
        let listed = fixture()
        // The thread's own sessions push has not landed: the host lists it nowhere yet.
        let before = HomeHostInput(environmentId: "e", name: "e", workspaces: listed.workspaces, projects: listed.projects, sessions: listed.sessions.filter { $0.id != "a" })
        var settled: BareSettle?
        var built = 0
        func awaits(lists: Int, hosts: HomeHostInput) -> Bool {
            ShellPaths.awaitsListing(open("e", "a"), stackEmpty: true, settled: &settled, lists: { _ in lists }, catalog: { _ in 0 }, placing: { _, id in hosts.sessions.first { $0.id == id }.map { BareSettle.placing(of: $0) } }, hosts: { built += 1; return [hosts] })
        }
        // An early-ended walk counts no list (EnvironmentClient.completeLists): nothing settles.
        #expect(!awaits(lists: 0, hosts: before))
        #expect(settled == nil)
        // A complete list without it settles, with the host naming nothing.
        #expect(!awaits(lists: 1, hosts: before))
        #expect(settled == BareSettle(root: open("e", "a"), lists: 1, placing: nil))
        #expect(!awaits(lists: 1, hosts: before))
        #expect(built == 2)
        // Its push lands: looked at again, and placed in its shell.
        #expect(awaits(lists: 1, hosts: listed))
        #expect(ShellPaths.relisted(open("e", "a"), hosts: [listed])?.root == .project(key: "code:e:wa", thread: "e:a"))
        #expect(built == 3)
    }

    @Test func `a workspaces or projects push looks at a settled bare thread again`() {
        // A failed workspace.list at launch: the list is whole, the workspaces are not, so the thread opens bare.
        let listed = fixture()
        let noWorkspaces = HomeHostInput(environmentId: "e", name: "e", workspaces: [], projects: [], sessions: listed.sessions)
        var settled: BareSettle?
        var built = 0
        func awaits(catalog: Int, hosts: HomeHostInput) -> Bool {
            ShellPaths.awaitsListing(open("e", "a"), stackEmpty: true, settled: &settled, lists: { _ in 1 }, catalog: { _ in catalog }, placing: { _, id in hosts.sessions.first { $0.id == id }.map { BareSettle.placing(of: $0) } }, hosts: { built += 1; return [hosts] })
        }
        #expect(!awaits(catalog: 1, hosts: noWorkspaces))
        #expect(!awaits(catalog: 1, hosts: noWorkspaces))
        #expect(built == 1)
        // The workspaces push lands: the stamp moves, the thread is placed.
        #expect(awaits(catalog: 2, hosts: listed))
        #expect(built == 2)
    }

    @Test func `a thread opened bare before its host listed it moves into its shell once the list lands`() {
        // A notification's tap on a cold launch: the host is paired but has listed nothing yet.
        let listed = fixture()
        let empty = HomeHostInput(environmentId: "e", name: "e", workspaces: [], projects: [], sessions: [])
        let tapped = open("e", "a", seq: 7)
        #expect(ShellPaths.place(tapped, hosts: [empty]).root == tapped)
        #expect(ShellPaths.relisted(tapped, hosts: [empty]) == nil)
        #expect(ShellPaths.relisted(tapped, hosts: [listed]) == .init(root: .project(key: "code:e:wa", thread: "e:a", seq: 7), push: nil))
        // A subagent lands over its root's shell; a chat outside every workspace over Chats; a shell is no bare thread.
        #expect(ShellPaths.relisted(open("e", "kid"), hosts: [listed])?.push == open("e", "kid"))
        #expect(ShellPaths.relisted(open("e", "stray"), hosts: [listed])?.root == .project(key: HomeSections.chatsKey, thread: "e:stray"))
        #expect(ShellPaths.relisted(.project(key: "e:p1", thread: "e:a"), hosts: [listed]) == nil)
        #expect(ShellPaths.relisted(nil, hosts: [listed]) == nil)
    }

    @Test func `folded and unfolded place a thread the same and a snapshot restores it equal`() throws {
        let hosts = [fixture()]
        // One placement, whatever the pose: the navigator puts the detail root on top of the sidebar or beside it.
        let placed = ShellPaths.place(open("e", "a"), hosts: hosts)
        var snapshot = NavigationSnapshot()
        snapshot[.home] = ColumnMemory(sidebar: [.workspace(key: "e:wa")], detailRoot: placed.root)
        snapshot[.search] = ColumnMemory(detailRoot: ShellPaths.place(open("e", "a", seq: 9), hosts: hosts).root)
        let back = try #require(NavigationSnapshot.restore(v3: JSONEncoder().encode(snapshot), v2: nil))
        #expect(back == snapshot)
        #expect(back[.home].detailRoot == .project(key: "code:e:wa", thread: "e:a"))
        // Search keeps its own place: the same shell in its detail, its hit's row named.
        #expect(back[.search].detailRoot == .project(key: "code:e:wa", thread: "e:a", seq: 9))
    }

    @Test func `a thread from outside stands on the page of the job it was started from, else its repo's, or Chats'`() {
        var host = fixture()
        host.workOn = true
        host.workspaces.append(WorkspaceMeta(id: "job", name: "Bakery", path: "/work/bakery", git: false, kind: .work, sector: "bakery", createdAt: 1))
        #expect(ShellPaths.page(under: open("e", "kid"), hosts: [host]) == .workspace(key: "code:e:wa"))
        #expect(ShellPaths.page(under: open("e", "stray"), hosts: [host]) == .workspace(key: HomeSections.chatsKey))
        #expect(ShellPaths.page(under: open("e", "unknown"), hosts: [host]) == nil)
        #expect(ShellPaths.page(under: .settings, hosts: [host]) == nil)
        // The repo joins the job: its threads stand on the job's page.
        host.links = [WorkspaceLink(id: "l1", workHost: "e", workWorkspaceId: "job", workName: "Bakery", workSector: "bakery", codeHost: "e", codeWorkspaceId: "wa", codeLinkId: nil, codeName: "wa", madeAt: 1)]
        #expect(ShellPaths.page(under: open("e", "a"), hosts: [host]) == .workspace(key: "job:bakery"))
    }
}

@Suite struct ShellPathsThreadTests {
    @Test("the thread a route shows: a thread's own, a project shell's open one, else none") func theThreadARouteShows() {
        let own = ShellPaths.thread(of: .thread(environmentId: "env_a", sessionId: "s1", seq: 4))
        #expect(own?.environmentId == "env_a" && own?.sessionId == "s1")
        let shell = ShellPaths.thread(of: .project(key: "loose:env_a:w1", thread: "env_a:s2"))
        #expect(shell?.environmentId == "env_a" && shell?.sessionId == "s2")
        #expect(ShellPaths.thread(of: .project(key: "env_a:p1")) == nil)
        #expect(ShellPaths.thread(of: .place(.outbox)) == nil)
    }
}

private func open(_ env: String, _ sid: String, seq: Int? = nil) -> Route { .thread(environmentId: env, sessionId: sid, seq: seq) }

private func fixture() -> HomeHostInput {
    let workspaces = [WorkspaceMeta(id: "wa", name: "wa", path: "/repo/a", git: true, createdAt: 1)]
    let projects = [ProjectMeta(id: "p1", workspaceId: "wa", name: "p1", mode: .worktree, branch: "tc/p1", cwd: "/wt/p1", archived: false, createdAt: 1)]
    func meta(_ id: String, parentId: String? = nil, projectId: String? = nil, workspaceId: String? = nil, cwd: String = "/repo/a", archived: Bool = false) -> SessionMeta {
        SessionMeta(id: id, parentId: parentId, projectId: projectId, workspaceId: workspaceId, threadType: .chat, planPath: nil, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: id, cwd: cwd, status: .idle, pinned: false, archived: archived, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, createdAt: 1, updatedAt: 100)
    }
    let sessions = [
        meta("a", projectId: "p1"),
        meta("b", projectId: "p1"),
        meta("gone", projectId: "p1", archived: true),
        meta("kid", parentId: "a", projectId: "p1"),
        meta("loose", workspaceId: "wa"),
        meta("stray", cwd: "/elsewhere")
    ]
    return HomeHostInput(environmentId: "e", name: "e", workspaces: workspaces, projects: projects, sessions: sessions)
}
