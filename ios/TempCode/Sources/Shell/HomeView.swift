import SwiftUI
import TempCodeClient
import TempCodeContract

/// Home: the code workspaces, the way the desktop's far-left column lists them.
/// One row per workspace across every paired host (linked copies are one
/// row), with the column's one status mark: paused, needs you, unread, or
/// the working line naming what runs. Chats outside every workspace lead as
/// their own row. Work has its own tab (Work/Shell/WorkListView.swift). A tap pushes the workspace (WorkspaceScreen.swift). With
/// two or more hosts, each host is one row at the foot with its menu.
/// Paints from the cache before any socket; nothing animates on that first
/// paint. `slots` is what sibling threads plug in (HomeSlots.swift).
struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(NewThreadPresenter.self) private var presenter
    @Environment(ProjectSettingsPresenter.self) private var projectSettings
    @Environment(ShellNavigator.self) private var navigator
    var slots = HomeSlots()
    /// The proofs' share sheet (`TC_TEST_SHARE`); a release build never sets it.
    @State private var sharing = false
    @State private var pairingAgain: PairedEnvironment?
    @State private var launched = false
    /// The first body has been on screen: from here on, event rows animate in.
    @State private var painted = false
    /// The rail as the rows draw it, followed off the body (`follow`) and kept only when a row would draw
    /// differently (`HomeSections.rendersSame`): a working thread's push moves no row and runs no body here.
    @State private var shown: Shown?
    #if DEBUG
    /// `TC_TEST_CLICKER`: the clicker on a fake show, over Home.
    @State private var clicker: ClickerModel?
    #endif

    var body: some View {
        let clients = model.registry.ordered
        // The first body reads the rail itself, so the cache paints in the first frame; from then on the feed holds it.
        let current = shown ?? read()
        let home = current.home
        let hints = current.hints
        Group {
            // The stored hosts' clients exist before the first frame (`registry.prepare`), so the cache paints at once;
            // only with none can "not loaded yet" not be told from "no hosts".
            if !model.ready && clients.isEmpty {
                Color.clear
            } else if clients.isEmpty {
                NoHostsView()
            } else {
                // The desktop's rail: the Chats entry first, then one heading over the workspaces and one over
                // the computers, every row bare (`tcRow`), no rules between them.
                let chats = home.entries.filter(\.isChats)
                let workspaces = home.entries.filter { !$0.isChats }
                List {
                    hostLines(home.hosts)
                    HomeLimitStrip(stops: current.limits)
                    AwayEndNote()
                    Section {
                        // Masters first: what needs him comes before what he may read (the desktop rail's order).
                        MastersEntryRow()
                        ServersEntryRow()
                        ForEach(chats) { entry in
                            WorkspaceEntryRow(entry: entry, hint: hints[entry.id])
                                .launchRow(entry, registry: model.registry) // the launch's first and first cached row on screen (Perf/LaunchFrames.swift)
                        }
                    }
                    Section {
                        ForEach(workspaces) { entry in
                            WorkspaceEntryRow(entry: entry, hint: hints[entry.id])
                                .launchRow(entry, registry: model.registry)
                        }
                        // A host whose only workspaces are Work's lists nothing here and is not empty.
                        if workspaces.isEmpty && home.work.isEmpty {
                            ForEach(home.hosts.filter(\.nothing)) { host in
                                NothingRow(host: host)
                            }
                        }
                    } header: {
                        if !workspaces.isEmpty {
                            SectionHeader("Workspaces")
                        }
                    }
                    if clients.count > 1 {
                        Section {
                            ForEach(clients, id: \.environment.id) { client in
                                HostFootRow(client: client, slots: slots)
                            }
                        } header: {
                            SectionHeader("Computers")
                        }
                    }
                }
                .tcList()
                .listSectionSpacing(10)
                // ↑, ↓ and Return with a keyboard (Desk/ListKeys.swift): the workspaces, in order.
                .listKeys(home.entries.map(\.id), takesFocus: true) { navigator.open(.workspace(key: $0)) }
                .animation(painted ? Motion.rowAppear : nil, value: eventKey(home.hosts))
                .task(id: LaunchKey(shell: clients.first?.hasShell == true, workspaces: clients.first?.workspaces.count ?? 0)) { await performLaunch(clients) }
                .task { await follow() }
                .task {
                    // The cached paint lands in the first frames; whatever lands after this is an event.
                    try? await Task.sleep(for: .milliseconds(300))
                    painted = true
                }
            }
        }
        .navigationTitle("Home")
        .tcTitle("Home")
        .toolbar {
            // With one host there is no host row at the foot, so its menu sits here.
            if clients.count == 1, let client = clients.first, let hostMenu = slots.hostMenu {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        hostMenu(client)
                    } label: {
                        Image(icon: .ellipsis)
                    }
                    .accessibilityLabel(client.environment.name)
                }
            }
            ToolbarItem(placement: .primaryAction) {
                Button("Settings", icon: .gearshape) { navigator.open(.settings) }
            }
            .highVisibility()
        }
        .listOnScreen("home")
        .task(id: clients.map { "\($0.environment.id):\($0.status.transport)" }) {
            try? await Task.sleep(for: .milliseconds(HomeSections.holdMs + 50))
            guard !Task.isCancelled else { return }
            // The hold's end: a reconnecting host gets its row once `HomeSections.holdMs` has passed.
            keep(read())
        }
        #if DEBUG
        .task { if let state = TestHooks.clicker { clicker = ClickerFake.model(state) } }
        .fullScreenCover(item: $clicker) { shown in NavigationStack { ClickerScreen(model: shown) { clicker = nil } } }
        // Save to TempCode's sheet, as the share extension shows it (Work/ShareBridge.swift `ShareProofSheet`).
        .task(id: model.ready) { if model.ready, TestHooks.share != nil { try? await Task.sleep(for: .seconds(3)); sharing = true } }
        .sheet(isPresented: $sharing) { ShareProofSheet(registry: model.registry, state: TestHooks.share ?? "one") }
        #endif
        .sheet(item: $pairingAgain) { AddEnvironmentSheet(replacing: $0) }
    }

    /// A troubled host's status row and every host's one-off notes, at the top.
    @ViewBuilder
    private func hostLines(_ hosts: [HomeSections.HostLines]) -> some View {
        let shown = hosts.filter { $0.status || !$0.notes.isEmpty }
        if !shown.isEmpty {
            Section {
                ForEach(shown) { host in
                    if host.status, let client = model.registry.client(host.environmentId) {
                        HostStatusRow(client: client, trailing: slots.hostTrailing?(client)) { pairingAgain = client.environment }
                            // The notice stands a heading's gap above the first row's glyph, which sits half a row's
                            // spare height into its row.
                            .listRowInsets(EdgeInsets(top: Layout.rowGap / 2, leading: Layout.textEdge,
                                                      bottom: Layout.headingAbove - (Layout.rowHeight - Layout.glyphWidth) / 2,
                                                      trailing: Layout.textEdge))
                            .tcRow()
                            .transition(painted ? Motion.appear(reduced: reduceMotion) : .identity)
                    }
                    ForEach(host.notes) { note in
                        QuietNote(text: note.text)
                            .tcRow()
                            .transition(painted ? Motion.appear(reduced: reduceMotion) : .identity)
                    }
                }
            }
        }
    }

    /// What Home draws: the rail, the hints that tell same-named workspaces apart, and the limits strip.
    private struct Shown {
        let home: HomeSections.Home
        let hints: [String: String]
        let limits: LimitStops
    }

    /// The rail for the hosts as the list screens hold them now.
    private func read() -> Shown {
        let home = HomeRows.home(model.registry.ordered, notes: slots.hostNotes)
        // Same-named workspaces tell themselves apart by their computer or folder.
        let hints = HomeSections.nameHints(home.entries.compactMap { if case .workspace(let w) = $0.kind { w } else { nil } }) { model.registry.client($0)?.environment.name }
        return Shown(home: home, hints: hints, limits: LimitStops.read(model.registry.ordered))
    }

    private func keep(_ next: Shown) {
        if let shown, shown.hints == next.hints, shown.limits == next.limits, HomeSections.rendersSame(shown.home, next.home) { return }
        shown = next
    }

    /// The rail, read under Observation off the body and kept only when a row would draw differently: pushes that
    /// land together are read once.
    private func follow() async {
        while !Task.isCancelled {
            await withCheckedContinuation { (moved: CheckedContinuation<Void, Never>) in
                keep(withObservationTracking { read() } onChange: { moved.resume() })
            }
            await Task.yield()
        }
    }

    /// Changes when a status row or a note comes or goes: the one key Home animates on.
    private func eventKey(_ hosts: [HomeSections.HostLines]) -> String {
        hosts.map { "\($0.environmentId):\($0.status):\($0.notes.map(\.id).joined(separator: "|"))" }.joined(separator: ",")
    }

    /// What the launch hook waits on: the live list, or (for `new-chat-wait`) the cached workspaces.
    private struct LaunchKey: Hashable {
        let shell: Bool
        let workspaces: Int
    }

    /// DEBUG only: the proof opens the workspace's chat draft, a fleet
    /// confirm, or makes a chat in the first workspace by its draft.
    private func performLaunch(_ clients: [EnvironmentClient]) async {
        // `new-chat-wait` opens the draft from the cached workspaces while the host is still down.
        let waits = TestHooks.action == "new-chat-wait"
        guard let client = clients.first, client.hasShell || waits, let workspace = client.workspaces.first else { return }
        if (TestHooks.sheet == "project-settings" || TestHooks.sheet == "preamble"), !launched, let project = client.projects.first(where: { !$0.archived }) {
            // Project settings for the first project (the Duo set); `preamble` pushes the editor inside it.
            launched = true
            let registry = model.registry
            let hosts = registry.ordered.map { (environmentId: $0.environment.id, projects: $0.projects) }
            projectSettings.target = ProjectLinks.target(for: project, on: client.environment.id, hosts: hosts) { registry.platform($0) }
        } else if TestHooks.sheet == "new", !launched {
            // New thread: the workspace's chat draft in its shell.
            launched = true
            presenter.compose(client, workspace, nil)
        } else if TestHooks.sheet == "new-thread", !launched {
            // The New thread sheet itself (a prefilled brief opens it): its list of what a thread can be.
            launched = true
            presenter.target = NewThreadTarget(client: client, workspace: workspace, project: nil)
        } else if let sheet = TestHooks.sheet, sheet.hasPrefix("fleet:"), let action = TestHooks.batchAction(String(sheet.dropFirst(6))), !launched {
            // The fleet confirm for the shot, host scope (thread iOS 20).
            launched = true
            FleetSwitches.shared.request(action, client: client, scope: .host(name: client.environment.name))
        } else if let hook = TestHooks.action, hook.hasPrefix("batch:"), let action = TestHooks.batchAction(String(hook.dropFirst(6))), !launched {
            launched = true
            await FleetSwitches.shared.run(action, client: client, scope: .host(name: client.environment.name))
        } else if TestHooks.action == "new-chat" || TestHooks.action == "new-chat-held" || TestHooks.action == "new-chat-wait", !launched {
            // A chat made by its draft: New thread focuses the workspace's chat draft, whose composer types and sends (DraftComposer).
            launched = true
            presenter.compose(client, workspace, nil, type: .chat)
        }
    }
}

