import Foundation
import Observation
import TempCodeContract

/// A master's timeline as the board's Updates hold it (the desktop's
/// master/useTimeline.ts `TimelineStore`): `batch.timeline` read a page at a
/// time into `BoardTimeline.Pages`. Every read of the newest page goes on to
/// older pages until it holds everything newer than what he has seen and
/// than the mark the board draws from, so the unseen side is whole after a
/// long absence, a dozen pages a read; the first also reads enough of the
/// account to open Earlier updates on. An older page is read when he asks,
/// and the head again as the batch moves. One read at a time: a head read
/// asked for while another is out (a head's or an older page's) runs once it
/// ends. Each page's word on what he has seen goes to `onSeen` (the client's
/// board keeps it), and its word on Summarize is held here (`summary`): what
/// a summary has archived, and whether one is being written. The archive's
/// edge is given out with the summary that moved it (`show`): an answer that
/// says the edge before its row leaves the edge the board had, for the one
/// read that brings the row.
@MainActor @Observable
public final class BoardTimelineReader {
    /// The pages held and how many times they have changed. Written only when a page changes them (`lay`).
    private var held = BoardTimeline.Held()
    public var pages: BoardTimeline.Pages { held.pages }
    /// Moves when, and only when, the pages change: what a view follows, in place of comparing every entry
    /// held at each of its passes.
    public var revision: Int { held.revision }
    /// A read is out. A press for older pages waits for it to end.
    public private(set) var busy = false
    /// No read has answered, and the last one failed.
    public private(set) var failed = false
    /// The last older page failed: the foot offers Retry, and nothing asks again by itself.
    public private(set) var olderFailed = false
    /// The newest update the timeline has confirmed: the head's time as it stood when the last read of the newest
    /// page that answered was asked. The head shows an update the moment it is posted, ahead of any read.
    public private(set) var confirmedThrough = 0
    /// What Summarize has archived and whether a summary is being written, as the host last said; nil before it
    /// said, and on a host that has no Summarize (`SummaryHold`). Its edge stays where it was while the summary
    /// that moved it is still being read (`BoardTimeline.shownSummary`); whether one is being written is as
    /// the host last said, at once.
    public private(set) var summary: FeedSummary?
    /// The order for a summary is with the host, not yet answered: the press is busy from his touch.
    public private(set) var ordering = false
    /// The order may have reached the host and no answer came: the press stays busy, as for an order taken, until the
    /// next word the host gives on Summarize (a timeline read) settles it. Never a retry.
    public private(set) var unconfirmed = false
    /// What each answer means for that word.
    @ObservationIgnored private var hold = SummaryHold()
    /// The read that follows the end of the host's wait for a summary.
    @ObservationIgnored private var askTask: Task<Void, Never>?
    /// The archive's edge whose summary a read of the newest page has been asked for (`chase`): once an edge.
    @ObservationIgnored private var chased = 0
    /// The newest edge that a read of the newest page, asked after the edge was heard, has answered for: an
    /// edge at or before it is given out whether or not the pages hold its summary.
    @ObservationIgnored private var settled = 0
    /// How the read after the host's wait waits its milliseconds out: the clock's own sleep; a test's own.
    @ObservationIgnored var askWait: (Int) async -> Void = { try? await Task.sleep(for: .milliseconds($0)) }
    /// The presses waiting to hear what became of them.
    @ObservationIgnored private var waiters: [(press: SummaryHold.Press, tell: CheckedContinuation<Bool, Never>)] = []
    /// A head read was asked for while a read was out.
    @ObservationIgnored private var again = false
    /// The mark the board draws its split from (a visit's, Rendering/FeedSeen.swift): the reads reach back to it too.
    @ObservationIgnored private var drawn: Int?
    /// The timeline is off screen: no read asks the host until the next call for one.
    @ObservationIgnored private var resting = false
    /// The account lists his own messages: hidden, they fill no page (a first read and Older go on past them).
    /// What a read counts as lines drawn, starting with its next page.
    @ObservationIgnored public var messages = true
    /// Bumped by `owe`: a read of the newest page pays a debt only when it was asked after the debt was made.
    @ObservationIgnored private var debt = 0
    /// Called when a read of the newest page asked since the last `owe` has answered and been laid in, whoever
    /// ran it: a call of its own, or one queued behind an older-pages read.
    @ObservationIgnored public var onCaughtUp: (() -> Void)?

    public init() {}

    /// The newest page must be read again before the timeline is caught up (the host back in reach, the board back
    /// in front): a read already out when this is called does not count.
    public func owe() { debt &+= 1 }

