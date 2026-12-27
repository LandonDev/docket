// The desktop's master/accountModel.test.ts, case for case.

import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// The TS test runs on the machine's own clock; here the clock is fixed: US Central, en_US.
private let calendar: Calendar = {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = TimeZone(identifier: "America/Chicago")!
    c.locale = Locale(identifier: "en_US")
    return c
}()

private func time(_ year: Int, _ month: Int, _ day: Int, _ hour: Int, _ minute: Int) -> Int {
    let date = calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute))!
    return Int(date.timeIntervalSince1970 * 1000)
}

private let NOW = time(2026, 12, 7, 7, 12)
private func at(_ hour: Int, _ minute: Int, _ yesterday: Bool = false) -> Int { time(2026, 12, yesterday ? 6 : 7, hour, minute) }
private func update(_ time: Int, _ text: String) -> TimelineEntry { TimelineEntry(kind: .status, at: time, text: text) }
private func said(_ time: Int, _ title: String, _ text: String) -> TimelineEntry {
    TimelineEntry(kind: .threadStatus, at: time, text: text, sessionId: "s-\(title)", title: title)
}
private let SEEN = FeedSeen(at: at(22, 41, true), lookedAt: at(22, 41, true))

/// A night: he last looked at 10:41 PM; the head shows the 6:52 AM update.
private let HEAD = at(6, 52)
private let NIGHT: [TimelineEntry] = [
    update(HEAD, "Offline reading and the outbox work on the phone."),
    said(at(6, 58), "Two-device edits", "Found why the second edit wins."),
    update(at(5, 15), "Sync broke; a new thread is fixing it."),
    TimelineEntry(kind: .landed, at: at(3, 44), sessionId: "s-Outbox", title: "Outbox"),
    update(at(3, 40), "The outbox is done."),
    update(at(0, 20), "Offline reading is done."),
    update(at(23, 5, true), "Started the six threads."),
    TimelineEntry(kind: .message, at: at(22, 38, true), text: "Go. Use Opus for the reviews.", seq: 14),
    update(at(22, 30, true), "The plan is written."),
    TimelineEntry(kind: .started, at: at(22, 20, true), sessionId: "s-Outbox", title: "Outbox"),
    TimelineEntry(kind: .away, at: at(22, 40, true), on: true),
]

/// The moved-time words are etaWords.ts's (EtaWords.swift); here a marker that says the time it was handed.
private func moveWords(_ e: TimelineEntry, _ asOf: Int) -> String { "Now MARK@\(asOf)" }

private func input(
    entries: [TimelineEntry] = NIGHT, headAt: Int? = HEAD, headLine: String? = nil, seen: FeedSeen? = SEEN, lines: Bool = false, earlier: Bool = false,
    more: Bool = false, hasOlder: Bool = false, reached: Bool? = nil, busy: Bool = false, loading: Bool = false, failed: Bool = false, messages: Bool = true,
    summary: FeedSummary? = nil
) -> BoardAccount.Input {
    BoardAccount.Input(
        entries: entries, headAt: headAt, headLine: headLine, seen: seen, now: NOW, lines: lines, earlier: earlier, more: more, hasOlder: hasOlder,
        reached: reached, busy: busy, loading: loading, failed: failed, calendar: calendar, messages: messages, summary: summary
    )
}

private func items(
    entries: [TimelineEntry] = NIGHT, headAt: Int? = HEAD, headLine: String? = nil, seen: FeedSeen? = SEEN, lines: Bool = false, earlier: Bool = false,
    more: Bool = false, hasOlder: Bool = false, reached: Bool? = nil, busy: Bool = false, loading: Bool = false, failed: Bool = false, messages: Bool = true,
    summary: FeedSummary? = nil
) -> [BoardAccount.Item] {
    BoardAccount.items(
        input(entries: entries, headAt: headAt, headLine: headLine, seen: seen, lines: lines, earlier: earlier, more: more, hasOlder: hasOlder, reached: reached, busy: busy, loading: loading, failed: failed, messages: messages, summary: summary),
        moveWords: moveWords
    )
}

private func linesWant(_ input: BoardAccount.Input) -> BoardAccount.Want? { BoardAccount.linesWant(input, moveWords: moveWords) }

/// Everything seen: the mark at the head's update.
private let CAUGHT = FeedSeen(at: HEAD, lookedAt: NOW)

/// A row as one word a kind, its text where it has one.
private func read(_ list: [BoardAccount.Item]) -> [String] {
    list.map { item in
        switch item {
        case .head: "head"
        case .update(_, _, let text, let unseen, _, _): "\(unseen ? "NEW" : "seen") \(text)"
        case .said(_, _, let who, let text, _, _, _): "said \(who.isEmpty ? "" : "\(who): ")\(text)"
        case .you(_, _, let text, _): "you \(text)"
        case .day(_, let label): "day \(label)"
        case .more(let count, _): "more \(count)"
        case .rule: "rule"
        case .earlier: "earlier"
        case .older(_, let unseen): unseen ? "older unseen" : "older"
        case .loading: "loading"
        case .failed: "failed"
        }
    }
}

/// The rule's fields, for a list that has one.
private struct Rule: Equatable {
    let lookedAt: Int, never: Bool, newest: Int, day: String
}

private func rule(_ list: [BoardAccount.Item]) -> Rule? {
    for item in list { if case .rule(let lookedAt, let never, let newest, let day, _, _) = item { return Rule(lookedAt: lookedAt, never: never, newest: newest, day: day) } }
    return nil
}

private func earlierOf(_ list: [BoardAccount.Item]) -> BoardAccount.Item? { list.first { if case .earlier = $0 { true } else { false } } }
private func olderOf(_ list: [BoardAccount.Item]) -> BoardAccount.Item? { list.first { if case .older = $0 { true } else { false } } }
private func moreOf(_ list: [BoardAccount.Item]) -> BoardAccount.Item? { list.first { if case .more = $0 { true } else { false } } }

private func many(_ count: Int) -> [TimelineEntry] {
    [update(HEAD, "head")] + (0..<count).map { update(at(6, 40 - $0), "Update \($0)") }
}

@Suite struct BoardAccountTests {
    @Test("lists the updates he has not seen above the rule, the head's own left out, and folds what he has seen") func lists() {
        #expect(read(items()) == ["head", "NEW Sync broke; a new thread is fixing it.", "NEW The outbox is done.", "NEW Offline reading is done.", "day Yesterday", "NEW Started the six threads.", "rule", "earlier"])
        // The rule says when he last looked and names the newest update, the head's: what a look marks seen.
        let r = rule(items())
        #expect(r?.lookedAt == SEEN.lookedAt)
        #expect(r?.newest == HEAD)
    }

    @Test("opens the history in place under its days, his messages in it with their rows") func opensHistory() {
        let open = items(earlier: true)
        #expect(Array(read(open).suffix(4)) == ["rule", "earlier", "you Go. Use Opus for the reviews.", "seen The plan is written."])
        let you = open.first { if case .you = $0 { true } else { false } }
        guard case .you(let key, _, _, let seq)? = you else { Issue.record("no message"); return }
        #expect(seq == 14)
        #expect(key == "message:14")
        // Older pages on the host: the press that reads on closes the open history.
        #expect(read(items(earlier: true, hasOlder: true)).last == "older")
        #expect(read(items(earlier: false, hasOlder: true)).last == "earlier")
    }

