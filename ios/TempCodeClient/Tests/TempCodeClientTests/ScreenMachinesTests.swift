import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// Whole screens on the phone (docs/agents/live-video.md "The phone"): which of his computers show one, the keys a
/// Mac's and a PC's offer, and a character no US key has typed into a screen as itself.
@Suite struct ScreenMachinesTests {
    private func host(_ id: String, platform: String = "darwin", kind: HostPresence.Kind? = nil, link: String = "up", screen: String = "unlocked",
                      power: String = "awake", relayed: Bool = true, may: Bool = true) -> ScreenMachines.Candidate {
        let presence = HostPresence(environmentId: id, name: id, platform: platform, link: .init(rawValue: link), since: 0, screen: .init(rawValue: screen),
                                    power: .init(rawValue: power), lastSeenAt: nil, build: nil, kind: kind)
        return ScreenMachines.Candidate(id: id, name: "Name of \(id)", presence: relayed ? presence : nil, mayWatch: may)
    }

    @Test func `a tile a Mac or a PC of his that the box relays, in the hosts' order`() {
        let machines = ScreenMachines.of([
            host("mac"),
            host("box", platform: "linux"),
            host("pc", platform: "win32", kind: .own),
            host("purdue", platform: "win32", kind: .managed),
            host("lent", kind: .given),
            host("paired", relayed: false),
            host("keyless", may: false),
        ])
        #expect(machines.map(\.id) == ["mac", "pc"])
        #expect(machines.map(\.platform) == [.mac, .pc])
        #expect(machines[0].name == "Name of mac")
        #expect(machines[0].key == "screen:mac")
    }

    @Test func `a computer out of reach has no tile, and a locked one is a plate`() {
        let machines = ScreenMachines.of([host("off", link: "down"), host("sleeping", power: "asleep"), host("locked", screen: "locked")])
        #expect(machines.map(\.id) == ["locked"])
        #expect(machines[0].locked)
    }

    @Test func `a screen's key names its computer, and its edge stops at 1,920`() {
        #expect(ScreenMachines.envOf("screen:env_mac") == "env_mac")
        #expect(ScreenMachines.envOf("screen:") == nil)
        #expect(ScreenMachines.envOf("vm:windows") == nil)
        #expect(ScreenMachines.edge(3_840) == 1_920)
        #expect(ScreenMachines.edge(1_280) == 1_280)
    }

    @Test func `a screen the computer will not show says why in his words`() {
        #expect(ScreenMachines.refusedLine(.init(rawValue: "refused"), name: "Mac mini") == "Mac mini doesn’t let this phone watch its screen.")
        ThisDevice.$forced.withValue(.pad) {
            #expect(ScreenMachines.refusedLine(.init(rawValue: "refused"), name: "Mac mini") == "Mac mini doesn’t let this iPad watch its screen.")
        }
        #expect(ScreenMachines.refusedLine(.init(rawValue: "unsupported"), name: "Mac mini") == "Mac mini can’t show its screen. Update Docket there.")
        #expect(ScreenMachines.refusedLine(.init(rawValue: "permission"), name: "Mac mini") == nil)
    }

    @Test func `a Mac's keys are ⌘ chords, a PC's never offer the secure desktop's`() {
        #expect(ScreenKeys.of(.mac).first { $0.id == "cmd-tab" }?.keys == [227, 43])
        #expect(ScreenKeys.of(.pc).first { $0.id == "alt-tab" }?.keys == [226, 43])
        #expect(!ScreenKeys.of(.pc).contains { $0.keys == [224, 226, 76] })
        #expect(Set(ScreenKeys.mac.map(\.id)).count == ScreenKeys.mac.count)
        #expect(Set(ScreenKeys.pc.map(\.id)).count == ScreenKeys.pc.count)
    }

    private final class Sent {
        var records: [InputRecord] = []
        var pastes: [String] = []
    }

    @Test func `a chord holds each key with the modifiers so far, then lets them go, the last first`() {
        let sent = Sent()
        let input = PhoneDriving(send: { sent.records.append($0) }, paste: { sent.pastes.append($0) }, typesText: true)
        input.chord([224, 225, 41])
        #expect(sent.records == [
            .key(true, 224, modifiers: 1),
            .key(true, 225, modifiers: 3),
            .key(true, 41, modifiers: 3),
            .key(false, 41, modifiers: 3),
            .key(false, 225, modifiers: 1),
            .key(false, 224, modifiers: 0),
        ])
    }

    @Test func `on a whole screen a character no US key has goes as itself, never a paste`() {
        let sent = Sent()
        let input = PhoneDriving(send: { sent.records.append($0) }, paste: { sent.pastes.append($0) }, typesText: true)
        input.type("aé")
        #expect(sent.pastes.isEmpty)
        #expect(sent.records == [.key(true, 4), .key(false, 4), .text("é")])
    }

    @Test func `a text record's bytes are nsl1.ts's, with no masks`() {
        // `encodeInput({ type: 'text', codepoint: 0xe9 }, 7)` from src/shared/video/nsl1.ts
        let hex = NSL1.encodeInput(.text("é"), generation: 7).map { String(format: "%02x", $0) }.joined()
        #expect(hex == "4e534c310103000000000007000000000000001008000000000000e90000000000000000")
    }
}
