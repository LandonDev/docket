import Foundation
import TempCodeContract

/// The phone's Computers in words (plan two's J2; docs/DESIGN.md "Computers"): the sentence under a computer's name,
/// its Docket and agent apps as rows of its page, its sync records, and what Update all… does on each computer. Ports
/// of the desktop's own rules, so both say the same thing: surfaces/computers/Overview.tsx `overviewFacts`,
/// shared/hostFacts.ts `threadsWords`, lib/updatesView.ts, shared/fleetWant.ts `planUpdate` and lib/syncView.ts.
/// Pure; every sentence here has a test.

// MARK: - the sentence

public enum ComputerSentence {
    /// The facts under a computer's name, in the order they matter: its state when it is not plain online ("Offline
    /// since 9:14 AM", "Asleep"), else "In use" while he is at it; who manages it; what it runs. Each drops whole from
    /// the end when the row has no room.
    public static func facts(state: HostState, entry: HostEntry?, time: ((Double) -> String)? = nil) -> [String] {
        var facts: [String] = []
        if state.link != .online {
            let words = state.words(time: time)
            facts.append(words.detail ?? state.fact())
        } else if entry?.facts.here?.here == true, entry?.own != true {
            facts.append("In use")
        }
        if let by = entry?.managed?.by { facts.append("Managed by \(by)") }
        if let threads = entry?.facts.threads { facts.append(threadsWords(running: threads.running, waiting: threads.waiting, cap: threads.cap)) }
        return facts
    }

    /// The line's end, said only when true: "Update ready" while its Docket waits for a restart.
    public static func end(_ entry: HostEntry?) -> String? {
        entry?.facts.docket?.update?.phase == .waiting ? "Update ready" : nil
    }

    /// "3 of 8 threads running, 2 waiting", "No threads running".
    public static func threadsWords(running: Int, waiting: Int, cap: Int) -> String {
        let head = running == 0 && waiting == 0 ? "No threads running" : "\(running) of \(cap) threads running"
        return waiting > 0 ? "\(head), \(waiting) waiting" : head
    }

    /// "4.2 of 10 cores busy", nil before the second read.
    public static func cpuWords(cpu: Double?, cores: Int) -> String? {
        guard let cpu else { return nil }
        return "\(String(format: "%.1f", cpu)) of \(cores) \(cores == 1 ? "core" : "cores") busy"
    }

    /// "12.4 of 32 GB".
    public static func memoryWords(used: Double, total: Double) -> String {
        let gb = 1_073_741_824.0
        let whole = total / gb
        let wholeText = whole == whole.rounded() ? String(Int(whole)) : String(format: "%.1f", whole)
        return "\(String(format: "%.1f", used / gb)) of \(wholeText) GB"
    }
}

// MARK: - updates

/// What an item is, in a sentence: Docket or an agent app by its short name.
public enum FleetItem: Sendable, Hashable {
    case docket
    case app(String)

    /// The apps in the order the desktop's columns hold them (shared/fleetWant.ts `FLEET_APPS`).
    public static let apps = ["claude", "codex", "muse", "antigravity", "cursor"]

    public var id: String {
        if case .app(let id) = self { return id }
        return "docket"
    }

    public var name: String {
        switch self {
        case .docket: "Docket"
        case .app(let id): Self.appName(id)
        }
    }

    /// An app's short name (shared/agentApps.ts `AGENT_APPS`).
    public static func appName(_ id: String) -> String {
        switch id {
        case "claude": "Claude Code"
        case "codex": "Codex"
        case "muse": "Muse"
        case "antigravity": "Antigravity"
        case "cursor": "Cursor"
        default: id.prefix(1).uppercased() + id.dropFirst()
        }
    }
}

/// One row of a computer's Updates section: the item, its version with the newer one after an arrow, and one line
/// under it when it has more to say (where its want stands, a failure, a command to copy).
public struct UpdateLine: Sendable, Hashable {
    public var item: FleetItem
    /// "1.0.512 → 1.0.515", "2.1.280", "Not installed"; nil when it is not read yet.
    public var value: String?
    public var note: String?
    /// A want is open for it: the row shows the spinner.
    public var updating: Bool
    /// The command to copy where Docket will not run the install itself.
    public var command: String?

    public init(item: FleetItem, value: String?, note: String? = nil, updating: Bool = false, command: String? = nil) {
        self.item = item
        self.value = value
        self.note = note
        self.updating = updating
        self.command = command
    }
}

public enum UpdateWords {
    /// "1.0.512 → 1.0.515", or the version alone; each as `short` says it.
    public static func versions(_ version: String, newer: String?) -> String {
        let version = short(version)
        guard let newer = newer.map(short), newer != version else { return version }
        return "\(version) → \(newer)"
    }

