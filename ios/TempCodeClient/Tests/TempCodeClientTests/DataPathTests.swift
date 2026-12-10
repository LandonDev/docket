import Foundation
import Observation
import Synchronization
import Testing
import TempCodeContract
@testable import TempCodeClient

// The data path's bookkeeping (docs/agents/ios-client.md "The data path"):
// the store's child index and scoped projections, the closed threads kept
// warm, and the cache writer's drain for one thread.

/// A client that is never started: threads are opened and metas adopted by hand.
@MainActor
private func idleClient() throws -> EnvironmentClient {
    let keys = InMemoryKeyStore()
    try keys.set("tc_K1.secret", for: "env_test")
    let environment = PairedEnvironment(id: "env_test", name: "box", origin: URL(string: "https://box.example")!, caps: [.read], keyId: "K1", keyName: "iphone", addedAt: 0)
    let api = RemoteAPI { request in
        (Data(#"{"ticket":"t","expiresIn":30}"#.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
    }
    return EnvironmentClient(environment: environment, keys: keys, cache: try SessionCache.inMemory(), api: api, connect: FakeSocketFactory().factory, clock: ManualClock(random: [0]))
}

/// True when a reader that ran `read` was told of a change `change` made.
@MainActor
private func hears(_ read: () -> Void, when change: () -> Void) -> Bool {
    let told = Mutex(false)
    withObservationTracking(read) { told.withLock { $0 = true } }
    change()
    return told.withLock { $0 }
}

@MainActor
private final class Runs {
    var count = 0
}

@MainActor
@Suite struct DataPathTests {
    @Test func `the store keeps each parent's children through puts, moves, removals and a replace`() {
        let store = SessionStore()
        store.put(meta("a"))
        store.put(meta("b", parentId: "a"))
        store.put(meta("c", parentId: "b"))
        store.refresh()
        #expect(store.children(of: "a").map(\.id) == ["b"])
        #expect(Set(store.descendants(of: "a").map(\.id)) == ["b", "c"])
        #expect(store.isUnder(meta("c", parentId: "b"), "a"))
        #expect(!store.isUnder(meta("a"), "c"))

        store.put(meta("c", parentId: "a"))
        store.refresh()
        #expect(Set(store.children(of: "a").map(\.id)) == ["b", "c"])
        #expect(store.childrenByParent["b"] == nil)

        store.remove(["b"])
        #expect(store.children(of: "a").map(\.id) == ["c"])

        store.replace([meta("x"), meta("y", parentId: "x")])
        #expect(store.children(of: "a").isEmpty)
        #expect(store.children(of: "x").map(\.id) == ["y"])
    }

    @Test func `a projection runs again only for a meta that touches it, as it was or as it is`() {
        let store = SessionStore()
        let runs = Runs()
        let children = store.project(touches: { meta, _ in meta.parentId == "a" }) { store -> Int in
            runs.count += 1
            return store.children(of: "a").count
        }
        #expect(runs.count == 1)
        store.put(meta("z"))
        store.refresh()
        #expect(runs.count == 1)
        store.put(meta("b", parentId: "a"))
        store.refresh()
        #expect(runs.count == 2)
        #expect(children.value == 1)
        // Moved away: its old meta named the parent.
        store.put(meta("b", parentId: "z"))
        store.refresh()
        #expect(runs.count == 3)
        #expect(children.value == 0)
        // A removal is a whole change: every projection runs.
        store.remove(["z"])
        #expect(runs.count == 4)
    }

    @Test func `a projection its owner let go is pruned at the next refresh`() {
        let store = SessionStore()
        let kept = store.project { $0.sorted.count }
        _ = store.project { $0.sorted.count }
        #expect(store.projectionCount == 2)
        store.refresh()
        #expect(store.projectionCount == 1)
        _ = kept
    }

    @Test func `the agents control hears its answer turn, never a child's activity`() throws {
        let client = try idleClient()
        client.adopt(meta("a"))
        #expect(!client.agentsShown(of: "a"))
        #expect(hears({ _ = client.agentsShown(of: "a") }, when: { client.adopt(meta("b", parentId: "a")) }))
        #expect(client.agentsShown(of: "a"))
        #expect(!hears({ _ = client.agentsShown(of: "a") }, when: { client.adopt(meta("b", parentId: "a", status: .running, updatedAt: 2)) }))
        #expect(hears({ _ = client.agentsShown(of: "a") }, when: { client.adopt(meta("b", parentId: "a", archived: true, updatedAt: 3)) }))
        #expect(!client.agentsShown(of: "a"))
    }

    @Test func `a forgotten thread's projections are let go, and their readers told once`() throws {
        let client = try idleClient()
        client.adopt(meta("a"))
        client.adopt(meta("b", parentId: "a"))
        _ = client.agentsShown(of: "a")
        _ = client.children(of: "a")
        let held = client.store.projectionCount
        #expect(hears({ _ = client.agentsShown(of: "a") }, when: { client.forget(["a"]) }))
        client.store.refresh()
        #expect(client.store.projectionCount == held - 2)
    }

    @Test func `the newest eight closed threads stay warm, and a reopen takes its place back`() async throws {
        let client = try idleClient()
        for n in 0..<10 {
            await client.openThread("t\(n)")
            client.closeThread("t\(n)")
        }
        #expect(client.closedHeld == (2..<10).map { "t\($0)" })
        #expect(client.threads["t0"] == nil)
        #expect(client.threads["t1"] == nil)
        #expect(client.threads["t9"] != nil)
        await client.openThread("t5")
        #expect(!client.closedHeld.contains("t5"))
        client.forget(["t9"])
        #expect(!client.closedHeld.contains("t9"))
    }

    @Test func `a memory warning drops every closed thread and keeps the open ones`() async throws {
        let client = try idleClient()
        await client.openThread("open")
        await client.openThread("closed")
        client.closeThread("closed")
        client.purgeClosedThreads()
        #expect(client.closedHeld.isEmpty)
        #expect(client.threads["closed"] == nil)
        #expect(client.threads["open"] != nil)
    }

    @Test func `a thread let go while a screen still holds it reads on, and its reopen takes the same model back`() async throws {
        let client = try idleClient()
        await client.openThread("covered")
        client.closeThread("covered")
        let held = try #require(client.thread("covered"))
        client.purgeClosedThreads()
        #expect(client.threads.keys.isEmpty)
        #expect(client.thread("covered") === held)
        await client.openThread("covered")
        #expect(client.threads.keys == ["covered"])
        #expect(client.thread("covered") === held)
    }

    @Test func `a revived thread's click catches up to the meta it missed while let go`() async throws {
        let client = try idleClient()
        await client.openThread("a")
        client.threads["a"]?.beginSend(status: .idle, at: 100)
        client.closeThread("a")
        let held = try #require(client.thread("a"))
        client.purgeClosedThreads()
        _ = client.store.put(meta("a", status: .stopped))
        #expect(held.value.sending)
        await client.openThread("a")
        #expect(client.thread("a") === held && !held.value.sending)
    }

    @Test func `forgetting a thread with no notes or looks tells no reader of either`() throws {
        let client = try idleClient()
        client.adopt(meta("a"))
        #expect(!hears({ _ = client.notes }, when: { client.forget(["a"]) }))
        client.adopt(meta("b"))
        #expect(!hears({ _ = client.looks }, when: { client.forget(["b"]) }))
    }

    @Test func `a drain for one thread waits for its own writes and the whole ones, never another thread's`() async throws {
        let writer = CacheWriter(cache: try SessionCache.inMemory())
        let gateA = AsyncStream<Void>.makeStream()
        writer.write(touching: ["a"]) { _ in for await _ in gateA.stream { break } }
        // Queued behind "a" but for another thread: not waited for.
        await writer.drained(for: "x")
        let drainedA = Mutex(false)
        let waitA = Task {
            await writer.drained(for: "a")
            drainedA.withLock { $0 = true }
        }
        try await Task.sleep(for: .milliseconds(30))
        #expect(!drainedA.withLock { $0 })
        gateA.continuation.yield()
        await waitA.value
        #expect(drainedA.withLock { $0 })

        // A write that touches every thread (a clear) holds every drain.
        let gateAll = AsyncStream<Void>.makeStream()
        writer.write(touching: nil) { _ in for await _ in gateAll.stream { break } }
        let drainedX = Mutex(false)
        let waitX = Task {
            await writer.drained(for: "x")
            drainedX.withLock { $0 = true }
        }
        try await Task.sleep(for: .milliseconds(30))
        #expect(!drainedX.withLock { $0 })
        gateAll.continuation.yield()
        await waitX.value
        #expect(drainedX.withLock { $0 })
        await writer.drained()
    }
}
