import SwiftUI
import TempCodeClient
import TempCodeContract

/// A thread's place in the detail column: the strip on top (every live thread of its job and that job's repos, of its
/// repo, or of Chats), under it the thread its chip selects, or a draft when none is open. A chip's tap swaps the thread
/// under the strip; the shell keeps its identity (`ShellPaths.identity(of:)`), so the strip keeps its scroll. A subagent
/// pushes over the shell on the detail's stack. `key` is the row's (`WorkspaceTab.id`, `chats`), or with no thread open
/// the scope its draft is kept under (`StripScope.key`): an empty body and the draft composer at its foot
/// (`DraftComposer`), on the transcript's column and edges.
struct ProjectShell: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.shellPose) private var pose
    let key: String
    let thread: String?
    let seq: Int?
    var slots = HomeSlots()
    /// The scope and its strip, worked out off this body (`KeptScope`): the
    /// shell reads that the scope exists and its name, so a meta from
    /// another thread, on this host or any other, runs nothing here.
    @State private var kept = KeptScope()

    var body: some View {
        let _ = PerfCounters.bump(.projectShellBody)
        let registry = model.registry
        let summary = kept.summary(key: key, thread: thread, registry: registry)
        let shown = thread.flatMap(ShellPaths.split)
        VStack(spacing: 0) {
            if summary != nil {
                ThreadStripView(kept: kept, key: key, thread: thread)
                    #if DEBUG
                    .padRowFoot("strip.bottom")
                    #endif
            }
            if let shown, let client = registry.client(shown.environmentId) {
                ThreadScreen(client: client, sessionId: shown.sessionId, targetSeq: seq, shellTitle: summary?.name)
                    .id(thread)
            } else if summary != nil {
                ShellDraftBody(kept: kept, key: key, thread: thread, name: summary?.name ?? "", slots: slots)
            } else if registry.ordered.contains(where: { !$0.hasShell }) {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                EmptyState("Not on Any Computer", icon: .folder)
            }
        }
        .background(Surface.background)
        // As on a thread: outside the split the tab bar gives the composer the screen's foot. On the container, so the
        // bar is gone while the scope is still coming and stays gone as the child changes (audit C5).
        .tabBarChrome(hidden: !pose.isSplit)
        .task(id: "\(key)|\(thread ?? "")") { await kept.follow(key: key, thread: thread, registry: registry) }
    }
}

/// The draft shown while no thread is open, once the scope is known.
private struct ShellDraftBody: View {
    @Environment(AppModel.self) private var model
    let kept: KeptScope
    let key: String
    let thread: String?
    let name: String
    let slots: HomeSlots

    var body: some View {
        if let scope = kept.scope(key: key, thread: thread, registry: model.registry) {
            ShellDraft(scope: scope, name: name, slots: slots)
        }
    }
}

/// The shell with no thread open: its job's or repo's name in the bar, a repo's
/// plan chip and menu, an empty body that puts the keyboard away when touched,
/// and the draft composer.
private struct ShellDraft: View {
    @Environment(AppModel.self) private var model
    let scope: StripScope
    let name: String
    let slots: HomeSlots

    var body: some View {
        let lead = lead
        Color.clear
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // The empty canvas over the draft: a tap or a drag down on it puts the keyboard away.
            .keysAway(drags: true)
            .tcBottomBar(fade: false) {
                DraftComposer(scope: scope)
                    .frame(maxWidth: ReadingMeasure.columnFrame(width: .infinity))
                    .frame(maxWidth: .infinity)
            }
        .navigationTitle(name)
        .tcTitle(name)
        .toolbar {
            if case .project(let project) = scope.kind, let lead {
                if ProjectPlanChip.shows(lead.client, project.project.id) {
                    ToolbarItem(placement: .primaryAction) {
                        ProjectPlanChip(client: lead.client, project: project.project)
                            .environment(\.inBar, true)
                    }
                }
                if slots.hasProjectMenu {
                    ToolbarItem(placement: .primaryAction) {
                        Menu {
                            ProjectMenuContent(project: project, slots: slots)
                        } label: {
                            Image(icon: .ellipsis)
                        }
                        .accessibilityLabel("\(project.project.name) menu")
                    }
                    .highVisibility()
                }
            }
        }
        .projectPlanRead(lead?.client, planned)
    }

    /// The repo whose plan the bar shows; a job has none of its own.
    private var planned: ProjectMeta? {
        guard case .project(let project) = scope.kind else { return nil }
        return project.project
    }

    /// Where New Thread starts: the scope's lead copy.
    private var lead: (client: EnvironmentClient, workspace: WorkspaceMeta, project: ProjectMeta?)? {
        guard let lead = scope.lead, let client = model.registry.client(lead.environmentId),
              let workspace = client.workspaces.first(where: { $0.id == lead.workspaceId }) else { return nil }
        return (client, workspace, lead.projectId.flatMap { id in client.projects.first { $0.id == id } })
    }
}
