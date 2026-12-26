import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// What runs on a computer, on its page.
@Suite struct RunningListTests {
    private func thing(_ id: String, _ name: String, thread: String, root: String? = nil, title: String, kind: String = "command", state: String = "running", cpu: String = "null", memory: Int = 1_048_576, extra: String = "") -> String {
        #"{"id":"\#(id)","kind":"\#(kind)","name":"\#(name)","detail":{},"threadId":"\#(thread)","rootId":"\#(root ?? thread)","threadTitle":"\#(title)","threadState":"running","state":"\#(state)","since":0,"cpu":\#(cpu),"memory":\#(memory),"processes":1,"tail":false,"stop":true\#(extra)}"#
    }

    private func report(_ things: [String], rest: String = #""docket":[],"others":[]"#) throws -> RunningReport {
        try JSONDecoder().decode(RunningReport.self, from: Data(#"{"at":600000,"host":{"id":"h","name":"Studio","platform":"linux"},"complete":true,"things":[\#(things.joined(separator: ","))],"machine":{"cores":10,"cpu":3,"memUsed":1,"memTotal":10737418240},"sum":{"cpu":3,"memory":1,"things":1,"threads":1},\#(rest)}"#.utf8))
    }

    @Test func `a thread's line holds its subagents' things, under its own title, the heaviest thread first`() throws {
        let groups = RunningList.groups(try report([
            thing("a", "Agent", thread: "quiet", title: "Quiet", kind: "agent", memory: 52_428_800),
            thing("b", "Build", thread: "sub", root: "busy", title: "A helper", cpu: "2.5"),
            thing("c", "Tests", thread: "busy", title: "Checkout page", cpu: "1.5"),
            thing("d", "Wait", thread: "busy", title: "Checkout page")
        ]))
        #expect(groups.map(\.title) == ["Checkout page", "Quiet"])
        #expect(groups[0].cpu == 4)
        #expect(groups[0].line(now: 600_000) == "Build and 2 more")
        #expect(groups[1].line(now: 600_000) == "Agent app alone")
    }

    @Test func `a thing that ended badly says why, and costs nothing`() throws {
        let groups = RunningList.groups(try report([
            thing("a", "Vite dev server", thread: "t", title: "Shop", state: "ended", cpu: "3", memory: 5_000_000_000, extra: #","ended":{"at":480000,"how":"failed","bad":true,"reason":{"kind":"port-taken","port":5173}}"#)
        ]))
        #expect(groups[0].line(now: 600_000) == "Vite dev server ended 2m ago: port 5173 is taken")
        #expect(groups[0].memory == 0)
        #expect(groups[0].cpu == nil)
    }

    @Test func `the rest is a line each, summed, and none for what there is none of`() throws {
        let rest = RunningList.rest(try report([], rest: #""docket":[{"name":"Host","cpu":0.5,"memory":1073741824,"processes":2},{"name":"Window","cpu":0.5,"memory":1073741824,"processes":3}],"others":[]"#))
        #expect(rest.map(\.name) == ["Docket itself"])
        #expect(RunningList.cost(cpu: rest[0].cpu, memory: rest[0].memory) == "1 core, 2.0 GB")
        #expect(RunningList.cost(cpu: 0.01, memory: 52_428_800) == "50 MB")
        #expect(RunningList.cost(cpu: 1.84, memory: 12 * 1_073_741_824) == "1.8 cores, 12 GB")
    }
}
