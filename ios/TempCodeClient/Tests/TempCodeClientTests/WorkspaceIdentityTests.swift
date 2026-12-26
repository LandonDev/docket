import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// The desktop's answers over the shared worlds (Fixtures/identity.json, written by scripts/ios-identity-fixture.test.ts
/// from One Docket's own code): the phone's list, owners, counts and pages must be the same.
private struct World {
    let name: String
    let hosts: [HomeHostInput]
    let identity: WorkspaceIdentity
    let saved: [String]
    let answer: [String: Any]

    // Written once, read by every test.
    nonisolated(unsafe) static let all: [World] = {
        let file = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "Fixtures/identity.json")
        let worlds = try! JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [[String: Any]]
        return worlds.map(World.init)
    }()

    static func decode<T: Decodable>(_ type: T.Type, _ value: [String: Any], over base: [String: Any]) -> T {
        try! JSONDecoder().decode(type, from: JSONSerialization.data(withJSONObject: base.merging(value) { $1 }))
    }

    // Written once, read by every test.
    nonisolated(unsafe) static let thread: [String: Any] = [
        "provider": "claude", "model": "m", "reasoning": "high", "agentType": "implementer", "cwd": "/", "status": "idle",
        "pinned": false, "archived": false, "permission": "edits", "fast": false, "ultrafast": false, "context1m": false,
        "createdAt": 1, "updatedAt": 10,
    ]

    init(_ json: [String: Any]) {
        name = json["name"] as! String
        answer = json["answer"] as! [String: Any]
        saved = json["saved"] as? [String] ?? []
        let floor = json["floor"] as! Int
        let raw = json["hosts"] as! [[String: Any]]
        hosts = raw.map { host in
            let id = host["id"] as! String
            let on = host["workOn"] as? Bool ?? true
            return HomeHostInput(
                environmentId: id, name: id, floor: floor,
                workspaces: (host["workspaces"] as! [[String: Any]]).map {
                    World.decode(WorkspaceMeta.self, $0, over: ["name": $0["id"]!, "path": "/\(id)/\($0["id"]!)", "git": true, "createdAt": 1])
                },
                projects: (host["projects"] as? [[String: Any]] ?? []).map {
                    ProjectMeta(id: $0["id"] as! String, workspaceId: $0["workspaceId"] as! String, name: "p", mode: .worktree, branch: "b", cwd: "/", archived: false, linkId: nil, createdAt: 1)
                },
                sessions: (host["threads"] as? [[String: Any]] ?? []).map { World.decode(SessionMeta.self, $0, over: World.thread.merging(["title": $0["id"]!]) { $1 }) },
                workOn: on
            )
        }
        let links = (json["links"] as! [[String: Any]]).map { World.decode(WorkspaceLink.self, $0, over: [:]) }
        identity = WorkspaceIdentity(
            copies: hosts.flatMap { host in host.workspaces.map { HomeWorkspace.Member(environmentId: host.environmentId, workspace: $0) } },
            links: links, box: json["box"] as? String, order: json["order"] as! [String],
            workOn: Set(hosts.filter(\.workOn).map(\.environmentId)),
            reachable: Set(raw.filter { $0["reachable"] as? Bool ?? true }.map { $0["id"] as! String })
        )
    }

    /// The desktop names Work Chats `workChats`.
    static func key(_ desktop: String) -> String { desktop == "workChats" ? HomeSections.workChatsKey : desktop }
    static func counts(_ value: Any?) -> [String: Int] {
        Dictionary(uniqueKeysWithValues: (value as! [String: Int]).map { (key($0), $1) })
    }
}

@Suite struct WorkspaceIdentityTests {
    @Test func `the list is the desktop's tabs, copy for copy`() {
        for world in World.all {
            let expected = (world.answer["tabs"] as! [[String: Any]]).map { tab -> String in
                let code = (tab["code"] as! [[String: Any]]).map { repo in
                    "\(repo["key"]!) \(repo["label"]!) " + (repo["copies"] as! [[String]]).map { $0.joined(separator: "/") }.joined(separator: " ")
                }
                return "\(tab["key"]!)|\(tab["label"]!)|\((tab["home"] as? [String] ?? []).joined(separator: "/"))|\(code)"
            }
            let mine = world.identity.tabs.map { tab -> String in
                let code = tab.code.map { repo in
                    "\(repo.id) \(repo.label) " + repo.copies.map { "\($0.environmentId)/\($0.workspace.id)" }.joined(separator: " ")
                }
                let home = tab.job?.home.map { "\($0.environmentId)/\($0.workspace.id)" } ?? ""
                return "\(tab.id)|\(tab.label)|\(home)|\(code)"
            }
            #expect(mine == expected, "\(world.name)")
        }
    }

    @Test func `unread and working are the desktop's counts`() {
        for world in World.all {
            let threads = WorkspaceThreads(hosts: world.hosts, identity: world.identity)
            #expect(threads.counts.mapValues(\.unread).filter { $0.value > 0 } == World.counts(world.answer["unread"]), "\(world.name)")
            #expect(threads.counts.mapValues(\.working).filter { $0.value > 0 } == World.counts(world.answer["working"]), "\(world.name)")
        }
    }

    @Test func `a page lists what the desktop's side column lists, in its order`() {
        for world in World.all {
            let threads = WorkspaceThreads(hosts: world.hosts, identity: world.identity)
            for expected in world.answer["pages"] as! [[String: Any]] {
                let key = expected["key"] as! String
                let page = threads.page(key, identity: world.identity, workOn: true)!
                let place = "\(world.name), \(key)"
                #expect(page.needs.map(\.meta.id) == expected["needs"] as! [String], "\(place): needs")
                #expect(page.running.map(\.meta.id) == expected["running"] as! [String], "\(place): running")
                let places = expected["places"] as! [[String: Any]]
                #expect(page.places.map(\.id) == places.map { $0["key"] as! String }, "\(place): places")
                #expect(page.places.map { $0.rows.map(\.meta.id) } == places.map { $0["resting"] as! [String] }, "\(place): resting")
                #expect(page.places.map(\.rest.count) == places.map { $0["rest"] as! Int }, "\(place): the rest")
                #expect((threads.counts[key]?.needs ?? 0) == page.needs.count, "\(place): the row's count is the page's")
            }
        }
    }

    @Test func `the order is the desktop's and no thread moves a row`() {
        for world in World.all {
            let threads = WorkspaceThreads(hosts: world.hosts, identity: world.identity)
            let order = WorkspaceOrder.next(world.saved, tabs: world.identity.tabs, moves: world.identity.moves, latest: threads.latest(world.identity))
            #expect(order == (world.answer["order"] as! [String]).map(World.key), "\(world.name)")
            #expect(WorkspaceOrder.next(order, tabs: world.identity.tabs, moves: world.identity.moves, latest: [:]) == order, "\(world.name)")
        }
    }

    @Test func `every thread of a page names its repo only where the heading does not`() {
        let world = World.all.first { $0.name.hasPrefix("linked repos stand inside") }!
        let page = WorkspaceThreads(hosts: world.hosts, identity: world.identity).page("job:garden", identity: world.identity, workOn: true)!
        #expect(page.running.map(\.repo) == ["Repo site2"])
        #expect(page.places.flatMap(\.rows).allSatisfy { $0.repo == nil })
        #expect(page.headed)
    }
}
