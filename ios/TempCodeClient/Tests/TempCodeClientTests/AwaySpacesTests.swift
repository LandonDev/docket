import Foundation
import TempCodeContract
import Testing
@testable import TempCodeClient

/// Away by workspace on the phone (docs/agents/away-from-computer.md): the desktop's rule over `all` and `spaces`.
@Suite struct AwaySpacesTests {
    private typealias Mark = AwayRecords.Mark

    private func state(all code: (Bool, Int), _ work: (Bool, Int), spaces: [String: (Bool, Int)] = [:]) -> AwayState {
        let own = spaces.map { #""\#($0)":{"on":\#($1.0),"at":\#($1.1),"by":"box"}"# }.joined(separator: ",")
        let json = #"{"enabled":false,"code":false,"work":false,"codeAt":9,"workAt":9,"at":9,"by":"box","all":{"code":{"on":\#(code.0),"at":\#(code.1),"by":"box"},"work":{"on":\#(work.0),"at":\#(work.1),"by":"box"}},"spaces":{\#(own)}}"#
        return try! JSONDecoder().decode(AwayState.self, from: Data(json.utf8))
    }

    private func meta(_ id: String, workspace: String?, scope: SessionScope? = nil) -> SessionMeta {
        var meta = SessionMeta(id: id, parentId: nil, projectId: nil, workspaceId: workspace, threadType: .chat, planPath: nil, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: id, cwd: "/repo", status: .idle, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, createdAt: 1, updatedAt: 1)
        meta.scope = scope
        return meta
    }

    @Test func `one workspace away counts a stretch, though every older field says off`() {
        let records = AwayRecords(state(all: (false, 1), (false, 1), spaces: ["code:a": (true, 5)]))
        #expect(records.any)
        #expect(!records.everywhere(work: true))
        #expect(records.on("code:a") && !records.on("code:b"))
        #expect(records.since == 5)
    }

    @Test func `a workspace reads its own press while it is the newer, else the one over all`() {
        let records = AwayRecords(code: Mark(on: true, at: 5), work: Mark(on: true, at: 5), spaces: ["code:old": Mark(on: false, at: 3), "code:off": Mark(on: false, at: 7), "code:tie": Mark(on: false, at: 5)])
        #expect(records.on("code:old"), "overtaken by the press over all")
        #expect(!records.on("code:off"))
        #expect(!records.on("code:tie"), "off at one stamp")
        #expect(records.on("job:x") && !records.on("folder:x"))
        #expect(!records.everywhere(work: false))
    }

    @Test func `a state from before workspaces had switches is its two kinds`() throws {
        let old = try JSONDecoder().decode(AwayState.self, from: Data(#"{"enabled":false,"code":false,"work":true,"codeAt":1,"workAt":4,"at":4,"by":"box"}"#.utf8))
        let records = AwayRecords(old)
        #expect(records.on("job:x") && !records.on("code:x"))
        #expect(records.since == 4)
    }

    @Test func `computers that differ for a moment read as their newest presses`() {
        let a = AwayRecords(code: Mark(on: true, at: 5), spaces: ["code:a": Mark(on: true, at: 8)])
        let b = AwayRecords(code: Mark(on: false, at: 6), spaces: ["code:a": Mark(on: false, at: 8)])
        let one = AwayRecords.merged([a, b])
        #expect(!one.any)
        #expect(AwayRecords.merged([]) == AwayRecords())
    }

    @Test func `the page has a row per workspace of any computer, each with its own decisions`() {
        let away = state(all: (false, 1), (false, 1), spaces: ["code:a": (true, 5)])
        let box = AwaySnapshot(state: away, decided: AwayDecided(since: 5, threads: [.init(sessionId: "t1", count: 2), .init(sessionId: "t2", count: 1)]))
        let mac = AwaySnapshot(state: away, decided: AwayDecided(since: 5, threads: [.init(sessionId: "t3", count: 3)]))
        let sheet = AwaySheet([
            .init(box, places: [.init(workspaceId: "w1", key: "code:a", name: "Atlas"), .init(workspaceId: "w2", key: "job:club", name: "Club")], work: true, threads: ["t1": meta("t1", workspace: "w1"), "t2": meta("t2", workspace: nil, scope: .work)]),
            .init(mac, places: [.init(workspaceId: "m1", key: "code:a", name: "Atlas"), .init(workspaceId: "m2", key: "code:b", name: "Beacon")], work: false, threads: ["t3": meta("t3", workspace: "m1")])
        ])
        #expect(sheet.spaces.map(\.name) == ["Atlas", "Beacon", "Club", "Chats", "Work chats"])
        #expect(sheet.spaces.map(\.on) == [true, false, false, false, false])
        #expect(sheet.spaces.map(\.decided) == [5, 0, 0, 0, 1])
        #expect(sheet.on && !sheet.all && sheet.some == 1 && sheet.decided == 6 && sheet.at == 5)
        #expect(AwayWords.summary([.switches(on: true)], sheet: sheet) == "1 workspace")
    }

    @Test func `with no computer on Work, all is Code's alone`() {
        let sheet = AwaySheet([.init(AwaySnapshot(state: state(all: (true, 5), (false, 1)), decided: AwayDecided(since: 5, threads: [])), places: [.init(workspaceId: "w", key: "job:x", name: "Club")], work: false)])
        #expect(sheet.all)
        #expect(sheet.spaces.map(\.name) == ["Chats"])
        #expect(AwayWords.summary([.switches(on: true)], sheet: sheet) == "On")
    }

    @Test func `the stretch says when, and how much was decided`() throws {
        let zone = try #require(TimeZone(identifier: "UTC"))
        let day = 86_400_000 * 20_000
        func sheet(_ on: Bool, at: Int, decided: Double) -> AwaySheet {
            AwaySheet([.init(AwaySnapshot(state: state(all: (on, at), (on, at)), decided: AwayDecided(since: 1, threads: decided == 0 ? [] : [.init(sessionId: "t", count: decided)])), places: [], work: true)])
        }
        #expect(AwayWords.stretch(sheet(true, at: day + 3_600_000, decided: 1), now: day + 7_200_000, zone: zone) == "Since 1:00 AM, 1 decision")
        #expect(AwayWords.stretch(sheet(false, at: day + 3_600_000, decided: 0), now: day + 7_200_000, zone: zone) == "Ended 1:00 AM, no decisions")
        #expect(AwayWords.stretch(sheet(false, at: 0, decided: 0), now: day, zone: zone) == nil)
    }

    private func page(_ rows: [(String, Int, Int)], next: Bool = false) -> AwayHistory.Page {
        let all = rows.map { AwayHistory.Page.Row(sessionId: $0.0, seq: $0.1, ts: $0.2, away: AwayNotice(kind: .decision, text: "x"), title: $0.0, workspace: "Atlas", project: nil, threadType: .chat, model: "m", provider: "claude") }
        return .init(host: "h", rows: all, next: next ? .init(sessionId: rows.last!.0, seq: rows.last!.1, ts: rows.last!.2) : nil)
    }

    @Test func `two computers' pages are one list, and none shows out of order while one has more`() {
        var history = AwayHistory()
        history.take("box", page([("a", 1, 90), ("a", 2, 50)], next: true))
        history.take("mac", page([("b", 1, 70), ("b", 2, 10)]))
        #expect(history.rows.map(\.row.ts) == [90, 70, 50], "the Mac's oldest waits for the box's next page")
        #expect(history.more.map(\.environmentId) == ["box"])
        history.take("box", page([("a", 2, 50), ("a", 3, 20)]))
        #expect(history.rows.map(\.row.ts) == [90, 70, 50, 20, 10])
        #expect(history.more.isEmpty)
        #expect(history.rows[0].place == "a, Atlas")
    }
}
