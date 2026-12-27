import Foundation
import TempCodeContract

/// The master's account as the board lists it (the desktop's
/// surfaces/threads/master/accountModel.ts; docs/LAYOUT.md "Master",
/// "Updates"): `batch.timeline`'s entries turned into the rows of the
/// Updates section. The master's own updates are the account; what he has
/// not seen of them stands above one rule, the newest few, the rest behind a
/// fold; of what he has seen the newest few stay in view at rest and the
/// rest is behind "Earlier updates". Seen is said of each update by itself
/// (`updateUnseen`): one he read is under the rule whatever older one he
/// has not reached still stands above it. What the threads said and what
/// happened to them lies in its place in time between the updates, drawn
/// only when he asks for the thread lines. The head's own update is said
/// there, never again here. The words are the desktop's
/// (master/AccountRows.tsx). Pure, so the list and its tests read the same
/// rules.
public enum BoardAccount {
    /// How many unseen updates the account lists before it folds the older ones into one line.
    public static let unseenShown = 5
    /// How many updates he has seen stay in view when nothing is unseen, and how many rows they and what lies between them may take.
    public static let seenShown = 3
    public static let seenRows = 8
    /// Summarize is offered while more than this many of the master's updates are unseen (Landon: "more than 2").
    public static let summarizeOver = 2

    /// What a thread line is about, for its glyph: a thread that is done, one that failed, a limit; nil for words alone.
    public enum SaidMark: Hashable, Sendable { case done, failed, limit }

    public enum Item: Hashable, Sendable, Identifiable {
        /// The section's heading, with the press that shows the thread lines.
        case head(lines: Bool)
        /// One update of the master's; `unseen` reads in medium weight. `seq`: its row on the master's log, which
        /// the chat goes to on a tap; nil from a host that sends none. `summary`: the master wrote it at his press
        /// on Summarize, to stand for the updates before it.
        case update(key: String, at: Int, text: String, unseen: Bool, seq: Int? = nil, summary: Bool = false)
        /// A thread's own words (`who` then `text`), or one thing that happened, as a sentence in `text` with an empty `who`.
        /// `seq`: the row on that thread's own log (its post, its decision), where its transcript opens.
        case said(key: String, at: Int, who: String, text: String, mark: SaidMark?, sessionId: String?, seq: Int? = nil)
        /// His message to the master; `seq` is its row, which the chat scrolls to.
        case you(key: String, at: Int, text: String, seq: Int?)
        case day(key: String, label: String)
        /// The unseen updates past the newest few.
        case more(count: Int, open: Bool)
        /// Where what he has seen begins. `newest` is the newest update the board holds: what Mark seen marks seen.
        /// `lookedAt`: when he last looked, said only when that was before everything above the rule (0 otherwise: a
        /// line with no words); `never`: he has not looked at this board yet. `day` names the day he last looked when it
        /// was not today ("yesterday", "Fri, Dec 4"), as the headings under it do. `summarize`: more than
        /// `summarizeOver` updates are unseen, so the rule offers Summarize; `summarizing`: he pressed it and the
        /// master has yet to write the summary.
        case rule(lookedAt: Int, never: Bool, newest: Int, day: String, summarize: Bool = false, summarizing: Bool = false)
        /// What he has seen, behind one line: past the newest few at rest ("Earlier updates"), and all of it under the rule
        /// (`seen`, "Seen updates": an update he read can be newer than one above the rule that he has not reached).
        case earlier(open: Bool, seen: Bool)
        /// Older pages remain: the press that reads on. `unseen`: the pages held stop short of what he has seen, so some of what is new to him is still on the host.
        case older(busy: Bool, unseen: Bool)
        /// The first read is out.
        case loading
        /// No read answered.
        case failed

        public var id: String {
            switch self {
            case .head: "a:head"
            case .update(let key, _, _, _, _, _), .said(let key, _, _, _, _, _, _), .you(let key, _, _, _): key
            case .day(let key, _): key
            case .more: "a:more"
            case .rule: BoardAccount.ruleId
            case .earlier: "a:earlier"
            case .older(_, let unseen): unseen ? "a:older:unseen" : "a:older"
            case .loading: "a:loading"
            case .failed: "a:failed"
            }
        }

