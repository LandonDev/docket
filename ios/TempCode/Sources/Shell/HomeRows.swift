import Foundation
import Observation
import TempCodeClient
import TempCodeContract

/// The adapter from the live clients to the one list's rules (`WorkspaceShape`): value copies of each host's shell in,
/// the rows, the pages and the strips out. The rules live in the client package; nothing here decides anything.
enum HomeRows {
    /// `current`: the sessions and seen marks as the hosts hold them now,
    /// read with nothing tracked, for code that acts (a thread's placing,
    /// a launch route) or follows `liveRevision` off a body (`KeptScope`).
    /// Without it, the list screens' copy, which a body may read: it trails
    /// by a quarter of a second at most while no list is on screen.
    /// `now`: a reconnecting host gets its row only once it has been away `HomeSections.holdMs`.
    static func inputs(_ clients: [EnvironmentClient], notes: (EnvironmentClient) -> [HomeNote] = { _ in [] }, current: Bool = false, now: Date = Date()) -> [HomeHostInput] {
        clients.map { client in
            HomeHostInput(
                environmentId: client.environment.id,
                name: client.environment.name,
                troubled: HomeSections.troubled(client.status, awayMs: now.timeIntervalSince(client.transportSince) * 1000,
                                                relay: client.environment.isRelayed ? client.relayState : nil),
                hasShell: client.hasShell,
                floor: Int(client.environment.addedAt),
                workspaces: client.workspaces,
                projects: client.projects,
                sessions: current ? client.currentSessions : client.listedSessions,
                seen: current ? client.currentSeen : client.seen,
                notes: notes(client),
                via: client.environment.via,
                workOn: client.work.isOn,
                links: client.work.links
            )
        }
    }
}

/// The one list's shape for the hosts as the list screens hold them, worked out once for every reader (Home, a
/// workspace's page beside it on the open Duo, the switcher). The first reader of a launch works it out in place, so
/// the cache paints in the first frame; after that each change is worked out off the main thread (`next`), and a
/// reader's body only compares.
@MainActor
enum Shapes {
    nonisolated struct Input: Equatable, Sendable {
        var hosts: [HomeHostInput]
        /// The masters (`<host>:<id>`) that raised something only he can do, and its words.
        var asking: [String: String]
    }

    private static let last = LastAnswer<Input, WorkspaceShape>()

    /// The lists now, tracked: a caller under Observation hears the next change.
    static func input(_ registry: ClientRegistry) -> Input {
        let now = Int(Date().timeIntervalSince1970 * 1000)
        let asking = registry.mastersForShell.flatMap { host in
            host.masters.compactMap { held in MastersPage.why(held, now: now).map { ("\(host.hostId):\(held.brief.id)", $0) } }
        }
        return Input(hosts: HomeRows.inputs(registry.ordered), asking: Dictionary(asking, uniquingKeysWith: { a, _ in a }))
    }

    static func shape(_ input: Input) -> WorkspaceShape {
        last.value(input) { WorkspaceShape(hosts: $0.hosts, asking: $0.asking) }
    }

    static func now(_ registry: ClientRegistry) -> WorkspaceShape { shape(input(registry)) }

    /// Follows the lists for as long as the caller's task runs. `make` is what the caller draws, worked out from each new
    /// shape off the main thread, and `keep` gets it only when it changed. Changes that land meanwhile are read once
    /// after it.
    static func follow<Drawn: Equatable & Sendable>(_ registry: ClientRegistry, from first: Drawn?, make: @escaping @Sendable (Input, WorkspaceShape, [String]) -> Drawn, keep: (Drawn) -> Void) async {
        var drawn = first
        while !Task.isCancelled {
            let (changed, signal) = AsyncStream<Void>.makeStream()
            let input = withObservationTracking { Self.input(registry) } onChange: {
                signal.yield()
                signal.finish()
            }
            let next = await Self.work(input, held: last.held(input), order: WorkspaceOrderStore.shared.order, drawn: drawn, make: make)
            guard !Task.isCancelled else { return }
            last.keep(input, next.shape)
            if let made = next.made {
                drawn = made
                keep(made)
            }
            for await _ in changed { break }
        }
    }

    /// `made` is nil when the caller already draws it.
    @concurrent private nonisolated static func work<Drawn: Equatable & Sendable>(_ input: Input, held: WorkspaceShape?, order: [String], drawn: Drawn?, make: @Sendable (Input, WorkspaceShape, [String]) -> Drawn) async -> (shape: WorkspaceShape, made: Drawn?) {
        let shape = held ?? WorkspaceShape(hosts: input.hosts, asking: input.asking)
        let made = make(input, shape, order)
        return (shape, made == drawn ? nil : made)
    }
}
