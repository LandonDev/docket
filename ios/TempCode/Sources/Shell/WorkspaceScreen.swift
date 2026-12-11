import SwiftUI
import TempCodeClient
import TempCodeContract

/// One workspace, the way the desktop's middle sidebar shows it: each
/// project as its card (ProjectCardView.swift: the name, the branch line and
/// the lines of what needs saying), which opens the project's every thread
/// (ProjectScreen.swift) or, from a line, that thread; then the workspace's
/// chats (threads with no project) 16 pt under the cards, then the archived
/// projects in one dim row per host. The Chats entry of Home is the same
/// screen with chats alone. Every linked copy reads as one.
struct WorkspaceScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(NewThreadPresenter.self) private var presenter
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.shellPose) private var pose
    let key: String
    var slots = HomeSlots()
    @State private var cues: [String: HomeModel.Cue] = [:]
    /// New Work Chat, from Work Chats' bar.
    @State private var newWorkChat = false
    /// The screen last worked out, for a body that runs again on the same hosts and the same thread on screen.
    @State private var made = LastAnswer<Made, HomeSections.WorkspaceScreen?>()
    /// The screen, its lead copy and the title's entries, followed off the body (`follow`) and kept only when they
    /// changed: a push to another workspace, or one that moves nothing here, runs no body.
    @State private var feed: Feed?
    @ScaledMetric(relativeTo: .caption) private var cardGap = CardMetrics.gap
    @ScaledMetric(relativeTo: .caption) private var foldGap = CardMetrics.foldGap

    var body: some View {
        // The first body reads the hosts itself, so the cache paints at once; from then on the feed holds them.
        let current = feed.flatMap { $0.key == key ? $0 : nil } ?? read()
        let screen = current.screen
        // Once a body: the workspace's first copy, and what hangs off it.
        let lead: Lead? = current.lead.flatMap { held in model.registry.client(held.environmentId).map { (client: $0, workspace: held.workspace) } }
        let lifeosNote = self.lifeosNote(lead)
        let workRows = self.workRows(lead)
        // The needs-you and failed lines read their cue ("Approve: run bun test") as the rows did.
        let rows = (screen?.projects ?? []).flatMap(cueRows) + (screen?.chats ?? [])
        List {
            // A Work computer that answers but could not list: named with Try Again above the chats already here.
            if key == HomeSections.workChatsKey, let failed = HomeSections.workChatsFailed(workChatsHosts) {
                Section {
                    FailedRead(words: failed, retry: { await relistWorkChats() }, identifier: "work-chats-failed", tint: Tint.destructiveText)
                        .frame(minHeight: Layout.rowHeight)
                }
            }
            if let note = lifeosNote {
                QuietNote(text: note)
                    .frame(minHeight: Layout.rowHeight)
                    .tcRow()
            }
            // A Work workspace's Mail, Tasks, Agenda, Projects and Routines (milestone 47), then its house rules.
            if let lead, lead.workspace.kind == .work {
                WorkViewRows(client: lead.client, workspace: lead.workspace, dimmed: lifeosNote != nil)
            }
            // A Work workspace's house rules: one row that opens the page (milestone 39's wire).
            if let lead, lead.workspace.kind == .work {
                WorkViewRow(title: "House Rules", icon: .listBulletRectangle,
                            route: .houseRules(environmentId: lead.client.environment.id, workspaceId: lead.workspace.id), id: "house-rules-row")
                    .frame(minHeight: Layout.rowHeight)
            }
            if let screen {
                // Each card is its pieces' rows (ProjectCardView.swift), which set their own insets and gaps.
                ForEach(screen.projects) { card in
                    ProjectCardView(
                        card: card, selected: pose.isSplit && card.holdsShown, cues: ProjectCardView.cues(card, from: cues), slots: slots,
                        showsBranch: lead?.workspace.kind != .work, newThread: presenter.compose
                    )
                }
                if !screen.chats.isEmpty {
                    // Under cards or a Work workspace's view rows; the Chats entry is chats alone.
                    if screen.showsChatsFold {
                        // The desktop's group heading: 13 medium, muted, sentence case.
                        // A card carries half the gap below it; a plain row carries none. The row keeps the list's
                        // minimum height under its inset, as it did before card pieces took the minimum away.
                        let above = screen.projects.isEmpty ? foldGap : foldGap - cardGap / 2
                        Text("Chats")
                            .textStep(.heading)
                            .accessibilityAddTraits(.isHeader)
                            .frame(minHeight: Layout.rowHeight - above)
                            .listRowInsets(EdgeInsets(top: above, leading: Layout.textEdge, bottom: 0, trailing: Layout.textEdge))
                            .tcRow()
                    }
                    ForEach(screen.chats) { row in
                        ShellRowView(row: row, cue: ShellCues.cue(for: row, in: cues))
                    }
                }
                if !screen.archivedProjects.isEmpty {
                    ForEach(screen.archivedProjects) { archived in
                        Button { navigator.open(.archivedProjects(environmentId: archived.environmentId, workspaceId: archived.workspace.id)) } label: {
                            HStack(spacing: 6) {
                                DimRow(archived.count == 1 ? "1 archived project" : "\(archived.count) archived projects")
                                HostGlyph(environmentId: archived.environmentId)
                            }
                        }
                        .buttonStyle(.pressable)
                        .frame(minHeight: Layout.rowHeight)
                        // Straight after the cards it starts a new group, as the Chats fold does.
                        .padding(.top, screen.chats.isEmpty && !screen.projects.isEmpty && archived.id == screen.archivedProjects.first?.id ? foldGap - cardGap / 2 : 0)
                        .tcRow()
                    }
                }
            }
            // Under a Work workspace's view rows the note is the list's last row, where its chats would start.
            if let lead, screen?.emptyNoteIsRow == true {
                QuietNote(text: "No threads here yet.", action: ("New thread", { presenter.compose(lead.client, lead.workspace, nil) }))
                    .frame(minHeight: Layout.rowHeight - foldGap)
                    .listRowInsets(EdgeInsets(top: foldGap, leading: Layout.textEdge, bottom: 0, trailing: Layout.textEdge))
                    .tcRow()
            }
        }
        // A card's pieces are as short as their lines; every other row keeps `Layout.rowHeight` itself.
        .tcList(minRowHeight: .zero)
        // ↑, ↓ and Return with a keyboard (Desk/ListKeys.swift): a Work workspace's view rows and its house rules, the
        // project cards, then the chats, as a tap opens each.
        .listKeys(workRows.map(\.id) + (screen?.projects.map { "card:\($0.id)" } ?? []) + (screen?.chats.map(\.id) ?? []), takesFocus: true) { openKey($0, chats: screen?.chats ?? [], workRows: workRows) }
        .overlay {
            if screen?.isEmpty ?? true, screen?.emptyNoteIsRow != true {
                if let lead {
                    QuietNote(text: "No threads here yet.", action: ("New thread", { presenter.compose(lead.client, lead.workspace, nil) }))
                        .padding(.horizontal, Layout.textEdge)
                } else if key == HomeSections.workChatsKey {
                    // A Work computer still connecting or listing is waited for; then the system's empty state, with
                    // no button (New Work Chat is the toolbar's), naming the computers that cannot answer.
                    switch HomeSections.workChatsEmpty(workChatsHosts) {
                    case .reading:
                        ProgressView()
                    case .failed:
                        // The failed row is all there is to say.
                        EmptyView()
                    case .empty(let away):
                        if away.isEmpty {
                            EmptyState("No Work Chats", icon: .bubbleLeftAndBubbleRight)
                        } else {
                            EmptyState("No Work Chats", icon: .bubbleLeftAndBubbleRight,
                                       detail: "\(awayWords(away, of: model.registry.ordered)).")
                        }
                    }
                } else if screen == nil {
                    EmptyState("Workspace Not Found", icon: .folder)
                }
            }
        }
        .needsYouCues(rows, into: $cues)
        .navigationTitle(title(screen))
        // The desktop's breadcrumb popover: the title is a menu of every workspace and the Chats
        // entry, the current one checked, in both shapes (one tap to switch a workspace folded too).
        // Omitted with one entry: a menu of one is a dead chevron.
        .modifier(WorkspaceTitle(key: key, title: title(screen), entries: current.titleEntries))
        .toolbar {
            if key == HomeSections.workChatsKey, mayStartWorkChat {
                ToolbarItem(placement: .primaryAction) {
                    Button("New Chat", icon: .squareAndPencil) { newWorkChat = true }
                        .accessibilityIdentifier("new-work-chat")
                }
                .highVisibility()
            }
            if let lead {
                ToolbarItem(placement: .primaryAction) {
                    Button("New Thread", icon: .squareAndPencil) { presenter.compose(lead.client, lead.workspace, nil) }
                }
                .highVisibility()
            }
        }
        .sheet(isPresented: $newWorkChat) { NewWorkChatSheet() }
        .task(id: key) { await follow() }
        #if DEBUG
        .task { if key == HomeSections.workChatsKey, TestHooks.sheet == "new-work-chat" { try? await Task.sleep(for: .seconds(1)); newWorkChat = true } }
        #endif
        .listOnScreen("workspace:\(key)")
    }

    /// What the screen draws from the hosts' lists: the screen, its lead copy, the title's entries.
    private struct Feed {
        let key: String
        let screen: HomeSections.WorkspaceScreen?
        let lead: LeadKey?
        let titleEntries: [HomeSections.Entry]

        /// Draws the same: the title's menu reads each entry's name alone, so a status moving there changes nothing.
        func same(_ other: Feed) -> Bool {
            key == other.key && screen == other.screen && lead == other.lead
                && titleEntries.map(\.id) == other.titleEntries.map(\.id) && titleEntries.map(\.kind) == other.titleEntries.map(\.kind)
        }
    }

    /// The lead copy by its host's id: the client is the registry's, looked up in the body.
    struct LeadKey: Equatable {
        let environmentId: String
        let workspace: WorkspaceMeta
    }

    /// The hosts' lists as this screen reads them, once: the screen, the lead copy, the title's entries.
    private func read() -> Feed {
        let hosts = HomeRows.inputs(model.registry.ordered)
        let screen = made.value(Made(key: key, hosts: hosts, shown: self.shown)) { made in
            HomeSections.workspace(made.key, hosts: made.hosts, shown: made.shown.map { (environmentId: $0.environmentId, sessionId: $0.sessionId) })
        }
        return Feed(key: key, screen: screen, lead: lead(hosts), titleEntries: titleEntries)
    }

    /// The screen's inputs, read under Observation off the body and kept only when what it draws changed; pushes that
    /// land together are read once.
    private func follow() async {
        while !Task.isCancelled {
            await withCheckedContinuation { (moved: CheckedContinuation<Void, Never>) in
                let next = withObservationTracking { read() } onChange: { moved.resume() }
                if feed.map({ !$0.same(next) }) ?? true { feed = next }
            }
            await Task.yield()
        }
    }

    /// What the screen is worked out from.
    struct Made: Equatable {
        let key: String
        let hosts: [HomeHostInput]
        let shown: Shown?
    }

    struct Shown: Equatable {
        let environmentId: String
        let sessionId: String
    }

    /// The thread on screen, which no card reads as unread.
    private var shown: Shown? {
        for client in model.registry.ordered {
            if let id = client.visibleThread { return Shown(environmentId: client.environment.id, sessionId: id) }
        }
        return nil
    }

    /// A card's needs-you and failed lines as the rows `needsYouCues` reads.
    private func cueRows(_ card: ProjectCard) -> [ShellRow] {
        card.lines.compactMap { line in
            switch line {
            case .needsYou(let t), .failed(let t): .thread(environmentId: t.environmentId, ThreadItem(meta: t.meta), depth: 0)
            default: nil
            }
        }
    }

    /// The Work computers as Work Chats waits on them: listed once its first thread list landed, failed while its
    /// last list did not finish, away while it cannot answer (Home's trouble rule, or a relayed computer asleep or
    /// offline).
    private var workChatsHosts: [HomeSections.WorkChatsHost] {
        let now = Date()
        return model.registry.ordered.filter { $0.work.isOn }.map { client in
            let relay = client.environment.isRelayed ? client.relayState : nil
            let troubled = HomeSections.troubled(client.status, awayMs: now.timeIntervalSince(client.transportSince) * 1000, relay: relay)
            return (name: client.environment.name, listed: client.hasShell, failed: client.shellListFailed,
                    away: troubled || relay == .asleep || relay == .unreachable)
        }
    }

    /// Try Again: each Work computer whose list did not finish lists again.
    private func relistWorkChats() async {
        for client in model.registry.ordered where client.work.isOn && client.shellListFailed {
            await client.relistShell()
        }
    }

    /// Some host's key may start a Work chat (`session.create`, operate; KeyMay).
    private var mayStartWorkChat: Bool { model.registry.ordered.contains { $0.work.isOn && $0.work.may(.sessionCreate) } }

    /// The copy a new thread starts on: the first host in registry order.
    /// A Work workspace's view rows and its house rules, as the list's keys walk them; none for a code workspace.
    private func workRows(_ lead: Lead?) -> [(id: String, route: Route)] {
        guard let lead, lead.workspace.kind == .work else { return [] }
        return WorkViewRows.keyed(client: lead.client, workspace: lead.workspace)
            + [("house-rules-row", .houseRules(environmentId: lead.client.environment.id, workspaceId: lead.workspace.id))]
    }

    /// Return on a marked row: what its tap opens.
    private func openKey(_ key: String, chats: [ShellRow], workRows: [(id: String, route: Route)]) {
        if let route = workRows.first(where: { $0.id == key })?.route { return navigator.open(route) }
        if key.hasPrefix("card:") { return navigator.openProject(String(key.dropFirst("card:".count))) }
        guard let row = chats.first(where: { $0.id == key }) else { return }
        switch row {
        case .thread(let env, let item, _): navigator.open(.thread(environmentId: env, sessionId: item.id, seq: ShellCues.cue(for: row, in: cues)?.seq))
        case .more(let env, let root, _): navigator.open(.thread(environmentId: env, sessionId: root.id, seq: nil))
        }
    }

    typealias Lead = (client: EnvironmentClient, workspace: WorkspaceMeta)

    private func lead(_ hosts: [HomeHostInput]) -> LeadKey? {
        guard key != HomeSections.chatsKey, key != HomeSections.workChatsKey,
              let workspace = HomeSections.workspaces(of: hosts).first(where: { $0.id == key }),
              let first = workspace.members.first else { return nil }
        return LeadKey(environmentId: first.environmentId, workspace: first.workspace)
    }

    /// What the title's menu switches between: Home's entries on one of Home's (IOS-DESIGN "the sidebar is Home's two
    /// levels"). A page of the Work tab (Work Chats, a job's threads) has none, as no other Work place has: Back is
    /// its way to the Work list.
    private var titleEntries: [HomeSections.Entry] {
        let home = HomeRows.home(model.registry.ordered, notes: slots.hostNotes)
        guard home.work.contains(where: { $0.id == key }) else { return home.entries }
        return []
    }

    /// A Work workspace whose host cannot reach LifeOS says so once, above its threads.
    private func lifeosNote(_ lead: Lead?) -> String? {
        guard let lead, lead.workspace.kind == .work, let status = lead.client.work.lifeos else { return nil }
        switch status.lifeos {
        case .signedOut, .refused: return "Sign in to LifeOS on \(lead.client.environment.name)."
        case .unreachable: return "Can’t reach LifeOS. Retrying…"
        default: return nil
        }
    }

    private func title(_ screen: HomeSections.WorkspaceScreen?) -> String {
        if key == HomeSections.chatsKey { return "Chats" }
        if key == HomeSections.workChatsKey { return "Work Chats" }
        return screen?.workspace?.name ?? ""
    }
}

/// The title in the title recipe and, with two or more entries, the kit's
/// title menu (`tcTitle(_:menu:)`: the chevron beside the words, the whole
/// title its hit area) listing the tab's entries; a pick replaces the
/// sidebar's path with that workspace and leaves the detail alone: the open
/// thread stays, and the strip follows the thread, not the sidebar.
private struct WorkspaceTitle: ViewModifier {
    @Environment(ShellNavigator.self) private var navigator
    let key: String
    let title: String
    let entries: [HomeSections.Entry]

    func body(content: Content) -> some View {
        if entries.count > 1 {
            content
                .tcTitle(title) {
                    ForEach(entries) { entry in
                        Button {
                            navigator.sidebarPath = [.workspace(key: entry.id)]
                        } label: {
                            if entry.id == key {
                                Label(name(entry), icon: .checkmark)
                            } else {
                                Text(name(entry))
                            }
                        }
                    }
                }
        } else {
            content.tcTitle(title)
        }
    }

    private func name(_ entry: HomeSections.Entry) -> String {
        switch entry.kind {
        case .workspace(let workspace): workspace.name
        case .chats: "Chats"
        case .workChats: "Work Chats"
        }
    }
}