        /// A timed row's time: an update, a thread line, his message; nil for the rest.
        public var at: Int? {
            switch self {
            case .update(_, let at, _, _, _, _), .said(_, let at, _, _, _, _, _), .you(_, let at, _, _): at
            default: nil
            }
        }

        var isUpdate: Bool { if case .update = self { true } else { false } }
        var isUnseenUpdate: Bool { if case .update(_, _, _, true, _, _) = self { true } else { false } }
        /// The same row, read as seen.
        var seen: Item {
            if case .update(let key, let at, let text, _, let seq, let summary) = self { return .update(key: key, at: at, text: text, unseen: false, seq: seq, summary: summary) }
            return self
        }
        var isSaid: Bool { if case .said = self { true } else { false } }
    }

    /// A thread line's words, before it has a key and a time.
    public struct Said: Hashable, Sendable {
        public let who: String
        public let text: String
        public let mark: SaidMark?
        public let sessionId: String?

        public init(who: String, text: String, mark: SaidMark?, sessionId: String? = nil) {
            self.who = who
            self.text = text
            self.mark = mark
            self.sessionId = sessionId
        }
    }

    public struct Input: Sendable {
        public var entries: [TimelineEntry]
        /// The time of the update the head shows; nil with none.
        public var headAt: Int?
        /// The head's words, when the caller has them.
        public var headLine: String?
        public var seen: FeedSeen?
        public var now: Int
        /// He asked for the thread lines.
        public var lines: Bool
        /// "Earlier updates" is open.
        public var earlier: Bool
        /// "N more" is open.
        public var more: Bool
        /// Older pages remain on the host.
        public var hasOlder: Bool
        /// The pages held go back to what he has seen: everything new to him is here. False with older pages still to read.
        public var reached: Bool?
        /// An older page is being read.
        public var busy: Bool
        /// The first read is still out; `failed`: none answered.
        public var loading: Bool
        public var failed: Bool
        /// The zone and locale the day headings are said in.
        public var calendar: Calendar
        /// His own messages are listed ("You …"); false while he has hidden them.
        public var messages: Bool
        /// What Summarize has archived, and whether a summary is being written (the host's word, `batch.timeline`);
        /// nil before it said, and on a host that has no Summarize.
        public var summary: FeedSummary?
        /// His order for a summary is with the host and not yet answered, or its answer was lost
        /// (`BoardTimelineReader.ordering`, `unconfirmed`): the press is busy before the host has said it asks.
        public var ordering: Bool

        public init(
            entries: [TimelineEntry], headAt: Int?, headLine: String? = nil, seen: FeedSeen?, now: Int, lines: Bool = false, earlier: Bool = false,
            more: Bool = false, hasOlder: Bool = false, reached: Bool? = nil, busy: Bool = false, loading: Bool = false, failed: Bool = false,
            calendar: Calendar = .current, messages: Bool = true, summary: FeedSummary? = nil, ordering: Bool = false
        ) {
            self.entries = entries
            self.headAt = headAt
            self.headLine = headLine
            self.seen = seen
            self.now = now
            self.lines = lines
            self.earlier = earlier
            self.more = more
            self.hasOlder = hasOlder
            self.reached = reached
            self.busy = busy
            self.loading = loading
            self.failed = failed
            self.calendar = calendar
            self.messages = messages
            self.summary = summary
            self.ordering = ordering
        }
    }

    /// What a press that turns the thread lines on should open with them.
    public enum Want: Hashable, Sendable { case more, earlier }

    // MARK: the words (master/AccountRows.tsx)

    public static let heading = "Updates"
    /// The heading's press, on or off.
    public static let linesWords = "Show thread lines"
    /// The same press while they show. A phone has no pressed look a reader can trust, so the word turns.
    public static let hideLinesWords = "Hide thread lines"

