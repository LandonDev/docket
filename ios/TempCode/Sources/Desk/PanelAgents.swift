import SwiftUI
import TempCodeClient

// The panel's Agents (docs/IOS-DESIGN.md "iPad", "The panel"): the Agents screen's own list (`AgentsList`, with its
// narrow gather), and in the desk a row's tap opens the agent's detail in the thread's column with no slide. From an
// agent's detail, a pick of another agent replaces it: Back still returns to the thread, never to the agent before.
// The route resolves at the detail stack's root (Shell/ShellSplit.swift), so no resize or shut panel strands it.

extension EnvironmentValues {
    /// Set by the panel's Agents: a fleet row's tap goes through it, and the row it names reads chosen. Nil
    /// everywhere else, where a row is the push it always was.
    @Entry var agentPick: AgentPick? = nil
}

/// How a fleet row opens its agent inside the panel.
struct AgentPick {
    /// The agent whose detail is on screen.
    let chosen: String?
    let open: (AgentDetailRoute) -> Void
}

/// A fleet row's way in on an iPad (`AgentRow` builds it there alone): today's push, or the panel's pick when one is
/// set. Its label is the row as drawn.
struct AgentRowLink<Label: View>: View {
    let route: AgentDetailRoute
    @ViewBuilder let label: Label
    @Environment(\.agentPick) private var pick

    var body: some View {
        if let pick {
            let chosen = pick.chosen == route.agentId
            Button { pick.open(route) } label: {
                label
                    // The chosen agent as the kit draws a chosen row on the sidebar's ground (`tcRow(.selected)`).
                    .deskRowSelected(chosen)
            }
            // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone.
            .deskRow("\(route.environmentId):\(route.agentId)", selected: chosen)
            .accessibilityAddTraits(chosen ? .isSelected : [])
        } else {
            NavigationLink(value: route) { label }
        }
    }
}

/// The panel's Agents section. `chosenAgent` is the agent whose detail fills the thread's column, if one does.
struct PanelAgents: View {
    let client: EnvironmentClient
    let rootSessionId: String
    let chosenAgent: String?
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?

    var body: some View {
        // `AgentsList` owns the reads and counts its own body; its gather is the narrow one beside a live chat.
        AgentsList(client: client, rootSessionId: rootSessionId, narrow: true)
            // Without the shell's stack (the Inbox's own) a row keeps today's push.
            .environment(\.agentPick, navigator.map { navigator in
                AgentPick(chosen: chosenAgent) { route in Self.open(route, replacing: chosenAgent != nil, in: navigator) }
            })
    }

    /// The agent's detail in the thread's column, with no slide: pushed over the thread, or in place of the agent
    /// on screen.
    static func open(_ route: AgentDetailRoute, replacing: Bool, in navigator: ShellNavigator) {
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) {
            if replacing, !navigator.detailStack.isEmpty { navigator.detailStack.removeLast() }
            navigator.detailStack.append(route)
        }
    }
}

extension View {
    /// An agent's detail route at the detail stack's root (Shell/ShellSplit.swift): the panel's picks and every fleet
    /// row append it there, and a root registration is the one no resize, shut panel or covering push removes. It is
    /// the only one: fleet rows are drawn only in a shell's detail stack (never the Inbox's, the share sheet's or a
    /// project's settings).
    /// On an iPad alone: a phone and the Duo keep the fleet screens' own registrations, as on master.
    @ViewBuilder
    func agentDetailDestinations() -> some View {
        if DeskDevice.pad { modifier(AgentDetailDestinations()) } else { self }
    }
}

private struct AgentDetailDestinations: ViewModifier {
    @Environment(AppModel.self) private var app

    func body(content: Content) -> some View {
        content.fleetDestinations(registry: app.registry)
    }
}

extension View {
    /// ↑, ↓ and Return over the panel's agents in their sections' order (`Fleet.sections`), Return the panel's pick
    /// (Desk/ListKeys.swift). On the iPad alone, and only where the panel's pick is set: the Agents screen pushes.
    @ViewBuilder
    func panelAgentKeys(_ agents: [Fleet.Agent], parentCwd: String?) -> some View {
        if DeskDevice.pad { modifier(PanelAgentKeys(agents: agents, parentCwd: parentCwd)) } else { self }
    }
}

private struct PanelAgentKeys: ViewModifier {
    @Environment(\.agentPick) private var pick
    let agents: [Fleet.Agent]
    let parentCwd: String?

    func body(content: Content) -> some View {
        content.listKeys(pick == nil ? [] : Fleet.sections(agents).flatMap(\.agents).map(\.id)) { id in
            guard let agent = agents.first(where: { $0.id == id }) else { return }
            pick?.open(AgentDetailRoute(environmentId: agent.environmentId, agentId: agent.meta.id, parentCwd: parentCwd))
        }
    }
}
