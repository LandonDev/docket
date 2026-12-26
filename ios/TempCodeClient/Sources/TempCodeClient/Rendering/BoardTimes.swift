import Foundation
import TempCodeContract

// The board's expected times (docs/agents/etas.md "What he sees", the
// desktop's master/boardModel.ts `comingRows`, master/rowBody.ts `rowDue`
// and `rowFact`, master/boardTimes.tsx): when the whole batch will be done,
// in the head; a row's finish under a heading that says "Done by"; and a
// row for each thing that has not started. Every time is the host's instant
// said on a 12-hour clock in this device's own zone (`EtaWords`), in one way
// (`dueClock`): the head's finish and the last row under it are the same
// instant in the same words. With no time from the host nothing is said, and
// a time whose moment has passed with no new one is no time (`etaLive`): a
// wrong time is worse than none.

extension MasterBoard {
    /// What the times in a group's clock column are, said once over it.
    public static let doneBy = "Done by"
    /// What the percents are, said once: over the head's figure, and as Working's other sorting word.
    public static let doneWord = "Done"
    /// What names Working's two sort presses where no column stands under them (an accessibility size).
    public static let sortByWords = "Sort by"
    /// What the head's finish is, over its time.
    public static let doneAbout = "Done about"

    // MARK: a subagent's line

    /// A subagent's time on its line under its thread's row: how far along it is, and its finish in the words the
    /// row's own finish is said in (`due`).
    public struct AgentTime: Hashable, Sendable {
        /// 0 to 99; nil where the host sends no progress for it.
        public let percent: Int?
        /// "7:19 AM", "Tue 12:20 AM", unbroken.
        public let due: String

        public init(percent: Int?, due: String) {
            self.percent = percent
            self.due = due
        }
    }

    /// A subagent's time from its row's digest (`BoardDigest.agents`; rowBody.ts `agentTime`): its percent counted
    /// on to the row's clock, as a row's is (`EtaPercent`), and its finish as the row's clock says one. Nil with no
    /// time, and for one whose moment has passed with no new one: then it has no line.
    public static func agentTime(_ eta: BoardDigest.Agent?, now: Int, zone: TimeZone = .autoupdatingCurrent) -> AgentTime? {
        guard let eta else { return nil }
        let at = now > 0 ? now : eta.asOf
        guard EtaWords.etaLive(at: eta.at, now: at) else { return nil }
        let percent = eta.progress.map { EtaPercent.percent(worked: $0.worked, total: $0.total, rate: $0.rate, floor: $0.floor, asOf: eta.asOf, now: at) }
        return AgentTime(percent: percent, due: due(eta.at, now: at, zone: zone))
    }

    /// One line under a row: a subagent, and its time where it is at work and timed.
    public struct TimedAgent: Hashable, Sendable, Identifiable {
        public var id: String { agent.id }
        public let agent: AgentLine
        public let time: AgentTime?
    }

    /// The lines a row draws of its subagents (`boardAgents`): every one that waits on him, then each at work
    /// that its host has a live time for, at most `cap` in all. `times` is the row's digest's, nil where the row
    /// draws no time of its own (it stands under no "Done by", or its host is out of reach): then only the
    /// waiting ones. A working agent with no time has no line: its thread says what it does.
    public static func agentLines(_ agents: [AgentLine], times: [String: BoardDigest.Agent]?, now: Int, zone: TimeZone = .autoupdatingCurrent, cap: Int = agentLineCap) -> [TimedAgent] {
        let waiting = agents.filter { $0.status == .waiting && !$0.cleared }.map { TimedAgent(agent: $0, time: nil) }
        let timed = agents.filter(\.works).compactMap { agent in
            agentTime(times?[agent.id], now: now, zone: zone).map { TimedAgent(agent: agent, time: $0) }
        }
        return Array((waiting + timed).prefix(cap))
    }

    // MARK: what has not started

    /// A thing that has not started, as a Waiting row (the host's
    /// `BatchEta.coming`): a thread the master said it will start, or one of
    /// the batch's own steps, with why it waits and when it is expected done.
    public struct ComingRow: Hashable, Sendable, Identifiable {
        public let id: String
        public let kind: Coming.Kind
        public let title: String
        public let cause: String
        public let eta: Eta?

        public init(id: String, kind: Coming.Kind, title: String, cause: String, eta: Eta?) {
            self.id = id
            self.kind = kind
            self.title = title
            self.cause = cause
            self.eta = eta
        }
    }