    /// The head's way to what he has not seen, the desktop's word: it claims no time, so the rule under the unseen
    /// updates is the one place that says since when ("You last looked at 10:41 PM"), however the two are laid out.
    public static let showUnseenWords = "Show unseen"
    /// Where the head's press lands, while the rule cannot be read on screen (`ruleShown`) and something besides the
    /// head's update is unseen: the press for older pages when some of it is still on the host, else the oldest unseen
    /// update, else the fold that holds them. Nil while the rule is in view: it says the same "since when", and its
    /// "N more" is the press, so the screen never says it twice.
    public static func showUnseen(_ account: [Item], ruleShown: Bool) -> String? {
        if ruleShown { return nil }
        var oldest: String?
        var folded = false
        var gap: String?
        for item in account {
            switch item {
            case .update(_, _, _, true, _, _): oldest = item.id
            case .more(_, false): folded = true
            case .older(_, true): gap = item.id
            default: break
            }
        }
        guard oldest != nil || folded || gap != nil else { return nil }
        return gap ?? oldest ?? Item.more(count: 0, open: false).id
    }

    /// The rule's press.
    public static let markSeenWords = "Mark seen"
    /// The rule's other press, while more than two updates are unseen: his order to the master to sum them up.
    public static let summarizeWords = "Summarize"
    /// Said to a reader of that press: what it does, and while the master writes.
    public static let summarizeHint = "Asks the master for one update that stands for the ones before it"
    public static let summarizingLabel = "Summarizing"
    /// What leads a summary's sentence once it is a row of the list, as a thread's line is led by its name.
    public static let summaryWord = "Summary"
    /// The failure's title, and what is said when the master wrote nothing in the time the host gives it.
    public static let summarizeFailedTitle = "Couldn't summarize"
    public static let summarizeLateWords = "The master did not answer in time. Nothing was archived."
    /// The title over an order whose answer never came: nothing failed, the summary may still come.
    public static let summarizeUnconfirmedTitle = "Couldn't confirm it"

    /// The title over what is said of a press that came to nothing (`summarizeFailure`): a lost answer is no failure.
    public static func summarizeTitle(_ words: String) -> String {
        words == OrderReceipts.summaryUnconfirmed ? summarizeUnconfirmedTitle : summarizeFailedTitle
    }

    /// The rule's row in the list, by which the board brings it into view.
    public static let ruleId = "a:rule"
    /// Said to a reader of an unseen update, which a sighted reader knows by its weight.
    public static let unseenLabel = "Not seen yet"
    /// The bones' label while the first read is out.
    public static let loadingLabel = "Loading the updates"
    public static let failedWords = "Couldn't load the updates"
    public static let retryWords = "Retry"
    /// His message's lead.
    public static let youWord = "You"

    /// "3 more": the unseen updates the account folds.
    public static func moreWords(_ count: Int) -> String { "\(count) more" }

    /// The fold under the rule says what it holds: everything there is seen, and may be newer than what stands above it.
    public static func earlierWords(seen: Bool) -> String { seen ? "Seen updates" : "Earlier updates" }

    /// The press for older pages: above the rule, what is new to him still on the host; inside Earlier, the history's.
    public static func olderWords(unseen: Bool) -> String { unseen ? "Load older updates" : "Older" }

    /// The Updates heading's menu: its one row, ticked while his own messages are listed (Landon: "Add an option
    /// to hide messages from the update timeline"), and the menu's name for a reader.
    public static let myMessagesWords = "Show my messages"
    /// The same press while they are listed, which is how a board starts: the word turns, as the thread lines' does.
    public static let hideMyMessagesWords = "Hide my messages"

    /// What a tap on one of the master's updates does, for a reader.
    public static let updateHint = "Opens the chat where this was posted"

    /// A press on his message lands on it in the chat. `time` is the row's own words, an age or a clock time ("from 4 min ago", "from 10:38 PM").
    public static func jumpLabel(time: String, text: String) -> String { "Go to your message from \(time): \(text)" }

