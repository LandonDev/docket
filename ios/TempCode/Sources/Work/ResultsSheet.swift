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
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The trailing action's room, so the times above it line up row to row.
    @ScaledMetric(relativeTo: .footnote) private var actionSlot: CGFloat = 64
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
                    ProgressView()
                }
            }
            .navigationTitle("Results")
            .tcTitle("Results")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
        .task(id: client.work.resultsRev) { await load() }
        .tcSheet(.document)
        .accessibilityIdentifier("results")
    }

    /// The time is a trailing tabular stamp on the title's first line, so every row's time sits at one edge, Undo in its
    /// own slot after it; at accessibility sizes the time goes under the detail.
    private func row(_ result: WorkResult) -> some View {
        let large = typeSize.isAccessibilitySize
        let time = Text(HeldTime.of(result.createdAt)).textStep(.stamp).monospacedDigit()
        return HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(result.summary)
                        .textStep(.title)
                        .strikethrough(result.undoneAt != nil, color: Ink.muted)
                        .fixedSize(horizontal: false, vertical: true)
                    if !large {
                        Spacer(minLength: 0)
                        time.fixedSize()
                    }
                }
                if let account = result.account { Text(account).textStep(.meta).lineLimit(large ? 3 : 1) }
                if large { time }
            }
            if result.undoneAt != nil {
                Text("Undone").textStep(.stamp)
                    .frame(minWidth: actionSlot, alignment: .trailing)
            } else if let undo = result.undo, client.work.may(.outboxUndo) {
                Button(undo.label ?? "Undo") { Task { await run(result) } }
                    .tcButton(.secondary, size: .small)
                    .disabled(undoing.contains(result.id))
                    .frame(minWidth: actionSlot, alignment: .trailing)
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .tcRow(.ruled)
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
            FleetToastCenter.shared.post(message: "Not undone: \(ActionError.wrap(error).message)")
        }
    }
}
