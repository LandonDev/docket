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
    /// Bumped once a host's transport has held its state past `HomeSections.holdMs`.
    @State private var holdTick = 0
    /// The first body has been on screen: from here on, event rows animate in.
    @State private var painted = false
    #if DEBUG
    /// `TC_TEST_CLICKER`: the clicker on a fake show, over Home.
    @State private var clicker: ClickerModel?
    #endif

    var body: some View {
        let clients = model.registry.ordered
        // Read so the hold's end draws again: a reconnecting host gets its row once `HomeSections.holdMs` has passed.
        let _ = holdTick
        let home = HomeSections.home(hosts: HomeRows.inputs(clients, notes: slots.hostNotes))
        // Same-named workspaces tell themselves apart by their computer or folder.
        let hints = HomeSections.nameHints(home.entries.compactMap { if case .workspace(let w) = $0.kind { w } else { nil } }) { model.registry.client($0)?.environment.name }
        Group {
            if !model.ready {
                Color.clear
            } else if clients.isEmpty {
                NoHostsView()
            } else {
                List {
                    hostLines(home.hosts)
                    AwayEndNote()
                    Section {
                        ForEach(home.entries) { entry in
                            WorkspaceEntryRow(entry: entry, hint: hints[entry.id])
                                .launchRow(entry) // the launch's first and first cached row on screen (Perf/LaunchFrames.swift)
                        }
                        // A host whose only workspaces are Work's lists nothing here and is not empty.
                        if home.entries.isEmpty && home.work.isEmpty {
                            ForEach(home.hosts.filter(\.nothing)) { host in
                                NothingRow(host: host)
                            }
                        }
                    }
                    if clients.count > 1 {
                        Section {
                            ForEach(clients, id: \.environment.id) { client in
                                HostFootRow(client: client, slots: slots)
                            }
                        }
                    }
                }
                .listStyle(.plain)
                .listSectionSpacing(10)
                .animation(painted ? Motion.rowAppear : nil, value: eventKey(home.hosts))
                .task(id: LaunchKey(shell: clients.first?.hasShell == true, workspaces: clients.first?.workspaces.count ?? 0)) { await performLaunch(clients) }
                .task {
                    // The cached paint lands in the first frames; whatever lands after this is an event.
                    try? await Task.sleep(for: .milliseconds(300))
                    painted = true
                }
            }
        }
        .navigationTitle("Home")
        .shellTitleDisplay()
        .toolbar {
            // With one host there is no host row at the foot, so its menu sits here.
            if clients.count == 1, let client = clients.first, let hostMenu = slots.hostMenu {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        hostMenu(client)
                    } label: {
                        Image(systemName: GlassMetrics.moreSymbol)
                    }
                    .accessibilityLabel(client.environment.name)
                }
            }
            ToolbarItem(placement: .primaryAction) {
                Button("Settings", systemImage: "gearshape") { navigator.open(.settings) }
            }
            .highVisibility()
        }
        .listOnScreen("home")
        .task(id: clients.map { "\($0.environment.id):\($0.status.transport)" }) {
            try? await Task.sleep(for: .milliseconds(HomeSections.holdMs + 50))
            guard !Task.isCancelled else { return }
            holdTick += 1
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
                            .listRowInsets(EdgeInsets(top: 4, leading: Layout.textEdge, bottom: 4, trailing: Layout.textEdge))
                            .listRowSeparator(.hidden)
                            .transition(painted ? Motion.appear(reduced: reduceMotion) : .identity)
                    }
                    ForEach(host.notes) { note in
                        QuietNote(text: note.text)
                            .listRowInsets(Layout.rowInsets)
                            .listRowSeparator(.hidden)
                            .transition(painted ? Motion.appear(reduced: reduceMotion) : .identity)
                    }
                }
            }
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

