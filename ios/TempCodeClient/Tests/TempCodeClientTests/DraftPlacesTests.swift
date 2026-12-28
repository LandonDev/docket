import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// Where a new thread files and which computer runs it, the desktop's cases
/// (src/renderer/src/oneDocket/features/project/places.test.ts, start.test.ts, home.test.ts).
private func workspace(_ id: String, _ env: String, link: String? = nil, sector: String? = nil, job: Bool = false, home: String? = nil, github: String? = nil, at: Int = 1) -> HomeWorkspace.Member {
    .init(environmentId: env, workspace: WorkspaceMeta(id: id, name: id, path: "/\(env)/\(id)", git: !job, githubRepo: github, linkId: link, kind: job ? .work : nil, sector: sector, home: home, createdAt: at))
}

private func row(_ id: String, _ env: String, in workspace: String, link: String? = nil, cwd: String? = nil, mode: ProjectMode = .local, lifeos: String? = nil, at: Int = 1) -> HostedProject {
    .init(environmentId: env, project: ProjectMeta(id: id, workspaceId: workspace, name: id, mode: mode, branch: nil, cwd: cwd ?? "/\(env)/\(workspace)", archived: false, linkId: link, lifeosProjectId: lifeos, createdAt: at))
}

private func thread(_ id: String, _ env: String, project: String, at: Int, master: String? = nil, parent: String? = nil) -> HostedSession {
    .init(environmentId: env, meta: SessionMeta(id: id, parentId: parent, projectId: project, workspaceId: nil, threadType: .chat, planPath: nil, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: id, cwd: "/", status: .idle, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, masterId: master, createdAt: at, updatedAt: at))
}

private func link(_ id: String, job: String, on host: String, code: String, at codeHost: String, stamp: String? = nil, made: Int = 1) -> WorkspaceLink {
    WorkspaceLink(id: id, workHost: host, workWorkspaceId: job, workName: job, workSector: nil, codeHost: codeHost, codeWorkspaceId: code, codeLinkId: stamp, codeName: code, madeAt: made)
}

private let both = [DraftSeat.Host(id: "box", name: "box"), .init(id: "mac", name: "Mac", isMac: true)]

private func world(_ copies: [HomeWorkspace.Member], _ links: [WorkspaceLink] = [], up: Set<String> = ["box", "mac"]) -> WorkspaceIdentity {
    WorkspaceIdentity(copies: copies, links: links, box: "box", order: ["box", "mac"], workOn: ["box", "mac"], reachable: up)
}

@Suite struct DraftPlacesTests {
    private let copies = [workspace("alpha", "box", sector: "alpha", job: true), workspace("site", "box", link: "L1", at: 2), workspace("site-mac", "mac", link: "L1", at: 3), workspace("api", "mac", at: 4), workspace("tool", "box", at: 5)]
    private let links = [link("k1", job: "alpha", on: "box", code: "site", at: "box", stamp: "L1", made: 1), link("k2", job: "alpha", on: "box", code: "api", at: "mac", made: 2)]

    @Test func `a job's menu: No project, its LifeOS projects by target date, then its repos as they were linked`() throws {
        let identity = world(copies, links)
        let tab = try #require(identity.tab("job:alpha"))
        let rows = [row("launch-row", "box", in: "alpha", lifeos: "launch"), row("own", "box", in: "alpha"), row("a-tree", "box", in: "site", cwd: "/box/site/.trees/a", mode: .worktree)]
        let lifeos = [LifeProject(id: "later", name: "Later", targetDate: nil, mirrorId: nil), .init(id: "launch", name: "Launch", targetDate: 50, mirrorId: "launch-row"), .init(id: "brief", name: "Brief", targetDate: 10, mirrorId: nil)]
        let places = DraftPlaces.of(tab, projects: rows, lifeos: lifeos)
        #expect(places.map(\.name) == ["No project", "Brief", "Launch", "Later", "own", "site", "api"])
        // A repo's worktree is no place of its own, and a LifeOS project with no thread yet has no row.
        #expect(places[1].kind == .project(lifeosId: "brief", rowId: nil))
        #expect(places[2].kind == .project(lifeosId: "launch", rowId: "launch-row"))
        // LifeOS out of reach: the rows the job has still stand.
        #expect(DraftPlaces.of(tab, projects: rows, lifeos: []).map(\.name) == ["No project", "launch-row", "own", "site", "api"])
        // A repo with no job is its own one place.
        #expect(DraftPlaces.of(try #require(identity.tab("code:box:tool")), projects: [], lifeos: []).map(\.name) == ["tool"])
    }