    /// How long a line of the account says its age before it says its clock time: an hour (accountModel.ts
    /// `STAMP_AGO_MS`).
    public static let agoMs = 60 * 60_000

    /// A line's time in the list (accountModel.ts `stampWords`; Landon, 2026-12-07: "x time ago if under an hour
    /// or the time if before that"):
    /// under an hour its age in the head's words ("just now", "4 min ago", `MasterBoard.agoWords`), which is what
    /// he asks of something fresh; older, its clock time (`clock`: the app's one clock), which is what places it
    /// in his day. A time ahead of this clock (the host's runs fast) reads "just now".
    public static func timeWords(at: Int, now: Int, clock: (Int) -> String) -> String {
        now - at < agoMs ? MasterBoard.agoWords(ms: now - at) : clock(at)
    }

    /// "You last looked at 10:41 PM", "… yesterday at 10:41 PM", "… Fri, Dec 4 at 10:41 PM"; "New to you" before he ever
    /// looked; no words after a look that did not reach what stands above the rule.
    public static func ruleWords(lookedAt: Int, never: Bool, day: String, time: (Int) -> String) -> String {
        if lookedAt > 0 { return "You last looked \(day.isEmpty ? "" : "\(day) ")at \(time(lookedAt))" }
        return never ? "New to you" : ""
    }

    // MARK: the lines

    /// A step's stored name as a person reads it: the gate is the tests.
    public static func stepWord(_ name: String) -> String {
        name.trimmingCharacters(in: .whitespacesAndNewlines) == "Gate" ? "Tests" : name
    }

    /// Whether an update of `at` is new to him: newer than his mark and not one he read by itself (contract-batch.ts `updateUnseen`).
    static func updateUnseen(_ seen: FeedSeen, _ at: Int) -> Bool {
        at > seen.at && !(seen.also?.contains(at) ?? false)
    }

    /// Whether a line of time `at` is archived behind a summary: it is at or before what the newest one covers
    /// (contract-batch.ts `archivedBy`).
    public static func archivedBy(_ summary: FeedSummary?, _ at: Int) -> Bool {
        summary.map { at <= $0.through } ?? false
    }

    /// The update the head shows: the board's own status, or a newer update of the master's that the timeline
    /// already holds. The board says a status the moment it is posted, so it is nearly always first; but a
    /// timeline read can land before it, and after a summary that would leave the head on a sentence the
    /// summary has just archived, with the summary itself a row under it. The newer of the two is the head.
    public static func head(_ status: MasterStatus?, entries: [TimelineEntry]) -> MasterStatus? {
        let held = status.flatMap { $0.line.isEmpty ? nil : $0.at } ?? 0
        guard let newest = entries.filter(isUpdate).max(by: { $0.at < $1.at }), newest.at > held else { return status }
        return MasterStatus(line: BoardTimeline.trimmed(newest.text), at: newest.at, movedAt: status?.movedAt, stale: false, summary: newest.summary == nil ? nil : true)
    }

    /// The status the head starts from: the board's own, and until the host has answered for the board, the sentence
    /// the Masters list already holds of this master. A board that has answered with none has none.
    public static func told(_ board: BoardHeld?, brief: MasterBrief?) -> MasterStatus? {
        if let status = board?.status { return status }
        guard board?.loaded != true, let line = brief?.line, !line.isEmpty, let at = brief?.lineAt else { return nil }
        return MasterStatus(line: line, at: at, movedAt: nil, stale: false)
    }

    /// Whether the newest update the phone knows of (`head`) is one a summary has archived: the answer that said
    /// the edge came before the summary's own update, which is being read. The head then shows no sentence the
    /// summary covers; that update is a row of the history, as it will be once the summary is here.
    public static func headCovered(_ head: MasterStatus?, summary: FeedSummary?) -> Bool {
        guard let head, !head.line.isEmpty else { return false }
        return archivedBy(summary, head.at)
    }

