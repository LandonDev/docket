// The desktop's src/shared/etaWords.test.ts, case for case.

import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private let MIN = 60_000
private let HOUR = 60 * MIN

/// JavaScript's `Date.UTC`: the month counts from 0, so the dates read as the desktop's test writes them.
private func utc(_ year: Int, _ month: Int, _ day: Int, _ hour: Int = 0, _ minute: Int = 0, _ second: Int = 0) -> Int {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(identifier: "UTC")!
    let date = cal.date(from: DateComponents(year: year, month: month + 1, day: day, hour: hour, minute: minute, second: second))!
    return Int(date.timeIntervalSince1970) * 1000
}

/// Monday 2026-12-07, 3:00 PM Central (21:00 UTC).
private let NOW = utc(2026, 11, 7, 21, 0)
private let CT = TimeZone(identifier: "America/Chicago")!
private let NY = TimeZone(identifier: "America/New_York")!
private let LONDON = TimeZone(identifier: "Europe/London")!
private let KOLKATA = TimeZone(identifier: "Asia/Kolkata")!
private let LORD_HOWE = TimeZone(identifier: "Australia/Lord_Howe")!

private func dueClock(_ at: Int, _ now: Int, _ zone: TimeZone) -> String { EtaWords.dueClock(at, now: now, zone: zone) }
private func etaWords(_ at: Int, _ now: Int, _ zone: TimeZone) -> String { EtaWords.about(at, now: now, zone: zone) }
private func rangeWords(_ low: Int, _ high: Int, _ now: Int, _ zone: TimeZone) -> String { EtaWords.rangeWords(low, high, now: now, zone: zone) }
private func clockWords(_ at: Int, _ now: Int, _ zone: TimeZone) -> String { EtaWords.clockWords(at, now: now, zone: zone) }
/// `/^<time> \S+/`: the time, then a zone's name.
private func saysZone(_ words: String, after time: String) -> Bool {
    words.hasPrefix(time) && words.count > time.count && !words.dropFirst(time.count).first!.isWhitespace
}

/// The desktop test's mulberry32, bit for bit (Int32 arithmetic as `Math.imul` and `>>>` do it), so the generator
/// draws the same instants on both sides.
private struct Mulberry32 {
    var seed: Int32
    private static func ushr(_ x: Int32, _ n: UInt32) -> Int32 { Int32(bitPattern: UInt32(bitPattern: x) >> n) }
    mutating func next() -> Double {
        seed = seed &+ 0x6d2b_79f5
        var t = (seed ^ Self.ushr(seed, 15)) &* (1 | seed)
        t = (t &+ ((t ^ Self.ushr(t, 7)) &* (61 | t))) ^ t
        return Double(UInt32(bitPattern: t ^ Self.ushr(t, 14))) / 4_294_967_296
    }
}

private func held(_ title: String, _ more: Int, _ why: BatchEta.HeldBy.Why) -> BatchEta.HeldBy { BatchEta.HeldBy(title: title, more: more, why: why) }

@Suite struct EtaWordsTests {
    @Test("says a time on a 12-hour clock in the zone given, never the host own") func zoneGiven() {
        #expect(etaWords(NOW + 40 * MIN, NOW, CT) == "about 3:40 PM")
        #expect(etaWords(NOW + 40 * MIN, NOW, NY) == "about 4:40 PM")
        #expect(etaWords(NOW + 40 * MIN, NOW, LONDON) == "about 9:40 PM")
    }

