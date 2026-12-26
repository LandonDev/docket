import Foundation
import TempCodeContract

/// Away's records as the phone reads them (src/shared/awaySpaces.ts, the desktop's rule in Swift): one for every
/// workspace of a kind at once, and one for each workspace that was set alone. A workspace reads its own while that
/// is newer than its kind's, else its kind's.
public struct AwayRecords: Sendable, Hashable {
    public enum Kind: CaseIterable, Sendable, Hashable { case code, work }

    public struct Mark: Sendable, Hashable {
        public var on: Bool
        /// When it was pressed (ms).
        public var at: Int

        public init(on: Bool, at: Int) {
            self.on = on
            self.at = at
        }

        /// Of two records for one thing the newer; at one stamp, off.
        func joined(_ other: Mark) -> Mark { other.at > at || other.at == at && on && !other.on ? other : self }
    }

    public var code: Mark
    public var work: Mark
    /// By workspace key (src/shared/workspaceKey.ts).
    public var spaces: [String: Mark]

    public init(code: Mark = .init(on: false, at: 0), work: Mark = .init(on: false, at: 0), spaces: [String: Mark] = [:]) {
        self.code = code
        self.work = work
        self.spaces = spaces
    }

    /// A state's records. One from before workspaces had switches holds its two kinds alone.
    public init(_ state: AwayState) {
        guard let all = state.all else {
            code = Mark(on: state.code ?? state.enabled, at: Int(state.codeAt ?? state.at))
            work = Mark(on: state.work ?? state.enabled, at: Int(state.workAt ?? state.at))
            spaces = [:]
            return
        }
        code = Mark(on: all.code.on, at: Int(all.code.at))
        work = Mark(on: all.work.on, at: Int(all.work.at))
        spaces = (state.spaces ?? [:]).mapValues { Mark(on: $0.on, at: Int($0.at)) }
    }

    /// Every computer's records as one, as the computers join them among themselves: the newest press of each wins.
    public static func merged(_ all: [AwayRecords]) -> AwayRecords {
        guard var out = all.first else { return AwayRecords() }
        for next in all.dropFirst() {
            out.code = out.code.joined(next.code)
            out.work = out.work.joined(next.work)
            out.spaces.merge(next.spaces) { $0.joined($1) }
        }
        return out
    }

    static let chats = "chats"
    static let workChats = "workChats"

    /// A job and Work's chats are Work's, a repo and Chats are Code's; anything else is no key.
    public static func kind(of key: String) -> Kind? {
        if key == chats || key.hasPrefix("code:") && key.count > 5 { return .code }
        if key == workChats || key.hasPrefix("job:") && key.count > 4 { return .work }
        return nil
    }

    func all(_ kind: Kind) -> Mark { kind == .code ? code : work }

    /// A workspace's own record while it says something its kind's does not.
    private func own(_ key: String, _ kind: Kind) -> Mark? {
        guard let own = spaces[key] else { return nil }
        let wide = all(kind)
        return own.at > wide.at || own.at == wide.at && !own.on && wide.on ? own : nil
    }

    /// Whether this workspace's switch is on. A key that names no workspace is never away.
    public func on(_ key: String) -> Bool {
        guard let kind = Self.kind(of: key) else { return false }
        return (own(key, kind) ?? all(kind)).on
    }

    private func marks(_ kind: Kind) -> [Mark] {
        [all(kind)] + spaces.keys.filter { Self.kind(of: $0) == kind }.compactMap { own($0, kind) }
    }

    /// Any workspace is away: a stretch is running.
    public var any: Bool { Kind.allCases.contains { marks($0).contains(where: \.on) } }

    /// Every workspace is away; Work's counted only where some computer has Work.
    public func everywhere(work: Bool) -> Bool {
        marks(.code).allSatisfy(\.on) && (!work || marks(.work).allSatisfy(\.on))
    }

    /// When the running stretch began: the first press that is still on. Nil when none is.
    public var since: Int? { Kind.allCases.flatMap(marks).filter(\.on).map(\.at).min() }
}

/// Settings → Away's rows: one switch over everything, then one for each workspace of any computer.
public struct AwaySheet: Sendable, Hashable {
    public struct Space: Sendable, Hashable, Identifiable {
        /// Its key: the same workspace on two computers is one row.
        public var id: String
        public var name: String
        public var on: Bool
        /// Decisions its threads made in the stretch.
        public var decided: Int
    }

    /// What one computer that answered says.
    public struct Host: Sendable {
        public var records: AwayRecords
        public var places: [AwaySnapshot.Place]
        public var decided: AwayDecided
        public var work: Bool
        /// A linked computer is too old for one workspace alone.
        public var held: Bool
        /// The workspace each thread that decided is in, by thread; nil for one outside every workspace.
        public var threads: [String: SessionMeta]