    /// "After the tests", "After Send to TestFlight": a step's one-word name reads as a thing, a longer one as his own name for it.
    static func afterStep(_ name: String) -> String {
        name.contains(where: \.isWhitespace) ? "After \(name)" : "After the \(name.lowercased())"
    }

    /// Why a planned thread has not started: what it waits for, by the master's own names.
    static func plannedCause(_ after: [String]?) -> String {
        let names = (after ?? []).filter { !$0.isEmpty }
        switch names.count {
        case 0: return "Not started"
        case 1: return "After \(names[0])"
        case 2: return "After \(names[0]) and \(names[1])"
        default: return "After \(names[0]) and \(names.count - 1) more"
        }
    }

    /// The rows for what has not started, in the order the host expects
    /// them. A step that runs or has failed is a row of its own already
    /// (`skip`): it is left out, and the step after it still says it comes
    /// after it. A check a landing still owes (`landing`) says the thread
    /// whose merge it follows; one left of a run in hand comes after the
    /// check before it.
    public static func comingRows(_ coming: [Coming]?, skip: Set<String> = []) -> [ComingRow] {
        var rows: [ComingRow] = []
        var before: String?
        for c in coming ?? [] {
            if c.kind == .planned {
                rows.append(ComingRow(id: c.id, kind: c.kind, title: c.title, cause: plannedCause(c.after), eta: c.eta))
                continue
            }
            let title = BoardAccount.stepWord(c.title)
            let merged = c.landing?.after.flatMap { $0.isEmpty ? nil : $0 }
            let cause = merged.map { "After \($0) merges" } ?? before.map(afterStep) ?? (c.landing != nil ? "After the last merge" : "When every thread is done")
            if !skip.contains(c.id) {
                rows.append(ComingRow(id: c.id, kind: c.kind, title: title, cause: cause, eta: c.eta))
            }
            before = title
        }
        return rows
    }

    /// The steps that are over (passed, skipped): no row, and no longer coming, whatever an older look still lists.
    public static func settledSteps(_ steps: [BatchSteps.LiveStep]) -> [String] {
        steps.filter { $0.status != .pending && $0.status != .running && $0.status != .failed }.map(\.id)
    }

    // MARK: a row's finish

    /// Whether a row's host says when it will be done, and that time still stands.
    public static func timed(_ placed: Placed, now: Int) -> Bool {
        EtaWords.etaLive(at: placed.digest?.eta?.at, now: now)
    }

    /// A Working or Waiting row's finish as its clock says it, in this
    /// device's zone: "8:20 AM", another day "Tue 12:20 AM", the head's own
    /// words for the same instant (`EtaWords.dueClock`). "" with no time
    /// from the host, and for one whose moment has passed with no new one:
    /// under a heading that says "Done by" a row says its finish or nothing.
    public static func due(_ at: Int?, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        guard let at, EtaWords.etaLive(at: at, now: now) else { return "" }
        return whole(EtaWords.dueClock(at, now: now, zone: zone))
    }

    /// The same from the row's whole forecast: while it is weak (`job.weak`) the range in the one time's place,
    /// on two lines broken after "to" ("2:10 to" over "2:50 PM"), so the column stays a time wide.
    public static func due(_ eta: ThreadEta?, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        guard let eta, EtaWords.etaLive(at: eta.at, now: now) else { return "" }
        let range = EtaWords.weakRange(low: eta.low, high: eta.high, weak: eta.job?.weak, now: now, zone: zone)
        guard let cut = range.range(of: " to ") else { return due(eta.at, now: now, zone: zone) }
        return "\(whole(String(range[..<cut.lowerBound])))\u{00a0}to\n\(whole(String(range[cut.upperBound...])))"
    }

    /// Whether a thread at rest has a job still open: between turns its review, its fixes or its landing go on
    /// (threadGroups.ts `openJob`). The host says so on the row's own forecast (`job.between`); the phone's
    /// thread carries no time of its own, so the digest is where it reads it. An older host says none.
    public static func openJob(status: SessionStatus, eta: ThreadEta?) -> Bool {
        (status == .idle || status == .done) && eta?.job?.between == true
    }

    /// A time as one unbroken run for a line that may wrap: "2:00 PM" never leaves its "PM" on the next line (a
    /// large text size). The words are `EtaWords`'; only the spaces inside them hold.
    public static func whole(_ time: String) -> String {
        time.replacingOccurrences(of: " ", with: "\u{00a0}")
    }