    @Test("says a time something is due by how far off it is: the minute, five minutes, then the hour from twelve hours off") func dueByDistance() {
        #expect(dueClock(NOW + 43 * MIN, NOW, CT) == "3:45 PM")
        #expect(dueClock(NOW + 13 * MIN, NOW, CT) == "3:13 PM")
        #expect(dueClock(NOW - 5 * MIN, NOW, CT) == "3:00 PM")
        // Eleven hours off keeps its minutes; from twelve the hour alone is said, today or another day.
        #expect(dueClock(NOW + 11 * HOUR + 42 * MIN, NOW, CT) == "Tue 2:40 AM")
        #expect(dueClock(NOW + 18 * HOUR + 15 * MIN, NOW, CT) == "Tue 9 AM")
        #expect(dueClock(NOW + 42 * HOUR + 40 * MIN, NOW, CT) == "Wed 10 AM")
        #expect(dueClock(NOW - 6 * HOUR + 13 * HOUR + 20 * MIN, NOW - 6 * HOUR, CT) == "10 PM")
        // Past six days, the date, day first as every other day is.
        #expect(dueClock(NOW + 6 * 24 * HOUR, NOW, CT) == "Sun 3 PM")
        #expect(dueClock(NOW + 9 * 24 * HOUR, NOW, CT) == "Dec 16, 3 PM")
        // A zone half an hour off the epoch's hours rounds on its own clock: 6:40 PM tomorrow in Kolkata is 7 PM there.
        let kolkata = utc(2026, 11, 7, 3, 30)
        #expect(dueClock(utc(2026, 11, 8, 13, 10), kolkata, KOLKATA) == "Tue 7 PM")
        #expect(dueClock(utc(2026, 11, 8, 12, 55), kolkata, KOLKATA) == "Tue 6 PM")
        // Rounded once, from the instant itself: 6:28 PM is 6 PM, never 6:30 and then 7.
        #expect(dueClock(utc(2026, 11, 8, 12, 58), kolkata, KOLKATA) == "Tue 6 PM")
        #expect(dueClock(utc(2026, 11, 8, 13, 0), kolkata, KOLKATA) == "Tue 7 PM")
        // New York's clocks go forward an hour on March 14, 2027: 1:40 AM plus twenty minutes is 3:00 AM there.
        #expect(dueClock(utc(2027, 2, 14, 6, 40), utc(2027, 2, 12, 15, 0), NY) == "Sun 3 AM")
        // Lord Howe's go forward half an hour at 2:00 AM on October 4, 2026: 1:40 AM plus twenty minutes is 2:30 AM
        // there, which is no whole hour, so the minutes are kept.
        #expect(dueClock(utc(2026, 9, 3, 15, 10), utc(2026, 9, 2, 0, 0), LORD_HOWE) == "Sun 1:40 AM")
    }

    @Test("never rounds a time out of its own local day (the design council, round 6)") func ownLocalDay() {
        // Sol: read on Monday, December 7 in Chicago, an instant at Tuesday 11:35 PM said "Wed 12 AM" in the column.
        let tue = utc(2026, 11, 9, 5, 35)
        #expect(dueClock(tue, NOW, CT) == "Tue 11:35 PM")
        #expect(etaWords(tue, NOW, CT) == "about Tue 11:35 PM")
        // Six days on at 11:35 PM is still that day, never the seventh day's date.
        let ny = utc(2026, 11, 7, 15, 0)
        #expect(dueClock(utc(2026, 11, 14, 4, 35), ny, NY) == "Sun 11:35 PM")
        #expect(dueClock(utc(2026, 11, 14, 4, 25), ny, NY) == "Sun 11 PM")
        // Today's last minutes stay today's: 11:50 PM fourteen hours off, and 11:58 PM an hour off.
        #expect(dueClock(utc(2026, 11, 8, 4, 50), ny, NY) == "11:50 PM")
        #expect(dueClock(NOW + 8 * HOUR + 58 * MIN, NOW, CT) == "11:58 PM")
        #expect(dueClock(NOW + 8 * HOUR + 59 * MIN + 40_000, NOW + 8 * HOUR + 50 * MIN, CT) == "11:59 PM")
    }

    @Test("never says a later time as an earlier one where the rounding changes (Sol, the reading read)") func neverBackwards() {
        // 9:20 AM: a row due 9:19 PM read "9:20 PM" over one due 9:20 PM, twelve hours off to the second, reading "9 PM".
        let morning = utc(2026, 11, 7, 15, 20)
        #expect(dueClock(morning + 12 * HOUR - MIN, morning, CT) == "9:20 PM")
        #expect(dueClock(morning + 12 * HOUR, morning, CT) == "9:20 PM")
        #expect(rangeWords(morning + 12 * HOUR - MIN, morning + 12 * HOUR, morning, CT) == "9:20 PM")
        #expect(dueClock(morning + 12 * HOUR + 9 * MIN, morning, CT) == "9:30 PM")
        #expect(dueClock(morning + 12 * HOUR + 11 * MIN, morning, CT) == "10 PM")
        // 9:11 AM: 9:41:00 read "9:41 AM" over 9:41:01 reading "9:40 AM".
        let at911 = utc(2026, 11, 7, 15, 11)
        #expect(dueClock(at911 + 30 * MIN, at911, CT) == "9:41 AM")
        #expect(dueClock(at911 + 30 * MIN + 1_000, at911, CT) == "9:41 AM")
        #expect(dueClock(at911 + 31 * MIN, at911, CT) == "9:42 AM")
        #expect(dueClock(at911 + 32 * MIN, at911, CT) == "9:45 AM")
        // 11:39 AM: 11:38 PM read "11:40 PM" over 11:39 PM, twelve hours off and kept to the minute before midnight.
        let noon = utc(2026, 11, 7, 17, 39)
        #expect(dueClock(noon + 12 * HOUR - MIN, noon, CT) == "11:38 PM")
        #expect(dueClock(noon + 12 * HOUR, noon, CT) == "11:39 PM")
        #expect(rangeWords(noon + 12 * HOUR - MIN, noon + 12 * HOUR, noon, CT) == "11:38 to 11:39 PM")
        // Five minutes are kept where they stay in order: at 9:39 AM, 9:38 PM is "9:40 PM" under a first hour of 10 PM.
        let at939 = utc(2026, 11, 7, 15, 39)
        #expect(dueClock(at939 + 12 * HOUR - MIN, at939, CT) == "9:40 PM")
        #expect(dueClock(at939 + 12 * HOUR, at939, CT) == "10 PM")
        // Every minute of the next forty hours, read at a spread of moments: the instant said never goes back.
        let moments = [NOW, morning, at911 + 17_000, noon] + (0..<24).map { NOW + $0 * 61 * MIN + $0 * 7_000 }
        for now in moments {
            var last = 0
            for ahead in stride(from: 0, through: 40 * HOUR, by: MIN) {
                let said = EtaWords.dueAt(now + ahead, now: now, zone: CT)
                #expect(said >= last)
                last = said
            }
        }
    }

