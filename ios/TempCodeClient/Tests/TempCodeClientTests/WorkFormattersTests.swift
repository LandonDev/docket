import Foundation
import Testing
@testable import TempCodeClient

/// Work's kept date formatters (Work/WorkFormatters.swift): one formatter per form, the same words as a fresh one.
@Suite struct WorkFormattersTests {
    private let utc = TimeZone(identifier: "UTC")!

    @Test func anISOTimeReadsWithAndWithoutFractions() {
        #expect(WorkFormatters.iso("2026-11-20T14:00:00-05:00")?.timeIntervalSince1970 == 1_795_201_200)
        #expect(abs((WorkFormatters.iso("2026-11-20T19:00:00.250Z")?.timeIntervalSince1970 ?? 0) - 1_795_201_200.25) < 0.001)
        #expect(WorkFormatters.iso("not a time") == nil)
    }

    @Test func aFormIsMadeOnceAndKept() {
        let day = WorkFormatters.fixed("yyyy-MM-dd", timeZone: utc)
        #expect(day === WorkFormatters.fixed("yyyy-MM-dd", timeZone: utc))
        #expect(day.string(from: Date(timeIntervalSince1970: 0)) == "1970-01-01")
        let clock = WorkFormatters.template("jmm", locale: Locale(identifier: "en_US"), timeZone: utc)
        #expect(clock === WorkFormatters.template("jmm", locale: Locale(identifier: "en_US"), timeZone: utc))
        #expect(clock.string(from: Date(timeIntervalSince1970: 50_400)).replacingOccurrences(of: "\u{202F}", with: " ") == "2:00 PM")
    }
}
