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

    // The one test that sets the kind, so no other reads it mid-change; it puts the phone back.
    @Test func `unset it answers the phone's words, and once set the device's`() {
        #expect(ThisDevice.kind == .phone)
        #expect(ThisDevice.thisDevice == "this iPhone")
        ThisDevice.set(.pad)
        defer { ThisDevice.set(.phone) }
        #expect(ThisDevice.kind == .pad)
        #expect(ThisDevice.thisDevice == "this iPad")
        #expect(ThisDevice.thisPhone == "this iPad")
        #expect(ThisDevice.name == "iPad")
    }
}
