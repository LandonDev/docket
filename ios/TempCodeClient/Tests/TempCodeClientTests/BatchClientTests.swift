import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func batchFields(_ value: some Encodable) throws -> [String: JSONValue] {
    let data = try JSONEncoder().encode(value)
    guard case .object(let fields) = try JSONDecoder().decode(JSONValue.self, from: data) else { throw TransportError.decoding(method: "test", detail: "not an object") }
    return fields
}

private func batchEnvironment(_ caps: [Capability]) -> PairedEnvironment {
    PairedEnvironment(id: "env_test", name: "box", origin: URL(string: "https://box.example")!, caps: caps, keyId: "K1", keyName: "iphone", addedAt: 0)
}

/// A batch whose summary tells two states apart.
private func batchState(_ summary: String, masterId: String = "m") -> BatchState {
    let empty = BatchState.empty(masterId: masterId)
    return BatchState(masterId: masterId, rules: BatchRules(land: .asTheyFinish, steps: empty.rules.steps, then: .notify, summary: summary), steps: empty.steps, landed: [], pending: [], held: [], blocked: nil, finishedAt: nil)
}

/// A client on a fake socket with an in-memory cache and a key of `caps`.
@MainActor
private final class BatchRig {
    let sockets = FakeSocketFactory()
    let keys = InMemoryKeyStore()
    let clock = ManualClock(random: [0])
    let client: EnvironmentClient

    init(caps: [Capability] = [.read, .operate]) throws {
        try keys.set("tc_K1.secret", for: "env_test")
        let api = RemoteAPI { request in
            let body = #"{"ticket":"t","expiresIn":30}"#
            return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        client = EnvironmentClient(environment: batchEnvironment(caps), keys: keys, cache: try SessionCache.inMemory(), api: api, connect: sockets.factory, clock: clock)
    }

    /// Starts the client and says hello; the socket counts as open from then on.
    func open(caps: [String] = ["read", "operate"]) async -> FakeWebSocket {
        await client.start()
        let fake = await sockets.socket(0)
        fake.hello(caps: caps)
        _ = await wait { self.client.status.transport == .open }
        return fake
    }

    func wait(_ predicate: () -> Bool) async -> Bool {
        await eventually(predicate)
    }

    /// The timer holding `masterId`'s next state, once it sleeps on the clock.
    func armedTimer(_ masterId: String) async -> Task<Void, Never>? {
        guard await wait({ self.clock.pendingSleeps == 1 }) else { return nil }
        return client.batchTimers[masterId]
    }

    func request(_ fake: FakeWebSocket, _ method: String) async -> (id: String, method: String, params: JSONValue)? {
        let deadline = ContinuousClock.now.advanced(by: waitDeadline)
        while ContinuousClock.now < deadline {
            if let sent = fake.sentRequests.first(where: { $0.method == method }) { return sent }
            try? await Task.sleep(for: .milliseconds(1))
        }
        return nil
    }
}

@MainActor
@Suite struct BatchClientTests {
    @Test("Stop refreshes the board before unqueueing and stopping only the confirmed threads") func stopSelection() async throws {
        let scope = BatchScope.threads(ids: ["a", "b", "c"], masterId: "m")
        let shown = BatchShown(ids: ["a", "b"], queued: ["b"])
        let statuses: [SessionStatus] = [.queued, .running]
        for bStatus in statuses {
            let rig = try BatchRig()
            let fake = await rig.open()
            let stopping = Task { try await rig.client.batch(.stop, scope: scope, shown: shown) }
            let board = try #require(await rig.request(fake, "batch.board"))
            #expect(board.params == .object(["masterId": .string("m")]))
            #expect(!fake.sentRequests.contains { $0.method == "session.batch" })
            let children = [
                sampleSession("a", status: .running),
                sampleSession("b", status: bStatus),
                sampleSession("c", status: .running)
            ]
            fake.answer(id: board.id, result: json(Methods.BatchBoard.Output(children: children, digests: [:], state: batchState("loaded"))))

            let orders: [(action: String, ids: [String])] = bStatus == .queued
                ? [("unqueue", ["b"]), ("stop", ["a"])]
                : [("stop", ["a"])]
            for (index, order) in orders.enumerated() {
                let sent = await rig.wait { fake.sentRequests.filter { $0.method == "session.batch" }.count > index }
                try #require(sent)
                let request = fake.sentRequests.filter { $0.method == "session.batch" }[index]
                #expect(request.params == .object(["action": .string(order.action), "ids": .array(order.ids.map(JSONValue.string))]))
                fake.answer(id: request.id, result: json(SessionBatchResult(attempted: order.ids, succeeded: order.ids, failed: [])))
            }
            #expect(try await stopping.value.succeeded == orders.count)
            let methods = fake.sentRequests.map(\.method).filter { $0 == "batch.board" || $0 == "session.batch" }
            #expect(methods == ["batch.board"] + Array(repeating: "session.batch", count: orders.count))
            await rig.client.stop()
        }
    }

    @Test("a batch push lands under its master's id") func pushLands() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        fake.deliver(json(ServerPush.batch(BatchPush(state: batchState("first")))))
        #expect(await rig.wait { rig.client.batchState("m")?.rules.summary == "first" })
    }