    /// Whether the update the head shows is new to him: unseen by his mark, and not one a summary has archived
    /// (what a summary covers is seen from the moment it lands). The board's head and the account ask this alike.
    public static func headUnseen(at: Int?, seen: FeedSeen?, summary: FeedSummary?) -> Bool {
        guard let at, let seen else { return false }
        return updateUnseen(seen, at) && !archivedBy(summary, at)
    }

    /// One entry's identity (timelineModel.ts `entryKey`): his message is its row in the master's chat, so two sent in
    /// one millisecond are two; anything else is `BoardTimeline.key`.
    static func key(_ e: TimelineEntry) -> String {
        if e.kind == .message, let seq = e.seq { return "message:\(seq)" }
        return BoardTimeline.key(e)
    }

    /// One comma run of a title and what is said of it ("Inbox swipe, Usage cap").
    private static func after(_ title: String, _ text: String?, join: String = ": ") -> String {
        guard let detail = StatusDetail.text(text) else { return title }
        return "\(title)\(join)\(detail)"
    }

    /// One entry as a line under the updates: a thread's own status in its
    /// words, a decision it took, or what happened to it, said as a plain
    /// sentence that names the thread ("Outbox is done and merged", "Tests
    /// failed in typecheck"). Nil for what the account leaves out: a thread
    /// starting, a step beginning, Away. A moved time (`eta`) is said by
    /// `moveWords` as it stood when it moved, with why it moved ("Now about
    /// 4:10 PM: a check failed before merge"); the batch's
    /// own, which names no thread, as a sentence. A kind this file does not
    /// know reads by its title and its text.
    public static func said(_ e: TimelineEntry, now: Int, moveWords: (TimelineEntry, Int) -> String) -> Said? {
        let title = BoardTimeline.trimmed(e.title).isEmpty ? "A thread" : BoardTimeline.trimmed(e.title)
        let text = BoardTimeline.trimmed(e.text)
        switch e.kind {
        case .status, .message, .started, .away:
            return nil
        case .threadStatus:
            return text.isEmpty ? nil : Said(who: title, text: text, mark: nil, sessionId: e.sessionId)
        case .decision:
            return text.isEmpty ? nil : Said(who: title, text: "Decided: \(text)", mark: nil, sessionId: e.sessionId)
        case .landed:
            return Said(who: "", text: "\(title) is done and merged", mark: .done, sessionId: e.sessionId)
        case .errored:
            return Said(who: "", text: after("\(title) failed", e.text), mark: .failed, sessionId: e.sessionId)
        case .limited:
            return Said(who: "", text: "\(title) stopped on a usage limit", mark: .limit, sessionId: e.sessionId)
        case .step:
            let name = stepWord(BoardTimeline.trimmed(e.title).isEmpty ? "A step" : BoardTimeline.trimmed(e.title))
            // A gate's failing part in words; the path and the test's name are the log's.
            if e.stepStatus == .failed {
                // The phone's `gatePlace` says the place lower-case ("in the tests"), as it follows the word here.
                guard let place = BoardTimeline.gatePlace(e.text ?? "") else {
                    return Said(who: "", text: after("\(name) failed", StatusDetail.sentenceStart(StatusDetail.text(BoardTimeline.failureWords(e.text ?? "")))), mark: .failed)
                }
                // "Tests failed in typecheck"; the tests failing in the tests is said once.
                let said = name == "Tests" && place == "in the tests"
                return Said(who: "", text: said ? "\(name) failed" : "\(name) failed \(place)", mark: .failed)
            }
            // The host writes "passed in 4m 12s"; the sentence already says passed.
            if e.stepStatus == .passed {
                var rest = e.text ?? ""
                if let lead = rest.range(of: #"^passed\b\s*"#, options: [.regularExpression, .caseInsensitive]) { rest.removeSubrange(lead) }
                return Said(who: "", text: after("\(name) passed", rest, join: " "), mark: .done)
            }
            return nil
        case .eta:
            guard e.eta != nil else { return nil }
            // Said as it stood when it moved: a line a day old never reads "tomorrow" for a time that has passed.
            let words = moveWords(e, min(now, e.at))
            if let sessionId = e.sessionId { return Said(who: title, text: words, mark: nil, sessionId: sessionId) }
            let batch = words.hasPrefix("Now ") ? "The batch is now due " + words.dropFirst(4) : words
            return Said(who: "", text: batch, mark: nil)
        case .unknown:
            return text.isEmpty ? nil : Said(who: BoardTimeline.trimmed(e.title), text: text, mark: nil, sessionId: e.sessionId)
        }
    }

    /// The entries as timed lines, newest first; `lines` adds what the threads said and what happened to them.
    private static func timed(_ input: Input, moveWords: (TimelineEntry, Int) -> String) -> [Item] {
        var out: [Item] = []
        // The store holds its pages newest first; a list out of order is read as if it were.
        for e in BoardTimeline.newestFirst(input.entries) {
            let key = key(e)
            switch e.kind {
            case .status:
                let text = BoardTimeline.trimmed(e.text)
                // The head's own update is said there. A post is named by its time; where the head's words are known,
                // another post of that same time (an old pair from before the host kept them apart) is still listed.
                let inHead = input.headAt.map { e.at == $0 && (input.headLine == nil || input.headLine == text) } ?? false
                if !text.isEmpty, !inHead { out.append(.update(key: key, at: e.at, text: text, unseen: input.seen.map { updateUnseen($0, e.at) } ?? false, seq: e.seq, summary: e.summary != nil)) }
            case .message:
                // Hidden, his messages are no rows at all: the folds, the day headings and the rule are laid out
                // without them (accountModel.ts `timedOf`).
                let text = input.messages ? BoardTimeline.trimmed(e.text) : ""
                if !text.isEmpty { out.append(.you(key: key, at: e.at, text: text, seq: e.seq)) }
            default:
                if input.lines, let said = said(e, now: input.now, moveWords: moveWords) {
                    // A thread's own row (its post, its decision) is where its transcript opens; what happened to it has none.
                    let seq = (e.kind == .threadStatus || e.kind == .decision) && said.sessionId != nil ? e.seq : nil
                    out.append(.said(key: key, at: e.at, who: said.who, text: said.text, mark: said.mark, sessionId: said.sessionId, seq: seq))
                }
            }
        }
        return out
    }

    /// Whether the text of a master's update says anything.
    private static func isUpdate(_ e: TimelineEntry) -> Bool { e.kind == .status && !BoardTimeline.trimmed(e.text).isEmpty }

    /// The newest update's time among the entries and the head's own; 0 with none.
    public static func newestUpdate(_ entries: [TimelineEntry], headAt: Int?) -> Int {
        entries.filter(isUpdate).reduce(headAt ?? 0) { max($0, $1.at) }
    }

    /// How many of the master's updates he has not seen, the head's among them: what marks the folded board's strip.
    public static func unseenCount(_ entries: [TimelineEntry], headAt: Int?, seen: FeedSeen?) -> Int {
        guard let seen else { return 0 }
        let head = headAt.map { updateUnseen(seen, $0) } == true ? 1 : 0
        return head + entries.count { isUpdate($0) && $0.at != headAt && updateUnseen(seen, $0.at) }
    }

    /// The times of the master's updates the board holds, the head's among them: what a look can have seen.
    public static func updateTimes(_ entries: [TimelineEntry], headAt: Int?) -> [Int] {
        var times: [Int] = headAt.map { [$0] } ?? []
        for e in entries where isUpdate(e) && !times.contains(e.at) { times.append(e.at) }
        return times
    }

    /// Whether the entries hold anything the thread lines would show.
    private static func hasLines(_ input: Input, moveWords: (TimelineEntry, Int) -> String) -> Bool {
        input.entries.contains { said($0, now: input.now, moveWords: moveWords) != nil }
    }

    /// Whole days from the one `from` falls in to the one `to` falls in, on the calendar's clock.
    private static func daysBetween(_ from: Int, _ to: Int, calendar: Calendar) -> Int {
        let start = { (ms: Int) in calendar.startOfDay(for: Date(timeIntervalSince1970: Double(ms) / 1000)) }
        return calendar.dateComponents([.day], from: start(from), to: start(to)).day ?? 0
    }

    /// The Updates section, top to bottom. `seen` is the mark the split is drawn
    /// from (held still for his visit); nil on a host that keeps none, when
    /// nothing reads unseen. Above the rule: the updates he has not seen, the
    /// newest `unseenShown` with what was said since his last look between
    /// them, the older behind "N more", and a press for older pages while the
    /// ones held stop short of the mark. The rule is drawn only under an
    /// unseen update row or that gap: the head's update says its own unseen
    /// state, so with that alone (the master posted once since his last look)
    /// what he has seen lies as at rest. With no rule, the
    /// newest `seenShown` updates he has seen stay in view; the rest is one
    /// line, "Earlier updates", and when he opened it the history under its
    /// day headings, with the press for older pages. Thread lines newer than
    /// every update he has seen show at the top with no rule, once he asks for
    /// them. The heading stands while there is anything its press can show;
    /// with nothing at all there is no section.
    ///
    /// What a summary covers (`summary.through`: every line at or before it) is
    /// archived: it is never above the rule nor among the few kept in view, and
    /// is read only in the history behind "Seen updates" or "Earlier updates",
    /// where the older summaries stand among the updates they once covered. It
    /// counts as seen from the moment the summary lands, whatever mark this
    /// visit still draws its split from.
    public static func items(_ input: Input, moveWords: (TimelineEntry, Int) -> String) -> [Item] {
        // His messages and the thread lines are above the rule when they came after his last look.
        let looked = input.seen.map { max($0.at, $0.lookedAt) } ?? Int.max
        let head = Item.head(lines: input.lines)
        if input.failed { return [head, .failed] }
        if input.loading { return input.headAt == nil ? [] : [head, .loading] }

        let archived = { (t: Item) -> Bool in archivedBy(input.summary, t.at ?? 0) }
        // What a summary covers is seen from the moment it lands, whatever mark this visit still draws its split from.
        let timed = timed(input, moveWords: moveWords).map { $0.isUnseenUpdate && archived($0) ? $0.seen : $0 }
        // The head's too: the timeline's answer can say the edge before the board says the summary that took the
        // head, and for that moment the head still shows an update the summary covers.
        let headUnseen = Self.headUnseen(at: input.headAt, seen: input.seen, summary: input.summary)
        let unseen = timed.count(where: \.isUnseenUpdate)
        // The pages held stop short of what he has seen: there may be more that is new to him on the host, whether or not
        // any of what is held is, and it is one press away.
        let gap = input.seen != nil && input.hasOlder && input.reached == false
        // The rule stands under an unseen update row or the gap. The head's update is no row here: it says its own
        // unseen state, and with that alone the seen rows lie as at rest.
        let split = unseen > 0 || gap
        // While the master writes a summary the rule stays, its press busy, though a look (Mark seen, another device)
        // left nothing unseen: the order's receipt never hangs on the seen split. From his touch, not from the host's
        // word alone: Mark seen pressed while the order is still out (or its answer was lost) keeps it too.
        let summarizing = input.summary?.asking != nil || input.ordering
        let above = { (t: Item) -> Bool in !archived(t) && (t.isUpdate ? t.isUnseenUpdate : (t.at ?? 0) > looked) }
        let fresh = timed.filter(above)
        let old = timed.filter { !above($0) }
        // With his messages hidden and nothing else to list, the heading stands alone: it holds the way to show them
        // again, and says nothing of what is hidden.
        let hidden = !input.messages && input.entries.contains { $0.kind == .message && !BoardTimeline.trimmed($0.text).isEmpty }
        if timed.isEmpty, !input.hasOlder, !summarizing, !hasLines(input, moveWords: moveWords) { return hidden ? [head] : [] }

        var items: [Item] = [head]
        var day = "Today"
        func push(_ t: Item) {
            let label = BoardTimeline.dayLabel(t.at ?? 0, now: input.now, calendar: input.calendar)
            if label != day {
                day = label
                items.append(.day(key: "a:day:\(label):\(t.id)", label: label))
            }
            items.append(t)
        }

        // Above the rule: the newest few unseen updates and what lies between them; the rest behind one line.
        var updates = 0
        let cut = fresh.firstIndex { t in
            guard t.isUpdate else { return false }
            updates += 1
            return updates > unseenShown
        }
        for t in fresh[..<(cut ?? fresh.endIndex)] { push(t) }
        let rest = cut.map { Array(fresh[$0...]) } ?? []
        if !rest.isEmpty {
            items.append(.more(count: rest.count(where: \.isUpdate), open: input.more))
            if input.more { for t in rest { push(t) } }
        }
        if gap, rest.isEmpty || input.more { items.append(.older(busy: input.busy, unseen: true)) }
        if split || summarizing {
            // "You last looked" is said of a look before everything above the rule. After a look that did not reach an
            // update (it was folded, or under the screen's foot), the rule is a line with no words.
            let unseenTimes = timed.filter(\.isUnseenUpdate).compactMap(\.at)
            let oldest = min(headUnseen ? (input.headAt ?? Int.max) : Int.max, unseenTimes.min() ?? Int.max)
            let said = input.seen?.lookedAt ?? 0
            // With more still on the host the oldest unseen one is not known: no time is claimed.
            let lookedAt = !gap && said < oldest ? said : 0
            let ago = lookedAt > 0 ? daysBetween(lookedAt, input.now, calendar: input.calendar) : 0
            items.append(.rule(
                lookedAt: lookedAt,
                never: said == 0,
                newest: newestUpdate(input.entries, headAt: input.headAt),
                // "at 10:41 PM" today, "yesterday at 10:41 PM", "Fri, Dec 4 at 10:41 PM": the day as the headings under it say it.
                day: ago == 0 ? "" : ago == 1 ? "yesterday" : BoardTimeline.dayLabel(lookedAt, now: input.now, calendar: input.calendar),
                // The press stays, busy, while the master writes, though a look meanwhile left fewer unseen.
                summarize: unseen + (headUnseen ? 1 : 0) > summarizeOver || summarizing,
                summarizing: summarizing
            ))
        }

        // What he has seen: with nothing new above it the newest few stay in view; the rest is behind one line.
        var seenUpdates = 0
        let keep: Int? = split ? 0 : old.indices.first { i in
            if archived(old[i]) || i >= seenRows { return true }
            guard old[i].isUpdate else { return false }
            seenUpdates += 1
            return seenUpdates > seenShown
        }
        let shown = old[..<(keep ?? old.endIndex)]
        let behind = keep.map { Array(old[$0...]) } ?? []
        for t in shown { push(t) }
        if !behind.isEmpty || (input.hasOlder && !gap) {
            items.append(.earlier(open: input.earlier, seen: split))
            if input.earlier {
                for t in behind { push(t) }
                if input.hasOlder, !gap { items.append(.older(busy: input.busy, unseen: false)) }
            }
        }
        return items
    }

    /// What a press that turns the thread lines on should open with them: when
    /// no line would show outside a fold, the fold that holds the newest one
    /// ("N more" above the rule, else "Earlier updates"), so the press always
    /// shows something. Nil when a line shows as things stand, or there is none.
    public static func linesWant(_ input: Input, moveWords: (TimelineEntry, Int) -> String) -> Want? {
        guard hasLines(input, moveWords: moveWords) else { return nil }
        func said(_ change: (inout Input) -> Void) -> Bool {
            var next = input
            next.lines = true
            change(&next)
            return items(next, moveWords: moveWords).contains(where: \.isSaid)
        }
        if said({ _ in }) { return nil }
        if !input.more, said({ $0.more = true }) { return .more }
        if !input.earlier, said({ $0.earlier = true }) { return .earlier }
        return nil
    }
}
