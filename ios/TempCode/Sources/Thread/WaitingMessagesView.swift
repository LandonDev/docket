import SwiftUI
import TempCodeClient
import TempCodeContract

/// His messages that wait for the thread's next turns, one line over the composer: how many, the next one's words, and
/// the sheet that holds them. Gone with none waiting. It reads the list itself, so a queue's push runs neither the dock
/// nor the composer.
struct WaitingLine: View {
    let client: EnvironmentClient
    let sessionId: String
    @State private var open = false

    var body: some View {
        let session = client.session(sessionId)
        let items = QueueRules.shown(client.waiting.items(sessionId), status: session?.status)
        // A stack, not a Group: a Group with nothing in it is no view, and the read that fills it never ran.
        VStack(spacing: 0) {
            if let next = items.first {
                HStack(spacing: TranscriptMetrics.wordGap) {
                    Glyph(ComposerButton.icon(.queue), size: .small)
                        .foregroundStyle(Ink.muted)
                    Text("\(items.count) queued")
                        .monospacedDigit()
                        .foregroundStyle(Ink.foreground)
                        .layoutPriority(1)
                    Text(next.text)
                        .foregroundStyle(Ink.muted)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    StripButton("Open", icon: .chevronUp) { open = true }
                }
                .transcriptType(TranscriptType.detail)
                .frame(minHeight: ComposerMetrics.slot)
                .padding(.horizontal, ComposerBar.edge)
                .padding(.top, BottomDock.edgePadding)
                .background { DockGround() }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("thread-queue")
            }
        }
        .frame(maxWidth: .infinity)
        .task(id: client.status.transport == .open) {
            guard client.status.transport == .open else { return }
            await client.loadQueue(sessionId)
        }
        .sheet(isPresented: $open) { WaitingSheet(client: client, sessionId: sessionId) }
        // The last one went or was removed: nothing is left to show.
        .onChange(of: items.isEmpty) { _, none in if none { open = false } }
        #if DEBUG
        .onChange(of: items.isEmpty, initial: true) { _, none in if !none, TestHooks.open == "queue", TestHooks.once("queue-open") { open = true } }
        #endif
    }
}

/// The waiting messages in the order they go: a tap edits one, a drag moves it, Send now puts it into the running turn,
/// a swipe removes it.
private struct WaitingSheet: View {
    let client: EnvironmentClient
    let sessionId: String
    @Environment(\.dismiss) private var dismiss
    @State private var editing: String?

    var body: some View {
        let session = client.session(sessionId)
        let all = client.waiting.items(sessionId)
        let items = QueueRules.shown(all, status: session?.status)
        let held = QueueRules.held(all, status: session?.status)
        let acts = client.operateBlock == nil
        NavigationStack {
            List {
                ForEach(items, id: \.id) { item in
                    row(item, sends: acts && !held.contains(item.id), acts: acts)
                }
                .onMove(perform: acts ? { from, to in move(items, all: all, from: from, to: to) } : nil)
            }
            .tcList()
            .navigationTitle("Queued")
            .tcTitle("Queued")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .navigationDestination(item: $editing) { id in
                WaitingEdit(client: client, sessionId: sessionId, messageId: id, text: all.first { $0.id == id }?.text ?? "")
            }
        }
        .tcSheet(.document)
        .accessibilityIdentifier("queue-sheet")
    }

    private func row(_ item: QueuedMessage, sends: Bool, acts: Bool) -> some View {
        HStack(spacing: Layout.rowGap) {
            Button { editing = item.id } label: {
                VStack(alignment: .leading, spacing: CardMetrics.branchGap) {
                    Text(item.text)
                        .textStep(.title)
                        .lineLimit(3)
                        .multilineTextAlignment(.leading)
                    if let carries = QueueRules.carries(item, model: { ModelName.short($0) }) {
                        Text(carries).textStep(.meta)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, Layout.rowVertical)
                .frame(minHeight: Layout.rowHeight)
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .disabled(!acts)
            .accessibilityHint("Edits the message")
            if sends {
                Button { act { try await client.sendNow(item.id, in: sessionId) } } label: {
                    Glyph(.arrowUp)
                        .foregroundStyle(Ink.muted)
                        .frame(width: Layout.hitTarget, height: Layout.hitTarget, alignment: .trailing)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.pressableStatic)
                .accessibilityLabel("Send now")
            }
        }
        .tcRow(.ruled)
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            if acts { remove(item) }
        }
        .contextMenu {
            if sends { Button("Send now", icon: .arrowUp) { act { try await client.sendNow(item.id, in: sessionId) } } }
            if acts { remove(item) }
        }
    }

    private func remove(_ item: QueuedMessage) -> some View {
        Button("Remove", icon: .xmark, role: .destructive) { act { try await client.removeQueued(item.id, in: sessionId) } }
    }

    private func move(_ items: [QueuedMessage], all: [QueuedMessage], from: IndexSet, to: Int) {
        var ids = items.map(\.id)
        ids.move(fromOffsets: from, toOffset: to)
        let order = QueueRules.order(all, shown: ids)
        act { try await client.orderQueue(order, in: sessionId) }
    }

    private func act(_ body: @escaping () async throws -> Void) {
        Task {
            do {
                try await body()
            } catch {
                FleetToastCenter.shared.post(message: ActionError.wrap(error).message)
            }
        }
    }
}

/// One waiting message's words, saved by Save alone; Back leaves them as they were.
private struct WaitingEdit: View {
    let client: EnvironmentClient
    let sessionId: String
    let messageId: String
    @State var text: String
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool
    @State private var saving = false

    var body: some View {
        TextEditor(text: $text)
            .font(.body)
            .scrollContentBackground(.hidden)
            .focused($focused)
            .onAppear { focused = true }
            // TextEditor's own text inset keeps the page's edge.
            .padding(.horizontal, Layout.textEdge - PanelMetrics.editorTextInset)
            .tcGround()
            .navigationTitle("Edit Message")
            .tcTitle("Edit Message")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save)
                        .disabled(saving || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .accessibilityLabel("Message")
    }

    private func save() {
        saving = true
        Task {
            defer { saving = false }
            do {
                try await client.editQueued(messageId, text: text.trimmingCharacters(in: .whitespacesAndNewlines), in: sessionId)
                dismiss()
            } catch {
                FleetToastCenter.shared.post(message: ActionError.wrap(error).message)
            }
        }
    }
}