    @Test("says which of the two a time is in the hour that comes twice (Sol, the third read)") func hourTwice() {
        // Read Saturday, November 6, 2027 at 2:10 PM: the clocks go back that night. 1:55 AM before the change, then
        // 1:10 AM after it, fifteen minutes later, read "Sun 1:55 to 1:10 AM".
        let sat = utc(2027, 10, 6, 19, 10)
        let before = utc(2027, 10, 7, 6, 55)
        let after = utc(2027, 10, 7, 7, 10)
        #expect(dueClock(before, sat, CT) == "Sun 1:55 AM CDT")
        #expect(dueClock(after, sat, CT) == "Sun 1:10 AM CST")
        #expect(rangeWords(before, after, sat, CT) == "Sun 1:55 AM CDT to Sun 1:10 AM CST")
        // Any other hour says no zone.
        #expect(dueClock(utc(2027, 10, 7, 9, 10), sat, CT) == "Sun 3 AM")
        #expect(dueClock(utc(2027, 10, 7, 5, 10), sat, CT) == "Sun 12:10 AM")
    }

    @Test("keeps the minutes as they are when the hour would be another day (Sol, the reading read)") func hourAnotherDay() {
        // Read on Monday: Tuesday 11:37 PM and 11:57 PM, whose nearest hour is Wednesday's midnight.
        #expect(dueClock(utc(2026, 11, 9, 5, 37), NOW, CT) == "Tue 11:37 PM")
        #expect(dueClock(utc(2026, 11, 9, 5, 57), NOW, CT) == "Tue 11:57 PM")
    }

    @Test("says why there is no finish, the name apart from what happened to it") func noFinish() {
        #expect(EtaWords.noFinishWords(held("iPad layout", 0, .noTime)) == "No finish yet: iPad layout has no estimate")
        #expect(EtaWords.noFinishWords(held("iPad layout", 2, .noTime)) == "No finish yet: iPad layout and 2 more have no estimate")
        #expect(EtaWords.noFinishWords(held("Tests", 0, .failed)) == "No finish yet: Tests failed")
        #expect(EtaWords.noFinishWords(held("Foundation", 0, .missing)) == "No finish yet: no thread is called Foundation")
        #expect(EtaWords.noFinishWords(held("Foundation", 1, .missing)) == "No finish yet: no thread is called Foundation or 1 more")
        #expect(EtaWords.noFinishParts(held("Tests", 0, .failed)) == EtaWords.NoFinishParts(lead: "No finish yet: ", title: "Tests", tail: " failed"))
    }

    @Test("says one instant in the same words in a column and in a line (the design council, round 6)") func columnAndLine() {
        // Opus's table: read at 11:50 PM on December 7 in Chicago. The column said "Tue 12 AM", "Tue 2 AM", "Tue 2 AM"
        // and "Wed 11 AM" against a head of "about 12:20 AM tomorrow", "about 1:40 AM tomorrow" and so on.
        let late = utc(2026, 11, 8, 5, 50)
        let table: [(Int, String)] = [
            (utc(2026, 11, 8, 6, 20), "Tue 12:20 AM"),
            (utc(2026, 11, 8, 7, 40), "Tue 1:40 AM"),
            (utc(2026, 11, 8, 8, 25), "Tue 2:25 AM"),
            (utc(2026, 11, 9, 17, 10), "Wed 11 AM")
        ]
        for (at, column) in table {
            #expect(dueClock(at, late, CT) == column)
            #expect("Done \(etaWords(at, late, CT))" == "Done about \(column)")
        }
        #expect(!table.map { etaWords($0.0, late, CT) }.joined(separator: " ").contains("tomorrow"))
    }

