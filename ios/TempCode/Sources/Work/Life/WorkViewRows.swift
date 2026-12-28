import LifeKit
import SwiftUI
import TempCodeClient
import TempCodeContract

/// One of a job's places as a row (`JobPlaces` at accessibility sizes), on Home's row grid: the glyph in muted in the 20 pt
/// mark column, the name in the row step at rest weight (muted while `quiet`), no chevron, no rule; every row pushes.
struct WorkViewRow: View {
    let title: String
    let icon: Icon
    let id: String
    /// LifeOS out of reach: the row reads muted, as an away workspace does.
    var quiet = false
    let open: () -> Void

    init(title: String, icon: Icon, id: String, quiet: Bool = false, open: @escaping () -> Void) {
        self.title = title
        self.icon = icon
        self.open = open
        self.id = id
        self.quiet = quiet
    }

    var body: some View {
        Button(action: open) { WorkViewRowLabel(title: title, icon: icon, quiet: quiet) }
        .buttonStyle(.pressable)
        // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone.
        .deskRow(id)
        .tcRow()
        .accessibilityAddTraits(.isLink)
        .accessibilityIdentifier(id)
    }
}

/// What a view row says: its mark and its word.
struct WorkViewRowLabel: View {
    let title: String
    let icon: Icon
    let quiet: Bool
    @ScaledMetric(relativeTo: .subheadline) private var mark: CGFloat = Layout.glyphWidth

    var body: some View {
        HStack(spacing: Layout.rowGap) {
            Glyph(icon)
                .foregroundStyle(Ink.muted)
                .frame(width: mark, height: mark)
            Text(title)
                .textStep(.title, tint: quiet ? Ink.muted : nil)
                .lineLimit(1)
            Spacer(minLength: Layout.rowGap)
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
    }
}

/// Where a view row leads: the workspace's LifeOS screen, its Files, its Microsoft forms, or its Routines.
struct WorkViewScreen: View {
    @Environment(AppModel.self) private var model
    let environmentId: String
    let workspaceId: String
    let view: String
    /// On Projects: the one project's page in place of the list (`Route.lifeProject`).
    var project: String? = nil
    var task: (sector: String, id: String)? = nil

    var body: some View {
        if let client = model.registry.client(environmentId), let workspace = client.workspaces.first(where: { $0.id == workspaceId }) {
            if let kind = LifeViewScreen.Kind(rawValue: view) {
                if let task, !ContinuityLink.permitsTask(in: workspace, sector: task.sector, workOn: client.work.isOn) {
                    EmptyState("Job Not Found", icon: .folder).tcGround()
                } else if let refusal = client.work.key.lifeosRefusal(hostName: client.environment.name) {
                    // The host's real state, a Mac's locked screen or a key without approve (`KeyMay.lifeosRefusal`), and
                    // no Try Again the host would refuse every time; a locked Mac's page opens once it unlocks (the
                    // lane is observed).
                    EmptyState(refusal, icon: kind.icon)
                        .tcGround()
                        .navigationTitle(kind.title)
                        .tcTitle(kind.title)
                } else {
                    LifeViewScreen(host: WorkLifeHost.of(client, workspace: workspace), view: kind, project: project, linkedTask: task)
                }
            } else if view == "files" {
                FilesScreen(client: client, workspace: workspace)
            } else if view == "money" {
                MoneyScreen(client: client, workspace: workspace)
            } else if view == "forms" {
                FormsScreen(client: client, workspace: workspace)
            } else if view == "plays" {
                PlaysScreen(client: client, workspace: workspace)
            } else {
                RoutinesScreen(client: client, workspace: workspace)
            }
        } else {
            EmptyState("Job Not Found", icon: .folder)
                .tcGround()
        }
    }
}
