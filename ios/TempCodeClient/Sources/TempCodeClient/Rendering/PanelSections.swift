import Foundation

// The desk's right panel as values (docs/IOS-DESIGN.md "iPad", "The panel"): which sections a thread has, in
// the desktop's order, the one shown first, when the column is drawn at all, the Panel button's dot, and the
// bounded memory of the section he chose per thread. The desktop's rule is `sectionsFor` in
// src/renderer/src/lib/rightPanel.ts; this is its subset for the iPad (no Activity, Computer, Files, Build or
// Debug). No SwiftUI here, and nothing reads a fold: the caller hands in counts.

/// One section of the panel, in the head's order (the desktop's `SECTIONS`).
public enum PanelSection: String, Sendable, Hashable, Codable, CaseIterable {
    case agents
    case results
    case changes
    case notes

    /// The name in the head's buttons and their labels (the desktop's `SECTION_LABEL`).
    public var title: String {
        switch self {
        case .agents: "Agents"
        case .results: "Results"
        case .changes: "Changes"
        case .notes: "Notes"
        }
    }

    /// The glyph the desktop's panel head draws for it (`SECTION_ICON` in surfaces/RightPanel.tsx), by the
    /// desktop's own name; the app maps it to its asset.
    public var glyph: String {
        switch self {
        case .agents: "Users"
        case .results: "Outbox"
        case .changes: "GitCompare"
        case .notes: "StickyNote"
        }
    }
}

/// What the thread's state says about its panel; the rules read nothing else. A subagent's screen draws its
/// root's panel, so its caller hands in the root's facts.
public struct PanelFacts: Sendable, Hashable {
    /// The facts are a root thread's. A subagent's own facts list nothing: only a root has a panel.
    public var root: Bool
    /// The thread's own subagents, live or done. A master's batch lives on its board, never here.
    public var agents: Int
    /// A Work thread's Results: what its tree sent and wrote that lasts.
    public var results: Int
    /// A Work thread: a job, not a checkout, so it lists no Changes (the desktop's `WORK_SECTIONS`).
    public var work: Bool
    /// Files the thread edited (`ThreadChanges.files`).
    public var changedFiles: Int
    /// A board on screen lists the changes already (an implementation thread, a master with a board): the panel
    /// offers none there, so the same files are never listed twice.
    public var boardListsChanges: Bool
    /// The thread's notes are written (not empty).
    public var notesWritten: Bool

    public init(root: Bool = true, agents: Int = 0, results: Int = 0, work: Bool = false, changedFiles: Int = 0, boardListsChanges: Bool = false, notesWritten: Bool = false) {
        self.root = root
        self.agents = agents
        self.results = results
        self.work = work
        self.changedFiles = changedFiles
        self.boardListsChanges = boardListsChanges
        self.notesWritten = notesWritten
    }
}

public enum PanelSections {
    /// The sections with something to show, in the head's order.
    ///
    /// Notes is listed whenever the column is drawn: when written, beside any other section, and on a plain
    /// chat he opened the panel on this visit (`shownThisVisit`). Notes is where he writes the first note, so a
    /// drawn column always holds its button, as every root's panel does on the desktop; but notes alone never
    /// draw a column that nothing else asked for.
    public static func sections(for facts: PanelFacts, shownThisVisit: Bool = false) -> [PanelSection] {
        guard facts.root else { return [] }
        var out = content(facts)
        if facts.notesWritten || !out.isEmpty || shownThisVisit { out.append(.notes) }
        return out
    }

    /// The sections the facts alone ask for, Notes aside.
    private static func content(_ facts: PanelFacts) -> [PanelSection] {
        var out: [PanelSection] = []
        if facts.agents > 0 { out.append(.agents) }
        if facts.work, facts.results > 0 { out.append(.results) }
        if !facts.work, !facts.boardListsChanges, facts.changedFiles > 0 { out.append(.changes) }
        return out
    }

    /// The section shown first: Agents when there are any, else Changes, else Notes. Results is never the
    /// default (the thread's head already says what it made); he reaches it by his press or More's Results.
    /// Only a list that holds Results alone opens on it, since it is the only one there is.
    public static func defaultSection(in sections: [PanelSection]) -> PanelSection? {
        for preferred in [PanelSection.agents, .changes, .notes] where sections.contains(preferred) { return preferred }
        return sections.first
    }

