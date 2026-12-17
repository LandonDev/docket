import LifeKit
import SwiftUI
import TempCodeClient
import TempCodeContract

/// The head of a Work workspace's screen (milestone 47): Mail, Tasks,
/// Agenda and Projects (the projects plan's milestone 8) on the Home row
/// grid, then Money (All of Work on the iPhone's M5a), then Files (the files pillar's F9), then Plays and Routines (M5b), then its forms, each opening its
/// screen. While LifeOS is out of reach the four LifeOS rows read muted.
struct WorkViewRows: View {
    let client: EnvironmentClient
    let workspace: WorkspaceMeta
    /// LifeOS on this host is signed out or out of reach.
    let dimmed: Bool

    var body: some View {
        ForEach(LifeViewScreen.Kind.allCases) { view in
            WorkViewRow(title: view.title, icon: view.icon, route: route(view.rawValue), id: "work-view-\(view.rawValue)", quiet: dimmed)
        }
        // Money beside Projects: this job's ledger, a page of its own (Work/Money), never a place for every job.
        WorkViewRow(title: "Money", icon: .dollarsignCircle, route: route("money"), id: "work-view-money")
        // Files narrowed to this job: the Work tab's place, so its folders push in the sidebar column.
        WorkViewRow(title: "Files", icon: .folder, route: .place(.files, job: ProjectPairs.key(client.environment.id, workspace)), id: "work-view-files")
        // The job's repeated work, started with one press (M5b): his plays, then the routines that run on their own.
        WorkViewRow(title: "Plays", icon: .playSquareStack, route: route("plays"), id: "work-view-plays")
        WorkViewRow(title: "Routines", icon: .clock, route: route("routines"), id: "work-view-routines")
        WorkViewRow(title: "Forms", icon: .listClipboard, route: route("forms"), id: "work-view-forms")
    }

    private func route(_ view: String) -> Route {
        .workView(environmentId: client.environment.id, workspaceId: workspace.id, view: view)
    }

    /// The rows above, in their order, as the iPad's list keys walk them (Desk/ListKeys.swift): each row's id and the
    /// route its tap opens. Kept beside `body`, which draws the same rows: a row added there is added here.
    static func keyed(client: EnvironmentClient, workspace: WorkspaceMeta) -> [(id: String, route: Route)] {
        func route(_ view: String, client: EnvironmentClient, workspace: WorkspaceMeta) -> Route {
            .workView(environmentId: client.environment.id, workspaceId: workspace.id, view: view)
        }
        return LifeViewScreen.Kind.allCases.map { ("work-view-\($0.rawValue)", route($0.rawValue, client: client, workspace: workspace)) }
            + [("work-view-money", route("money", client: client, workspace: workspace)),
               ("work-view-files", .place(.files, job: ProjectPairs.key(client.environment.id, workspace))),
               ("work-view-plays", route("plays", client: client, workspace: workspace)),
               ("work-view-routines", route("routines", client: client, workspace: workspace)),
               ("work-view-forms", route("forms", client: client, workspace: workspace))]
    }
}

/// One row of a Work workspace's head, on the Home row grid (WorkspaceEntryRow): the glyph in muted in the 20 pt
/// mark column, the name in the row step at rest weight (muted while `quiet`), no chevron, no rule; every row pushes.
struct WorkViewRow: View {
    @Environment(ShellNavigator.self) private var navigator
    let title: String
    let icon: Icon
    let route: Route
    let id: String
    /// LifeOS out of reach: the row reads muted, as an away workspace does.
    var quiet = false
    @ScaledMetric(relativeTo: .subheadline) private var mark: CGFloat = Layout.glyphWidth

    init(title: String, icon: Icon, route: Route, id: String, quiet: Bool = false) {
        self.title = title
        self.icon = icon
        self.route = route
        self.id = id
        self.quiet = quiet
    }

    var body: some View {
        Button { navigator.open(route) } label: {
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
        .buttonStyle(.pressable)
        // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone.
        .deskRow(id)
        .tcRow()
        .accessibilityAddTraits(.isLink)
        .accessibilityIdentifier(id)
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