    @Test("says how far a finish has slipped, in a line and as a row fact, and nothing when it has not") func slipped() {
        #expect(EtaWords.laterWords(slip: 45 * MIN) == "45 min later than planned")
        #expect(EtaWords.laterWords(slip: 80 * MIN) == "1 hr 20 min later than planned")
        #expect(EtaWords.laterWords(slip: nil) == "")
        #expect(EtaWords.laterWords(slip: 20_000) == "")
        #expect(EtaWords.lateFact(slip: 20 * MIN) == "20 min late")
        // Sol, round 7: promised 8:45, now due 10:00. The number is the new time less the promise, the same in a line
        // and in a row: the reader takes it from the time shown and has the plan.
        let slipped = (at: utc(2026, 11, 7, 16, 0), slip: 75 * MIN)
        #expect("Done \(EtaWords.etaLine(at: slipped.at, slip: slipped.slip, now: utc(2026, 11, 7, 15, 0), zone: CT))" == "Done about 10:00 AM, 1 hr 15 min later than planned")
        #expect(EtaWords.lateFact(slip: slipped.slip) == "1 hr 15 min late")
        #expect(EtaWords.lateFact(slip: nil) == "")
        #expect(EtaWords.lateFact(slip: nil) == "")
    }

    @Test("takes a time whose moment passed two minutes ago as no time at all") func live() {
        // Sol: a 9:15 estimate that outlives a sleep until 9:30 was said as "Done about 9:30 AM".
        #expect(EtaWords.etaLive(at: NOW - 15 * MIN, now: NOW) == false)
        #expect(EtaWords.etaLive(at: NOW - 2 * MIN, now: NOW) == false)
        #expect(EtaWords.etaLive(at: NOW - MIN, now: NOW) == true)
        #expect(EtaWords.etaLive(at: NOW + MIN, now: NOW) == true)
        #expect(EtaWords.etaLive(at: nil, now: NOW) == false)
    }

    @Test("says late first in a hover") func hover() {
        let eta = Eta(at: NOW + 30 * MIN, low: NOW + 20 * MIN, high: NOW + 75 * MIN, asOf: NOW, basis: EtaBasis(from: .measured, samples: 12))
        #expect(EtaWords.etaHover(eta, now: NOW, zone: CT) == "Likely 3:20 to 4:15 PM. From its last 12 runs.")
        let late = Eta(at: eta.at, low: eta.low, high: eta.high, asOf: eta.asOf, slip: 20 * MIN, basis: eta.basis)
        #expect(EtaWords.etaHover(late, now: NOW, zone: CT) == "20 min later than planned. Likely 3:20 to 4:15 PM. From its last 12 runs.")
    }

    @Test("rounds to five minutes when more than half an hour off, to the minute when nearer") func fiveOrMinute() {
        #expect(etaWords(NOW + 43 * MIN, NOW, CT) == "about 3:45 PM")
        #expect(etaWords(NOW + 13 * MIN, NOW, CT) == "about 3:13 PM")
    }

    @Test("names another day one way, day first: the weekday, then the date") func anotherDay() {
        #expect(etaWords(NOW + 18 * HOUR + 15 * MIN, NOW, CT) == "about Tue 9 AM")
        #expect(etaWords(NOW + 42 * HOUR + 15 * MIN, NOW, CT) == "about Wed 9 AM")
        #expect(etaWords(NOW + 9 * 24 * HOUR, NOW, CT) == "about Dec 16, 3 PM")
        // 11:30 PM Central is the same day there, the next day in UTC.
        #expect(clockWords(NOW + 17 * HOUR / 2, NOW, CT) == "11:30 PM")
        #expect(clockWords(NOW + 19 * HOUR / 2, NOW, CT) == "Tue 12:30 AM")
        #expect(clockWords(NOW + 9 * 24 * HOUR + 7 * MIN, NOW, CT) == "Dec 16, 3:07 PM")
    }

    @Test("never says a time long past, and says one that has just passed as it was (the design council, round 7)") func neverPast() {
        #expect(etaWords(NOW - 20 * MIN, NOW, CT) == "about 3:00 PM")
        // Sol: at 9:11 a held 9:10 read 9:11, a time nobody gave. For the two minutes it still stands it reads 9:10.
        let nine11 = utc(2026, 11, 7, 15, 11)
        let held = utc(2026, 11, 7, 15, 10)
        #expect(EtaWords.etaLive(at: held, now: nine11) == true)
        #expect(dueClock(held, nine11, CT) == "9:10 AM")
        #expect(etaWords(held, nine11 + 50_000, CT) == "about 9:10 AM")
        #expect(EtaWords.dueAt(held, now: nine11, zone: CT) == held)
        // Past the two minutes nothing draws it (`etaLive`); whoever asks anyway is never told a time gone by.
        #expect(EtaWords.etaLive(at: held, now: held + 2 * MIN) == false)
        #expect(dueClock(held, held + 2 * MIN, CT) == "9:12 AM")
    }

