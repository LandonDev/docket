import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// The one list as Home draws it, the names it answers to, and what the phone keeps of it.
@Suite struct WorkspaceShapeTests {
    private func ws(_ id: String, job: Bool = false, linkId: String? = nil) -> WorkspaceMeta {
        WorkspaceMeta(id: id, name: id.capitalized, path: "/repo/\(id)", git: !job, linkId: linkId, kind: job ? .work : nil, sector: job ? id : nil, createdAt: 1)
    }

    private func meta(_ id: String, _ workspaceId: String?, projectId: String? = nil, parentId: String? = nil, scope: SessionScope? = nil, status: SessionStatus = .idle, title: String? = nil, activity: String? = nil, archived: Bool = false, isMaster: Bool? = nil, masterId: String? = nil, updatedAt: Int = 10) -> SessionMeta {
        SessionMeta(id: id, parentId: parentId, projectId: projectId, workspaceId: workspaceId, threadType: .chat, planPath: nil, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: title ?? id, cwd: "/", status: status, pinned: false, archived: archived, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, activity: activity, lastEventAt: nil, planCompletedAt: nil, isMaster: isMaster, masterId: masterId, scope: scope, createdAt: 1, updatedAt: updatedAt)
    }

    private let link = WorkspaceLink(id: "l", workHost: "box", workWorkspaceId: "bakery", workName: "Bakery", workSector: "bakery", codeHost: "box", codeWorkspaceId: "site", codeLinkId: "L", codeName: "Site", madeAt: 1)

    private func box(_ sessions: [SessionMeta], workOn: Bool = true) -> HomeHostInput {
        HomeHostInput(environmentId: "box", name: "box", floor: 100, workspaces: [ws("site", linkId: "L"), ws("tools"), ws("bakery", job: true)],
                      projects: [ProjectMeta(id: "p", workspaceId: "site", name: "p", mode: .local, branch: nil, cwd: "/repo/site", archived: false, linkId: nil, createdAt: 1)],
                      sessions: sessions, workOn: workOn, links: [link])
    }

    @Test func `a job stands with its repo inside it, a repo with no job alone, and Chats counts both kinds of chat`() {
        let shape = WorkspaceShape(hosts: [box([meta("a", "site", status: .running), meta("q", "bakery", scope: .work, status: .waiting), meta("c", nil, updatedAt: 200), meta("w", nil, scope: .work, updatedAt: 200)])])
        #expect(shape.rows(saved: []).rows.map(\.id) == ["job:bakery", "code:box:tools"])
        #expect(shape.rows(saved: []).rows[0].counts == .init(needs: 1, unread: 0, working: 1))
        #expect(shape.chats.counts.unread == 2)
    }

    @Test func `a row under Needs you says what it needs where its own rows do not`() throws {
        let hosts = [box([
            meta("boss", "tools", status: .running, isMaster: true), meta("halt", "tools", status: .stopped, updatedAt: 200),
            meta("q", "tools", status: .waiting), meta("calm", "tools", updatedAt: 200)
        ])]
        let page = try #require(WorkspaceShape(hosts: hosts, asking: ["box:boss": "Tests failed"]).page("code:box:tools"))
        #expect(Dictionary(uniqueKeysWithValues: page.needs.map { ($0.meta.id, $0.why) }) == ["boss": "Tests failed", "halt": "Stopped", "q": nil])
        #expect(page.needs.allSatisfy { $0.needs })
        #expect(page.places.flatMap(\.rows).allSatisfy { !$0.needs })
    }

    @Test func `with Work off the job goes and its repo is a row of its own`() {
        let shape = WorkspaceShape(hosts: [box([], workOn: false)])
        #expect(shape.rows(saved: []).rows.map(\.id).sorted() == ["code:L", "code:box:tools"])
    }

