import SwiftUI
import TempCodeClient
import TempCodeContract

// The pages a master's board leads to beyond its threads (docs/IOS-DESIGN.md
// "Master: the batch is the hero"): its run plan and its sister's answers.
// Each is one row on the board, there only while it holds something, and a
// page pushed over the board, so Back is the board where he left it. They are
// read only: he steers the plan by telling its master.

/// A batch's rows as a master's board has them: each thread, where it sits and its subagents, read off every host
/// that runs one. The board and the run plan's page read the same, so a thread's state is one state on both.
@MainActor
struct BatchRows {
    let rows: [MasterBoard.Row]
    let placed: [MasterBoard.Placed]
    /// By row key: the thread's subagents that wait on him, then the ones at work.
    let agents: [String: [MasterBoard.AgentLine]]

    static func read(_ client: EnvironmentClient, _ registry: ClientRegistry, masterId: String, hostNames: [String: String]) -> BatchRows {
        let state = client.batchState(masterId) ?? .empty(masterId: masterId)
        let board = client.board(masterId)
        let home = client.environment.id
        let remote = MasterBoard.remoteChildren(state, localHost: home) { env, id in registry.client(env)?.session(id) }
        let listed = client.listedSessions
        let metas = MasterBoard.metas(listed: listed, answered: board?.children ?? [])
        let rows = MasterBoard.foldRows(children: MasterBoard.children(of: masterId, in: metas), all: metas, masterId: masterId, remote: remote)
        // The subagents that wait on him and the ones at work, from each row's own host's list: read here, never in
        // the list. Which working ones get a line is the row's, by their times at its tick.
        let agents = MasterBoard.boardAgents(rows) { env in env.map { registry.client($0)?.listedSessions ?? [] } ?? listed }
        let placed = MasterBoard.place(rows, state: state, digestOf: { row in
            // A row's digest is from its own host's board: this client's for a local row, the paired host's for a far one.
            guard let env = row.environmentId else { return board?.digests[row.sessionId] }
            return registry.client(env)?.board(masterId)?.digests[row.sessionId]
        }, hostName: { hostNames[$0] }, agents: agents)
        return BatchRows(rows: rows, placed: placed, agents: agents)
    }
}

/// One page as its row on the board says it.
struct MasterPageLink: Equatable, Identifiable {
    let page: MasterPage
    /// On the row's trailing edge: how far it is.
    var figure = ""
    /// Under its name: the one thing of it the board's rows do not say.
    var note: String?

    var id: String { "page:\(page.rawValue)" }

    /// The pages that hold something, in the board's order.
    @MainActor
    static func links(_ pages: MasterPages, placed: [MasterBoard.Placed], home: String) -> [MasterPageLink] {
        var out: [MasterPageLink] = []
        if let plan = RunPlanPage.view(pages.plan, masterHost: home, markOf: RunPlanPage.marks(placed)) {
            out.append(.init(page: .plan, figure: plan.tally, note: plan.next))
        }
        if pages.hasAnswers { out.append(.init(page: .sister)) }
        return out
    }
}

extension MasterPage {
    var title: String {
        switch self {
        case .plan: "Run plan"
        case .sister: "Sister"
        }
    }

    var icon: Icon {
        switch self {
        case .plan: .checklist
        case .sister: .bubbleLeftAndTextBubbleRight
        }
    }
}

/// A page's row on the board, on the board's own edges: its glyph, its name with its figure on the trailing edge,
/// and under the name what comes next.
struct MasterPageRow: View {
    let link: MasterPageLink
    let environmentId: String
    let masterId: String
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let large = typeSize.isAccessibilitySize
        let line = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: MasterLayout.lineGap)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.rowGap))
        HStack(alignment: .top, spacing: Layout.rowGap) {
            Lead { Glyph(link.page.icon).foregroundStyle(Ink.muted).accessibilityHidden(true) }
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                line {
                    Text(link.page.title).textStep(.title)
                    if !large { Spacer(minLength: 0) }
                    if !link.figure.isEmpty { Text(link.figure).textStep(.stamp).monospacedDigit() }
                }
                if let note = link.note {
                    Text(note)
                        .textStep(.stamp)
                        .lineLimit(large ? nil : 2)
                        .multilineTextAlignment(.leading)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight, alignment: .top)
        .contentShape(Rectangle())
        // Behind the row, so the list draws no chevron: no other row of the board has one.
        .background(NavigationLink(value: Route.masterPage(environmentId: environmentId, masterId: masterId, page: link.page)) { EmptyView() }.opacity(0))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("board-\(link.id)")
    }
}