    @Test("says the day of a time just passed on the day before: at midnight two days do not read as one (Sol, the read of round 7)") func dayBefore() {
        // Read at Tuesday 12:00:30 AM. Monday's 11:59 PM still stands for its two minutes; so does tonight's 11:59 PM.
        let midnight = utc(2026, 11, 8, 6, 0, 30)
        let lastNight = utc(2026, 11, 8, 5, 59)
        let tonight = utc(2026, 11, 9, 5, 59)
        #expect(EtaWords.etaLive(at: lastNight, now: midnight) == true)
        #expect(dueClock(lastNight, midnight, CT) == "Dec 7, 11:59 PM")
        #expect(dueClock(tonight, midnight, CT) == "11:59 PM")
        #expect(rangeWords(lastNight, tonight, midnight, CT) == "Dec 7, 11:59 PM to 11:59 PM")
        // By its date, not its weekday: next Monday's 11:59 PM reads "Mon 11:59 PM".
        #expect(dueClock(lastNight + 7 * 24 * HOUR, midnight, CT) == "Mon 11:59 PM")
    }

    @Test("says a time in the device zone as it is now when none is named (the council, round 8)") func deviceZone() {
        // The desktop's case moves the process from Chicago to New York and reads 9:30 AM, then 10:30 AM: a formatter
        // made before the move held the old zone. Here no formatter or calendar is kept between calls, and the zone
        // left out is the one that follows the device (`autoupdatingCurrent`). The tests of this package run side by
        // side in one process, so this one does not move the process's zone: it holds the words with no zone named
        // to the device's zone at this moment, and a named zone to itself.
        let at = utc(2026, 11, 7, 15, 30)
        #expect(EtaWords.dueClock(at, now: at - HOUR) == EtaWords.dueClock(at, now: at - HOUR, zone: .current))
        #expect(EtaWords.about(at, now: at - HOUR) == EtaWords.about(at, now: at - HOUR, zone: .current))
        #expect(EtaWords.dueClock(at, now: at - HOUR, zone: CT) == "9:30 AM")
        #expect(EtaWords.dueClock(at, now: at - HOUR, zone: NY) == "10:30 AM")
    }

    @Test("says a range whose ends round to one instant as that instant, once (Sol, the second read)") func rangeOneInstant() {
        // Read at 9:00 AM: 8:59 PM rounds to 9:00 PM by five minutes, 9:00 PM is twelve hours off and reads to the hour.
        let nine = utc(2026, 11, 7, 15, 0)
        #expect(rangeWords(nine + 12 * HOUR - MIN, nine + 12 * HOUR, nine, CT) == "9 PM")
        #expect(EtaWords.dueAt(nine + 12 * HOUR - MIN, now: nine, zone: CT) == EtaWords.dueAt(nine + 12 * HOUR, now: nine, zone: CT))
    }

    @Test("says which of the two a time is where the clocks change by half an hour (the design council, round 7)") func halfHourTwice() {
        // Sol: Australia/Lord_Howe, April 4, 2027. At 2:00 AM the clocks go back to 1:30 AM, so 1:30 to 2:00 comes
        // twice. 14:50 UTC is 1:50 AM before the change, 15:10 UTC is 1:40 AM after it: twenty minutes later, read earlier.
        let LH = LORD_HOWE
        let read = utc(2027, 3, 3, 10, 0)
        let before = utc(2027, 3, 3, 14, 50)
        let after = utc(2027, 3, 3, 15, 10)
        let (a, b) = (dueClock(before, read, LH), dueClock(after, read, LH))
        #expect(saysZone(a, after: "Sun 1:50 AM "))
        #expect(saysZone(b, after: "Sun 1:40 AM "))
        #expect(a.dropFirst(12) != b.dropFirst(12))
        // The half hour before it comes once, and so does the one after: no zone said.
        #expect(dueClock(utc(2027, 3, 3, 14, 20), read, LH) == "Sun 1:20 AM")
        #expect(dueClock(utc(2027, 3, 3, 15, 40), read, LH) == "Sun 2:10 AM")
    }

