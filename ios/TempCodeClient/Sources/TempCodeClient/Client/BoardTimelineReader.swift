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
/// board keeps it).
@MainActor @Observable
public final class BoardTimelineReader {
    public private(set) var pages = BoardTimeline.Pages()
    /// A read is out. A press for older pages waits for it to end.
    public private(set) var busy = false
    /// No read has answered, and the last one failed.
    public private(set) var failed = false
    /// The last older page failed: the foot offers Retry, and nothing asks again by itself.
    public private(set) var olderFailed = false
    /// The newest update the timeline has confirmed: the head's time as it stood when the last read of the newest
    /// page that answered was asked. The head shows an update the moment it is posted, ahead of any read.
    public private(set) var confirmedThrough = 0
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
        let page = try await client.timeline(masterId, before: before)
        client.takeSeen(masterId, page.seen)
        return page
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
        // One read counts its lines one way throughout, whatever he chooses while it is out.
        let messages = self.messages
        do {
            pages = BoardTimeline.withHead(pages, try await page(client, masterId))
            failed = false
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
            pages = BoardTimeline.withOlder(pages, older)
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
                pages = BoardTimeline.withOlder(pages, try await page(client, masterId, before: before))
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