/// A page of a master's board, pushed over it.
struct MasterPageScreen: View {
    let client: EnvironmentClient
    let masterId: String
    let page: MasterPage
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            switch page {
            case .plan: RunPlanList(client: client, masterId: masterId)
            case .sister: SisterList(client: client, masterId: masterId)
            }
        }
        .navigationTitle(page.title)
        .tcTitle(page.title)
        .pageMeasure(.page)
        .toolbar(.hidden, for: .tabBar)
        // The board under it is off screen and asks nothing: the page keeps what it draws from fresh itself.
        .task(id: Ask(open: client.status.transport == .open, active: scenePhase == .active)) {
            guard client.status.transport == .open, scenePhase == .active else { return }
            while !Task.isCancelled {
                switch page {
                case .plan:
                    async let board = client.loadBoard(masterId)
                    await client.loadPlan(masterId)
                    _ = await board
                case .sister:
                    await client.loadSister(masterId)
                }
                // An answer under way is asked for again soon: a phone is told of no word of hers.
                try? await Task.sleep(for: page == .sister && client.pages(of: masterId).answering ? MasterLayout.answerPoll : .seconds(EnvironmentClient.boardRenewSeconds))
            }
        }
        .accessibilityIdentifier("master-page-\(page.rawValue)")
    }

    private struct Ask: Hashable {
        let open: Bool
        let active: Bool
    }
}

// MARK: - the run plan

/// The run plan: how much of it is done and what it waits for, then its rounds, what runs first, then what comes
/// next with when it starts, then what is done. A thread that began says the board's own state and opens; one still
/// to start says what it waits for.
private struct RunPlanList: View {
    let client: EnvironmentClient
    let masterId: String
    @Environment(AppModel.self) private var app
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let pages = client.pages(of: masterId)
        // At an accessibility text size a round's count stands under its name, which then has the whole line.
        let large = typeSize.isAccessibilitySize
        let hosts = app.registry.ordered.map { ($0.environment.id, $0.environment.name) }
        let batch = BatchRows.read(client, app.registry, masterId: masterId, hostNames: Dictionary(hosts, uniquingKeysWith: { first, _ in first }))
        let view = RunPlanPage.view(pages.plan, masterHost: client.environment.id, markOf: RunPlanPage.marks(batch.placed))
        List {
            if let view {
                RunPlanLead(view: view)
                    .equatable()
                    .tcPageRow()
                ForEach(view.sections) { section in
                    Section {
                        if large, let aside = section.aside {
                            Text(aside)
                                .textStep(.stamp)
                                .monospacedDigit()
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(.horizontal, Layout.textEdge)
                                .padding(.bottom, Layout.rowVertical)
                                .tcPageRow()
                        }
                        if let note = section.note {
                            Text(note)
                                .textStep(.meta)
                                .padding(.horizontal, Layout.textEdge)
                                .padding(.bottom, Layout.rowVertical)
                                .tcPageRow()
                        }
                        ForEach(section.rows) { row in
                            RunPlanRow(row: row, route: route(row))
                                .equatable()
                                .tcPageRow()
                        }
                    } header: {
                        SectionHeader(section.title ?? (section.phase == .now ? "Now" : StatusWord.done)) {
                            if !large, let aside = section.aside {
                                Text(aside).textStep(.stamp).monospacedDigit().lineLimit(1)
                            }
                        }
                    }
                }
            }
        }
        .tcList()
        .overlay {
            if view == nil {
                if pages.plan == nil, !pages.failed {
                    ProgressView()
                } else {
                    EmptyState(pages.plan == nil ? "Couldn't load the plan" : "No run plan", icon: .checklist)
                }
            }
        }
    }

    /// Where a thread that began opens: its own page, on its own computer; nil for one still to start, and for one on
    /// a computer this phone is not paired with.
    private func route(_ row: RunPlanPage.ThreadRow) -> Route? {
        guard let stands = row.stands else { return nil }
        let host = stands.environmentId ?? client.environment.id
        guard app.registry.client(host) != nil else { return nil }
        return .thread(environmentId: host, sessionId: stands.sessionId, seq: nil)
    }
}

/// The plan's first lines: how much is done, what waits for him, and the master's note on the whole plan.
private struct RunPlanLead: View, Equatable {
    let view: RunPlanPage.View

    var body: some View {
        VStack(alignment: .leading, spacing: MasterLayout.leadGap) {
            Text(view.tally)
                .textStep(.screen, weight: .medium)
                .monospacedDigit()
            if let wait = view.waitLine {
                Text(wait).textStep(.title)
            }
            if let note = view.note {
                Text(note).textStep(.meta)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Layout.textEdge)
        .padding(.top, MasterLayout.leadTop)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("plan-tally")
    }
}

/// One thread of the plan, on the board's edges: its type's glyph and its title; under them its state's mark and
/// word, and what follows it. One still to start with nothing to say is its title alone: its round says when.
private struct RunPlanRow: View, Equatable {
    let row: RunPlanPage.ThreadRow
    let route: Route?
    @Environment(\.dynamicTypeSize) private var typeSize

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.row == rhs.row && lhs.route == rhs.route }