    @Test("says one instant one way and never a later time as an earlier one, in any zone on any night (a generator)") func generator() {
        // The plain rules a reader holds a time to, on random instants: every zone with a clock change of its own kind
        // (an hour, half an hour, at midnight), a zone a quarter hour off the hour, the nights the clocks change, the
        // minutes round midnight, and times from just passed to ten days off. The same draws as the desktop's.
        var random = Mulberry32(seed: 20_261_207)
        func int(_ lo: Int, _ hi: Int) -> Int { lo + Int((random.next() * Double(hi - lo + 1)).rounded(.down)) }
        let zones = ["America/Chicago", "Australia/Lord_Howe", "Asia/Kolkata", "Asia/Kathmandu", "Pacific/Chatham", "America/St_Johns", "America/Santiago", "America/Havana", "Europe/London", "UTC"]
        // Clock changes of 2027 (UTC): Chicago's two, Lord Howe's two, Santiago's at its midnight, London's, Chatham's.
        let nights = [utc(2027, 2, 14, 8), utc(2027, 10, 7, 7), utc(2027, 3, 3, 15), utc(2027, 9, 2, 15, 30), utc(2027, 3, 4, 3), utc(2027, 8, 5, 4), utc(2027, 2, 28, 1), utc(2027, 9, 31, 1), utc(2027, 3, 3, 14), utc(2027, 11, 31, 23, 59)]
        let spans = [3 * MIN, 3 * MIN, 40 * MIN, 3 * HOUR, 13 * HOUR, 30 * HOUR, 10 * 24 * HOUR]
        // Half the reads are in the minutes round a midnight of the zone read in (the hour of a UTC day it falls on).
        let midnights: [String: Double] = ["America/Chicago": 6, "Australia/Lord_Howe": 13.5, "Asia/Kolkata": 18.5, "Asia/Kathmandu": 18.25, "Pacific/Chatham": 10.25, "America/St_Johns": 3.5, "America/Santiago": 3, "America/Havana": 5, "Europe/London": 0, "UTC": 0]
        var faults: [String] = []
        var round = 0
        while round < 400 && faults.count < 5 {
            defer { round += 1 }
            let name = zones[int(0, zones.count - 1)]
            let zone = TimeZone(identifier: name)!
            let now: Int
            if random.next() < 0.5 {
                let day = utc(2027, int(0, 11), int(1, 28))
                now = day + Int(midnights[name]! * Double(HOUR)) + int(-90, 90) * 1_000
            } else {
                let night = nights[int(0, nights.count - 1)]
                let minutes = int(-30 * 60, 6 * 60)
                now = night + minutes * MIN + int(0, 59) * 1_000
            }
            let span = spans[int(0, spans.count - 1)]
            let drawn = (0..<40).map { _ in now + int(-110, span / 1_000) * 1_000 }
            // And the same clock time a day and a week on from each time near now: where two days could read as one.
            let near = drawn.filter { abs($0 - now) <= 5 * MIN }
            let times = (drawn + near.map { $0 + 24 * HOUR } + near.map { $0 + 7 * 24 * HOUR }).sorted()
            var said: [String: Int] = [:]
            var last = Int.min
            var before: Int?
            for at in times {
                let words = dueClock(at, now, zone)
                let instant = EtaWords.dueAt(at, now: now, zone: zone)
                let where_ = "\(name), read \(now), time \(at)"
                // One function says it, in a column and in a line; a range of one time is that time.
                if etaWords(at, now, zone) != "about \(words)" { faults.append("\(where_): the line and the column differ") }
                if EtaWords.etaLine(at: at, slip: nil, now: now, zone: zone) != "about \(words)" { faults.append("\(where_): a row's end says another time") }
                if rangeWords(at, at, now, zone) != words { faults.append("\(where_): a range of one time reads \(rangeWords(at, at, now, zone)), not \(words)") }
                // Nor is one instant given two names in a range from the time before it.
                if let before, EtaWords.dueAt(before, now: now, zone: zone) == instant, rangeWords(before, at, now, zone).contains(" to ") {
                    faults.append("\(where_): a range of one instant reads \(rangeWords(before, at, now, zone))")
                }
                before = at
                // Two instants never read the same, and a later one never reads as an earlier instant.
                if let other = said[words], other != instant { faults.append("\(where_): \"\(words)\" is said of two instants") }
                said[words] = instant
                if instant < last { faults.append("\(where_): reads earlier than a time before it") }
                last = instant
                // What is said is on the minute, never before the time itself has been gone two minutes, and a time just passed is itself.
                if instant % MIN != 0 { faults.append("\(where_): not on the minute") }
                if instant <= now - 2 * MIN - MIN { faults.append("\(where_): a time long gone is said") }
                // (To its own minute: the last one of a day is not rounded into the next day.)
                if at <= now && at > now - 2 * MIN && abs(instant - at) >= MIN { faults.append("\(where_): a time just passed reads as another") }
                // Half an hour off or less it is to the minute; never more than half an hour from the time itself.
                if abs(instant - max(at, now - 2 * MIN)) > 30 * MIN { faults.append("\(where_): said \(Double(instant - at) / Double(MIN)) min off") }
            }
        }
        #expect(faults == [])
    }

