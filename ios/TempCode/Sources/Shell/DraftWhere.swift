import SwiftUI
import TempCodeClient
import TempCodeContract

/// Where a draft files and runs, read off the hosts as they stand: the rows
/// of the one list, the draft's own row and place in it, and its seat. Never
/// the sessions: a push of a thread runs no draft again.
@MainActor
struct DraftWhere {
    let clients: [EnvironmentClient]
    let identity: WorkspaceIdentity
    let links: [WorkspaceLink]
    let projects: [HostedProject]
    /// Chats' or Work Chats', in no job and no repo.
    let outside: ThreadDraft.Outside?
    let tab: WorkspaceTab?
    let place: DraftPlace?
    let seat: DraftSeat

    init(scope: StripScope, draft: ProjectDraft, settled: String?, registry: ClientRegistry) {
        let clients = registry.ordered
        let projects = Self.projects(clients)
        let links = Self.links(clients)
        let identity = Self.identity(clients, links: links)
        self.clients = clients
        self.projects = projects
        self.links = links
        self.identity = identity
        let now = Date().timeIntervalSince1970 * 1_000
        let hosts = clients.map { client in
            DraftSeat.Host(id: client.environment.id, name: client.environment.name, block: client.operateBlock?.text(now: now),
                           approves: client.environment.allows(.approve), isMac: (client.status.lastHello?.build?.platform ?? client.environment.platform) == "darwin")
        }
        if case .chats(let work) = scope.kind {
            outside = work ? .workChats : .chats
            tab = nil
            place = nil
            seat = .chats(hosts.map { host in
                var host = host
                if work, host.block == nil, let client = registry.client(host.id), !(client.work.isOn && client.work.may(.sessionCreate)) { host.block = "Work is off there" }
                return host
            }, picked: draft.environmentId, settled: settled)
            return
        }
        outside = nil
        // Where he filed it, while that is still a place; else the shell's own, in the job a repo belongs to.
        let filed = draft.filed.flatMap { filed in
            identity.tab(filed.tab).flatMap { tab in Self.places(tab, projects: projects).first { $0.id == filed.place }.map { (tab, $0) } }
        }
        let own = Self.ref(scope).flatMap { identity.ownerTab($0) }.flatMap { identity.tab($0) }
        let found = filed ?? own.flatMap { tab in DraftPlaces.standing(scope, places: Self.places(tab, projects: projects)).map { (tab, $0) } }
        tab = found?.0
        place = found?.1
        seat = found.map { tab, place in
            let mac = DraftSeat.startsOnMac(place.group, projects: projects, global: hosts.lazy.compactMap { DraftDefaults.shared.of($0.id, workspaceId: nil)?.startOn }.first)
            return DraftSeat.of(place, in: tab, links: links, identity: identity, hosts: hosts, projects: projects, picked: draft.environmentId, startOnMac: mac)
        } ?? DraftSeat(host: nil, choices: [])
    }

    var client: EnvironmentClient? { clients.first { $0.environment.id == seat.host } }

    /// The workspace whose settings the thread starts with, on the computer it runs on.
    var workspaceId: String? { place?.group.copies.first { $0.environmentId == seat.host }?.workspace.id }

    /// Why nothing can be sent now: the computer's own state first, then what the place asks of it.
    var block: String? {
        if let client {
            if let block = client.operateBlock { return block.sendText(now: Date().timeIntervalSince1970 * 1_000, host: client.environment.name) }
            return seat.current?.why
        }
        guard let job = tab?.job else { return nil }
        return "The computer that keeps \(job.label) is out of reach"
    }

    /// The rows the menu offers, the draft's own among them: the jobs, then the repos with no job.
    var tabs: [WorkspaceTab] {
        WorkspaceOrder.sorted(identity.tabs, by: WorkspaceOrder.next([], tabs: identity.tabs, moves: identity.moves, latest: [:]))
    }

    func places(_ tab: WorkspaceTab) -> [DraftPlace] { Self.places(tab, projects: projects) }

    /// Where the first send goes; the sessions are read here alone, at the send. `scope`'s own project is the one he stood in.
    func destination(scope: StripScope) -> DraftDestination? {
        guard let host = seat.host else { return nil }
        guard let place, let tab else { return outside == nil ? nil : DraftDestination(environmentId: host, workspaceId: nil, projectId: nil) }
        return DraftDestination.of(place, in: tab, on: host, projects: projects, sessions: Self.sessions(clients), stood: Self.stood(scope))
    }

