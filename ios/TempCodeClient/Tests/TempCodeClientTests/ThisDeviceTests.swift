import Foundation
import Testing
@testable import TempCodeClient

/// The words that name the device he holds (docs/IOS-DESIGN.md "Words").
@Suite struct ThisDeviceTests {
    @Test func `a phone says the phone's words`() {
        #expect(ThisDevice.thisDevice(.phone) == "this iPhone")
        #expect(ThisDevice.thisPhone(.phone) == "this phone")
        #expect(ThisDevice.name(.phone) == "iPhone")
    }

    @Test func `an iPad says the iPad's, both ways the phone names itself`() {
        #expect(ThisDevice.thisDevice(.pad) == "this iPad")
        #expect(ThisDevice.thisPhone(.pad) == "this iPad")
        #expect(ThisDevice.name(.pad) == "iPad")
    }

    @Test func `the owner's check is named by its sensor, else the passcode`() {
        #expect(ThisDevice.biometry(.faceID) == "Face ID")
        #expect(ThisDevice.biometry(.touchID) == "Touch ID")
        #expect(ThisDevice.biometry(.none) == "your passcode")
    }

    @Test func `a store answers the phone's kind until it is set`() {
        let store = ThisDevice.Store()
        #expect(store.kind == .phone)
        store.set(.pad)
        #expect(store.kind == .pad)
    }

    @Test func `unset, the app's kind is the phone's; a task's forced kind wins over it`() {
        ThisDevice.$forced.withValue(nil) { #expect(ThisDevice.thisDevice == "this iPhone") }
        ThisDevice.$forced.withValue(.pad) {
            #expect(ThisDevice.kind == .pad)
            #expect(ThisDevice.thisDevice == "this iPad")
            #expect(ThisDevice.thisPhone == "this iPad")
            #expect(ThisDevice.name == "iPad")
            #expect(ThisDevice.thePhone == "the iPad")
        }
    }

    @Test func `a sentence opens with the words capitalised`() {
        ThisDevice.$forced.withValue(.phone) {
            #expect(ThisDevice.Opening.thisPhone == "This phone")
            #expect(ThisDevice.Opening.thisDevice == "This iPhone")
            #expect(ThisDevice.Opening.thePhone == "The phone")
        }
        ThisDevice.$forced.withValue(.pad) {
            #expect(ThisDevice.Opening.thisPhone == "This iPad")
            #expect(ThisDevice.Opening.thisDevice == "This iPad")
            #expect(ThisDevice.Opening.thePhone == "The iPad")
        }
    }
}
