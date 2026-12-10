import Foundation
import Testing
@testable import TempCodeClient

@Suite struct PerfHarnessSignpostsTests {
    struct Failed: Error {}

    @Test func `an interval answers its body's value`() {
        #expect(Signposts.thread.interval(Signposts.Name.open) { 42 } == 42)
    }

    @Test func `an interval passes its body's error on`() {
        #expect(throws: Failed.self) { try Signposts.nav.interval(Signposts.Name.push) { throw Failed() } }
    }
}

@MainActor
@Suite struct PerfCounterNamesTests {
    @Test func `the navigation, board and dock counters report by their names`() {
        let start = PerfCounters.snapshot()
        PerfCounters.bump(.boardRowBody, by: 3)
        PerfCounters.bump(.dockInsetChanges)
        let delta = PerfCounters.delta(from: start, to: PerfCounters.snapshot())
        #expect(delta["boardRowBody"] == 3)
        #expect(delta["dockInsetChanges"] == 1)
        for name in ["rootViewBody", "homeViewBody", "workspaceBody", "posedBody", "pagerBody", "masterViewBody", "boardHeadBody"] {
            #expect(delta[name] == 0)
        }
    }

    @Test func `an event reaches the recorder's ear`() {
        final class Ear { var heard: [PerfEvent] = [] }
        let ear = Ear()
        PerfCounters.onEvent = { ear.heard.append($0) }
        defer { PerfCounters.onEvent = nil }
        PerfCounters.mark(.key)
        PerfCounters.mark(.batch)
        #expect(ear.heard.count == 2)
    }
}