    @Test func `a repo's new thread files in its root row: the one he stood in, his newest thread's, the oldest`() {
        let repo = [copies[1], copies[2]]
        let rows = [row("old", "box", in: "site", link: "P1", at: 1), row("old-mac", "mac", in: "site-mac", link: "P1", at: 9), row("new", "box", in: "site", link: "P2", at: 5), row("tree", "box", in: "site", cwd: "/box/site/.trees/x", mode: .worktree)]
        #expect(RepoHome.rows(copies: repo, projects: rows, sessions: []).map(\.project.id) == ["old", "old-mac"])
        let threads = [thread("t1", "box", project: "old", at: 10), thread("t2", "box", project: "new", at: 20), thread("t3", "box", project: "old", at: 30, master: "m"), thread("t4", "box", project: "old", at: 40, parent: "t1")]
        #expect(RepoHome.rows(copies: repo, projects: rows, sessions: threads).map(\.project.id) == ["new"], "a batch thread and a subagent choose nothing")
        #expect(RepoHome.rows(copies: repo, projects: rows, sessions: threads, stood: "link:P1").map(\.project.id) == ["old", "old-mac"])
        #expect(RepoHome.rows(copies: repo, projects: rows, sessions: threads, stood: "box:tree").map(\.project.id) == ["new"], "a worktree is not the repo's folder")
    }

    // MARK: the computer

    private func seat(_ repo: String, in job: String = "job:alpha", _ identity: WorkspaceIdentity, _ links: [WorkspaceLink], hosts: [DraftSeat.Host] = both, rows: [HostedProject] = [], picked: String? = nil, mac: Bool = false) -> DraftSeat {
        let tab = identity.tab(job)!
        let place = DraftPlaces.of(tab, projects: rows, lifeos: []).first { $0.name == repo }!
        return DraftSeat.of(place, in: tab, links: links, identity: identity, hosts: hosts, projects: rows, picked: picked, startOnMac: mac)
    }

    @Test func `a job's repo runs on the job's home where the repo is there, or on the computer he picks`() {
        let identity = world(copies, links)
        #expect(seat("site", identity, links).host == "box")
        #expect(seat("site", identity, links, picked: "mac").host == "mac")
        // The Mac alone has the repo, and nothing says how to fetch it.
        let api = seat("api", identity, links)
        #expect(api.host == "mac")
        #expect(api.choices.first { $0.id == "box" }?.why == "It doesn’t have api")
        // With a GitHub remote and a stamped row the home can fetch it.
        var stamped = copies
        stamped[3] = workspace("api", "mac", link: "L2", github: "acme/api")
        let fetched = [link("k1", job: "alpha", on: "box", code: "site", at: "box", stamp: "L1"), link("k2", job: "alpha", on: "box", code: "api", at: "mac", stamp: "L2")]
        #expect(seat("api", world(stamped, fetched), fetched, rows: [row("api-row", "mac", in: "api", link: "P9")]).host == "box")
    }

    @Test func `a job's own thread, and any of a job LifeOS does not know, runs on its home alone`() {
        let identity = world(copies, links)
        let own = seat("No project", identity, links, picked: "mac")
        #expect(own.host == "box")
        #expect(own.choices.map(\.why) == [nil, "Only box runs alpha"])
        let plain = [workspace("odd", "box", job: true), workspace("site", "box", link: "L1"), workspace("site-mac", "mac", link: "L1")]
        let joined = [link("k", job: "odd", on: "box", code: "site", at: "box", stamp: "L1")]
        let found = seat("site", in: "job:box:odd", world(plain, joined), joined, picked: "mac")
        #expect(found.host == "box" && found.choices.last?.why == "Only box runs odd")
    }

