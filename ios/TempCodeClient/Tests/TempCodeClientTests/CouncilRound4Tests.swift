import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// At the accessibility sizes a finding's file and line sit above its summary.
@Suite struct FindingLayoutTests {
    @Test func `stacked at accessibility sizes, beside the summary otherwise`() {
        #expect(ReviewText.findingLayout(accessibilityText: true) == .stacked)
        #expect(ReviewText.findingLayout(accessibilityText: false) == .inline)
    }
}

/// A board row's effort takes the composer's word.
@Suite struct BoardEffortWordTests {
    @Test func `low reads Low, as the composer says it`() {
        #expect(Reasoning(rawValue: "low").title == "Low")
        #expect(Reasoning(rawValue: "xhigh").title == "Extra high")
    }

    @Test func `persistent is a known effort, read Persistent, and no step of the free ladder`() {
        #expect(Reasoning(rawValue: "persistent") == .persistent)
        #expect(Reasoning.persistent.rawValue == "persistent")
        #expect(Reasoning.persistent.title == "Persistent")
        #expect(!PlanBuild.allLevels.contains(.persistent))
        #expect(PlanBuild.allLevels.last == .ultra)
    }
}

/// A read key's review card leaves Merge anyway's place empty; the composer says who can, once.
@Suite struct ReviewReadKeyTests {
    @Test func `a read key is a key limit, a dropped link is not`() {
        #expect(ActionBlock.readOnly.isKeyLimit)
        #expect(!ActionBlock.reconnecting(retryAt: nil).isKeyLimit)
    }
}

/// Home's host card offers no Retry while the link is already connecting.
@Suite struct HostCardRetryTests {
    @Test func `Retry only where it can start something`() {
        #expect(!ConnectionRetry.offered(EnvironmentStatus(transport: .connecting, nextRetryAt: 5, attempts: 2)))
        #expect(!ConnectionRetry.offered(EnvironmentStatus(transport: .unauthorized)))
        #expect(ConnectionRetry.offered(EnvironmentStatus(transport: .reconnecting)))
        #expect(ConnectionRetry.offered(EnvironmentStatus(transport: .offline)))
    }
}
