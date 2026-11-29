import SwiftUI
import TempCodeClient

// The panel's Changes (docs/IOS-DESIGN.md "iPad", "The panel"): the files this thread edited, from the rows the
// client already holds (`ThreadChanges.files(in:root:)`), each with its counts summed over its edits as the board
// sums them. Read when the section is shown and at each turn's end (`PanelWatch`), never per streamed row, and
// kept in the thread's slot. A row's tap opens the file's diff by the thread screen's one action
// (`\.panelOpenEdit`, `ThreadScreen.openEdit(seq:)`).

extension EnvironmentValues {
    /// Opens the diff of the file the edit at `seq` changed: the thread screen's `openEdit(seq:)`. Nil where no
    /// screen can open one, and the rows are then plain text.
    @Entry var panelOpenEdit: ((Int) -> Void)? = nil
}

struct PanelChanges: View {
    let client: EnvironmentClient
    let rootSessionId: String
    let slot: PanelSlot
    /// Reads the root's files into the slot as it shows; false for a pushed diff's own list, filled by its page.
    var reads = true
    @Environment(\.panelOpenEdit) private var openEdit
    /// Beside: the file whose diff is pushed over the thread, its row chosen (`\.panelChosenFile`); nil elsewhere.
    @Environment(\.panelChosenFile) private var chosenFile

    var body: some View {
        let _ = PerfCounters.bump(.panelSectionBody)
        let files = slot.changes
        // The kit's list on the column's ground (the panel's: the sidebar's), each file a row from the text edge.
        List {
            ForEach(files) { file in
                ChangeFileRow(file: file, chosen: file.path == chosenFile, open: openEdit.map { open in { open(file.seq) } })
            }
        }
        .tcList()
        .scrollBounceBehavior(.basedOnSize)
        // ↑, ↓ and Return with a keyboard (Desk/ListKeys.swift): Return opens the file's diff as its tap does.
        .listKeys(files.map(\.id)) { id in if let file = files.first(where: { $0.id == id }) { openEdit?(file.seq) } }
        // Shown: read again now, so a turn that ended while another section showed is counted.
        .onAppear {
            guard reads else { return }
            let now = ThreadChanges.files(in: client.thread(rootSessionId)?.value.fold ?? ThreadState().fold, root: client.session(rootSessionId)?.cwd)
            if slot.changes != now { slot.changes = now }
        }
    }
}

/// One file: its name, its folder small after it, its counts at the trailing edge, on one line as the board's
/// edit rows read; a kit row (`tcRow`) with the kit's press.
private struct ChangeFileRow: View {
    let file: ThreadChanges.File
    /// The file whose diff the thread's column shows (a pushed diff), as an agent's row is chosen beside its detail.
    var chosen = false
    let open: (() -> Void)?

    var body: some View {
        Button { open?() } label: {
            HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                Text(file.name)
                    .textStep(.title, weight: .medium)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .layoutPriority(1)
                if !file.folder.isEmpty {
                    // Smaller and quieter than the name, as the board's edit rows draw a file's folder.
                    Text(file.folder)
                        .textStep(.meta, tint: Ink.faint)
                        .lineLimit(1)
                        .truncationMode(.head)
                }
                Spacer(minLength: Layout.rowGap)
                ChangeStat(adds: file.additions, dels: file.deletions)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone.
        .deskRow(file.id, selected: chosen)
        .accessibilityAddTraits(chosen ? .isSelected : [])
        .disabled(open == nil)
        .accessibilityLabel("\(file.name), \(file.folder.isEmpty ? "" : "in \(file.folder), ")\(file.additions) added, \(file.deletions) removed")
        .accessibilityHint("Opens the diff")
        // The kit draws a chosen row (on the panel's sidebar ground); the press style leaves `selected` to it.
        // `.selected(false)` is `.plain`.
        .tcRow(.selected(chosen))
    }
}
