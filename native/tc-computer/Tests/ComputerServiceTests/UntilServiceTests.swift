import ComputerProtocol
@testable import ComputerService
import Foundation
import Testing

/// §7.1: a `wait` with `until` ends when its thing happens, or at `duration`.
@Suite struct UntilServiceTests {
    @Test func aTitleThatChangesEndsTheWaitMet() async throws {
        let rig = ServiceRig()
        await rig.ready()
        rig.reader().titles = ["Doc", "Doc", "Doc", "Doc — Saved"]
        let result = try #require(await rig.call("action.run", "{\(docTarget),\"action\":{\"action\":\"wait\",\"duration\":1,\"until\":\"title\"},\"tiers\":[\"process\"],\"wait\":\(quick)}").result)
        let step = try #require(result["step"])
        #expect(step["status"]?.stringValue == "ok")
        #expect(step["waited"]?["reason"]?.stringValue == "met")
        #expect(try #require(step["waited"]?["waitedMs"]?.intValue) < 1_000)
        #expect(rig.reader().looks >= 4)
    }

    @Test func aTitleThatNeverChangesWaitsTheDuration() async throws {
        let rig = ServiceRig()
        await rig.ready()
        rig.reader().titles = ["Doc"]
        let result = try #require(await rig.call("action.run", "{\(docTarget),\"action\":{\"action\":\"wait\",\"duration\":0.3,\"until\":\"title\"},\"tiers\":[\"process\"],\"wait\":\(quick)}").result)
        let step = try #require(result["step"])
        #expect(step["status"]?.stringValue == "ok")
        #expect(step["waited"]?["reason"]?.stringValue == "max")
        #expect(try #require(step["waited"]?["waitedMs"]?.intValue) >= 300)
    }
}
