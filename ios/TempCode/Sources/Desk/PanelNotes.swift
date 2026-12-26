import SwiftUI
import TempCodeClient

// The panel's Notes (docs/IOS-DESIGN.md "iPad", "The panel"): the Notes sheet's own page (`NotesContent`) over the
// root's notes editor, which the thread screen holds for its whole life (`PanelNotesKeeper` in `PanelBeside`), so a
// draft outlives the column: a resize out of the desk and back, a shut and an open. Its Edit and Copy as brief stand
// at the head's trailing end while Notes is shown (`PanelNotesActions`). The column stops at the keyboard on its own,
// so the editor stays clear of it.

struct PanelNotes: View {
    let client: EnvironmentClient
    let rootSessionId: String
    let editor: NotesEditor

    var body: some View {
        let _ = PerfCounters.bump(.panelSectionBody)
        NotesContent(client: client, sessionId: rootSessionId, editor: editor, inset: Layout.textEdge)
            .environment(\.markdownScope, MarkdownScope(environmentId: client.environment.id, sessionId: rootSessionId))
            .opensLinks(client: client, sessionId: rootSessionId)
    }
}

/// Notes' controls in the panel's head: Copy as brief in the More menu, then Edit or Done.
struct PanelNotesActions: View {
    let client: EnvironmentClient
    let rootSessionId: String
    let editor: NotesEditor

    var body: some View {
        HStack(spacing: 0) {
            NotesCopyMenu(client: client, sessionId: rootSessionId, editor: editor)
                .frame(minWidth: Layout.hitTarget, minHeight: Layout.hitTarget)
                .help("More")
            NotesEditButton(client: client, sessionId: rootSessionId, editor: editor)
                .frame(minHeight: Layout.hitTarget)
                .padding(.trailing, Layout.textEdge)
        }
    }
}