    /// The version number alone, as an app's own `--version` buries it: "2.1.312 (Claude Code)" is "2.1.312",
    /// "codex-cli 0.170.0" is "0.170.0", "Muse Code 1.4.28 (1.4.28-R10562.1)" is "1.4.28"; a dated build keeps its
    /// tail ("2026.09.18-9a7762b"). Text with no number is kept as it came.
    public static func short(_ version: String) -> String {
        guard let range = version.range(of: #"\d+(\.\d+)+(-[0-9A-Za-z]+)?"#, options: .regularExpression) else { return version }
        return String(version[range])
    }

    /// Docket on a Mac or a PC, from its facts: the version it runs, the newer one on its way, and the updater's state.
    public static func docket(_ fact: HostEntry.Facts.Docket?, want: FleetWantView?, online: Bool) -> UpdateLine {
        guard let fact else { return wanted(UpdateLine(item: .docket, value: nil), want: want, online: online) }
        let update = fact.update
        let newer: String? = switch update?.phase {
        case .failed?, nil: nil
        default: update?.quick == true ? "quick update" : update?.version
        }
        let note: String? = switch update?.phase {
        case .downloading?: "Downloading"
        case .waiting?: "Ready, installs at the next restart"
        case .installing?: "Installing"
        case .failed?: update?.why.map { "Failed: \($0)" } ?? "The last install failed"
        default: nil
        }
        return wanted(UpdateLine(item: .docket, value: versions(fact.version, newer: newer), note: note), want: want, online: online)
    }

    /// An agent app from its Doctor row; nil for an app this computer does not have.
    public static func app(_ id: String, _ row: DoctorApp?, want: FleetWantView?, online: Bool) -> UpdateLine? {
        guard let row, row.found else { return nil }
        guard let version = row.version else { return UpdateLine(item: .app(id), value: "Not installed") }
        let u = row.update
        let behind = u?.behind == true
        let manual = behind && u?.canUpdate == false
        var line = UpdateLine(
            item: .app(id),
            value: versions(version, newer: behind ? u?.newest : nil),
            note: manual ? (u?.why ?? "Updated by hand") : waitingNote(u?.waitingOn),
            command: manual ? u?.command : nil
        )
        if let older = row.olderThreads?.first, line.note == nil {
            line.note = "\(older.count) \(older.count == 1 ? "thread" : "threads") still on \(older.version)"
        }
        line = wanted(line, want: want, online: online)
        return line
    }

    private static func waitingNote(_ n: Int?) -> String? {
        guard let n, n > 0 else { return nil }
        return "Waits for \(n) \(n == 1 ? "thread" : "threads") to finish"
    }

    /// A line while its want is open: the spinner and where it stands (lib/updatesView.ts `wantedCell`).
    public static func wanted(_ line: UpdateLine, want: FleetWantView?, online: Bool) -> UpdateLine {
        let open = line.item == .docket ? want?.docket != nil : want?.apps?.contains(line.item.id) == true
        guard open else { return line }
        var out = line
        out.updating = true
        out.command = nil
        out.note = !online ? "Updates when it is back"
            : line.item == .docket && want?.gated == true ? "Waits for the computers before it"
            : line.item == .docket && want?.docket?.when == .idle ? "Installs when it is idle"
            : "Updating \(line.item.name)"
        return out
    }

    /// The versions held because they failed on another computer: "Held: 1.0.515 failed on Mac mini".
    public static func held(_ holds: [FleetHold], environmentId: String, name: (String) -> String) -> String? {
        let mine = holds.filter { $0.failedOn != environmentId }
        guard !mine.isEmpty else { return nil }
        let parts = mine.map { hold in
            let item = hold.item == "docket" ? "" : "\(FleetItem.appName(hold.item)) "
            return "\(item)\(hold.version) failed on \(name(hold.failedOn))"
        }
        return "Held: " + parts.joined(separator: "; ")
    }
}

// MARK: - Update all…

/// A computer as the plan reads it (shared/fleetWant.ts `PlanComputer`).
public struct PlanComputer: Sendable, Hashable {
    public enum Kind: Sendable, Hashable { case box, giver, own, given, managed }

    public var environmentId: String
    public var name: String
    public var kind: Kind
    public var online: Bool
    /// Docket: what it runs, the newer one known, whether it can update itself (a Mac or PC whose facts carry its
    /// updater; the box always, by its deploy).
    public var docketVersion: String?
    public var docketNewer: String?
    public var canUpdate: Bool
    /// null while its apps are not read: an offline computer takes each app it has on its return.
    public var apps: [PlanApp]?
    public var running: Int

