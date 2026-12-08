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
        public let late: String
        public let quiet: String
        public let run: String

        public init(late: String = "", quiet: String = "", run: String = "") {
            self.late = late
            self.quiet = quiet
            self.run = run
        }

        public static let none = RowFacts()
    }

    /// A Working or Waiting row's facts. Late is said only where the row's clock is its finish (`timed`) and that
    /// time still stands; the quieter sign of life only where the row's line is what the thread runs (`busy`): a
    /// thread that posted a status of its own has said where it stands.
    public static func facts(_ placed: Placed, now: Int, busy: Bool, timed: Bool) -> RowFacts {
        let fact = RunWords.lineFact(placed.row.meta?.busyWith, now: now)
        var late = ""
        if timed, let eta = placed.digest?.eta, EtaWords.etaLive(at: eta.at, now: now) { late = EtaWords.lateFact(slip: eta.slip) }
        return RowFacts(late: late, quiet: fact?.warn == true ? fact?.text ?? "" : "", run: busy && fact?.warn == false ? fact?.text ?? "" : "")
    }

    /// How far along a Working row is, as a whole percent, and what its bar fills to: the host's own number where
    /// it sends what it is made of (`EtaPercent`, counted on this clock between pushes), else the share of its
    /// tasks ticked (rowBody.ts `rowPercent`); it never reads 100 on a row that still works. Nil with neither.
    public static func percent(_ placed: Placed, now: Int) -> Int? {
        guard placed.group == .working else { return nil }
        if let said = EtaPercent.of(placed.digest?.eta, now: now) { return said }
        guard let tally = tally(placed), tally.total > 0 else { return nil }
        return min(EtaPercent.most, max(0, Int((Double(100 * tally.done) / Double(tally.total)).rounded())))
    }

    /// "15 of 16 tasks": the tally in words, under the bar (rowBody.ts `tallyWords`).
    public static func tallyWords(_ tally: Tally) -> String {
        "\(tally.done) of \(tally.total) \(tally.total == 1 ? "task" : "tasks")"
    }

    /// One task of a row's open list (docs/IOS-DESIGN.md "The rows, grounded"): its state for its mark, and its
    /// name as the thread wrote it, the minutes it ends with included: the list has no time column yet to say
    /// them another way.
    public struct TaskLine: Hashable, Sendable, Identifiable {
        public let id: Int
        public let text: String
        public let status: TodoStatus
    }

    /// The tasks a Working row's tally opens in place, in the thread's own order; none where the host sent no
    /// list (a tally from the thread's count alone has no names to show, so it is no press).
    public static func taskLines(_ placed: Placed) -> [TaskLine] {
        guard placed.group == .working, tally(placed) != nil else { return [] }
        return (placed.digest?.todos ?? []).enumerated().map { index, todo in
            let status: TodoStatus = switch todo.status {
            case .completed: .completed
            case .inProgress: .inProgress
            default: .pending
            }
            return TaskLine(id: index, text: todo.content.trimmingCharacters(in: .whitespacesAndNewlines), status: status)
        }
    }

    /// The tally as a reader hears it: "Tasks, 4 of 7 done" (the fold's name), which the eye reads as "4 of 7 tasks".
    public static func tallySpoken(_ tally: Tally) -> String { "Tasks, \(tally.done) of \(tally.total) done" }

    /// A task's name without the estimate it ends with ("Fix the parser (40m)" reads "Fix the parser", and so
    /// does one renamed to what is left, "Fix the parser (4m left)"; the desktop's src/shared/estimate.ts
    /// `stripEstimate`): the step's clock time says the same and more.
    public static func stripEstimate(_ name: String) -> String {
        let pattern = #"\s*\(\s*~?\s*(?:([0-9]+(?:\.[0-9]+)?)\s*h(?:rs?|ours?)?\.?)?\s*(?:([0-9]+(?:\.[0-9]+)?)\s*m(?:ins?|inutes?)?\.?)?\s*(?:left|more|to go|remaining)?\s*\)\s*\.?\s*$"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return name }
        let whole = NSRange(name.startIndex..., in: name)
        guard let match = regex.firstMatch(in: name, range: whole), match.range(at: 1).location != NSNotFound || match.range(at: 2).location != NSNotFound,
              let cut = Range(match.range, in: name) else { return name }
        var kept = String(name[..<cut.lowerBound])
        while kept.last?.isWhitespace == true { kept.removeLast() }
        return kept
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