    /// What a row says of its thread beyond its line, each in its own place (rowBody.ts `rowFacts`; docs/IOS-DESIGN.md
    /// "The rows, grounded"): `late`, how far its finish has slipped ("28 min late"), under the finish on the row's
    /// trailing edge; `quiet`, the amber one ("no output for 11m": the thread may be stuck), under that; `run`, the
    /// command's own count or sign of life ("14 of 40"), which belongs to the line of what the thread runs and is
    /// one comma sentence with it. A row may be both late and quiet: each is said. "" for a fact the row has not.
    public struct RowFacts: Hashable, Sendable {
        /// Where its job stands where that is not the build ("In review", "Fixing", "Landing"), over `late`.
        public let stage: String
        public let late: String
        public let quiet: String
        public let run: String

        public init(stage: String = "", late: String = "", quiet: String = "", run: String = "") {
            self.stage = stage
            self.late = late
            self.quiet = quiet
            self.run = run
        }

        public static let none = RowFacts()
    }

    /// A Working or Waiting row's facts. Late is said only where the row's clock is its finish (`timed`) and that
    /// time still stands; the quieter sign of life only where the row's line is what the thread runs (`busy`): a
    /// thread that posted a status of its own has said where it stands. A row whose host is not heard (`heard`
    /// false) says no fact of life (`RunWords.lineFact`). The stage is said with the finish it belongs to.
    public static func facts(_ placed: Placed, now: Int, busy: Bool, timed: Bool, heard: Bool = true) -> RowFacts {
        let fact = RunWords.lineFact(placed.row.meta?.busyWith, now: now, heard: heard)
        var late = ""
        if timed, let eta = placed.digest?.eta, EtaWords.etaLive(at: eta.at, now: now) { late = EtaWords.lateFact(slip: eta.slip) }
        let stage = timed ? EtaWords.stageWords(placed.digest?.eta?.job?.now) : ""
        return RowFacts(stage: stage, late: late, quiet: fact?.warn == true ? fact?.text ?? "" : "", run: busy && fact?.warn == false ? fact?.text ?? "" : "")
    }

    /// How far along a Working row is, as a whole percent, and what its bar fills to (rowBody.ts `rowPercent`):
    /// the host's own number, from the estimator's worked clock (`eta.progress`, said by `EtaPercent`), counted
    /// on to `now` so it moves between pushes on the board's tick. Never the share of tasks ticked: the tally
    /// under the bar says that, and the two differ. Nil where the host sends none, where the row is not at work,
    /// and for a time whose moment has passed with no new one: no percent stands beside a blank finish.
    public static func percent(_ placed: Placed, now: Int) -> Int? {
        guard placed.group == .working, let eta = placed.digest?.eta, EtaWords.etaLive(at: eta.at, now: now) else { return nil }
        return EtaPercent.of(eta, now: now)
    }

    /// The batch's percent, for the head (boardTimes.tsx): the work behind its threads over all that is expected,
    /// from `BatchEta.progress` counted on from the finish's own instant; only with a finish that still stands.
    public static func batchPercent(_ eta: BatchEta?, now: Int) -> Int? {
        guard let eta, let finish = eta.finish, let p = eta.progress, EtaWords.etaLive(at: finish.at, now: now) else { return nil }
        return EtaPercent.percent(worked: p.worked, total: p.total, rate: p.rate, floor: p.floor, asOf: finish.asOf, now: now)
    }

    /// A bar's fill by how far along (rowBody.ts `doneBand`; Landon: "colored red orange yellow green based on
    /// amount done"): four bands and no gradient, so a row reads at a glance and two rows a few percent apart
    /// look alike. Under 25 red, 25 to 49 orange, 50 to 74 yellow, 75 and up green. The fill alone: the figure
    /// and the tally keep their ink.
    public enum DoneBand: String, Sendable, Hashable {
        case low, some, most, near

        public static func of(_ percent: Int) -> DoneBand {
            percent < 25 ? .low : percent < 50 ? .some : percent < 75 ? .most : .near
        }
    }

    /// The minutes a task's name ends with ("(40m)", "(1h 30m)", "(4m left)"; src/shared/estimate.ts
    /// `minutesIn`); nil when it names none, or none above 0 and within a week.
    public static func minutesIn(_ name: String) -> Double? {
        guard let match = estimateMatch(name) else { return nil }
        func number(_ group: Int) -> Double? { Range(match.range(at: group), in: name).flatMap { Double(name[$0]) } }
        guard number(1) != nil || number(2) != nil else { return nil }
        let minutes = (number(1) ?? 0) * 60 + (number(2) ?? 0)
        return minutes > 0 && minutes <= 7 * 24 * 60 ? minutes : nil
    }

