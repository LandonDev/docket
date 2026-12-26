import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func row(_ id: String, at changedAt: Double, by: String = "s1", kind: MadeRow.Kind = .page, pinned: Bool? = nil, count: MadeRow.Count? = nil, about: String? = nil, open: MadeOpen = .saved(.init())) -> MadeRow {
    MadeRow(id: id, kind: kind, title: id, by: .init(sessionId: by, title: "A thread", provider: "claude", model: "m", reasoning: nil), house: .init(masterId: nil, projectId: "p1", workspaceId: nil), madeAt: changedAt, changedAt: changedAt, count: count, pinned: pinned, open: open, about: about)
}

private func answer(_ rows: [MadeRow], next: String? = nil) throws -> String {
    String(decoding: try JSONEncoder().encode(Methods.ResourcesMadeList.Output(rows: rows, next: next)), as: UTF8.self)
}

@MainActor
@Suite struct MadeResourcesTests {
    @Test func `two computers' lists are one, newest first, and one with a page left hides what may have a hole`() {
        let near = MadeList.Page(rows: [row("a", at: 50), row("b", at: 30)], next: "30|b", edge: 30)
        let far = MadeList.Page(rows: [row("c", at: 40), row("d", at: 10), row("e", at: 5, pinned: true)], next: nil, edge: 5)
        #expect(MadeList.merge([("env_a", near), ("env_b", far)]).map(\.row.id) == ["e", "a", "c", "b"])
        #expect(MadeList.merge([("env_a", MadeList.Page(rows: near.rows, next: nil, edge: 30)), ("env_b", far)]).map(\.row.id) == ["e", "a", "c", "b", "d"])
    }

    @Test func `a computer from before Resources is said by name beside what the others made`() async throws {
        let up = try LaneRig(id: "env_a", name: "box"), old = try LaneRig(id: "env_b", name: "GamingPC"), away = try LaneRig(id: "env_c", name: "MacBook")
        let rows = try answer([row("a", at: 1)])
        await up.open(features: ["resources.made"]) { method, _ in method == "resources.made.list" ? .success(rows) : nil }
        await old.open(features: []) { _, _ in nil }
        let list = MadeList()
        let asks = ["env_a", "env_b", "env_c"].map { MadeAsk(environmentId: $0, scope: .object(.init(master: "m1"))) }
        await list.load(asks, from: [up.client, old.client, away.client])
        #expect(list.items?.map(\.id) == ["env_a|a"])
        #expect(list.silent.map(\.environmentId) == ["env_b", "env_c"])
        #expect(list.silent.first?.problem == .needsNewest("GamingPC"))
        #expect(list.silent.last?.problem.waitsForLink == true)
        await up.client.stop()
        await old.client.stop()
    }

    @Test func `a thread's own things are picked out of its project's, no further back than its start`() async throws {
        let rig = try LaneRig()
        let first = try answer([row("mine", at: 90), row("theirs", at: 80, by: "s9")], next: "80|theirs")
        let second = try answer([row("agent", at: 70, by: "s2"), row("old", at: 20, by: "s9")], next: "20|old")
        let fake = await rig.open(features: ["resources.made"]) { method, params in
            guard method == "resources.made.list" else { return nil }
            return .success(params["cursor"] == nil ? first : second)
        }
        let page = try await rig.client.made(MadeAsk(environmentId: "env_far", scope: .object1(.init(project: "p1")), threads: ["s1", "s2"], since: 50), after: nil)
        #expect(page.rows.map(\.id) == ["mine", "agent"])
        #expect(page.next == nil)
        #expect(fake.sentRequests.filter { $0.method == "resources.made.list" }.count == 2)
        await rig.client.stop()
    }

    @Test func `a page opens from its filed copy, and from its thread where there is none`() async throws {
        let rig = try LaneRig(caps: [.read, .approve])
        await rig.open { method, params in
            guard method == "resources.made.change", params["act"] == .string("open") else { return nil }
            return params["id"] == .string("filed") ? .success(#"{"html":"<p>x</p>"}"#) : .failure(.init(words: "This resource has moved or is in Trash."))
        }
        #expect(try await rig.client.open(row("filed", at: 1)) == .html("<p>x</p>"))
        let live = try await rig.client.open(row("live", at: 1, open: .page(.init(sessionId: "s1", pageId: "p9"))))
        guard case .page(let render) = live else { throw TransportError.notConnected }
        #expect(render.assetPath == "s1/p9.html")
        await #expect(throws: HostFileProblem.said("This resource has moved or is in Trash.")) { try await rig.client.open(row("gone", at: 1)) }
        await rig.client.stop()
    }

    @Test func `a job's PDF is read as a file and its document goes to the job`() async throws {
        let rig = try LaneRig()
        func work(_ path: String) -> MadeRow { row(path, at: 1, kind: .file, open: .work(.init(workspaceId: "w1", source: .object(["at": .string("file"), "host": .string("env_far"), "path": .string(path)])))) }
        #expect(try await rig.client.open(work("/w/plan.pdf")) == .file(path: "/w/plan.pdf"))
        guard case .work(let workspace, _) = try await rig.client.open(work("/w/plan.docx")) else { throw TransportError.notConnected }
        #expect(workspace == "w1")
    }

    @Test func `a row says what it is once`() {
        #expect(MadeWords.fact(row("a", at: 1, kind: .looks, count: .init(n: 4, noun: "pictures"))) == "4 pictures")
        #expect(MadeWords.fact(row("a", at: 1, kind: .sheet, count: .init(n: 12, noun: "rows"))) == "Sheet, 12 rows")
        #expect(MadeWords.fact(row("a", at: 1, about: "The launch plan")) == "The launch plan")
        #expect(MadeWords.fact(row("a", at: 1, kind: .report)) == "Report")
    }
}