    /// The shell a place's drafts live in (`StripScope.key`): the row's own thread list.
    static func shellKey(_ place: DraftPlace, clients: [EnvironmentClient]) -> String? {
        let row: HostedProject? = switch place.kind {
        case .noProject: nil
        case .project(_, let rowId): projects(clients).first { $0.environmentId == place.group.lead.environmentId && $0.project.id == rowId }
        case .repo: RepoHome.rows(copies: place.group.copies, projects: projects(clients), sessions: sessions(clients)).first
        }
        if let row { return ProjectPairs.key(row.environmentId, row.project) }
        let lead = place.group.lead
        return ThreadStrip.scope(workspace: lead.environmentId, workspaceId: lead.workspace.id, hosts: HomeRows.inputs(clients, current: true))?.key
    }

    static func shellKey(tab: String, place: String, clients: [EnvironmentClient]) -> String? {
        let row = identity(clients, links: links(clients)).tab(tab)
        return row.flatMap { places($0, projects: projects(clients)).first { $0.id == place } }.flatMap { shellKey($0, clients: clients) }
    }

    #if DEBUG
    /// `<job>/<place>` by the names the menu shows, for the proofs.
    static func named(_ names: String, clients: [EnvironmentClient]) -> (tab: WorkspaceTab, place: DraftPlace)? {
        let parts = names.split(separator: "/", maxSplits: 1).map(String.init)
        guard let tab = identity(clients, links: links(clients)).tabs.first(where: { $0.label == parts.first }),
              let place = places(tab, projects: projects(clients)).first(where: { $0.name == parts.last }) else { return nil }
        return (tab, place)
    }
    #endif

    private static func stood(_ scope: StripScope) -> String? {
        guard case .project(let project) = scope.kind else { return nil }
        return project.id
    }

    private static func ref(_ scope: StripScope) -> WorkspaceRef? {
        switch scope.kind {
        case .chats: nil
        case .project(let project): project.members.first.map { WorkspaceRef(host: $0.environmentId, workspaceId: $0.group.project.workspaceId) }
        case .workspaceChats(let workspace): workspace.members.first.map { WorkspaceRef(host: $0.environmentId, workspaceId: $0.workspace.id) }
        }
    }

    private static func places(_ tab: WorkspaceTab, projects: [HostedProject]) -> [DraftPlace] {
        DraftPlaces.of(tab, projects: projects, lifeos: LifeProjects.shared.of(tab.job?.lead))
    }

    private static func projects(_ clients: [EnvironmentClient]) -> [HostedProject] {
        clients.flatMap { client in client.projects.map { HostedProject(environmentId: client.environment.id, project: $0) } }
    }

    private static func sessions(_ clients: [EnvironmentClient]) -> [HostedSession] {
        clients.flatMap { client in client.currentSessions.map { HostedSession(environmentId: client.environment.id, meta: $0) } }
    }

    private static func links(_ clients: [EnvironmentClient]) -> [WorkspaceLink] {
        var met: Set<String> = []
        return clients.flatMap(\.work.links).filter { met.insert($0.id).inserted }
    }

    private static func identity(_ clients: [EnvironmentClient], links: [WorkspaceLink]) -> WorkspaceIdentity {
        WorkspaceIdentity(
            copies: clients.flatMap { client in client.workspaces.map { HomeWorkspace.Member(environmentId: client.environment.id, workspace: $0) } },
            links: links,
            box: clients.lazy.compactMap(\.environment.via).first,
            order: clients.map(\.environment.id),
            workOn: Set(clients.filter(\.work.isOn).map(\.environment.id)),
            reachable: Set(clients.filter { $0.status.transport == .open }.map(\.environment.id))
        )
    }
}

/// The line over the box: where the thread files, and with two or more
/// computers the one it runs on. Both are quiet menus on the box's edges.
struct DraftWhereRow: View {
    let at: DraftWhere
    let workOn: Bool
    let file: (DraftWhereRow.Pick) -> Void
    let setHost: (String) -> Void
    @ScaledMetric(relativeTo: .caption) private var mark: CGFloat = TranscriptMetrics.glyphSlot
    @Environment(\.dynamicTypeSize) private var typeSize

    enum Pick {
        case chats(work: Bool)
        case place(DraftPlace, WorkspaceTab)
    }