    /// When each task of a row's list is expected to end, by the task's place in the list, as its line's end
    /// says it (rowBody.ts `taskDues`): the host's steps are the tasks not done, in the list's order. The times
    /// are one list's: where any task not done is not its step (another name, other minutes of its own, another
    /// state, or a count that differs: the list moved since the host looked), no task is given a time, since
    /// each step's end rests on the ones before it. A list longer than the host lists (`more`) is timed as far
    /// as its steps go. A time that has outlived its moment says nothing.
    public static func taskDues(_ todos: [BoardDigest.Todo], eta: ThreadEta?, now: Int, zone: TimeZone = .autoupdatingCurrent) -> [String?] {
        let none = [String?](repeating: nil, count: todos.count)
        let steps = eta?.steps ?? []
        let open = todos.filter { $0.status != .completed }
        guard let eta, EtaWords.etaLive(at: eta.at, now: now), !steps.isEmpty, open.count == steps.count + (eta.more ?? 0) else { return none }
        for (step, todo) in zip(steps, open) {
            guard step.name == stripEstimate(todo.content).trimmingCharacters(in: .whitespacesAndNewlines),
                  step.minutes == minutesIn(todo.content), step.status.rawValue == todo.status.rawValue
            else { return none }
        }
        var next = 0
        return todos.map { todo in
            guard todo.status != .completed else { return nil }
            defer { next += 1 }
            // A step's own time that has passed with no new one says nothing, whatever the thread's finish.
            guard next < steps.count, let at = steps[next].at, EtaWords.etaLive(at: at, now: now) else { return nil }
            return whole(EtaWords.dueClock(at, now: now, zone: zone))
        }
    }

    /// "15 of 16 tasks": the tally in words, under the bar (rowBody.ts `tallyWords`).
    public static func tallyWords(_ tally: Tally) -> String {
        "\(tally.done) of \(tally.total) \(tally.total == 1 ? "task" : "tasks")"
    }

    /// One task of a row's open list (docs/IOS-DESIGN.md "The rows, grounded"): its state for its mark, its name,
    /// and when it is expected done. Where its time is said the name drops the minutes it ends with (the time
    /// says the same and more); with no time it keeps them, as the thread wrote it.
    public struct TaskLine: Hashable, Sendable, Identifiable {
        public let id: Int
        public let text: String
        public let status: TodoStatus
        /// When the task is expected done ("3:20 PM"), on the line's trailing edge; nil where the host says none.
        public let due: String?
    }

    /// The tasks a Working row's tally opens in place, in the thread's own order; none where the host sent no
    /// list (a tally from the thread's count alone has no names to show, so it is no press).
    public static func taskLines(_ placed: Placed, now: Int? = nil, zone: TimeZone = .autoupdatingCurrent) -> [TaskLine] {
        guard placed.group == .working, tally(placed) != nil else { return [] }
        let todos = placed.digest?.todos ?? []
        let dues = now.map { taskDues(todos, eta: placed.digest?.eta, now: $0, zone: zone) } ?? [String?](repeating: nil, count: todos.count)
        return todos.enumerated().map { index, todo in
            let status: TodoStatus = switch todo.status {
            case .completed: .completed
            case .inProgress: .inProgress
            default: .pending
            }
            let due = dues[index]
            let name = due == nil ? todo.content : stripEstimate(todo.content)
            return TaskLine(id: index, text: name.trimmingCharacters(in: .whitespacesAndNewlines), status: status, due: due)
        }
    }

    /// The tally as a reader hears it: "Tasks, 4 of 7 done" (the fold's name), which the eye reads as "4 of 7 tasks".
    public static func tallySpoken(_ tally: Tally) -> String { "Tasks, \(tally.done) of \(tally.total) done" }

    /// The estimate a task's name ends with, as estimate.ts `ESTIMATE` matches it: group 1 its hours, group 2 its
    /// minutes. Compiled once for the app's run: the board asks it of every open task of every Working row at
    /// each pass, and a compile a call was most of what a pass cost.
    private static let estimate = try! NSRegularExpression(
        pattern: #"\s*\(\s*~?\s*(?:([0-9]+(?:\.[0-9]+)?)\s*h(?:rs?|ours?)?\.?)?\s*(?:([0-9]+(?:\.[0-9]+)?)\s*m(?:ins?|inutes?)?\.?)?\s*(?:left|more|to go|remaining)?\s*\)\s*\.?\s*$"#,
        options: [.caseInsensitive]
    )

