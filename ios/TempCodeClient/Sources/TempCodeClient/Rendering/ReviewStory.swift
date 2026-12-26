import Foundation
import TempCodeContract

/// A thread's review in the desktop's words (src/shared/reviewWords.ts): where it stands, each seat's figure and
/// the line under it, and what an earlier round said. A score only where one was heard.
public enum ReviewStory {
    public typealias Review = Methods.ReviewsView.Value
    public typealias Round = Review.Round

    /// A seat as the page draws it.
    public struct Seat: Sendable, Hashable {
        public var name: String
        /// The score, or nil where there is none.
        public var figure: String?
        /// "needs 9", or why there is no score.
        public var under: String
        public var reading: Bool
        public var spoken: String
    }

    /// The round whose numbers stand at the head: the one the review is in when it has a record, else the last.
    public static func shown(_ review: Review) -> Round? {
        review.rounds.first { $0.n == review.round } ?? review.rounds.last
    }

    /// The head's seats.
    public static func seats(_ review: Review, now: Int, clock: (Int) -> String) -> [Seat] {
        let round = shown(review)
        let seats = round == nil || round?.n == review.round ? review.seats : round?.seats ?? []
        let names = names(seats.map(\.label))
        return zip(seats, names).map { seat, name in
            let under = under(seat, now: now, clock: clock)
            let figure = seat.state == .scored ? seat.score.map(number) : nil
            return Seat(name: name, figure: figure, under: under, reading: seat.state == .reading,
                        spoken: [name, figure ?? "", under].filter { !$0.isEmpty }.joined(separator: ", "))
        }
    }

    /// The rounds before the one at the head, newest first.
    public static func earlier(_ review: Review) -> [Round] {
        let head = shown(review)
        return review.rounds.filter { $0.n != head?.n }.reversed()
    }

    /// Where it stands: "Round 2, reading", "Round 1 said not yet, fixing 3 findings", "Passed in 2 rounds".
    public static func stands(_ review: Review, clock: (Int) -> String) -> String {
        let lead = "Round \(review.round)"
        let line = switch review.state {
        case .reading: "\(lead), reading"
        case .fixing: "\(lead)\(review.verdict == .notYet ? " said not yet" : ""), \(fixing(review.findings))"
        case .waiting:
            if review.waitsOn == .limit {
                "\(lead), held by a limit\(review.until.map { " until \(clock($0))" } ?? "")"
            } else {
                "\(lead), waiting for its master"
            }
        case .passed: "Passed in \(rounds(review.round))"
        case .stopped: "Stopped after \(rounds(review.round))"
        default: "Ended after \(rounds(review.round)), no pass heard"
        }
        if let head = shown(review), head.n != review.round { return "\(line). Scores from round \(head.n)" }
        return line
    }

    /// What an earlier round said and at what scores: "Not yet. Opus 6, Astra 7".
    public static func said(_ round: Round) -> String {
        let verdict = if round.readEndedAt == nil {
            "Reading"
        } else {
            switch round.verdict {
            case .pass?: "Passed"
            case .notYet?: "Not yet"
            case .noneRan?: "No reviewer ran"
            default: "No verdict heard"
            }
        }
        let seats = zip(round.seats, names(round.seats.map(\.label))).map { seat, name in
            seat.state == .scored ? "\(name) \(seat.score.map(number) ?? "")" : "\(name) \(noScore(seat))"
        }
        return ([verdict] + (seats.isEmpty ? [] : [seats.joined(separator: ", ")])).joined(separator: ". ")
    }

    /// Whose read it was, and how long its fixes took: "Council by its master, then 10 min of fixes".
    public static func kind(_ round: Round) -> String {
        let who = switch round.by {
        case .thread: "its own reviewers"
        case .master: "its master"
        case .person: "you"
        case .rest: "the host at hand-off"
        case .merge: "the landing"
        case .unknown(let word): word
        }
        let read: String
        if round.by == .merge || round.recipe == "merge" {
            read = "Review before merge"
        } else if round.recipe == "reviewer" {
            read = round.by == .master ? "Its master read it" : round.by == .thread ? "Read by its own reviewer" : "Read by \(who)"
        } else {
            let recipe = ["council": "Council", "sol-loop": "Sol loop"][round.recipe] ?? round.recipe
            read = round.by == .thread ? "Its own \(recipe.lowercased())" : "\(recipe) by \(who)"
        }
        guard let fix = round.fixMs, fix > 0 else { return read }
        return "\(read), then \(minutes(fix)) of fixes"
    }

    /// Names numbered only where one repeats: "Opus 1", "Opus 2"; "Reviewer" for none.
    static func names(_ labels: [String?]) -> [String] {
        let names = labels.map { $0 ?? "Reviewer" }
        var seen: [String: Int] = [:]
        return names.map { name in
            guard names.filter({ $0 == name }).count > 1 else { return name }
            seen[name, default: 0] += 1
            return "\(name) \(seen[name] ?? 1)"
        }
    }

    private static func under(_ seat: ReviewSeatView, now: Int, clock: (Int) -> String) -> String {
        switch seat.state {
        case .scored: seat.passAt.flatMap { $0 > 0 ? "needs \(number($0))" : nil } ?? ""
        case .reading: seat.beganAt.map { "Reading \(minutes(now - $0))" } ?? "Reading"
        case .queued: "Queued"
        case .skipped: seat.why == .limited ? "Limited\(seat.until.map { " until \(clock($0))" } ?? "")" : "Skipped"
        case .failed: "No answer"
        case .unheard, .unknown: "No score heard"
        }
    }

    private static func noScore(_ seat: ReviewSeatView) -> String {
        switch seat.state {
        case .reading: "reading"
        case .queued: "queued"
        case .skipped: seat.why == .limited ? "skipped, limited" : "skipped"
        case .failed: "gave no answer"
        case .scored, .unheard, .unknown: "no score heard"
        }
    }

    private static func fixing(_ findings: Int?) -> String {
        guard let findings, findings > 0 else { return "fixing" }
        return "fixing \(findings) \(findings == 1 ? "finding" : "findings")"
    }

    private static func rounds(_ n: Int) -> String { n == 1 ? "1 round" : "\(n) rounds" }

    /// "9", "8.5".
    private static func number(_ value: Double) -> String {
        value == value.rounded() ? String(Int(value)) : String(value)
    }

    /// Minutes as the desktop writes them: "12 min", "1 hr", "1 hr 5 min"; never under one.
    private static func minutes(_ ms: Int) -> String {
        let m = max(1, Int((Double(ms) / 60_000).rounded()))
        if m < 60 { return "\(m) min" }
        return m % 60 == 0 ? "\(m / 60) hr" : "\(m / 60) hr \(m % 60) min"
    }
}
