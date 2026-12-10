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
    @ScaledMetric(relativeTo: .caption) private var cardGap = CardMetrics.gap
    @ScaledMetric(relativeTo: .caption) private var foldGap = CardMetrics.foldGap

    var body: some View {
        let screen = made.value(Made(key: key, hosts: HomeRows.inputs(model.registry.ordered), shown: self.shown)) { made in
            HomeSections.workspace(made.key, hosts: made.hosts, shown: made.shown.map { (environmentId: $0.environmentId, sessionId: $0.sessionId) })
        }
        // Once a body: the workspace's first copy, and what hangs off it.
        let lead = self.lead
        let lifeosNote = self.lifeosNote(lead)
        let workRows = self.workRows(lead)
        // The needs-you and failed lines read their cue ("Approve: run bun test") as the rows did.
        let rows = (screen?.projects ?? []).flatMap(cueRows) + (screen?.chats ?? [])
        List {
            // A Work computer that answers but could not list: named with Try Again above the chats already here.
            if key == HomeSections.workChatsKey, let failed = HomeSections.workChatsFailed(workChatsHosts) {
                Section { FailedRead(words: failed, retry: { await relistWorkChats() }, identifier: "work-chats-failed", tint: Tint.destructiveText) }
            }
            if let note = lifeosNote {
                QuietNote(text: note)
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
            }
            if let screen {
                ForEach(screen.projects) { card in
                    ProjectCardView(
                        card: card, selected: pose.isSplit && card.holdsShown, cues: cues, slots: slots,
                        showsBranch: lead?.workspace.kind != .work, newThread: presenter.compose
                    )
                        .listRowInsets(EdgeInsets(top: cardGap / 2, leading: Layout.textEdge, bottom: cardGap / 2, trailing: Layout.textEdge))
                        .tcRow()
                }
                if !screen.chats.isEmpty {
                    // Under cards or a Work workspace's view rows; the Chats entry is chats alone.
                    if screen.showsChatsFold {
                        // The desktop's group heading: 13 medium, muted, sentence case.
                        Text("Chats")
                            .textStep(.heading)
                            .accessibilityAddTraits(.isHeader)
                            // A card carries half the gap below it; a plain row carries none.
                            .listRowInsets(EdgeInsets(top: screen.projects.isEmpty ? foldGap : foldGap - cardGap / 2, leading: Layout.textEdge, bottom: 0, trailing: Layout.textEdge))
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
                        // Straight after the cards it starts a new group, as the Chats fold does.
                        .padding(.top, screen.chats.isEmpty && !screen.projects.isEmpty && archived.id == screen.archivedProjects.first?.id ? foldGap - cardGap / 2 : 0)
                        .tcRow()
                    }
                }
            }
            // Under a Work workspace's view rows the note is the list's last row, where its chats would start.
            if let lead, screen?.emptyNoteIsRow == true {
                QuietNote(text: "No threads here yet.", action: ("New thread", { presenter.compose(lead.client, lead.workspace, nil) }))
                    .listRowInsets(EdgeInsets(top: foldGap, leading: Layout.textEdge, bottom: 0, trailing: Layout.textEdge))
                    .tcRow()
            }
        }
        .tcList()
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
                                       detail: "Not connected to \(WorkSearch.nameInLine(ComputersState.names(away))).")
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
        .modifier(WorkspaceTitle(key: key, title: title(screen), entries: titleEntries))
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
        #if DEBUG
        .task { if key == HomeSections.workChatsKey, TestHooks.sheet == "new-work-chat" { try? await Task.sleep(for: .seconds(1)); newWorkChat = true } }
        #endif
        .listOnScreen("workspace:\(key)")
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
    /// out of reach).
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

    private var lead: Lead? {
        guard key != HomeSections.chatsKey, key != HomeSections.workChatsKey,
              let workspace = HomeSections.workspaces(of: HomeRows.inputs(model.registry.ordered)).first(where: { $0.id == key }),
              let first = workspace.members.first, let client = model.registry.client(first.environmentId) else { return nil }
        return (client: client, workspace: first.workspace)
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
