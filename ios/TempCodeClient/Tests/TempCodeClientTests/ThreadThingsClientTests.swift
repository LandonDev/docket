import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// The sheet's calls over a fake socket.
@MainActor
@Suite struct ThreadThingsClientTests {
    private func rig(caps: [Capability] = [.read, .operate]) async throws -> (EnvironmentClient, FakeWebSocket) {
        let sockets = FakeSocketFactory()
        let keys = InMemoryKeyStore()
        try keys.set("tc_K1.secret", for: "env_test")
        let environment = PairedEnvironment(id: "env_test", name: "box", origin: URL(string: "https://box.example")!, caps: caps, keyId: "K1", keyName: "iphone", addedAt: 0)
        let api = RemoteAPI { request in
            (Data(#"{"ticket":"t","expiresIn":30}"#.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        let client = EnvironmentClient(environment: environment, keys: keys, cache: try SessionCache.inMemory(), api: api, connect: sockets.factory, clock: ManualClock(random: [0]))
        await client.start()
        let fake = await sockets.socket(0)
        fake.hello(caps: caps.map(\.rawValue))
        try #require(await eventually { client.status.transport == .open })
        return (client, fake)
    }

    private func request(_ fake: FakeWebSocket, _ method: String) async throws -> (id: String, method: String, params: JSONValue) {
        try #require(await eventually { fake.sentRequests.contains { $0.method == method } })
        return fake.sentRequests.last { $0.method == method }!
    }

    @Test func `a host with no running book answers nothing, and any other failure is thrown`() async throws {
        let (client, fake) = try await rig()
        let old = Task { try await client.running("s1") }
        fake.refuse(id: try await request(fake, "running.get").id, error: "unknown method: running.get")
        #expect(try await old.value == nil)
        let bare = Task { try await client.review("s1") }
        fake.answer(id: try await request(fake, "reviews.view").id, result: "null")
        #expect(try await bare.value == nil)
        await client.stop()
    }

    @Test func `a Stop that did not stop throws the host's reason`() async throws {
        let (client, fake) = try await rig()
        let stopping = Task { try await client.stop(.thing("p1"), in: "s1") }
        let sent = try await request(fake, "running.stop")
        fake.answer(id: sent.id, result: #"{"stopped":false,"why":"It is another thread's"}"#)
        await #expect(throws: ActionError.refused(message: "It is another thread's", forbidden: false)) { try await stopping.value }
        let task = Task { try await client.stop(.task("k1"), in: "s1") }
        let old = try await request(fake, "session.stopTask")
        #expect(withoutOrderId(old.params) == .object(["sessionId": .string("s1"), "taskId": .string("k1")]))
        fake.answer(id: old.id, result: "null")
        try await task.value
        await client.stop()
    }

    @Test func `a key that only reads sends no Stop and no Compact`() async throws {
        let (client, fake) = try await rig(caps: [.read])
        await #expect(throws: ActionError.blocked(.readOnly)) { try await client.stop(.thing("p1"), in: "s1") }
        await #expect(throws: ActionError.blocked(.readOnly)) { try await client.compact("s1") }
        #expect(!fake.sentRequests.contains { $0.method == "running.stop" || $0.method == "session.compact" })
        await client.stop()
    }
}
