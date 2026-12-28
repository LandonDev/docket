import Foundation
import Testing
@testable import TempCodeClient

@Suite struct SectorDirectoryTests {
    let key = "s_0123456789abcdef01234567"
    func value(owner: String = "fixture", session: String = "one", archived: Bool = false) throws -> SectorDirectory {
        let json = """
        {"issuer":"https://fixture.test","ownerId":"\(owner)","session":"\(session)","version":1,"revision":1,"canManage":true,"rows":[
        {"key":"\(key)","label":"Garden","order":0,"builtIn":false,"taskPrefix":"SAAA","archivedAt":\(archived ? "123" : "null")}]}
        """
        return try JSONDecoder().decode(SectorDirectory.self, from: Data(json.utf8))
    }

    @Test func preserveExactAccountKeyAndScope() throws {
        let original = try value()
        #expect(original.accepts(key, from: original))
        #expect(!original.accepts("life", from: original))
        let other = try value(owner: "other")
        let replacement = try value(session: "replacement")
        let archived = try value(archived: true)
        #expect(!other.accepts(key, from: original))
        #expect(!replacement.accepts(key, from: original))
        #expect(!archived.accepts(key, from: original))
        #expect(archived.active.isEmpty)
        #expect(SectorRead.resolve(other, code: nil, owner: "fixture") == .denied)
        #expect(SectorRead.resolve(original, code: "forbidden", owner: "fixture") == .denied)
        #expect(SectorRead.resolve(nil, code: "unreachable", owner: "fixture") == .offline)
        #expect(SectorRead.resolve(nil, code: "unsupported-version", owner: "fixture") == .legacy)
        #expect(SectorRead.resolve(original, code: nil, owner: "fixture") == .ready(original))
    }

    @Test func sameKeyOnAnotherHostNeverSelectsAnotherJob() {
        let a = LifeReach.Job(id: "mac:a", environmentId: "mac", workspaceId: "a", name: "Same", sector: key)
        let b = LifeReach.Job(id: "box:b", environmentId: "box", workspaceId: "b", name: "Same", sector: key)
        let jobs = [a, b]
        #expect(LifeReach.offered(.whole(environmentId: "mac"), jobs: jobs).count == 2)
        #expect(LifeReach.sectors(pick: a.id, offered: [b]).isEmpty)
        #expect(LifeReach.seats(jobs: jobs, hosts: [], signer: "box")[key]?.workspaceId == "b")
        #expect(LifeReach.seats(jobs: [a], hosts: [], signer: "box")[key] == nil)
        #expect(LifeReach.sectors(ofJob: key) == [key])
        #expect(!SectorDirectory.legacy.contains(key))
        #expect(!KeyMay(caps: [.device, .admin, .approve])(.sectorDirectory))
        #expect(!KeyMay(caps: [.approve], lane: .relayed)(.sectorDirectory))
        #expect(KeyMay(caps: [.approve])(.sectorDirectory))
    }
}
