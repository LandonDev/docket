import SwiftUI
import TempCodeClient

// The list beside the detail shows where he is (docs/IOS-DESIGN.md "iPad"): the row the detail belongs to takes the
// kit's selected step. The holder is the pure `ListMark.holder` of the navigator's detail root; this file finds the
// workspace row it names from the hosts' lists. The iPad's alone: a phone's rows never ask.
@MainActor
enum ListMarks {
    /// The workspace key (`ProjectPairs.key`, a Home row's and a Work job row's id) the detail belongs to; nil for a
    /// place row's holder, a page no list holds, or a host not listed yet.
    static func workspaceKey(_ holder: TempCodeClient.ListMark.Holder?, registry: ClientRegistry) -> String? {
        switch holder {
        case .project(let key)?:
            for client in registry.ordered {
                let environmentId = client.environment.id
                if let project = client.projects.first(where: { ProjectPairs.key(environmentId, $0) == key }) {
                    return rowKey(client, workspaceId: project.workspaceId)
                }
            }
            return nil
        case .thread(let environmentId, let sessionId)?:
            guard let client = registry.client(environmentId), let session = client.session(sessionId) else { return nil }
            if let projectId = session.projectId, let project = client.projects.first(where: { $0.id == projectId }) {
                return rowKey(client, workspaceId: project.workspaceId)
            }
            return session.workspaceId.flatMap { rowKey(client, workspaceId: $0) }
        case .workspace(let environmentId, let workspaceId)?:
            return registry.client(environmentId).flatMap { rowKey($0, workspaceId: workspaceId) }
        case .job(let key)?:
            return key
        case .place?, nil:
            return nil
        }
    }

    private static func rowKey(_ client: EnvironmentClient, workspaceId: String) -> String? {
        client.workspaces.first { $0.id == workspaceId }.map { ProjectPairs.key(client.environment.id, $0) }
    }
}
