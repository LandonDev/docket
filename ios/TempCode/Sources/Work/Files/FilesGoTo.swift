import SwiftUI
import TempCodeClient
import TempCodeContract

/// Go to (⌘P, the desktop's): a field, and the names each job's host has seen that hold every word, recents
/// first (`work.files.names`, twenty a job from its table, never a walk). The next keystroke cancels the asks
/// still out, rows answering older words are neither drawn nor opened, and only the newest lookup, typed or Try
/// Again's, publishes (`FilesGoToRules.Lookups`). A folder pushes its list, a file opens; the sheet goes either way.
struct FilesGoTo: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    let jobs: [FilesRoot.Job]
    @State private var text = ""
    @State private var rows: [FilesFound.Row] = []
    /// The jobs whose host could not look up the names, by name.
    @State private var failed: [String] = []
    /// The words `rows` and `failed` answer.
    @State private var answered: String?
    @State private var asking = true
    @State private var lookups = FilesGoToRules.Lookups()
    @FocusState private var focused: Bool

    var body: some View {
        let current = FilesGoToRules.current(answered: answered, text: text)
        let rows = current ? self.rows : []
        let failed = current ? self.failed : []
        NavigationStack {
            List {
                // A host that could not look is said beside what the others found, with Try Again.
                if let note = FilesFound.notSearched(failed) {
                    FailedRead(words: note, retry: { await ask() }, identifier: "files-go-to-failed")
                        .listRowSeparator(.hidden)
                }
                ForEach(rows) { row in
                    Button { open(row) } label: {
                        FilesRowLabel(icon: FilesGlyph.of(row.entry.kind), tint: FilesGlyph.tint(row.entry.kind), title: ReaderVerbs.title(row.entry.name), fact: row.entry.where?.name ?? "", sector: jobs.count > 1 ? row.job.sector : nil)
                    }
                    .buttonStyle(.pressable)
                    .tcRow()
                    .accessibilityIdentifier("files-go-to-row")
                }
            }
            .tcList()
            .overlay {
                if rows.isEmpty, failed.isEmpty, asking || !current {
                    // The names on their way: the rows laid out from a sample, drawn as bones.
                    Bones(inset: Layout.textEdge) {
                        ForEach(0..<5, id: \.self) { _ in FilesRowLabel.sample }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                } else if let empty = FilesGoToRules.empty(text: text, rows: rows.count, failed: failed, asking: asking || !current) {
                    EmptyState(empty, icon: .arrowForwardCircle)
                }
            }
            .navigationTitle("Go To")
            .tcTitle("Go To")
            .searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: "File or folder name")
            .searchFocused($focused)
            .onSubmit(of: .search) { if let first = rows.first { open(first) } }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
        // The system's own detents and sizing, as before; the sheet's look alone.
        .filesSheetLook()
        .onAppear { focused = true }
        .task(id: text) { await ask() }
        .accessibilityIdentifier("files-go-to-sheet")
    }

    private func ask() async {
        let lookup = lookups.start()
        asking = true
        let words = FilesGoToRules.query(text)
        if !words.isEmpty { try? await Task.sleep(for: .milliseconds(150)) }
        guard !Task.isCancelled else { return }
        var answers: [(job: FilesRoot.Job, entries: [FileEntry]?)] = []
        await withTaskGroup(of: (FilesRoot.Job, [FileEntry]?).self) { group in
            for job in jobs {
                guard let files = model.registry.client(job.environmentId)?.work.files else { continue }
                group.addTask { (job, try? await files.names(job.workspaceId, words)) }
            }
            for await (job, entries) in group {
                answers.append((job: job, entries: entries))
            }
        }
        guard !Task.isCancelled, lookups.publishes(lookup) else { return }
        // Each host ranks its own; across jobs the order of the jobs holds; a host that failed is named, never empty.
        (rows, failed) = FilesGoToRules.merge(answers, order: jobs)
        answered = words
        asking = false
    }

    private func open(_ row: FilesFound.Row) {
        guard let client = model.registry.client(row.job.environmentId) else { return }
        let places = client.work.files.places[row.job.workspaceId]?.value ?? []
        let home = FilesRules.homeId(of: row.entry, places: places) ?? FilesRules.workspaceFolder(places)?.id ?? ""
        dismiss()
        if let folder = row.entry.folder {
            navigator.open(.folder(environmentId: client.environment.id, workspaceId: row.job.workspaceId, placeId: home, at: folder, title: row.entry.name))
        } else if row.entry.ref != nil {
            navigator.open(.filesFile(environmentId: client.environment.id, workspaceId: row.job.workspaceId, placeId: home, entry: row.entry))
        }
    }
}
