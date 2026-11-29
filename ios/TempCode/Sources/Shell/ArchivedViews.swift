import SwiftUI
import TempCodeClient
import TempCodeContract

/// A project's archived roots, newest first, under the project's own
/// header; the same plain list and rows as Home, with no plus and no menu.
struct ArchivedThreadsView: View {
    let client: EnvironmentClient
    let projectId: String

    var body: some View {
        let project = client.projects.first { $0.id == projectId }
        let threads = ThreadGroups.archivedThreads(client.listedSessions, projectId: projectId)
        List {
            if let project, !threads.isEmpty {
                ProjectSectionHeader(project: project)
                    .listRowInsets(EdgeInsets())
                    .tcRow()
            }
            ForEach(threads, id: \.id) { meta in
                ThreadButton(client: client, sessionId: meta.id, model: ThreadRowModel(session: meta))
            }
        }
        .tcList()
        .overlay {
            if threads.isEmpty {
                EmptyState("No Archived Threads", icon: .archivebox)
            }
        }
        .navigationTitle("Archived")
        .tcTitle("Archived")
    }
}

/// A workspace's archived projects, each with the threads it still holds.
struct ArchivedProjectsView: View {
    @Environment(ShellNavigator.self) private var navigator
    let client: EnvironmentClient
    let workspaceId: String

    var body: some View {
        let groups = ThreadGroups.group(client.listedSessions, projects: client.projects, workspaces: client.workspaces, workspaceId: workspaceId, seen: client.seen, floor: Int(client.environment.addedAt)).archived
        List {
            ForEach(groups) { group in
                Section {
                    ProjectSectionHeader(project: group.project)
                        .listRowInsets(EdgeInsets())
                        .tcRow()
                    ForEach(group.threads) { item in
                        ThreadButton(client: client, sessionId: item.id, model: ThreadRowModel(session: item.meta, unseen: item.unseen))
                    }
                    if group.archivedCount > 0 {
                        Button { navigator.open(.archivedThreads(environmentId: client.environment.id, projectId: group.id)) } label: {
                            DimRow(group.archivedCount == 1 ? "1 archived" : "\(group.archivedCount) archived")
                        }
                        .buttonStyle(.pressable)
                        .tcRow()
                    }
                    if group.threads.isEmpty, group.archivedCount == 0 {
                        DimRow("No threads")
                            .tcRow()
                    }
                }
            }
        }
        .tcList()
        .overlay {
            if groups.isEmpty {
                EmptyState("No Archived Projects", icon: .archivebox)
            }
        }
        .navigationTitle("Archived projects")
        .tcTitle("Archived projects")
    }
}

/// A thread row that pushes its thread.
struct ThreadButton: View {
    @Environment(ShellNavigator.self) private var navigator
    let client: EnvironmentClient
    let sessionId: String
    let model: ThreadRowModel
    var seq: Int? = nil

    var body: some View {
        Button { navigator.open(.thread(environmentId: client.environment.id, sessionId: sessionId, seq: seq)) } label: {
            // Archived: a quiet row, its title in muted.
            ThreadRow(row: model, quiet: true)
        }
        .buttonStyle(.pressable)
        .tcRow()
        .modifier(RowActionsIfKnown(client: client, sessionId: sessionId))
    }
}

/// The row actions when the client still lists the thread.
private struct RowActionsIfKnown: ViewModifier {
    let client: EnvironmentClient
    let sessionId: String

    func body(content: Content) -> some View {
        if let meta = client.session(sessionId) {
            content.threadRowActions(client: client, meta: meta)
        } else {
            content
        }
    }
}

/// A project over its threads in a plain list: the one heading the lists
/// share, with the worktree mark and the branch it runs on. Archived draws it
/// as the section's first row, so the first sits the heading's own 24 pt
/// under the bar (a plain list's section header adds its own padding above).
struct ProjectSectionHeader: View {
    let project: ProjectMeta

    var body: some View {
        let branch = project.branch.flatMap { $0.isEmpty ? nil : $0 }
        SectionHeader(project.name, branch: branch, worktree: project.mode == .worktree)
            // One stop for VoiceOver, as the project's header row was: the name, the worktree mark and the branch.
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
    }
}
