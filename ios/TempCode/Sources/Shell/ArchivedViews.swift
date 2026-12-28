import SwiftUI
import TempCodeClient
import TempCodeContract

/// The threads he archived in a job, a repo or Chats, newest first.
struct ArchivedThreadsView: View {
    @Environment(AppModel.self) private var model
    let key: String

    var body: some View {
        let hosts = HomeRows.inputs(model.registry.ordered)
        let threads = WorkspaceIdentity(hosts: hosts).archived(key, hosts: hosts)
        List {
            ForEach(threads) { thread in
                if let client = model.registry.client(thread.environmentId) {
                    ThreadButton(client: client, sessionId: thread.meta.id, model: ThreadRowModel(session: thread.meta))
                }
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
