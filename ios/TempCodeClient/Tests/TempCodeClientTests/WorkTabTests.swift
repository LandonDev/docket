import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// The Work tab: when the bar has it, where it opens, what an old save keeps, and where a route
/// from outside lands (docs/IOS-DESIGN.md "Information architecture").
@Suite struct WorkTabTests {
    private func ws(_ id: String, kind: WorkspaceKind? = nil) -> WorkspaceMeta {
        WorkspaceMeta(id: id, name: id, path: "/repo/\(id)", git: kind != .work, kind: kind, sector: kind == .work ? id : nil, createdAt: 1)
    }

    private func thread(_ id: String, workspaceId: String? = nil, scope: SessionScope? = nil) -> SessionMeta {
        SessionMeta(id: id, parentId: nil, projectId: nil, workspaceId: workspaceId, threadType: .chat, planPath: nil, provider: .claude, model: "claude-opus-5-5", reasoning: .low, agentType: .implementer, title: id, cwd: workspaceId.map { "/repo/\($0)" } ?? "/tmp/\(id)", status: .idle, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, account: nil, activity: nil, activityKind: nil, tasks: nil, goal: nil, context: nil, canContinue: nil, treeCanContinue: nil, treeHasLiveWork: nil, treeHasPaused: nil, treeFrozenActiveElapsed: nil, threadRules: nil, scope: scope, createdAt: 1, updatedAt: 100)
    }

    private func host(workOn: Bool = true) -> HomeHostInput {
        HomeHostInput(
            environmentId: "box",
            name: "box",
            workspaces: [ws("code"), ws("purdue", kind: .work)],
            sessions: [thread("chat"), thread("work-chat", scope: .work), thread("t1", workspaceId: "code"), thread("t2", workspaceId: "purdue", scope: .work)],
            workOn: workOn
        )
    }

    private func resolve(_ key: String) -> String? { WorkspaceIdentity(hosts: [host()]).resolve(key, hosts: [host()]) }

    // MARK: - the tab

    @Test func `the bar has four tabs in order, and Work only while a host has it on`() {
        #expect(AppTab.allCases == [.home, .work, .inbox, .search])
        #expect(WorkTab.shows(anyOn: true, ready: true, selected: .home))
        #expect(!WorkTab.shows(anyOn: false, ready: true, selected: .home))
        // Work went off while he stood on it: the tab goes.
        #expect(!WorkTab.shows(anyOn: false, ready: true, selected: .work))
    }

    @Test func `a relaunch on the Work tab keeps it until the hosts are read`() {
        #expect(WorkTab.shows(anyOn: false, ready: false, selected: .work))
        #expect(!WorkTab.shows(anyOn: false, ready: false, selected: .home))
    }

    // MARK: - where the tab opens

    @Test func `the first entry of a local day opens the first place, a later one where he was`() {
        let was = ColumnMemory(sidebar: [.place(.digest)])
        #expect(WorkTab.opensFirstPlace(stamp: "2026-11-23", today: "2026-11-24", saved: was, draft: false))
        #expect(WorkTab.opensFirstPlace(stamp: nil, today: "2026-11-24", saved: was, draft: false))
        #expect(!WorkTab.opensFirstPlace(stamp: "2026-11-24", today: "2026-11-24", saved: was, draft: false))
        // At the Work list by his own Back: he stays there the rest of the day.
        #expect(!WorkTab.opensFirstPlace(stamp: "2026-11-24", today: "2026-11-24", saved: ColumnMemory(), draft: false))
        // Nothing was ever saved for the tab: the first place.
        #expect(WorkTab.opensFirstPlace(stamp: "2026-11-24", today: "2026-11-24", saved: nil, draft: false))
    }

    @Test func `a notice's tap or a draft he left wins over the day's first place`() {
        // A notice that brings him stamps the day and saves its place: the entry after it stays put.
        let brought = ColumnMemory(sidebar: [.place(.outbox)], detailRoot: .outboxItem(environmentId: "box", ref: "host:h1"))
        #expect(!WorkTab.opensFirstPlace(stamp: "2026-11-24", today: "2026-11-24", saved: brought, draft: false))
        #expect(!WorkTab.opensFirstPlace(stamp: "2026-11-23", today: "2026-11-24", saved: ColumnMemory(), draft: true))
        #expect(!WorkTab.opensFirstPlace(stamp: nil, today: "2026-11-24", saved: nil, draft: true))
    }

