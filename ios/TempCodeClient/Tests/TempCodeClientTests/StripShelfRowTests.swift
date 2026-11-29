import Testing
@testable import TempCodeClient

/// The strip's second row (`ThreadStripRules.shelfRow`): in an iPad's desk with a chip in the strip it always stands,
/// empty until a thread settles, so a thread settling during a visit never moves the thread under it; off the desk it
/// follows the shelf's chips, as master does.
@Suite struct StripShelfRowTests {
    @Test func `the desk holds both rows, the second empty until a thread settles`() {
        #expect(ThreadStripRules.shelfRow(split: true, desk: true, shelf: false))
        #expect(ThreadStripRules.shelfRow(split: true, desk: true, shelf: true))
    }

    @Test func `the split under the desk follows its chips, as master`() {
        #expect(ThreadStripRules.shelfRow(split: true, desk: false, shelf: true))
        #expect(!ThreadStripRules.shelfRow(split: true, desk: false, shelf: false))
    }

    @Test func `the stack never draws it`() {
        #expect(!ThreadStripRules.shelfRow(split: false, desk: false, shelf: true))
        #expect(!ThreadStripRules.shelfRow(split: false, desk: true, shelf: true))
    }
}
