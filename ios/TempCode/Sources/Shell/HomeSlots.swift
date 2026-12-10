import SwiftUI
import TempCodeClient
import TempCodeContract

/// What sibling threads plug into Home. Every slot is optional; a nil slot
/// draws nothing, so no menu is ever empty. `RootView` passes one value:
/// `HomeView(path: $homePath, slots: …)`. The `AnyView` slots are menu
/// contents and trailing marks, built on open; never a list row.
struct HomeSlots {
    /// Fleet switches: a host's one-off lines, the boot-resume note
    /// ("3 threads resumed after restart") once per boot, drawn as quiet notes
    /// at the top of Home with the event motion and no action.
    var hostNotes: (EnvironmentClient) -> [HomeNote] = { _ in [] }
    /// Fleet switches: Pause all, Resume all, Stop all, Archive done for a
    /// host, the menu of its row at Home's foot (several hosts) or in Home's
    /// navigation bar (one host).
    var hostMenu: ((EnvironmentClient) -> AnyView)?
    /// Fleet switches: the same four for a project, drawn after the settings
    /// entry in the project's menu (its row on the workspace screen, the
    /// project screen's bar).
    var projectBatch: ((EnvironmentClient, ProjectMeta) -> AnyView)?
    /// Project settings: the entry (preamble, reviews, plans) in the project's menu.
    var projectSettings: ((EnvironmentClient, ProjectMeta) -> AnyView)?
    /// Deploy drift: the "+N" mark, trailing on the host status row and the
    /// host's row at Home's foot.
    var hostTrailing: ((EnvironmentClient) -> AnyView)?
    /// The project plan: the "Plan" / "3/7" chip in the project screen's
    /// bar (ProjectPlanChip.swift).
    var projectTrailing: ((EnvironmentClient, ProjectMeta) -> AnyView)?
    /// The project plan: its row in the project's menu (the card's ellipsis
    /// and long press), which opens the plan thread; nothing without a plan.
    var projectPlan: ((EnvironmentClient, ProjectMeta) -> AnyView)?
    /// Relayed hosts (thread 29): one dim line under a host row's name,
    /// "through box, locked since 9:14" for a host reached through another;
    /// nothing for a paired one.
    var hostSubline: ((EnvironmentClient) -> AnyView)?

    /// A project gets a menu only when something fills it.
    var hasProjectMenu: Bool { projectBatch != nil || projectSettings != nil || projectPlan != nil }
}

extension HomeSlots {
    /// The shell's slots: the fleet switches and Away in the host menu, project settings, the plan, the drift mark
    /// and a relayed host's line. Built once per window (`HomeSlotsBox`), never per body: closures never compare
    /// equal, so a fresh value re-ran every screen that takes it on every push of any tab (audit C1).
    @MainActor static func shell(registry: ClientRegistry) -> HomeSlots {
        var base = HomeSlots(
            projectSettings: { client, project in AnyView(ProjectSettingsMenuItem(client: client, project: project)) },
            projectTrailing: { AnyView(ProjectPlanChip(client: $0, project: $1)) },
            projectPlan: { AnyView(ProjectPlanMenuItem(client: $0, project: $1)) }
        )
        base.hostTrailing = { AnyView(DriftMark(client: $0)) } // iOS 21: the deploy drift mark (Shell/Hosts)
        // Thread 29: a relayed host's "through <carrier>, <presence>" line under its header's name.
        base.hostSubline = { client in
            AnyView(HostSubline(client: client, carrierName: registry.carrier(of: client.environment.id)?.environment.name))
        }
        var slots = FleetSwitches.homeSlots(base)
        // Away as a check item in the host menu, beside the fleet switches (milestone 46).
        let fleet = slots.hostMenu
        slots.hostMenu = { client in
            AnyView(Group {
                AwayMenuItem(client: client)
                fleet?(client)
            })
        }
        return slots
    }
}

/// The window's one `HomeSlots`, held in the root's `@State` and built on first read, so every screen of every tab
/// gets the same closures.
@MainActor final class HomeSlotsBox {
    private var built: HomeSlots?

    func slots(_ registry: ClientRegistry) -> HomeSlots {
        if let built { return built }
        let slots = HomeSlots.shell(registry: registry)
        built = slots
        return slots
    }
}
