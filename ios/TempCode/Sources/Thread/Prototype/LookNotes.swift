import SwiftUI
import TempCodeClient
import TempCodeContract

/// His notes on one look (docs/IOS-DESIGN.md "Prototype: the looks are the
/// hero"; the desktop's LookNotes): each note's text with "Sent" in muted
/// once it reached the thread, where a note made on the desktop points (its
/// `pointWords`) in muted under it, a field that adds one (`looks.note`), a
/// swipe that takes back an unsent one (`looks.note.remove`), and one Send
/// notes that sends every unsent note of the thread as one message
/// (`looks.notes.send`), shown only while some wait, their count in its
/// label. A refusal's words show in red under the field. The phone adds
/// notes on the look alone, no points. A list, so a note swipes; `header`
/// stands above the notes in it (the stage's caption where it has a column).
struct LookNotes<Header: View>: View {
    let client: EnvironmentClient
    let doc: ThreadLooks
    let look: Look
    @ViewBuilder var header: Header
    @State private var draft = ""
    @State private var failure: String?
    @State private var busy = false
    @FocusState private var focused: Bool

    var body: some View {
        let notes = LookRules.notesOn(doc, look.id)
        let unsent = LookRules.unsentNotes(doc)
        let block = client.operateBlock
        List {
            header
                .tcRow()
            ForEach(notes, id: \.id) { note in
                LookNoteRow(note: note)
                    .tcRow()
                    .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                        if note.sentAt == nil, block == nil {
                            Button { act { try await client.removeLookNote(doc.sessionId, noteId: note.id) } } label: {
                                Label("Remove", icon: .trash)
                            }
                            .tcSwipe(.destructive)
                        }
                    }
            }
            VStack(alignment: .leading, spacing: LooksLayout.captionGap) {
                HStack(spacing: Layout.rowGap) {
                    TextField("Add a note", text: $draft)
                        .textStep(.title)
                        .focused($focused)
                        .submitLabel(.done)
                        .onSubmit(add)
                        .padding(.vertical, ButtonMetrics.regularVertical)
                        .tcField(focused: focused, invalid: failure != nil)
                        .accessibilityIdentifier("look-note-field")
                    Button("Add", action: add)
                        .tcButton(.secondary)
                        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                }
                if let failure {
                    Text(failure)
                        .textStep(.meta, tint: Tint.destructiveText)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .disabled(block != nil)
            .padding(.vertical, Layout.rowVertical)
            .tcRow()
            if !unsent.isEmpty {
                Button(LookRules.sendNotesWords(unsent.count)) {
                    act { try await client.sendLookNotes(doc.sessionId) }
                }
                .tcButton(.primary, fill: true)
                .disabled(block != nil || busy)
                .padding(.vertical, Layout.rowVertical)
                .tcRow()
                .accessibilityIdentifier("look-notes-send")
            }
            if let block {
                Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                    .textStep(.meta)
                    .tcRow()
            }
        }
        .tcList()
        .animation(Motion.rowAppear, value: notes.map(\.id))
        .animation(Motion.crossFade, value: unsent.isEmpty)
    }

    private func add() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !busy else { return }
        act {
            try await client.noteLook(doc.sessionId, lookId: look.id, text: text)
            draft = ""
        }
    }

    private func act(_ body: @escaping () async throws -> Void) {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await body()
                failure = nil
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}

extension LookNotes where Header == EmptyView {
    init(client: EnvironmentClient, doc: ThreadLooks, look: Look) {
        self.init(client: client, doc: doc, look: look) { EmptyView() }
    }
}

/// One note: his words, "Sent" at the end of the first line once sent, and where a desktop note points under them.
private struct LookNoteRow: View {
    let note: LookNote

    var body: some View {
        let point = LookRules.pointWords(note)
        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            VStack(alignment: .leading, spacing: LooksLayout.lineGap) {
                Text(note.text)
                    .textStep(.title)
                    .fixedSize(horizontal: false, vertical: true)
                if !point.isEmpty {
                    Text(point)
                        .textStep(.meta)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if note.sentAt != nil {
                Text("Sent")
                    .textStep(.meta)
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .accessibilityElement(children: .combine)
    }
}

/// His notes on a look in a sheet, where the stage has no room for them beside the picture (a phone).
struct LookNotesSheet: View {
    let client: EnvironmentClient
    let sessionId: String
    let lookId: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let doc = client.looks[sessionId]?.doc
        NavigationStack {
            Group {
                if let doc, let look = doc.looks.first(where: { $0.id == lookId }) {
                    LookNotes(client: client, doc: doc, look: look) {
                        LookCaption(doc: doc, look: look, lines: 2)
                            .padding(.vertical, Layout.rowVertical)
                    }
                } else {
                    EmptyState("This look is gone")
                }
            }
            .navigationTitle("Notes")
            .tcTitle("Notes")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
                .highVisibility()
            }
        }
        .tcSheet(LookRules.notesSheetKind(isAccessibilitySize: typeSize.isAccessibilitySize))
    }
}