    @Test("lays the threads' lines in their place in time only when he asks for them") func threadLines() {
        #expect(read(items(lines: true)) == [
            "head",
            "said Two-device edits: Found why the second edit wins.",
            "NEW Sync broke; a new thread is fixing it.",
            "said Outbox is done and merged",
            "NEW The outbox is done.",
            "NEW Offline reading is done.",
            "day Yesterday",
            "NEW Started the six threads.",
            "rule",
            "earlier",
        ])
        // A thread starting and Away are never lines.
        let open = read(items(lines: true, earlier: true))
        #expect(!open.contains { ($0.range(of: "started|away", options: [.regularExpression, .caseInsensitive]) != nil) && !$0.hasPrefix("NEW") })
    }

    @Test("folds the unseen updates past the newest five into one line that opens in place") func foldsUnseen() {
        let folded = read(items(entries: many(8)))
        #expect(folded == ["head"] + (0..<BoardAccount.unseenShown).map { "NEW Update \($0)" } + ["more 3", "rule"])
        #expect(BoardAccount.moreWords(3) == "3 more")
        let more = moreOf(items(entries: many(8)))
        #expect(more == .more(count: 3, open: false))
        #expect(more?.id == "a:more")
        #expect(Array(read(items(entries: many(8), more: true)).dropFirst(BoardAccount.unseenShown + 1)) == ["more 3", "NEW Update 5", "NEW Update 6", "NEW Update 7", "rule"])
    }

    // G R2-S3 (J R1-O3): the master posted once since his last look. The head says that post and reads unseen by
    // itself; a rule with no unseen row above it, and every update he has seen folded behind it, hid the lines he
    // would scan to understand the new sentence.
    @Test("draws no rule for the head's update alone: what he has seen lies as it does at rest") func noRuleForHeadAlone() {
        let only = [update(HEAD, "head"), update(at(22, 30, true), "The plan is written.")]
        #expect(BoardAccount.headUnseen(at: HEAD, seen: SEEN, summary: nil))
        #expect(read(items(entries: only)) == ["head", "day Yesterday", "seen The plan is written."])
        // He looked at 5:20 AM and the master posted once since, at 6:52: the board lies as it does with everything seen.
        let once = FeedSeen(at: at(5, 15), lookedAt: at(5, 20))
        #expect(BoardAccount.unseenCount(NIGHT, headAt: HEAD, seen: once) == 1)
        #expect(rule(items(seen: once)) == nil)
        #expect(read(items(seen: once)) == read(items(seen: CAUGHT)))
        #expect(earlierOf(items(seen: once)) == .earlier(open: false, seen: false))
        #expect(read(items(seen: once, lines: true)) == read(items(seen: CAUGHT, lines: true)))
        #expect(read(items(seen: once, earlier: true)) == read(items(seen: CAUGHT, earlier: true)))
        // The head's alone with nothing else to list: no section, as with everything seen.
        #expect(items(entries: [update(HEAD, "head")]).isEmpty)
        // A second post, unseen under the head: the rule is back, with what he has seen behind it.
        let twice = [update(HEAD, "head"), update(at(6, 0), "Second."), update(at(5, 0), "Seen.")]
        #expect(read(items(entries: twice, seen: once)) == ["head", "NEW Second.", "rule", "earlier"])
        // A page gap with only the head unseen keeps the rule: what is new to him may still be on the host.
        let held = NIGHT.filter { $0.at > SEEN.at }
        let readAll = FeedSeen(at: SEEN.at, lookedAt: at(6, 0), also: BoardAccount.updateTimes(held, headAt: HEAD).filter { $0 != HEAD })
        #expect(read(items(entries: held, seen: readAll, hasOlder: true, reached: false)) == ["head", "older unseen", "rule", "earlier"])
    }

    @Test("draws the rule for an unseen update under the head, and none once everything is seen") func ruleForHead() {
        // Something unseen besides the head's: what he has seen is all behind the fold.
        #expect(read(items()).suffix(2) == ["rule", "earlier"])
        // Nothing unseen: the newest three he has seen stay in view, the rest behind Earlier updates.
        #expect(BoardAccount.seenShown == 3)
        #expect(read(items(seen: CAUGHT)) == ["head", "seen Sync broke; a new thread is fixing it.", "seen The outbox is done.", "seen Offline reading is done.", "earlier"])
        // Thread lines newer than every update he has seen show at the top, with no rule, once asked for; the seen
        // updates keep what lies between them.
        #expect(read(items(seen: CAUGHT, lines: true)) == [
            "head",
            "said Two-device edits: Found why the second edit wins.",
            "seen Sync broke; a new thread is fixing it.",
            "said Outbox is done and merged",
            "seen The outbox is done.",
            "seen Offline reading is done.",
            "earlier",
        ])
    }

    @Test("at rest keeps no more than SEEN_ROWS rows of what he has seen in view, however many lines lie between the updates") func seenRows() {
        let busy = [update(HEAD, "head"), update(at(6, 0), "One.")] + (0..<10).map { said(at(5, 50 - $0), "T\($0)", "Working.") } + [update(at(4, 0), "Two."), update(at(3, 0), "Three.")]
        let list = read(items(entries: busy, seen: CAUGHT, lines: true))
        #expect(BoardAccount.seenRows == 8)
        #expect(list == ["head", "seen One."] + (0..<7).map { "said T\($0): Working." } + ["earlier"])
        // Opened, the rest is under the fold in its place.
        #expect(Array(read(items(entries: busy, seen: CAUGHT, lines: true, earlier: true)).suffix(6)) == ["earlier", "said T7: Working.", "said T8: Working.", "said T9: Working.", "seen Two.", "seen Three."])
    }

    @Test("reads the newest five and leaves four older unseen: the four above the rule, the rule with no time, the five under it") func newestFiveRead() {
        // He read the newest five updates one by one last night; the four before them were never on screen.
        let five = [at(5, 15), at(3, 40), at(0, 20), at(23, 5, true), at(22, 30, true)]
        let older = [20, 15, 10, 5].map { update(at(21, $0, true), "Older \($0).") }
        let entries = [update(HEAD, "head")] + five.enumerated().map { update($0.element, "Read \($0.offset).") } + older
        let seen = FeedSeen(at: at(21, 0, true), lookedAt: at(6, 0), also: [HEAD] + five)
        let list = read(items(entries: entries, seen: seen, earlier: true))
        let r = list.firstIndex(of: "rule")!
        #expect(Array(list[..<r]) == ["head", "day Yesterday", "NEW Older 20.", "NEW Older 15.", "NEW Older 10.", "NEW Older 5."])
        let ruled = rule(items(entries: entries, seen: seen))
        #expect(ruled?.lookedAt == 0)
        #expect(ruled?.never == false)
        // Under it, what he read, in Earlier updates: a "Today" heading follows the rule after the Yesterday rows above it.
        #expect(Array(list[r...]) == ["rule", "earlier", "day Today", "seen Read 0.", "seen Read 1.", "seen Read 2.", "day Yesterday", "seen Read 3.", "seen Read 4."])
        #expect(BoardAccount.unseenCount(entries, headAt: HEAD, seen: seen) == 4)
    }

    @Test("an update he read stands under the rule though an older one he has not reached stands above it") func readStandsUnder() {
        let seen = FeedSeen(at: SEEN.at, lookedAt: SEEN.lookedAt, also: [at(3, 40)])
        let list = read(items(seen: seen, earlier: true))
        let r = list.firstIndex(of: "rule")!
        #expect(list.firstIndex(of: "NEW Sync broke; a new thread is fixing it.")! < r)
        #expect(list.firstIndex(of: "NEW Offline reading is done.")! < r)
        #expect(list.firstIndex(of: "seen The outbox is done.")! > r)
        #expect(!list.contains("NEW The outbox is done."))
    }

    @Test("his messages and the threads' lines stand above the rule when they came after his last look, by the later of the mark's times") func messagesByLook() {
        let lineAt = at(6, 58)
        let line = "said Two-device edits: Found why the second edit wins."
        // His mark's `at` is old, but he looked after the line: it is under the rule with what he has seen.
        let lookedSince = read(items(seen: FeedSeen(at: SEEN.at, lookedAt: at(7, 0)), lines: true, earlier: true))
        #expect(lookedSince.firstIndex(of: line)! > lookedSince.firstIndex(of: "rule")!)
        // He looked before it: above the rule.
        let lookedBefore = read(items(seen: FeedSeen(at: SEEN.at, lookedAt: lineAt - 60_000), lines: true))
        #expect(lookedBefore.firstIndex(of: line)! < lookedBefore.firstIndex(of: "rule")!)
    }

    @Test("the rule says New to you only when he has never looked, and names no time after a look that missed what is above it") func ruleNewToYou() {
        let ruleWith = { (seen: FeedSeen) in rule(items(seen: seen))! }
        #expect(ruleWith(FeedSeen(at: SEEN.at, lookedAt: 0)).lookedAt == 0)
        #expect(ruleWith(FeedSeen(at: SEEN.at, lookedAt: 0)).never == true)
        #expect(ruleWith(FeedSeen(at: SEEN.at, lookedAt: at(4, 0))).lookedAt == 0)
        #expect(ruleWith(FeedSeen(at: SEEN.at, lookedAt: at(4, 0))).never == false)
        #expect(ruleWith(FeedSeen(at: SEEN.at, lookedAt: SEEN.lookedAt)).lookedAt == SEEN.lookedAt)
        #expect(ruleWith(FeedSeen(at: SEEN.at, lookedAt: SEEN.lookedAt)).never == false)
    }

    @Test("on a host that keeps no mark reads nothing as unseen, draws no rule, and lists the newest three as seen above the fold") func noMark() {
        #expect(read(items(seen: nil)) == ["head", "seen Sync broke; a new thread is fixing it.", "seen The outbox is done.", "seen Offline reading is done.", "earlier"])
        #expect(Array(read(items(seen: nil, earlier: true)).dropFirst(5)) == ["day Yesterday", "seen Started the six threads.", "you Go. Use Opus for the reviews.", "seen The plan is written."])
    }

    @Test("is no section with nothing to show, and keeps its heading while the entries hold a thread line though none is listed") func noSection() {
        #expect(items(entries: [], headAt: nil).isEmpty)
        #expect(items(entries: [update(HEAD, "head")], seen: CAUGHT).isEmpty)
        // Lines off, no update but the head's: the heading's press is the one way to the line, so it stays.
        let lineOnly = [update(HEAD, "head"), said(at(7, 1), "Outbox", "Sending the held mail.")]
        #expect(read(items(entries: lineOnly, seen: CAUGHT)) == ["head"])
        #expect(read(items(entries: lineOnly, seen: CAUGHT, lines: true)) == ["head", "said Outbox: Sending the held mail."])
        // A thread starting is no line: it holds no heading.
        #expect(items(entries: [update(HEAD, "head"), TimelineEntry(kind: .started, at: at(7, 1), sessionId: "s-Outbox", title: "Outbox")], seen: CAUGHT).isEmpty)
    }

    @Test("the rule says the day of his last look in words and carries no time of its own") func ruleDay() {
        let ruleOf = { (lookedAt: Int, seenAt: Int) in rule(items(seen: FeedSeen(at: seenAt, lookedAt: lookedAt)))! }
        // Today, before the oldest unseen update (0:20 AM): the time alone.
        #expect(ruleOf(at(0, 10), at(0, 10)).lookedAt == at(0, 10))
        #expect(ruleOf(at(0, 10), at(0, 10)).day == "")
        #expect(ruleOf(at(22, 41, true), SEEN.at).day == "yesterday")
        #expect(ruleOf(time(2026, 12, 4, 22, 41), SEEN.at).day == "Fri, Dec 4")
        // The rule's fields are these four and no time of its own (the TS test lists the object's keys; the case's shape holds them here).
        #expect(ruleOf(at(6, 0), SEEN.at) == Rule(lookedAt: 0, never: false, newest: HEAD, day: ""))
        // Never looked: no day.
        #expect(ruleOf(0, SEEN.at) == Rule(lookedAt: 0, never: true, newest: HEAD, day: ""))
        // A look since the oldest unseen update (it was never on screen): no time to name, so New to you.
        #expect(ruleOf(at(1, 0), SEEN.at) == Rule(lookedAt: 0, never: false, newest: HEAD, day: ""))
        #expect(ruleOf(at(23, 6, true), SEEN.at).lookedAt == 0)
        // A look just before it still names its time.
        #expect(ruleOf(at(23, 4, true), SEEN.at).lookedAt == at(23, 4, true))
        #expect(ruleOf(at(23, 4, true), SEEN.at).day == "yesterday")
    }

    @Test("with older pages short of what he has seen, offers the press that loads them above the rule, and none inside Earlier") func olderShort() {
        // The pages held stop before his mark: nothing he has seen is here yet.
        let short = NIGHT.filter { $0.at > SEEN.at }
        #expect(read(items(entries: short, hasOlder: true, reached: false)) == ["head", "NEW Sync broke; a new thread is fixing it.", "NEW The outbox is done.", "NEW Offline reading is done.", "day Yesterday", "NEW Started the six threads.", "older unseen", "rule"])
        let older = olderOf(items(entries: short, hasOlder: true, reached: false))
        #expect(older == .older(busy: false, unseen: true))
        #expect(older?.id == "a:older:unseen")
        // With what he has seen behind Earlier, opened: the one press is still the unseen one above the rule.
        #expect(read(items(earlier: true, hasOlder: true, reached: false)).filter { $0.hasPrefix("older") } == ["older unseen"])
        // Reached: the press is the history's again, inside Earlier.
        #expect(read(items(earlier: true, hasOlder: true, reached: true)).filter { $0.hasPrefix("older") } == ["older"])
        // A host that keeps no mark: no gap is known, and the press is the history's, inside Earlier.
        #expect(read(items(seen: nil, earlier: true, hasOlder: true, reached: false)).filter { $0.hasPrefix("older") } == ["older"])
    }

    @Test("with everything held seen but the pages short of the mark, still offers the loader above a rule that claims no time") func heldSeenShort() {
        // Every update held is newer than his mark and was read one by one; what lies between them and the mark is on the host.
        let held = NIGHT.filter { $0.at > SEEN.at }
        let seen = FeedSeen(at: SEEN.at, lookedAt: at(6, 0), also: BoardAccount.updateTimes(held, headAt: HEAD))
        let list = items(entries: held, seen: seen, hasOlder: true, reached: false)
        #expect(read(list) == ["head", "older unseen", "rule", "earlier"])
        #expect(rule(list)?.lookedAt == 0)
        #expect(rule(list)?.never == false)
        // Nothing seen is listed at rest outside the fold, and the fold says it holds what was seen.
        #expect(earlierOf(list) == .earlier(open: false, seen: true))
        #expect(earlierOf(list)?.id == "a:earlier")
        // A mark that says he never looked: the rule says so.
        let never = rule(items(entries: held, seen: FeedSeen(at: seen.at, lookedAt: 0, also: seen.also), hasOlder: true, reached: false))
        #expect(never?.lookedAt == 0)
        #expect(never?.never == true)
        // Reached: no gap, nothing unseen, so no rule, the newest three in view and the fold is Earlier updates again.
        let rest = items(entries: held, seen: seen, hasOlder: true, reached: true)
        #expect(!rest.contains { if case .rule = $0 { true } else if case .older = $0 { true } else { false } })
        #expect(earlierOf(rest) == .earlier(open: false, seen: false))
    }

    @Test("the fold under the rule holds seen updates; at rest it holds earlier ones") func foldHolds() {
        // The reviewer's case: the newest five read one by one, the four oldest of nine still unseen.
        let nine = [update(HEAD, "head")] + (0..<9).map { update(at(6, 40 - $0 * 5), "Update \($0)") }
        let fiveNewest = (0..<5).map { at(6, 40 - $0 * 5) }
        let split = items(entries: nine, seen: FeedSeen(at: SEEN.at, lookedAt: at(6, 45), also: [HEAD] + fiveNewest))
        #expect(read(split).filter { $0.hasPrefix("NEW") } == ["NEW Update 5", "NEW Update 6", "NEW Update 7", "NEW Update 8"])
        #expect(earlierOf(split) == .earlier(open: false, seen: true))
        // At rest: everything seen, the newest three in view, the rest Earlier updates.
        #expect(earlierOf(items(entries: nine, seen: CAUGHT)) == .earlier(open: false, seen: false))
    }

    @Test("leaves the head's own update out by its time, and by its words too when they are given") func headLeftOut() {
        // An old pair: two posts of one time, the head showing the second.
        let pair = [update(HEAD, "The first of the pair."), update(HEAD, "The second of the pair."), update(at(5, 15), "Sync broke.")]
        let listed = { (headLine: String?) in read(items(entries: pair, headLine: headLine, seen: CAUGHT)).filter { $0.hasPrefix("seen") } }
        #expect(listed("The second of the pair.") == ["seen The first of the pair.", "seen Sync broke."])
        // Without the head's words, both go by the time.
        #expect(listed(nil) == ["seen Sync broke."])
        // The head's words with a single post of that time: left out as before.
        #expect(!read(items(headLine: "Offline reading and the outbox work on the phone.", seen: CAUGHT)).contains("seen Offline reading and the outbox work on the phone."))
    }

    @Test("puts the unseen Older after the N more fold, and only once that fold is open") func olderAfterMore() {
        #expect(read(items(entries: many(8), hasOlder: true, reached: false)) == ["head"] + (0..<BoardAccount.unseenShown).map { "NEW Update \($0)" } + ["more 3", "rule"])
        #expect(Array(read(items(entries: many(8), more: true, hasOlder: true, reached: false)).suffix(3)) == ["NEW Update 7", "older unseen", "rule"])
    }

    @Test("reads entries that come out of order as if they were newest first") func outOfOrder() {
        let shuffled = Array(NIGHT.reversed())
        #expect(read(items(entries: shuffled, lines: true, earlier: true)) == read(items(lines: true, earlier: true)))
    }

    @Test("a press for thread lines opens the fold that holds the newest line when no line would show outside one") func linesWantEarlier() {
        let old = [update(HEAD, "head"), update(at(5, 15), "Sync broke."), said(at(22, 35, true), "iPad layout", "Portrait is next.")]
        // Something unseen: what he has seen, the line among it, is all behind Earlier updates.
        #expect(linesWant(input(entries: old)) == .earlier)
        #expect(linesWant(input(entries: old, earlier: true)) == nil)
        // A line above the fold: the press shows it there.
        #expect(linesWant(input(entries: old + [said(at(6, 0), "Outbox", "Sending.")])) == nil)
        // No line at all: nothing to open for.
        #expect(linesWant(input(entries: Array(old.prefix(2)))) == nil)
    }

    @Test("a press for thread lines opens N more when the newest line is behind it, before Earlier updates") func linesWantMore() {
        // Eight unseen updates: the oldest three fold behind "3 more", and the one line lies among them.
        let entries = many(8) + [said(at(6, 32) + 30_000, "Outbox", "Sending.")]
        #expect(read(items(entries: entries)).filter { $0.hasPrefix("more") } == ["more 3"])
        #expect(linesWant(input(entries: entries)) == .more)
        #expect(linesWant(input(entries: entries, more: true)) == nil)
    }

    @Test("says a first read and a failed one") func loadingAndFailed() {
        #expect(read(items(loading: true)) == ["head", "loading"])
        #expect(items(headAt: nil, loading: true).isEmpty)
        #expect(read(items(failed: true)) == ["head", "failed"])
        #expect(items(failed: true).map(\.id) == ["a:head", "a:failed"])
        #expect(items(loading: true).map(\.id) == ["a:head", "a:loading"])
    }

    @Test("counts what he has not seen, and names the newest update") func counts() {
        #expect(BoardAccount.unseenCount(NIGHT, headAt: HEAD, seen: SEEN) == 5)
        #expect(BoardAccount.unseenCount(NIGHT, headAt: HEAD, seen: FeedSeen(at: HEAD, lookedAt: 0)) == 0)
        #expect(BoardAccount.unseenCount(NIGHT, headAt: HEAD, seen: nil) == 0)
        #expect(BoardAccount.newestUpdate(NIGHT, headAt: nil) == HEAD)
        #expect(BoardAccount.newestUpdate([], headAt: nil) == 0)
    }

    @Test("names every update's time once, the head's among them, and none with no words") func times() {
        #expect(BoardAccount.updateTimes(NIGHT, headAt: HEAD).sorted() == [at(22, 30, true), at(23, 5, true), at(0, 20), at(3, 40), at(5, 15), HEAD])
        #expect(BoardAccount.updateTimes([update(at(1, 0), " ")], headAt: nil) == [])
        #expect(BoardAccount.updateTimes([], headAt: HEAD) == [HEAD])
    }
}