    @Test func `a push that moves only what a working thread says draws no row and no page's headings again`() {
        let before = WorkspaceShape(hosts: [box([meta("a", "site", status: .running, activity: "Reading files", updatedAt: 10)])])
        let after = WorkspaceShape(hosts: [box([meta("a", "site", status: .running, activity: "Editing parser.ts", updatedAt: 20)])])
        #expect(before.rows(saved: []).rows == after.rows(saved: []).rows)
        #expect(before != after)
    }

    @Test(arguments: [
        ("job:bakery", "job:bakery"), ("code:L", "job:bakery"), ("link:L", "job:bakery"), ("box:site", "job:bakery"), ("loose:box:site", "job:bakery"),
        ("box:p", "job:bakery"), ("box:tools", "code:box:tools"), ("work-chats", "chats"), ("chats", "chats")
    ])
    func `every key an older build saved names the row that holds it now`(old: String, row: String) {
        let hosts = [box([])]
        #expect(WorkspaceIdentity(hosts: hosts).resolve(old, hosts: hosts) == row)
        #expect(WorkspaceIdentity(hosts: hosts).resolve("box:gone", hosts: hosts) == nil)
    }

    @Test func `the archived threads are a row's own, its repos' among them, newest first`() {
        let hosts = [box([meta("old", "site", archived: true, updatedAt: 5), meta("new", "bakery", scope: .work, archived: true, updatedAt: 9), meta("kid", "site", parentId: "old", archived: true), meta("else", "tools", archived: true)])]
        let shape = WorkspaceShape(hosts: hosts)
        #expect(shape.identity.archived("job:bakery", hosts: hosts).map(\.meta.id) == ["new", "old"])
        #expect(shape.page("job:bakery")?.archived == 2)
    }

    @Test func `threads named by id come back in that order, each saying where it is, a batch's own thread too`() {
        let shape = WorkspaceShape(hosts: [box([meta("boss", "site", isMaster: true), meta("part", "site", masterId: "boss"), meta("t", "tools"), meta("c", nil), meta("gone", "tools", archived: true)])])
        let rows = shape.rows(of: ["box:part", "box:c", "box:gone", "box:t", "box:nothing"])
        #expect(rows.map(\.meta.id) == ["part", "c", "t"])
        #expect(rows.map(\.repo) == ["Bakery", "Chats", "Tools"])
    }

    @Test @MainActor func `the order is kept once every computer in reach has listed, and never emptied`() throws {
        let defaults = try #require(UserDefaults(suiteName: "WorkspaceShapeTests.order"))
        defaults.removePersistentDomain(forName: "WorkspaceShapeTests.order")
        let store = WorkspaceOrderStore(defaults: defaults)
        store.save(["a"], settled: false)
        #expect(store.order.isEmpty)
        store.save(["a", "b"], settled: true)
        store.save([], settled: true)
        #expect(WorkspaceOrderStore(defaults: defaults).order == ["a", "b"])

        var waiting = box([])
        waiting.hasShell = false
        #expect(!WorkspaceShape(hosts: [waiting]).settled)
        waiting.troubled = true
        #expect(WorkspaceShape(hosts: [waiting]).settled)
    }

    @Test @MainActor func `the last threads are newest first, each once, and outlive a launch`() throws {
        let defaults = try #require(UserDefaults(suiteName: "WorkspaceShapeTests.trail"))
        defaults.removePersistentDomain(forName: "WorkspaceShapeTests.trail")
        let store = ThreadTrailStore(defaults: defaults)
        store.opened(.project(key: "job:bakery", thread: "box:a"))
        store.opened(.thread(environmentId: "box", sessionId: "b", seq: nil))
        store.opened(.project(key: "job:bakery", thread: "box:a"))
        store.opened(.settings)
        store.opened(nil)
        store.opened(.project(key: "job:bakery", thread: nil))
        #expect(ThreadTrailStore(defaults: defaults).trail.ids == ["box:a", "box:b"])
        var trail = ThreadTrail()
        for n in 0..<40 { trail.opened("box:\(n)") }
        #expect(trail.ids.count == ThreadTrail.maxEntries && trail.ids.first == "box:39")
    }
}
