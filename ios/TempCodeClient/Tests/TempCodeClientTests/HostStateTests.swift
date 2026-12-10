import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// A computer's one state on the phone (`HostState`), the desktop's fold and words (src/shared/hostState.ts,
/// hostState.test.ts): the same table, read here from this phone's link and the box's presence.
@Suite struct HostStateTests {
    private func link(_ status: EnvironmentStatus, _ relay: HostPresence? = nil) -> HostLink {
        HostState(name: "Mac mini", status: status, presence: relay).link
    }

    @Test func `the fold, from this phone's link`() {
        #expect(link(EnvironmentStatus(transport: .open, fresh: true)) == .online)
        #expect(link(EnvironmentStatus(transport: .open)) == .online)
        #expect(link(EnvironmentStatus(transport: .connecting)) == .trying(first: true, retryAt: nil))
        #expect(link(EnvironmentStatus(transport: .connecting, nextRetryAt: 5, attempts: 2)) == .trying(first: false, retryAt: 5))
        #expect(link(EnvironmentStatus(transport: .reconnecting, nextRetryAt: 7)) == .trying(first: false, retryAt: 7))
        #expect(link(EnvironmentStatus(transport: .suspended)) == .trying(first: false, retryAt: nil))
        #expect(link(EnvironmentStatus(transport: .offline)) == .offline(since: nil, why: nil))
        #expect(link(EnvironmentStatus(transport: .offline, halt: .identityChanged(expected: "a", got: "b"))) == .offline(since: nil, why: .wrongHost))
        #expect(link(EnvironmentStatus(transport: .offline, halt: .contractMismatch(app: 3, host: 4))) == .offline(since: nil, why: .needsUpdate(hostNewer: true)))
        #expect(link(EnvironmentStatus(transport: .unauthorized)) == .refused)
    }

    @Test func `the box's word wins for what it sees of the machine, over an open or held lane`() {
        let open = EnvironmentStatus(transport: .open, fresh: true)
        #expect(link(open, presence(screen: "locked")) == .locked)
        #expect(link(open, presence(power: "asleep")) == .asleep)
        #expect(link(open, presence(screen: "locked", power: "asleep")) == .asleep)
        #expect(link(open, presence(link: "down", since: 914)) == .offline(since: 914, why: nil))
        #expect(link(open, presence()) == .online)
        // A held lane: the socket is offline because the box said the link is down, and says since when.
        #expect(link(EnvironmentStatus(transport: .offline), presence(link: "down", since: 914)) == .offline(since: 914, why: nil))
        // A refused key is this phone's to know, whatever the box says.
        #expect(link(EnvironmentStatus(transport: .unauthorized), presence(power: "asleep")) == .refused)
    }

    @Test func `a lane being tried holds a presence from before the drop, so the try wins`() {
        #expect(link(EnvironmentStatus(transport: .reconnecting), presence(power: "asleep")) == .trying(first: false, retryAt: nil))
        #expect(link(EnvironmentStatus(transport: .reconnecting), presence(screen: "locked")) == .trying(first: false, retryAt: nil))
    }

    @Test func `the words and the dot, the desktop's table`() {
        ThisDevice.$forced.withValue(.phone) {
            let say = { (link: HostLink) in HostState(name: "Mac mini", link: link).words() }
            #expect(say(.online) == HostWords(word: nil, sentence: "Online", detail: nil, tone: .quiet))
            #expect(say(.trying(first: true, retryAt: nil)) == HostWords(word: "Connecting…", sentence: "Connecting to Mac mini…", detail: nil, tone: .amber))
            #expect(say(.trying(first: false, retryAt: nil)) == HostWords(word: "Reconnecting…", sentence: "Reconnecting to Mac mini…", detail: nil, tone: .amber))
            #expect(say(.offline(since: nil, why: nil)) == HostWords(word: "Offline", sentence: "Mac mini is offline", detail: nil, tone: .faint))
            #expect(say(.asleep) == HostWords(word: "Asleep", sentence: "Mac mini is asleep", detail: nil, tone: .faint))
            #expect(say(.locked) == HostWords(word: "Locked", sentence: "Mac mini is locked", detail: nil, tone: .quiet))
            #expect(say(.refused) == HostWords(word: "Signed out", sentence: "Mac mini no longer lets this phone in", detail: nil, tone: .red))
            #expect(say(.offline(since: nil, why: .wrongHost)).sentence == "Mac mini is not the host this phone paired with")
            #expect(say(.offline(since: nil, why: .needsUpdate(hostNewer: false))) == HostWords(word: "Needs an update", sentence: "Mac mini is older than this app", detail: nil, tone: .amber))
        }
        ThisDevice.$forced.withValue(.pad) {
            #expect(HostState(name: "The box", link: .refused).words().sentence == "The box no longer lets this iPad in")
        }
    }

    @Test func `a name sits lowered mid-line, a countdown ticks, a known time says since when`() {
        let now = Date(timeIntervalSince1970: 1000)
        let box = HostState(name: "The box", link: .trying(first: false, retryAt: 1_004_200))
        #expect(box.words(now: now).sentence == "Reconnecting to the box in 5 s")
        #expect(box.words().sentence == "Reconnecting to the box…")
        #expect(box.ticks)
        #expect(!HostState(name: "The box", link: .trying(first: false, retryAt: nil)).ticks)
        let gone = HostState(name: "Mac mini", link: .offline(since: 914, why: nil))
        #expect(gone.words(time: { _ in "9:14 AM" }).detail == "Offline since 9:14 AM")
        #expect(gone.words().detail == nil)
    }

    @Test func `who takes work, and whose name reads muted`() {
        #expect(HostLink.online.takesWork && HostLink.locked.takesWork)
        #expect(!HostLink.asleep.takesWork && !HostLink.refused.takesWork && !HostLink.offline(since: nil, why: nil).takesWork)
        #expect(!HostState(name: "Mac", link: .locked).isQuiet)
        #expect(HostState(name: "Mac", link: .trying(first: true, retryAt: nil)).isQuiet)
    }

    @Test func `several computers away say one sentence`() {
        let off = { (name: String) in HostState(name: name, link: .offline(since: nil, why: nil)) }
        #expect(awaySentence([]) == nil)
        #expect(awaySentence([off("The box")]) == "The box is offline")
        #expect(awaySentence([off("The box"), off("Studio")]) == "The box and Studio are offline")
        #expect(awaySentence([HostState(name: "Mac mini", link: .asleep), off("The box")]) == "The box is offline and Mac mini is asleep")
        #expect(awaySentence([HostState(name: "Mac", link: .online)]) == nil)
        // Work's list counts a computer away whose own link still reads open: it is said offline.
        #expect(ComputersState.awayWords([HostState(name: "Mac", link: .online)]) == "Mac is offline")
    }

    @Test func `the board's wait on a link says the host's one state where the phone knows it`() {
        let wait = BoardWait(kind: .hostLink, host: "Mac mini")
        #expect(MasterBoard.causeWords(wait, model: "", hostSaid: "Mac mini is asleep", time: { _ in "" }) == "Mac mini is asleep")
        #expect(MasterBoard.causeWords(wait, model: "", time: { _ in "" }) == MasterBoard.waitWords(wait, time: { _ in "" }))
    }

    @Test func `a skipped host's foot says its state's word`() {
        let feet = CrossHostSearch.feet([
            HostProgress(environmentId: "a", name: "box", state: .skipped, detail: "asleep"),
            HostProgress(environmentId: "b", name: "Mac", state: .skipped),
        ])
        #expect(SearchRows.footLine(feet) == "box asleep, Mac offline")
    }
}
