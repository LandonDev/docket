import Foundation
import TempCodeContract
import Testing
@testable import TempCodeClient

/// The desktop's cases (src/shared/usageSum.test.ts), so the phone and the status line say one number.
@Suite struct UsageSumTests {
    private let now = 1_800_000_000_000
    private let hour = 3_600_000

    private struct Row {
        var name: String
        var id: String? = nil
        var plan: UsageReport.Plan? = nil
        var used: [String: Double] = [:]
        var resets: Int? = nil
        var expired = false
        var unread = false
    }

    private func computer(_ provider: String, _ rows: [Row], at: Int? = nil) -> AccountsSnapshot {
        let profiles = rows.map { AccountProfile(name: $0.name, active: false, accountId: $0.id) }
        let reports = rows.filter { !$0.unread }.map { row in
            UsageReport(profileName: row.name, windows: row.used.map { UsageWindow(label: $0, usedPercent: $1, resetsAt: row.resets ?? now + 24 * hour) }, expired: row.expired ? true : nil, plan: row.plan)
        }
        return AccountsSnapshot(updatedAt: at ?? now, providers: [provider: ProviderAccounts(pinned: nil, profiles: profiles, reports: reports)])
    }

    private let max = UsageReport.Plan(name: "Max 20x", monthlyUsd: 200)
    private let half = UsageReport.Plan(name: "Max 5x", monthlyUsd: 100)

    private var claude: [Row] {
        let week: [Double] = [96, 46, 57, 52, 90, 36, 46, 52, 80, 54, 84, 41, 53, 86]
        let fable: [Double] = [100, 71, 38, 53, 100, 15, 49, 48, 100, 47, 100, 38, 64, 100]
        return zip(week, fable).enumerated().map { Row(name: "c\($0)", id: "id\($0)", plan: max, used: ["5h": 10, "Weekly": $1.0, "Fable": $1.1]) }
            + [Row(name: "small", id: "small", plan: half, used: ["5h": 10, "Weekly": 46, "Fable": 50])]
    }

    private func one(_ provider: String, _ snapshots: AccountsSnapshot...) throws -> Usage.Provider {
        try #require(Usage.rows(snapshots, now: now).first { $0.id == provider })
    }

    @Test func `fourteen accounts and one at half the price add to 896 of 1450, and Fable apart to 1002`() throws {
        let row = try one("claude", computer("claude", claude))
        #expect(row.week.map(Usage.words) == "896% of 1450%")
        #expect(row.caps.map(\.name) == ["Fable"])
        #expect(row.caps.first.map(Usage.words) == "1002% of 1450%")
        #expect(row.hours.map(Usage.words) == "145% of 1450%", "the 5 hours are a limit of their own")
        #expect(!row.warns)
    }

    @Test func `a price only in the plan's name counts`() throws {
        let row = try one("codex", computer("codex", [
            Row(name: "big", plan: .init(name: "Pro 500", monthlyUsd: 500), used: ["week": 14]),
            Row(name: "lite", plan: .init(name: "Pro 100"), used: ["week": 34])
        ]))
        #expect(row.week.map(Usage.words) == "21% of 120%")
        #expect(row.sizeUnknown == 0)
    }

    @Test func `the same account on two computers counts once, by its newest reading`() throws {
        let old = computer("claude", [Row(name: "a", id: "x", plan: max, used: ["Weekly": 20])], at: now - hour)
        let new = computer("claude", [Row(name: "renamed", id: "x", plan: max, used: ["Weekly": 60])])
        #expect(try one("claude", old, new).week.map(Usage.words) == "60% of 100%")
        // A computer from before the id says the name alone.
        let bare = computer("claude", [Row(name: "a", used: ["Weekly": 20])], at: now - hour)
        #expect(try one("claude", bare, computer("claude", [Row(name: "a", id: "x", plan: max, used: ["Weekly": 60])])).week.map(Usage.words) == "60% of 100%")
    }

    @Test func `a window past its reset is unused`() throws {
        let row = try one("claude", computer("claude", [Row(name: "a", plan: max, used: ["Weekly": 100], resets: now - 1)]))
        #expect(row.week.map(Usage.words) == "0% of 100%")
        #expect(!row.out && Usage.notes(row, now: now).isEmpty)
    }

    @Test func `no room on any account is out, with the first refill in his time`() throws {
        let row = try one("claude", computer("claude", [
            Row(name: "a", plan: max, used: ["Weekly": 100], resets: now + 72 * hour),
            Row(name: "b", plan: max, used: ["Weekly": 100], resets: now + 2 * hour)
        ]))
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = try #require(TimeZone(identifier: "UTC"))
        utc.locale = Locale(identifier: "en_US")
        #expect(row.out && row.warns && row.outUntil == now + 2 * hour)
        let said = Usage.notes(row, now: now, calendar: utc).first?.replacingOccurrences(of: "\u{202f}", with: " ")
        #expect(said == "Out, next refill 10:00 AM")
        #expect(Usage.summary([row]) == "Claude is out")
    }

    @Test func `what the sums leave out is said, with why`() throws {
        let row = try one("claude", computer("claude", [
            Row(name: "a", plan: max, used: ["Weekly": 40]), Row(name: "b", expired: true), Row(name: "c", expired: true), Row(name: "d", unread: true)
        ]))
        #expect(Usage.notes(row, now: now).last == "3 accounts left out, 2 signed out and 1 not read")
        #expect(!row.out, "one not read may have room")
    }

    @Test func `no usage is said only once a computer in reach has answered`() {
        #expect(Usage.blank([(.connecting, false), (.offline, false)]) == .reading)
        #expect(Usage.blank([(.open, false)]) == .reading)
        #expect(Usage.blank([(.offline, true)]) == .outOfReach)
        #expect(Usage.blank([(.open, true), (.offline, false)]) == Usage.Blank.none)
    }

    @Test func `a provider with nothing read says so once`() throws {
        let row = try one("codex", computer("codex", [Row(name: "a", unread: true)]))
        #expect(Usage.notes(row, now: now) == ["No usage reported yet"])
    }

    @Test func `a pay as you go key and a plan with no caps add nothing`() {
        #expect(Usage.rows([computer("meta", [Row(name: "k", used: ["5h": 1])])], now: now).isEmpty)
        #expect(Usage.rows([], now: now).isEmpty)
    }

    @Test func `a Codex model's own bucket is a cap under the model's name, never its gate`() throws {
        let row = try one("codex", computer("codex", [Row(name: "a", used: ["week": 10, "gpt-6-3-astra:week": 40, "gpt-6-3-astra:gate": 100])]))
        #expect(row.caps.map(\.name) == ["GPT-6.3 Astra"])
        #expect(row.others.map(\.name) == ["GPT-6.3 Astra"])
    }
}