    /// The section the panel shows: the one he last chose for the thread while it is still listed, else the
    /// default. A chosen section that left (its agents archived, its changes now on a board) gives way without
    /// being forgotten, and comes back when its section does.
    public static func section(chosen: PanelSection?, facts: PanelFacts, shownThisVisit: Bool = false) -> PanelSection? {
        let listed = sections(for: facts, shownThisVisit: shownThisVisit)
        if let chosen, listed.contains(chosen) { return chosen }
        return defaultSection(in: listed)
    }

    /// Whether the thread screen draws the column: something to show (agents, results, changes or written
    /// notes), or the panel was shown in this visit, which keeps it for the visit. A plain chat with no notes
    /// gets none and reads centred.
    public static func drawn(facts: PanelFacts, shownThisVisit: Bool = false) -> Bool {
        !sections(for: facts, shownThisVisit: shownThisVisit).isEmpty
    }

    /// The Panel button carries the needs-you dot while the panel is shut and an agent waits: with the panel
    /// open the Agents list says it itself.
    public static func needsYouDot(panelShown: Bool, agentsWaiting: Int) -> Bool {
        !panelShown && agentsWaiting > 0
    }
}

/// The window's one panel toggle, kept in its own defaults key as his sidebar's is (the navigation snapshot is
/// not widened). On the first launch it is on.
public struct PanelToggle: Sendable, Hashable {
    public static let key = "desk.panel.shown"
    public static let firstTime = true

    public var shown: Bool

    public init(shown: Bool = PanelToggle.firstTime) {
        self.shown = shown
    }

    /// From what the defaults hold under `key`: a Bool, else the first time's answer (nothing saved yet, or a
    /// value of another type).
    public init(saved: Any?) {
        self.init(shown: (saved as? Bool) ?? PanelToggle.firstTime)
    }

    public mutating func toggle() { shown.toggle() }
}

/// The section he chose per thread, keyed by host and thread: the same session id on two hosts is two
/// threads. Bounded at `limit` entries, the least recently chosen dropped first. Saved as versioned JSON under
/// `key`; a save from another version or one that does not read comes back empty, never a crash. A field added
/// later must be optional, so an older save still reads.
public struct PanelMemory: Sendable, Hashable {
    public static let key = "desk.panel.sections"
    public static let limit = 200
    public static let version = 1

    public struct Thread: Sendable, Hashable, Codable {
        /// The host's environment id.
        public var host: String
        /// The thread's session id.
        public var session: String

        public init(host: String, session: String) {
            self.host = host
            self.session = session
        }
    }

    private struct Entry: Sendable, Hashable {
        var thread: Thread
        var section: PanelSection
    }

    /// Oldest choice first, newest last. A walk of at most `limit` entries per call: nothing to index.
    private var entries: [Entry] = []

    public init() {}

    public var count: Int { entries.count }

    /// The threads it holds, the least recently chosen first.
    public var threads: [Thread] { entries.map(\.thread) }

    public func chosen(for thread: Thread) -> PanelSection? {
        entries.last { $0.thread == thread }?.section
    }

    /// He chose `section` on `thread`: it becomes the newest entry, and past the bound the oldest goes.
    public mutating func choose(_ section: PanelSection, for thread: Thread) {
        entries.removeAll { $0.thread == thread }
        entries.append(Entry(thread: thread, section: section))
        if entries.count > Self.limit { entries.removeFirst(entries.count - Self.limit) }
    }

    // MARK: - the save

    private struct Saved: Codable {
        var version: Int
        var entries: [SavedEntry]
    }

    /// Every field optional, so one bad or future row is dropped alone.
    private struct SavedEntry: Codable {
        var host: String?
        var session: String?
        var section: String?
    }

    public func data() -> Data {
        let saved = Saved(version: Self.version, entries: entries.map { SavedEntry(host: $0.thread.host, session: $0.thread.session, section: $0.section.rawValue) })
        return (try? JSONEncoder().encode(saved)) ?? Data()
    }

    /// From a save: empty when there is none, it does not read, or it is another version's.
    public init(data: Data?) {
        guard let data, let saved = try? JSONDecoder().decode(Saved.self, from: data), saved.version == Self.version else { return }
        for row in saved.entries {
            guard let host = row.host, let session = row.session, let raw = row.section, let section = PanelSection(rawValue: raw) else { continue }
            choose(section, for: Thread(host: host, session: session))
        }
    }
}
