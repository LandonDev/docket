import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private let now: Double = 1_700_000_000_000

private func entry(
    here: Bool? = nil,
    own: Bool? = nil,
    threads: (Int, Int, Int)? = nil,
    docket: HostEntry.Facts.Docket? = nil,
    managedBy: String? = nil,
    kind: HostEntry.Kind? = .own
) -> HostEntry {
    HostEntry(
        environmentId: "env_mini", name: "Mac mini", platform: "darwin", link: .up, since: 1, screen: .unlocked, power: .awake,
        lastSeenAt: 1, build: nil, kind: kind, managed: managedBy.map { .init(by: $0, sector: "purdue") },
        facts: .init(
            threads: threads.map { .init(at: 1, running: $0.0, waiting: $0.1, cap: $0.2, free: 0) },
            here: here.map { .init(at: 1, here: $0) },
            docket: docket
        ),
        own: own
    )
}

private func docket(_ version: String, _ phase: HostEntry.Facts.Docket.Update.Phase? = nil, newer: String? = nil, quick: Bool? = nil, why: String? = nil) -> HostEntry.Facts.Docket {
    .init(at: 1, version: version, sha: "abc", update: phase.map { .init(phase: $0, version: newer, quick: quick, why: why) }, whenIdle: true)
}

private func app(_ version: String?, newest: String? = nil, behind: Bool = false, canUpdate: Bool = true, command: String? = nil, why: String? = nil, older: (String, Int)? = nil) -> DoctorApp {
    DoctorApp(
        found: true, version: version,
        update: .init(newest: newest, behind: behind, canUpdate: canUpdate, command: command, why: why),
        olderThreads: older.map { [.init(version: $0.0, count: $0.1)] }
    )
}

private func want(docket: FleetWantView.Docket.When? = nil, apps: [String]? = nil, gated: Bool? = nil) -> FleetWantView {
    FleetWantView(id: "w", docket: docket.map { .init(when: $0) }, apps: apps, at: 1, gated: gated)
}

private func record(_ kind: String, _ state: SyncRecord.State, at: Double? = nil, pending: Int? = nil, detail: String? = nil) -> SyncRecord {
    SyncRecord(kind: kind, host: "env_mini", state: state, at: at, tried: at, pending: pending, detail: detail)
}

@Suite("ComputerSentence")
struct ComputerSentenceTests {
    let online = HostState(name: "Mac mini", link: .online)

    @Test func `online: in use, who manages it and what it runs; nothing more when all is quiet`() {
        #expect(ComputerSentence.facts(state: online, entry: entry(here: true, threads: (3, 2, 8))) == ["In use", "3 of 8 threads running, 2 waiting"])
        #expect(ComputerSentence.facts(state: online, entry: entry(here: false, threads: (0, 0, 8))) == ["No threads running"])
        #expect(ComputerSentence.facts(state: online, entry: entry(here: true, own: true)) == [])
        #expect(ComputerSentence.facts(state: online, entry: entry(managedBy: "Purdue", kind: .managed)) == ["Managed by Purdue"])
        #expect(ComputerSentence.facts(state: online, entry: nil) == [])
    }

    @Test func `not online: the state leads, with its time where known, and he is never "in use" there`() {
        let offline = HostState(name: "Mac mini", link: .offline(since: 1000, why: nil))
        #expect(ComputerSentence.facts(state: offline, entry: entry(here: true, threads: (1, 0, 8)), time: { _ in "9:14 AM" }) == ["Offline since 9:14 AM", "1 of 8 threads running"])
        #expect(ComputerSentence.facts(state: offline, entry: nil) == ["Offline"])
        #expect(ComputerSentence.facts(state: HostState(name: "Mac mini", link: .asleep), entry: nil) == ["Asleep"])
    }

