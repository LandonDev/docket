import Foundation
import TempCodeContract

/// What a link can be for (contract-work-guests.ts `GuestSource`): a LifeOS document, sheet or project, or a
/// TempCode document or sheet kept as a file, named by its host and its path there.
public enum ShareSource: Hashable, Sendable {
    public enum Table: String, Sendable { case docs, sheets, projects }

    case lifeos(Table, id: String)
    case file(host: String, path: String)

    /// The item's source, where Share can make a link for it: a LifeOS document or sheet, or a `.tcdoc` or
    /// `.tcsheet` file. The host may still refuse a file in its own words (a place others open, a computer no
    /// guest can reach): the sheet then says them in the form's place.
    public static func of(_ item: CanvasItem) -> ShareSource? {
        guard item.kind == .document || item.kind == .sheet else { return nil }
        switch item.source {
        case .lifeos(let source):
            switch source.table {
            case .docs: return .lifeos(.docs, id: source.id)
            case .sheets: return .lifeos(.sheets, id: source.id)
            default: return nil
            }
        case .file(let source):
            let file = ShareSource.file(host: source.host, path: source.path)
            return file.table == nil ? nil : file
        default:
            return nil
        }
    }

    /// What kind of item it is (`guestTableOf`): a file by its name, nil for a file no link can be for.
    public var table: Table? {
        switch self {
        case .lifeos(let table, _): return table
        case .file(_, let path):
            let name = path.lowercased()
            return name.hasSuffix(".tcdoc") ? .docs : name.hasSuffix(".tcsheet") ? .sheets : nil
        }
    }

    /// The roles a link to it can have (`guestRolesOf`): a project's views; a sheet's view or edit (sheets keep no
    /// comments); a document's all three, kept in LifeOS or as a file (a `.tcdoc`'s comments go through its
    /// computer's app).
    public var roles: [GuestLinkDraft.Role] {
        if table == .projects { return [.view] }
        if table == .sheets { return [.view, .edit] }
        return GuestLinkDraft.Role.allCases
    }

    /// The ledger's ref for a Create link on this item: one press on its way per item.
    public var ref: String {
        switch self {
        case .lifeos(let table, let id): "guest:\(table.rawValue):\(id)"
        case .file(let host, let path): "guest:file:\(host):\(path)"
        }
    }

    var createSource: Methods.WorkGuestsCreate.Params.Source {
        switch self {
        case .lifeos(let table, let id): .object(.init(at: "lifeos", table: .init(rawValue: table.rawValue), id: id))
        case .file(let host, let path): .object1(.init(at: "file", host: host, path: path))
        }
    }

    var forItemSource: Methods.WorkGuestsForItem.Params.Source {
        switch self {
        case .lifeos(let table, let id): .object(.init(at: "lifeos", table: .init(rawValue: table.rawValue), id: id))
        case .file(let host, let path): .object1(.init(at: "file", host: host, path: path))
        }
    }
}

/// The phone's Share sheet's rules (the desktop's ShareSheet.tsx, fb35a39d8): Ends as four choices, the item's live
/// links with their one line of facts, the line a host's refusal is said in, and Purdue's line.
public enum ShareRules {
    /// Ends: a day, a week, thirty days (the default), ninety.
    public static let ends = [1, 7, 30, 90]
    public static let defaultDays = 30

    /// Beside Create link in a Purdue workspace: what the rule as chosen lets out (`purdueLine`, guestAccess.ts).
    /// Only a rule that names purdue.edu alone stays inside, and a mailed code proves a mailbox, not Purdue's sign-in.
    public static func purdueLine(_ rule: GuestRule) -> String {
        guard rule.onlyAt(GuestRule.purdueDomain) else { return "Purdue's data: this shares it outside Purdue." }
        let who = rule.kind == .domain ? "a purdue.edu mailbox" : "one of these purdue.edu mailboxes"
        return "Purdue's data: anyone who can read \(who) can open this. A mailed code is not Purdue's sign-in."
    }