    @Test func `a home out of reach is named, and a key that may not approve says so`() {
        let copies = [workspace("alpha", "box", sector: "alpha", job: true), workspace("alpha-mac", "mac", sector: "alpha", job: true, home: "box"), workspace("site", "box", link: "L1"), workspace("site-mac", "mac", link: "L1")]
        let links = [link("k1", job: "alpha", on: "box", code: "site", at: "box", stamp: "L1")]
        let down = world(copies, links, up: ["mac"])
        let hosts = [DraftSeat.Host(id: "box", name: "box", block: "Reconnecting…"), .init(id: "mac", name: "Mac", isMac: true)]
        let own = seat("No project", down, links, hosts: hosts)
        #expect(own.host == "box" && own.current?.why == "Reconnecting…", "never its stand-in")
        // A repo's thread can run beside the sleeping home, on the computer that has it.
        #expect(seat("site", down, links, hosts: hosts).host == "mac")
        let weak = [DraftSeat.Host(id: "box", name: "box", approves: false), .init(id: "mac", name: "Mac", isMac: true)]
        let site = seat("site", world(copies, links), links, hosts: weak)
        #expect(site.host == "mac" && site.choices.first?.why == "This key can't approve")
    }

    @Test func `a link made on another computer's copy leaves the home unable to tell its own`() {
        let copies = [workspace("alpha", "box", sector: "alpha", job: true), workspace("site", "box", link: "L1"), workspace("site-mac", "mac", link: "L1")]
        let links = [link("k1", job: "alpha", on: "box", code: "site-mac", at: "mac")]
        let found = seat("site", world(copies, links), links)
        #expect(found.host == "mac")
        #expect(found.choices.first?.why == "It can’t tell that its copy is the repo alpha uses")
    }

    @Test func `a repo in no job starts where new threads start, on a computer that has it`() {
        let copies = [workspace("site", "box", link: "L1"), workspace("site-mac", "mac", link: "L1")]
        let identity = world(copies)
        #expect(seat("site", in: "code:L1", identity, []).host == "box")
        #expect(seat("site", in: "code:L1", identity, [], mac: true).host == "mac")
        #expect(seat("site", in: "code:L1", identity, [], picked: "mac").host == "mac")
        let hosts = [DraftSeat.Host(id: "box", name: "box", block: "Offline"), .init(id: "mac", name: "Mac", isMac: true)]
        #expect(seat("site", in: "code:L1", identity, [], hosts: hosts).host == "mac")
        let repo = identity.tab("code:L1")!.code[0]
        #expect(DraftSeat.startsOnMac(repo, projects: [], global: .mac) && !DraftSeat.startsOnMac(repo, projects: [], global: nil))
    }

    // MARK: where it goes

    private func destination(_ name: String, in job: String = "job:alpha", on host: String, _ identity: WorkspaceIdentity, rows: [HostedProject] = [], lifeos: [LifeProject] = []) -> DraftDestination? {
        let tab = identity.tab(job)!
        return DraftDestination.of(DraftPlaces.of(tab, projects: rows, lifeos: lifeos).first { $0.name == name }!, in: tab, on: host, projects: rows, sessions: [])
    }

    @Test func `a repo's thread carries the job it was started from, on any computer`() {
        let identity = world(copies, links)
        let rows = [row("site-row", "box", in: "site", link: "P1"), row("site-mac-row", "mac", in: "site-mac", link: "P1")]
        let from = WorkspaceRef(host: "box", workspaceId: "alpha")
        #expect(destination("site", on: "box", identity, rows: rows) == .init(environmentId: "box", workspaceId: "site", projectId: "site-row", fromJob: from))
        #expect(destination("site", on: "mac", identity, rows: rows) == .init(environmentId: "mac", workspaceId: "site-mac", projectId: "site-mac-row", fromJob: from))
        #expect(destination("tool", in: "code:box:tool", on: "box", identity)?.fromJob == nil)
        // No row at its folder yet: made at the send. A job's own thread is in no project and no repo's.
        #expect(destination("tool", in: "code:box:tool", on: "box", identity)?.step == .makeRow(name: "tool"))
        #expect(destination("No project", on: "box", identity) == .init(environmentId: "box", workspaceId: "alpha", projectId: nil))
        #expect(destination("api", on: "box", identity) == nil)
    }