    @Test func `the line's end says Update ready only while one waits`() {
        #expect(ComputerSentence.end(entry(docket: docket("1.0.512", .waiting, newer: "1.0.515"))) == "Update ready")
        #expect(ComputerSentence.end(entry(docket: docket("1.0.512", .downloading, newer: "1.0.515"))) == nil)
        #expect(ComputerSentence.end(entry()) == nil)
    }

    @Test func `load in words`() {
        #expect(ComputerSentence.threadsWords(running: 1, waiting: 0, cap: 8) == "1 of 8 threads running")
        #expect(ComputerSentence.cpuWords(cpu: 4.24, cores: 10) == "4.2 of 10 cores busy")
        #expect(ComputerSentence.cpuWords(cpu: nil, cores: 10) == nil)
        #expect(ComputerSentence.memoryWords(used: 13_314_398_618, total: 34_359_738_368) == "12.4 of 32 GB")
        #expect(ComputerSentence.memoryWords(used: 1_073_741_824, total: 2_684_354_560) == "1.0 of 2.5 GB")
    }
}

@Suite("UpdateWords")
struct UpdateWordsTests {
    @Test func `Docket: the version, the newer one after an arrow, and the updater's state`() {
        #expect(UpdateWords.docket(docket("1.0.512"), want: nil, online: true) == UpdateLine(item: .docket, value: "1.0.512"))
        #expect(UpdateWords.docket(docket("1.0.512", .waiting, newer: "1.0.515"), want: nil, online: true) == UpdateLine(item: .docket, value: "1.0.512 → 1.0.515", note: "Ready, installs at the next restart"))
        #expect(UpdateWords.docket(docket("1.0.512", .downloading, quick: true), want: nil, online: true).value == "1.0.512 → quick update")
        #expect(UpdateWords.docket(docket("1.0.512", .failed, newer: "1.0.515", why: "disk full"), want: nil, online: true) == UpdateLine(item: .docket, value: "1.0.512", note: "Failed: disk full"))
        #expect(UpdateWords.docket(nil, want: nil, online: false) == UpdateLine(item: .docket, value: nil))
    }

    @Test func `an open want shows the spinner and where it stands`() {
        #expect(UpdateWords.docket(docket("1.0.512"), want: want(docket: .idle), online: true) == UpdateLine(item: .docket, value: "1.0.512", note: "Installs when it is idle", updating: true))
        #expect(UpdateWords.docket(docket("1.0.512"), want: want(docket: .now, gated: true), online: true).note == "Waits for the computers before it")
        #expect(UpdateWords.docket(docket("1.0.512"), want: want(docket: .now), online: true).note == "Updating Docket")
        #expect(UpdateWords.docket(docket("1.0.512"), want: want(docket: .now), online: false).note == "Updates when it is back")
        #expect(UpdateWords.app("codex", app("0.160", newest: "0.162", behind: true), want: want(apps: ["codex"]), online: true)?.note == "Updating Codex")
    }

    @Test func `an agent app: absent, the newer one, a manual install's command, threads still on an older version`() {
        #expect(UpdateWords.app("cursor", nil, want: nil, online: true) == nil)
        #expect(UpdateWords.app("cursor", DoctorApp(found: false), want: nil, online: true) == nil)
        #expect(UpdateWords.app("codex", app("0.162"), want: nil, online: true) == UpdateLine(item: .app("codex"), value: "0.162"))
        #expect(UpdateWords.app("codex", app("0.160", newest: "0.162", behind: true), want: nil, online: true)?.value == "0.160 → 0.162")
        let manual = UpdateWords.app("codex", app("0.160", newest: "0.162", behind: true, canUpdate: false, command: "npm install -g @openai/codex@0.162", why: "Installed by another installer"), want: nil, online: true)
        #expect(manual == UpdateLine(item: .app("codex"), value: "0.160 → 0.162", note: "Installed by another installer", command: "npm install -g @openai/codex@0.162"))
        #expect(UpdateWords.app("claude", app("2.1.281", older: ("2.1.280", 2)), want: nil, online: true)?.note == "2 threads still on 2.1.280")
        #expect(UpdateWords.app("claude", DoctorApp(found: true), want: nil, online: true)?.value == "Not installed")
    }