    @Test("a second state inside the window waits and lands as the newest, 500 ms after the first") func coalesces() async throws {
        let rig = try BatchRig()
        rig.client.applyBatch(batchState("first"))
        #expect(rig.client.batchState("m")?.rules.summary == "first")
        await rig.clock.advance(ms: 100)
        rig.client.applyBatch(batchState("second"))
        rig.client.applyBatch(batchState("third"))
        let timer = try #require(await rig.armedTimer("m"))
        await rig.clock.advance(ms: 399)
        #expect(rig.clock.pendingSleeps == 1)
        #expect(rig.client.batchState("m")?.rules.summary == "first")
        await rig.clock.advance(ms: 1)
        await timer.value
        #expect(rig.client.batchState("m")?.rules.summary == "third")
        #expect(rig.client.batchTimers["m"] == nil)
        // Another master has its own window.
        rig.client.applyBatch(batchState("other", masterId: "m2"))
        #expect(rig.client.batchState("m2")?.rules.summary == "other")
    }

    @Test("an answer that lands supersedes a push waiting in the window") func answerSupersedes() async throws {
        let rig = try BatchRig()
        rig.client.applyBatch(batchState("first"))
        rig.client.applyBatch(batchState("stale push"))
        let timer = try #require(await rig.armedTimer("m"))
        rig.client.publishBatch(batchState("answer"))
        await rig.clock.advance(ms: 500)
        await timer.value
        #expect(rig.client.batchState("m")?.rules.summary == "answer")
    }

    @Test("loadBatch asks batch.get and keeps the answer") func loads() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let load = Task { await rig.client.loadBatch("m") }
        let sent = try #require(await rig.request(fake, "batch.get"))
        #expect(sent.params == .object(["masterId": .string("m")]))
        fake.answer(id: sent.id, result: json(batchState("loaded")))
        #expect(await load.value)
        #expect(rig.client.batchState("m")?.rules.summary == "loaded")
    }

    @Test("setBatchRules sends every field and keeps the host's answer") func setsRules() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let rules = BatchRules(land: .allAtOnce, steps: [BatchStepSpec(id: "land", name: "Land", kind: .land)], then: .archiveChildren, summary: "Land then archive")
        let save = Task { try await rig.client.setBatchRules("m", rules) }
        let sent = try #require(await rig.request(fake, "batch.setRules"))
        guard case .object(let params) = sent.params, case .object(let sentRules)? = params["rules"] else { Issue.record("no rules"); return }
        #expect(params["masterId"] == .string("m"))
        #expect(sentRules["land"] == .string("all-at-once"))
        #expect(sentRules["then"] == .string("archive-children"))
        #expect(sentRules["summary"] == .string("Land then archive"))
        #expect(sentRules["steps"] != nil)
        fake.answer(id: sent.id, result: json(batchState("saved")))
        _ = try await save.value
        #expect(rig.client.batchState("m")?.rules.summary == "saved")
    }

    @Test("stopBatchStep answers whether a step stopped") func stopsAStep() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let stop = Task { try await rig.client.stopBatchStep("m", stepId: "smoke") }
        let sent = try #require(await rig.request(fake, "batch.stopStep"))
        #expect(sent.params == .object(["masterId": .string("m"), "stepId": .string("smoke")]))
        fake.answer(id: sent.id, result: #"{"stopped":true}"#)
        #expect(try await stop.value)
    }

    @Test("pinning a master needs operate, never admin: an operate key sends it, a read key reads readOnly before the wire") func setMasterNeedsOperate() async throws {
        let rig = try BatchRig(caps: [.read, .operate])
        let fake = await rig.open()
        let pin = Task { try await rig.client.setMaster("m", true) }
        let sent = try #require(await rig.request(fake, "session.setMaster"))
        #expect(sent.params == .object(["sessionId": .string("m"), "master": .bool(true)]))
        fake.answer(id: sent.id, result: "null")
        try await pin.value
        let read = try BatchRig(caps: [.read])
        await #expect(throws: ActionError.blocked(.readOnly)) { try await read.client.setMaster("m", true) }
    }

    @Test("the add sheet's draft joins the batch with the master as starter") func batchDraft() throws {
        let master = meta("m", threadType: .chat, isMaster: true, projectId: "p", workspaceId: "w")
        let draft = ThreadDraft.batch(brief: "  Build the strip  ", type: .research, master: master, provider: .claude, model: "claude-fable-5-1", reasoning: .high, context1m: true, after: "sib")
        #expect(draft.brief == "Build the strip")
        #expect(draft.title == nil)
        let params = try batchFields(draft.params)
        #expect(params["masterId"] == .string("m"))
        #expect(params["startedBy"] == .string("m"))
        #expect(params["after"] == .string("sib"))
        #expect(params["context1m"] == .bool(true))
        #expect(params["projectId"] == .string("p"))
        #expect(params["cwd"] == .string("/repo"))
        #expect(params["threadType"] == .string("research"))
        let plain = try batchFields(ThreadDraft.batch(brief: "x", type: .implementation, master: master, provider: .claude, model: "m", reasoning: nil, context1m: false, after: nil).params)
        #expect(plain["context1m"] == nil)
        #expect(plain["after"] == nil)
    }
}

/// A master's board over the socket: `batch.board`, then the pushes a watching socket hears.
@MainActor
@Suite struct BoardClientTests {
    private func status(_ line: String, at: Int = 10) -> MasterStatus {
        MasterStatus(line: line, at: at, movedAt: nil, stale: false)
    }