    /// The board draws its split from `mark` now: the pages reach back to it, starting with the next read.
    public func drawFrom(_ mark: Int?) { drawn = mark }

    /// Whether the pages held go back to `mark`: no update newer than it is still on the host.
    public func reaches(_ mark: Int) -> Bool { BoardTimeline.reaches(pages, mark: mark) }

    /// How far back the pages must go: to what the host says he has seen, and to the mark the board draws from.
    private func mark(_ host: Int?) -> Int? {
        guard let host, let drawn else { return host ?? drawn }
        return min(host, drawn)
    }

    /// One page from the host; its word on what he has seen is the client's to keep.
    private func page(_ client: EnvironmentClient, _ masterId: String, before: Int? = nil) async throws -> BatchTimeline {
        let pressed = hold.presses
        let page = try await client.timeline(masterId, before: before)
        client.takeSeen(masterId, page.seen)
        // A read that was out when he pressed says what stood before the press.
        took(page.summary, stale: pressed != hold.presses, client, masterId)
        return page
    }

    /// The host's word on Summarize, from a page or from the press's own answer (`SummaryHold.take`): the newest
    /// answer stands, the read after the host's wait is set or dropped, and a press that is decided hears so.
    private func took(_ next: FeedSummary?, stale: Bool = false, _ client: EnvironmentClient, _ masterId: String) {
        let wake = hold.take(next, stale: stale, armed: askTask != nil, now: Int(Date().timeIntervalSince1970 * 1000))
        show()
        // The host has said where Summarize stands: an order whose answer was lost is settled by it.
        if unconfirmed { unconfirmed = false }
        switch wake {
        case .keep:
            break
        case .drop:
            askTask?.cancel()
            askTask = nil
        case .after(let ms):
            askTask?.cancel()
            askTask = Task { [weak self, weak client] in
                await self?.askWait(ms)
                guard !Task.isCancelled, let self, let client else { return }
                self.askTask = nil
                // Unless the timeline has left the screen: the read that brings it back says the same.
                if !self.resting { await self.refresh(client, masterId: masterId) }
            }
        }
        // A press hears once: when the summary has landed, or the host's wait ended with none.
        let decided = waiters.compactMap { waiter in hold.outcome(of: waiter.press).map { (waiter.tell, $0) } }
        guard !decided.isEmpty else { return }
        waiters.removeAll { hold.outcome(of: $0.press) != nil }
        for (tell, written) in decided { tell.resume(returning: written) }
    }

    /// The edge moved and the summary that moved it is not among the pages held (`BoardTimeline.lacksSummary`):
    /// the newest page is read again, by the read that is running, once an edge. By the edge the host said,
    /// not the one given out: that one waits for this read.
    private func chase() {
        guard let through = hold.summary?.through, through > chased else { return }
        chased = through
        if BoardTimeline.lacksSummary(pages, through: through) { again = true }
    }

    /// The host's word on Summarize, given out as far as the pages bear it (`BoardTimeline.shownSummary`).
    private func show() {
        let next = BoardTimeline.shownSummary(hold.summary, shown: summary, pages: pages, settled: settled)
        if summary != next { summary = next }
    }

    /// A page laid in: the pages are written, and their revision moved, only when it changed them. Then the
    /// summary it may lack is asked for, and the edge it may have brought the summary of is given out.
    /// `settling`: the edge the host had said when this read of the newest page was sent; nil for an older page.
    private func lay(_ next: BoardTimeline.Pages, settling edge: Int? = nil) {
        let laid = held.laying(next)
        if laid.revision != held.revision { held = laid }
        chase()
        if let edge, edge > settled { settled = edge }
        show()
    }

    /// His press on Summarize (useTimeline.ts `summarize`). Throws the host's refusal in his words. Else true
    /// once the summary has landed (the archive's edge moved), false when the host's wait ended with none, so
    /// the caller can say that nothing was archived; that can be minutes later, and `ordering` says when the
    /// host has taken the order. Nil for a press while another's order is still going out.
    public func summarize(_ client: EnvironmentClient, masterId: String) async throws -> Bool? {
        guard !ordering, !unconfirmed else { return nil }
        ordering = true
        // The edge as the host last said it at the press (not the one given out, which may wait for its row): a
        // read that lands while the order is out may move it, and that landing is then this press's to hear of.
        let edge = hold.summary?.through ?? 0
        let answer: FeedSummary
        do {
            answer = try await client.summarize(masterId)
        } catch let error as TransportError where error.mayHaveReached {
            // It may be with the master: not a refusal. The press holds until the next timeline read says.
            ordering = false
            unconfirmed = true
            throw Unconfirmed()
        } catch {
            ordering = false
            throw error
        }
        ordering = false
        // Judged against the order the host took, not against whatever edge this phone happened to hold.
        let press = hold.press(held: edge, answer: answer)
        hold.pressed()
        took(answer, client, masterId)
        if let written = hold.outcome(of: press) { return written }
        return await withCheckedContinuation { waiters.append((press: press, tell: $0)) }
    }

