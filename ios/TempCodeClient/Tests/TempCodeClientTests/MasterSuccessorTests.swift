import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// The desktop's cases for New master from this… (lib/successorDraft.test.ts, lib/threadMenu.test.ts,
/// master/NewMasterDialog.dom.test.tsx, lib/tcserver/commands.test.ts), on the phone's sheet.
private func master(_ id: String = "m39", title: String = "Update 39 Master", projectId: String? = "p39", parentId: String? = nil, isMaster: Bool? = true, archived: Bool = false, linkFrom: SessionMeta.LinkFrom? = nil) -> SessionMeta {
    SessionMeta(id: id, parentId: parentId, projectId: projectId, workspaceId: nil, threadType: .chat, planPath: nil, provider: .claude, model: "claude-opus-5-5", reasoning: .high, agentType: .implementer, title: title, cwd: "/repo", status: .idle, pinned: false, archived: archived, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, isMaster: isMaster, linkFrom: linkFrom, createdAt: 1, updatedAt: 2)
}

private let plan = SuccessorPlan(title: "Update 40 Master", folder: "Update 40", carry: .init(rules: true, steps: true, notes: true), open: false)

@Suite struct MasterSuccessorTests {
    @Test func `the pick says only what was unticked, and an empty folder stays in the old one`() {
        #expect(MasterSuccessor.pick(fromId: "m", folder: " Update 40 ", rules: true, steps: true, notes: true) == SuccessorPick(fromId: "m", folder: "Update 40"))
        #expect(MasterSuccessor.pick(fromId: "m", folder: "  ", rules: false, steps: true, notes: false) == SuccessorPick(fromId: "m", rules: false, notes: false))
        #expect(MasterSuccessor.pick(fromId: "m", folder: nil, rules: true, steps: false, notes: true) == SuccessorPick(fromId: "m", steps: false))
    }

    @Test func `it opens on the next title and folder with every carry ticked, and Continue sends his changes`() {
        var form = MasterSuccessor.Form()
        #expect(form.rules && form.steps && form.notes)
        #expect(MasterSuccessor.title(plan: plan, form: form) == "Update 40 Master")
        form.folder = "update-40-hotfix"
        form.notes = false
        #expect(MasterSuccessor.pick(fromId: "m39", plan: plan, form: form) == SuccessorPick(fromId: "m39", notes: false, folder: "update-40-hotfix"))
        #expect(MasterSuccessor.oldMasterWords(title: "Update 39 Master", open: plan.open) == "Update 39 Master is archived when this one starts.")
    }

    @Test func `a checkout master has no folder, keeps running, and what it did not show goes as not carried`() {
        let checkout = SuccessorPlan(title: "Core 2", folder: nil, carry: .init(rules: false, steps: true, notes: false), open: true)
        // A folder he could not have typed never rides along.
        let form = MasterSuccessor.Form(folder: "stray")
        #expect(MasterSuccessor.pick(fromId: "m39", plan: checkout, form: form) == SuccessorPick(fromId: "m39", rules: false, notes: false))
        #expect(MasterSuccessor.oldMasterWords(title: "Update 39 Master", open: checkout.open) == "Update 39 Master keeps running.")
    }

    @Test func `Continue waits for the host's answer, a title and his first message`() {
        let form = MasterSuccessor.Form()
        #expect(!MasterSuccessor.canContinue(plan: nil, form: form, message: "Start Update 40."))
        #expect(!MasterSuccessor.canContinue(plan: plan, form: form, message: "  \n"))
        #expect(!MasterSuccessor.canContinue(plan: plan, form: MasterSuccessor.Form(title: "   "), message: "Start Update 40."))
        #expect(MasterSuccessor.canContinue(plan: plan, form: form, message: "Start Update 40."))
    }

    @Test func `a typed title is one trimmed line of at most 80, as a draft's name is sent`() {
        #expect(MasterSuccessor.title(plan: plan, form: .init(title: "  Gateway   audit \n")) == "Gateway audit")
        #expect(MasterSuccessor.title(plan: plan, form: .init(title: String(repeating: "x", count: 100))) == String(repeating: "x", count: 80))
        #expect(MasterSuccessor.title(plan: plan, form: .init(title: "   ")) == "")
    }

    @Test func `New master from this… is a master root's, in a project, not archived, for a key that may start threads`() {
        #expect(MasterSuccessor.offered(master(), mayCreate: true))
        #expect(MasterSuccessor.menuLabel == "New master from this…")
        for meta in [master(isMaster: nil), master(parentId: "root"), master(projectId: nil), master(archived: true), master(linkFrom: .init(host: "box", workspaceId: "w", by: .thread))] {
            #expect(!MasterSuccessor.offered(meta, mayCreate: true))
        }
        #expect(!MasterSuccessor.offered(master(), mayCreate: false))
        // A master he linked over himself is his own.
        #expect(MasterSuccessor.offered(master(linkFrom: .init(host: "box", workspaceId: "w", by: .owner)), mayCreate: true))
    }

    @Test func `the create is a pinned chat in the old project with the pick, his title and first message, and no model`() throws {
        let pick = SuccessorPick(fromId: "m39", folder: "Update 40")
        let params = MasterSuccessor.params(master: master(), title: "Update 40 Master", pick: pick, firstMessage: " Start Update 40. ")
        let data = try JSONEncoder().encode(params)
        guard case .object(let fields) = try JSONDecoder().decode(JSONValue.self, from: data) else { Issue.record("not an object"); return }
        #expect(fields["master"] == .bool(true))
        #expect(fields["successor"] == .object(["fromId": .string("m39"), "folder": .string("Update 40")]))
        #expect(fields["threadType"] == .string("chat"))
        #expect(fields["agentType"] == .string("implementer"))
        #expect(fields["projectId"] == .string("p39"))
        #expect(fields["title"] == .string("Update 40 Master"))
        #expect(fields["firstMessage"] == .string("Start Update 40."))
        #expect(fields["provider"] == nil && fields["model"] == nil && fields["permission"] == nil)
    }
}

@MainActor
@Suite struct MasterSuccessorClientTests {
    @Test func `the plan is read, and the create adopts the new master before the push; a read key is refused before the wire`() async throws {
        let rig = try ActingRig()
        let fake = try await rig.open()
        let reading = Task { try await rig.client.successorPlan("s1") }
        let read = try #require(await rig.request(fake, "session.successorPlan"))
        #expect(read.params == .object(["sessionId": .string("s1")]))
        fake.answer(id: read.id, result: json(plan))
        #expect(try await reading.value == plan)
        let params = MasterSuccessor.params(master: master("s1"), title: "Update 40 Master", pick: SuccessorPick(fromId: "s1"), firstMessage: "Start Update 40.")
        let creating = Task { try await rig.client.createSuccessor(params) }
        let create = try #require(await rig.request(fake, "session.create"))
        guard case .object(let fields) = create.params else { throw TransportError.notConnected }
        #expect(fields["successor"] == .object(["fromId": .string("s1")]))
        fake.answer(id: create.id, result: json(sampleSession("next", title: "Update 40 Master", updatedAt: 9)))
        #expect(try await creating.value.id == "next")
        #expect(rig.client.session("next") != nil)
        await rig.client.stop()
        let readOnly = try ActingRig(caps: [.read])
        _ = try await readOnly.open()
        await #expect(throws: ActionError.blocked(.readOnly)) { try await readOnly.client.createSuccessor(params) }
        await readOnly.client.stop()
    }
}