/// One entry as a line: who, text and mark, as the TS test reads them.
private struct Line: Equatable {
    let who: String, text: String, mark: BoardAccount.SaidMark?
    init(_ who: String, _ text: String, _ mark: BoardAccount.SaidMark?) {
        self.who = who
        self.text = text
        self.mark = mark
    }
}

private func line(_ kind: TimelineEntry.Kind, title: String? = nil, text: String? = nil, stepStatus: BatchStepStatus? = nil) -> Line? {
    BoardAccount.said(TimelineEntry(kind: kind, at: 1, text: text, title: title, stepStatus: stepStatus), now: NOW, moveWords: moveWords).map { Line($0.who, $0.text, $0.mark) }
}

@Suite struct BoardAccountLineTests {
    @Test("is a thread's own words under its name, or what happened as a plain sentence that names the thread") func words() {
        #expect(line(.threadStatus, title: "Outbox", text: "A held message sends itself.") == Line("Outbox", "A held message sends itself.", nil))
        #expect(line(.decision, title: "Outbox", text: "Used tabs.") == Line("Outbox", "Decided: Used tabs.", nil))
        #expect(line(.landed, title: "Outbox") == Line("", "Outbox is done and merged", .done))
        #expect(line(.errored, title: "Inbox", text: "Ended its turn without finishing.") == Line("", "Inbox failed: Ended its turn without finishing", .failed))
        #expect(line(.limited, title: "Inbox", text: "Personal hit its 5-hour limit") == Line("", "Inbox stopped on a usage limit", .limit))
    }

