import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// Where LifeOS's screens read and which sectors each shows (M1c): a job's page its own sector alone, the
/// every-job places on the whole session, narrowed by the job filter.
@Suite struct LifeReachTests {
    private func ws(_ id: String, kind: WorkspaceKind? = .work, sector: String?, link: String? = nil) -> WorkspaceMeta {
        WorkspaceMeta(id: id, name: id.capitalized, path: "/w/\(id)", git: false, linkId: link, kind: kind, sector: sector, createdAt: 1)
    }

    private let box = [LifeReach.Job(id: "box:purdue", environmentId: "box", workspaceId: "purdue", name: "Purdue", sector: "purdue"),
                       LifeReach.Job(id: "box:ref", environmentId: "box", workspaceId: "ref", name: "Ref", sector: "ref")]
    private let mac = [LifeReach.Job(id: "mac:cosmic", environmentId: "mac", workspaceId: "cosmic", name: "Cosmic", sector: "cosmic")]

    // MARK: - a job's own page

    @Test func `a job's page shows its own sector alone, and a workspace with no sector shows none, never every sector`() {
        #expect(LifeReach.sectors(ofJob: "purdue") == ["purdue"])
        #expect(LifeReach.sectors(ofJob: nil) == [])
        #expect(LifeReach.sectors(ofJob: "") == [])
    }

    @Test func `a host's jobs are its Work workspaces that name a sector, keyed as the Work list keys them`() {
        let jobs = LifeReach.jobs(environmentId: "box", workspaces: [
            ws("purdue", sector: "purdue"), ws("code", kind: .code, sector: nil), ws("loose", sector: nil), ws("ref", sector: "ref", link: "L1")
        ])
        #expect(jobs.map(\.id) == ["box:purdue", "link:L1"])
        #expect(jobs.map(\.sector) == ["purdue", "ref"])
    }

    // MARK: - where the every-job places read

    @Test func `a whole session known down gives way to the next host that can sign, and the first stands when all are down`() {
        let hosts = [LifeReach.Host(environmentId: "box", open: true, mayToken: true), LifeReach.Host(environmentId: "mac", open: true, mayToken: true)]
        // The box signed out of LifeOS: the Mac reads the day, as the desktop passes a down reader over.
        #expect(LifeReach.reach(jobs: box + mac, hosts: hosts, down: ["box"]) == .whole(environmentId: "mac"))
        #expect(LifeReach.reach(jobs: box + mac, hosts: hosts, home: "box", down: ["box"]) == .whole(environmentId: "mac"))
        // Both down: the first stays, so the page says its state, never the per-job reach.
        #expect(LifeReach.reach(jobs: box + mac, hosts: hosts, down: ["box", "mac"]) == .whole(environmentId: "box"))
        // A refusal still sends the places per job; a down host is no refusal.
        #expect(LifeReach.reach(jobs: box + mac, hosts: hosts, refused: ["mac"], down: ["box"]) == .whole(environmentId: "box"))
    }

    @Test func `a host passed over stays passed while the one read in its place is up, and is tried again once that one is down`() {
        var passed = LifeReach.PassedOver()
        let signers = ["box", "mac"]
        // The box signed out: passed over, the Mac reads the day.
        #expect(passed.update(signers: signers, down: ["box"]) == ["box"])
        // The box's session is made again (loading, no longer down): the Mac keeps the day.
        #expect(passed.update(signers: signers, down: []) == ["box"])
        #expect(passed.update(signers: signers, down: []) == ["box"])
        // The Mac goes down: the box, back, is tried again.
        #expect(passed.update(signers: signers, down: ["mac"]) == ["mac"])
        // Both down: both passed, and `reach` lets the first stand.
        #expect(passed.update(signers: signers, down: ["box", "mac"]) == ["box", "mac"])
        // The hosts that can sign changed: all is forgotten.
        #expect(passed.update(signers: ["box"], down: []) == [])
    }

