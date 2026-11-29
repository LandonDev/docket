import SwiftUI
import TempCodeClient
import TempCodeContract

/// The desktop's subagent panel (the right sidebar's FleetPanel) as a
/// screen: every child of `rootSessionId` on every paired host, in its
/// groups, Running, Waiting, Queued, Done, each row the agent's mark,
/// title, meta, latest line and figures, live as the hosts stream. Nothing
/// to pull; it updates in place. The section headers carry their word alone;
/// the bar names the thread. Agents on a host this phone is not paired with are
/// counted once at the foot. Tap pushes the agent's detail, read from the
/// agent's own host. Pushed from a thread's toolbar. The list and its hold on
/// the root are `AgentsList`, which the desk's panel draws too.
struct SubagentListScreen: View {
    let client: EnvironmentClient
    let rootSessionId: String
    @Environment(AppModel.self) private var app

    var body: some View {
        // Fixed at launch: an iPad draws the list the desk's panel shares (`AgentsList`); a phone and the Duo the screen
        // exactly as it is on master.
        if DeskDevice.pad {
            padScreen
        } else {
            phoneScreen
        }
    }

    /// The iPad's: the shared list under this screen's chrome; the agent's route resolves at the detail stack's root.
    private var padScreen: some View {
        let root = client.session(rootSessionId)
        return AgentsList(client: client, rootSessionId: rootSessionId)
            .navigationTitle("Agents")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // At the bar's leading edge, as the thread's title and every screen's on the iPad too.
                ToolbarItem(placement: .topBarLeading) {
                    AgentsTitle(root: root, leading: true)
                }
                .sharedBackgroundVisibility(.hidden)
            }
            .tabBarChrome(hidden: true)
            .tcNavigationBar()
            .environment(\.markdownScope, MarkdownScope(environmentId: client.environment.id, sessionId: rootSessionId))
    }

    /// A phone's and the Duo's: master's screen, whole.
    private var phoneScreen: some View {
        let fleet = FleetGather(registry: app.registry, root: client, rootId: rootSessionId)
        let root = client.session(rootSessionId)
        return ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if fleet.agents.isEmpty {
                    FleetEmpty(text: "No Agents")
                } else {
                    FleetSections(agents: fleet.agents, clients: fleet.clients, parentCwd: root?.cwd, hostLines: fleet.hostLines)
                }
                if fleet.unpaired > 0 {
                    FleetUnpairedNote(count: fleet.unpaired)
                }
            }
            .padding(.bottom, 24)
        }
        .scrollBounceBehavior(.basedOnSize)
        .tcGround()
        .navigationTitle("Agents")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                // At the bar's leading edge beside Back, as every screen's title is (the principal slot centres it).
                AgentsTitle(root: root, leading: true)
            }
            .sharedBackgroundVisibility(.hidden)
        }
        .toolbar(.hidden, for: .tabBar)
        .tcNavigationBar()
        .fleetDestinations(registry: app.registry)
        .environment(\.markdownScope, MarkdownScope(environmentId: client.environment.id, sessionId: rootSessionId))
        // The root's rows name the hosts its agents were spawned on; hold them open while the list shows.
        .onAppear { Task { await client.openThread(rootSessionId) } }
        .onDisappear { client.closeThread(rootSessionId) }
    }
}

/// The Agents screen's title over the thread's, at the bar's leading edge on every device.
private struct AgentsTitle: View {
    let root: SessionMeta?
    /// At the leading edge: its ideal width up to the bar's measure, so a long thread title truncates.
    var leading = false

    var body: some View {
        VStack(alignment: leading ? .leading : .center, spacing: 1) {
            Text("Agents")
                .textStep(.screen)
                .lineLimit(1)
            if let root, !root.title.isEmpty {
                Text(root.title)
                    .font(.caption)
                    .foregroundStyle(Ink.muted)
                    .lineLimit(1)
            }
        }
        .frame(maxWidth: leading ? Layout.barTitleMax : nil, alignment: leading ? .leading : .center)
        .fixedSize(horizontal: leading, vertical: false)
        .accessibilityElement(children: .combine)
    }
}

/// The root's agents as the fleet's grouped list, needs-you first, with the unpaired hosts' count at the foot:
/// what the Agents screen and the desk panel's Agents draw, one gather over the registry each pass, on the column's
/// own ground (`tcGround`: the page on the Agents screen, the sidebar's in the panel). It holds the root's
/// subscription open while it shows (the root's rows name the hosts its agents were spawned on), opened and closed
/// directly as the screen always did; the client counts its holds, so the panel beside the thread adds no
/// subscription. `narrow` (the panel, beside a live chat): the gather reads each host's projection of the root's
/// children and the root's rows untracked (`FleetGather`).
struct AgentsList: View {
    let client: EnvironmentClient
    let rootSessionId: String
    var narrow = false
    @Environment(AppModel.self) private var app

    var body: some View {
        // The panel's section owns this body's reads, so it is the one counted (`panel-keys`, `panel-load-only`).
        let _ = narrow ? PerfCounters.bump(.panelSectionBody) : ()
        let fleet = FleetGather(registry: app.registry, root: client, rootId: rootSessionId, narrow: narrow)
        let root = client.session(rootSessionId)
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if fleet.agents.isEmpty {
                    FleetEmpty(text: "No Agents")
                } else {
                    FleetSections(agents: fleet.agents, clients: fleet.clients, parentCwd: root?.cwd, hostLines: fleet.hostLines)
                }
                if fleet.unpaired > 0 {
                    FleetUnpairedNote(count: fleet.unpaired)
                }
            }
            .padding(.bottom, 24)
        }
        .scrollBounceBehavior(.basedOnSize)
        .tcGround()
        // In the panel alone (Desk/ListKeys.swift); the Agents screen pushes, as it did.
        .panelAgentKeys(fleet.agents, parentCwd: root?.cwd)
        // The root's rows name the hosts its agents were spawned on; hold them open while the list shows.
        .onAppear { Task { await client.openThread(rootSessionId) } }
        .onDisappear { client.closeThread(rootSessionId) }
    }
}