    @Test("says a late time with how late and the new time") func lateLine() {
        // One number, one wording, the board's own: the new time, then how much later than planned it is.
        #expect(EtaWords.etaLine(at: NOW + 10 * MIN, slip: 20 * MIN, now: NOW, zone: CT) == "about 3:10 PM, 20 min later than planned")
        #expect(EtaWords.etaLine(at: NOW + 60 * MIN, slip: 75 * MIN, now: NOW, zone: CT) == "about 4:00 PM, 1 hr 15 min later than planned")
        #expect(EtaWords.etaLine(at: NOW + 10 * MIN, slip: nil, now: NOW, zone: CT) == "about 3:10 PM")
    }

    @Test("says a length in minutes, then hours") func lengths() {
        #expect(EtaWords.durationWords(20_000) == "1 min")
        #expect(EtaWords.durationWords(8 * MIN) == "8 min")
        #expect(EtaWords.durationWords(80 * MIN) == "1 hr 20 min")
        #expect(EtaWords.durationWords(3 * HOUR + 7 * MIN) == "3 hr")
    }

    @Test("says a range once where both ends share the half of the day") func ranges() {
        #expect(rangeWords(NOW + 20 * MIN, NOW + 75 * MIN, NOW, CT) == "3:20 to 4:15 PM")
        #expect(rangeWords(NOW - 4 * HOUR + 40 * MIN, NOW + 70 * MIN, NOW - 4 * HOUR, CT) == "11:40 AM to 4:10 PM")
        #expect(rangeWords(NOW + 6 * HOUR, NOW + 10 * HOUR, NOW, CT) == "9:00 PM to Tue 1:00 AM")
        #expect(rangeWords(NOW + 10 * HOUR, NOW + 11 * HOUR, NOW, CT) == "Tue 1:00 to 2:00 AM")
        #expect(rangeWords(NOW + 18 * HOUR, NOW + 23 * HOUR, NOW, CT) == "Tue 9 AM to 2 PM")
    }