        public init(_ snapshot: AwaySnapshot, places: [AwaySnapshot.Place], work: Bool, threads: [String: SessionMeta] = [:]) {
            records = AwayRecords(snapshot.state)
            self.places = places
            decided = snapshot.decided
            self.work = work
            held = snapshot.spacesHeld == true
            self.threads = threads
        }

        func key(_ thread: SessionMeta) -> String? {
            guard let workspace = thread.workspaceId else { return thread.scope == .work ? AwayRecords.workChats : AwayRecords.chats }
            return places.first { $0.workspaceId == workspace }?.key
        }
    }

    public var all: Bool
    public var spaces: [Space]
    public var held: Bool
    /// The stretch's decisions, whatever computer made them.
    public var decided: Int
    /// The running stretch's start, else when the last one ended; nil when he was never away.
    public var at: Int?
    /// Any workspace is away.
    public var on: Bool

    public init(_ hosts: [Host]) {
        let records = AwayRecords.merged(hosts.map(\.records))
        let work = hosts.contains(where: \.work)
        var names: [String: String] = [AwayRecords.chats: "Chats"]
        if work { names[AwayRecords.workChats] = "Work chats" }
        var tally: [String: Int] = [:]
        for host in hosts {
            for place in host.places where work || AwayRecords.kind(of: place.key) != .work {
                names[place.key] = names[place.key] ?? place.name
            }
            for thread in host.decided.threads where thread.count > 0 {
                if let meta = host.threads[thread.sessionId], let key = host.key(meta) { tally[key, default: 0] += Int(thread.count) }
            }
        }
        spaces = names.map { Space(id: $0, name: $1, on: records.on($0), decided: tally[$0] ?? 0) }
            // Chats last: they are what is left outside every workspace.
            .sorted { a, b in
                let ends = [a, b].map { $0.id == AwayRecords.chats || $0.id == AwayRecords.workChats }
                if ends[0] != ends[1] { return ends[1] }
                let order = a.name.localizedStandardCompare(b.name)
                return order == .orderedSame ? a.id < b.id : order == .orderedAscending
            }
        all = records.everywhere(work: work)
        on = records.any
        held = hosts.contains(where: \.held)
        decided = hosts.flatMap(\.decided.threads).reduce(0) { $0 + Int($1.count) }
        let ended = max(records.code.at, records.work.at, records.spaces.values.map(\.at).max() ?? 0)
        at = on ? records.since : ended > 0 ? ended : nil
    }

    /// How many workspaces are away: what the row outside says while it is not all of them.
    public var some: Int { spaces.count(where: \.on) }
}

/// What was decided without him, over every computer: each one's pages (`away.history`) as one list, newest first.
public struct AwayHistory: Sendable {
    public typealias Page = Methods.AwayHistory.Output
    public typealias Cursor = Methods.AwayHistory.Params.Before
    public static let feature = "away.history"

    public struct Row: Sendable, Hashable, Identifiable {
        public var environmentId: String
        public var row: Page.Row
        public var id: String { "\(environmentId):\(row.sessionId):\(row.seq)" }

        /// What the row says before the words; nil for a plain decision, whose words are the whole of it.
        public var label: String? {
            switch row.away.kind {
            case .question: "Answered"
            case .approval: "Skipped"
            case .allowed: "Allowed"
            case .decision, .unknown: nil
            }
        }

        /// "Fix the login, Atlas": the thread, and its workspace.
        public var place: String {
            [row.title.isEmpty ? "Untitled" : row.title, row.workspace ?? ""].filter { !$0.isEmpty }.joined(separator: ", ")
        }
    }

    /// Each computer read so far: its rows, and where its next page starts (nil: no more).
    private var hosts: [String: (rows: [Page.Row], next: Cursor?)] = [:]

    public init() {}

    public mutating func take(_ environmentId: String, _ page: Page) {
        var held = hosts[environmentId] ?? ([], nil)
        let known = Set(held.rows.map { "\($0.sessionId):\($0.seq)" })
        held.rows += page.rows.filter { !known.contains("\($0.sessionId):\($0.seq)") }
        held.next = page.next.map { Cursor(sessionId: $0.sessionId, seq: $0.seq, ts: $0.ts) }
        hosts[environmentId] = held
    }

    /// The rows that are surely in order: none older than what a computer with more to say has given so far.
    public var rows: [Row] {
        let floor = hosts.values.compactMap { $0.next == nil ? nil : $0.rows.last?.ts }.max() ?? 0
        var out: [Row] = []
        for (id, host) in hosts {
            for row in host.rows where row.ts >= floor { out.append(Row(environmentId: id, row: row)) }
        }
        return out.sorted { a, b in a.row.ts == b.row.ts ? a.id < b.id : a.row.ts > b.row.ts }
    }

    /// The computers with an older page, and where it starts.
    public var more: [(environmentId: String, before: Cursor)] {
        hosts.compactMap { id, host in host.next.map { (id, $0) } }.sorted { $0.environmentId < $1.environmentId }
    }
}
