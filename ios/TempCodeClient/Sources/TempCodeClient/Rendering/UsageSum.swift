import Foundation
import TempCodeContract

/// What a provider's accounts have used, added up: the desktop's usage bar (src/shared/usageSum.ts, word for word, with
/// the words of its footer/usageWords.ts). One account of the provider's largest plan, fully used, is 1 (100%); a
/// smaller plan counts by its price, so the whole goes past 1. It reads the accounts alone, over every computer, so
/// the same accounts say the same on each device.
public enum Usage {
    /// The providers in the app's order (src/shared/accounts.ts `ACCOUNT_PROVIDERS`) and what each is called.
    public static let providers: [(id: String, name: String)] = [("claude", "Claude"), ("codex", "Codex"), ("cursor", "Cursor"), ("meta", "Meta"), ("muse", "Muse Code"), ("antigravity", "Antigravity")]

    /// One account, whichever computers hold it.
    public struct Account: Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var plan: UsageReport.Plan?
        /// The newest report with a reading in it; without one, the newest there is; nil before any.
        public var report: UsageReport?
    }

    /// One account's part of a sum.
    public struct Part: Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var plan: String?
        /// Its price is not known while others' are: it counts as the smallest priced plan.
        public var sizeUnknown: Bool
        /// Its length, where 1 is one account of the largest plan.
        public var weight: Double
        /// The share of its own window it has used, 0...1.
        public var used: Double
        public var resetsAt: Int?

        public init(id: String, name: String, plan: String?, sizeUnknown: Bool = false, weight: Double, used: Double, resetsAt: Int? = nil) {
            self.id = id
            self.name = name
            self.plan = plan
            self.sizeUnknown = sizeUnknown
            self.weight = weight
            self.used = used
            self.resetsAt = resetsAt
        }
    }

    /// One limit added up over the accounts: `used` of `whole`.
    public struct Sum: Sendable, Hashable, Identifiable {
        public var name: String
        public var used: Double
        public var whole: Double
        /// The soonest refill of an account that has used some.
        public var resetsAt: Int?
        /// Longest first, then by name.
        public var parts: [Part]
        public var id: String { name }

        public init(name: String, used: Double, whole: Double, resetsAt: Int? = nil, parts: [Part]) {
            self.name = name
            self.used = used
            self.whole = whole
            self.resetsAt = resetsAt
            self.parts = parts
        }

        public var share: Double { whole > 0 ? used / whole : 0 }
        /// Under a tenth of the whole is left.
        public var low: Bool { whole > 0 && (whole - used) / whole < 0.1 }
    }

    public struct Provider: Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var week: Sum?
        /// The 5-hour window, a limit of its own: never added to the week.
        public var hours: Sum?
        /// Each model with a cap of its own that has spent some of it, over the same whole as the week.
        public var caps: [Sum]
        /// No account has room now; and when the first has some again.
        public var out: Bool
        public var outUntil: Int?
        /// Accounts in neither side of any sum.
        public var signedOut: Int
        public var unread: Int
        public var sizeUnknown: Int

        public init(id: String, name: String, week: Sum?, hours: Sum? = nil, caps: [Sum] = [], out: Bool = false, outUntil: Int? = nil, signedOut: Int = 0, unread: Int = 0, sizeUnknown: Int = 0) {
            self.id = id
            self.name = name
            self.week = week
            self.hours = hours
            self.caps = caps
            self.out = out
            self.outUntil = outUntil
            self.signedOut = signedOut
            self.unread = unread
            self.sizeUnknown = sizeUnknown
        }

        /// Amber is for the provider as a whole.
        public var warns: Bool { out || week?.low == true }
        /// The sum whose parts are the accounts: the week, else the first pool of a provider with none.
        public var main: Sum? { week ?? caps.first }
        /// The limits under the main one.
        public var others: [Sum] { [hours].compactMap { $0 } + (week == nil ? Array(caps.dropFirst()) : caps) }
    }

    /// Every provider with accounts to add up, over the computers' snapshots.
    public static func rows(_ snapshots: [AccountsSnapshot], now: Int) -> [Provider] {
        providers.compactMap { sum($0.id, name: $0.name, join($0.id, snapshots), now: now) }
    }

    /// Why no provider stands on the page.
    public enum Blank: Sendable, Hashable { case reading, outOfReach, none }

    /// Bones while an answer is still to come, and "none" only once a computer has said so: a link that is down has not.
    public static func blank(_ computers: [(transport: TransportState, asked: Bool)]) -> Blank {
        if computers.contains(where: { $0.transport == .connecting || $0.transport == .open && !$0.asked }) { return .reading }
        return computers.contains { $0.transport == .open } ? .none : .outOfReach
    }

    // MARK: - the accounts

    private static func readable(_ report: UsageReport?) -> Bool {
        report.map { $0.expired != true && !$0.windows.isEmpty } ?? false
    }

    /// Every account of a provider once, by its own id. A computer from before the id was sent says a name alone:
    /// that is the account another holds under the name, else one of its own. An Antigravity row is one computer's
    /// sign-in, so the Google address is what two of them share.
    static func join(_ provider: String, _ snapshots: [AccountsSnapshot]) -> [Account] {
        let held = snapshots.sorted { $0.updatedAt > $1.updatedAt }.compactMap { $0.providers[provider] }
        func own(_ profile: AccountProfile) -> String? { profile.accountId ?? (provider == "antigravity" ? profile.email?.lowercased() : nil) }
        var named: [String: String] = [:]
        for accounts in held {
            for profile in accounts.profiles { if let id = own(profile), named[profile.name] == nil { named[profile.name] = id } }
        }
        var order: [String] = []
        var joined: [String: (profile: AccountProfile, reports: [UsageReport])] = [:]
        for accounts in held {
            for profile in accounts.profiles {
                let id = own(profile) ?? named[profile.name] ?? "name:\(profile.name)"
                if joined[id] == nil {
                    joined[id] = (profile, [])
                    order.append(id)
                }
                joined[id]?.reports += accounts.reports.filter { $0.profileName == profile.name }
            }
        }
        return order.compactMap { id in
            joined[id].map { entry in
                Account(id: id, name: AccountName.short(entry.profile), plan: entry.reports.lazy.compactMap(\.plan).first, report: entry.reports.first(where: readable) ?? entry.reports.first)
            }
        }
    }

    /// A plan's price: the one it states, else the number its name ends in ("Pro 100"); 0 for a free plan.
    static func price(_ plan: UsageReport.Plan?) -> Double? {
        guard let plan else { return nil }
        if let stated = plan.monthlyUsd { return stated }
        let name = plan.name.trimmingCharacters(in: .whitespaces)
        if name.lowercased().prefixMatch(of: /free\b/) != nil { return 0 }
        return name.firstMatch(of: /(?:^|\s)\$?(\d{2,4})$/).flatMap { Double($0.1) }
    }

    /// How much each account counts: its price over the highest here. With no price anywhere all count alike; an
    /// unknown one among priced plans counts as the smallest of them. A free plan counts as nothing unless free plans
    /// are all there is.
    static func weigh(_ accounts: [Account]) -> [String: (weight: Double, unknown: Bool)] {
        let prices = accounts.map { price($0.plan) }
        let paid = prices.compactMap { $0 }.filter { $0 > 0 }
        let allFree = prices.allSatisfy { $0 == 0 }
        var out: [String: (weight: Double, unknown: Bool)] = [:]
        for (account, price) in zip(accounts, prices) {
            if price == 0 {
                out[account.id] = (allFree ? 1 : 0, false)
            } else if let top = paid.max(), let least = paid.min() {
                out[account.id] = ((price ?? least) / top, price == nil)
            } else {
                out[account.id] = (1, false)
            }
        }
        return out
    }

    // MARK: - the sums

    private static func isWeek(_ label: String) -> Bool { label == "Weekly" || label == "week" }
    private static func isHours(_ label: String) -> Bool { label == "5h" }

    /// A window past its reset is unused and names no reset, whatever it last said.
    private static func asOf(_ window: UsageWindow, _ now: Int) -> UsageWindow {
        window.resetsAt.map { $0 <= now } == true ? UsageWindow(label: window.label, usedPercent: 0, periodMs: window.periodMs) : window
    }

    /// What an account has used of the windows named: the fullest, and among equals the last to refill.
    private static func use(_ windows: [UsageWindow], _ named: (String) -> Bool) -> (used: Double, resetsAt: Int?) {
        windows.filter { named($0.label) }.reduce((0, nil)) { best, window in
            let used = min(1, max(0, window.usedPercent / 100))
            return used > best.0 || used == best.0 && (window.resetsAt ?? 0) > (best.1 ?? 0) ? (used, window.resetsAt) : best
        }
    }

    /// The model whose own cap a window is, by the name he reads; nil for an account's own windows, a balance and a
    /// model's on or off (`gate`).
    private static func capped(_ provider: String, _ label: String) -> String? {
        if provider == "claude" { return label == "Fable" ? label : nil }
        guard provider == "codex", let bucket = CodexBuckets.bucket(label), bucket.span == "week" else { return nil }
        return CodexBuckets.modelName(bucket.key)
    }

    /// What a provider answers for a plan with no caps (usageMeter.ts `NO_CAPS_NOTE`).
    static let noCaps = "no usage caps on this plan"

    /// One provider's accounts added up, or nil with none to add (no account, plans with no caps, a pay-as-you-go key).
    static func sum(_ provider: String, name: String, _ accounts: [Account], now: Int) -> Provider? {
        guard provider != "meta" else { return nil }
        let counted = accounts.filter { $0.report?.expired == true || $0.report?.note != noCaps }
        guard !counted.isEmpty else { return nil }
        let read = counted.filter { readable($0.report) }.map { (account: $0, windows: ($0.report?.windows ?? []).map { asOf($0, now) }) }
        var weights = weigh(counted)
        // Only free plans answered: they are all there is to count.
        if !read.isEmpty, read.allSatisfy({ weights[$0.account.id]?.weight == 0 }) { weights = weigh(read.map(\.account)) }

        func add(_ name: String, _ use: ([UsageWindow]) -> (used: Double, resetsAt: Int?)) -> Sum {
            let parts = read.compactMap { entry -> Part? in
                guard let weight = weights[entry.account.id], weight.weight > 0 else { return nil }
                let used = use(entry.windows)
                return Part(id: entry.account.id, name: entry.account.name, plan: entry.account.plan?.name, sizeUnknown: weight.unknown, weight: weight.weight, used: used.used, resetsAt: used.resetsAt)
            }
            .sorted { $0.weight != $1.weight ? $0.weight > $1.weight : ($0.name, $0.id) < ($1.name, $1.id) }
            return Sum(name: name, used: parts.reduce(0) { $0 + $1.weight * $1.used }, whole: parts.reduce(0) { $0 + $1.weight }, resetsAt: parts.filter { $0.used > 0 }.compactMap(\.resetsAt).min(), parts: parts)
        }

        let all = read.flatMap(\.windows)
        // A model with a cap of its own needs the week too: on each account the larger use stands.
        var caps = Set(all.filter { $0.usedPercent > 0 }.compactMap { capped(provider, $0.label) }).sorted().map { model in
            add(model) { use($0) { isWeek($0) || capped(provider, $0) == model } }
        }
        // Cursor has its plan's own pools and no week above them.
        if provider == "cursor" {
            var seen: Set<String> = []
            for label in all.map(\.label) where seen.insert(label).inserted {
                caps.append(add(label.prefix(1).uppercased() + label.dropFirst()) { use($0) { $0 == label } })
            }
        }
        let signedOut = counted.count { $0.report?.expired == true }
        let unread = counted.count - read.count - signedOut
        // An account has no room while its week or its 5 hours is spent, and some again once both have refilled.
        let spent = read.map { $0.windows.filter { (isWeek($0.label) || isHours($0.label)) && $0.usedPercent >= 100 } }
        let out = !read.isEmpty && unread == 0 && spent.allSatisfy { !$0.isEmpty }
        return Provider(
            id: provider,
            name: name,
            week: all.contains { isWeek($0.label) } ? add("Week") { use($0, isWeek) } : nil,
            hours: all.contains { isHours($0.label) } ? add("5 hours") { use($0, isHours) } : nil,
            caps: caps,
            out: out,
            outUntil: out ? spent.compactMap { full in full.contains { $0.resetsAt == nil } ? nil : full.compactMap(\.resetsAt).max() }.min() : nil,
            signedOut: signedOut,
            unread: unread,
            sizeUnknown: read.count { weights[$0.account.id]?.unknown == true }
        )
    }

    // MARK: - the words

    public static func percent(_ share: Double) -> String { "\(Int((share * 100).rounded()))%" }

    /// "896% of 1450%": what is used, never what is left.
    public static func words(_ sum: Sum) -> String { "\(percent(sum.used)) of \(percent(sum.whole))" }

    /// When something still ahead comes, on his own clock: "3:10 PM", "Tue 9:00 AM"; nil when nothing says.
    public static func when(_ at: Int?, now: Int, calendar: Calendar = .current) -> String? {
        at.flatMap { $0 > now ? LimitStrip.resetClock($0, now: now, calendar: calendar) : nil }
    }

    /// What stands under a provider's bar: that it is out, or its next refill; what the sums leave out; a size not known.
    public static func notes(_ row: Provider, now: Int, calendar: Calendar = .current) -> [String] {
        let refill = when(row.out ? row.outUntil : row.main?.resetsAt, now: now, calendar: calendar)
        var lines: [String] = []
        if row.out {
            lines.append(refill.map { "Out, next refill \($0)" } ?? "Out")
        } else if let refill {
            lines.append("Next refill \(refill)")
        }
        let left = row.signedOut + row.unread
        // With nothing read at all, one line says so.
        let blank = row.main == nil && row.others.isEmpty && row.signedOut == 0
        if left > 0, !blank {
            let why = row.signedOut > 0 && row.unread > 0 ? "\(row.signedOut) signed out and \(row.unread) not read" : row.signedOut > 0 ? "signed out" : "not read"
            lines.append("\(left) account\(left == 1 ? "" : "s") left out, \(why)")
        }
        if row.sizeUnknown > 0 { lines.append("Plan size not known for \(row.sizeUnknown) account\(row.sizeUnknown == 1 ? "" : "s")") }
        if blank { lines.append("No usage reported yet") }
        return lines
    }

    /// One account's line: "Max 20x, resets Tue 9:00 AM".
    public static func line(_ part: Part, now: Int, calendar: Calendar = .current) -> String {
        [part.plan ?? "Plan not known", part.used > 0 ? when(part.resetsAt, now: now, calendar: calendar).map { "resets \($0)" } : nil].compactMap { $0 }.joined(separator: ", ")
    }

    /// The account's other limits that it has spent some of: "5 hours 20%, Fable 100%"; nil with none.
    public static func others(_ part: Part, in row: Provider) -> String? {
        let spent = row.others.compactMap { sum in sum.parts.first { $0.id == part.id && $0.used > 0 }.map { "\(sum.name) \(percent($0.used))" } }
        return spent.isEmpty ? nil : spent.joined(separator: ", ")
    }

    /// The row outside the page: the fullest provider, "Claude 62%"; nil with nothing read.
    public static func summary(_ rows: [Provider]) -> String? {
        rows.filter { $0.main != nil }.max { ($0.main?.share ?? 0) < ($1.main?.share ?? 0) }.map { $0.out ? "\($0.name) is out" : "\($0.name) \(percent($0.main?.share ?? 0))" }
    }
}