    @Test("says a step's end in words, and nothing of its start; the stored Gate is Tests") func steps() {
        #expect(BoardAccount.stepWord("Gate") == "Tests")
        #expect(line(.step, title: "Gate", text: "passed in 4m 12s", stepStatus: .passed) == Line("", "Tests passed in 4m 12s", .done))
        #expect(line(.step, title: "Gate", text: "typecheck: src/rail.ts(4,2) error TS2322", stepStatus: .failed) == Line("", "Tests failed in typecheck", .failed))
        // The tests failing in the tests is said once.
        #expect(line(.step, title: "Gate", text: "vitest: src/total.test.ts > rounds the total", stepStatus: .failed) == Line("", "Tests failed", .failed))
        // A step he named keeps its name, and its part said in full.
        #expect(line(.step, title: "Checks", text: "vitest: src/total.test.ts > rounds the total", stepStatus: .failed) == Line("", "Checks failed in the tests", .failed))
        #expect(line(.step, title: "Screenshot pass", text: "error: 2 screens differ.", stepStatus: .failed) == Line("", "Screenshot pass failed: 2 screens differ", .failed))
        #expect(line(.step, title: "Gate", text: "queued", stepStatus: .running) == nil)
    }

    @Test("says a moved time on this device's clock with why it moved: a thread's under its name, the batch's as a sentence") func movedTime() {
        let HOUR = 3_600_000
        let moved = time(2026, 12, 7, 15, 0)
        // The words are EtaWords' (its own tests hold them); here the marker shows the time they are said as of.
        let of = { (sessionId: String?, title: String?, eta: Int?, was: Int?, why: TimelineEntry.Why?, text: String?) -> BoardAccount.Said? in
            BoardAccount.said(TimelineEntry(kind: .eta, at: moved, text: text, sessionId: sessionId, title: title, eta: eta, was: was, why: why), now: moved + 30 * HOUR, moveWords: moveWords)
        }
        let thread = of("o", "Outbox", moved + HOUR, moved + HOUR / 2, .gateFailed, "a check failed before merge")!
        #expect(thread.who == "Outbox")
        #expect(thread.text == "Now MARK@\(moved)")
        #expect(thread.mark == nil)
        #expect(thread.sessionId == "o")
        // The batch's own names no thread.
        let batch = of(nil, nil, moved + HOUR, moved + HOUR / 2, nil, nil)!
        #expect(batch.text == "The batch is now due MARK@\(moved)")
        #expect(batch.who == "")
        // Said as it stood when it moved: the words are asked for as of the move, not as of now.
        #expect(of("o", "Outbox", moved + 18 * HOUR, nil, .moreWork, nil)?.text == "Now MARK@\(moved)")
        // An entry with no time says nothing.
        #expect(of("o", "Outbox", nil, nil, nil, "it moved") == nil)
    }

