import Observation
import SwiftUI
import TempCodeClient

/// A shell's row of the one list and its strip, kept between passes and worked out off the bodies that draw them. The
/// shell and the strip once built both in their bodies from every host's sessions and seen marks, so any meta from any
/// thread on any host ran them, and with them the thread screen they hold. Here the answer is computed from the hosts'
/// current sessions (`HomeRows.inputs(current:)`, read with nothing tracked) at the first ask for a key, and again by
/// `follow`, which waits on the hosts' `liveRevision` in a task. A view reads one of three parts, each behind its own
/// tick, moved only when that part changed:
///
/// - `summary`: that the row exists, its name, where New Thread starts and whether it has archived threads;
/// - `strip`: the chips, by what the strip draws of them (`StripModel.drawn`): a meta that changes no chip's look moves
///   nothing;
/// - `scope`: the draft's whole scope, shown while no thread is open.
///
/// No tracked property is written while a body runs: an ask from a body fills plain storage, and only `follow` moves
/// the ticks.
@Observable
final class KeptScope {
    struct Summary: Equatable {
        /// The row's key, which the strip's order is saved under and its chips open in.
        var key: String
        var name: String
        /// The scope New Thread starts in (`StripScope.key`): the place of the thread on screen, else the draft's own.
        var start: String?
        var lead: StripScope.Lead?
        var hasArchived: Bool
    }

    private struct Held {
        /// The shell's key and the thread on screen ("<environment>:<session>") it was worked out for.
        var key: String
        var thread: String?
        /// What the parts were worked out from.
        var tab: TabStrip?
        var scope: StripScope?
        var summary: Summary?
        var strip: StripModel?
    }

    /// The least time between two passes of `follow`: a burst of metas is one pass (audit C10).
    static let settle: Duration = .milliseconds(150)

    private var summaryTick = 0
    private var stripTick = 0
    private var scopeTick = 0
    @ObservationIgnored private var held: Held?

    func summary(key: String, thread: String?, registry: ClientRegistry) -> Summary? {
        _ = summaryTick
        return ensure(key, thread, registry).summary
    }

    func strip(key: String, thread: String?, registry: ClientRegistry) -> StripModel? {
        _ = stripTick
        return ensure(key, thread, registry).strip
    }

    func scope(key: String, thread: String?, registry: ClientRegistry) -> StripScope? {
        _ = scopeTick
        return ensure(key, thread, registry).scope
    }

    /// What is held for the key and thread, worked out now when it is for another.
    private func ensure(_ key: String, _ thread: String?, _ registry: ClientRegistry) -> Held {
        if let held, held.key == key, held.thread == thread { return held }
        let made = Self.compute(key: key, thread: thread, tab: Self.tab(key: key, thread: thread, registry: registry))
        held = made
        return made
    }

    /// The row's threads now; its saved order and its draft's send are read here so a pass follows them too.
    private static func tab(key: String, thread: String?, registry: ClientRegistry) -> TabStrip? {
        let hosts = HomeRows.inputs(registry.ordered, current: true)
        return TabStrip(key: key, shown: thread.flatMap(ShellPaths.split), hosts: hosts, identity: WorkspaceIdentity(hosts: hosts),
                        order: { ThreadStripStore.shared.order($0) }, sending: ProjectDraftStore.shared.sending[key])
    }

    private static func compute(key: String, thread: String?, tab: TabStrip?) -> Held {
        guard let tab else { return Held(key: key, thread: thread) }
        let shown = thread.flatMap(ShellPaths.split)
        // The row's own threads are all its places can hold: no other thread is grouped.
        let scope = shown.map { ThreadStrip.scope(for: .thread(environmentId: $0.environmentId, sessionId: $0.sessionId, seq: nil), hosts: tab.hosts) } ?? ThreadStrip.scope(key: key, hosts: tab.hosts)
        return Held(key: key, thread: thread, tab: tab, scope: scope,
                    summary: Summary(key: tab.key, name: tab.name, start: scope?.key, lead: scope?.lead, hasArchived: tab.hasArchived),
                    strip: tab.model(shown: shown))
    }

    /// Keeps the parts current while the shell shows this key and thread: each time a host's sessions or seen marks move
    /// (or its lists, or a draft's send), the row is read again, once a `settle` at most, and a part's readers run only
    /// when that part changed. A move that leaves the row's own threads as they were (a meta of another job) works
    /// nothing out; nor does the first pass, when the body has just worked out the same.
    func follow(key: String, thread: String?, registry: ClientRegistry) async {
        while !Task.isCancelled {
            let (changed, signal) = AsyncStream<Void>.makeStream()
            let next = withObservationTracking { () -> Held? in
                for client in registry.ordered { _ = client.liveRevision }
                let tab = Self.tab(key: key, thread: thread, registry: registry)
                if let held, held.key == key, held.thread == thread, held.tab == tab { return nil }
                return Self.compute(key: key, thread: thread, tab: tab)
            } onChange: {
                signal.yield()
                signal.finish()
            }
            if let next { apply(next) }
            for await _ in changed { break }
            try? await Task.sleep(for: Self.settle)
        }
    }

    private func apply(_ next: Held) {
        guard let now = held else {
            held = next
            return
        }
        // The body has moved on to another key or thread: what it holds is its own.
        guard now.key == next.key, now.thread == next.thread else { return }
        held = next
        if now.summary != next.summary { summaryTick += 1 }
        if now.strip?.drawn != next.strip?.drawn { stripTick += 1 }
        if now.scope != next.scope { scopeTick += 1 }
    }
}
