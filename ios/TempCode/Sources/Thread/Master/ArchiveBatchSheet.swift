import SwiftUI
import TempCodeClient
import TempCodeContract

/// Archive done… and Archive all…: what leaves and what stays, said once, and
/// the one button. `batch.archive` archives the children (the live ones
/// stopped first for all); the master stays and the rows leave through the
/// push. No clean-up switch (I R15): a batch archive never deletes anything —
/// a thread's worktrees, simulators and dev instances are removed only from
/// its Resources, by name. A confirm like the other two: the prose is the
/// title, Cancel in the bar, the sheet as tall as what it says.
struct ArchiveBatchSheet: View {
    let client: EnvironmentClient
    let master: SessionMeta
    let which: BoardActions.Which
    let count: Int
    /// Archive done: the member ids the board showed, for the count alone — none ride the wire. The host's own
    /// at-press eligibility decides what leaves (a thread no longer at rest stays, said as left). Nil for Archive all.
    var ids: [String]? = nil
    var onDone: () -> Void = {}
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var error: String?
    /// The host's eligibility as it answered at the sheet's open (`batch.done`, where the host offers it), merged
    /// with what the board showed: a row he restored on its own host counts without waiting for a board read. An
    /// older host keeps the list he saw.
    @State private var freshIds: [String]?
    /// The content's height, so the sheet is as tall as what it says (the fleet confirm's rule).
    @State private var contentHeight: CGFloat = 280
    /// The inline navigation bar and the drag indicator above the content.
    @ScaledMetric(relativeTo: .body) private var chrome: CGFloat = 60

    /// The count the sheet shows: the board's list plus the sheet's own fresh answer, which names only shelved rows
    /// the board has not caught up with (I R13-S4) — never an id the live list dropped.
    private var shown: [String]? {
        guard which == .done, ids != nil || freshIds != nil else { return nil }
        var merged: [String] = ids ?? []
        for id in freshIds ?? [] where !merged.contains(id) { merged.append(id) }
        return merged
    }

    var body: some View {
        let copy = BoardActions.archiveCopy(which, count: shown?.count ?? count)
        let block = client.operateBlock
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Text(copy.title)
                    .textStep(.screen)
                    .fixedSize(horizontal: false, vertical: true)
                Text(copy.body)
                    .textStep(.meta)
                    .fixedSize(horizontal: false, vertical: true)
                if let error {
                    Text(error)
                        .textStep(.meta, tint: Tint.destructiveText)
                } else if let block {
                    Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                        .textStep(.meta)
                }
                if busy {
                    ProgressView()
                        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight)
                        .padding(.top, 16)
                } else {
                    WideButton(copy.confirmLabel, prominent: true) { Task { await archive() } }
                        .disabled((shown?.count ?? count) == 0 || block != nil)
                        .padding(.top, 16)
                }
            }
            .padding(Layout.textEdge)
            .frame(maxWidth: .infinity, alignment: .top)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
        }
        .tcSheet(.confirm, fitted: contentHeight + chrome)
        .interactiveDismissDisabled(busy)
        .task {
            // Archive done asks the host at the open, where it offers batch.done: a hand archive is read at the
            // press, never trusted from the cache. A host without it keeps the list he saw.
            guard which == .done else { return }
            freshIds = try? await client.batchDone(master.id)
        }
    }

    private func archive() async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let result = try await client.archiveBatch(master.id, which: which)
            // What was not archived, and what left the batch with its outcome there unknown, stays on the sheet.
            if let said = BoardActions.archiveWords(result) {
                error = said
                if result.failed.isEmpty { onDone() }
            } else {
                onDone()
                dismiss()
            }
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}
