import Foundation
import Observation
import TempCodeContract

/// A master's timeline as the board's second page holds it: `batch.timeline`
/// read a page at a time into `BoardTimeline.Pages`. The first read goes on
/// to older pages while too few lines show (a page may hold only what the
/// timeline leaves out); after that an older page is read when the list's
/// end comes on screen, and the head again as the batch moves. One read at
/// a time: a head read asked for while another is out (a head's or an older
/// page's) runs once it ends.
@MainActor @Observable
public final class BoardTimelineReader {
    public private(set) var pages = BoardTimeline.Pages()
    /// A read is out. The list's foot asks for its older page once this ends.
    public private(set) var busy = false
    /// No read has answered, and the last one failed.
    public private(set) var failed = false
    /// The last older page failed: the foot offers Retry, and nothing asks again by itself.
    public private(set) var olderFailed = false
    /// A head read was asked for while a read was out.
    @ObservationIgnored private var again = false

    public init() {}

    /// The newest page laid over what is held. `shownAt` is the status the
    /// head shows (left out of the lines), `now` the clock the "You left"
    /// mark reads: both only count the lines the first fill has so far.
    public func refresh(_ client: EnvironmentClient, masterId: String, shownAt: Int?, now: Int) async {
        guard !busy else {
            again = true
            return
        }
        busy = true
        defer { busy = false }
        repeat {
            again = false
            do {
                let first = !pages.read
                pages = BoardTimeline.withHead(pages, try await client.timeline(masterId))
                failed = false
                guard first else { continue }
                var asked = 1
                while BoardTimeline.wantsMore(pages, lines: BoardTimeline.lines(pages.entries, shownAt: shownAt, now: now).count, asked: asked), let before = pages.before {
                    pages = BoardTimeline.withOlder(pages, try await client.timeline(masterId, before: before))
                    asked += 1
                }
            } catch {
                if !pages.read { failed = true }
            }
        } while again
    }

    /// The next older page; nothing at the start of the timeline, while a
    /// read is out, or after a failure until `retry` is set (his press).
    public func older(_ client: EnvironmentClient, masterId: String, retry: Bool = false) async {
        guard !busy, pages.hasOlder, let before = pages.before, retry || !olderFailed else { return }
        busy = true
        defer { busy = false }
        do {
            pages = BoardTimeline.withOlder(pages, try await client.timeline(masterId, before: before))
            olderFailed = false
        } catch {
            olderFailed = true
        }
        // A head read asked for while this page was out runs now: a landing never waits for the next renewal.
        while again {
            again = false
            if let page = try? await client.timeline(masterId) { pages = BoardTimeline.withHead(pages, page) }
        }
    }
}
