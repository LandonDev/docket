import SwiftUI
import TempCodeClient
import TempCodeContract

/// What a thread's running command prints, followed as it comes (the
/// desktop's Activity console, docs/agents/background-work-and-watching.md):
/// the host's `session.taskLog` read from the offset its last answer gave,
/// every two seconds while the sheet is up, in mono on the console's ground.
/// It follows the tail while he is at the bottom and stops once he scrolls
/// up; a line arriving never animates. Under the title, while the host does
/// not answer, a quiet line that says so over the text it has; else the line's
/// amber when it warns of this item ("gate.log, no output for 11m", or the
/// amber alone over "build.out, written 3:00 PM" when its time is another
/// source's); else the log it read and when that file was last written
/// ("gate.log, written 3:40 PM"), or the line's own fact ("last output 4m ago"). Read only: nothing here stops or steers the command.
struct TaskOutputSheet: View {
    let client: EnvironmentClient
    let sessionId: String
    let taskId: String
    /// What the busy line names ("Running the whole suite").
    let title: String
    @State private var tail = TaskTail()
    /// The last read got no answer (the link dropped while it was out): the host is not heard.
    @State private var unanswered = false
    /// The words of the last read the host refused; nil once one is answered.
    @State private var refusal: String?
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
                    unanswered = false
                    refusal = nil
                    // The source changed: its read from the start goes at once, the old text on screen until then.
                    if !tail.read { continue }
                } catch {
                    if Task.isCancelled { return }
                    // What was read stays, and the page says why no more comes: no answer, or the host's refusal.
                    switch ActionError.wrap(error) {
                    case .blocked: unanswered = true
                    case .refused(let message, _): refusal = message
                    }
                }
                try? await Task.sleep(for: TaskOutputSheet.every)
            }
        }
        .accessibilityIdentifier("task-output")
    }

    /// How often the tail is asked for more.
    private static let every: Duration = .seconds(2)

    /// The host is heard: its link is up and the last read got an answer.
    private var heard: Bool { client.status.transport == .open && !unanswered }

    /// The facts under the title (`TaskTail.sheetLines`): the host's state while it does not answer; the busy line's
    /// amber while it warns of this item, with the log's name where its time is of that log, else over the log's own
    /// line; the named log read and its last write; else the busy line's own fact.
    @ViewBuilder
    private func fact(now: Int) -> some View {
        let busy = client.session(sessionId)?.busyWith
        let ours = busy?.item == taskId
        let held = !tail.text.isEmpty
        let lines = TaskTail.sheetLines(
            host: held ? TaskTail.hostLine(heard: heard, refusal: refusal, host: client.environment.name) : nil,
            name: held ? tail.name : nil,
            source: held ? tail.sourceLine(now: now) : nil,
            fact: ours ? RunWords.lineFact(busy, now: now, heard: heard).map { (text: $0.text, warn: $0.warn) } : nil,
            from: ours ? busy?.lastFrom : nil,
            watches: ours ? busy?.watches : nil
        )
        ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
            Text(line.text)
                .textStep(.meta, tint: line.warn ? Tint.warningText : nil)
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
                        // The same host state as a console with text: an outage or a refusal is never "No output yet".
                        Text(tail.emptyWords(heard: heard, refusal: refusal, host: client.environment.name))
                            .foregroundStyle(heard && refusal != nil ? Tint.destructiveText : Ink.muted)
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