    public init(environmentId: String, name: String, kind: Kind, online: Bool, docketVersion: String?, docketNewer: String?, canUpdate: Bool, apps: [PlanApp]?, running: Int) {
        self.environmentId = environmentId
        self.name = name
        self.kind = kind
        self.online = online
        self.docketVersion = docketVersion
        self.docketNewer = docketNewer
        self.canUpdate = canUpdate
        self.apps = apps
        self.running = running
    }

    /// The kind as the box keeps it; an old full key's computer (`admin`, or none said) counts as given.
    public static func kind(_ said: HostEntry.Kind?, box: Bool) -> Kind {
        if box { return .box }
        switch said {
        case .giver?: return .giver
        case .own?: return .own
        case .managed?: return .managed
        default: return .given
        }
    }
}

public struct PlanApp: Sendable, Hashable {
    public var id: String
    public var version: String?
    public var newest: String?
    public var behind: Bool
    public var canUpdate: Bool
    public var command: String?
    public var why: String?

    public init(id: String, version: String?, newest: String? = nil, behind: Bool, canUpdate: Bool, command: String? = nil, why: String? = nil) {
        self.id = id
        self.version = version
        self.newest = newest
        self.behind = behind
        self.canUpdate = canUpdate
        self.command = command
        self.why = why
    }

    /// The apps a Doctor answer says this computer has.
    public static func of(_ rows: DoctorApps) -> [PlanApp] {
        FleetItem.apps.compactMap { id in
            guard let row = rows[id], row.found else { return nil }
            let u = row.update
            return PlanApp(id: id, version: row.version, newest: u?.newest, behind: u?.behind == true, canUpdate: u?.canUpdate == true, command: u?.command, why: u?.why)
        }
    }
}

extension DoctorApps {
    /// One app's row by its id.
    public subscript(id: String) -> DoctorApp? {
        switch id {
        case "claude": claude
        case "codex": codex
        case "muse": muse
        case "antigravity": antigravity
        case "cursor": cursor
        default: nil
        }
    }
}

public struct UpdatePlan: Sendable, Hashable {
    public struct Row: Sendable, Hashable {
        public var environmentId: String
        public var name: String
        /// "Docket 1.0.512 → 1.0.515", "Codex 0.160 → the newest".
        public var changes: [String]
        /// "Cursor: Updated by hand", "Agent apps: Stay as its admins keep them".
        public var skipped: [String]
        public var pauses: Int
        /// Offline: the want waits there until it is back.
        public var later: Bool
    }

    public var rows: [Row]
    public var targets: [Methods.FleetUpdateRun.Params.Target]
    public var pauses: Int

    /// "3 running threads pause on Mac mini and 1 on Gaming PC, then resume." (lib/updatesView.ts `pausesWords`).
    public var pausesWords: String? {
        let where_ = rows.filter { $0.pauses > 0 }
        guard let first = where_.first else { return nil }
        let head = "\(first.pauses) running \(first.pauses == 1 ? "thread pauses" : "threads pause") on \(first.name)"
        let tail = where_.dropFirst().map { "\($0.pauses) on \($0.name)" }
        let all: String
        if tail.isEmpty { all = head } else if tail.count == 1 { all = "\(head) and \(tail[0])" } else { all = "\(head), \(tail.dropLast().joined(separator: ", ")) and \(tail.last!)" }
        return "\(all), then \(where_.count == 1 && first.pauses == 1 ? "resumes" : "resume")."
    }

