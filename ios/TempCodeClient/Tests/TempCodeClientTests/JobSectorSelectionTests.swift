import Testing
@testable import TempCodeClient

@Suite struct JobSectorSelectionTests {
    private let key = "s_0123456789abcdef01234567"
    private let host = "mac"

    private func directory(owner: String = "first", revision: Int = 1, archived: Bool = false) -> SectorDirectory {
        let row = SectorDirectory.Row(key: key, label: owner, order: 0, taskPrefix: "G", builtIn: false, archivedAt: archived ? 1 : nil)
        return SectorDirectory(issuer: "fixture", ownerId: owner, session: "test", version: 1, revision: revision, canManage: true, rows: [row])
    }

    @Test func onlyExplicitReselectionRebindsAnIdenticalKey() {
        let original = directory()
        for replacement in [directory(owner: "second"), directory(revision: 2)] {
            var draft = JobSectorSelection()
            draft.choose(.sector(key), in: .ready(original), host: host)
            #expect(draft.tag(in: .ready(original), host: host) == .sector(key))
            #expect(draft.tag(in: .ready(original), host: "box") == .unavailable)
            #expect(!replacement.accepts(key, from: original))
            #expect(draft.tag(in: .ready(replacement), host: host) == .unavailable)
            #expect(draft.directory == original)
            let reselected = draft.choose(.sector(key), in: .ready(replacement), host: host)
            #expect(reselected)
            #expect(draft.directory == replacement)
            #expect(draft.tag(in: .ready(replacement), host: host) == .sector(key))
        }
    }

    @Test func missingChoicesStayBlockedUntilExplicitNone() {
        var draft = JobSectorSelection()
        let original = directory()
        draft.choose(.sector(key), in: .ready(original), host: host)
        let unavailable: [SectorRead?] = [nil, .offline, .denied, .legacy, .ready(directory(archived: true))]
        for read in unavailable {
            #expect(draft.tag(in: read, host: host) == .unavailable)
            let choseUnavailable = draft.choose(.unavailable, in: read, host: host)
            #expect(!choseUnavailable)
            let choseMissing = draft.choose(.sector(key), in: read, host: host)
            #expect(!choseMissing)
            #expect(draft.key == key)
            #expect(draft.directory == original)
        }
        let cleared = draft.choose(.none, in: .denied, host: host)
        #expect(cleared)
        #expect(draft.key == nil)
        #expect(draft.directory == nil)
        #expect(draft.tag(in: .denied, host: host) == .none)
    }

    @Test func legacyAndCurrentChoicesDoNotCross() {
        var draft = JobSectorSelection()
        let builtin = SectorDirectory.Row(key: "life", label: "Life", order: 0, taskPrefix: "L", builtIn: true, archivedAt: nil)
        let value = SectorDirectory(issuer: "test", ownerId: "first", session: "a", version: 1, revision: nil, canManage: false, rows: [builtin])
        let pickedLegacy = draft.choose(.sector("life"), in: .legacy, host: host)
        #expect(pickedLegacy)
        #expect(draft.tag(in: .legacy, host: host) == .sector("life"))
        #expect(draft.tag(in: .ready(value), host: host) == .unavailable)
        let pickedCurrent = draft.choose(.sector("life"), in: .ready(value), host: host)
        #expect(pickedCurrent)
        #expect(draft.tag(in: .legacy, host: host) == .unavailable)
        let hidden = SectorDirectory(issuer: "test", ownerId: "first", session: "a", version: 1, revision: nil, canManage: false, rows: directory().rows)
        let pickedHidden = draft.choose(.sector(key), in: .ready(hidden), host: host)
        #expect(!pickedHidden)
    }

    @Test func feedbackSeparatesPendingReadFailureAndHostStatus() {
        let online = HostState(name: "Mac", link: .online)
        let feedback = JobSectorSelection.feedback
        #expect(feedback(.none, nil, online) == "Loading sectors…")
        #expect(feedback(.none, .offline, online) == "Couldn’t load sectors.")
        #expect(feedback(.none, .denied, online) == "LifeOS sectors are unavailable.")
        #expect(feedback(.none, .ready(directory()), online) == nil)
        #expect(feedback(.sector("life"), .legacy, online) == nil)
        #expect(feedback(.unavailable, .ready(directory()), online) == "Choose a sector or select None.")
        let links: [HostLink] = [.trying(first: false, retryAt: nil), .offline(since: nil, why: nil), .asleep, .refused]
        for link in links {
            let host = HostState(name: "Mac", link: link)
            #expect(feedback(.none, .offline, host) == host.words().sentence)
        }
    }
}
