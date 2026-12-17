import Testing
import TempCodeContract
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
        #expect(feedback(.none, nil, online) == .note("Loading sectors…"))
        #expect(feedback(.none, .offline, online) == .failedRead)
        #expect(feedback(.none, .denied, online) == .note("LifeOS sectors are unavailable."))
        #expect(feedback(.none, .ready(directory()), online) == nil)
        #expect(feedback(.sector("life"), .legacy, online) == nil)
        #expect(feedback(.unavailable, .ready(directory()), online) == .note("Choose a sector or select None."))
        let links: [HostLink] = [.trying(first: false, retryAt: nil), .offline(since: nil, why: nil), .asleep, .refused]
        for link in links {
            let host = HostState(name: "Mac", link: link)
            #expect(feedback(.none, .offline, host) == .note(host.words().sentence))
        }
    }

    @Test func pendingStatusTakesPrecedenceOverAnApparentDenialButNotLegacy() {
        let pending: [LifeosStatus.Lifeos?] = [nil, .connecting(.init())]
        for state in pending {
            let visible = JobSectorSelection.visibleRead(.denied, lifeos: state)
            #expect(visible == nil)
            #expect(JobSectorSelection.feedback(for: .none, read: visible, host: nil) == .note("Loading sectors…"))
            #expect(JobSectorSelection.visibleRead(.legacy, lifeos: state) == .legacy)
        }
        #expect(JobSectorSelection.visibleRead(.denied, lifeos: .signedOut(.init())) == .denied)
        let connected = LifeosStatus.Lifeos.connected(.init(ownerId: "first", since: 1))
        #expect(JobSectorSelection.visibleRead(.denied, lifeos: connected) == .denied)
        #expect(JobSectorSelection.visibleRead(.offline, lifeos: connected) == .offline)
    }

    @Test func retryDoesNotChangeTheDraftOrRebindAStaleKey() {
        var draft = JobSectorSelection()
        let original = directory()
        draft.choose(.sector(key), in: .ready(original), host: host)
        let online = HostState(name: "Mac", link: .online)
        #expect(JobSectorSelection.feedback(for: .unavailable, read: .offline, host: online) == .failedRead)
        #expect(draft.tag(in: nil, host: host) == .unavailable)
        #expect(draft.tag(in: .ready(directory(owner: "second")), host: host) == .unavailable)
        #expect(draft.directory == original)
        #expect(draft.tag(in: .ready(original), host: host) == .sector(key))
    }

    @Test func creationErrorSurvivesStatusChangesWithoutLeakingAnotherOwnersResponse() {
        let original = LifeosStatus.Lifeos.connected(.init(ownerId: "first", since: 1))
        let failure = JobSectorSelection.CreateFailure("Garden already exists.", lifeos: original)
        let safe = "Couldn’t confirm creation. Check Jobs first."
        #expect(failure.message(for: nil) == safe)
        #expect(failure.message(for: .connecting(.init())) == safe)
        #expect(failure.message(for: .connected(.init(ownerId: "second", since: 2))) == safe)
        #expect(failure.message(for: .connected(.init(ownerId: "first", since: 3))) == "Garden already exists.")
    }
}
