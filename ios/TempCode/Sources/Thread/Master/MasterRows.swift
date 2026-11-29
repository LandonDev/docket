import SwiftUI
import TempCodeClient
import TempCodeContract

/// One child of the batch on the board: the status mark in the mark column,
/// the type glyph, the title with its type word and the task tally, then the
/// activity line with the model mark at its right, then the thread's live
/// subagents one line each (the whole tree, `MasterBoard.rowAgentLines`),
/// then the body its type
/// carries (an implementation's tasks, a research or orchestration thread's
/// one summary line). A plan and the build it started are one row under the
/// plan's title. A child on another host names its host in the model mark
/// and reads "Out of reach on <host>" while that host is away. The row drills
/// into the child's own thread screen; its context menu (the kit's, local
/// rows only) adds Start now and Remove from queue for a queued child, Pause
/// and Stop for a working one, Resume for a paused or stopped one.
struct MasterRowView: View {
    let row: MasterBoard.Row
    /// The row's own host's client; nil for a remote row whose host is not paired.
    let client: EnvironmentClient?
    let landed: Bool
    let hostName: String?
    /// The thread's live subagents; nil with none.
    let agents: MasterBoard.RowAgents?
    @Binding var tasksOpen: [String: Bool]
    let fleetSize: Int
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let meta = row.meta
        let child = client?.threads[row.sessionId]
        let items = child?.fold.items ?? []
        let live = Fleet.isLive(row.status)
        let line = Fleet.line(status: row.status, items: items, compacting: child?.fold.board.compacting ?? false, activity: meta?.activity, statusDetail: meta?.statusDetail)
        let what = MasterBoard.remoteLine(row, hostName: hostName)
            ?? MasterBoard.whatLine(status: row.status, activity: meta?.activity, statusDetail: meta?.statusDetail, updatedAt: meta?.updatedAt ?? 0, line: line, landed: landed)
        let todos = child?.fold.board.todos ?? []
        let extra = MasterBoard.body(row.threadType, todos: todos, items: items, what: what?.text)
        let foldable: Bool = { if case .tasks? = extra { return true } else { return false } }()
        let tally = MasterBoard.tally(todos: todos, tasks: meta?.tasks)
        let dim = row.status == .queued || row.status == .idle || row.status == .stopped || row.status == .done
        let open = tasksOpen[row.key] ?? MasterBoard.tasksOpenByDefault(row.status)
        let label = MasterRowLabel(row: row, what: what, agents: agents, agentsLinked: row.environmentId == nil || client != nil, agentsHost: client?.environment.id, extra: extra, tally: tally, foldable: foldable, open: open, dim: dim, offline: row.linkDown, live: live, hostName: hostName, reasoning: meta?.reasoning.rawValue ?? "", context1m: meta?.context1m ?? false) { toggle(open) }

        linked(label)
            .modifier(RowActions(row: row, client: client))
            .onAppear {
                guard let client, Fleet.loadsTranscript(status: row.status, fleetSize: fleetSize) else { return }
                Task { await client.openThread(row.sessionId) }
            }
            .onDisappear {
                guard let client, Fleet.loadsTranscript(status: row.status, fleetSize: fleetSize) else { return }
                client.closeThread(row.sessionId)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("master-row-\(row.key)")
    }

    /// A local row pushes the thread screen; a remote row with a paired host
    /// pushes the thread on that host; a remote row with no paired host is
    /// read only. The link sits hidden behind the label so the List draws no
    /// chevron and the tally keeps its own tap.
    @ViewBuilder
    private func linked(_ label: some View) -> some View {
        if row.environmentId == nil {
            label.background(NavigationLink(value: ThreadScreenRoute(sessionId: row.sessionId)) { EmptyView() }.opacity(0))
        } else if client != nil, let env = row.environmentId {
            label.background(NavigationLink(value: Route.thread(environmentId: env, sessionId: row.sessionId, seq: nil)) { EmptyView() }.opacity(0))
        } else {
            label
        }
    }

    private func toggle(_ open: Bool) {
        withAnimation(reduceMotion ? nil : (open ? Motion.collapse : Motion.expand)) {
            tasksOpen[row.key] = !open
        }
    }
}

/// The row's label: the marks, the title line with the tally, the activity
/// line with the model mark, and the body. Its own view, so the row's
/// builder stays small.
private struct MasterRowLabel: View {
    let row: MasterBoard.Row
    let what: MasterBoard.WhatLine?
    let agents: MasterBoard.RowAgents?
    /// The agents' threads can be opened (this host, or a paired far one).
    let agentsLinked: Bool
    /// The row's host, for the agents' host glyph.
    let agentsHost: String?
    let extra: MasterBoard.Body?
    let tally: MasterBoard.Tally?
    let foldable: Bool
    let open: Bool
    let dim: Bool
    /// Its host's link is down: the title reads muted (text is never an opacity); the marks keep their state.
    let offline: Bool
    let live: Bool
    let hostName: String?
    let reasoning: String
    let context1m: Bool
    let onToggle: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    private var weight: Font.Weight { dim ? .regular : .medium }