    /// Why a file is not shared by link (`SHARE_REFUSALS`), each saying what to do instead; held to the host's by
    /// scripts/ios-share-fixture.test.ts.
    public static let refusals = [
        "Guest links open Docket documents. Share this file from where it lives.",
        "Guest links open Docket sheets. Share this file from where it lives.",
        "This file lives in Teams. Share it from Teams.",
        "This document is a Teams file opened here. Share it from Teams.",
        "This file lives in Google Drive. Share it from Google.",
        "This file is in a place others open. Share it from there.",
        "That file is not there any more.",
        "This document is saved to another file as it changes, so a guest can view it but not edit it.",
        "That file is not the one the thread asked to share any more. Nothing was made.",
        "Guests reach files on the box only. Keep this file in a workspace on the box to share it.",
        "Guest links open Docket documents and sheets only.",
    ]

    /// The host's sentences the phone says in its own words: a Work workspace is a job here.
    static let said = [
        "Guests reach files on the box only. Keep this file in a workspace on the box to share it.":
            "Guests reach files on the box only. Keep this file in a job on the box to share it.",
    ]

    /// The refusal a host's words hold, whatever came before it: said as the sheet's line, not as a failure.
    public static func refusal(in message: String) -> String? {
        refusals.first { message.contains($0) }.map { said[$0] ?? $0 }
    }

    /// The host that keeps this item's links, when the one asked said another does (`served elsewhere: <env>`).
    public static func elsewhere(_ message: String) -> String? {
        guard let range = message.range(of: "served elsewhere: ") else { return nil }
        let rest = message[range.upperBound...].prefix { !$0.isWhitespace && $0 != "," && $0 != ")" }
        return rest.isEmpty ? nil : String(rest)
    }

    /// The day `days` from now, at the time it is now.
    public static func expiresAt(days: Int, now: Date = Date()) -> Date {
        now.addingTimeInterval(Double(days) * 24 * 60 * 60)
    }

    /// A link that still opens: not revoked, not past its end.
    public static func isLive(_ link: GuestLinkRow, now: Date = Date()) -> Bool {
        link.revokedAt == nil && Double(link.expiresAt) > now.timeIntervalSince1970 * 1000
    }

    /// The item's live links, newest first.
    public static func live(_ links: [GuestLinkRow], now: Date = Date()) -> [GuestLinkRow] {
        links.filter { isLive($0, now: now) }.sorted { $0.createdAt > $1.createdAt }
    }

    /// "Edit · made Nov 20 · opened Nov 22, 3:10 PM · until Dec 20": what the guest may do (only where an item has
    /// more than one role) and the link's days, in one line.
    public static func facts(_ link: GuestLinkRow, roles: Int, calendar: Calendar = .current, locale: Locale = .current) -> String {
        func date(_ ms: Int) -> Date { Date(timeIntervalSince1970: Double(ms) / 1000) }
        let style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
        func day(_ ms: Int) -> String { date(ms).formatted(style.month(.abbreviated).day()) }
        // The clock's narrow space reads as a space.
        func time(_ ms: Int) -> String { date(ms).formatted(style.hour().minute()).replacingOccurrences(of: "\u{202F}", with: " ") }
        let seen = link.open > 0 ? "in it now" : link.lastOpenedAt.map { "opened \(day($0)), \(time($0))" } ?? "not opened yet"
        let role = GuestLinkDraft.Role(rawValue: link.role.rawValue)?.title
        return [roles > 1 ? role : nil, ruleClause(link.access), "made \(day(link.createdAt))", seen, "until \(day(link.expiresAt))"].compactMap { $0 }.joined(separator: " · ")
    }

    /// A fresh key for one press of Create link: the host answers a repeat of it once, never making a second link.
    public static func newAttempt() -> String { PendingPress.newAttempt() }

    /// What a Create link answered: the address, shown once; or, for a repeat of its key, the link with no address.
    public enum Made: Equatable, Sendable {
        case address(String, link: GuestLinkRow)
        /// The link was made by an earlier try of this press; its address is not kept anywhere.
        case again(GuestLinkRow)
    }

    public static func made(_ answer: Methods.WorkGuestsCreate.Output) -> Made {
        if let url = answer.url, answer.again != true { return .address(url, link: answer.link) }
        return .again(answer.link)
    }

