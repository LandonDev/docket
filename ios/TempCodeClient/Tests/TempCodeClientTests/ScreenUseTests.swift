import Testing
import TempCodeContract
@testable import TempCodeClient

/// Screen use on the phone (docs/agents/work.md "Screen use"): the desktop's lib/workScreenUse.dom.test.ts cases, as
/// the phone's routes open them.
@Suite struct ScreenUseTests {
    private let wMac = WorkspaceMeta(id: "w-mac", name: "Purdue Esports", path: "/work/purdue", git: false, kind: .work, sector: "purdue", createdAt: 1)
    private var hosts: [ScreenUse.Host] {
        [ScreenUse.Host(id: "mac", platform: "darwin", workOn: true, may: true, workspaces: [wMac]),
         ScreenUse.Host(id: "box", platform: "linux", workOn: true, may: true)]
    }

    @Test func `counts a view on its workspace's host`() {
        let send = ScreenUse.of(.workView(environmentId: "mac", workspaceId: "w-mac", view: "agenda"), hosts: hosts)
        #expect(send == ScreenUse.Send(environmentId: "mac", params: .init(workspaceId: "w-mac", kind: .view, what: "agenda")))
    }

    @Test func `counts a place and the Digest on the Work home (the box)`() {
        #expect(ScreenUse.of(.place(.today), hosts: hosts) == ScreenUse.Send(environmentId: "box", params: .init(kind: .place, what: "today")))
        #expect(ScreenUse.of(.place(.digest), hosts: hosts) == ScreenUse.Send(environmentId: "box", params: .init(kind: .digest, what: "digest")))
        // A save from before the Work tab named the Digest is the Digest.
        #expect(ScreenUse.of(.digest, hosts: hosts)?.params.kind == .digest)
    }

    @Test func `an open waits for its host and then counts once; a reconnect counts nothing more`() {
        let send = ScreenUse.of(.place(.today), hosts: hosts)
        var latch = ScreenUse.OpenLatch()
        // A restored route before its hosts are known, then before its socket is up: nothing yet, and nothing spent.
        #expect(latch.take(nil, ready: false) == nil)
        #expect(latch.take(send, ready: false) == nil)
        #expect(!latch.spent)
        #expect(latch.take(send, ready: true) == send)
        // The socket drops and comes back while the screen stays: the same open is not counted again.
        #expect(latch.take(send, ready: false) == nil)
        #expect(latch.take(send, ready: true) == nil)
        // The screen comes on again: a new open, a new latch.
        var again = ScreenUse.OpenLatch()
        #expect(again.take(send, ready: true) == send)
    }

    @Test func `the Work home is the box, else the first host with Work on`() {
        let noBox = [ScreenUse.Host(id: "off", platform: "linux", workOn: false, may: true), ScreenUse.Host(id: "mac", platform: "darwin", workOn: true, may: true)]
        #expect(ScreenUse.of(.place(.review), hosts: noBox)?.environmentId == "mac")
        #expect(ScreenUse.of(.place(.review), hosts: [ScreenUse.Host(id: "mac", platform: "darwin", workOn: false, may: true)]) == nil)
    }

    @Test func `a job's place is that job's view, on the host that holds it`() {
        let job = ProjectPairs.key("mac", wMac)
        #expect(ScreenUse.of(.place(.files, job: job), hosts: hosts) == ScreenUse.Send(environmentId: "mac", params: .init(workspaceId: "w-mac", kind: .view, what: "files")))
        // A place that is no view stays a place, on the home.
        #expect(ScreenUse.of(.place(.today, job: job), hosts: hosts)?.params == .init(kind: .place, what: "today"))
    }

    @Test func `sends nothing for a workspace the phone does not know, and the open goes on`() {
        #expect(ScreenUse.of(.place(.files, job: "mac:gone"), hosts: hosts) == nil)
        #expect(ScreenUse.of(.workView(environmentId: "gone", workspaceId: "w", view: "mail"), hosts: hosts) == nil)
    }

    @Test func `a key that may not sends nothing`() {
        let readOnly = hosts.map { var host = $0; host.may = false; return host }
        #expect(ScreenUse.of(.workView(environmentId: "mac", workspaceId: "w-mac", view: "mail"), hosts: readOnly) == nil)
        #expect(ScreenUse.of(.place(.today), hosts: readOnly) == nil)
        // The home's key decides a place: another host's operate does not stand in.
        let homeMayNot = [hosts[0], ScreenUse.Host(id: "box", platform: "linux", workOn: true, may: false)]
        #expect(ScreenUse.of(.place(.today), hosts: homeMayNot) == nil)
    }

    @Test func `a screen that is no Work view, place or Digest sends nothing`() {
        #expect(ScreenUse.of(.thread(environmentId: "mac", sessionId: "s", seq: nil), hosts: hosts) == nil)
        #expect(ScreenUse.of(.workSettings, hosts: hosts) == nil)
        #expect(ScreenUse.of(.workView(environmentId: "mac", workspaceId: "w-mac", view: "Not A Name"), hosts: hosts) == nil)
    }
}