    @Test func `a version is its number alone, as each app's own words bury it`() {
        #expect(UpdateWords.short("2.1.312 (Claude Code)") == "2.1.312")
        #expect(UpdateWords.short("codex-cli 0.170.0") == "0.170.0")
        #expect(UpdateWords.short("Muse Code 1.4.28 (1.4.28-R10562.1)") == "1.4.28")
        #expect(UpdateWords.short("2026.09.18-9a7762b") == "2026.09.18-9a7762b")
        #expect(UpdateWords.short("1.0.512") == "1.0.512")
        #expect(UpdateWords.short("nightly") == "nightly")
        #expect(UpdateWords.versions("2.1.312 (Claude Code)", newer: "2.1.345") == "2.1.312 → 2.1.345")
        #expect(UpdateWords.versions("codex-cli 0.177.0", newer: "0.177.0") == "0.177.0")
    }

    @Test func `held versions are said on every computer but the one they failed on`() {
        let holds = [FleetHold(item: "docket", version: "1.0.515", failedOn: "env_mini", at: 1), FleetHold(item: "codex", version: "0.162", failedOn: "env_pc", at: 1)]
        let names = ["env_mini": "Mac mini", "env_pc": "Gaming PC"]
        #expect(UpdateWords.held(holds, environmentId: "env_box", name: { names[$0]! }) == "Held: 1.0.515 failed on Mac mini; Codex 0.162 failed on Gaming PC")
        #expect(UpdateWords.held(holds, environmentId: "env_mini", name: { names[$0]! }) == "Held: Codex 0.162 failed on Gaming PC")
        #expect(UpdateWords.held([], environmentId: "env_box", name: { $0 }) == nil)
    }
}

@Suite("UpdatePlan")
struct UpdatePlanTests {
    let box = PlanComputer(environmentId: "env_box", name: "The box", kind: .box, online: true, docketVersion: "1.0.512", docketNewer: "1.0.515", canUpdate: true, apps: [PlanApp(id: "codex", version: "codex-cli 0.160", newest: "0.162", behind: true, canUpdate: true)], running: 4)
    let mini = PlanComputer(environmentId: "env_mini", name: "Mac mini", kind: .own, online: true, docketVersion: "1.0.512", docketNewer: "1.0.515", canUpdate: true, apps: [PlanApp(id: "cursor", version: "1.0", newest: "1.1", behind: true, canUpdate: false, why: "Updated by hand")], running: 2)
    let purdue = PlanComputer(environmentId: "env_purdue", name: "PURDUE-LT", kind: .managed, online: true, docketVersion: "1.0.515", docketNewer: nil, canUpdate: true, apps: [PlanApp(id: "codex", version: "0.160", newest: "0.162", behind: true, canUpdate: true)], running: 0)
    let pc = PlanComputer(environmentId: "env_pc", name: "Gaming PC", kind: .own, online: false, docketVersion: "1.0.510", docketNewer: nil, canUpdate: true, apps: nil, running: 3)

