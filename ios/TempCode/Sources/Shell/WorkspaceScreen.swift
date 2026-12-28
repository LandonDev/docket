import SwiftUI
import TempCodeClient
import TempCodeContract

/// A job's page, a repo's or Chats', the desktop's side column for that tab: a job's places at the top (`JobPlaces`),
/// what needs him, what runs, then each place's other threads (the job's own, then each repo's under its name), the
/// finished ones he has read behind one row and the archived ones behind another. The rules are the client package's
/// `WorkspacePage`. Every computer's copy of a repo is one repo.
struct WorkspaceScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(NewThreadPresenter.self) private var presenter
    @Environment(ShellNavigator.self) private var navigator
    /// A row's id, a job's or a repo's from an older save too (`WorkspaceIdentity.resolve`).
    let key: String
    let slots: HomeSlots
    @State private var cues: [String: HomeModel.Cue] = [:]
    /// The page, followed off the body and kept only when it changed: a push to another workspace runs no body here.
    @State private var feed: Feed?
    /// The places whose finished threads he asked for.
    @State private var whole: Set<String> = []
    @State private var showsResources = false

    var body: some View {
        // The first body reads the hosts itself, so the cache paints at once; from then on the feed holds them.
        let current = feed.flatMap { $0.key == key ? $0 : nil } ?? read()
        let page = current.page
        let job = job(page)
        List {
            if let words = failedLists {
                FailedRead(words: words, retry: { await relist() }, identifier: "chats-failed", tint: Tint.destructiveText)
            }
            if let job {
                let note = lifeosNote(job.client)
                if let note {
                    QuietNote(text: note)
                        .frame(minHeight: Layout.rowHeight)
                        .tcRow()
                }
                JobPlaces(client: job.client, workspace: job.workspace, dimmed: note != nil, showsResources: $showsResources)
            }
            if let page { threads(page, menus: current.menus) }
        }
        .tcList()
        .listKeys(page.map(keyed) ?? [], takesFocus: true) { id in openKey(id) }
        .placeTop(.workspace(key: key), ids: page.map(keyed) ?? [])
        .overlay { if page?.isEmpty ?? true { empty(page, listed: current.listed) } }
        .needsYouCues(page.map { $0.needs + $0.places.flatMap(\.rows) } ?? [], into: $cues)
        .navigationTitle(page?.label ?? "")
        .modifier(WorkspaceTitle(key: page?.key ?? key, title: page?.label ?? "", entries: current.entries))
        .toolbar {
            // A repo's settings, its plan and its switches; in a job each repo's stand at its heading.
            if let page, page.tab?.job == nil, let project = page.places.first.flatMap({ current.menus[$0.id] }), slots.hasProjectMenu {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        ProjectMenuContent(project: project, slots: slots)
                    } label: {
                        Image(icon: .ellipsis)
                    }
                    .accessibilityLabel("\(page.label) menu")
                    .accessibilityIdentifier("repo-menu")
                }
            }
            if let page, let start = start(page) {
                ToolbarItem(placement: .primaryAction) {
                    Button("New Thread", icon: .squareAndPencil, action: start)
                        .accessibilityIdentifier("new-thread")
                }
                .highVisibility()
            }
        }
        .task(id: key) {
            await Shapes.follow(model.registry, from: feed) { [key] in Feed(key: key, input: $0, shape: $1, order: $2) } keep: { feed = $0 }
        }
        .onChange(of: key) { whole = [] }
        .sheet(isPresented: $showsResources) {
            if let job { JobResourcesSheet(key: ProjectPairs.key(job.client.environment.id, job.workspace)) }
        }
        #if DEBUG
        .task { if TestHooks.sheet == "new-thread-here" { try? await Task.sleep(for: .seconds(1)); if let page = read().page { start(page)?() } } }
        .task {
            guard let count = TestHooks.pageCheck else { return }
            for _ in 0..<300 where (feed?.page?.places.reduce(0) { $0 + $1.rows.count + $1.rest.count } ?? 0) < count { try? await Task.sleep(for: .milliseconds(100)) }
            whole = Set(feed?.page?.places.map(\.id) ?? [])
            await WorkListCheck.page(count)
        }
        #endif
        .listOnScreen("workspace:\(key)")
    }

    // MARK: The threads

    @ViewBuilder
    private func threads(_ page: WorkspacePage, menus: [String: HomeProject]) -> some View {
        if !page.needs.isEmpty {
            Section { rows(page.needs) } header: { SectionHeader("Needs you") }
        }
        if !page.running.isEmpty {
            Section { rows(page.running) } header: { SectionHeader("Running") }
        }
        // One place's threads need a heading only to stand apart from those above it.
        let headed = page.headed || !page.needs.isEmpty || !page.running.isEmpty
        ForEach(page.places) { place in
            if page.headed || !place.rows.isEmpty || !place.rest.isEmpty {
                Section {
                    rows(place.rows)
                    if !place.rest.isEmpty {
                        // Nothing else to show: the finished ones are the list.
                        if whole.contains(place.id) || (place.rows.isEmpty && page.places.count == 1 && page.needs.isEmpty && page.running.isEmpty) {
                            rows(place.rest)
                        } else {
                            Button { whole.insert(place.id) } label: { DimRow("\(place.rest.count) finished") }
                                .buttonStyle(.pressable)
                                .tcRow()
                                .accessibilityIdentifier("finished-\(place.id)")
                        }
                    }
                } header: {
                    if headed {
                        SectionHeader(page.headed ? place.label : "Threads") {
                            if page.headed {
                                HStack(spacing: 0) {
                                    if let project = menus[place.id], slots.hasProjectMenu {
                                        HeaderMenu(icon: .ellipsis, label: "\(place.label) menu") { ProjectMenuContent(project: project, slots: slots) }
                                    }
                                    if mayStart(place) {
                                        HeadingPlus(label: "New Thread in \(place.label)") { presenter.start(tab: page.key, place: place.id) }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        if page.archived > 0 {
            Section {
                Button { navigator.open(.archived(key: page.key)) } label: { DimRow("\(page.archived) archived") }
                    .buttonStyle(.pressable)
                    .tcRow()
                    .accessibilityIdentifier("archived")
            }
        }
    }

    private func rows(_ rows: [WorkspacePage.Row]) -> some View {
        ForEach(rows) { row in ThreadPageRow(row: row, cue: cues[row.id]) }
    }

    /// The rows as the list's keys walk them, in the drawn order.
    private func keyed(_ page: WorkspacePage) -> [String] {
        (page.needs + page.running + page.places.flatMap { $0.rows + (whole.contains($0.id) ? $0.rest : []) }).map(\.id)
    }

    private func openKey(_ id: String) {
        guard let thread = ShellPaths.split(id) else { return }
        navigator.open(.thread(environmentId: thread.environmentId, sessionId: thread.sessionId, seq: cues[id]?.seq))
    }

    // MARK: Where a new thread starts

    /// Null while no computer may take one.
    private func start(_ page: WorkspacePage) -> (() -> Void)? {
        guard let place = page.places.first(where: mayStart) else { return nil }
        return { presenter.start(tab: page.key, place: place.id) }
    }

    /// One half of Chats needs a computer that may take one; a job's and a repo's draft says why it cannot be sent.
    private func mayStart(_ place: WorkspacePage.Place) -> Bool {
        place.lead != nil || !DraftComposer.chatHosts(work: place.id == HomeSections.workChatsKey, model.registry).isEmpty
    }

    // MARK: What it reads

    /// What the page draws from the hosts' lists.
    private nonisolated struct Feed: Equatable, Sendable {
        let key: String
        let page: WorkspacePage?
        /// Each repo's project, for its menu, by the place's id.
        let menus: [String: HomeProject]
        /// The title's menu: every row of the one list, as Home has them.
        let entries: [WorkspaceTitle.Entry]
        /// Every computer that answers has listed: a row that is missing is not there.
        let listed: Bool

        init(key: String, input: Shapes.Input, shape: WorkspaceShape, order: [String]) {
            self.key = key
            let page = shape.identity.resolve(key, hosts: input.hosts).flatMap(shape.page)
            self.page = page
            let repos = page?.tab?.code ?? []
            menus = Dictionary(uniqueKeysWithValues: repos.compactMap { repo in HomeSections.project(of: repo, hosts: input.hosts).map { (repo.id, $0) } })
            entries = ([shape.chats] + shape.rows(saved: order).rows).map { .init(id: $0.id, name: $0.label) }
            listed = shape.settled
        }
    }

    private func read() -> Feed {
        let input = Shapes.input(model.registry)
        return Feed(key: key, input: input, shape: Shapes.shape(input), order: WorkspaceOrderStore.shared.order)
    }

    /// The job's copy that serves its places, while that computer is paired.
    private func job(_ page: WorkspacePage?) -> (client: EnvironmentClient, workspace: WorkspaceMeta)? {
        guard let lead = page?.tab?.job?.lead, let client = model.registry.client(lead.environmentId) else { return nil }
        return (client, lead.workspace)
    }

    /// A job whose computer cannot reach LifeOS says so once, above its places.
    private func lifeosNote(_ client: EnvironmentClient) -> String? {
        switch client.work.lifeos?.lifeos {
        case .signedOut?, .refused?: "Sign in to LifeOS on \(client.environment.name)."
        case .unreachable?: "Can’t reach LifeOS. Retrying…"
        default: nil
        }
    }

    // MARK: Nothing to show

    @ViewBuilder
    private func empty(_ page: WorkspacePage?, listed: Bool) -> some View {
        if page?.tab?.job != nil {
            // The places are there, so the page is not blank; its first thread starts from the bar.
            EmptyView()
        } else if !listed, failedLists == nil {
            ProgressView()
        } else if let page {
            QuietNote(text: "No threads here yet.", action: start(page).map { ("New thread", $0) })
                .padding(.horizontal, Layout.textEdge)
        } else {
            EmptyState("Not on Any Computer", icon: .folder)
        }
    }

    /// On Chats, the computers that answer but could not list, named with Try Again above the chats already here.
    private var failedLists: String? {
        guard key == HomeSections.chatsKey || key == HomeSections.workChatsKey else { return nil }
        return HomeSections.chatsFailed(model.registry.ordered.map { client in
            let relay = client.environment.isRelayed ? client.relayState : nil
            let troubled = HomeSections.troubled(client.status, awayMs: Date().timeIntervalSince(client.transportSince) * 1000, relay: relay)
            return (name: client.environment.name, failed: client.hasShell && client.shellListFailed, away: troubled || relay == .asleep || relay == .unreachable)
        })
    }

    private func relist() async {
        for client in model.registry.ordered where client.shellListFailed { await client.relistShell() }
    }
}

/// A heading's plus: 44 pt, in the heading's ink.
struct HeadingPlus: View {
    let label: String
    let action: () -> Void

    var body: some View {
        Button(label, icon: .plus, action: action)
            .labelStyle(.iconOnly)
            // An explicit ink, as the heading's title: the hierarchical secondary nests a step dimmer inside a section
            // header and drew this near 1.9:1.
            .foregroundStyle(Ink.muted)
            .frame(minWidth: Layout.rowHeight, minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
            .buttonStyle(.pressable)
    }
}

/// The title in the title recipe and, with two or more rows, the kit's
/// title menu (`tcTitle(_:menu:)`: the chevron beside the words, the whole
/// title its hit area) listing Home's rows, the current one checked; a pick
/// puts that row's page here and leaves the detail alone: the open thread
/// stays, and its strip follows the thread, not the list.
struct WorkspaceTitle: ViewModifier {
    nonisolated struct Entry: Hashable, Sendable, Identifiable {
        let id: String
        let name: String
    }

    @Environment(ShellNavigator.self) private var navigator
    let key: String
    let title: String
    let entries: [Entry]

    func body(content: Content) -> some View {
        if entries.count > 1 {
            content
                .tcTitle(title) {
                    ForEach(entries) { entry in
                        Button {
                            navigator.sidebarPath = [.workspace(key: entry.id)]
                        } label: {
                            if entry.id == key {
                                Label(entry.name, icon: .checkmark)
                            } else {
                                Text(entry.name)
                            }
                        }
                    }
                }
        } else {
            content.tcTitle(title)
        }
    }
}