    /// Said where a repeat of the press found the link already made.
    public static let againWords = "The link was made. Its address showed once: Replace Address makes a new one."
    /// The ledger's ref for Replace Address on one link: one press on its way per link.
    public static func rekeyRef(_ linkId: String) -> String { "guest-link:\(linkId)" }
    /// The host's words for a press its restart cut off (guests/attempts.ts `ATTEMPT_CUT`).
    public static let cutWords = "The host restarted while making the link. Look in its live links before making another."
    /// Replace Address whose answer was lost, while the host is read back by its attempt key.
    public static let rekeyCheckingWords = "Checking whether the address was replaced."
    /// A lost Replace Address read back as done: the new address showed nowhere.
    public static let rekeyedWords = "The address was replaced. It showed once: Replace Address makes another."

    /// A Create whose answer was lost, while the host is read back by its attempt key.
    public static let checkingWords = "Checking whether the link was made."
    /// The serving host or its key changed while the owner's check asked: nothing was made.
    /// Share may close only once no press on a link is out: a Create or Replace Address answers with the address
    /// once, and only this sheet can show it, so Cancel, Done and the swipe wait for the answer or the refusal.
    public static func mayClose(creating: Bool, linkBusy: String?) -> Bool { !creating && linkBusy == nil }

    public static let movedWords = "Nothing was made: the link’s computer changed. Press Create again."
}

extension PressTruth {
    /// What the host says of a Create link by its attempt key: made; never heard (his to press again); refused in
    /// its words; may have gone. Nil while the host is still making it.
    public static func guest(_ answer: GuestAttempt) -> PressTruth? {
        switch answer.state {
        case .made: return .done
        case .none: return .waiting(rev: nil)
        case .making: return nil
        case .refused: return .failed(answer.words ?? "")
        case .unknown, .unrecognized: return .mayHaveGone
        }
    }
}

/// The same field edits a new link and a kept rule. Never read an empty or unknown gate as public.
public struct GuestRule: Equatable, Sendable {
    public enum Kind: String, CaseIterable, Sendable {
        case anyone = "Anyone With the Link"
        case emails = "These People"
        case domain = "Anyone At"
    }

    public var kind: Kind
    public var text: String

    public init(_ access: GuestLinkRow.Access? = nil) {
        switch access {
        case .emails(let list): kind = .emails; text = list.emails.joined(separator: ", ")
        case .domain(let list): kind = .domain; text = list.domains.joined(separator: ", ")
        case .unknown: kind = .emails; text = ""
        case .anyone, nil: kind = .anyone; text = ""
        }
    }

    public init(kind: Kind, text: String) {
        self.kind = kind
        self.text = text
    }

    static let purdueDomain = "purdue.edu"
    /// A Purdue job's new link starts on its own domain.
    public static let purdue = GuestRule(kind: .domain, text: purdueDomain)

    /// Whether every name in the rule sits at `domain`, and it names at least one: an email's part after its `@`.
    func onlyAt(_ domain: String) -> Bool {
        guard kind != .anyone, refusal == nil else { return false }
        let list = entries
        return !list.isEmpty && list.allSatisfy { kind == .domain ? $0 == domain : $0.split(separator: "@").last.map(String.init) == domain }
    }

    static let publicDomains: Set<String> = [
        "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
        "yahoo.com", "ymail.com", "icloud.com", "me.com", "mac.com", "aol.com", "proton.me",
        "protonmail.com", "pm.me", "gmx.com", "gmx.net", "mail.com", "zoho.com", "yandex.com",
        "fastmail.com", "hey.com", "qq.com", "163.com",
    ]

    private static func domain(_ raw: String) -> String? {
        let value = String(raw.dropFirst(raw.hasPrefix("@") ? 1 : 0)).lowercased()
        let labels = value.split(separator: ".", omittingEmptySubsequences: false)
        guard value.utf8.count <= 253, labels.count > 1, labels.allSatisfy({
            (1...63).contains($0.utf8.count) && $0.first != "-" && $0.last != "-" &&
                $0.utf8.allSatisfy { asciiLetterOrDigit($0) || $0 == 45 }
        }) else { return nil }
        return value
    }

    private static func asciiLetterOrDigit(_ byte: UInt8) -> Bool {
        (97...122).contains(byte) || (48...57).contains(byte)
    }

    static func email(_ raw: String) -> String? {
        let value = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let parts = value.split(separator: "@", omittingEmptySubsequences: false)
        guard value.utf8.count <= 254, parts.count == 2, (1...64).contains(parts[0].utf8.count),
              parts[0].utf8.allSatisfy({ asciiLetterOrDigit($0) || "._%+-".utf8.contains($0) }),
              domain(String(parts[1])) == String(parts[1]) else { return nil }
        return value
    }