    @Test func `the other computers go first and the box last; a managed computer takes Docket alone`() {
        let plan = UpdatePlan.make([box, mini, purdue, pc], when: .idle)
        #expect(plan.rows.map(\.name) == ["Mac mini", "PURDUE-LT", "Gaming PC", "The box"])
        #expect(plan.rows[0].changes == ["Docket 1.0.512 → 1.0.515"])
        #expect(plan.rows[0].skipped == ["Cursor: Updated by hand"])
        #expect(plan.rows[1].changes.isEmpty)
        #expect(plan.rows[1].skipped == ["Codex: Stays as its admins keep it"])
        #expect(plan.rows[2].later)
        #expect(plan.rows[2].changes == ["Docket 1.0.510 → the newest", "Agent apps to the newest"])
        #expect(plan.rows[3].changes == ["Docket 1.0.512 → 1.0.515", "Codex 0.160 → 0.162"])
        #expect(plan.targets.map(\.environmentId) == ["env_mini", "env_pc", "env_box"])
        #expect(plan.targets[0].docket?.when == .idle && plan.targets[0].apps == nil)
        #expect(plan.targets[1].apps?.map(\.rawValue) == FleetItem.apps)
        #expect(plan.targets[2].apps?.map(\.rawValue) == ["codex"])
        // An offline computer pauses nothing now.
        #expect(plan.pauses == 6)
        #expect(plan.pausesWords == "2 running threads pause on Mac mini and 4 on The box, then resume.")
    }

    @Test func `one computer; a held version; Docket left out on the box's page`() {
        let only = UpdatePlan.make([box, mini], when: .now, only: "env_mini")
        #expect(only.rows.map(\.environmentId) == ["env_mini"])
        #expect(only.targets.first?.docket?.when == .now)
        let held = UpdatePlan.make([box, mini], when: .idle, holds: [FleetHold(item: "docket", version: "1.0.515", failedOn: "env_box", at: 1)], only: "env_mini")
        #expect(held.rows[0].skipped.first == "Docket: Held: 1.0.515 failed on The box")
        #expect(held.targets.isEmpty)
        let apps = UpdatePlan.make([box], when: .idle, docket: false)
        #expect(apps.rows[0].changes == ["Codex 0.160 → 0.162"])
        #expect(apps.targets.first?.docket == nil)
        #expect(apps.pausesWords == nil)
    }

    @Test func `the kind the box keeps; an old full key counts as given`() {
        #expect(PlanComputer.kind(.own, box: false) == .own)
        #expect(PlanComputer.kind(.admin, box: false) == .given)
        #expect(PlanComputer.kind(nil, box: false) == .given)
        #expect(PlanComputer.kind(.own, box: true) == .box)
    }

    @Test func `pauses said for one thread on one computer`() {
        let one = UpdatePlan(rows: [.init(environmentId: "a", name: "Mac mini", changes: [], skipped: [], pauses: 1, later: false)], targets: [], pauses: 1)
        #expect(one.pausesWords == "1 running thread pauses on Mac mini, then resumes.")
    }
}

@Suite("SyncRecordWords")
struct SyncRecordWordsTests {
    @Test func `a record in a phrase with when it last went through`() {
        #expect(SyncRecordWords.line(record("memory", .inStep, at: now - 120_000), now: now) == "In step, synced 2m ago")
        #expect(SyncRecordWords.line(record("memory", .behind, at: now - 120_000, pending: 3), now: now) == "3 behind, synced 2m ago")
        #expect(SyncRecordWords.line(record("memory", .conflict, pending: 2), now: now) == "2 conflict copies")
        #expect(SyncRecordWords.line(record("memory", .conflict), now: now) == "1 conflict copy")
        #expect(SyncRecordWords.line(record("skills", .failed, detail: "link down"), now: now) == "link down")
        #expect(SyncRecordWords.line(record("skills", .syncing, at: now), now: now) == "Syncing…")
        #expect(SyncRecordWords.line(record("harness", .off, at: now), now: now) == "Off")
        #expect(SyncRecordWords.line(record("rules", .notAllowed), now: now) == "The box does not allow it")
    }

    @Test func `the kinds in his words, and what needs him`() {
        #expect(SyncRecordWords.kind("harness") == "Agent settings")
        #expect(SyncRecordWords.kind("memory") == "Agents’ memory")
        #expect(SyncRecordWords.kind("looks") == "Looks")
        #expect(SyncRecordWords.needsHim(record("memory", .conflict)))
        #expect(!SyncRecordWords.needsHim(record("memory", .behind)))
    }
}