    var body: some View {
        HStack(spacing: TranscriptMetrics.glyphGap * 2) {
            placeMenu
                // At the largest text sizes the place keeps its words and the computer is its glyph alone.
                .layoutPriority(typeSize.isAccessibilitySize ? 2 : 0)
            Spacer(minLength: 0)
            if at.clients.count > 1 {
                hostMenu
                    .layoutPriority(1)
            }
        }
        .transcriptType(TranscriptType.detail)
        .foregroundStyle(.secondary)
        .lineLimit(1)
        .padding(.horizontal, ComposerMetrics.inset)
        .frame(minHeight: ComposerMetrics.row)
    }

    // MARK: the place

    /// The job or the repo; a LifeOS project after its job.
    private var words: (lead: String, project: String?) {
        guard let place = at.place else { return (at.outside == .workChats ? WorkspacePage.acrossJobs : "Chats", nil) }
        if case .project = place.kind { return (place.group.label, place.name) }
        return (place.group.label, nil)
    }

    private var placeMenu: some View {
        Menu {
            if let tab = at.tab {
                Section {
                    ForEach(at.places(tab)) { row($0, tab) }
                } header: {
                    if tab.job != nil { Text(tab.label) }
                }
            }
            Section {
                chatsRow(work: false)
                if workOn { chatsRow(work: true) }
            }
            Section {
                ForEach(at.tabs.filter { $0.id != at.tab?.id }) { tab in
                    let places = at.places(tab)
                    if places.count == 1, let place = places.first {
                        Button(tab.label) { file(.place(place, tab)) }
                    } else {
                        Menu(tab.label) {
                            ForEach(places) { row($0, tab) }
                        }
                    }
                }
            }
        } label: {
            HStack(spacing: TranscriptMetrics.wordGap) {
                markView
                    .frame(width: mark, height: mark)
                Text(words.lead)
                if let project = words.project {
                    Glyph(.chevronRight, size: .small)
                        .foregroundStyle(.tertiary)
                    Text(project)
                        // Short of room, the job gives way before its project.
                        .layoutPriority(1)
                }
            }
            .truncationMode(.tail)
            .rowHit()
        }
        .menuOrder(.fixed)
        .quietMenu()
        .accessibilityLabel("Files in \([words.lead, words.project].compactMap { $0 }.joined(separator: ", "))")
    }

    private func row(_ place: DraftPlace, _ tab: WorkspaceTab) -> some View {
        Button {
            file(.place(place, tab))
        } label: {
            checked(place.name, on: place.id == at.place?.id && tab.id == at.tab?.id)
        }
    }

    private func chatsRow(work: Bool) -> some View {
        Button {
            file(.chats(work: work))
        } label: {
            checked(work ? WorkspacePage.acrossJobs : "Chats", on: at.outside == (work ? .workChats : .chats))
        }
    }

    private func checked(_ name: String, on: Bool) -> some View {
        Label {
            Text(name)
        } icon: {
            if on { Image(icon: .checkmark) }
        }
    }

    @ViewBuilder
    private var markView: some View {
        if let group = at.place?.group {
            if group.isJob {
                SectorDot(sector: group.lead.workspace.sector)
            } else if let client = at.clients.first(where: { $0.environment.id == group.lead.environmentId }) {
                WorkspaceIconView(client: client, workspace: group.lead.workspace, size: mark)
            }
        } else {
            Glyph(.bubbleLeftAndBubbleRight, size: .small)
        }
    }

    // MARK: the computer

    private var hostMenu: some View {
        let name = at.seat.current?.name ?? "No computer"
        return Menu {
            ForEach(at.seat.choices) { choice in
                Button {
                    setHost(choice.id)
                } label: {
                    Label {
                        Text(choice.name)
                        // One that cannot take the thread stands with why.
                        if let why = choice.why { Text(why) }
                    } icon: {
                        if choice.id == at.seat.host { Image(icon: .checkmark) }
                    }
                }
                .disabled(choice.why != nil)
            }
        } label: {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: TranscriptMetrics.wordGap) {
                    Glyph(.desktopcomputer, size: .small)
                    Text(name)
                }
                Glyph(.desktopcomputer, size: .small)
            }
            .rowHit()
        }
        .menuOrder(.fixed)
        .quietMenu()
        .accessibilityLabel("Runs on \(name)")
    }
}