    @Test("says what a time rests on, with the waits it counts") func basis() {
        #expect(EtaWords.basisWords(EtaBasis(from: .estimates, samples: 23, ratio: 1.4), now: NOW, zone: CT) == "From its own estimates, which have run 40% over (23 judged).")
        #expect(EtaWords.basisWords(EtaBasis(from: .estimates, samples: 0), now: NOW, zone: CT) == "From its own estimates, not yet judged against a finished step.")
        // A persistent turn with no minutes of its own: the time is the end of its day.
        #expect(EtaWords.basisWords(EtaBasis(from: .history, samples: 40, budget: true), now: NOW, zone: CT) == "A persistent turn may run a day: this is when that day ends.")
        #expect(EtaWords.basisWords(EtaBasis(from: .history, samples: 40, budget: false), now: NOW, zone: CT) == "From 40 finished steps and threads like it, and its pace so far.")
        #expect(
            EtaWords.basisWords(EtaBasis(from: .history, samples: 412, waits: [EtaWait(kind: .gateQueue, ms: 16 * MIN, ahead: 2)]), now: NOW, zone: CT)
                == "From hundreds of finished steps and threads like it, and its pace so far. Counts 16 min in the test queue behind 2."
        )
        #expect(EtaWords.basisWords(EtaBasis(from: .history, samples: 9, waits: [EtaWait(kind: .limit, ms: HOUR, until: NOW + HOUR)]), now: NOW, zone: CT).contains("a usage limit until 4:00 PM"))
        #expect(EtaWords.basisWords(EtaBasis(from: .history, samples: 9, noLimit: 80 * MIN), now: NOW, zone: CT) == "From 9 finished steps and threads like it, and its pace so far. Its review has no round limit, so it may run well past this.")
        let eta = Eta(at: NOW + 40 * MIN, low: NOW + 20 * MIN, high: NOW + 75 * MIN, asOf: NOW, basis: EtaBasis(from: .measured, samples: 4))
        #expect(EtaWords.etaTitle(eta, now: NOW, zone: CT) == "Likely 3:20 to 4:15 PM. From its last 4 runs.")
    }

    @Test("says a moved time in one plain line with its cause") func moved() {
        #expect(EtaWords.etaMoveWords(eta: NOW + 70 * MIN, was: NOW + 20 * MIN, why: .gateFailed, now: NOW, zone: CT) == "Now about 4:10 PM: a check failed before merge")
        // The host writes the cause with no time in it; the reader adds the time in its own zone.
        #expect(EtaWords.moveCause(.stepLate, step: "Review") == "\"Review\" is taking longer than expected")
        #expect(EtaWords.moveCause(.gateFailed).allSatisfy { !$0.isNumber })
        #expect(EtaWords.etaMoveWords(eta: NOW + 70 * MIN, why: .stepLate, text: EtaWords.moveCause(.stepLate, step: "Review"), now: NOW, zone: CT) == "Now about 4:10 PM: \"Review\" is taking longer than expected")
        #expect(EtaWords.etaMoveWords(eta: NOW + 70 * MIN, why: .stepLate, text: EtaWords.moveCause(.stepLate, step: "Review"), now: NOW, zone: NY) == "Now about 5:10 PM: \"Review\" is taking longer than expected")
        #expect(EtaWords.etaMoveWords(eta: NOW + 70 * MIN, was: NOW + 20 * MIN, why: .other, text: EtaWords.moveCause(.other), now: NOW, zone: CT) == "Now about 4:10 PM (was 3:20 PM)")
    }

    @Test("says a cause the host named before the older reason: added threads, a round, a restated estimate, a wait") func movedByCause() {
        func said(_ cause: TimelineEntry.Cause) -> String {
            EtaWords.etaMoveWords(eta: NOW + 70 * MIN, was: NOW + 20 * MIN, why: .moreWork, text: EtaWords.moveCause(.moreWork), cause: cause, now: NOW, zone: CT)
        }
        #expect(said(.init(kind: "threads-added", count: 3)) == "Now about 4:10 PM: 3 threads were added")
        #expect(said(.init(kind: "threads-added", count: 1)) == "Now about 4:10 PM: 1 thread was added")
        #expect(said(.init(kind: "threads-added")) == "Now about 4:10 PM: threads were added")
        #expect(said(.init(kind: "round-failed", round: 2, score: 6.5)) == "Now about 4:10 PM: review round 2 needs fixes (6.5/10)")
        #expect(said(.init(kind: "round-passed", score: 8)) == "Now about 4:10 PM: the review passed (8/10)")
        #expect(said(.init(kind: "restated", why: "scope")) == "Now about 4:10 PM: the scope grew")
        #expect(said(.init(kind: "restated")) == "Now about 4:10 PM: it gave a new estimate")
        #expect(said(.init(kind: "wait", why: "restart")) == "Now about 4:10 PM: the host is restarting")
        #expect(said(.init(kind: "wait", why: "gate-queue")) == "Now about 4:10 PM: the merge queue grew")
        // The threads it names, where the host sent their titles; one thread is said by its title alone.
        #expect(said(.init(kind: "threads-added", count: 1, titles: ["Search offline"])) == "Now about 4:10 PM: \"Search offline\" was added")
        #expect(said(.init(kind: "threads-added", count: 4, titles: ["Search offline", "Outbox", "Sync"])) == "Now about 4:10 PM: 4 threads were added (\"Search offline\", \"Outbox\", \"Sync\" and 1 more)")
        // A cause this reader does not know leaves the older reason in place.
        #expect(said(.init(kind: "wait", why: "weather")) == "Now about 4:10 PM: work was added")
        #expect(said(.init(kind: "eclipse")) == "Now about 4:10 PM: work was added")
    }

    @Test("says how long a kind of thing usually takes, and never a time in the past once it has run over") func usual() {
        let usual = Usual(median: 8 * MIN, low: 4 * MIN, high: 16 * MIN, samples: 12)
        #expect(EtaWords.usualWords(usual) == "usually 8 min")
        #expect(EtaWords.usualLeft(usual, elapsed: 3 * MIN) == 5 * MIN)
        #expect(EtaWords.usualLeft(usual, elapsed: 10 * MIN) == 3 * MIN)
        #expect(EtaWords.usualLeft(usual, elapsed: 40 * MIN) == 8 * MIN)
    }

    // statusTimeClash is the host's alone; its cases stay on the desktop, all but the two that set the board's own
    // words, which are dueClock's.
    @Test("says the board own words a day off to the hour, across a change of the clocks (statusTimeClash's dueClock lines)") func boardWords() {
        let monday = utc(2026, 11, 7, 15, 0)
        #expect(dueClock(utc(2026, 11, 9, 17, 29), monday, CT) == "Wed 11 AM")
        let friday = utc(2027, 2, 12, 15, 0)
        #expect(dueClock(utc(2027, 2, 14, 7, 40), friday, CT) == "Sun 3 AM")
    }
}