    @Test("reads a kind it does not know by its title and text, and leaves out what is no line") func unknownKind() {
        #expect(line(.unknown("later"), title: "Outbox", text: "Something new") == Line("Outbox", "Something new", nil))
        for kind: TimelineEntry.Kind in [.status, .message, .started, .away] { #expect(line(kind, title: "x", text: "y") == nil) }
        #expect(line(.threadStatus, title: "Outbox", text: " ") == nil)
    }
}

// Not in the TS test: the desktop draws these words in master/AccountRows.tsx, which has no test of its own.
@Suite struct BoardAccountWordsTests {
    @Test("the rule says when he last looked, New to you before he ever did, and nothing after a look that missed") func ruleWords() {
        let clock = { (_: Int) in "10:41 PM" }
        #expect(BoardAccount.ruleWords(lookedAt: 5, never: false, day: "", time: clock) == "You last looked at 10:41 PM")
        #expect(BoardAccount.ruleWords(lookedAt: 5, never: false, day: "yesterday", time: clock) == "You last looked yesterday at 10:41 PM")
        #expect(BoardAccount.ruleWords(lookedAt: 5, never: false, day: "Fri, Dec 4", time: clock) == "You last looked Fri, Dec 4 at 10:41 PM")
        #expect(BoardAccount.ruleWords(lookedAt: 0, never: true, day: "", time: clock) == "New to you")
        #expect(BoardAccount.ruleWords(lookedAt: 0, never: false, day: "", time: clock) == "")
    }

    @Test("the folds and presses say the desktop's words") func foldWords() {
        #expect(BoardAccount.earlierWords(seen: true) == "Seen updates")
        #expect(BoardAccount.earlierWords(seen: false) == "Earlier updates")
        #expect(BoardAccount.olderWords(unseen: true) == "Load older updates")
        #expect(BoardAccount.olderWords(unseen: false) == "Older")
        #expect(BoardAccount.linesWords == "Show thread lines")
        #expect(BoardAccount.hideLinesWords == "Hide thread lines")
        // The head's press claims no time, as the desktop's does: the rule alone says since when.
        #expect(BoardAccount.showUnseenWords == "Show unseen")
        #expect(BoardAccount.jumpLabel(time: "10:38 PM", text: "Go.") == "Go to your message from 10:38 PM: Go.")
        #expect(BoardAccount.jumpLabel(time: "4 min ago", text: "Go.") == "Go to your message from 4 min ago: Go.")
    }

    @Test("the head's press shows only while the rule cannot be read, wherever the unseen updates sit") func showUnseen() {
        let unseen = BoardAccount.Item.update(key: "u1", at: 5, text: "Old news.", unseen: true)
        let fold = BoardAccount.Item.more(count: 1, open: false)
        let rule = BoardAccount.Item.rule(lookedAt: 4, never: false, newest: 9, day: "")
        let gap = BoardAccount.Item.older(busy: false, unseen: true)
        // The rule in view says the same "since when", and its fold is the press: the head says nothing.
        #expect(BoardAccount.showUnseen([unseen, fold, rule], ruleShown: true) == nil)
        #expect(BoardAccount.showUnseen([unseen, rule, gap], ruleShown: true) == nil)
        // Out of view, the press goes to the pages still on the host first, then the oldest unseen, then the fold.
        #expect(BoardAccount.showUnseen([unseen, rule, gap], ruleShown: false) == gap.id)
        #expect(BoardAccount.showUnseen([unseen, fold, rule], ruleShown: false) == "u1")
        #expect(BoardAccount.showUnseen([fold, rule], ruleShown: false) == fold.id)
        // Nothing unseen past the head: no press.
        #expect(BoardAccount.showUnseen([rule], ruleShown: false) == nil)
    }

    @Test("a line under an hour old says its age in the head's words, an older one its clock time") func timeWords() {
        let now = 10 * 60 * 60_000
        func words(_ ago: Int) -> String { BoardAccount.timeWords(at: now - ago, now: now) { _ in "9:12 AM" } }
        #expect(words(20_000) == "just now")
        #expect(words(60_000) == "1 min ago")
        #expect(words(4 * 60_000 + 59_000) == "4 min ago")
        #expect(words(59 * 60_000 + 59_000) == "59 min ago")
        // From the hour on, where it stands in his day.
        #expect(words(60 * 60_000) == "9:12 AM")
        #expect(words(5 * 60 * 60_000) == "9:12 AM")
        // The host's clock ahead of the phone's.
        #expect(words(-45_000) == "just now")
    }

    @Test("an entry carries the row a tap goes to: an update's on the master, a thread's post or decision on its own log") func rowsToGoTo() {
        func entry(_ kind: TimelineEntry.Kind, _ at: Int, seq: Int?, sessionId: String? = nil) -> TimelineEntry {
            TimelineEntry(kind: kind, at: at, text: "Words.", sessionId: sessionId, title: sessionId == nil ? nil : "Thread", seq: seq)
        }
        let entries = [
            entry(.status, 50, seq: 7), entry(.status, 40, seq: nil),
            entry(.threadStatus, 30, seq: 3, sessionId: "t"), entry(.decision, 20, seq: 4, sessionId: "t"),
            // What happened to a thread has no row of its own, though the host sent one; a line of no thread has none.
            entry(.landed, 10, seq: 9, sessionId: "t"), entry(.threadStatus, 5, seq: 2)
        ]
        let input = BoardAccount.Input(entries: entries, headAt: nil, seen: nil, now: NOW, lines: true, earlier: true, more: true)
        var seqs: [Int: Int?] = [:]
        for item in BoardAccount.items(input, moveWords: { _, _ in "" }) {
            switch item {
            case .update(_, let at, _, _, let seq, _), .said(_, let at, _, _, _, _, let seq): seqs[at] = seq
            default: break
            }
        }
        #expect(seqs[50] == .some(7))
        #expect(seqs[40] == .some(nil))
        #expect(seqs[30] == .some(3))
        #expect(seqs[20] == .some(4))
        #expect(seqs[10] == .some(nil))
        #expect(seqs[5] == .some(nil))
    }

