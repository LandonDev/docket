import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

struct ContinuityLinkTests {
    private let source = HomeHostInput(environmentId: "mac", name: "Studio", workspaces: [
        WorkspaceMeta(id: "other", name: "Job", path: "/same", git: false, kind: .work, sector: "other", createdAt: 1),
        WorkspaceMeta(id: "job", name: "Job", path: "/same", git: false, kind: .work, sector: "purdue", createdAt: 1)
    ], sessions: [sampleSession("s")], workOn: true)

    @Test func duplicateNamesNeverPickAHostOrWorkspace() throws {
        let link = try #require(ContinuityLink(url: URL(string: "tempcode://task/mac/job/t1")!))
        let route = try #require(link.route(on: source))
        #expect(route == .lifeTask(environmentId: "mac", workspaceId: "job", sector: "purdue", taskId: "t1"))
        #expect(ShellPaths.tab(of: route, isWork: { _ in false }) == .work)
        #expect(ShellPaths.column(of: route) == .detail)
        #expect(try JSONDecoder().decode(Route.self, from: JSONEncoder().encode(route)) == route)
        let workspace = try #require(ContinuityLink(url: URL(string: "tempcode://workspace/mac/job")!))
        #expect(workspace.route(on: source) == .workspace(key: "mac:job"))
        var wrong = source
        wrong.environmentId = "box"
        #expect(link.route(on: wrong) == nil)
        #expect(workspace.route(on: wrong) == nil)
        var off = source
        off.workOn = false
        #expect(link.route(on: off) == nil)
        #expect(workspace.route(on: off) == nil)
        let job = try #require(source.workspaces.last)
        #expect(!ContinuityLink.permitsTask(in: job, sector: "other", workOn: true))
        #expect(!ContinuityLink.permitsTask(in: job, sector: "purdue", workOn: false))
        #expect(ContinuityLink.permitsTask(in: job, sector: "purdue", workOn: true))
        var unlinked = source
        unlinked.workspaces.removeLast()
        #expect(link.route(on: unlinked) == nil)
    }

    @Test func sheetVisibilitySurvivesReplacementAndRepeatedCleanup() {
        var visibility = LifeSheetVisibility()
        let a = UUID(), b = UUID()
        #expect(visibility.uncovered)
        visibility.set(a, presented: true)
        visibility.set(b, presented: true)
        visibility.set(a, presented: false)
        visibility.set(a, presented: false)
        #expect(!visibility.uncovered)
        visibility.set(b, presented: false)
        #expect(visibility.uncovered)
    }

    @Test func placingABareThreadDoesNotCancelAHandoff() throws {
        var host = source
        host.projects = [sampleProject("p1")]
        host.workspaces = [sampleWorkspace("w1")]
        let bare = Route.thread(environmentId: "mac", sessionId: "s", seq: 5)
        let before = HandoffPosition(sidebar: [], root: bare, depth: 0)
        let placed = try #require(ShellPaths.relisted(bare, hosts: [host]))
        let after = HandoffPosition(sidebar: [], root: placed.root, depth: 0)
        #expect(!before.moved(to: after) { [host] })
        #expect(after.moved(to: .init(sidebar: [], root: .settings, depth: 0)) { [host] })
        #expect(after.moved(to: .init(sidebar: [], root: placed.root, depth: 1)) { [host] })
    }

    @Test func relaunchRestoresTasksWithoutCoveringAnIncomingThread() throws {
        let route = Route.lifeTask(environmentId: "mac", workspaceId: "job", sector: "purdue", taskId: "t1")
        let saved = try JSONEncoder().encode(ColumnMemory(detailRoot: route))
        let restored = try JSONDecoder().decode(ColumnMemory.self, from: saved)
        #expect(restored.detailRoot == .workView(environmentId: "mac", workspaceId: "job", view: "tasks"))
    }

    @Test func savedResultIsOneDurableEvent() throws {
        let link = try #require(ContinuityLink(url: URL(string: "tempcode://result/mac/s/17")!))
        func route(_ host: String, _ session: String, _ seq: Int, available: Bool = true) -> Route? {
            let ref = ResultRef(host: host, sessionId: session, seq: seq)
            return link.route(on: source, pins: .init(revision: 6, pins: [.init(ref: ref, ts: 42, available: available)]))
        }
        #expect(route("mac", "s", 17) == .thread(environmentId: "mac", sessionId: "s", seq: 17))
        #expect(route("mac", "s", 18) == nil)
        #expect(route("mac", "s", 17, available: false) == nil)
        #expect(route("box", "s", 17) == nil)
        #expect(route("mac", "other", 17) == nil)
        #expect(link.route(on: source) == nil)
    }

    @Test(arguments: ["task/mac/w/" + String(repeating: "a", count: 201), "task/mac//t", "task/mac/w/%2Fetc", "task/mac/w/t?send=1", "task/mac/w/t#draft",
                      "result/mac/s/0", "result/mac/s/-1", "result/mac/s/9007199254740992", "result/mac/s/1/2",
                      "workspace/mac/..", "workspace/mac/w?path=/tmp", "user@task/mac/w/t"])
    func malformedOrExtraFieldsFailClosed(_ path: String) throws {
        #expect(ContinuityLink(url: try #require(URL(string: "tempcode://" + path))) == nil)
    }
}
