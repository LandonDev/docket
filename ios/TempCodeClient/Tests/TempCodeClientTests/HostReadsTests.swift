import Testing
@testable import TempCodeClient

@Suite struct HostReadsTests {
    @Test func `a page drawn before the link is up waits for it, and one that has rows keeps them`() {
        #expect(HostReads.turn(.open, holds: false) == .now)
        #expect(HostReads.turn(.open, holds: true) == .now)
        #expect(HostReads.turn(.connecting, holds: false) == .afterPatience)
        #expect(HostReads.turn(.suspended, holds: false) == .afterPatience)
        // A client starts out `offline`, before its first try.
        #expect(HostReads.turn(.offline, holds: false) == .afterPatience)
        #expect(HostReads.turn(.connecting, holds: true) == .keep)
    }

    @Test func `a refused key is asked at once, so the page says why`() {
        #expect(HostReads.turn(.unauthorized, holds: false) == .now)
        #expect(HostReads.turn(.unauthorized, holds: true) == .keep)
    }
}