    /// What one press from the phone does on each computer (shared/fleetWant.ts `planUpdate` with the phone as the
    /// caller: any computer's Docket, agent apps on the box and on his own computers only). The order is the box's:
    /// the other computers first, then the box. `only`: one computer (its page's Update…); `docket` false leaves
    /// Docket out (the box's page, whose Build section deploys it).
    public static func make(_ computers: [PlanComputer], when: Methods.FleetUpdateRun.Params.Target.Docket.When, holds: [FleetHold] = [], only: String? = nil, docket: Bool = true) -> UpdatePlan {
        let names: (String) -> String = { id in computers.first { $0.environmentId == id }?.name ?? "another computer" }
        let held: (String, String?) -> String? = { item, version in
            guard let version, let hold = holds.first(where: { $0.item == item && $0.version == version }) else { return nil }
            return "Held: \(hold.version) failed on \(names(hold.failedOn))"
        }
        let ordered = computers.filter { only == nil || $0.environmentId == only }.enumerated()
            .sorted { ($0.element.kind == .box ? 1 : 0, $0.offset) < ($1.element.kind == .box ? 1 : 0, $1.offset) }
            .map(\.element)
        var rows: [Row] = []
        var targets: [Methods.FleetUpdateRun.Params.Target] = []
        for c in ordered {
            var row = Row(environmentId: c.environmentId, name: c.name, changes: [], skipped: [], pauses: 0, later: !c.online)
            var wantDocket = false
            var apps: [String] = []
            if docket {
                if !c.canUpdate {
                    row.skipped.append("Docket: This build cannot update itself")
                } else if let why = held("docket", c.docketNewer) {
                    row.skipped.append("Docket: \(why)")
                } else if !c.online || c.docketNewer != nil {
                    row.changes.append("Docket \(change(c.docketVersion, to: c.docketNewer))")
                    wantDocket = true
                    row.pauses = c.online ? c.running : 0
                }
            }
            let appsMay = c.kind == .box || c.kind == .giver || c.kind == .own
            if !c.online {
                if appsMay { apps = FleetItem.apps }
            } else {
                for app in c.apps ?? [] where app.version != nil && app.behind {
                    let name = FleetItem.appName(app.id)
                    if !appsMay {
                        row.skipped.append("\(name): \(c.kind == .managed ? "Stays as its admins keep it" : "Not one of his own computers")")
                    } else if let why = held(app.id, app.newest) {
                        row.skipped.append("\(name): \(why)")
                    } else if !app.canUpdate {
                        row.skipped.append("\(name): \(app.why ?? "Updated by hand")")
                    } else {
                        row.changes.append("\(name) \(change(app.version, to: app.newest))")
                        apps.append(app.id)
                    }
                }
            }
            if !c.online { row.changes.append(contentsOf: appsMay ? ["Agent apps to the newest"] : []) }
            rows.append(row)
            if wantDocket || !apps.isEmpty {
                targets.append(.init(
                    environmentId: c.environmentId,
                    docket: wantDocket ? .init(when: when) : nil,
                    apps: apps.isEmpty ? nil : apps.map { .init(rawValue: $0) }
                ))
            }
        }
        return UpdatePlan(rows: rows, targets: targets, pauses: rows.reduce(0) { $0 + $1.pauses })
    }

    private static func change(_ from: String?, to: String?) -> String {
        switch (from.map(UpdateWords.short), to.map(UpdateWords.short)) {
        case let (from?, to?): "\(from) → \(to)"
        case let (from?, nil): "\(from) → the newest"
        case let (nil, to?): "to \(to)"
        case (nil, nil): "to the newest"
        }
    }
}

// MARK: - sync

public enum SyncRecordWords {
    /// The kinds in his words (shared/syncStatus.ts `syncKindWords`).
    public static func kind(_ kind: String) -> String {
        switch kind {
        case "harness": "Agent settings"
        case "memory": "Agents’ memory"
        case "accounts": "Accounts"
        case "skills": "Skills"
        case "addons": "Add-ons"
        case "rules": "Rules and defaults"
        case "projects": "Project settings"
        case "links": "Linked projects"
        case "away": "Away"
        case "code": "Code updates"
        case "checkouts": "Checkouts"
        default: kind.prefix(1).uppercased() + kind.dropFirst()
        }
    }

    /// A record's state in a phrase, with when it last went through ("In step, synced 2m ago", "3 behind", "2
    /// conflict copies", the failure's own words). Ports lib/syncView.ts `statePhrase` and `cellWords`.
    public static func line(_ record: SyncRecord, now: Double) -> String {
        let phrase: String = switch record.state {
        case .inStep: "In step"
        case .syncing: "Syncing…"
        case .behind: record.detail ?? (record.pending.map { "\($0) behind" } ?? "Behind")
        case .conflict: (record.pending ?? 1) == 1 ? "1 conflict copy" : "\(record.pending!) conflict copies"
        case .failed: record.detail ?? "Failed"
        case .notAllowed: "The box does not allow it"
        case .offline: "Offline"
        case .off: "Off"
        case .unknown: "No word from it yet"
        }
        guard let at = record.at, record.state != .off, record.state != .syncing else { return phrase }
        return "\(phrase), synced \(ago(at, now: now))"
    }

    /// The record needs him: a conflict, a failure or a refusal.
    public static func needsHim(_ record: SyncRecord) -> Bool {
        switch record.state {
        case .conflict, .failed, .notAllowed: true
        default: false
        }
    }

    /// "just now", "3m ago", "Oct 3".
    public static func ago(_ at: Double, now: Double) -> String {
        let text = TimeFormat.ago(Int(at), now: Date(timeIntervalSince1970: now / 1000))
        if text == "now" || text.isEmpty { return "just now" }
        return text.last?.isNumber == false ? "\(text) ago" : text
    }
}
