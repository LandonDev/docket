import Foundation
import TempCodeContract

/// One thing a thread runs as its row draws it, from the host's running book (`running.get`) or, on a host from
/// before it, from the background tasks the thread's own meta names.
public struct ThreadRun: Sendable, Hashable, Identifiable {
    /// How a Stop reaches it.
    public enum Stop: Sendable, Hashable {
        /// `running.stop` with the thing's id.
        case thing(String)
        /// `session.stopTask` with the task's id: a host from before the book.
        case task(String)
    }

    public var id: String
    public var name: String
    public var under: String
    public var kind: RunningThing.Kind
    /// It ended badly: its line is red.
    public var bad: Bool
    public var ended: Bool
    /// The thread whose agent app holds it, a subagent's own id for a subagent's thing.
    public var threadId: String
    /// The task whose output opens on a tap.
    public var output: String?
    public var stop: Stop?
    /// What Stop asks before it acts.
    public var askTitle: String
    public var askBody: String

    /// The rows of a book's answer: what runs in the host's order, then what ended badly. The agent app itself is
    /// left out (the thread's own Stop ends it), and so is a thing that ended well.
    public static func rows(_ things: [RunningThing], host: String, now: Double) -> [ThreadRun] {
        things.filter { $0.kind != .agent && ($0.state != .ended || $0.ended?.bad == true) }.map { thing in
            let ask = RunningWords.stopAsk(thing, host: host, now: now)
            return ThreadRun(id: thing.id, name: thing.name, under: RunningWords.under(thing, now: now), kind: thing.kind,
                             bad: thing.state == .ended, ended: thing.state == .ended, threadId: thing.threadId,
                             output: thing.tail ? thing.taskId : nil, stop: thing.stop && thing.state == .running ? .thing(thing.id) : nil,
                             askTitle: ask.title, askBody: ask.body)
        }
    }

    /// The rows of a host from before the book: the thread's background tasks, its subagents aside (Agents lists them).
    public static func rows(background: SessionMeta.Background?, threadId: String, host: String, now: Double) -> [ThreadRun] {
        (background?.tasks ?? []).filter { $0.kind != .agent }.map { task in
            let up = RunningWords.up(since: Double(task.startedAt), now: now)
            return ThreadRun(id: task.id, name: task.label, under: up, kind: .command, bad: false, ended: false, threadId: threadId,
                             output: task.id, stop: .task(task.id), askTitle: "Stop \(task.label) on \(host)?", askBody: "It ends now.")
        }
    }
}

/// The rows under a thread's running things (the phone's one way in to what a thread has): only those with
/// something behind them, so a plain chat's sheet holds its notes alone.
public enum ThreadPlace: String, Sendable, Hashable, CaseIterable {
    case agents, changes, review, results, notes, resources

    public struct Facts: Sendable, Hashable {
        /// A subagent's own screen has its changes and no notes of its own.
        public var root: Bool
        public var agents: Int
        public var changedFiles: Int
        /// The thread's board lists its changes already.
        public var boardListsChanges: Bool
        public var reviewed: Bool
        public var results: Int
        public var resources: Int

        public init(root: Bool = true, agents: Int = 0, changedFiles: Int = 0, boardListsChanges: Bool = false, reviewed: Bool = false, results: Int = 0, resources: Int = 0) {
            self.root = root
            self.agents = agents
            self.changedFiles = changedFiles
            self.boardListsChanges = boardListsChanges
            self.reviewed = reviewed
            self.results = results
            self.resources = resources
        }
    }

    /// Notes is always there on a root: it is where the first note is written.
    public static func shown(_ facts: Facts) -> [ThreadPlace] {
        allCases.filter { place in
            switch place {
            case .agents: facts.agents > 0
            case .changes: facts.changedFiles > 0 && !facts.boardListsChanges
            case .review: facts.root && facts.reviewed
            case .results: facts.root && facts.results > 0
            case .notes: facts.root
            case .resources: facts.root && facts.resources > 0
            }
        }
    }

    public var title: String {
        switch self {
        case .agents: "Agents"
        case .changes: "Changes"
        case .review: "Review"
        case .results: "Results"
        case .notes: "Notes"
        case .resources: "Resources"
        }
    }
}

/// Undo and Keep over the files a thread changed (the desktop's strip over the composer), in its words.
public enum ChangesUndo {
    /// The question before Undo; `left` files the host will leave as they are, since other hands may be in them.
    public static func ask(names: [String], left: Int) -> (title: String, body: String) {
        let one = names.count == 1
        var body = one ? "It goes back to before this thread changed it." : "They go back to before this thread changed them."
        if left > 0 {
            body += left == 1
                ? " 1 more file it changed stays as it is, since your own work may be in it."
                : " \(left) more files it changed stay as they are, since your own work may be in them."
        }
        return (one ? "Undo \(names[0])?" : "Undo \(names.count) files?", body)
    }

    /// What is said once it is done: nil when nothing needs saying.
    public static func done(asked: Int, left: Int, kept: Bool) -> String {
        if left >= asked, asked > 0 { return left == 1 ? "Nothing undone: the file changed just now" : "Nothing undone: the files changed just now" }
        let stayed = left > 0 ? (left == 1 ? "1 file changed just now and stays as it is. " : "\(left) files changed just now and stay as they are. ") : ""
        return kept ? "Undone. \(stayed)The files as they were are kept for 30 days." : stayed.isEmpty ? "Undone" : "Undone. \(stayed)".trimmingCharacters(in: .whitespaces)
    }
}
