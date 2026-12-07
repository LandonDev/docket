import SwiftUI
import TempCodeClient
import TempCodeContract

/// What a thread's running command prints, followed as it comes (the
/// desktop's Activity console, docs/agents/background-work-and-watching.md):
/// the host's `session.taskLog` read from the offset its last answer gave,
/// every two seconds while the sheet is up, in mono on the console's ground.
/// It follows the tail while he is at the bottom and stops once he scrolls
/// up; a line arriving never animates. Under the title, the one fact of the
/// line that opened it ("last output 4m ago", amber "no output for 11m").
/// Read only: nothing here stops or steers the command.
struct TaskOutputSheet: View {
    let client: EnvironmentClient
    let sessionId: String
    let taskId: String
    /// What the busy line names ("Running the whole suite").
    let title: String
    @State private var tail = TaskTail()
    @State private var failure: String?
    @State private var follow = true
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 0) {
                Tick(every: MasterLayout.tick) { tick in
                    fact(now: Int(tick.timeIntervalSince1970 * 1000))
                }
                console
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .tcGround()
            .navigationTitle(title)
            .tcTitle(title)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .task(id: client.status.transport == .open) {
            guard client.status.transport == .open else { return }
            while !Task.isCancelled {
                do {
                    tail.take(try await client.taskLog(sessionId, taskId: taskId, from: tail.next, own: tail.own))
                    failure = nil
                } catch {
                    if Task.isCancelled { return }
                    // What was read stays; with none of it the page says why.
                    failure = ActionError.wrap(error).message
                }
                try? await Task.sleep(for: TaskOutputSheet.every)
            }
        }
        .accessibilityIdentifier("task-output")
    }

    /// How often the tail is asked for more.
    private static let every: Duration = .seconds(2)

    /// The line's one fact, from the thread's own busy words while they still name this item.
    @ViewBuilder
    private func fact(now: Int) -> some View {
        let busy = client.session(sessionId)?.busyWith
        if busy?.item == taskId, let fact = RunWords.lineFact(busy, now: now) {
            Text(fact.text.prefix(1).uppercased() + fact.text.dropFirst())
                .textStep(.meta, tint: fact.warn ? Tint.warningText : nil)
                .lineLimit(1)
                .padding(.horizontal, Layout.textEdge)
                .padding(.bottom, Layout.rowVertical)
        }
    }

    private var console: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if tail.text.isEmpty {
                        Text(empty)
                            .foregroundStyle(failure != nil && !tail.read ? Tint.destructiveText : Ink.muted)
                    } else {
                        Text(tail.text)
                            .transaction { $0.animation = nil }
                    }
                    Color.clear
                        .frame(height: MasterLayout.tailAnchor)
                        .id(TaskOutputSheet.end)
                }
                .font(.system(.caption2, design: .monospaced))
                .foregroundStyle(Ink.muted)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(MasterLayout.consolePadding)
            }
            .background(Surface.muted, in: RoundedRectangle.fieldCorner)
            .padding(.horizontal, Layout.textEdge)
            .padding(.bottom, Layout.textEdge)
            .onScrollGeometryChange(for: Bool.self) { geometry in
                geometry.contentOffset.y + geometry.containerSize.height >= geometry.contentSize.height - MasterLayout.consolePadding
            } action: { _, atBottom in
                follow = atBottom
            }
            .onChange(of: tail.text) {
                if follow { Motion.withoutAnimation { proxy.scrollTo(TaskOutputSheet.end, anchor: .bottom) } }
            }
        }
    }

    private static let end = "tail"

    /// With no text: why (a read that failed), that there is none yet, or that it is being read.
    private var empty: String {
        if !tail.read { return failure ?? "Reading the output…" }
        return "No output yet"
    }
}

/// A thread's running item whose output the busy line opens: the thread, the item and what the line calls it.
struct TaskOutputTarget: Identifiable, Hashable {
    let sessionId: String
    let taskId: String
    let title: String

    var id: String { "\(sessionId):\(taskId)" }

    /// What a thread's busy line opens: the item it names, when that is a command or a wait of the thread's own
    /// (the host lists it among its tasks). Nil for a line about agents or a landing, which has no output here.
    static func of(_ meta: SessionMeta) -> TaskOutputTarget? {
        guard let busy = meta.busyWith, let item = busy.item, meta.background?.tasks.contains(where: { $0.id == item }) == true else { return nil }
        let about = RunWords.lead(of: busy.line).about
        return TaskOutputTarget(sessionId: meta.id, taskId: item, title: about.isEmpty ? "Output" : about.prefix(1).uppercased() + about.dropFirst())
    }
}
