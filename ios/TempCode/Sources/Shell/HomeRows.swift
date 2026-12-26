import Foundation
import TempCodeClient
import TempCodeContract

/// The adapter from the live clients to `HomeSections`: value copies of each
/// host's shell in, the three levels out. The rules live in the client
/// package; nothing here decides anything.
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

    /// Home's rail for the hosts as the list screens hold them, worked out once for every reader: Home's body, and
    /// a workspace's title menu, which lists Home's entries.
    @MainActor static func home(_ clients: [EnvironmentClient], notes: (EnvironmentClient) -> [HomeNote]) -> HomeSections.Home {
        rail.value(inputs(clients, notes: notes)) { HomeSections.home(hosts: $0) }
    }

    @MainActor private static let rail = LastAnswer<[HomeHostInput], HomeSections.Home>()
}