    private var entries: [String] {
        var seen = Set<String>()
        return text.split { $0 == "," || $0.isNewline }.compactMap {
            let raw = $0.trimmingCharacters(in: .whitespacesAndNewlines)
            let value = (kind == .domain ? Self.domain(raw) : Self.email(raw)) ?? raw
            return !value.isEmpty && seen.insert(value).inserted ? value : nil
        }
    }

    public var refusal: String? {
        let list = entries
        switch kind {
        case .anyone: return nil
        case .emails:
            if list.isEmpty { return "Name at least one email." }
            if let bad = list.first(where: { Self.email($0) == nil }) { return "\(bad.prefix(80)) is not an email address." }
            return list.count > 50 ? "A link names 50 addresses at most." : nil
        case .domain:
            if list.isEmpty { return "Name a domain." }
            if let bad = list.first(where: { Self.domain($0) == nil }) { return "\(bad.prefix(80)) is not a domain." }
            if !Self.publicDomains.isDisjoint(with: list) { return "A domain rule needs an organisation’s domain." }
            return list.count > 5 ? "A link names 5 domains at most." : nil
        }
    }

    public var createAccess: Methods.WorkGuestsCreate.Params.Access? {
        kind == .anyone ? nil : access
    }

    public var access: Methods.WorkGuestsCreate.Params.Access {
        switch kind {
        case .anyone: .anyone(.init())
        case .emails: .emails(.init(emails: entries))
        case .domain: .domain(.init(domains: entries))
        }
    }

    /// The same rule as `work.guests.setAccess` takes it.
    public var setAccess: Methods.WorkGuestsSetAccess.Params.Access {
        switch kind {
        case .anyone: .anyone(.init())
        case .emails: .emails(.init(emails: entries))
        case .domain: .domain(.init(domains: entries))
        }
    }
}

extension ShareRules {
    public static func accessWords(_ access: GuestLinkRow.Access?) -> String {
        switch access {
        case nil, .anyone: return "anyone with the link"
        case .unknown: return "nobody"
        case .emails(let list):
            let emails = list.emails
            return emails.count > 1 ? "\(emails.count) people" : emails.first ?? "nobody"
        case .domain(let list):
            let domains = list.domains
            guard let last = domains.last else { return "nobody" }
            let prefix = domains.count > 1 ? domains.dropLast().joined(separator: ", ") + " or " : ""
            return "anyone at \(prefix)\(last)"
        }
    }

    public static func gated(_ access: GuestLinkRow.Access?) -> Bool {
        switch access {
        case nil, .anyone: false
        default: true
        }
    }

    public static func ruleClause(_ access: GuestLinkRow.Access?) -> String? {
        gated(access) ? accessWords(access) : nil
    }

    public static func addressFooter(_ access: GuestLinkRow.Access?) -> String {
        (ruleClause(access).map { "Opens for \($0), by a mailed code. " } ?? "") + "This address shows once."
    }

    public static func people(_ rows: [GuestLinkRow.People]) -> [GuestLinkRow.People] {
        rows.filter { $0.removedAt == nil } + rows.filter { $0.removedAt != nil }
    }

    /// An empty People list: nil when the rows are known and none came; else the count a key without details reads,
    /// which leaves the removed out, so none is "now", never "ever".
    public static let underNone = "No one is under this link now."

    public static func emptyPeople(_ count: Int?) -> String {
        guard let count else { return "No one has proved an email yet." }
        guard count > 0 else { return underNone }
        let who = count == 1 ? "1 person" : "\(count) people"
        return "\(who) proved an email. This device cannot show who."
    }

    public static func seen(_ person: GuestLinkRow.People) -> String {
        if let removed = person.removedAt {
            return "Removed " + Date(timeIntervalSince1970: Double(removed) / 1000).formatted(.dateTime.month(.abbreviated).day())
        }
        if person.open > 0 { return "In it now" }
        guard let ms = person.lastSeenAt else { return "Not opened yet" }
        return "Last seen " + Date(timeIntervalSince1970: Double(ms) / 1000).formatted(date: .abbreviated, time: .shortened)
    }
}
