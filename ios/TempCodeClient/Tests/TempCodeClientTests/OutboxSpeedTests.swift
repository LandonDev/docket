import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// The Outbox's speed work says the same words as before: the list's mail line read without the html, the row's
/// words kept per revision, the patterns compiled once, the calendar's formatters kept.
@Suite struct OutboxSpeedTests {
    private func item(_ id: String, kind: OutboxItem.Kind = .mailSend, summary: String = "Send mail", payload: JSONValue? = nil, state: OutboxItem.State = .held, at: Int = 1) -> OutboxItem {
        OutboxItem(ref: .host(.init(id: id)), kind: kind, workspaceId: "w1", sessionId: "s1", sector: "purdue", summary: summary, verb: "Send", account: nil, state: state, payload: payload, createdAt: at, decidedBy: nil, decidedAt: nil, n: 1, why: .rule, grantId: nil, error: nil, result: nil, routineRunId: nil, updatedAt: at)
    }

    /// The mail line as the whole payload walk made it, before the fast path.
    private func walked(_ item: OutboxItem) -> String? {
        let about = OutboxModel.splitSummary(item.summary).about
        let view = OutboxModel.payloadView(item.payload)
        let subject = view.fields.first { $0.key == "subject" }?.value
        return subject ?? about ?? view.body.flatMap { $0.text.split(separator: "\n").first.map(String.init) }
    }

    @Test func `a mail's line is the one the whole walk finds`() {
        let payloads: [JSONValue] = [
            .object(["to": .array([.string("a@b.edu")]), "subject": .string("Ballroom"), "html": .string("<p>Hi</p>")]),
            .object(["to": .array([.string("a@b.edu")]), "subject": .string("  "), "text": .string("First\nSecond")]),
            .object(["message": .object(["subject": .string("Inner"), "html": .string("<p>Body</p>")])]),
            .object(["message": .object(["text": .string("Only text\nmore")])]),
            .object(["to": .array([.string("a@b.edu")]), "subject": .null, "text": .string("Line one")]),
            .object(["html": .string("<p>Hello <b>there</b></p><p>Next</p>")]),
        ]
        for (i, payload) in payloads.enumerated() {
            for summary in ["Send mail", "Send mail: Re: Ballroom"] {
                let one = item("m\(i)-\(summary.count)", summary: summary, payload: payload)
                #expect(OutboxModel.rowWords(one).line == walked(one), "payload \(i), \(summary)")
            }
        }
    }

    @Test func `reads a mail's subject without the body`() {
        #expect(OutboxModel.mailSubject(.object(["subject": .string("Hi")])) == .found("Hi"))
        #expect(OutboxModel.mailSubject(.object(["subject": .string(" ")])) == .none)
        #expect(OutboxModel.mailSubject(.object(["message": .object(["subject": .string("Inner")])])) == .found("Inner"))
        #expect(OutboxModel.mailSubject(.object(["subject": .number(3)])) == .unsure)
        #expect(OutboxModel.mailSubject(.object(["arguments": .object([:])])) == .unsure)
        #expect(OutboxModel.mailSubject(nil) == .none)
        #expect(OutboxModel.plainFirstLine(.object(["text": .string("One\nTwo"), "html": .string("<p>No</p>")])) == "One")
        #expect(OutboxModel.plainFirstLine(.object(["message": .object(["text": .string("Inner\nmore")])])) == "Inner")
        #expect(OutboxModel.plainFirstLine(.object(["html": .string("<p>No</p>")])) == nil)
    }

    @Test func `keeps a row's words until the item changes`() {
        let first = item("kept-1", summary: "Send mail: Old", payload: .object(["subject": .string("Old")]), at: 5)
        #expect(OutboxModel.rowWords(first).line == "Old")
        // The same revision with other words (an edit that kept its stamp) is not served the old words.
        let edited = item("kept-1", summary: "Send mail: New", payload: .object(["subject": .string("New")]), at: 5)
        #expect(OutboxModel.rowWords(edited).line == "New")
        #expect(OutboxModel.rowWords(first).line == "Old")
    }

    @Test func `the kept words stay bounded`() {
        for i in 0..<(RowWordsMemo.limit + 10) { _ = OutboxModel.rowWords(item("bound-\(i)", summary: "Send mail: \(i)")) }
        #expect(RowWordsMemo.count <= RowWordsMemo.limit)
    }

    @Test func `html words read tags in any case`() {
        #expect(HtmlWords.of("<P>One</P><BR>Two") == HtmlWords.of("<p>One</p><br>Two"))
        #expect(HtmlWords.of("<A HREF=\"https://a.example\">Go</A>") == "Go (https://a.example)")
        #expect(HtmlWords.of("<!-- gone --><p>Kept</p>") == "Kept")
    }

    /// `whenWords` as it was, with a formatter made per call.
    private func madeEachTime(_ startsAt: Double, _ endsAt: Double, locale: Locale, timeZone: TimeZone) -> String {
        let day = DateFormatter()
        day.locale = locale
        day.timeZone = timeZone
        day.setLocalizedDateFormatFromTemplate("EEEMMMd")
        let time = DateFormatter()
        time.locale = locale
        time.timeZone = timeZone
        time.setLocalizedDateFormatFromTemplate("jmm")
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let start = Date(timeIntervalSince1970: startsAt / 1000)
        let end = Date(timeIntervalSince1970: endsAt / 1000)
        let from = time.string(from: start)
        let to = time.string(from: end)
        if !calendar.isDate(start, inSameDayAs: end) { return "\(day.string(from: start)), \(from) to \(day.string(from: end)), \(to)" }
        if let period = [time.amSymbol, time.pmSymbol].compactMap({ $0 }).first(where: { !$0.isEmpty && from.hasSuffix($0) && to.hasSuffix($0) }) {
            return "\(day.string(from: start)), \(String(from.dropLast(period.count)).trimmingCharacters(in: .whitespaces)) to \(to)"
        }
        return "\(day.string(from: start)), \(from) to \(to)"
    }

    @Test func `a calendar act's time reads as a formatter made for it would`() {
        let start = 1_763_668_800_000.0 // Thu, Nov 20 2025, 2:00 PM Central
        for (locale, zone) in [("en_US", "America/Chicago"), ("en_GB", "Europe/London"), ("de_DE", "Europe/Berlin")] {
            let locale = Locale(identifier: locale)
            let zone = TimeZone(identifier: zone)!
            for end in [start + 30 * 60_000, start + 12 * 3_600_000] {
                let words = OutboxModel.whenWords(start, end, locale: locale, timeZone: zone)
                #expect(words == madeEachTime(start, end, locale: locale, timeZone: zone))
                // Asked again, the kept formatters say it the same way.
                #expect(OutboxModel.whenWords(start, end, locale: locale, timeZone: zone) == words)
            }
        }
    }

    @Test func `a calendar act's start reads from an ISO time, fractions or not`() {
        let plain = item("c1", kind: .officeCalendarOp, payload: .object(["start": .string("2026-11-20T14:00:00-05:00")]))
        let fraction = item("c2", kind: .officeCalendarOp, payload: .object(["start": .string("2026-11-20T14:00:00.250-05:00")]))
        #expect(OutboxModel.startsAt(plain) == 1_795_201_200_000)
        #expect(OutboxModel.startsAt(fraction) == 1_795_201_200_250)
    }
}