    @Test func `the tab opens on Today, and the day's stamp is the local day`() {
        #expect(WorkPlace.shipped.contains(.today))
        #expect(WorkPlace.shipped.contains(.review)) // M5a: the week, in the Work list's foot
        #expect(WorkTab.firstPlace == .today)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Chicago")!
        // 11:30 PM Central on Nov 24 is Nov 25 in UTC: the day is his.
        let late = Date(timeIntervalSince1970: 1_795_584_600)
        #expect(WorkTab.day(late, calendar: calendar) == "2026-11-24")
        #expect(WorkTab.day(late.addingTimeInterval(3_600), calendar: calendar) == "2026-11-25")
    }

    @Test func `Today is the tab's own page: no route names it there, and an older save's Today is that page`() {
        let today = Route.place(.today)
        #expect(WorkTab.isRoot(today, of: .work))
        // In Home a job's Today, or Today opened from outside, is a page like any other.
        #expect(!WorkTab.isRoot(today, of: .home))
        #expect(!WorkTab.isRoot(.place(.today, job: "box:purdue"), of: .work))
        #expect(WorkTab.column([today], of: .work) == [])
        #expect(WorkTab.column([today, .place(.outbox)], of: .work) == [.place(.outbox)])
        #expect(WorkTab.column([today], of: .home) == [today])
        #expect(WorkTab.landing(.init(top: today), of: .work) == .init(top: nil))
        #expect(WorkTab.landing(.init(top: .place(.digest)), of: .work) == .init(top: .place(.digest)))
        #expect(WorkTab.landing(nil, of: .work) == nil)
    }

    // MARK: - the places

    @Test func `the list is the places, then the foot, each only once it ships, and nothing with Work off`() {
        #expect(WorkList.sections(workOn: false, driving: true, broken: true).isEmpty)
        let all = WorkList.sections(workOn: true, shipped: Set(WorkPlace.allCases), driving: true, broken: true)
        #expect(all.places == [.today, .outbox, .mail, .messages, .tasks, .agenda, .files, .people])
        #expect(all.foot == [.review, .digest, .computers, .connections])
        // Computers shows only while something is driven, Connections only while one is broken.
        let now = WorkList.sections(workOn: true, driving: false, broken: false)
        #expect(now.foot == [.review, .digest])
        #expect(Set(now.places + now.foot).isSubset(of: WorkPlace.shipped))
    }

    // MARK: - where a route from outside lands

    @Test func `the places open in Today; every thread, job and repo on Home`() {
        for route in [Route.place(.outbox), .place(.mail, job: "box:purdue"), .outboxItem(environmentId: "box", ref: "host:h1"), .workSettings, .houseRules(environmentId: "box", workspaceId: "purdue"), .workView(environmentId: "box", workspaceId: "purdue", view: "mail")] {
            #expect(ShellPaths.tab(of: route) == .work)
        }
        for route in [Route.thread(environmentId: "box", sessionId: "t2", seq: nil), .project(key: "job:purdue", thread: "box:t2"), .workspace(key: "job:purdue"), .workspace(key: HomeSections.chatsKey), .masters, .settings] {
            #expect(ShellPaths.tab(of: route) == .home)
        }
    }

    @Test func `a held item lands over the Outbox, so Back at compact width is the list, then the Work list`() {
        #expect(ShellPaths.list(under: .outboxItem(environmentId: "box", ref: "host:h1")) == .place(.outbox))
        #expect(ShellPaths.column(of: .place(.outbox)) == .sidebar)
        #expect(ShellPaths.column(of: .outboxItem(environmentId: "box", ref: "host:h1")) == .detail)
        #expect(ShellPaths.list(under: .place(.digest)) == nil)
        #expect(ShellPaths.list(under: .thread(environmentId: "box", sessionId: "t2", seq: nil)) == nil)
    }

    // MARK: - an old save

    /// A save as a build before the Work tab wrote it: no `hasWorkTab`, the old place routes.
    private func old(_ json: String) throws -> NavigationSnapshot {
        try #require(NavigationSnapshot.restore(v3: Data(json.utf8), v2: nil))
    }