    @Test func `the whole session comes from the Work home, else the first open host that holds a job and may sign`() {
        let hosts = [LifeReach.Host(environmentId: "box", open: true, mayToken: true), LifeReach.Host(environmentId: "mac", open: true, mayToken: true)]
        #expect(LifeReach.reach(jobs: box + mac, hosts: hosts) == .whole(environmentId: "box"))
        #expect(LifeReach.reach(jobs: box + mac, hosts: hosts, home: "mac") == .whole(environmentId: "mac"))
        // A home that is offline, or whose key may not sign, gives way to the next.
        let macDown = [hosts[0], LifeReach.Host(environmentId: "mac", open: false, mayToken: true)]
        #expect(LifeReach.reach(jobs: box + mac, hosts: macDown, home: "mac") == .whole(environmentId: "box"))
        // A host that holds no job is not a signer unless it is the home.
        let bare = [LifeReach.Host(environmentId: "pc", open: true, mayToken: true), hosts[1]]
        #expect(LifeReach.reach(jobs: box + mac, hosts: bare) == .whole(environmentId: "mac"))
        #expect(LifeReach.reach(jobs: box + mac, hosts: bare, home: "pc") == .whole(environmentId: "pc"))
    }

    @Test func `a host that refuses the whole session leaves the places per job, each on a host that may sign`() {
        let hosts = [LifeReach.Host(environmentId: "box", open: true, mayToken: true), LifeReach.Host(environmentId: "mac", open: true, mayToken: false)]
        #expect(LifeReach.reach(jobs: box + mac, hosts: hosts, refused: ["box"]) == .perJob(box))
        // Another signer takes the whole session before it goes per job.
        let both = [hosts[0], LifeReach.Host(environmentId: "mac", open: true, mayToken: true)]
        #expect(LifeReach.reach(jobs: box + mac, hosts: both, refused: ["box"]) == .whole(environmentId: "mac"))
    }

    @Test func `with nothing that can read LifeOS the places say why in one line`() {
        #expect(LifeReach.reach(jobs: [], hosts: []) == .unavailable("No job is linked to LifeOS."))
        #expect(LifeReach.reach(jobs: box, hosts: [LifeReach.Host(environmentId: "box", open: false, mayToken: true)]) == .unavailable("No computer that holds a job is online."))
        #expect(LifeReach.reach(jobs: box, hosts: [LifeReach.Host(environmentId: "box", open: true, mayToken: false)]) == .unavailable("This iPhone’s key can’t read LifeOS."))
    }

    @Test func `a locked Mac through the box says it is locked; a read-only key says the key; an eligible second host still reads`() {
        // The Mac holds the only job, reached through the box with its screen locked, its key with approve.
        let locked = LifeReach.Host(environmentId: "mac", name: "Studio Mac", open: true, key: KeyMay(caps: [.read, .approve], lane: .relayedLocked))
        #expect(LifeReach.reach(jobs: mac, hosts: [locked]) == .unavailable("Studio Mac is locked."))
        // A read-only pairing: the key's own state, locked or not.
        let readOnly = LifeReach.Host(environmentId: "mac", name: "Studio Mac", open: true, key: KeyMay(caps: [.read], lane: .relayedLocked))
        #expect(LifeReach.reach(jobs: mac, hosts: [readOnly]) == .unavailable("This iPhone’s key can’t read LifeOS."))
        // The box holds a job too and may sign: it reads, the locked Mac passed over.
        let boxHost = LifeReach.Host(environmentId: "box", name: "Box", open: true, key: KeyMay(caps: [.read, .approve]))
        #expect(LifeReach.reach(jobs: box + mac, hosts: [boxHost, locked]) == .whole(environmentId: "box"))
        // Unlocked, the Mac signs again.
        let open = LifeReach.Host(environmentId: "mac", name: "Studio Mac", open: true, key: KeyMay(caps: [.read, .approve], lane: .relayed))
        #expect(open.locked == nil && LifeReach.reach(jobs: mac, hosts: [open]) == .whole(environmentId: "mac"))
    }

    @Test func `while no computer is linked the places stay where they last read, unless that key went`() {
        let away = [LifeReach.Host(environmentId: "box", open: false, mayToken: true)]
        #expect(LifeReach.reach(jobs: box, hosts: away, last: .whole(environmentId: "box")) == .whole(environmentId: "box"))
        #expect(LifeReach.reach(jobs: box, hosts: away, last: .perJob(box + mac)) == .perJob(box))
        let offline = LifeReach.Reach.unavailable("No computer that holds a job is online.")
        #expect(LifeReach.reach(jobs: box, hosts: away, last: offline) == offline)
        #expect(LifeReach.reach(jobs: box, hosts: away, refused: ["box"], last: .whole(environmentId: "box")) == offline)
        let revoked = [LifeReach.Host(environmentId: "box", open: false, mayToken: false)]
        #expect(LifeReach.reach(jobs: box, hosts: revoked, last: .whole(environmentId: "box")) == offline)
        // A computer that is linked decides, whatever stood before.
        let linked = [LifeReach.Host(environmentId: "mac", open: true, mayToken: true), away[0]]
        #expect(LifeReach.reach(jobs: box + mac, hosts: linked, last: .whole(environmentId: "box")) == .whole(environmentId: "mac"))
    }