/// One workspace row: the mark at 28 pt, the name, and its state. A busy
/// workspace says what runs on the line under its name; any other state is
/// the one mark at the trailing edge. The whole row pushes; a long press
/// offers New Thread. Home's rows and the Work list's jobs and Work Chats.
struct WorkspaceEntryRow: View {
    @Environment(AppModel.self) private var model
    @Environment(NewThreadPresenter.self) private var presenter
    @Environment(ShellNavigator.self) private var navigator
    let entry: HomeSections.Entry
    /// What tells this row from a same-named one (`HomeSections.nameHints`): a computer's name or a folder.
    var hint: String? = nil
    @ScaledMetric(relativeTo: .subheadline) private var icon: CGFloat = 28

    var body: some View {
        Button { navigator.open(.workspace(key: entry.id)) } label: {
            HStack(spacing: Layout.rowGap + 2) {
                mark
                    .frame(width: icon, height: icon)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name)
                        .textStep(.title, weight: .medium)
                        .lineLimit(1)
                    if let hint {
                        Text(hint)
                            .textStep(.meta)
                            .lineLimit(1)
                            .truncationMode(.head)
                    }
                    if case .busy(let running)? = entry.status {
                        WorkingLine(running: running)
                    }
                }
                Spacer(minLength: 8)
                if let status = entry.status, !status.isBusy {
                    RailMark(status: status)
                }
            }
            .padding(.vertical, 8)
            .frame(minHeight: Layout.rowHeight + 8)
            .contentShape(Rectangle())
            .separatorAtTextEdge(icon + Layout.rowGap + 2)
        }
        .buttonStyle(.pressable)
        .listRowInsets(Layout.rowInsets)
        .opacity(offline ? 0.5 : 1)
        .contextMenu {
            if let lead {
                Button("New Thread", systemImage: "square.and.pencil") { presenter.compose(lead.client, lead.workspace, nil) }
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// With two or more hosts, a row whose every host is down sits under the
    /// offline tint, as the desktop's rail rows do.
    private var offline: Bool {
        guard model.registry.ordered.count > 1 else { return false }
        return entry.environmentIds.allSatisfy { model.registry.client($0)?.status.transport != .open }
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
            Image(systemName: "bubble.left.and.bubble.right")
                .font(TextStep.title.font.weight(.medium))
                .foregroundStyle(.secondary)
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
        .listRowInsets(Layout.rowInsets)
        .listRowSeparator(.hidden)
    }
}

/// With two or more hosts, one row per host at the foot, as the desktop's
/// host rows sit above Settings: the host's glyph, its name with the relay
/// line under it, its connection dot, the drift mark; a tap opens its menu.
private struct HostFootRow: View {
    @Environment(AppModel.self) private var model
    let client: EnvironmentClient
    let slots: HomeSlots

    var body: some View {
        Group {
            if let hostMenu = slots.hostMenu {
                Menu { hostMenu(client) } label: { label }
                    .buttonStyle(.pressable)
            } else {
                label
            }
        }
        .listRowInsets(Layout.rowInsets)
        .listRowSeparator(.hidden)
    }

    private var label: some View {
        HStack(spacing: Layout.rowGap) {
            MetaGlyph(HostKind(platform: model.registry.platform(client.environment.id)).symbol, tint: .secondary, label: "")
                .frame(width: Layout.markWidth)
            VStack(alignment: .leading, spacing: 1) {
                Text(client.environment.name)
                    .textStep(.meta, tint: Color(.secondaryLabel))
                    .lineLimit(1)
                slots.hostSubline?(client)
            }
            ConnectionDot(status: client.status, relay: client.relayState)
            Spacer(minLength: 8)
            slots.hostTrailing?(client)
        }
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
        ContentUnavailableView {
            Label("No Computers", systemImage: "desktopcomputer")
        } description: {
            Text("Pair a Mac or the box to see its threads.")
        } actions: {
            Button("Add a Computer") { adding = true }
                // The primary fill takes its own ink: the system writes white.
                .foregroundStyle(Tint.primaryInk)
                .buttonStyle(.borderedProminent)
        }
        .sheet(isPresented: $adding) { AddEnvironmentSheet() }
    }
}
