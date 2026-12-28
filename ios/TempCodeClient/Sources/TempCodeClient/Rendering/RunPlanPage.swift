import Foundation
import TempCodeContract

// A master's run plan as the phone reads it (docs/agents/run-plan.md; the
// desktop's surfaces/threads/master/runPlan/planModel.ts and planWords.ts):
// the rounds, what of each runs, what waits and for what. It presses
// nothing: he steers the plan by telling its master. A thread that began
// says the state the board says for it (`mark(of:)`), so the plan can never
// disagree with the board under it; one still to start says what the host's
// plan says of it. Pure, so every word is tested without a host.
public enum RunPlanPage {
    /// A state as the board draws it, and whether the thread is at rest there (its Finished group).
    public struct Mark: Hashable, Sendable {
        public let state: MasterBoard.RowState
        public let word: String
        /// Why it only waits, where the board says so.
        public var why = ""
        public var finished = false

        public init(state: MasterBoard.RowState, word: String, why: String = "", finished: Bool = false) {
            self.state = state
            self.word = word
            self.why = why
            self.finished = finished
        }
    }

    /// A thread that began, as the plan's host last said it stood: what the board is asked for its state by.
    public struct Stands: Hashable, Sendable {
        public let sessionId: String
        /// Its computer's id; nil for the master's own.
        public let environmentId: String?
        public let status: SessionStatus?
        public let landed: Bool
        public let archived: Bool
    }

    /// One thread of the plan.
    public struct ThreadRow: Hashable, Sendable, Identifiable {
        public let id: String
        public let title: String
        public let type: ThreadType
        public let master: Bool
        /// nil for one still to start with nothing of its own to say: its round says when.
        public let mark: Mark?
        /// What follows the state: "after Offline maps", why it could not start.
        public let notes: [String]
        /// The session that ran it, which a tap opens; nil for one still to start.
        public let stands: Stands?

        public var begun: Bool { stands != nil }
        var finished: Bool { mark?.finished == true }
    }

    /// A round, or the plain group of the threads outside every round.
    public struct Section: Hashable, Sendable, Identifiable {
        public enum Phase: Hashable, Sendable { case now, next, past }

        public let id: String
        /// "Round 2: Screens"; in a plan of one round, when it starts, and nil once it runs.
        public let title: String?
        public let note: String?
        /// "3 of 8 done" while it runs, when it starts before that.
        public let aside: String?
        public let phase: Phase
        public let rows: [ThreadRow]
    }

    public struct View: Hashable, Sendable {
        /// What runs, what comes next, then the rounds that are done.
        public let sections: [Section]
        public let done: Int
        public let total: Int
        /// What waits for him, in the host's words.
        public let waitLine: String?
        public let note: String?

        /// "4 of 9 done".
        public var tally: String { "\(done) of \(total) done" }

        /// The one fact the board's own rows do not say: what waits for him, else what comes next and when.
        public var next: String? {
            if let waitLine { return waitLine }
            guard let next = sections.first(where: { $0.phase == .next }) else { return nil }
            guard let title = next.title else { return nil }
            return next.aside.map { "\(title) starts \(inSentence($0))" } ?? "Starts \(inSentence(title))"
        }
    }

    // MARK: words (planWords.ts)

    /// Names in one phrase: "A", "A and B", "A and 2 more".
    static func names(_ names: [String]) -> String {
        guard names.count > 1 else { return names.first ?? "" }
        return names.count == 2 ? "\(names[0]) and \(names[1])" : "\(names[0]) and \(names.count - 1) more"
    }

    /// A phrase inside a sentence: "When round 1 lands" reads "when round 1 lands"; "iOS build" and "QA" stay.
    static func inSentence(_ words: String) -> String {
        words.range(of: "^([A-Z][a-z]|A )", options: .regularExpression) == nil ? words : words.prefix(1).lowercased() + words.dropFirst()
    }

    /// When a round that has not started will. `above`: the plan begins once the batch above its master has. `asks`:
    /// the plan waits for his word. `on`: the few threads that alone hold it, once the round before runs.
    static func starts(_ begins: RunPlanAnswer.Plan.Round.Begins, index: Int, above: Bool = false, asks: Bool = false, held: Bool = false, on: [String] = []) -> String {
        if held { return "On hold" }
        if index == 0 { return above ? "With the batch above" : asks ? "On your word" : "Starting" }
        if begins == .press { return "On your word" }
        let landed = begins == .landed
        if !on.isEmpty, on.count <= 2 {
            return "When \(names(on)) \(on.count == 1 ? (landed ? "lands" : "is done") : (landed ? "land" : "are done"))"
        }
        return landed ? "When round \(index) lands" : "When round \(index) is done"
    }