    /// Nothing to say on the activity line (settled, no words): the model
    /// moves up beside the title, so the row is one line with no gap.
    private var quiet: Bool { !live && ((what?.line.text ?? "").isEmpty || what.map { ActivityLine.restates($0.line) } == true) }

    var body: some View {
        HStack(alignment: .top, spacing: Layout.rowGap) {
            AgentStatusMark(status: row.status, weight: weight)
                .padding(.top, 2)
            TypeGlyph(type: row.threadType, weight: weight)
                .opacity(dim ? 0.5 : 1)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 3) {
                titleLine
                if typeSize.isAccessibilitySize {
                    // Stacked at accessibility sizes: side by side, the mark squeezed the activity to a word.
                    if !quiet {
                        ActivityLine(line: what?.line ?? Fleet.Line("", tone: .muted), live: live)
                    }
                    modelMark
                } else if !quiet {
                    // The reason has the line; the model takes the next one when it would cut it.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) {
                            activity
                            Spacer(minLength: 8)
                            modelMark
                        }
                        VStack(alignment: .leading, spacing: 3) {
                            activity
                            modelMark
                        }
                    }
                }
                if let agents {
                    AgentLines(agents: agents, linked: agentsLinked, host: agentsHost)
                }
                bodyView
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
        .animation(reduceMotion ? nil : (open ? Motion.expand : Motion.collapse), value: open)
    }

    @ViewBuilder
    private var titleLine: some View {
        if typeSize.isAccessibilitySize {
            // Stacked at accessibility sizes: the tally beside the title left it two letters.
            VStack(alignment: .leading, spacing: 3) {
                title.lineLimit(3)
                if let tally {
                    HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                        Spacer(minLength: 8)
                        TallyButton(tally: tally, foldable: foldable, open: open, action: onToggle)
                    }
                }
            }
        } else {
            // No type word: the type glyph beside the title already says it. A quiet row's
            // model sits beside the title while both fit, else on the line under it.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    title.lineLimit(1)
                    Spacer(minLength: 8)
                    if quiet {
                        modelMark
                    }
                    tallyButton
                }
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                        title.lineLimit(2)
                        Spacer(minLength: 8)
                        tallyButton
                    }
                    if quiet {
                        modelMark
                    }
                }
            }
        }
    }

    private var title: some View {
        Text(row.title.isEmpty ? "Untitled" : row.title)
            .textStep(.title, weight: weight, tint: dim || offline ? Ink.muted : Ink.foreground)
    }

    @ViewBuilder
    private var tallyButton: some View {
        if let tally {
            TallyButton(tally: tally, foldable: foldable, open: open, action: onToggle)
        }
    }

    private var activity: some View {
        ActivityLine(line: what?.line ?? Fleet.Line("", tone: .muted), live: live)
    }

    private var modelMark: some View {
        ModelMark(provider: row.provider, model: row.model, reasoning: reasoning, context1m: context1m, hostName: hostName)
    }

    @ViewBuilder
    private var bodyView: some View {
        switch extra {
        case .tasks(let list)? where open:
            TaskList(todos: list, dim: dim)
                .transition(.expandBody(reduced: reduceMotion))
        case .summary(let text)?:
            Text(text)
                .textStep(.meta)
                .lineLimit(2)
                .padding(.top, 2)
        default:
            EmptyView()
        }
    }
}

/// The thread's live subagents under its activity line
/// (`MasterBoard.rowAgents`): per agent the status mark, the role's glyph,
/// the title and what it is doing in the fleet's tones, then the host's
/// glyph; one quiet line for the ones past the cap and the settled ones.
/// A line opens the agent's own thread screen, where its approval or
/// question is answered.
private struct AgentLines: View {
    let agents: MasterBoard.RowAgents
    let linked: Bool
    let host: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(agents.lines) { line in
                link(line)
            }
            if let tail = agents.tail {
                Text(tail)
                    .textStep(.meta)
                    .monospacedDigit()
                    .foregroundStyle(agents.moreWaiting > 0 ? Tint.warningText : Ink.muted)
                    .lineLimit(1)
                    .frame(minHeight: 24)
            }
        }
        .padding(.top, 2)
    }

    /// The row's own way in: a local agent pushes the thread screen, a far
    /// one the thread on its host; a far host not paired here is read only.
    @ViewBuilder
    private func link(_ line: MasterBoard.AgentLine) -> some View {
        let label = AgentLineLabel(line: line, host: line.environmentId ?? host)
        if !linked {
            label
        } else if let env = line.environmentId {
            NavigationLink(value: Route.thread(environmentId: env, sessionId: line.id, seq: nil)) { label }
                .buttonStyle(.pressableStatic)
        } else {
            NavigationLink(value: ThreadScreenRoute(sessionId: line.id)) { label }
                .buttonStyle(.pressableStatic)
        }
    }
}