    // MARK: - the job filter

    @Test func `on the whole session the filter offers All Jobs, then a job a sector, the signer's own first`() {
        let twin = LifeReach.Job(id: "mac:purdue", environmentId: "mac", workspaceId: "p2", name: "Purdue", sector: "purdue")
        let jobs = [twin] + mac + box
        let reach = LifeReach.Reach.whole(environmentId: "box")
        let offered = LifeReach.offered(reach, jobs: jobs)
        #expect(offered.map(\.id) == ["box:purdue", "mac:cosmic", "box:ref"])
        #expect(LifeReach.offersAll(reach))
        #expect(LifeReach.pick(nil, jobs: jobs, offered: offered, all: true) == nil)
        // The other host's copy of a job picks the kept one.
        #expect(LifeReach.pick("mac:purdue", jobs: jobs, offered: offered, all: true) == "box:purdue")
        #expect(LifeReach.pick("gone", jobs: jobs, offered: offered, all: true) == nil)
    }

    @Test func `All Jobs shows every job's sector and no other; a pick shows its own`() {
        let offered = box + mac
        #expect(LifeReach.sectors(pick: nil, offered: offered) == ["purdue", "ref", "cosmic"])
        #expect(LifeReach.sectors(pick: "box:ref", offered: offered) == ["ref"])
        #expect(!LifeReach.sectors(pick: nil, offered: offered).contains("life"))
    }

    @Test func `per job there is no All Jobs: the first job stands until he picks another`() {
        let reach = LifeReach.Reach.perJob(box)
        let offered = LifeReach.offered(reach, jobs: box + mac)
        #expect(!LifeReach.offersAll(reach))
        #expect(offered.map(\.id) == ["box:purdue", "box:ref"])
        #expect(LifeReach.pick(nil, jobs: box + mac, offered: offered, all: false) == "box:purdue")
        #expect(LifeReach.pick("box:ref", jobs: box + mac, offered: offered, all: false) == "box:ref")
        // A job on a host that cannot sign is not offered.
        #expect(LifeReach.pick("mac:cosmic", jobs: box + mac, offered: offered, all: false) == "box:purdue")
        #expect(LifeReach.offered(.unavailable("x"), jobs: box).isEmpty)
    }

    @Test func `a thread about an item starts in its job, on whichever computer holds it`() {
        let open = [LifeReach.Host(environmentId: "box", open: true, mayToken: true), LifeReach.Host(environmentId: "mac", open: true, mayToken: true)]
        let seats = LifeReach.seats(jobs: box + mac, hosts: open, signer: "box")
        #expect(seats["ref"]?.workspaceId == "ref")
        // The box signs the session; Cosmic lives on the Mac alone, and its threads start there.
        #expect(seats["cosmic"]?.environmentId == "mac")
        #expect(seats["life"] == nil)
    }

    @Test func `a job two computers hold starts its threads on the signer, else on one that is open`() {
        let copy = [LifeReach.Job(id: "mac:purdue", environmentId: "mac", workspaceId: "p2", name: "Purdue", sector: "purdue"),
                    LifeReach.Job(id: "mini:purdue", environmentId: "mini", workspaceId: "p3", name: "Purdue", sector: "purdue")]
        let hosts = [LifeReach.Host(environmentId: "mac", open: false, mayToken: true), LifeReach.Host(environmentId: "mini", open: true, mayToken: true)]
        #expect(LifeReach.seats(jobs: copy + box, hosts: hosts, signer: "box")["purdue"]?.environmentId == "box")
        #expect(LifeReach.seats(jobs: copy, hosts: hosts, signer: "box")["purdue"]?.environmentId == "mini")
        // None is open: the first that lists it, whose Start says why it cannot.
        #expect(LifeReach.seats(jobs: copy, hosts: [], signer: "box")["purdue"]?.environmentId == "mac")
    }
}
