import SwiftUI
import TempCodeClient
import TempCodeContract

/// A Work thread's Results (the desktop's right panel section; the phone has
/// no panel, so it is a sheet from the thread's menu): what the thread and its
/// subagents changed that lasts, newest first, in two groups. "Can undo" rows
/// carry their way back ("Undo", or the pillar's own words); "Can't undo"
/// ones say what was written and where. An undone row stays, marked. On an iPad (`DeskDevice.pad`, fixed for the
/// launch) the sheet draws the list the desk's panel draws (Desk/PanelResults.swift): its own fresh model off the
/// desk, the panel's shared one in it.
struct ResultsSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.shellFrame) private var frame
    let client: EnvironmentClient
    let sessionId: String
    @State private var results: [WorkResult]?
    @State private var error: String?
    @State private var undoing: Set<String> = []
    /// A batch's Undo the host refused because it grew since it was drawn: its words, on its row until he presses again.
    @State private var refused: [String: String] = [:]
    @State private var actionWidth: CGFloat = 0
    /// An iPad's own model for this opening; nil on a phone and the Duo.
    @State private var own: ResultsModel?

    init(client: EnvironmentClient, sessionId: String) {
        self.client = client
        self.sessionId = sessionId
        _own = State(initialValue: DeskDevice.pad ? ResultsModel.fresh(client, sessionId: sessionId) : nil)
    }

    var body: some View {
        if DeskDevice.pad, let own {
            NavigationStack {
                ResultsList(model: frame.isDesk ? ResultsModel.shared(client, sessionId: sessionId) : own, style: .sheet)
                    .navigationTitle("Results")
                    .tcTitle("Results")
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                    }
            }
            .tcSheet(.document)
            .accessibilityIdentifier("results")
        } else {
            sheet
        }
    }

    /// The sheet as the phone has it.
    private var sheet: some View {
        NavigationStack {
            Group {
                if let results {
                    let canUndo = results.filter { $0.undo != nil && $0.undoneAt == nil }
                    let rest = results.filter { !($0.undo != nil && $0.undoneAt == nil) }
                    List {
                        if !canUndo.isEmpty {
                            Section { ForEach(canUndo, id: \.id) { row($0) } } header: { SectionHeader("Can undo") }
                        }
                        if !rest.isEmpty {
                            Section { ForEach(rest, id: \.id) { row($0) } } header: { SectionHeader("Can’t undo") }
                        }
                    }
                    .tcList()
                    .overlay {
                        if results.isEmpty {
                            EmptyState("Nothing Written Yet", icon: .arrowUturnBackward, detail: "What this thread changes on your files shows here.")
                        }
                    }
                } else if let error {
                    EmptyState("Can’t Read Results", icon: .exclamationmarkTriangle, detail: error)
                } else {
                    PageBones(label: "Loading results")
                }
            }
            .navigationTitle("Results")
            .tcTitle("Results")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
        .readsHost(client, rev: client.work.resultsRev, holds: results != nil) { await load() }
        .tcSheet(.document)
        .accessibilityIdentifier("results")
    }

    private func row(_ result: WorkResult) -> some View {
        ResultRow(result: result, refusal: refused[result.id], canUndo: client.work.may(.outboxUndo),
                  undoDisabled: undoing.contains(result.id), actionWidth: $actionWidth) {
            Task { await run(result) }
        }
    }

    private func load() async {
        do {
            results = try await client.work.results(sessionId: sessionId)
            error = nil
        } catch {
            if results == nil { self.error = ActionError.wrap(error).message }
        }
    }

    private func run(_ result: WorkResult) async {
        undoing.insert(result.id)
        refused[result.id] = nil
        defer { undoing.remove(result.id) }
        // Undo acts outward again: the link and the owner's check first, under the key frozen before it; what did not go
        // is said where a failure is.
        let key = PressGates.key(client.environment, revoked: client.work.keyRevoked)
        if let line = await PressGates.shared.pass(client, .outboxUndo, ref: result.id, rev: String(result.createdAt), reason: "Undo \(result.summary)") {
            return FleetToastCenter.shared.post(message: line)
        }
        do {
            let undone = try await client.work.undo(result, key: key)
            if let index = results?.firstIndex(where: { $0.id == undone.id }) { results?[index] = undone }
        } catch {
            let message = ActionError.wrap(error).message
            // A batch that grew since it was drawn: said on its row, and the row read again so he sees what it holds now.
            guard let line = ResultRules.onRow(message) else { return FleetToastCenter.shared.post(message: "Not undone: \(message)") }
            refused[result.id] = line
            await load()
        }
    }
}

/// The sheet and the desk put the title and time on one baseline, with room for an action on every row.
struct ResultRow: View {
    let result: WorkResult
    let refusal: String?
    let canUndo: Bool
    let undoDisabled: Bool
    @Binding var actionWidth: CGFloat
    let undo: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .footnote) private var actionSlot: CGFloat = 64

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: Layout.tagGap) {
                    words
                    action
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(alignment: .firstTextBaseline, spacing: Layout.pageRowGap) {
                    words
                    action
                        .fixedSize()
                        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { actionWidth = max(actionWidth, $0) }
                        .frame(minWidth: max(actionSlot, actionWidth), alignment: .trailing)
                }
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .tcRow(.ruled)
    }

    private var time: some View {
        Text(HeldTime.of(result.createdAt))
            .textStep(.stamp)
            .monospacedDigit()
            .fixedSize()
    }

    private var words: some View {
        let words = ResultRules.rowWords(result)
        return VStack(alignment: .leading, spacing: CardMetrics.branchGap) {
            HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                Text(words.title)
                    .textStep(.title)
                    .strikethrough(result.undoneAt != nil && !ResultRules.partlyUndone(result), color: Ink.muted)
                    .fixedSize(horizontal: false, vertical: true)
                if !typeSize.isAccessibilitySize {
                    Spacer(minLength: 0)
                    time
                }
            }
            if let destination = words.destination {
                Text(destination).textStep(.meta).fixedSize(horizontal: false, vertical: true)
            }
            if let account = result.account {
                Text(account).textStep(.meta).lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
            }
            if let note = words.note {
                Text(note).textStep(.meta).fixedSize(horizontal: false, vertical: true)
            }
            if typeSize.isAccessibilitySize { time }
            if let refusal {
                Text(refusal)
                    .textStep(.meta, tint: Tint.destructiveText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private var action: some View {
        if let word = ResultRules.undoneWord(result) {
            Text(word).textStep(.stamp)
        } else if let spec = result.undo, canUndo {
            Button(spec.label ?? "Undo", action: undo)
                .tcButton(.secondary, size: .small)
                .disabled(undoDisabled)
        } else if !typeSize.isAccessibilitySize {
            // Keep the time in the same column even when this row has no action.
            Color.clear.frame(width: .zero, height: .zero).accessibilityHidden(true)
        }
    }
}
