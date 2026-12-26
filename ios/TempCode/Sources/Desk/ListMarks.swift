import SwiftUI
import TempCodeClient

// The list beside the detail shows where he is (docs/IOS-DESIGN.md "iPad"): the row the detail belongs to takes the
// kit's selected step. The holder is the pure `ListMark.holder` of the navigator's detail root; this file finds the row
// of the one list it names. The iPad's alone: a phone's rows never ask.
@MainActor
enum ListMarks {
    /// The row (`WorkspaceTab.id`, `chats`) the detail belongs to; nil for a place's holder, a page no list holds, or a
    /// host not listed yet.
    static func row(_ holder: TempCodeClient.ListMark.Holder?, identity: WorkspaceIdentity, registry: ClientRegistry) -> String? {
        let tab: String?
        switch holder {
        case .project(let key)?, .job(let key)?:
            tab = identity.resolve(key, hosts: HomeRows.inputs(registry.ordered, current: true))
        case .thread(let environmentId, let sessionId)?:
            guard let client = registry.client(environmentId), let session = client.session(sessionId),
                  let host = HomeRows.inputs([client], current: true).first else { return nil }
            tab = identity.tab(of: session, on: host)
        case .workspace(let environmentId, let workspaceId)?:
            tab = identity.ownerTab(WorkspaceRef(host: environmentId, workspaceId: workspaceId))
        case .place?, nil:
            return nil
        }
        return tab == HomeSections.workChatsKey ? HomeSections.chatsKey : tab
    }
}
