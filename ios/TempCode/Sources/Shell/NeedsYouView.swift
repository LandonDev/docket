import SwiftUI
import TempCodeClient
import TempCodeContract

/// Needs You (docs/IOS-DESIGN.md "Needs You"): the one list of what waits on him, over every computer, the jobs and
/// the repos alike, newest first. A row says the thread and what it needs; the press that answers it stands on the
/// row, a tap opens the thread where the question or the failure is, and a swipe clears it. Each row leaves when it is
/// met, here or on another device. GitHub's inbox is a page from the bar. The rows are `NeedsYouFeed`'s.
struct NeedsYouView: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @State private var answering: Answering?
    private var feed: NeedsYouFeed { .shared }

    /// The question a sheet answers.
    struct Answering: Identifiable {
        let row: NeedsList.Row
        let question: QuestionItem
        let client: EnvironmentClient
        var id: String { "\(row.id):\(question.request.requestId)" }
    }

    var body: some View {
        let rows = feed.rows
        let clients = model.registry.ordered
        List {
            ForEach(rows) { row in
                NeedRow(row: row, ask: feed.asks[row.id], client: model.registry.client(row.environmentId), open: { open(row) }, answer: { answering = $0 })
                    .modifier(NeedClears(row: row))
            }
            if let away = lastHeard(clients) {
                SectionNote(away)
                    .tcRow(.full)
            }
        }
        .tcList()
        .placeTop(nil, ids: rows.map(\.id))
        .animation(Motion.rowAppear, value: rows.map(\.id))
        .overlay {
            if rows.isEmpty {
                // A count with no row yet: the first questions are being read.
                if feed.count > 0 || clients.contains(where: { $0.status.transport == .connecting && $0.completeLists == 0 && $0.currentSessions.isEmpty }) {
                    ProgressView()
                } else {
                    EmptyState("Nothing needs you", icon: .checkmarkCircle)
                }
            }
        }
        .refreshable { await refresh(clients) }
        .navigationTitle("Needs You")
        .tcTitle("Needs You")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("GitHub", icon: .tcHostGithub) { navigator.open(.github) }
                    .accessibilityIdentifier("needs-github")
            }
        }
        .outboxUndoInset()
        .sheet(item: $answering) { NeedAnswerSheet(ask: $0) { open($0.row) } }
        .task { await model.registry.refreshMasters() }
        .listOnScreen("needs-you")
        .accessibilityIdentifier("needs-you")
        #if DEBUG
        // The proof's question sheet (`TC_TEST_OPEN=needs-answer`).
        .task(id: [feed.rows.count, feed.asks.count]) {
            guard TestHooks.open == "needs-answer", answering == nil else { return }
            for row in feed.rows {
                if case .question(let event, let seq, let ts)? = feed.asks[row.id], let client = model.registry.client(row.environmentId) {
                    guard TestHooks.once("needs-answer") else { return }
                    answering = Answering(row: row, question: QuestionItem(seq: seq, ts: ts, request: event, answers: nil, resolved: false), client: client)
                    return
                }
            }
        }
        #endif
    }

    /// Where the thing itself is: the thread at its card, the held act, the Outbox, a request's sheet.
    private func open(_ row: NeedsList.Row) {
        switch row.kind {
        case .request(let entry):
            OutboxRequestCenter.shared.open(environmentId: entry.environmentId, id: entry.request.id)
        case .held(let entries):
            if entries.count == 1 { navigator.open(OutboxPick.route(entries[0])) } else { navigator.open(.place(.outbox)) }
        case .limit: break
        default:
            guard let session = row.sessionId else { return }
            navigator.open(.thread(environmentId: row.environmentId, sessionId: session, seq: feed.asks[row.id]?.seq))
        }
    }

    /// The computers the list speaks of as last heard; nothing while all are in reach, or still making their first link.
    private func lastHeard(_ clients: [EnvironmentClient]) -> String? {
        let down = clients.filter { !$0.hostState.link.takesWork && $0.status.transport != .connecting }.map(\.environment.name)
        guard !down.isEmpty else { return nil }
        return "As last heard from \(InboxNotices.names(down))"
    }

    private func refresh(_ clients: [EnvironmentClient]) async {
        await model.registry.refreshMasters()
        for client in clients where client.work.isOn { await client.work.refreshOutbox() }
        feed.read()
    }
}