    /// The time of the update the board's head shows now, as this client holds it; nil with none.
    private func headAt(_ client: EnvironmentClient, _ masterId: String) -> Int? {
        client.board(masterId)?.status.flatMap { $0.line.isEmpty ? nil : $0.at }
    }

    /// The newest page laid over what is held, then older pages until the unseen side is whole. A call while a
    /// read is out is owed a read of its own, which follows at once. True when a read of the newest page asked by
    /// this call answered and was laid in: false for a read that failed, and for a call that only queued behind
    /// another's read (that one answers for itself).
    @discardableResult
    public func refresh(_ client: EnvironmentClient, masterId: String) async -> Bool {
        resting = false
        guard !busy else {
            again = true
            return false
        }
        busy = true
        defer { busy = false }
        var answered = false
        repeat {
            again = false
            answered = await readHead(client, masterId)
        } while again && !resting && !Task.isCancelled
        return answered
    }

    /// The timeline left the screen: a read that is out ends, and no page is asked for after it. What has arrived
    /// is kept.
    public func rest() {
        again = false
        resting = true
    }

    /// One read of the newest page. The head's update is confirmed by a read asked after the head showed it: the
    /// head is sampled as each read is sent, never once for a run of them.
    @discardableResult
    private func readHead(_ client: EnvironmentClient, _ masterId: String) async -> Bool {
        let first = !pages.read
        let head = headAt(client, masterId) ?? 0
        let owed = debt
        // The edge the host had said as this read is sent: its answer is asked after that edge was heard.
        let edge = hold.summary?.through ?? 0
        // One read counts its lines one way throughout, whatever he chooses while it is out.
        let messages = self.messages
        do {
            lay(BoardTimeline.withHead(pages, try await page(client, masterId)), settling: edge)
            if failed { failed = false }
            if head > confirmedThrough { confirmedThrough = head }
        } catch {
            // A read that fails after one answered keeps what is held: the next one settles it.
            if first { failed = true }
            return false
        }
        // Each page is kept as it arrives: one that fails loses nothing.
        var asked = 1
        while !resting, !Task.isCancelled,
              BoardTimeline.wantsReach(pages, mark: mark(client.board(masterId)?.seen?.at), asked: asked)
                || (first && BoardTimeline.wantsMore(pages, lines: BoardTimeline.accountLines(pages.entries, messages: messages), asked: asked)),
              let before = pages.before {
            guard let older = try? await page(client, masterId, before: before) else { break }
            lay(BoardTimeline.withOlder(pages, older))
            asked += 1
        }
        // Caught up: the newest page and every older one this read went on to are laid in. A debt made while it
        // was out is paid by the next read.
        if owed == debt { onCaughtUp?() }
        return true
    }

    /// Older: older pages until some ten more lines show and the pages reach what he has seen, or the timeline's
    /// start. Nothing while a read is out, or after a failure until `retry` is set (his press).
    public func older(_ client: EnvironmentClient, masterId: String, retry: Bool = false) async {
        guard !busy, pages.hasOlder, retry || !olderFailed else { return }
        resting = false
        busy = true
        defer { busy = false }
        // The lines before and after are counted one way, whatever he chooses while the pages are out.
        let messages = self.messages
        let from = BoardTimeline.accountLines(pages.entries, messages: messages)
        var asked = 0
        olderFailed = false
        while !resting, let before = pages.before,
              BoardTimeline.wantsReach(pages, mark: mark(client.board(masterId)?.seen?.at), asked: asked)
                || BoardTimeline.wantsMore(pages, lines: BoardTimeline.accountLines(pages.entries, messages: messages) - from, asked: asked, fill: BoardTimeline.earlierLines) {
            do {
                lay(BoardTimeline.withOlder(pages, try await page(client, masterId, before: before)))
            } catch {
                // What arrived stays; with none of it the press failed.
                if asked == 0 { olderFailed = true }
                break
            }
            asked += 1
        }
        // A head read asked for while these pages were out runs now, whole: a landing never waits for the next
        // renewal, and the head's update is confirmed as any read confirms it.
        while again, !resting {
            again = false
            await readHead(client, masterId)
        }
    }
}