    // accountModel.test.ts "his own messages hidden", case for case.

    @Test("his messages are listed unless he hides them") func messagesHidden() {
        #expect(read(items(earlier: true)).contains("you Go. Use Opus for the reviews."))
        #expect(!read(items(earlier: true, messages: false)).contains { $0.hasPrefix("you ") })
        #expect(BoardAccount.myMessagesWords == "Show my messages")
        #expect(BoardAccount.hideMyMessagesWords == "Hide my messages")
    }

    @Test("hidden, every other row, the rule and the folds are as they were, in Seen updates and with the threads' lines on") func hiddenLeavesTheRest() {
        func without(_ rows: [String]) -> [String] { rows.filter { !$0.hasPrefix("you ") } }
        #expect(read(items(messages: false)) == without(read(items())))
        #expect(read(items(earlier: true, messages: false)) == without(read(items(earlier: true))))
        #expect(read(items(lines: true, messages: false)) == without(read(items(lines: true))))
        #expect(read(items(lines: true, earlier: true, messages: false)) == without(read(items(lines: true, earlier: true))))
        #expect(read(items(seen: nil, earlier: true, messages: false)) == without(read(items(seen: nil, earlier: true))))
        #expect(read(items(seen: CAUGHT, earlier: true, messages: false)) == without(read(items(seen: CAUGHT, earlier: true))))
        // The rule still says when he last looked and names the newest update.
        func rule(_ list: [BoardAccount.Item]) -> BoardAccount.Item? { list.first { if case .rule = $0 { true } else { false } } }
        #expect(rule(items(messages: false)) == rule(items()))
        #expect(rule(items()) != nil)
    }

    @Test("no day heading for a day whose only rows were his messages; one whose first row was his keeps it") func hiddenDays() {
        func you(_ time: Int, _ text: String) -> TimelineEntry { TimelineEntry(kind: .message, at: time, text: text, seq: 1) }
        let entries = [update(HEAD, "head"), update(at(5, 0), "Today's update."), you(at(23, 50, true), "Night note."), update(at(23, 0, true), "Late update."), you(time(2026, 12, 5, 9, 0), "Two days back.")]
        #expect(read(items(entries: entries, seen: nil, earlier: true)) == ["head", "seen Today's update.", "day Yesterday", "you Night note.", "seen Late update.", "day Sat, Dec 5", "you Two days back."])
        // Yesterday keeps its heading over the update that is left; Saturday, his message's alone, has none.
        #expect(read(items(entries: entries, seen: nil, earlier: true, messages: false)) == ["head", "seen Today's update.", "day Yesterday", "seen Late update."])
    }

    @Test("the folds are counted without them: a fold of only his messages is gone, and N more counts updates alone") func hiddenFolds() {
        func you(_ time: Int, _ text: String) -> TimelineEntry { TimelineEntry(kind: .message, at: time, text: text, seq: 1) }
        // Seen: three shown, then a fold whose rows are all his messages.
        let entries = [update(HEAD, "head"), update(at(5, 0), "One."), update(at(4, 0), "Two."), update(at(3, 0), "Three.")] + (0..<BoardAccount.seenRows).map { you(at(2, 30 - $0), "Note \($0).") }
        #expect(read(items(entries: entries, seen: nil)).last == "earlier")
        #expect(read(items(entries: entries, seen: nil, messages: false)) == ["head", "seen One.", "seen Two.", "seen Three."])
        // Unseen: his messages among them take no place in the newest five nor in the count behind them.
        let many = [update(HEAD, "head")] + (0..<(BoardAccount.unseenShown + 2)).flatMap { [update(at(6, 40 - $0 * 2), "U\($0)"), you(at(6, 39 - $0 * 2), "Y\($0)")] }
        let more = items(entries: many, messages: false).compactMap { item -> Int? in if case .more(let count, _) = item { count } else { nil } }
        #expect(more == [2])
        #expect(read(items(entries: many, more: true, messages: false)).filter { $0.hasPrefix("NEW ") }.count == BoardAccount.unseenShown + 2)
    }

    @Test("a hidden message newer than his last look draws no rule by itself, and nothing says what is hidden") func hiddenAlone() {
        func you(_ time: Int, _ text: String) -> TimelineEntry { TimelineEntry(kind: .message, at: time, text: text, seq: 1) }
        let entries = [update(HEAD, "head"), you(at(7, 5), "Ship it.")]
        #expect(read(items(entries: entries, seen: CAUGHT)).contains("you Ship it."))
        // Nothing else to list: the heading stands alone, since its menu is the way to show them again.
        let rows = items(entries: entries, seen: CAUGHT, messages: false)
        #expect(read(rows) == ["head"])
        #expect(!"\(rows)".contains("Ship it"))
        // With no message at all the section is no section, as before.
        #expect(items(entries: [update(HEAD, "head")], seen: CAUGHT, messages: false).isEmpty)
        // A message of no words holds no heading.
        #expect(items(entries: [update(HEAD, "head"), you(at(7, 5), "  ")], seen: CAUGHT, messages: false).isEmpty)
    }

