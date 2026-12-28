import Foundation
import TempCodeContract

/// Light or dark for one workspace (docs/agents/appearance.md): which workspace a screen belongs to, by the key Home
/// folds its copies under (`HomeWorkspace.id`), and the look chosen for it on this phone.
public enum WorkspaceLooks {
    /// The workspace of what a tab shows; nil for a place in none (Settings, a list over every computer).
    public nonisolated static func key(of route: Route?, hosts: [HomeHostInput]) -> String? {
        switch route {
        case .workspace(let key), .archived(let key): of(row: key, hosts)
        case .place(_, let job): job
        case .project(let key, let thread, _):
            if let shown = thread.flatMap(ShellPaths.split) { of(session: shown.sessionId, on: shown.environmentId, hosts) ?? of(shell: key, hosts) } else { of(shell: key, hosts) }
        case .thread(let environmentId, let sessionId, _), .look(let environmentId, let sessionId, _):
            of(session: sessionId, on: environmentId, hosts)
        case .file(let environmentId, _, let sessionId): sessionId.flatMap { of(session: $0, on: environmentId, hosts) }
        case .archivedThreads(let environmentId, let projectId), .prototypes(let environmentId, let projectId):
            hosts.first { $0.environmentId == environmentId }?.projects.first { $0.id == projectId }.flatMap { of(workspace: $0.workspaceId, on: environmentId, hosts) }
        case .archivedProjects(let environmentId, let workspaceId), .houseRules(let environmentId, let workspaceId),
             .workView(let environmentId, let workspaceId, _), .chat(let environmentId, let workspaceId, _),
             .person(let environmentId, let workspaceId, _), .lifeTask(let environmentId, let workspaceId, _, _),
             .lifeProject(let environmentId, let workspaceId, _), .prep(let environmentId, let workspaceId, _),
             .msformAnswers(let environmentId, let workspaceId, _), .folder(let environmentId, let workspaceId, _, _, _, _),
             .filesFile(let environmentId, let workspaceId, _, _):
            of(workspace: workspaceId, on: environmentId, hosts)
        default: nil
        }
    }

    /// The look chosen for a workspace: under its key, or under a copy's own from before the copies were linked.
    public nonisolated static func choice(_ key: String?, in choices: [String: String], hosts: [HomeHostInput]) -> String? {
        guard let key, !choices.isEmpty else { return nil }
        if let choice = choices[key] { return choice }
        return hosts.lazy.flatMap { host in host.workspaces.map { (host.environmentId, $0) } }
            .filter { ProjectPairs.key($0.0, $0.1) == key }
            .compactMap { choices["\($0.0):\($0.1.id)"] }.first
    }

    private nonisolated static func of(session id: String, on environmentId: String, _ hosts: [HomeHostInput]) -> String? {
        guard let host = hosts.first(where: { $0.environmentId == environmentId }), let root = ThreadStrip.root(of: id, in: host.sessions),
              let workspaceId = ThreadGroups.workspaceId(of: root, projects: host.projects, workspaces: host.workspaces) else { return nil }
        return of(workspace: workspaceId, on: environmentId, hosts)
    }

    /// A row of the one list: its job's, or its repo's.
    private nonisolated static func of(row key: String, _ hosts: [HomeHostInput]) -> String? {
        let identity = WorkspaceIdentity(hosts: hosts)
        return identity.resolve(key, hosts: hosts).flatMap(identity.tab).map { ProjectPairs.key($0.group.lead.environmentId, $0.group.lead.workspace) }
    }

    private nonisolated static func of(shell key: String, _ hosts: [HomeHostInput]) -> String? {
        ThreadStrip.scope(key: key, hosts: hosts)?.lead.flatMap { of(workspace: $0.workspaceId, on: $0.environmentId, hosts) }
    }

    private nonisolated static func of(workspace id: String, on environmentId: String, _ hosts: [HomeHostInput]) -> String? {
        hosts.first { $0.environmentId == environmentId }?.workspaces.first { $0.id == id }.map { ProjectPairs.key(environmentId, $0) }
    }
}