    /// Where a task's name ends with an estimate (`estimate`); nil when it ends with none (a bracket with neither
    /// hours nor minutes is no estimate).
    private static func estimateMatch(_ name: String) -> NSTextCheckingResult? {
        guard let match = estimate.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)),
              match.range(at: 1).location != NSNotFound || match.range(at: 2).location != NSNotFound
        else { return nil }
        return match
    }

    /// A task's name without the estimate it ends with ("Fix the parser (40m)" reads "Fix the parser", and so
    /// does one renamed to what is left, "Fix the parser (4m left)"; the desktop's src/shared/estimate.ts
    /// `stripEstimate`): the step's clock time says the same and more.
    public static func stripEstimate(_ name: String) -> String {
        guard let match = estimateMatch(name), let cut = Range(match.range, in: name) else { return name }
        var kept = String(name[..<cut.lowerBound])
        while kept.last?.isWhitespace == true { kept.removeLast() }
        return kept
    }

    // MARK: words that tick

    /// Words whose number ticks ("9m", "no output for 11m", "1h 5m") as wide as they get while it does: every
    /// number in them reads as two digits at least, and the "<" of "<1m" stands for one. Under tabular digits
    /// that is the width of "59m" for every minute of the hour, so a view that reserves it keeps its width from
    /// one tick to the next and the words beside it never wrap again by themselves. The words change width only
    /// when they change form ("59m" to "1h", "1h" to "1h 1m"). Never drawn: a measure for the words that are.
    public static func steady(_ words: String) -> String {
        let characters = Array(words)
        func digit(_ character: Character) -> Bool { character.isASCII && character.isNumber }
        var out = ""
        // The digits of the number being read.
        var run = 0
        for (index, character) in characters.enumerated() {
            // "<1m": the mark stands in a digit's place.
            let mark = character == "<" && run == 0 && index + 1 < characters.count && digit(characters[index + 1])
            if digit(character) || mark {
                out.append("0")
                run += 1
                continue
            }
            if run == 1 { out.append("0") }
            run = 0
            out.append(character)
        }
        if run == 1 { out.append("0") }
        return out
    }

    // MARK: the head's finish

    /// What the head says of when the batch is done, first on its second line.
    public enum HeadFinish: Hashable, Sendable {
        /// "Done about " then `time` ("9:40 AM", medium weight, never cut), then how far it has slipped in muted
        /// words (`later`: "45 min later than planned", "" when it has not).
        case due(time: String, later: String)
        /// No finish on a host that says why: one muted phrase where the finish would stand, in its parts so a long
        /// name gives way and what happened to it stays ("No finish yet: ", "iPad layout", " has no estimate").
        case held(lead: String, title: String, tail: String)

        /// The whole phrase, for a reader.
        public var plain: String {
            switch self {
            case .due(let time, let later): later.isEmpty ? "Done about \(time)" : "Done about \(time), \(later)"
            case .held(let lead, let title, let tail): "\(lead)\(title)\(tail)"
            }
        }
    }

    /// The head's finish: the batch's own while it stands; with none on a
    /// host that says why, what holds it; else nothing.
    public static func headFinish(_ eta: BatchEta?, now: Int, zone: TimeZone = .autoupdatingCurrent) -> HeadFinish? {
        guard let eta else { return nil }
        if let finish = eta.finish {
            guard EtaWords.etaLive(at: finish.at, now: now) else { return nil }
            return .due(time: whole(EtaWords.dueClock(finish.at, now: now, zone: zone)), later: EtaWords.laterWords(slip: finish.slip))
        }
        guard let by = eta.heldBy else { return nil }
        let parts = EtaWords.noFinishParts(by)
        return .held(lead: parts.lead, title: parts.title, tail: parts.tail)
    }

    /// One finish in the head's parts, for a line away from a board (a thread's own, a master's row): the time and
    /// how far it has slipped. Nil for none, or one whose moment has passed.
    public static func finish(at: Int?, slip: Int?, now: Int, zone: TimeZone = .autoupdatingCurrent) -> HeadFinish? {
        guard let at, EtaWords.etaLive(at: at, now: now) else { return nil }
        return .due(time: whole(EtaWords.dueClock(at, now: now, zone: zone)), later: EtaWords.laterWords(slip: slip))
    }

    /// A finish as a line says it away from a board (a thread's strip, the Masters page): "Done about 9:40 AM",
    /// then ", 45 min later than planned" once it has slipped. "" for none, or one whose moment has passed.
    public static func finishLine(at: Int?, slip: Int?, now: Int, zone: TimeZone = .autoupdatingCurrent) -> String {
        finish(at: at, slip: slip, now: now, zone: zone)?.plain ?? ""
    }
}
