import Foundation
import Synchronization

/// The one road to a cache for everything a client writes. Each write is
/// queued in the order the client applied its change and runs after the one
/// before it, off the main actor: the push loop waits on no disk write, and a
/// page that clears a thread's rows (`reset`) can never land after the newer
/// rows pushed behind it. The session cache's (`CacheWriter`) and Work's
/// (`WorkCacheStore`) are each one of these.
final class OrderedWriter<Target: Sendable>: Sendable {
    typealias Write = @Sendable (Target) async -> Void

    /// What a keyed drain needs: the place in the queue of each key's last
    /// write and of the last write that touches every key, how far the
    /// queue has run, and who waits for a place.
    private struct Marks {
        var queued = 0
        var done = 0
        var lastOf: [String: Int] = [:]
        var lastForAll = 0
        var waiting: [(at: Int, done: CheckedContinuation<Void, Never>)] = []
    }

    /// The marks behind a lock, in a box the write loop shares (a `Mutex` is never copied).
    private final class Ledger: Sendable {
        let marks = Mutex(Marks())
    }

    private let writes: AsyncStream<(at: Int, write: Write)>.Continuation
    private let ledger = Ledger()

    init(cache: Target) {
        let (stream, writes) = AsyncStream.makeStream(of: (at: Int, write: Write).self)
        self.writes = writes
        Task { [ledger] in
            for await (at, write) in stream {
                await write(cache)
                let ready = ledger.marks.withLock { marks in
                    marks.done = at
                    let ready = marks.waiting.filter { $0.at <= at }.map(\.done)
                    marks.waiting.removeAll { $0.at <= at }
                    marks.lastOf = marks.lastOf.filter { $0.value > at }
                    return ready
                }
                for done in ready { done.resume() }
            }
        }
    }

    deinit {
        writes.finish()
    }

    /// Queues a write behind every one queued before it. `keys` names what
    /// it touches for `drained(for:)`: none by default, nil for everything.
    func write(touching keys: Set<String>? = [], _ body: @escaping Write) {
        ledger.marks.withLock { marks in
            marks.queued += 1
            if let keys {
                for key in keys { marks.lastOf[key] = marks.queued }
            } else {
                marks.lastForAll = marks.queued
            }
            writes.yield((marks.queued, body))
        }
    }

    /// Returns once everything queued before this call is written: a read
    /// of the cache that must see those writes waits here first.
    func drained() async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            write { _ in done.resume() }
        }
    }

    /// Returns once every write queued so far that touches `key` (or every
    /// key) is written, without waiting for the writes queued behind them:
    /// a thread opened just after a reconnect reads its cache while the
    /// catch-up's other pages are still being stored.
    func drained(for key: String) async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            let now = ledger.marks.withLock { marks -> Bool in
                let at = max(marks.lastOf[key] ?? 0, marks.lastForAll)
                if at <= marks.done { return true }
                marks.waiting.append((at, done))
                return false
            }
            if now { done.resume() }
        }
    }
}

/// The session cache's writer.
typealias CacheWriter = OrderedWriter<SessionCache>