    var body: some View {
        let done = row.mark?.finished == true
        let words = ([row.mark?.word].compactMap { $0 } + row.notes).joined(separator: ", ")
        VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
            HStack(alignment: typeSize.isAccessibilitySize ? .top : .center, spacing: Layout.rowGap) {
                if row.master || done {
                    Lead {
                        Glyph(row.master ? .crown : row.type.icon, label: row.master ? "Master" : row.type.label)
                            .foregroundStyle(Ink.muted)
                    }
                } else {
                    TypeGlyph(type: row.type)
                }
                Text(row.title.isEmpty ? "Untitled" : row.title)
                    .textStep(.title, tint: done ? Ink.muted : Ink.foreground)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    .multilineTextAlignment(.leading)
            }
            if !words.isEmpty {
                HStack(alignment: .top, spacing: Layout.rowGap) {
                    // With no mark the column still stands, so the words keep the title's edge.
                    Lead {
                        if let mark = row.mark { AgentStatusMark(status: markStatus(mark.state)) } else { Text(verbatim: " ").textStep(.meta) }
                    }
                    Text(StatusDetail.sentenceStart(words) ?? words)
                        .textStep(.meta, tint: ink)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        // At the top of its height, so a heading is as far from a row of one line as from one of two.
        .frame(minHeight: Layout.rowHeight, alignment: .top)
        .contentShape(Rectangle())
        .background {
            if let route { NavigationLink(value: route) { EmptyView() }.opacity(0) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(route == nil ? [] : .isButton)
        .accessibilityIdentifier("plan-row-\(row.id)")
    }

    /// What waits on him reads in the foreground and a failure in its red, as on the board; the rest is muted.
    private var ink: Color {
        switch row.mark?.state {
        case .failed?: Tint.destructiveText
        case .waiting?: Ink.foreground
        default: Ink.muted
        }
    }
}

// MARK: - the sister

/// What he asked the master's sister and what she answered, the newest first. He asks her at the desktop: a phone's
/// key reads her and no more.
private struct SisterList: View {
    let client: EnvironmentClient
    let masterId: String

    var body: some View {
        let answers = client.pages(of: masterId).sister
        List {
            ForEach((answers?.exchanges ?? []).reversed(), id: \.id) { exchange in
                SisterRow(exchange: exchange, titleOf: { client.session($0)?.title })
                    .equatable()
                    .tcPageRow()
            }
        }
        .tcList()
        .overlay {
            if answers == nil { ProgressView() } else if answers?.exchanges.isEmpty == true { EmptyState("No answers yet", icon: MasterPage.sister.icon) }
        }
    }
}

/// His question with when he asked it, then her answer. What she could not find out says what would settle it.
private struct SisterRow: View, Equatable {
    let exchange: SisterAnswers.Exchange
    let titleOf: (String) -> String?
    @Environment(\.dynamicTypeSize) private var typeSize

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.exchange == rhs.exchange }

    var body: some View {
        let ended = ![.queued, .reading, .answering].contains(exchange.state)
        let answer = SisterAnswer.markdown(exchange.answer, ended: ended, titleOf: titleOf)
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: MasterLayout.lineGap)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.rowGap))
        VStack(alignment: .leading, spacing: Layout.rowGap) {
            layout {
                Text(exchange.question)
                    .textStep(.screen, weight: .medium)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(MasterBoard.landedWhen(Int(exchange.askedAt), now: Int(Date.now.timeIntervalSince1970 * 1000)))
                    .textStep(.stamp)
                    .monospacedDigit()
            }
            if !answer.isEmpty { MarkdownBlocksView(document: .parse(answer)) }
            if !ended {
                HStack(spacing: Layout.tagGap) {
                    AgentStatusMark(status: .running)
                    Text(exchange.state == .queued ? "Waiting to answer" : answer.isEmpty ? "Reading" : "Answering").textStep(.meta)
                }
            } else if exchange.state == .failed {
                Text("She could not answer").textStep(.meta, tint: Tint.destructiveText)
            } else if exchange.state == .stopped {
                Text(StatusWord.stopped).textStep(.meta)
            }
            if let settle = exchange.unknown?.settle, !settle.isEmpty {
                Text("Would settle it: \(settle)").textStep(.meta)
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, MasterLayout.rowAir)
        .overlay(alignment: .bottom) { Hairline().padding(.horizontal, Layout.textEdge) }
        .accessibilityIdentifier("sister-\(exchange.id)")
    }
}

private extension View {
    /// A row of these pages: it pads itself, and air parts it from the next.
    func tcPageRow() -> some View {
        listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}