    @Test func `a place saved under its old route is that place`() throws {
        #expect(Route.outbox.current == .place(.outbox))
        #expect(Route.digest.current == .place(.digest))
        #expect(Route.computers.current == .place(.computers))
        #expect(Route.settings.current == .settings)
        #expect(try JSONDecoder().decode(Route.self, from: Data(#"{"outbox":{}}"#.utf8)) == .outbox)
        #expect(try JSONDecoder().decode(Route.self, from: Data(#"{"place":{"_0":"mail"}}"#.utf8)) == .place(.mail))
    }

    @Test func `a save from before the Work tab moves whole by where it starts, and his tab follows`() throws {
        let saved = try old(#"{"tab":"home","sidebarShown":false,"columns":{"home":{"sidebar":[{"outbox":{}}],"detailRoot":{"outboxItem":{"environmentId":"box","ref":"host:h1"}},"detailStack":"AQID"}}}"#)
        let moved = saved.joining(resolve: resolve).snapshot
        #expect(moved.tab == .work && moved.oneList == true && moved.hasWorkTab == true)
        #expect(moved[.work] == ColumnMemory(sidebar: [.place(.outbox)], detailRoot: .outboxItem(environmentId: "box", ref: "host:h1"), detailStack: Data([1, 2, 3])))
        #expect(moved[.home].isRoot)
        // The one toggle of the old save is both tabs'.
        #expect(!moved.sidebarShown(in: .home) && !moved.sidebarShown(in: .work))
        // A job's page with one of its threads open stays Home's, under the names it has now.
        let job = try old(#"{"tab":"home","sidebarShown":true,"columns":{"home":{"sidebar":[{"workspace":{"key":"box:purdue"}}],"detailRoot":{"project":{"key":"loose:box:purdue","thread":"box:t2"}}}}}"#).joining(resolve: resolve).snapshot
        #expect(job.tab == .home)
        #expect(job[.home].sidebar == [.workspace(key: "job:purdue")])
        #expect(job[.home].detailRoot == .project(key: "job:purdue", thread: "box:t2"))
    }

    /// A save as the build before one list wrote it: a Work tab, no `oneList`.
    private func two(_ tab: String, home: String = "{}", work: String) throws -> NavigationSnapshot {
        try old(#"{"tab":"\#(tab)","sidebarShown":true,"hasWorkTab":true,"columns":{"home":\#(home),"work":\#(work)}}"#)
    }

    @Test func `the Work tab's place on a list of every job stays; what it holds of a job moves Home`() throws {
        let mail = try two("work", work: #"{"sidebar":[{"place":{"_0":"outbox"}}],"detailRoot":{"outboxItem":{"environmentId":"box","ref":"host:h1"}}}"#)
        #expect(mail.oneList == nil)
        let stays = mail.joining(resolve: resolve)
        #expect(stays.snapshot.tab == .work && stays.snapshot[.work] == mail[.work] && stays.left == nil)
        // A job's page, its Files over it: both come Home, and he with them.
        let files = try two("work", work: #"{"sidebar":[{"workspace":{"key":"box:purdue"}},{"place":{"_0":"files","job":"box:purdue"}}],"detailRoot":{"project":{"key":"loose:box:purdue","thread":"box:t2","seq":4}}}"#).joining(resolve: resolve)
        #expect(files.snapshot.tab == .home && files.left == nil)
        #expect(files.snapshot[.home].sidebar == [.workspace(key: "job:purdue"), .place(.files, job: "box:purdue")])
        #expect(files.snapshot[.home].detailRoot == .project(key: "job:purdue", thread: "box:t2", seq: 4))
        #expect(files.snapshot.columns[.work] == nil)
        // Work Chats is Chats' page now.
        let chats = try two("work", work: #"{"sidebar":[{"workspace":{"key":"work-chats"}}]}"#).joining(resolve: resolve).snapshot
        #expect(chats[.home].sidebar == [.workspace(key: HomeSections.chatsKey)])
    }

    @Test func `with a thread open in each tab the one he was on stays, and the other is the last thread`() throws {
        let home = #"{"sidebar":[{"workspace":{"key":"box:code"}}],"detailRoot":{"project":{"key":"loose:box:code","thread":"box:t1"}}}"#
        let work = #"{"sidebar":[{"workspace":{"key":"box:purdue"}}],"detailRoot":{"project":{"key":"loose:box:purdue","thread":"box:t2"}}}"#
        let onWork = try two("work", home: home, work: work).joining(resolve: resolve)
        #expect(onWork.snapshot.tab == .home)
        #expect(onWork.snapshot[.home].detailRoot == .project(key: "job:purdue", thread: "box:t2"))
        #expect(onWork.left == .project(key: "code:box:code", thread: "box:t1"))
        let onHome = try two("home", home: home, work: work).joining(resolve: resolve)
        #expect(onHome.snapshot[.home].detailRoot == .project(key: "code:box:code", thread: "box:t1"))
        #expect(onHome.left == .project(key: "job:purdue", thread: "box:t2"))
        // On another tab, Home's own place stays and his tab with it.
        #expect(try two("search", home: home, work: work).joining(resolve: resolve).snapshot.tab == .search)
    }

    @Test func `a draft keeps the key its words are saved under, Masters stands in the list's column, and a new save is left alone`() throws {
        let draft = try two("home", home: #"{"sidebar":[],"detailRoot":{"project":{"key":"loose:box:code"}}}"#, work: "{}").joining(resolve: resolve).snapshot
        #expect(draft[.home].detailRoot == .project(key: "loose:box:code"))
        let masters = try two("home", home: #"{"sidebar":[],"detailRoot":{"masters":{}}}"#, work: "{}").joining(resolve: resolve).snapshot
        #expect(masters[.home].sidebar == [.masters] && masters[.home].detailRoot == nil)
        // A key no computer lists stays as it was: the page says so, as it did.
        let gone = try two("home", home: #"{"sidebar":[{"workspace":{"key":"mac:gone"}}]}"#, work: "{}").joining(resolve: resolve).snapshot
        #expect(gone[.home].sidebar == [.workspace(key: "mac:gone")])
        #expect(gone.joining(resolve: { _ in "other" }).snapshot == gone)
        #expect(try JSONDecoder().decode(NavigationSnapshot.self, from: JSONEncoder().encode(gone)).oneList == true)
    }

    @Test func `each tab keeps its own sidebar toggle`() throws {
        var snapshot = NavigationSnapshot(tab: .work, sidebarShown: true)
        snapshot[.work] = ColumnMemory(sidebar: [.place(.outbox)], sidebarShown: false)
        let back = try JSONDecoder().decode(NavigationSnapshot.self, from: JSONEncoder().encode(snapshot))
        #expect(!back.sidebarShown(in: .work))
        #expect(back.sidebarShown(in: .home))
        #expect(back.sidebarShown(in: .search))
    }

    @Test @MainActor func `a draft in an open Work thread holds the day's first place, as a project's draft does`() {
        let unsent = UnsentThreads()
        #expect(!unsent.holds(environmentId: "box", sessionId: "t1"))
        unsent.set(environmentId: "box", sessionId: "t1", unsent: true)
        let holds = WorkTab.holdsDraft(projectText: nil, threadUnsent: unsent.holds(environmentId: "box", sessionId: "t1"))
        #expect(holds)
        #expect(!WorkTab.opensFirstPlace(stamp: "2026-11-23", today: "2026-11-24", saved: nil, draft: holds))
        unsent.set(environmentId: "box", sessionId: "t1", unsent: false)
        #expect(!WorkTab.holdsDraft(projectText: nil, threadUnsent: unsent.holds(environmentId: "box", sessionId: "t1")))
        #expect(WorkTab.holdsDraft(projectText: " words ", threadUnsent: false))
        #expect(!WorkTab.holdsDraft(projectText: " \n ", threadUnsent: false))
    }

    // MARK: - the day's first place in every pose (iw12: m1 shot the Work list, never Today)

    static let poses: [(name: String, pose: ShellPose)] = [
        ("folded", .stack(short: false)), ("folded-landscape", .stack(short: true)), ("unfolded", .split(sidebar: .tiled)),
        ("half-open", .split(sidebar: .tiled)), ("unfolded-portrait", .split(sidebar: .tiled)), ("tabletop", .split(sidebar: .tiled)),
    ]

    @Test(arguments: poses.map(\.name))
    func `his first entry of a day opens Today, and on the open Duo its first held row fills the detail`(_ name: String) throws {
        let pose = try #require(Self.poses.first { $0.name == name }).pose
        // No day stamped yet, no place saved: his own entry opens the day's first place, Today, whatever the pose.
        let first = try #require(WorkTab.entryRoute(stamp: nil, today: "2026-11-25", saved: nil, draft: false))
        #expect(first == .place(.today))
        // Today is a place's list: the sidebar column's (pushed over the Work list), in the Work tab.
        #expect(ShellPaths.column(of: first) == .sidebar)
        #expect(ShellPaths.tab(of: first) == .work)
        // Beside it, the detail: on the tiled open Duo the list picks its first held row for the empty detail; the
        // overlay pose and a stack leave the pick to him.
        let pick = ShellSelection.decide(first: ["held:mac:host:1"], present: ["held:mac:host:1", "task:t1"], detail: .empty, pose: pose, onScreen: true)
        #expect(pick == (pose == .split(sidebar: .tiled) ? .open("held:mac:host:1") : .keep))
        // Being brought to the tab stamps the day first (a notice, a link, the proof's plain `work` route), so a later
        // entry that day opens nothing over where he was; nor does any entry over a draft.
        #expect(WorkTab.entryRoute(stamp: "2026-11-25", today: "2026-11-25", saved: ColumnMemory(), draft: false) == nil)
        #expect(WorkTab.entryRoute(stamp: nil, today: "2026-11-25", saved: nil, draft: true) == nil)
    }

    // MARK: - the day's first place and the Work list, seen over a hidden sidebar (council 16, Sol 3)

    @Test(arguments: poses.map(\.name))
    func `a landing shows its list over his hidden sidebar, follows him in it, and never writes his toggle`(_ name: String) throws {
        let pose = try #require(Self.poses.first { $0.name == name }).pose
        // He hid Work's sidebar yesterday; today's first entry opens Today, the day's first place.
        let hidden = SidebarVisibility(preference: false)
        let first = try #require(WorkTab.entryRoute(stamp: "2026-11-24", today: "2026-11-25", saved: ColumnMemory(), draft: false))
        let day = WorkTab.ListLanding(top: first)
        // In a split pose Today's list shows (tiled beside the empty detail, or over it); a stack shows it anyway.
        #expect(day.showsSidebar(pose: pose, top: first, wide: false) == pose.isSplit)
        // Its first held row picked into the detail keeps Today on screen: the sidebar's top is still Today.
        #expect(day.showsSidebar(pose: pose, top: .place(.today), wide: false) == pose.isSplit)
        // Back from Today to the Work list, then on to the Outbox: the landing follows him within the column it showed,
        // so the list he is using stays on screen (council 17, Opus 2.1); its first row picked beside it changes nothing.
        var moving = day
        moving.followed(to: nil)
        moving.followed(to: .place(.outbox))
        #expect(moving.showsSidebar(pose: pose, top: .place(.outbox), wide: false) == pose.isSplit)
        #expect(moving.showsSidebar(pose: pose, top: .place(.outbox), wide: false, detailEmpty: false) == pose.isSplit)
        // Without the landing (his press on the sidebar button ended it), his own choice, hidden, decides.
        #expect(!hidden.shown(route: "outbox-item", wide: false))
        // A wide route puts the sidebar away even on the landing.
        #expect(!day.showsSidebar(pose: pose, top: first, wide: true))
        // A press on the Work tab he is on: the Work list itself, seen the same way.
        var list = WorkTab.ListLanding(top: nil)
        #expect(list.showsSidebar(pose: pose, top: nil, wide: false) == pose.isSplit)
        list.followed(to: .place(.today))
        #expect(list.showsSidebar(pose: pose, top: .place(.today), wide: false) == pose.isSplit)
        // His toggle is untouched throughout.
        #expect(hidden.preference == false)
    }

    // MARK: - the landing carried and kept, and closed by a pick over an overlay (council 17, Sol 2 and 3)

    @Test(arguments: poses.map(\.name))
    func `a landing carries to the next list while the detail is empty, and comes back on a same-day relaunch`(_ name: String) throws {
        let pose = try #require(Self.poses.first { $0.name == name }).pose
        // He pressed the Work tab he was on, with his sidebar hidden: the Work list shows.
        var list = WorkTab.ListLanding(top: nil)
        #expect(list.showsSidebar(pose: pose, top: nil, wide: false, detailEmpty: true) == pose.isSplit)
        // He taps Files: the landing follows him there, and Files shows, never the blank detail alone.
        list.followed(to: .place(.files))
        #expect(list.showsSidebar(pose: pose, top: .place(.files), wide: false, detailEmpty: true) == pose.isSplit)
        // He opens a file beside it: Files stays, the column he is using.
        #expect(list.showsSidebar(pose: pose, top: .place(.files), wide: false, detailEmpty: false) == pose.isSplit)
        // Today, the day's first place, keeps showing beside the row it picks (tiled).
        let day = WorkTab.ListLanding(top: .place(.today))
        #expect(day.showsSidebar(pose: pose, top: .place(.today), wide: false) == pose.isSplit)
        // A same-day relaunch: the landing comes back with the Work column, and an older save reads none.
        let memory = ColumnMemory(sidebar: [.place(.today)], sidebarShown: false, landing: day)
        let back = try JSONDecoder().decode(ColumnMemory.self, from: JSONEncoder().encode(memory))
        #expect(back.landing == day && back.sidebarShown == false)
        let old = try JSONDecoder().decode(ColumnMemory.self, from: Data(#"{"sidebar":[],"sidebarShown":false}"#.utf8))
        #expect(old.landing == nil)
        // In the overlay pose an explicit pick of an ordinary row closes the overlay (and with it the landing), so the
        // item he tapped shows; a tiled pose keeps Today beside it.
        #expect(ShellPose.pickHidesSidebar(pose: pose, wide: false) == pose.isOverlay)
        #expect(ShellPose.pickHidesSidebar(pose: .split(sidebar: .overlay), wide: false))
    }

    // MARK: - his press over a wide route is the route's alone (council 18, Opus 2.2)

    @Test(arguments: poses.map(\.name))
    func `his press over a wide route keeps the landing, so the list he goes back to shows at his next pick; over an ordinary route it ends it`(_ name: String) throws {
        let pose = try #require(Self.poses.first { $0.name == name }).pose
        // Today landed over his hidden toggle; Back to the Work list, then Mail, a wide route: the list goes.
        var visibility = SidebarVisibility(preference: false)
        var landing = WorkTab.ListLanding(top: nil)
        #expect(!landing.showsSidebar(pose: pose, top: nil, wide: true))
        // He presses the sidebar button over Mail: Mail's own choice, his toggle untouched, the landing kept.
        visibility.toggled(to: true, route: "mail", wide: true)
        #expect(visibility.preference == false && visibility.shown(route: "mail", wide: true))
        let kept = try #require(WorkTab.ListLanding.afterPress(landing, wide: true))
        landing = kept
        // He taps the Outbox, then an item: Mail's choice is gone with Mail, and the landing still shows the list.
        landing.followed(to: .place(.outbox))
        #expect(!visibility.shown(route: "outbox-item", wide: false))
        #expect(landing.showsSidebar(pose: pose, top: .place(.outbox), wide: false) == pose.isSplit)
        // His press over an ordinary route writes his toggle and ends the landing.
        #expect(WorkTab.ListLanding.afterPress(landing, wide: false) == nil)
    }

    // MARK: - a Digest notice lands where he sees it (council 18, Sol 2)

    @Test(arguments: poses.map(\.name))
    func `a Digest notice over wide Mail or a hidden sidebar lands on the Digest; one that names an item opens over its list`(_ name: String) throws {
        let pose = try #require(Self.poses.first { $0.name == name }).pose
        let digest = PushTarget(environmentId: "", sessionId: "", work: true).route
        #expect(digest == .place(.digest) && WorkTab.noticeLands(digest))
        // Wide Mail in the detail with no draft, or his sidebar hidden: the landing clears the detail and shows the list.
        let hidden = SidebarVisibility(preference: false)
        #expect(!hidden.shown(route: "mail", wide: true) && !hidden.shown(route: "", wide: false))
        let landed = WorkTab.ListLanding(top: digest)
        #expect(landed.showsSidebar(pose: pose, top: digest, wide: false, detailEmpty: true) == pose.isSplit)
        // A held item, a thread or a Mail page open in the detail by their own rule.
        #expect(!WorkTab.noticeLands(.outboxItem(environmentId: "mac", ref: "held:1")))
        #expect(!WorkTab.noticeLands(.thread(environmentId: "mac", sessionId: "s1", seq: nil)))
        #expect(!WorkTab.noticeLands(.place(.mail)))
    }
}