    // MARK: the board's own states

    /// A batch thread's state as one mark and one word (rowState.ts `rowStateOf`): the board's own decision, with the
    /// word its headings carry said on the row.
    public static func mark(of placed: MasterBoard.Placed) -> Mark {
        let line = MasterBoard.line(placed) { MasterBoard.clockTime($0) }
        switch placed.group {
        case .landed:
            let word = placed.landed ? "Landed" : line.detail == MasterBoard.notLanded ? MasterBoard.notLanded : StatusWord.done
            return Mark(state: .done, word: word, finished: true)
        case .waiting:
            let link = placed.wait?.kind == .hostLink
            return Mark(state: .queued, word: link ? "Offline" : placed.row.status == .queued ? StatusWord.queued : "Waiting", why: link ? "" : line.detail)
        case .needs, .working:
            return Mark(state: line.state, word: line.state == .watching ? StatusWord.working : line.state.word)
        }
    }

    /// The board's rows as the plan asks them for a thread's state: by the thread, on whichever computer it runs. A plan
    /// and the build it started are one row, found by either.
    public static func marks(_ placed: [MasterBoard.Placed]) -> (Stands) -> Mark? {
        var byThread: [String: MasterBoard.Placed] = [:]
        for one in placed {
            byThread[one.row.sessionId] = one
            if let plan = one.row.plan, byThread[plan.id] == nil { byThread[plan.id] = one }
        }
        return { stands in byThread[stands.sessionId].map(mark(of:)) }
    }

    /// What the plan's host said of a thread the board has no row of (one archived since, a computer this phone is not
    /// paired with).
    static func hostMark(_ state: RunPlanAnswer.View.Thread.State, status: SessionStatus?) -> Mark {
        switch state {
        case .landed: Mark(state: .done, word: "Landed", finished: true)
        case .rest: Mark(state: .done, word: StatusWord.done, finished: true)
        case .queued: Mark(state: .queued, word: StatusWord.queued)
        default: hostMark(status: status)
        }
    }

    static func hostMark(status: SessionStatus?) -> Mark {
        switch status {
        case .waiting?: Mark(state: .waiting, word: StatusWord.needsYou)
        case .error?: Mark(state: .failed, word: StatusWord.failed)
        case .stopped?: Mark(state: .stopped, word: StatusWord.stopped)
        case .paused?: Mark(state: .paused, word: StatusWord.paused)
        case .queued?: Mark(state: .queued, word: StatusWord.queued)
        case .idle?, .done?: Mark(state: .done, word: StatusWord.done, finished: true)
        default: Mark(state: .working, word: StatusWord.working)
        }
    }

    // MARK: the page

