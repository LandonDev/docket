import Foundation
import Testing
@testable import TempCodeClient

/// The client package's strings that name the device he holds (docs/IOS-DESIGN.md "Words"): on a phone each says
/// exactly what it said before `ThisDevice`, and on an iPad it names the iPad. Each case runs under a forced kind for
/// its own task, so no other test's strings move.
@Suite struct DeviceWordsStringsTests {
    private func on<T>(_ kind: ThisDevice.Kind, _ read: () throws -> T) rethrows -> T {
        try ThisDevice.$forced.withValue(kind, operation: read)
    }

    @Test func `the unpaired host's note`() {
        #expect(on(.phone) { CrossHost.unpairedNote } == "on a host this phone is not paired with")
        #expect(on(.pad) { CrossHost.unpairedNote } == "on a host this iPad is not paired with")
    }

    @Test func `a host's footer says what the device does on its own`() {
        let status = EnvironmentStatus(transport: .offline)
        #expect(on(.phone) { HostFix.explanation(for: status) } == "The phone tries again when the network returns.")
        #expect(on(.pad) { HostFix.explanation(for: status) } == "The iPad tries again when the network returns.")
    }

    @Test func `Forget says what the device drops`() {
        #expect(on(.phone) { forgetCopy(carrier: "the box", relayed: []) } == "This phone drops its key and stops getting the box’s notifications. Its threads stay there, and the box still lets this phone in until the key is removed there.")
        #expect(on(.pad) { forgetCopy(carrier: "the box", relayed: []) } == "This iPad drops its key and stops getting the box’s notifications. Its threads stay there, and the box still lets this iPad in until the key is removed there.")
    }

    @Test func `an original file the device could not read or hold`() {
        #expect(on(.phone) { OriginalFiles.Failure.notBase64.description } == "The host sent bytes the phone could not read.")
        #expect(on(.phone) { OriginalFiles.Failure.tooBig.description } == "This file is over 50 MB, too big to open on the phone.")
        #expect(on(.pad) { OriginalFiles.Failure.tooBig.description } == "This file is over 50 MB, too big to open on the iPad.")
    }

    @Test func `a reply's words not kept`() {
        #expect(on(.phone) { ReplyDesk.wordsLostLine } == "Not sent. The words were not kept on this iPhone.")
        #expect(on(.pad) { ReplyDesk.wordsLostLine } == "Not sent. The words were not kept on this iPad.")
    }

    @Test @MainActor func `a receipt's scan on the device`() {
        #expect(on(.phone) { Receipt.gone } == "The scan is no longer on this iPhone.")
        #expect(on(.phone) { Receipt.notKept } == "This iPhone could not keep the scan.")
        #expect(on(.phone) { Receipt.noAnswer(from: "Purdue") } == "Purdue's host did not answer. The receipt is kept on this phone.")
        #expect(on(.pad) { Receipt.notKept } == "This iPad could not keep the scan.")
        #expect(on(.pad) { Receipt.noAnswer(from: "Purdue") } == "Purdue's host did not answer. The receipt is kept on this iPad.")
    }

    @Test @MainActor func `the press lines name the device`() {
        #expect(on(.phone) { PressGate.unavailableLine } == "Set a passcode on this iPhone to send from here.")
        #expect(on(.pad) { PressGate.unavailableLine } == "Set a passcode on this iPad to send from here.")
        #expect(on(.phone) { PressLedger.unreadLine } == "Not sent: unlock this iPhone and try again")
        #expect(on(.pad) { PressLedger.unreadLine } == "Not sent: unlock this iPad and try again")
        #expect(on(.phone) { SendWait<String>.line(.keyLost, hostName: "Mac") } == "Not sent: this iPhone’s key can’t send on Mac")
        #expect(on(.pad) { SendWait<String>.line(.keyLost, hostName: "Mac") } == "Not sent: this iPad’s key can’t send on Mac")
        #expect(on(.phone) { WorkHost.refusedLine("Mac") } == "Mac refused this iPhone’s key.")
        #expect(on(.pad) { WorkHost.refusedLine("Mac") } == "Mac refused this iPad’s key.")
    }

    @Test func `a share's files and its host`() {
        #expect(on(.phone) { ShareSummary.hostGone } == "That computer is no longer on this phone.")
        #expect(on(.pad) { ShareSummary.hostGone } == "That computer is no longer on this iPad.")
    }

    @Test func `the key store's failure`() {
        #expect(on(.phone) { SignInWords.refusal(.keyStore("full"), link: true) } == "This phone could not keep the key. Try again.")
        #expect(on(.pad) { SignInWords.refusal(.keyStore("full"), link: true) } == "This iPad could not keep the key. Try again.")
    }
}