    @Test("a day heading's key names its label and the row under it") func dayKey() {
        let day = items().first { if case .day = $0 { true } else { false } }
        #expect(day?.id == "a:day:Yesterday:\(BoardTimeline.key(update(at(23, 5, true), "Started the six threads.")))")
    }
}

// MARK: a summary (accountModel.test.ts "a summary", case for case)

/// The summary he asked for is the head; it covers everything up to 6:00 AM.
private let SUM = at(7, 5)
private let THROUGH = at(6, 0)
private let SUMMED: [TimelineEntry] = [
    TimelineEntry(kind: .status, at: SUM, text: "Four threads landed; sync is fixed and the outbox ships.", summary: .init(through: THROUGH, count: 4)),
    update(at(6, 30), "Arrived while it wrote."),
    said(at(6, 10), "Outbox", "Sending."),
    update(THROUGH, "The sync fix landed."),
    said(at(5, 30), "Inbox", "Writing tests."),
    TimelineEntry(kind: .message, at: at(5, 0), text: "Keep going.", seq: 20),
    TimelineEntry(kind: .status, at: at(3, 0), text: "Two threads are done.", summary: .init(through: at(1, 0), count: 2)),
    update(at(1, 0), "Offline reading is done."),
    update(at(23, 0, true), "Started the six threads."),
]

private func summed(seen: FeedSeen? = SEEN, lines: Bool = false, earlier: Bool = false, summary: FeedSummary? = FeedSummary(through: THROUGH)) -> [BoardAccount.Item] {
    items(entries: SUMMED, headAt: SUM, seen: seen, lines: lines, earlier: earlier, summary: summary)
}

/// Rows by kind and words, without the weight: where each stands, not how it reads.
private func plain(_ list: [BoardAccount.Item]) -> [String] {
    read(list).map { row in
        for lead in ["NEW ", "seen "] where row.hasPrefix(lead) { return "update " + row.dropFirst(lead.count) }
        return row
    }
}

private struct Press: Equatable {
    let summarize: Bool, summarizing: Bool
}

/// The rule's Summarize, for a list that has a rule.
private func press(_ list: [BoardAccount.Item]) -> Press? {
    for item in list { if case .rule(_, _, _, _, let summarize, let summarizing) = item { return Press(summarize: summarize, summarizing: summarizing) } }
    return nil
}

private func isSummary(_ item: BoardAccount.Item) -> Bool {
    if case .update(_, _, _, _, _, true) = item { true } else { false }
}

@Suite struct BoardAccountSummaryTests {
    @Test("archives what it covers: updates, thread lines and his messages are only in the open fold, in order under their days") func archives() {
        let list = summed(lines: true, earlier: true)
        #expect(plain(list) == [
            "head",
            "update Arrived while it wrote.",
            "said Outbox: Sending.",
            "rule",
            "earlier",
            "update The sync fix landed.",
            "said Inbox: Writing tests.",
            "you Keep going.",
            "update Two threads are done.",
            "update Offline reading is done.",
            "day Yesterday",
            "update Started the six threads.",
        ])
        // The fold under the rule says it holds what was seen.
        #expect(earlierOf(list) == .earlier(open: true, seen: true))
        // Folded, none of it is drawn; his message is newer than his last look, yet archived it is not above the rule.
        #expect(plain(summed(lines: true)) == ["head", "update Arrived while it wrote.", "said Outbox: Sending.", "rule", "earlier"])
        // The older summary stands among the updates it once covered, and says what it is; the others say nothing.
        let summaries = list.filter(isSummary)
        #expect(read(summaries) == ["seen Two threads are done."])
    }

    @Test("an archived update reads seen in the fold, whatever mark the visit draws from") func archivedReadsSeen() {
        let rows = read(summed(earlier: true)).filter { $0.hasPrefix("NEW ") || $0.hasPrefix("seen ") }
        #expect(rows == ["NEW Arrived while it wrote.", "seen The sync fix landed.", "seen Two threads are done.", "seen Offline reading is done.", "seen Started the six threads."])
    }

    @Test("at rest with nothing unseen keeps nothing archived in view, and the fold line stands") func atRest() {
        let caught = FeedSeen(at: SUM, lookedAt: NOW)
        let rest = summed(seen: caught, lines: true)
        #expect(read(rest) == ["head", "seen Arrived while it wrote.", "said Outbox: Sending.", "earlier"])
        #expect(earlierOf(rest) == .earlier(open: false, seen: false))
        #expect(rule(rest) == nil)
        // Lines off: the one update after the summary's edge, then the fold, though `seenShown` would keep three.
        #expect(read(summed(seen: caught)) == ["head", "seen Arrived while it wrote.", "earlier"])
        // Opened, the archive is behind it in its place.
        #expect(Array(plain(summed(seen: caught, earlier: true)).dropFirst(3)) == ["update The sync fix landed.", "you Keep going.", "update Two threads are done.", "update Offline reading is done.", "day Yesterday", "update Started the six threads."])
    }

    @Test("with the visit's mark older than its edge, nothing archived reads unseen above the rule nor counts toward Summarize") func olderMark() {
        let list = summed()
        let end = list.firstIndex { if case .rule = $0 { true } else { false } } ?? 0
        // Above the rule only the update that came after the edge, and it alone reads unseen there.
        #expect(read(Array(list[..<end])) == ["head", "NEW Arrived while it wrote."])
        // The head's and that one: two unseen, so no Summarize, though the mark leaves six unseen without the archive.
        #expect(press(list)?.summarize == false)
        #expect(press(summed(summary: nil))?.summarize == true)
        // The rule's time is said of the oldest unseen update that is not archived: a look before it still names it.
        #expect(rule(summed(seen: FeedSeen(at: SEEN.at, lookedAt: at(6, 20))))?.lookedAt == at(6, 20))
    }

    @Test("an update later than the edge, which came while the master wrote, stays out of the archive") func afterTheEdge() {
        let list = summed(seen: FeedSeen(at: SUM, lookedAt: NOW))
        #expect(read(list).contains("seen Arrived while it wrote."))
        // Unseen, it stands above the rule.
        #expect(read(summed(seen: FeedSeen(at: SEEN.at, lookedAt: SEEN.lookedAt, also: [SUM]))) == ["head", "NEW Arrived while it wrote.", "rule", "earlier"])
    }

    @Test("offers Summarize at more than two unseen, the head's counted: not at two, at three") func offered() {
        let head = update(HEAD, "head")
        let two = [head, update(at(5, 0), "One.")]
        let three = [head, update(at(5, 0), "One."), update(at(4, 0), "Two.")]
        #expect(BoardAccount.unseenCount(two, headAt: HEAD, seen: SEEN) == 2)
        #expect(press(items(entries: two))?.summarize == false)
        #expect(BoardAccount.unseenCount(three, headAt: HEAD, seen: SEEN) == 3)
        #expect(press(items(entries: three))?.summarize == true)
        // The head seen, three others unseen: three still.
        let four = three + [update(at(3, 0), "Three.")]
        let headSeen = FeedSeen(at: SEEN.at, lookedAt: SEEN.lookedAt, also: [HEAD])
        #expect(press(items(entries: four, seen: headSeen))?.summarize == true)
        #expect(press(items(entries: three, seen: headSeen))?.summarize == false)
    }

    @Test("keeps Summarize, busy, while the master writes, though fewer are unseen") func busy() {
        let asking = FeedSummary(through: 0, asking: .init(at: at(7, 0), until: at(7, 10)))
        let only = [update(HEAD, "head")]
        #expect(press(items(entries: only, summary: asking)) == Press(summarize: true, summarizing: true))
        // Not asked: the head's update alone draws no rule, so no press (G R2-S3).
        #expect(press(items(entries: only, summary: FeedSummary(through: 0))) == nil)
    }

    // He marks everything seen while the master writes (R3-S4): the order's receipt does not hang on the seen split,
    // so the rule stays with its busy press until the host stops asking. Not asked, nothing unseen draws no rule.
    @Test("with nothing unseen while the master writes, the rule stays with its busy press") func ruleWhileAsking() {
        let asking = FeedSummary(through: 0, asking: .init(at: at(7, 0), until: at(7, 10)))
        #expect(press(items(seen: CAUGHT, summary: asking)) == Press(summarize: true, summarizing: true))
        #expect(press(items(seen: CAUGHT, summary: FeedSummary(through: 0))) == nil)
    }

    // R3-S4 on the merged head: the press was busy from his touch (the order still out, or its answer lost) while the
    // rule read the host's `asking` alone, so Mark seen in that moment took the rule and the busy press with it.
    @Test("with nothing unseen while his order is out or unconfirmed, the rule stays with its busy press") func ruleWhileOrdering() {
        let caught = input(seen: CAUGHT, summary: FeedSummary(through: 0))
        var ordering = caught
        ordering.ordering = true
        #expect(press(BoardAccount.items(ordering, moveWords: moveWords)) == Press(summarize: true, summarizing: true))
        #expect(press(BoardAccount.items(caught, moveWords: moveWords)) == nil)
        // Before the host has said anything of Summarize at all.
        var first = input(seen: CAUGHT)
        first.ordering = true
        #expect(press(BoardAccount.items(first, moveWords: moveWords)) == Press(summarize: true, summarizing: true))
    }

    // R4-S5: a lost answer is no failure: its alert says it could not confirm, over the line that the summary may come.
    @Test("a Summarize press whose answer was lost is titled as unconfirmed, a refusal or a late master as a failure") func failureTitle() {
        #expect(BoardAccount.summarizeTitle(OrderReceipts.summaryUnconfirmed) == "Couldn't confirm it")
        #expect(BoardAccount.summarizeTitle(BoardAccount.summarizeLateWords) == "Couldn't summarize")
        #expect(BoardAccount.summarizeTitle("The master is paused") == "Couldn't summarize")
    }

    @Test("with no summary, or one at 0, changes nothing") func none() {
        let overs: [(seen: FeedSeen?, lines: Bool, earlier: Bool, hasOlder: Bool, reached: Bool?)] = [
            (SEEN, false, false, false, nil), (SEEN, false, true, false, nil), (SEEN, true, false, false, nil), (SEEN, true, true, false, nil),
            (CAUGHT, false, true, false, nil), (CAUGHT, true, false, false, nil), (nil, false, true, false, nil), (SEEN, false, false, true, false),
        ]
        for over in overs {
            let base = items(seen: over.seen, lines: over.lines, earlier: over.earlier, hasOlder: over.hasOlder, reached: over.reached)
            #expect(items(seen: over.seen, lines: over.lines, earlier: over.earlier, hasOlder: over.hasOlder, reached: over.reached, summary: FeedSummary(through: 0)) == base)
        }
        #expect(read(items(summary: FeedSummary(through: 0))) == ["head", "NEW Sync broke; a new thread is fixing it.", "NEW The outbox is done.", "NEW Offline reading is done.", "day Yesterday", "NEW Started the six threads.", "rule", "earlier"])
    }

    @Test("archives a line at its edge, and not one a millisecond after it") func edge() {
        let entries = [update(HEAD, "head"), update(at(5, 0), "At the edge.")]
        // Archived, the one update under the head is seen: the head's alone draws no rule (G R2-S3), and nothing
        // archived stays in view.
        #expect(read(items(entries: entries, summary: FeedSummary(through: at(5, 0)))) == ["head", "earlier"])
        #expect(read(items(entries: entries, summary: FeedSummary(through: at(5, 0) - 1))) == ["head", "NEW At the edge.", "rule"])
    }

    // The timeline's answer can say the edge before the board says the summary that took the head: for that
    // moment the head still shows an update the summary covers.
    @Test("a head the summary covers is seen: it draws no rule by itself and counts toward no Summarize") func archivedHead() {
        let entries = [update(HEAD, "head"), update(at(5, 0), "One."), update(at(4, 0), "Two.")]
        #expect(press(items(entries: entries))?.summarize == true)
        let covered = items(entries: entries, summary: FeedSummary(through: HEAD))
        #expect(read(covered) == ["head", "earlier"])
        #expect(!BoardAccount.headUnseen(at: HEAD, seen: SEEN, summary: FeedSummary(through: HEAD)))
        #expect(BoardAccount.headUnseen(at: HEAD, seen: SEEN, summary: FeedSummary(through: HEAD - 1)))
        #expect(BoardAccount.headUnseen(at: HEAD, seen: SEEN, summary: nil))
        #expect(!BoardAccount.headUnseen(at: HEAD, seen: nil, summary: nil))
        #expect(!BoardAccount.headUnseen(at: nil, seen: SEEN, summary: nil))
        // Two newer updates over a covered head offer nothing: two unseen, not three.
        let newer = [update(HEAD, "head"), update(at(7, 0), "Newer."), update(at(6, 58), "New.")]
        #expect(press(items(entries: newer, summary: FeedSummary(through: HEAD)))?.summarize == false)
    }

    @Test("until the board answers the head has the Masters list's sentence; a board that answered with none has none") func told() {
        let brief = MasterBrief(id: "m", title: "M", status: "idle", line: "Two fixes are left.", lineAt: 40, needs: [], failedStep: nil, threads: [], failure: nil, updatedAt: 50)
        let silent = MasterBrief(id: "m", title: "M", status: "idle", line: nil, lineAt: nil, needs: [], failedStep: nil, threads: [], failure: nil, updatedAt: 50)
        let own = MasterStatus(line: "One fix is left.", at: 60, movedAt: nil, stale: false)
        #expect(BoardAccount.told(nil, brief: brief)?.line == "Two fixes are left.")
        #expect(BoardAccount.told(BoardHeld(), brief: brief)?.at == 40)
        #expect(BoardAccount.told(BoardHeld(status: own), brief: brief) == own)
        #expect(BoardAccount.told(BoardHeld(loaded: true), brief: brief) == nil)
        #expect(BoardAccount.told(nil, brief: silent) == nil)
        #expect(BoardAccount.told(nil, brief: nil) == nil)
    }

    @Test("the head is the newer of the board's status and the timeline's newest update, a summary saying so") func head() {
        let board = MasterStatus(line: "The sync fix landed.", at: THROUGH, movedAt: at(5, 0), stale: true)
        // The board first, as nearly always: its own status stands.
        #expect(BoardAccount.head(board, entries: [update(THROUGH, "The sync fix landed."), update(at(1, 0), "Older.")]) == board)
        #expect(BoardAccount.head(board, entries: []) == board)
        #expect(BoardAccount.head(nil, entries: []) == nil)
        // The timeline first: the summary takes the head, and the update it covers is a row of the history.
        let head = BoardAccount.head(board, entries: SUMMED)
        #expect(head == MasterStatus(line: "Four threads landed; sync is fixed and the outbox ships.", at: SUM, movedAt: at(5, 0), stale: false, summary: true))
        let list = items(entries: SUMMED, headAt: head?.at, headLine: head?.line, earlier: true, summary: FeedSummary(through: THROUGH))
        #expect(read(list).contains("seen The sync fix landed."))
        #expect(!read(list).contains { $0.hasSuffix("Four threads landed; sync is fixed and the outbox ships.") })
        // A plain newer update is no summary; an update of no words is none; a board with no line gives way.
        #expect(BoardAccount.head(board, entries: [update(SUM, "Newer.")])?.summary == nil)
        #expect(BoardAccount.head(board, entries: [update(SUM, "  ")]) == board)
        #expect(BoardAccount.head(MasterStatus(line: "", at: SUM, movedAt: nil, stale: false), entries: [update(at(1, 0), "Only.")])?.line == "Only.")
    }

    // An older page says the edge too, and the host can read a page's rows a moment before it reads the edge:
    // the edge can arrive without the summary's own update.
    @Test("an edge that arrived before its summary: the newest known update is covered, and is a row of the history, not the head") func coveredHead() {
        let board = MasterStatus(line: "The sync fix landed.", at: THROUGH, movedAt: nil, stale: false)
        let held = [update(THROUGH, "The sync fix landed."), update(at(1, 0), "Offline reading is done.")]
        let edge = FeedSummary(through: THROUGH)
        let known = BoardAccount.head(board, entries: held)
        #expect(BoardAccount.headCovered(known, summary: edge))
        #expect(BoardTimeline.lacksSummary(BoardTimeline.Pages(entries: held, before: nil, read: true), through: THROUGH))
        // The head shows no sentence meanwhile, so the account lists that update where it will stand.
        #expect(read(items(entries: held, headAt: nil, earlier: true, summary: edge)) == ["head", "earlier", "seen The sync fix landed.", "seen Offline reading is done."])
        // The summary's own update here: nothing is covered, nothing is lacking.
        #expect(!BoardAccount.headCovered(BoardAccount.head(board, entries: SUMMED), summary: edge))
        #expect(!BoardTimeline.lacksSummary(BoardTimeline.Pages(entries: SUMMED, before: nil, read: true), through: THROUGH))
        // No summary, an edge at 0, a board with no line, pages not yet read: nothing is covered or lacking.
        #expect(!BoardAccount.headCovered(board, summary: nil))
        #expect(!BoardAccount.headCovered(board, summary: FeedSummary(through: 0)))
        #expect(!BoardAccount.headCovered(MasterStatus(line: "", at: THROUGH, movedAt: nil, stale: false), summary: edge))
        #expect(!BoardAccount.headCovered(nil, summary: edge))
        #expect(!BoardTimeline.lacksSummary(BoardTimeline.Pages(entries: held, before: nil, read: true), through: 0))
        #expect(!BoardTimeline.lacksSummary(BoardTimeline.Pages(), through: THROUGH))
    }

    @Test("the head says a summary in the one word that changes") func headWords() {
        #expect(MasterBoard.updatedWords(ms: 2 * 60_000) == "Updated 2 min ago")
        #expect(MasterBoard.updatedWords(ms: 2 * 60_000, summary: true) == "Summarized 2 min ago")
    }
}