/// Clear, by a swipe and in the row's menu; a row only an answer ends has neither.
private struct NeedClears: ViewModifier {
    let row: NeedsList.Row

    func body(content: Content) -> some View {
        if NeedsList.clears(row) {
            let block = NeedsYouFeed.shared.clearBlock(row)
            content
                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                    Button { NeedsYouFeed.shared.clear(row) } label: { Label("Clear", icon: .checkmark) }
                        .tcSwipe()
                        .disabled(block != nil)
                }
                .contextMenu {
                    if let block { Text(block.text(now: Date().timeIntervalSince1970 * 1000)) }
                    Button { NeedsYouFeed.shared.clear(row) } label: { Label("Clear", icon: .checkmark) }
                        .disabled(block != nil)
                }
        } else {
            content
        }
    }
}

/// One thing that needs him: its mark, the thread's name with how long it has waited, what it needs, where it is, and
/// under them the press that answers it.
private struct NeedRow: View {
    let row: NeedsList.Row
    let ask: NeedAsk?
    let client: EnvironmentClient?
    let open: () -> Void
    let answer: (NeedsYouView.Answering) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var mark = Layout.glyphWidth

    var body: some View {
        if case .limit(let line) = row.kind {
            NeedLimitRow(line: line)
        } else {
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                lead.frame(width: mark)
                VStack(alignment: .leading, spacing: Layout.rowVertical) {
                    Button(action: open) { words }
                        .buttonStyle(.pressable)
                        .accessibilityIdentifier("need-\(row.sessionId ?? row.id)")
                    NeedActs(row: row, ask: ask, client: client, open: open, answer: answer)
                }
            }
            .padding(.vertical, Layout.pageRowVertical)
            .tcRow()
            .accessibilityElement(children: .contain)
        }
    }

    @ViewBuilder private var lead: some View {
        switch row.kind {
        case .held(let entries) where !row.failed:
            Glyph(WorkGlyph.icon(entries[0].item.kind)).foregroundStyle(.secondary)
        case .request:
            Glyph(.checklist).foregroundStyle(.secondary)
        default:
            StatusDot(status: row.failed ? .error : row.kind == .stopped ? .stopped : .waiting)
        }
    }

    private var words: some View {
        let large = typeSize.isAccessibilitySize
        let said = NeedsList.words(row, ask: ask)
        return VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                Text(row.title)
                    .textStep(.title, weight: .medium)
                    .lineLimit(large ? nil : 2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if !large { AgoText(row.at) }
            }
            if !said.isEmpty {
                Text(said)
                    .textStep(.meta, tint: row.failed ? Tint.destructiveText : Ink.foreground)
                    .lineLimit(large ? nil : 3)
            }
            if let exactly = ask?.exactly, exactly != said {
                Text(exactly)
                    .transcriptType(TranscriptType.rowCode)
                    .foregroundStyle(.secondary)
                    .lineLimit(large ? nil : NeedAsk.lines)
            }
            if let place {
                Text(place)
                    .textStep(.stamp)
                    .lineLimit(large ? nil : 1)
            }
            if large { AgoText(row.at) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .multilineTextAlignment(.leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// Whose it is, when the title does not say: the thread behind a held act or a master's item, else the workspace.
    private var place: String? {
        let thread = row.sessionId.flatMap { client?.session($0) }
        let space = thread.flatMap(workspace)
        switch row.kind {
        case .held, .request, .item: return thread.map { NeedPlace.words($0.title.isEmpty ? "Untitled" : $0.title, in: space) }
        case .far(let master): return master
        default:
            // An agent's own row names the thread it works for.
            if let parent = thread?.parentId.flatMap({ client?.session($0) }) { return NeedPlace.words(parent.title, in: space) }
            return space
        }
    }

    private func workspace(_ thread: SessionMeta) -> String? {
        let id = thread.workspaceId ?? client?.projects.first { $0.id == thread.projectId }?.workspaceId
        return client?.workspaces.first { $0.id == id }?.name
    }
}

private enum NeedPlace {
    static func words(_ thread: String, in space: String?) -> String {
        space.map { "\(thread) in \($0)" } ?? thread
    }
}

/// The press that answers a row, where it can be answered whole from here. What needs reading first has none: a tap
/// opens it.
private struct NeedActs: View {
    let row: NeedsList.Row
    let ask: NeedAsk?
    let client: EnvironmentClient?
    let open: () -> Void
    let answer: (NeedsYouView.Answering) -> Void
    @State private var busy: String?
    @State private var failure: String?
    @State private var pressed = 0
    /// The request decided from here: its buttons stay off until the thread moves on, held by this phone or not.
    @State private var decided: String?

    var body: some View {
        if let client {
            VStack(alignment: .leading, spacing: Layout.rowVertical) {
                acts(client)
                if let line = failure {
                    Text(line)
                        .textStep(.meta, tint: Tint.destructiveText)
                        .transition(.opacity)
                }
            }
            .animation(Motion.crossFade, value: failure)
            .sensoryFeedback(.impact(weight: .light), trigger: pressed)
        }
    }

    @ViewBuilder private func acts(_ client: EnvironmentClient) -> some View {
        switch row.kind {
        case .asks:
            switch ask {
            case .approval(let event, _, _)?: approval(event, client)
            case .question(let event, let seq, let ts)?:
                TCButtonRow {
                    act("Answer", kind: .primary, off: client.operateBlock != nil) {
                        answer(.init(row: row, question: QuestionItem(seq: seq, ts: ts, request: event, answers: nil, resolved: false), client: client))
                    }
                }
            case nil: EmptyView()
            }
        case .stopped:
            TCButtonRow {
                act("Resume", kind: .secondary, off: client.operateBlock != nil) { run("Resume") { try await client.resume(row.sessionId ?? "") } }
            }
        case .step(let step):
            TCButtonRow {
                act("Run again", kind: .secondary, off: client.operateBlock != nil) {
                    run("Run again") {
                        switch await client.runStepAgain(masterId: row.sessionId ?? "", step: step) {
                        case .refused(let words)?: failure = words
                        case .unconfirmed?: failure = OrderReceipts.unconfirmedLine
                        case .taken?, nil: break
                        }
                    }
                }
            }
        case .held(let entries):
            if entries.count == 1, let entry = entries.first, !OutboxModel.sendsFromDetailOnly(entry.item.kind), entry.item.state == .held || entry.item.state == .failed, client.work.may(.outboxSend) {
                TCButtonRow {
                    act(OutboxModel.pressWord(entry.item, fallback: "Send"), kind: .secondary, off: client.status.transport != .open) {
                        run("Send") { failure = await OutboxPresses.shared.send(entry, quiet: true) }
                    }
                }
            }
        default: EmptyView()
        }
    }

    @ViewBuilder private func approval(_ event: ApprovalRequestEvent, _ client: EnvironmentClient) -> some View {
        let off = client.approveBlock != nil || decided == event.requestId || client.thread(row.sessionId ?? "")?.overlays.decisions[event.requestId] != nil
        TCButtonRow {
            if ask?.decidesInRow == true {
                let allow = CardDecision.allow(event.choices), deny = CardDecision.deny(event.choices)
                act(allow.title, kind: .primary, off: off) { decide(true, event, client) }
                    .accessibilityHint(allow.hint)
                act(deny.title, kind: .secondary, off: off) { decide(false, event, client) }
                    .accessibilityHint(deny.hint)
            } else {
                act("Review", kind: .secondary, off: false, open)
            }
        }
    }

    private func act(_ title: String, kind: TCButtonKind, off: Bool, _ press: @escaping () -> Void) -> some View {
        Button(action: press) {
            if busy == title { ProgressView() } else { Text(title) }
        }
        .tcButton(kind, size: .small)
        .disabled(off || busy != nil)
    }

    private func decide(_ allow: Bool, _ event: ApprovalRequestEvent, _ client: EnvironmentClient) {
        let title = allow ? CardDecision.allow(event.choices).title : CardDecision.deny(event.choices).title
        run(title) {
            do {
                try await client.approve(row.sessionId ?? "", requestId: event.requestId, allow: allow, choices: event.choices)
                decided = event.requestId
            } catch {
                failure = CardDecision.refusalLine(allow: allow, reason: ActionError.wrap(error).message, choices: event.choices)
            }
        }
    }

    private func run(_ title: String, _ body: @escaping () async throws -> Void) {
        guard busy == nil else { return }
        busy = title
        failure = nil
        pressed += 1
        Task {
            do { try await body() } catch { failure = ActionError.wrap(error).message }
            busy = nil
        }
    }
}

/// A usage limit that stopped threads, with its Resume: the row Home's strip and a master's board draw.
private struct NeedLimitRow: View {
    let line: LimitStrip.Line
    @Environment(AppModel.self) private var model
    @State private var busy = false

    var body: some View {
        let targets = LimitStops.read(model.registry.ordered).targets
        let presses = LimitStrip.Press.allCases.compactMap { press -> LimitRowPress? in
            let moved = reach(line.ids(for: press).compactMap { targets[$0] })
            guard !moved.targets.isEmpty else { return nil }
            return LimitRowPress(id: press, label: LimitStrip.pressLabel(press, count: moved.targets.count, total: line.ids.count), off: moved.off)
        }
        LimitRowLabel(title: line.title, detail: line.detail, quiet: presses.isEmpty, presses: presses, busy: busy) { press in
            guard !busy else { return }
            busy = true
            let moved = reach(line.ids(for: press).compactMap { targets[$0] }).targets
            Task {
                await LimitPresses.run(press, moved, home: nil, registry: model.registry)
                busy = false
            }
        }
        .padding(.vertical, Layout.pageRowVertical)
        .tcRow()
        .accessibilityIdentifier("need-limit")
    }

    /// The threads whose computer takes the press now; with none, all of them, drawn off.
    private func reach(_ moved: [LimitStrip.Target]) -> (targets: [LimitStrip.Target], off: Bool) {
        let able = moved.filter { model.registry.client($0.environmentId ?? "")?.operateBlock == nil }
        return able.isEmpty ? (moved, true) : (able, false)
    }
}

/// A question answered over the list: the thread's own card, and the way to the thread for one that wants reading
/// first. It goes once the answer is taken, or once the question is met elsewhere.
private struct NeedAnswerSheet: View {
    let ask: NeedsYouView.Answering
    let open: (NeedsYouView.Answering) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                QuestionCard(question: ask.question, client: ask.client, sessionId: session)
                    .padding(Layout.textEdge)
            }
            .scrollBounceBehavior(.basedOnSize)
            .tcGround()
            .tcTitle(ask.row.title)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button("Open") {
                        dismiss()
                        open(ask)
                    }
                    .accessibilityHint("Opens the thread")
                }
            }
        }
        .tcSheet(.form)
        .onChange(of: met) { if met { dismiss() } }
        // Held while the sheet is up: the card reads this phone's answer from the thread, and its refusal.
        .task { await ask.client.openThread(session) }
        .onDisappear { ask.client.closeThread(session) }
    }

    private var session: String { ask.row.sessionId ?? "" }

    private var met: Bool {
        if ask.client.thread(session)?.overlays.answers[ask.question.request.requestId] != nil { return true }
        guard case .question(let event, _, _)? = NeedsYouFeed.shared.asks[ask.row.id] else { return true }
        return event.requestId != ask.question.request.requestId
    }
}