/// Home's Masters row (Shell/MastersScreen.swift): the desktop rail's star, its name, and the needs-you mark at the
/// trailing edge only while some master needs him (`MastersPage.anyNeeds`), with no count. Always there, as the
/// desktop's rail row is; the page says when no master is at work.
struct MastersEntryRow: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @ScaledMetric(relativeTo: .subheadline) private var icon: CGFloat = Layout.glyphWidth

    /// The detail is the Masters page (an iPad's alone; read only there).
    private var marked: Bool { DeskDevice.pad && navigator.detailRoot == .masters }

    var body: some View {
        let needs = MastersPage.anyNeeds(model.registry.mastersForShell, now: Int(Date().timeIntervalSince1970 * 1000))
        Button { navigator.open(.masters) } label: {
            HStack(alignment: .top, spacing: Layout.rowGap) {
                Glyph(.star)
                    .foregroundStyle(.secondary)
                    .frame(width: icon, height: icon)
                Text("Masters")
                    .textStep(.title)
                    .lineLimit(1)
                Spacer(minLength: Layout.rowGap)
                if needs {
                    RailMark(status: .needsYou(count: 1))
                        .frame(height: icon)
                        .accessibilityLabel("A master needs you")
                }
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .deskRow("masters", selected: marked)
        .tcRow(DeskDevice.pad ? .selected(marked) : .plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("home-masters")
    }
}

/// One workspace row, the desktop rail's: the mark in the 20 pt glyph column,
/// the name (medium while something in it is new to him, muted while every
/// host of it is away), and its state. A busy workspace says what runs on
/// the line under its name; any other state is the one quiet mark at the
/// trailing edge. Bare at rest, no rule under it. The whole row pushes; a
/// long press offers New Thread. Home's rows and the Work list's jobs and Work Chats.
struct WorkspaceEntryRow: View {
    @Environment(AppModel.self) private var model
    @Environment(NewThreadPresenter.self) private var presenter
    @Environment(ShellNavigator.self) private var navigator
    let entry: HomeSections.Entry
    /// What tells this row from a same-named one (`HomeSections.nameHints`): a computer's name or a folder.
    var hint: String? = nil

    /// The detail belongs to this workspace (an iPad's alone; read only there).
    private var marked: Bool {
        DeskDevice.pad && ListMarks.workspaceKey(TempCodeClient.ListMark.holder(of: navigator.detailRoot), registry: model.registry) == entry.id
    }

    var body: some View {
        // List row traits (`tcRow`, `deskRow`) stay outside `.equatable()` so SwiftUI's List never drops them behind EquatableView.
        WorkspaceEntryContent(entry: entry, hint: hint, offline: offline)
            .equatable()
            // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone.
            // On an iPad the workspace the detail belongs to stands on the selected step (`ListMarks`); a phone's row is
            // master's (`.plain`, nothing derived).
            .deskRow(entry.id, selected: marked)
            .tcRow(DeskDevice.pad ? .selected(marked) : .plain)
            .contextMenu {
                if let lead {
                    Button("New Thread", icon: .squareAndPencil) { presenter.compose(lead.client, lead.workspace, nil) }
                } else if entry.id == HomeSections.chatsKey || entry.id == HomeSections.workChatsKey {
                    Button("New Thread", icon: .squareAndPencil) { presenter.start(in: entry.id) }
                }
            }
            .accessibilityElement(children: .combine)
    }

    /// With two or more hosts, a row whose every host is down reads quiet
    /// (muted words), as the desktop's rail rows do.
    private var offline: Bool {
        guard model.registry.ordered.count > 1 else { return false }
        return entry.environmentIds.allSatisfy { model.registry.client($0)?.status.transport != .open }
    }

    private var lead: (client: EnvironmentClient, workspace: WorkspaceMeta)? {
        guard case .workspace(let workspace) = entry.kind, let first = workspace.members.first,
              let client = model.registry.client(first.environmentId) else { return nil }
        return (client: client, workspace: first.workspace)
    }
}

/// The drawn body of `WorkspaceEntryRow`, diff-skipped via `.equatable()` whenever what the row renders did not move
/// (`HomeSections.rendersSame`): a working thread's age or activity moving never runs this body.
private struct WorkspaceEntryContent: View, Equatable {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    let entry: HomeSections.Entry
    let hint: String?
    let offline: Bool
    @ScaledMetric(relativeTo: .subheadline) private var icon: CGFloat = Layout.glyphWidth
    /// At accessibility sizes the name and its hint wrap rather than lose words.
    @Environment(\.dynamicTypeSize) private var typeSize

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.hint == rhs.hint && lhs.offline == rhs.offline && HomeSections.rendersSame(lhs.entry, rhs.entry)
    }

    var body: some View {
        Button { navigator.open(.workspace(key: entry.id)) } label: {
            // Top-aligned with the mark and the state in a box one line tall: on a two-line row they sit on its
            // first line, never between the lines.
            HStack(alignment: .top, spacing: Layout.rowGap) {
                mark
                    .frame(width: icon, height: icon)
                VStack(alignment: .leading, spacing: 1) {
                    Text(name)
                        .textStep(.title, weight: loud ? .medium : .regular, tint: offline ? Ink.muted : nil)
                        .lineLimit(typeSize.isAccessibilitySize ? CardMetrics.wrapLines : 1)
                    if let hint {
                        Text(hint)
                            .textStep(.meta)
                            .lineLimit(typeSize.isAccessibilitySize ? CardMetrics.wrapLines : 1)
                            .truncationMode(.head)
                    }
                    if case .busy(let running)? = entry.status {
                        WorkingLine(running: running)
                    }
                }
                Spacer(minLength: Layout.rowGap)
                if let status = entry.status, !status.isBusy {
                    RailMark(status: status)
                        .frame(height: icon)
                }
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
    }

    /// The desktop's weight rule: medium while unread or waiting on him, regular at rest.
    private var loud: Bool {
        switch entry.status {
        case .unread?, .needsYou?: true
        default: false
        }
    }

    private var name: String {
        switch entry.kind {
        case .workspace(let workspace): workspace.name
        case .chats: "Chats"
        case .workChats: "Work Chats"
        }
    }

    private var lead: (client: EnvironmentClient, workspace: WorkspaceMeta)? {
        guard case .workspace(let workspace) = entry.kind, let first = workspace.members.first,
              let client = model.registry.client(first.environmentId) else { return nil }
        return (client: client, workspace: first.workspace)
    }

    @ViewBuilder
    private var mark: some View {
        if let lead, lead.workspace.kind == .work {
            // A Work workspace is led by its sector's dot in the mark slot, never a tile.
            SectorDot(sector: lead.workspace.sector)
        } else if let lead {
            WorkspaceIconView(client: lead.client, workspace: lead.workspace, size: icon)
        } else {
            Glyph(.bubbleLeftAndBubbleRight)
                .foregroundStyle(.secondary)
        }
    }
}

extension HomeSections.Entry {
    /// The Chats entries, which lead Home above the Workspaces heading.
    var isChats: Bool {
        switch kind {
        case .workspace: false
        case .chats, .workChats: true
        }
    }
}

extension RailStatus {
    var isBusy: Bool {
        if case .busy = self { return true }
        return false
    }
}

/// A host that lists nothing, while Home has no workspace at all: the
/// system's spinner until it has listed, then the fact and where to fix it.
private struct NothingRow: View {
    @Environment(ShellNavigator.self) private var navigator
    let host: HomeSections.HostLines

    var body: some View {
        Group {
            if host.listed {
                QuietNote(text: "No workspaces on \(host.name) yet.", action: ("Computers", { navigator.open(.hosts) }))
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: Layout.rowHeight)
            }
        }
        .tcRow()
    }
}

/// With two or more hosts, one row per host under the Computers heading, as
/// the desktop's host rows sit above Settings: the host's glyph on the first
/// line, its name (muted while it is away, asleep or out of reach) with the
/// relay line under it, the drift mark and its link dot at the end; a tap
/// opens its menu. The one anatomy of a computer row.
private struct HostFootRow: View {
    @Environment(AppModel.self) private var model
    let client: EnvironmentClient
    let slots: HomeSlots
    @ScaledMetric(relativeTo: .subheadline) private var glyph: CGFloat = Layout.glyphWidth
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if let hostMenu = slots.hostMenu {
                Menu { hostMenu(client) } label: { label }
                    .buttonStyle(.pressable)
            } else {
                label
            }
        }
        .tcRow()
    }

    private var label: some View {
        HStack(alignment: .top, spacing: Layout.rowGap) {
            Glyph(Icon(named: HostKind(platform: model.registry.platform(client.environment.id)).symbol))
                .foregroundStyle(.secondary)
                .frame(width: glyph, height: glyph)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(client.environment.name)
                    .textStep(.title, tint: client.hostState.isQuiet ? Ink.muted : nil)
                    .lineLimit(typeSize.isAccessibilitySize ? CardMetrics.wrapLines : 1)
                slots.hostSubline?(client)
            }
            Spacer(minLength: Layout.rowGap)
            slots.hostTrailing?(client)
                .frame(height: glyph)
            HostDot(state: client.hostState)
                .frame(width: Layout.markWidth, height: glyph)
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(client.environment.name)
    }
}

/// Nothing paired, on Home and Search alike: one tap to pair, the sheet its own.
struct NoHostsView: View {
    @State private var adding = false

    var body: some View {
        EmptyState("No Computers", icon: .desktopcomputer, detail: "Pair a Mac or the box to see its threads.") {
            Button("Add a Computer") { adding = true }
                .tcButton(.primary)
        }
        .sheet(isPresented: $adding) { AddEnvironmentSheet() }
    }
}

