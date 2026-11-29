import SwiftUI
import TempCodeClient
import TempCodeContract

/// Review Changes (docs/IOS-DESIGN.md "A file on the phone"): what an agent proposed, one row a change.
/// A document's row is the block's old words struck through and its new ones underlined; a sheet's the
/// cell, what it holds and what it would hold, under the agent's reason for the change set. Swipe to
/// accept or reject one; the bar decides them all. One decision at a time: while one runs, the swipes and
/// the bar are off. A row the host refuses stays, with the host's words.
struct ReviewSheet: View {
    @Environment(\.dismiss) private var dismiss
    let review: WorkReview
    let canDecide: Bool
    @State private var decided = 0
    /// Every change decided: the sheet closes.
    @State private var cleared = false
    /// Try Again's read is on its way.
    @State private var retrying = false

    /// The swipes and the bar take no press while a decision runs.
    private var decides: Bool { canDecide && !review.deciding }

    var body: some View {
        NavigationStack {
            List {
                if review.rows.isEmpty, review.failure == nil {
                    Text("Nothing waits")
                        .textStep(.meta)
                        .tcRow()
                }
                // A read again that failed over changes on screen: the host's words and Try Again above them, kept
                // until a read lands.
                if !review.rows.isEmpty, let failure = review.failure {
                    // The failed-read row of every Work place.
                    FailedRead(words: failure, retry: { await retry() }, identifier: "review-reread-failed")
                        .listRowSeparator(.hidden, edges: .top)
                }
                ForEach(review.groups) { group in
                    Section {
                        ForEach(group.rows) { row in
                            ReviewChangeRow(row: row)
                                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                    // A row only Reject takes (its words say so) has no Accept.
                                    if decides, row.accepts {
                                        Button("Accept", icon: .checkmark) { Task { await decide(row, accept: true) } }
                                            .tcSwipe()
                                    }
                                }
                                // No full swipe: a rejected change has no undo.
                                .swipeActions(edge: .leading, allowsFullSwipe: false) {
                                    if decides {
                                        Button("Reject", icon: .xmark) { Task { await decide(row, accept: false) } }
                                            .tcSwipe()
                                    }
                                }
                                // A table of changes: a hairline under each from the text edge, none under the last.
                                .tcRow(.ruled)
                                .rowAppearTransition()
                                .accessibilityIdentifier("review-change")
                        }
                    } header: {
                        // The agent's reason, once for the changes it made together.
                        if let heading = group.heading {
                            SectionHeader(heading)
                        }
                    }
                }
            }
            .tcList()
            .overlay {
                // A failed read with nothing to show: the host's words and Try Again, as the app's other reads.
                if review.rows.isEmpty, let failure = review.failure {
                    if retrying {
                        ProgressView()
                    } else {
                        EmptyState("Can’t Read the Changes", icon: .exclamationmarkTriangle, detail: failure) {
                            Button("Try Again") { Task { await retry() } }.tcButton(.secondary, size: .small)
                        }
                    }
                }
            }
            .animation(Motion.rowLeave, value: review.rows.map(\.id))
            .navigationTitle(review.rows.isEmpty ? "Review Changes" : review.words.capitalized(with: nil))
            .tcTitle(review.rows.isEmpty ? "Review Changes" : review.words.capitalized(with: nil))
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .tcBottomBar { if canDecide, !review.rows.isEmpty { bar } }
            .sensoryFeedback(.impact(weight: .light), trigger: decided)
            // The last change decided closes the sheet on success's tick: what waited is taken, and the page's row goes.
            .sensoryFeedback(.success, trigger: cleared)
        }
        .tcSheet(.document)
        .accessibilityIdentifier("review-sheet")
        #if DEBUG
        // The reader's set (`TC_TEST_ACTION=review-accept-all`): the bar's Accept All, four seconds after the list shows.
        .task {
            guard TestHooks.action == "review-accept-all" else { return }
            try? await Task.sleep(for: .seconds(4))
            await decideAll(accept: true)
        }
        #endif
    }

    private var bar: some View {
        HStack(spacing: 8) {
            // Quiet glass, its words destructive: it discards every pending edit.
            Button { Task { await decideAll(accept: false) } } label: {
                Text("Reject All").foregroundStyle(Tint.destructiveText)
            }
            .tcButton(.floating(.plain))
                .accessibilityIdentifier("review-reject-all")
            Spacer(minLength: 0)
            if review.deciding { ProgressView() }
            Button("Accept All") { Task { await decideAll(accept: true) } }
                .disabled(!review.acceptsAny)
                .tcButton(.floating(.primary))
                .accessibilityIdentifier("review-accept-all")
        }
        .disabled(!decides)
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, 8)
    }

    private func retry() async {
        retrying = true
        defer { retrying = false }
        await review.load()
    }

    /// The model holds the one guard: a press while a decision runs sends nothing and changes no state here.
    private func decide(_ row: TempCodeClient.ReviewRow, accept: Bool) async {
        if await review.decide(row, accept: accept) {
            decided += 1
            closeIfDone()
        }
    }

    private func decideAll(accept: Bool) async {
        let before = review.count
        _ = await review.decideAll(accept: accept)
        if review.count < before {
            decided += 1
            closeIfDone()
        }
    }

    /// Checked after the decision lands, never on the rows emptying alone: the list's own read can empty while the
    /// count of his decisions has not moved yet, which left an empty sheet saying "Nothing waits".
    private func closeIfDone() {
        guard review.rows.isEmpty, review.failure == nil else { return }
        cleared = true
        dismiss()
    }
}

/// One change: a document's block, or a sheet's cell with its address leading the row.
private struct ReviewChangeRow: View {
    let row: TempCodeClient.ReviewRow

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            switch row.kind {
            case .block(let old, let new):
                ChangeLines(old: old, new: new)
            case .cell(let address, let old, let new):
                // The cell in the label ink, so it reads apart from the reason that heads its group.
                Text(address).textStep(.meta, weight: .semibold, tint: Ink.foreground).monospacedDigit()
                ChangeLines(old: old, new: new)
            }
            if let refusal = row.refusal {
                // Refused by the host: the small failure mark, then its words in the destructive text ink.
                HStack(alignment: .firstTextBaseline, spacing: ButtonMetrics.glyphGap) {
                    Glyph(.exclamationmarkCircle, size: .small)
                        .foregroundStyle(Tint.destructive)
                        .accessibilityHidden(true)
                    Text(refusal).textStep(.meta, tint: Tint.destructiveText)
                }
            }
        }
        // Each change its own row: the row's padding either side of its rule, so two never run together.
        .padding(.vertical, Layout.pageRowVertical)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