    /// The page's reading of one answer; nil with no plan, or one whose every thread is gone. `markOf` is the board's
    /// state for a thread that began, nil where the board has no row of it.
    public static func view(_ answer: RunPlanAnswer?, masterHost: String, markOf: (Stands) -> Mark?) -> View? {
        guard let answer, let plan = answer.plan, let host = answer.view else { return nil }
        let hostThread = Dictionary(host.threads.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let hostRound = Dictionary(host.rounds.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let threads = plan.threads.filter { $0.dropped == nil && hostThread[$0.id]?.gone != true }
        guard !threads.isEmpty else { return nil }
        let byId = Dictionary(plan.threads.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let joined = answer.joined ?? []
        let runs = { (id: String) in hostRound[id]?.state == .released }
        // Nothing of it has begun or was let go: the whole plan waits.
        let whole = !threads.contains { !$0.runs.isEmpty || ![.proposed, .changed].contains(hostThread[$0.id]?.state ?? .proposed) }
        let above = plan.itself == true && answer.begins == .starter && whole
        let asks = whole && !above
        func far(_ id: String) -> String? { id == "here" || id == masterHost ? nil : id }

        func row(_ thread: RunPlanAnswer.Plan.Thread, roundRuns: Bool) -> ThreadRow {
            let said = hostThread[thread.id]
            let stands = thread.runs.last.map { run in
                Stands(sessionId: said?.sessionId ?? run.sessionId, environmentId: far(said?.host ?? run.host), status: said?.status, landed: said?.landed == true, archived: said?.archived == true)
            }
            var notes: [String] = []
            let mark: Mark?
            if let stands {
                mark = markOf(stands) ?? hostMark(said?.state ?? .running, status: stands.status)
                if let why = mark?.why, !why.isEmpty { notes.append(inSentence(why)) }
            } else {
                let state = said?.state ?? .proposed
                mark = switch state {
                case .starting, .due: Mark(state: .working, word: "Starting")
                case .held: Mark(state: .failed, word: "Could not start")
                default:
                    if thread.holdAt != nil {
                        Mark(state: .paused, word: "On hold")
                    } else if state == .proposed || state == .changed, !whole {
                        Mark(state: .waiting, word: StatusWord.needsYou)
                    } else {
                        roundRuns ? Mark(state: .queued, word: "Waiting") : nil
                    }
                }
                if let why = thread.held?.why { notes.append(why) }
                // What it still waits for, by the host; before the host can say (a round not begun), what the plan names.
                let waits = (said?.waits?.after ?? thread.after ?? []).compactMap { byId[$0] }.filter { $0.dropped == nil }.map(\.title)
                if !waits.isEmpty { notes.append("after \(names(waits))") } else if said?.waits?.atOnce == true { notes.append("for a free place") }
                if thread.thenBuild == true { notes.append("then its build") }
            }
            return ThreadRow(id: thread.id, title: said?.title ?? thread.title, type: thread.threadType, master: thread.master == true, mark: mark, notes: notes, stands: stands)
        }
        func joinedRow(_ thread: RunPlanAnswer.Joined) -> ThreadRow {
            let stands = Stands(sessionId: thread.sessionId, environmentId: far(thread.host), status: thread.status, landed: thread.landed == true, archived: thread.archived == true)
            let mark = markOf(stands) ?? (thread.landed == true ? hostMark(.landed, status: nil) : hostMark(status: thread.status))
            return ThreadRow(id: "s:\(thread.sessionId)", title: thread.title, type: thread.threadType, master: thread.master == true, mark: mark, notes: mark.why.isEmpty ? [] : [inSentence(mark.why)], stands: stands)
        }

        let known = Set(plan.rounds.map(\.id))
        let outside = joined.filter { thread in thread.gone != true && !(thread.round.map(known.contains) ?? false) }.map(joinedRow)
        let headed = plan.rounds.count > 1 || !outside.isEmpty
        var now: [Section] = []
        var next: [Section] = []
        var past: [Section] = []
        var all: [ThreadRow] = []
        func place(_ id: String, _ title: String?, _ rows: [ThreadRow]) {
            let done = rows.count(where: \.finished)
            let open = done < rows.count
            let section = Section(id: id, title: title, note: nil, aside: headed ? "\(done) of \(rows.count) done" : nil, phase: open ? .now : .past, rows: rows)
            if open { now.append(section) } else { past.append(section) }
        }
        for (index, round) in plan.rounds.enumerated() {
            let roundRuns = runs(round.id)
            let rows = threads.filter { $0.round == round.id }.map { row($0, roundRuns: roundRuns) } + joined.filter { $0.round == round.id && $0.gone != true }.map(joinedRow)
            all += rows
            let name = round.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let title = headed ? (name.isEmpty ? "Round \(index + 1)" : "Round \(index + 1): \(name)") : nil
            let note = round.note?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            // A thread started here before the round's turn runs now, whatever its round waits for.
            if !rows.isEmpty, roundRuns || rows.contains(where: { $0.begun && !$0.finished }) {
                place(round.id, title, rows)
            } else if !roundRuns, !rows.isEmpty || !note.isEmpty {
                let hold = hostRound[round.id]
                let before = index > 0 ? plan.rounds[index - 1].id : nil
                // The few that alone hold it, once others of the round before are done; else that round itself is what it waits for.
                let holding = hold?.holding ?? []
                let on = before.map { id in runs(id) && holding.count < threads.count { $0.round == id } } == true ? holding.compactMap { byId[$0]?.title } : []
                let when = RunPlanPage.starts(round.begins, index: index, above: above, asks: asks || host.waitLine != nil, held: hold?.state == .paused, on: on)
                // A plan of one round has no round to name: when it starts is its heading.
                next.append(Section(id: round.id, title: title ?? when, note: rows.isEmpty ? note : nil, aside: title == nil ? nil : when, phase: .next, rows: rows))
            }
        }
        if !outside.isEmpty {
            all += outside
            place("outside", "Outside the rounds", outside)
        }
        let note = plan.note?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return View(sections: now + next + past, done: all.count(where: \.finished), total: all.count, waitLine: host.waitLine?.title, note: note.isEmpty ? nil : note)
    }
}