    private func delta(from: Int, lines: [String]) -> BatchDeltaPush.State {
        let empty = BatchState.empty(masterId: "m")
        let step = BatchDeltaPush.State.Step(id: "gate", name: "Gate", kind: .gate, status: .running, detail: "", at: nil, startedAt: 5, log: .init(from: from, lines: lines))
        return BatchDeltaPush.State(masterId: "m", rules: empty.rules, landed: [], pending: [], held: [], blocked: nil, finishedAt: nil, steps: [step])
    }

    @Test("loadBoard asks batch.board and keeps the state, the status and each child's digest") func loads() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let load = Task { await rig.client.loadBoard("m") }
        let sent = try #require(await rig.request(fake, "batch.board"))
        #expect(sent.params == .object(["masterId": .string("m")]))
        let answer = Methods.BatchBoard.Output(children: [meta("a", masterId: "m")], digests: ["a": BoardDigest(state: "Round 2", since: 7)], state: batchState("loaded"), status: status("Two lanes left."))
        fake.answer(id: sent.id, result: json(answer))
        #expect(await load.value)
        #expect(rig.client.batchState("m")?.rules.summary == "loaded")
        let board = try #require(rig.client.board("m"))
        #expect(board.loaded)
        #expect(!board.failed)
        #expect(board.status?.line == "Two lanes left.")
        #expect(board.digests["a"]?.state == "Round 2")
        #expect(board.children.map(\.id) == ["a"])
    }

    @Test("a far host's answer gives its digests alone: never the batch's state or the master's status") func loadsFar() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let load = Task { await rig.client.loadBoard("m", far: true) }
        let sent = try #require(await rig.request(fake, "batch.board"))
        fake.answer(id: sent.id, result: json(Methods.BatchBoard.Output(children: [], digests: ["f": BoardDigest(state: "Far work")], state: batchState("not the batch"), status: nil)))
        #expect(await load.value)
        #expect(rig.client.batchState("m") == nil)
        #expect(rig.client.board("m")?.digests["f"]?.state == "Far work")
    }

    @Test("a child that left the host is no longer drawn from the board's answer") func forgetsARemovedChild() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let load = Task { await rig.client.loadBoard("m") }
        let sent = try #require(await rig.request(fake, "batch.board"))
        let answer = Methods.BatchBoard.Output(children: [meta("a", masterId: "m"), meta("b", masterId: "m")], digests: ["a": BoardDigest(state: "A"), "b": BoardDigest(state: "B")], state: batchState("loaded"), status: nil)
        fake.answer(id: sent.id, result: json(answer))
        #expect(await load.value)
        // A push for the one that stays waits in its window when the removal lands.
        rig.client.changeBoard("m") { $0.digests["b"] = BoardDigest(state: "B2") }
        rig.client.forget(["a"])
        #expect(rig.client.board("m")?.children.map(\.id) == ["b"])
        #expect(rig.client.board("m")?.digests["a"] == nil)
        #expect(rig.client.boardPending["m"]?.children.map(\.id) == ["b"])
        #expect(MasterBoard.children(of: "m", in: MasterBoard.metas(listed: rig.client.listedSessions, answered: rig.client.board("m")?.children ?? [])).map(\.id) == ["b"])
    }

    @Test("a host from before batch.board answers batch.get in its place: the batch is read, the head has no status") func loadsFromAnOlderHost() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let load = Task { await rig.client.loadBoard("m") }
        let board = try #require(await rig.request(fake, "batch.board"))
        fake.refuse(id: board.id, error: "unknown method: batch.board")
        let sent = try #require(await rig.request(fake, "batch.get"))
        fake.answer(id: sent.id, result: json(batchState("older host")))
        #expect(await load.value)
        #expect(rig.client.batchState("m")?.rules.summary == "older host")
        #expect(rig.client.board("m")?.failed == true)
        #expect(rig.client.board("m")?.loaded == false)
    }

    @Test("with the socket shut nothing is asked and the read says so") func loadsNothingOffline() async throws {
        let rig = try BatchRig()
        #expect(await rig.client.loadBoard("m") == false)
        #expect(rig.client.board("m") == nil)
    }

    @Test("the board and board-status pushes land on the board held; a burst lands once, as its newest") func pushes() async throws {
        let rig = try BatchRig()
        rig.client.changeBoard("m") { $0.status = status("first") }
        #expect(rig.client.board("m")?.status?.line == "first")
        await rig.clock.advance(ms: 100)
        rig.client.changeBoard("m") { $0.digests["a"] = BoardDigest(state: "one") }
        rig.client.changeBoard("m") { $0.digests["a"] = BoardDigest(state: "two") }
        rig.client.changeBoard("m") { $0.status = status("second", at: 20) }
        #expect(rig.client.board("m")?.digests["a"] == nil)
        #expect(await rig.wait { rig.clock.pendingSleeps == 1 })
        let timer = try #require(rig.client.boardTimers["m"])
        await rig.clock.advance(ms: 400)
        await timer.value
        #expect(rig.client.board("m")?.digests["a"]?.state == "two")
        #expect(rig.client.board("m")?.status?.line == "second")
    }

    @Test("a status lands at once inside the window, with the digests waiting for it") func statusAtOnce() async throws {
        let rig = try BatchRig()
        rig.client.changeBoard("m") { $0.status = status("first") }
        await rig.clock.advance(ms: 100)
        rig.client.changeBoard("m") { $0.digests["a"] = BoardDigest(state: "one") }
        #expect(rig.client.board("m")?.digests["a"] == nil)
        rig.client.changeBoard("m", now: true) { $0.status = status("second", at: 20) }
        #expect(rig.client.board("m")?.status?.line == "second")
        #expect(rig.client.board("m")?.digests["a"]?.state == "one")
        #expect(rig.client.boardPending["m"] == nil)
    }

    @Test("the pushes decode off the wire and reach the board") func pushesOffTheWire() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        fake.deliver(json(ServerPush.boardStatus(BoardStatusPush(masterId: "m", status: status("Round 2 is in.")))))
        #expect(await rig.wait { rig.client.board("m")?.status?.line == "Round 2 is in." })
        fake.deliver(json(ServerPush.batchDelta(BatchDeltaPush(state: delta(from: 0, lines: ["one"])))))
        #expect(await rig.wait { rig.client.batchState("m")?.steps.first?.log == ["one"] })
    }

    @Test("a delta that starts past the log held asks batch.get for the whole state, once however many follow") func deltaGap() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        rig.client.applyBatchDelta(delta(from: 0, lines: ["one"]))
        #expect(rig.client.batchState("m")?.steps.first?.log == ["one"])
        await rig.clock.advance(ms: 600)
        rig.client.applyBatchDelta(delta(from: 9, lines: ["ten"]))
        rig.client.applyBatchDelta(delta(from: 10, lines: ["eleven"]))
        let sent = try #require(await rig.request(fake, "batch.get"))
        #expect(fake.sentRequests.filter { $0.method == "batch.get" }.count == 1)
        fake.answer(id: sent.id, result: json(batchState("whole")))
        #expect(await rig.wait { rig.client.batchState("m")?.rules.summary == "whole" })
    }

    @Test("Clear on a raised item sends batch.clearNeed and keeps the host's answer; a read key is refused before the wire") func clearsANeed() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let clear = Task { try await rig.client.clearNeed("m", id: "n1") }
        let sent = try #require(await rig.request(fake, "batch.clearNeed"))
        #expect(sent.params == .object(["masterId": .string("m"), "id": .string("n1")]))
        fake.answer(id: sent.id, result: json(batchState("cleared")))
        try await clear.value
        #expect(rig.client.batchState("m")?.rules.summary == "cleared")
        let read = try BatchRig(caps: [.read])
        await #expect(throws: ActionError.blocked(.readOnly)) { try await read.client.clearNeed("m", id: "n1") }
    }

    @Test("Clear on threads names each at the status he saw, and the way back says undo; a key that cannot approve is refused before the wire") func clearsThreads() async throws {
        let rig = try BatchRig(caps: [.read, .operate, .approve])
        let fake = await rig.open(caps: ["read", "operate", "approve"])
        let needs = [NeedPress(sessionId: "a", own: .waiting), NeedPress(sessionId: "b", own: .error)]
        let clear = Task { try await rig.client.clearNeeds(needs) }
        let sent = try #require(await rig.request(fake, "session.clearNeed"))
        #expect(sent.params == .object(["items": .array([
            .object(["sessionId": .string("a"), "own": .string("waiting")]),
            .object(["sessionId": .string("b"), "own": .string("error")])
        ])]))
        fake.answer(id: sent.id, result: "null")
        try await clear.value
        let read = try BatchRig()
        await #expect(throws: ActionError.self) { try await read.client.clearNeeds(needs, undo: true) }
        // Nothing to clear asks nothing.
        try await read.client.clearNeeds([])
    }

    @Test("a master's plan is read again when the host says it moved, once however many pushes land, and never for one not read yet") func planMoves() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let plan = { (seq: Int) in RunPlanAnswer(plan: .init(seq: seq, rounds: [], threads: []), view: nil, shown: "s\(seq)") }
        let moved = { (seq: Int) in json(ServerPush.runPlan(RunPlanPush(masterId: "m", rev: seq, seq: seq, state: .running, toApprove: 0))) }
        fake.deliver(moved(1))
        let first = Task { await rig.client.loadPlan("m") }
        fake.answer(id: try #require(await rig.request(fake, "runPlan.get")).id, result: json(plan(1)))
        await first.value
        #expect(rig.client.pages(of: "m").plan?.plan?.seq == 1)
        #expect(fake.sentRequests.filter { $0.method == "runPlan.get" }.count == 1)
        // The plan he holds, said again: nothing is asked.
        fake.deliver(moved(1))
        fake.deliver(moved(2))
        #expect(await rig.wait { fake.sentRequests.filter { $0.method == "runPlan.get" }.count == 2 })
        fake.answer(id: fake.sentRequests.last { $0.method == "runPlan.get" }!.id, result: json(plan(2)))
        #expect(await rig.wait { rig.client.pages(of: "m").plan?.plan?.seq == 2 })
        // A refusal keeps the plan as last read.
        let last = Task { await rig.client.loadPlan("m") }
        #expect(await rig.wait { fake.sentRequests.filter { $0.method == "runPlan.get" }.count == 3 })
        fake.refuse(id: fake.sentRequests.last { $0.method == "runPlan.get" }!.id, error: "no")
        await last.value
        #expect(rig.client.pages(of: "m").plan?.plan?.seq == 2)
        #expect(!rig.client.pages(of: "m").failed)
    }

    @Test("a timeline page is asked with its cursor") func timelinePage() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let read = Task { try await rig.client.timeline("m", before: 500) }
        let sent = try #require(await rig.request(fake, "batch.timeline"))
        #expect(sent.params == .object(["masterId": .string("m"), "before": .number(500)]))
        fake.answer(id: sent.id, result: #"{"entries":[{"kind":"status","at":400,"text":"Round 1."}],"before":null}"#)
        let page = try await read.value
        #expect(page.entries.map(\.at) == [400])
        #expect(page.before == nil)
    }

    @Test("the timeline's first read pages back while too few lines show; the list's end reads one more") func timelineReader() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let reader = BoardTimelineReader()
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let head = try #require(await rig.request(fake, "batch.timeline"))
        #expect(head.params == .object(["masterId": .string("m")]))
        // A page of nothing the timeline draws (threads starting), with more behind it.
        fake.answer(id: head.id, result: #"{"entries":[{"kind":"started","at":900,"sessionId":"a","title":"A"}],"before":900}"#)
        #expect(await rig.wait { fake.sentRequests.filter { $0.method == "batch.timeline" }.count == 2 })
        let older = fake.sentRequests.filter { $0.method == "batch.timeline" }[1]
        #expect(older.params == .object(["masterId": .string("m"), "before": .number(900)]))
        fake.answer(id: older.id, result: #"{"entries":[{"kind":"status","at":800,"text":"Round 1."}],"before":null}"#)
        await first.value
        #expect(reader.pages.entries.map(\.at) == [900, 800])
        #expect(!reader.pages.hasOlder)
        #expect(!reader.failed)
        // At the start of the timeline the list's end asks nothing.
        await reader.older(rig.client, masterId: "m")
        #expect(fake.sentRequests.filter { $0.method == "batch.timeline" }.count == 2)
    }

    @Test("an older page that fails is not asked again until he retries; a head read asked for mid-read runs after it") func timelineReaderRetry() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let reader = BoardTimelineReader()
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let head = try #require(await rig.request(fake, "batch.timeline"))
        // Enough lines to end the first fill, with more behind them.
        let entries = (0..<BoardTimeline.fill).map { #"{"kind":"status","at":\#(900 - $0),"text":"s\#($0)"}"# }.joined(separator: ",")
        // A second head read asked for while the first is out runs once it ends.
        await reader.refresh(rig.client, masterId: "m")
        fake.answer(id: head.id, result: #"{"entries":[\#(entries)],"before":800}"#)
        #expect(await rig.wait { fake.sentRequests.filter { $0.method == "batch.timeline" }.count == 2 })
        fake.answer(id: fake.sentRequests.filter { $0.method == "batch.timeline" }[1].id, result: #"{"entries":[],"before":800}"#)
        await first.value
        #expect(!reader.busy)
        let older = Task { await reader.older(rig.client, masterId: "m") }
        #expect(await rig.wait { fake.sentRequests.filter { $0.method == "batch.timeline" }.count == 3 })
        fake.refuse(id: fake.sentRequests.filter { $0.method == "batch.timeline" }[2].id, error: "busy")
        await older.value
        #expect(reader.olderFailed)
        #expect(reader.pages.before == 800)
        // The foot coming on screen again asks nothing; his Retry does.
        await reader.older(rig.client, masterId: "m")
        #expect(fake.sentRequests.filter { $0.method == "batch.timeline" }.count == 3)
        let retry = Task { await reader.older(rig.client, masterId: "m", retry: true) }
        #expect(await rig.wait { fake.sentRequests.filter { $0.method == "batch.timeline" }.count == 4 })
        fake.answer(id: fake.sentRequests.filter { $0.method == "batch.timeline" }[3].id, result: #"{"entries":[{"kind":"status","at":100,"text":"first"}],"before":null}"#)
        await retry.value
        #expect(!reader.olderFailed)
        #expect(!reader.pages.hasOlder)
    }

    @Test("his hidden messages fill no page: Older reads on past a page of them, counting one way though he shows them again while it is out") func timelineHiddenMessages() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let reader = BoardTimelineReader()
        reader.messages = false
        func asked() -> [(id: String, method: String, params: JSONValue)] { fake.sentRequests.filter { $0.method == "batch.timeline" } }
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let head = try #require(await rig.request(fake, "batch.timeline"))
        let entries = (0..<BoardTimeline.fill).map { #"{"kind":"status","at":\#(900 - $0),"text":"s\#($0)"}"# }.joined(separator: ",")
        fake.answer(id: head.id, result: #"{"entries":[\#(entries)],"before":800}"#)
        await first.value
        let older = Task { await reader.older(rig.client, masterId: "m") }
        #expect(await rig.wait { asked().count == 2 })
        // He shows his messages again while the page is out; the page that lands is ten of them.
        reader.messages = true
        let his = (0..<BoardTimeline.earlierLines).map { #"{"kind":"message","at":\#(700 - $0),"text":"Note \#($0).","seq":\#($0 + 1)}"# }.joined(separator: ",")
        fake.answer(id: asked()[1].id, result: #"{"entries":[\#(his)],"before":600}"#)
        // The read counts as it began, with his messages hidden: the page added no line, so it reads on.
        #expect(await rig.wait { asked().count == 3 })
        fake.answer(id: asked()[2].id, result: #"{"entries":[{"kind":"status","at":500,"text":"old"}],"before":null}"#)
        await older.value
        #expect(!reader.pages.hasOlder)
        #expect(reader.pages.entries.last?.at == 500)
    }

    @Test("Summarize: the press is busy until the host takes the order, the host's word is held from each page, and the read that moves the edge says it landed") func summarizeLands() async throws {
        // The host takes the order from his own key alone: one that may operate and approve.
        let rig = try BatchRig(caps: [.read, .operate, .approve])
        let fake = await rig.open(caps: ["read", "operate", "approve"])
        let reader = BoardTimelineReader()
        // The read after the host's wait is not this case's: it sleeps until the landing drops it.
        reader.askWait = { _ in try? await Task.sleep(for: .seconds(600)) }
        func asked() -> [(id: String, method: String, params: JSONValue)] { fake.sentRequests.filter { $0.method == "batch.timeline" } }
        #expect(reader.summary == nil)
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let head = try #require(await rig.request(fake, "batch.timeline"))
        fake.answer(id: head.id, result: #"{"entries":[{"kind":"status","at":900,"text":"s"}],"before":null,"summary":{"through":100}}"#)
        await first.value
        #expect(reader.summary == FeedSummary(through: 100))
        let press = Task { try await reader.summarize(rig.client, masterId: "m") }
        let order = try #require(await rig.request(fake, "batch.summarize"))
        #expect(order.params == .object(["masterId": .string("m")]))
        #expect(reader.ordering)
        // A second press while the order goes out asks nothing more.
        #expect(try await reader.summarize(rig.client, masterId: "m") == nil)
        #expect(fake.sentRequests.filter { $0.method == "batch.summarize" }.count == 1)
        fake.answer(id: order.id, result: #"{"through":100,"asking":{"at":1000,"until":181000}}"#)
        #expect(await rig.wait { !reader.ordering && reader.summary?.asking == .init(at: 1000, until: 181_000) })
        // An answer from an older host's page says nothing of it: the word stands.
        let plain = Task { await reader.refresh(rig.client, masterId: "m") }
        #expect(await rig.wait { asked().count == 2 })
        fake.answer(id: asked()[1].id, result: #"{"entries":[],"before":null}"#)
        await plain.value
        #expect(reader.summary?.asking != nil)
        // The master's summary lands: the next read says what it archived, and the press hears so.
        let again = Task { await reader.refresh(rig.client, masterId: "m") }
        #expect(await rig.wait { asked().count == 3 })
        fake.answer(id: asked()[2].id, result: #"{"entries":[{"kind":"status","at":950,"text":"All of it, in one.","summary":{"through":900,"count":3}}],"before":null,"summary":{"through":900}}"#)
        await again.value
        #expect(try await press.value == true)
        #expect(reader.summary == FeedSummary(through: 900))
        #expect(reader.pages.entries.first?.summary == .init(through: 900, count: 3))
    }

    @Test("Summarize: a reply lost after the order left is not confirmed, and the press holds: a second one sends nothing") func summarizeLost() async throws {
        let rig = try BatchRig(caps: [.read, .operate, .approve])
        let fake = await rig.open(caps: ["read", "operate", "approve"])
        let reader = BoardTimelineReader()
        let press = Task { try await reader.summarize(rig.client, masterId: "m") }
        _ = try #require(await rig.request(fake, "batch.summarize"))
        fake.drop()
        await #expect(throws: Unconfirmed()) { try await press.value }
        #expect(!reader.ordering)
        #expect(reader.unconfirmed)
        // Held until the host's next word on Summarize (a timeline read): no second order.
        #expect(try await reader.summarize(rig.client, masterId: "m") == nil)
        #expect(fake.sentRequests.filter { $0.method == "batch.summarize" }.count == 1)
    }

    @Test("Summarize: a landing read while the order is still out is the press's own, and it hears that it landed") func summarizeLandsFirst() async throws {
        let rig = try BatchRig(caps: [.read, .operate, .approve])
        let fake = await rig.open(caps: ["read", "operate", "approve"])
        let reader = BoardTimelineReader()
        func asked() -> [(id: String, method: String, params: JSONValue)] { fake.sentRequests.filter { $0.method == "batch.timeline" } }
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let head = try #require(await rig.request(fake, "batch.timeline"))
        fake.answer(id: head.id, result: #"{"entries":[{"kind":"status","at":900,"text":"s"}],"before":null,"summary":{"through":100}}"#)
        await first.value
        let press = Task { try await reader.summarize(rig.client, masterId: "m") }
        let order = try #require(await rig.request(fake, "batch.summarize"))
        // The master was quick: the timeline says the landing before the order's own answer arrives.
        let landing = Task { await reader.refresh(rig.client, masterId: "m") }
        #expect(await rig.wait { asked().count == 2 })
        fake.answer(id: asked()[1].id, result: #"{"entries":[{"kind":"status","at":950,"text":"All of it, in one.","summary":{"through":900,"count":3}}],"before":null,"summary":{"through":900}}"#)
        await landing.value
        #expect(reader.summary == FeedSummary(through: 900))
        fake.answer(id: order.id, result: #"{"through":900}"#)
        #expect(try await press.value == true)
        #expect(!reader.ordering)
    }

    @Test("Summarize: an edge that arrives on an older page, without the summary's own update, has the newest page read again, once") func summarizeChasesItsRow() async throws {
        let rig = try BatchRig(caps: [.read, .operate, .approve])
        let fake = await rig.open(caps: ["read", "operate", "approve"])
        let reader = BoardTimelineReader()
        func asked() -> [(id: String, method: String, params: JSONValue)] { fake.sentRequests.filter { $0.method == "batch.timeline" } }
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let head = try #require(await rig.request(fake, "batch.timeline"))
        let entries = (0..<BoardTimeline.fill).map { #"{"kind":"status","at":\#(900 - $0),"text":"s\#($0)"}"# }.joined(separator: ",")
        fake.answer(id: head.id, result: #"{"entries":[\#(entries)],"before":800,"summary":{"through":100}}"#)
        await first.value
        #expect(asked().count == 1)
        // He asks for older pages; the summary lands meanwhile, and the older page's answer says its edge.
        let older = Task { await reader.older(rig.client, masterId: "m") }
        #expect(await rig.wait { asked().count == 2 })
        fake.answer(id: asked()[1].id, result: #"{"entries":[{"kind":"status","at":700,"text":"old"}],"before":null,"summary":{"through":900}}"#)
        // Nothing held is later than that edge: the newest page is read again for the summary's own update.
        #expect(await rig.wait { asked().count == 3 })
        #expect(asked()[2].params == .object(["masterId": .string("m")]))
        fake.answer(id: asked()[2].id, result: #"{"entries":[{"kind":"status","at":950,"text":"All of it, in one.","summary":{"through":900,"count":21}}],"before":880,"summary":{"through":900}}"#)
        await older.value
        #expect(reader.pages.entries.first?.at == 950)
        #expect(!BoardTimeline.lacksSummary(reader.pages, through: 900))
        // Once an edge: a read that says the same edge again asks nothing more.
        let same = Task { await reader.refresh(rig.client, masterId: "m") }
        #expect(await rig.wait { asked().count == 4 })
        fake.answer(id: asked()[3].id, result: #"{"entries":[],"before":880,"summary":{"through":900}}"#)
        await same.value
        #expect(asked().count == 4)
    }

    @Test("Summarize: a refusal is thrown and changes nothing; a master that wrote nothing is read again after the host's wait, and the press hears that nothing was archived") func summarizeRefusedAndLate() async throws {
        // The host takes the order from his own key alone: one that may operate and approve.
        let rig = try BatchRig(caps: [.read, .operate, .approve])
        let fake = await rig.open(caps: ["read", "operate", "approve"])
        let reader = BoardTimelineReader()
        final class Waits { var ms: [Int] = [] }
        let waits = Waits()
        reader.askWait = { waits.ms.append($0) }
        func asked() -> [(id: String, method: String, params: JSONValue)] { fake.sentRequests.filter { $0.method == "batch.timeline" } }
        func orders() -> [(id: String, method: String, params: JSONValue)] { fake.sentRequests.filter { $0.method == "batch.summarize" } }
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let head = try #require(await rig.request(fake, "batch.timeline"))
        fake.answer(id: head.id, result: #"{"entries":[{"kind":"status","at":900,"text":"s"}],"before":null,"summary":{"through":100}}"#)
        await first.value
        // The host says no, in his words.
        let refused = Task { try await reader.summarize(rig.client, masterId: "m") }
        #expect(await rig.wait { orders().count == 1 })
        fake.refuse(id: orders()[0].id, error: "The master is paused. Resume it, then summarize.")
        await #expect(throws: (any Error).self) { try await refused.value }
        #expect(!reader.ordering)
        #expect(reader.summary == FeedSummary(through: 100))
        #expect(waits.ms.isEmpty)
        // The order taken, its wait already over on this clock: the newest page is read again after the slack.
        let press = Task { try await reader.summarize(rig.client, masterId: "m") }
        #expect(await rig.wait { orders().count == 2 })
        fake.answer(id: orders()[1].id, result: #"{"through":100,"asking":{"at":1000,"until":61000}}"#)
        #expect(await rig.wait { asked().count == 2 })
        #expect(waits.ms == [SummaryHold.askSlackMs])
        // The host's clock is behind this one: it says asked still, and the next read is set further apart.
        fake.answer(id: asked()[1].id, result: #"{"entries":[],"before":null,"summary":{"through":100,"asking":{"at":1000,"until":61000}}}"#)
        #expect(await rig.wait { asked().count == 3 })
        #expect(waits.ms == [SummaryHold.askSlackMs, SummaryHold.askAgainMs])
        // Its wait over with no summary written: nothing was archived.
        fake.answer(id: asked()[2].id, result: #"{"entries":[],"before":null,"summary":{"through":100}}"#)
        #expect(try await press.value == false)
        #expect(reader.summary == FeedSummary(through: 100))
        #expect(await rig.wait { asked().count == 3 })
        // A key that may only read, and one that operates but may not approve, ask the host nothing: it would
        // refuse either every time.
        let read = try BatchRig(caps: [.read])
        let quiet = await read.open(caps: ["read"])
        #expect(read.client.summarizeBlock == .readOnly)
        await #expect(throws: ActionError.blocked(.readOnly)) { try await BoardTimelineReader().summarize(read.client, masterId: "m") }
        #expect(quiet.sentRequests.filter { $0.method == "batch.summarize" }.isEmpty)
        let operate = try BatchRig(caps: [.read, .operate])
        let still = await operate.open()
        #expect(operate.client.summarizeBlock == .noApprove)
        await #expect(throws: ActionError.blocked(.noApprove)) { try await BoardTimelineReader().summarize(operate.client, masterId: "m") }
        #expect(still.sentRequests.filter { $0.method == "batch.summarize" }.isEmpty)
        #expect(rig.client.summarizeBlock == nil)
    }

    @Test("a head read asked for while an older page is out runs when the page lands") func timelineHeadDuringOlder() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let reader = BoardTimelineReader()
        func asked() -> [(id: String, method: String, params: JSONValue)] { fake.sentRequests.filter { $0.method == "batch.timeline" } }
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let head = try #require(await rig.request(fake, "batch.timeline"))
        let entries = (0..<BoardTimeline.fill).map { #"{"kind":"status","at":\#(900 - $0),"text":"s\#($0)"}"# }.joined(separator: ",")
        fake.answer(id: head.id, result: #"{"entries":[\#(entries)],"before":800}"#)
        await first.value
        let older = Task { await reader.older(rig.client, masterId: "m") }
        #expect(await rig.wait { asked().count == 2 })
        // The batch moved while the older page is out.
        await reader.refresh(rig.client, masterId: "m")
        #expect(asked().count == 2)
        fake.answer(id: asked()[1].id, result: #"{"entries":[{"kind":"status","at":700,"text":"older"}],"before":null}"#)
        #expect(await rig.wait { asked().count == 3 })
        #expect(asked()[2].params == .object(["masterId": .string("m")]))
        // The head page again: one new landing over an entry already held.
        fake.answer(id: asked()[2].id, result: #"{"entries":[{"kind":"landed","at":950,"sessionId":"a","title":"A"},{"kind":"status","at":900,"text":"s0"}],"before":880}"#)
        await older.value
        #expect(reader.pages.entries.first?.at == 950)
        #expect(reader.pages.entries.last?.at == 700)
        #expect(!reader.pages.hasOlder)
        #expect(!reader.busy)
    }

    @Test("a first read that fails says so; one that fails after an answer keeps what is held") func timelineReaderFailure() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let reader = BoardTimelineReader()
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let sent = try #require(await rig.request(fake, "batch.timeline"))
        fake.refuse(id: sent.id, error: "unknown master")
        await first.value
        #expect(reader.failed)
        #expect(!reader.pages.read)
        #expect(reader.confirmedThrough == 0)
    }

    @Test("a read reaches back to what the host says he has seen, past a full first page") func timelineReaderReachesSeen() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let reader = BoardTimelineReader()
        func asked() -> [(id: String, method: String, params: JSONValue)] { fake.sentRequests.filter { $0.method == "batch.timeline" } }
        // The head shows the master's update of 900 as the read is asked.
        rig.client.changeBoard("m") { $0.status = MasterStatus(line: "Reads work; writes are next.", at: 900, movedAt: nil, stale: false) }
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let head = try #require(await rig.request(fake, "batch.timeline"))
        // A page that fills the first read, all of it newer than his mark at 500.
        let entries = (0..<BoardTimeline.fill).map { #"{"kind":"status","at":\#(900 - $0),"text":"s\#($0)"}"# }.joined(separator: ",")
        fake.answer(id: head.id, result: #"{"entries":[\#(entries)],"before":881,"seen":{"at":500,"lookedAt":500}}"#)
        #expect(await rig.wait { asked().count == 2 })
        #expect(asked()[1].params == .object(["masterId": .string("m"), "before": .number(881)]))
        fake.answer(id: asked()[1].id, result: #"{"entries":[{"kind":"status","at":600,"text":"still new"}],"before":600}"#)
        #expect(await rig.wait { asked().count == 3 })
        fake.answer(id: asked()[2].id, result: #"{"entries":[{"kind":"status","at":450,"text":"seen"}],"before":450}"#)
        await first.value
        // The mark is reached: no page further back is asked, though older ones remain.
        #expect(asked().count == 3)
        #expect(reader.pages.hasOlder)
        #expect(reader.reaches(500))
        #expect(!reader.reaches(400))
        #expect(rig.client.board("m")?.seen?.at == 500)
        // The head's update as the read was asked is confirmed once its answer is in.
        #expect(reader.confirmedThrough == 900)
    }

    @Test("a read reaches back to the mark the board draws from, when it is older than the host's") func timelineReaderReachesDrawn() async throws {
        let rig = try BatchRig()
        let fake = await rig.open()
        let reader = BoardTimelineReader()
        func asked() -> [(id: String, method: String, params: JSONValue)] { fake.sentRequests.filter { $0.method == "batch.timeline" } }
        reader.drawFrom(700)
        let first = Task { await reader.refresh(rig.client, masterId: "m") }
        let head = try #require(await rig.request(fake, "batch.timeline"))
        let entries = (0..<BoardTimeline.fill).map { #"{"kind":"status","at":\#(900 - $0),"text":"s\#($0)"}"# }.joined(separator: ",")
        fake.answer(id: head.id, result: #"{"entries":[\#(entries)],"before":881,"seen":{"at":850,"lookedAt":850}}"#)
        #expect(await rig.wait { asked().count == 2 })
        fake.answer(id: asked()[1].id, result: #"{"entries":[{"kind":"status","at":690,"text":"drawn"}],"before":690}"#)
        await first.value
        #expect(asked().count == 2)
        #expect(reader.reaches(700))
        #expect(reader.confirmedThrough == 0)
    }
}