private struct AgentLineLabel: View {
    let line: MasterBoard.AgentLine
    let host: String?

    var body: some View {
        HStack(spacing: 6) {
            AgentStatusMark(status: line.status)
            MetaGlyph(line.agentType.icon, label: line.agentType.label)
            Text(line.title.isEmpty ? "Subagent" : line.title)
                .textStep(.meta)
                .lineLimit(1)
            if let what = line.what, !what.text.isEmpty {
                // The state's word medium in its tone, its detail regular after it.
                Text(what.text)
                    .textStep(.meta, weight: what.detail == nil ? .regular : .medium)
                    .foregroundStyle(tone(what.tone))
                    .lineLimit(1)
                if let detail = what.detail {
                    Text(detail)
                        .textStep(.meta)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if let host { HostGlyph(environmentId: host) }
        }
        .frame(minHeight: 28)
        .contentShape(Rectangle())
    }

    private func tone(_ tone: Fleet.Tone) -> Color {
        switch tone {
        // The agent's mark says waiting in amber; its words stay muted.
        case .warning, .muted: Ink.muted
        case .danger: Tint.destructiveText
        }
    }
}

/// "3/7" with a chevron that turns when the row has a task list to fold.
private struct TallyButton: View {
    let tally: MasterBoard.Tally
    let foldable: Bool
    let open: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                CountText(tally.text, step: .stamp)
                if foldable {
                    Glyph(.chevronRight, size: .small)
                        .foregroundStyle(Ink.muted)
                        .rotationEffect(.degrees(open ? 90 : 0))
                        .animation(Motion.crossFade, value: open)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableStatic)
        .disabled(!foldable)
        .accessibilityLabel(open ? "Hide tasks" : "Show tasks")
        .accessibilityValue("\(tally.done) of \(tally.total) tasks done")
    }
}

/// An implementation's tasks under its row: done ones faint with a check,
/// the one in progress with the spinner in `foreground` while the thread
/// works, the rest muted with an open ring (the desktop's task marks).
private struct TaskList: View {
    let todos: [TodoItem]
    let dim: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            ForEach(Array(todos.enumerated()), id: \.offset) { _, todo in
                HStack(spacing: 6) {
                    mark(todo)
                        .frame(width: 12, height: 12)
                    Text(todo.content)
                        .textStep(.meta)
                        .foregroundStyle(style(todo))
                        .lineLimit(1)
                }
            }
        }
        .padding(.top, 4)
    }

    @ViewBuilder
    private func mark(_ todo: TodoItem) -> some View {
        switch todo.status {
        case .completed:
            Image(icon: .checkmark)
                .resizable()
                .scaledToFit()
                .foregroundStyle(Ink.faint)
        case .inProgress where !dim:
            ProgressView()
                .controlSize(.mini)
                .tint(Ink.foreground)
        default:
            Image(icon: .circle)
                .resizable()
                .scaledToFit()
                .foregroundStyle(Ink.muted)
        }
    }

    private func style(_ todo: TodoItem) -> Color {
        switch todo.status {
        case .completed: Ink.muted
        case .inProgress where !dim: Ink.foreground
        default: Ink.muted
        }
    }
}

/// The kit's swipes and context menu on a local row, with the batch's own
/// rows in its slot; a remote row carries none (its host acts on it).
private struct RowActions: ViewModifier {
    let row: MasterBoard.Row
    let client: EnvironmentClient?
    @State private var failure: String?

    func body(content: Content) -> some View {
        if row.environmentId == nil, let client, let meta = row.meta {
            let block = client.operateBlock
            content
                .threadRowActions(client: client, meta: meta) {
                    if meta.status == .queued {
                        Button { act { try await client.start(meta.id) } } label: { Label("Start now", icon: .play) }
                            .disabled(block != nil)
                        Button { act { try await client.setArchived(meta.id, true) } } label: { Label("Remove from queue", icon: .xmark) }
                            .disabled(block != nil)
                    } else {
                        if ThreadBatch.hasRunningTurn(meta) {
                            Button { act { _ = try await client.sessionBatch(.pause, ids: [meta.id]) } } label: { Label("Pause", icon: .pause) }
                                .disabled(block != nil)
                            Button { act { try await client.stop(meta.id) } } label: { Label("Stop", icon: .stop) }
                                .disabled(block != nil)
                        }
                        if meta.status == .paused || meta.status == .stopped {
                            Button { act { try await client.resume(meta.id) } } label: { Label("Resume", icon: .play) }
                                .disabled(block != nil)
                        }
                    }
                }
                .alert("Couldn't do that", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
                    Button("OK", role: .cancel) {}
                } message: {
                    Text(failure ?? "")
                }
        } else {
            content
        }
    }

    private func act(_ body: @escaping () async throws -> Void) {
        Task {
            do {
                try await body()
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}
