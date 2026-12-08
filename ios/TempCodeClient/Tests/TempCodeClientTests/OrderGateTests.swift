import Testing
@testable import TempCodeClient

@Suite struct OrderGateTests {
    @Test("a host's hello says whether it takes orders: nothing goes to one that does not name queue.order")
    func gate() {
        #expect(OrderGate.refusal(features: ["forward", "queue.order"]) == nil)
        // 886d05b19's hello: the schema before the order mark, which dropped `order` unread.
        #expect(OrderGate.refusal(features: ["create.steps", "create.draft", "defaults.list", "rulesSync.plans", "rulesSync.review", "remote.ticket", "answer.parts", "ask", "rules.standing", "masters", "forward", "alsoSend", "forwardFiles", "queue.once"]) == OrderGate.needsUpdate)
        #expect(OrderGate.refusal(features: nil) == OrderGate.needsUpdate)
        #expect(OrderGate.refusal(features: []) == OrderGate.needsUpdate)
    }
}
