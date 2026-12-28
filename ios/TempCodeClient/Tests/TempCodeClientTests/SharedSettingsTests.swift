import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// Settings' rows that every computer keeps alike: the models agents may run on, and what a new thread starts on.
@Suite struct SharedSettingsTests {
    private let rules = try! JSONDecoder().decode(OrchestrationRules.self, from: Data(#"""
    {"conduct":{"delegation":"strict","selfEdit":false,"selfShell":true,"verifyResults":true,"escalate":true,"useWorktrees":true,"maxParallel":4,"maxAgents":0},
     "models":{"claude:big":{"approved":true,"minReasoning":"high"},"claude:lead":{"approved":"orchestrators"},"codex:gone":{"approved":true}},
     "routing":[{"id":"r1","task":"Reviews","provider":"claude","model":"big","reasoning":"high","enabled":true}],"seen":["claude:big"]}
    """#.utf8))
    private let providers = [
        ProviderInfo(id: .claude, label: "Claude Code", models: ["big", "lead", "small"].map { ModelInfo(id: $0, label: $0.capitalized, reasoning: [.low, .high]) }, defaultModel: "big"),
        ProviderInfo(id: .codex, label: "Codex", models: [], defaultModel: "")
    ]

    @Test func `each model of the catalog is on or off, and an app with no models has no section`() {
        let groups = AgentModels.groups(rules, providers: providers)
        #expect(groups.map(\.name) == ["Claude Code"])
        #expect(groups[0].rows.map(\.on) == [true, true, false])
        #expect(groups[0].rows.map(\.leadOnly) == [false, true, false])
        // A model lead threads alone may start is not one an agent may run.
        #expect(AgentModels.summary(groups) == "1 of 3")
    }

    @Test func `a switch changes one model and keeps its effort limits, the other models and the rules`() {
        let off = AgentModels.setting(rules, provider: .claude, model: "big", on: false)
        #expect(off.models["claude:big"] == ModelPolicy(approved: .bool(false), minReasoning: .high))
        #expect(off.models["codex:gone"] == rules.models["codex:gone"])
        #expect(off.routing == rules.routing)
        #expect(off.seen == rules.seen)
        #expect(AgentModels.setting(rules, provider: .claude, model: "small", on: true).models["claude:small"]?.approved == .bool(true))
    }

    @Test func `a change to the new threads set keeps where threads start and the master reports go to`() {
        let set = ThreadDefaults(provider: .claude, model: "big", reasoning: .high, permission: .edits, startOn: .box, reportTo: .init(environmentId: "e", sessionId: "s"))
        let next = NewThreadDefaults.setting(set, permission: .auto)
        #expect(next == ThreadDefaults(provider: .claude, model: "big", reasoning: .high, permission: .auto, startOn: .box, reportTo: set.reportTo))
        #expect(NewThreadDefaults.summary(set, catalog: ["claude": providers[0]]) == "Big")
    }

    @Test func `a set that names no model says its agent app's default`() {
        let set = ThreadDefaults(provider: .claude, model: "", reasoning: .high, permission: .edits)
        let named = providers[0].models.first { $0.id == providers[0].defaultModel }?.label
        #expect(named != nil)
        #expect(NewThreadDefaults.summary(set, catalog: ["claude": providers[0]]) == named)
        #expect(NewThreadDefaults.summary(set, catalog: nil) == nil)
    }
}

/// Which workspace a screen belongs to, for its own light or dark.
@Suite struct WorkspaceLooksTests {
    private func ws(_ id: String, linkId: String? = nil) -> WorkspaceMeta {
        WorkspaceMeta(id: id, name: id, path: "/repo/\(id)", git: true, linkId: linkId, createdAt: 1)
    }

    private func meta(_ id: String, parentId: String? = nil, projectId: String? = nil, cwd: String = "/elsewhere") -> SessionMeta {
        SessionMeta(id: id, parentId: parentId, projectId: projectId, workspaceId: nil, threadType: .chat, planPath: nil, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: id, cwd: cwd, status: .idle, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, lastEventAt: nil, planCompletedAt: nil, isMaster: nil, masterId: nil, createdAt: 1, updatedAt: 1)
    }

    private var hosts: [HomeHostInput] {
        [
            HomeHostInput(environmentId: "h1", name: "h1", workspaces: [ws("shop", linkId: "L")],
                          projects: [ProjectMeta(id: "p1", workspaceId: "shop", name: "p1", mode: .worktree, branch: "b", cwd: "/wt/p1", archived: false, linkId: nil, createdAt: 1)],
                          sessions: [meta("build", projectId: "p1"), meta("helper", parentId: "build"), meta("chat")]),
            HomeHostInput(environmentId: "h2", name: "h2", workspaces: [ws("copy", linkId: "L"), ws("solo")])
        ]
    }

    @Test func `a thread, its subagent, its project and its workspace's pages are the workspace's; a list over all is none's`() {
        let hosts = hosts
        for route: Route in [
            .thread(environmentId: "h1", sessionId: "build", seq: nil), .thread(environmentId: "h1", sessionId: "helper", seq: 4),
            .project(key: "h1:p1", thread: nil), .project(key: "h1:p1", thread: "h1:build"), .workspace(key: "link:L"), .workspace(key: "code:L"), .archived(key: "code:L"),
            .archivedThreads(environmentId: "h1", projectId: "p1"), .archivedProjects(environmentId: "h2", workspaceId: "copy")
        ] {
            #expect(WorkspaceLooks.key(of: route, hosts: hosts) == "link:L", "\(route)")
        }
        #expect(WorkspaceLooks.key(of: .place(.mail, job: "h2:solo"), hosts: hosts) == "h2:solo")
        for route: Route? in [nil, .settings, .hosts, .place(.today), .thread(environmentId: "h1", sessionId: "chat", seq: nil), .thread(environmentId: "h1", sessionId: "gone", seq: nil)] {
            #expect(WorkspaceLooks.key(of: route, hosts: hosts) == nil)
        }
    }

    @Test func `a look chosen on one copy is still worn once the copies are linked, and the link's own wins`() {
        #expect(WorkspaceLooks.choice("link:L", in: ["h2:copy": "light"], hosts: hosts) == "light")
        #expect(WorkspaceLooks.choice("link:L", in: ["h2:copy": "light", "link:L": "dark"], hosts: hosts) == "dark")
        #expect(WorkspaceLooks.choice("h2:solo", in: ["link:L": "dark"], hosts: hosts) == nil)
        #expect(WorkspaceLooks.choice(nil, in: ["link:L": "dark"], hosts: hosts) == nil)
    }
}