    @Test func `a LifeOS project's first thread makes its row, and a repo the computer lacks is fetched`() throws {
        let brief = LifeProject(id: "brief", name: "Brief", targetDate: nil, mirrorId: nil)
        #expect(destination("Brief", on: "box", world(copies, links), lifeos: [brief]) == .init(environmentId: "box", workspaceId: "alpha", projectId: nil, step: .openProject(lifeosId: "brief", name: "Brief")))
        let far = [copies[0], workspace("api", "mac", link: "L2", github: "acme/api")]
        let identity = world(far, [link("k", job: "alpha", on: "box", code: "api", at: "mac", stamp: "L2")])
        let found = try #require(destination("api", on: "box", identity, rows: [row("api-row", "mac", in: "api", link: "P9")]))
        guard case .fetch(let params) = found.step else { Issue.record("expected a fetch"); return }
        #expect(params.projectLinkId == "P9" && params.workspaceGithubRepo == "acme/api" && params.clone == true)
        #expect(RepoFetch.failure("gh auth login needed", on: "box") == "box isn’t signed in to GitHub, so it can’t get this repo. Pick another computer.")
    }

    // MARK: the draft

    @Test func `a pick moves the draft whole, and words waiting there take the place it left`() {
        var drafts = ProjectDrafts()
        drafts.set("chats", ProjectDraft(text: "mine", provider: .codex, model: "x", environmentId: "mac", title: "Name"), now: 1)
        drafts.set("link:P1", ProjectDraft(text: "waiting"), now: 1)
        let filed = ProjectDraft.Filed(tab: "job:alpha", place: "code:L1")
        drafts.move(from: "chats", to: "link:P1", filed: filed, now: 2)
        let moved = drafts.draft("link:P1", now: 2)
        #expect(moved?.text == "mine" && moved?.title == "Name" && moved?.model == "x" && moved?.filed == filed)
        #expect(moved?.environmentId == nil, "the computer he picked was the old place's")
        #expect(drafts.draft("chats", now: 2)?.text == "waiting")
        drafts.move(from: "link:P1", to: "loose:9", filed: nil, now: 3)
        #expect(drafts.draft("link:P1", now: 3) == nil)
    }

    @Test func `New thread starts in the place whose plus was pressed, and a draft with words keeps its own`() {
        var drafts = ProjectDrafts()
        let filed = ProjectDraft.Filed(tab: "job:alpha", place: "code:L1")
        #expect(drafts.focus("k", type: nil, filed: filed, now: 1).filed == filed)
        #expect(drafts.focus("k", type: nil, now: 1).filed == nil, "an empty draft starts where the shell stands")
        drafts.set("k", ProjectDraft(text: "words").filing(filed), now: 1)
        #expect(drafts.focus("k", type: nil, now: 1).filed == filed)
    }

    @Test func `the draft shows his settings for new threads and sends a model only when he picked one`() {
        let settings = ThreadDefaults(provider: .codex, model: "gpt", reasoning: .high, permission: .auto)
        #expect(DraftDefaults.permission(picked: nil, defaults: settings, approves: true) == .auto)
        #expect(DraftDefaults.permission(picked: nil, defaults: settings, approves: false) == .edits, "the host holds that key to edits")
        #expect(DraftDefaults.permission(picked: .safe, defaults: settings, approves: true) == .safe)
        let plain = ProjectDrafts.threadDraft(ProjectDraft(text: "go"), workspaceId: "w", projectId: "p", hostPicks: true, provider: .codex, model: "gpt", reasoning: .high).params
        #expect(plain.provider == nil && plain.model == nil && plain.reasoning == nil && plain.permission == nil)
        let job = ProjectDrafts.threadDraft(ProjectDraft(text: "go"), workspaceId: "w", projectId: "p", fromJob: .init(host: "box", workspaceId: "alpha"), provider: .claude, model: "m", reasoning: nil)
        #expect(job.needs == .approve && job.params.scope == .work)
        #expect(job.params.fromJob == .init(host: "box", workspaceId: "alpha"))
    }

    @Test func `a draft saved by an older build still opens`() throws {
        let old = #"{"text":"kept","threadType":"chat","master":false,"environmentId":"mac","updatedAt":5}"#
        let draft = try JSONDecoder().decode(ProjectDraft.self, from: Data(old.utf8))
        #expect(draft.text == "kept" && draft.filed == nil && draft.environmentId == "mac")
    }
}
