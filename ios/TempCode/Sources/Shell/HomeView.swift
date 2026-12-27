import SwiftUI
import TempCodeClient
import TempCodeContract

/// Home: every thread there is, by where it lives. Masters, Chats, then the jobs and the repos with no job as one list
/// (`WorkspaceShape`, the desktop's tabs in the desktop's order); a tap pushes the row's page (WorkspaceScreen.swift).
/// At the foot, with two or more computers, a row for each with its menu, and his servers.
/// Paints from the cache before any socket; nothing animates on that first paint. `slots` is what sibling threads plug
/// in (HomeSlots.swift).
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
    @State private var addingJob = false
    @State private var launched = false
    /// The first body has been on screen: from here on, event rows animate in.
    @State private var painted = false
    /// The list, worked out off the main thread and kept only when a row would draw differently: a working thread's push
    /// moves no row and runs no body here.
    @State private var feed: HomeFeed?
    /// The computers' own lines and the limits' one line, followed off the body the same way.
    @State private var shown: Shown?
    #if DEBUG
    /// `TC_TEST_CLICKER`: the clicker on a fake show, over Home.
    @State private var clicker: ClickerModel?
    #endif

    var body: some View {
        let clients = model.registry.ordered
        // The first body reads the lists itself, so the cache paints in the first frame; from then on the feeds hold them.
        let list = feed ?? HomeFeed.now(model.registry)
        let current = shown ?? read()
        Group {
            // The stored hosts' clients exist before the first frame (`registry.prepare`), so the cache paints at once;
            // only with none can "not loaded yet" not be told from "no hosts".
            if !model.ready && clients.isEmpty {
                Color.clear
            } else if clients.isEmpty {
                NoHostsView()
            } else {
                // Every row bare (`tcRow`), no rules between them.
                let marked = DeskDevice.pad ? ListMarks.row(TempCodeClient.ListMark.holder(of: navigator.detailRoot), identity: list.identity, registry: model.registry) : nil
                let mayAdd = clients.contains { $0.work.isOn && $0.work.may(.workspaceCreate) }
                List {
                    hostLines(current.hosts)
                    if let limit = current.limit { HomeLimitLine(words: limit) }
                    AwayEndNote()
                    Section {
                        // Masters first: what needs him comes before what he may read (the desktop rail's order).
                        MastersEntryRow()
                        WorkspaceEntryRow(row: list.chats, marked: marked == list.chats.id)
                            .launchRow(list.chats, registry: model.registry) // the launch's first and first cached row on screen (Perf/LaunchFrames.swift)
                    }
                    Section {
                        ForEach(list.rows) { row in
                            WorkspaceEntryRow(row: row, hint: list.hints[row.id], marked: marked == row.id)
                                .launchRow(row, registry: model.registry)
                        }
                        if list.rows.isEmpty {
                            ForEach(current.hosts.filter(\.nothing)) { host in
                                NothingRow(host: host)
                            }
                        }
                    } header: {
                        if !list.rows.isEmpty || mayAdd {
                            SectionHeader("Workspaces") {
                                // Only where some computer's key may make one (KeyMay): never a press the host refuses.
                                if mayAdd {
                                    HeadingPlus(label: "New Job") { addingJob = true }
                                        .accessibilityIdentifier("new-work-workspace")
                                }
                            }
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
                    Section { ServersEntryRow() }
                }
                .tcList()
                .listSectionSpacing(10)
                .placeTop(nil, ids: [list.chats.id] + list.rows.map(\.id))
                // ↑, ↓ and Return with a keyboard (Desk/ListKeys.swift): the workspaces, in order.
                .listKeys([list.chats.id] + list.rows.map(\.id), takesFocus: true) { navigator.open(.workspace(key: $0)) }
                .animation(painted ? Motion.rowAppear : nil, value: eventKey(current.hosts))
                .task(id: LaunchKey(shell: clients.first?.hasShell == true, workspaces: clients.first?.workspaces.count ?? 0)) { await performLaunch(clients) }
                .task {
                    await Shapes.follow(model.registry, from: feed) { HomeFeed($0, $1, order: $2) } keep: { next in
                        feed = next
                        WorkspaceOrderStore.shared.save(next.order, settled: next.settled)
                    }
                }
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
        .sheet(isPresented: $addingJob) { NewWorkWorkspaceSheet() }
        #if DEBUG
        .task(id: model.ready) { if model.ready, TestHooks.sheet == "new-work" { try? await Task.sleep(for: .seconds(2)); addingJob = true } }
        #endif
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

    /// What stands around the list.
    private struct Shown: Equatable {
        let hosts: [HomeSections.HostLines]
        /// The limits he can do nothing about (`LimitStrip.homeLine`).
        let limit: String?
    }

    private func read() -> Shown {
        Shown(hosts: HomeSections.lines(HomeRows.inputs(model.registry.ordered, notes: slots.hostNotes)), limit: LimitStrip.homeLine(LimitStops.read(model.registry.ordered).lines))
    }

    private func keep(_ next: Shown) {
        if shown != next { shown = next }
    }

    /// The computers' lines, read under Observation off the body and kept only when one would draw differently: pushes
    /// that land together are read once.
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

/// A limit that is out while he can do nothing about it: one quiet line, whose press opens Usage. One he can press
/// something for is Needs You's alone.
private struct HomeLimitLine: View {
    let words: String
    @State private var usage = false

    var body: some View {
        Button { usage = true } label: {
            QuietNote(text: words)
                .frame(minHeight: Layout.rowHeight)
                .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .tcRow()
        .accessibilityIdentifier("home-limit")
        .sheet(isPresented: $usage) {
            NavigationStack {
                UsageScreen()
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { usage = false } } }
            }
        }
    }
}

/// Home's Masters row (Shell/MastersScreen.swift): the desktop rail's star, its name, and the needs-you mark at the
/// trailing edge only while some master needs him (`MastersPage.anyNeeds`), with no count. Always there, as the
/// desktop's rail row is; the page says when no master is at work.
struct MastersEntryRow: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.openRoute) private var openRoute
    @ScaledMetric(relativeTo: .subheadline) private var icon: CGFloat = Layout.glyphWidth

    var body: some View {
        let needs = MastersPage.anyNeeds(model.registry.mastersForShell, now: Int(Date().timeIntervalSince1970 * 1000))
        Button { (openRoute ?? navigator.open)(.masters) } label: {
            HStack(alignment: .top, spacing: Layout.rowGap) {
                Glyph(.star)
                    .foregroundStyle(.secondary)
                    .frame(width: icon, height: icon)
                Text("Masters")
                    .textStep(.title)
                    .lineLimit(1)
                Spacer(minLength: Layout.rowGap)
                if needs {
                    RailMark(kind: .needsYou)
                        .frame(height: icon)
                        .accessibilityLabel("A master needs you")
                }
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .deskRow("masters")
        .tcRow()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("home-masters")
    }
}

/// The one list as Home and the switcher draw it. Off the main actor whole: `Shapes.follow` compares two there.
nonisolated struct HomeFeed: Equatable, Sendable {
    let chats: WorkspaceRow
    let rows: [WorkspaceRow]
    /// What tells two rows of one name apart (`HomeSections.nameHints`): a computer's name or a folder.
    let hints: [String: String]
    /// The order to keep, once every computer in reach has listed.
    let order: [String]
    let settled: Bool
    let identity: WorkspaceIdentity

    init(_ input: Shapes.Input, _ shape: WorkspaceShape, order: [String]) {
        chats = shape.chats
        (rows, self.order) = shape.rows(saved: order)
        let names = Dictionary(input.hosts.map { ($0.environmentId, $0.name) }, uniquingKeysWith: { a, _ in a })
        hints = HomeSections.nameHints(rows) { names[$0] }
        settled = shape.settled
        identity = shape.identity
    }

    @MainActor static func now(_ registry: ClientRegistry) -> HomeFeed {
        let input = Shapes.input(registry)
        return HomeFeed(input, Shapes.shape(input), order: WorkspaceOrderStore.shared.order)
    }
}

/// One row of the one list: a job, a repo or Chats. The whole row pushes its page; a long press offers New Thread.
struct WorkspaceEntryRow: View {
    @Environment(AppModel.self) private var model
    @Environment(NewThreadPresenter.self) private var presenter
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.openRoute) private var openRoute
    let row: WorkspaceRow
    var hint: String?
    /// The detail belongs to this row (an iPad's alone).
    var marked = false

    var body: some View {
        Button { (openRoute ?? navigator.open)(.workspace(key: row.id)) } label: {
            WorkspaceRowLabel(row: row, hint: hint, offline: row.isAway(model.registry)).equatable()
        }
        .buttonStyle(.pressable)
        // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone;
        // a phone's row is `.plain`, nothing derived.
        .deskRow(row.id, selected: marked)
        .tcRow(DeskDevice.pad ? .selected(marked) : .plain)
        .contextMenu {
            Button("New Thread", icon: .squareAndPencil) { presenter.start(tab: row.id, place: nil) }
            if let lead = row.tab?.group.lead, let client = model.registry.client(lead.environmentId) {
                AwaySpaceItem(client: client, workspaceId: lead.workspace.id)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("workspace-\(row.id)")
    }
}

extension WorkspaceRow {
    /// With two or more computers, a row whose every computer is away reads quiet, as the desktop's tabs do.
    @MainActor func isAway(_ registry: ClientRegistry) -> Bool {
        registry.ordered.count > 1 && environmentIds.allSatisfy { registry.client($0)?.status.transport != .open }
    }
}

/// What a row of the one list says: its mark in the 20 pt glyph column (a job's sector dot, a repo's icon), its name
/// (medium while something in it is new to him or waits on him, muted while every computer of it is away), and at the
/// end its count. Diff-skipped, so a push that changes none of it draws nothing.
struct WorkspaceRowLabel: View, Equatable {
    @Environment(AppModel.self) private var model
    let row: WorkspaceRow
    let hint: String?
    let offline: Bool
    @ScaledMetric(relativeTo: .subheadline) private var icon: CGFloat = Layout.glyphWidth
    /// At accessibility sizes the name and its hint wrap rather than lose words.
    @Environment(\.dynamicTypeSize) private var typeSize

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.row == rhs.row && lhs.hint == rhs.hint && lhs.offline == rhs.offline
    }

    var body: some View {
        // Top-aligned with the mark and the count in a box one line tall: on a two-line row they sit on its first line.
        HStack(alignment: .top, spacing: Layout.rowGap) {
            mark
                .frame(width: icon, height: icon)
            VStack(alignment: .leading, spacing: 1) {
                Text(row.label)
                    .textStep(.title, weight: loud ? .medium : .regular, tint: offline ? Ink.muted : nil)
                    .lineLimit(typeSize.isAccessibilitySize ? CardMetrics.wrapLines : 1)
                if let hint {
                    Text(hint)
                        .textStep(.meta)
                        .lineLimit(typeSize.isAccessibilitySize ? CardMetrics.wrapLines : 1)
                        .truncationMode(.head)
                }
            }
            Spacer(minLength: Layout.rowGap)
            WorkspaceRowEnd(counts: row.counts)
                .frame(height: icon)
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
    }

    /// The desktop's weight rule: medium while unread or waiting on him, regular at rest.
    private var loud: Bool { row.counts.needs > 0 || row.counts.unread > 0 }

    @ViewBuilder
    private var mark: some View {
        if let group = row.tab?.group, group.isJob {
            SectorDot(sector: group.lead.workspace.sector)
        } else if let lead = row.tab?.group.lead, let client = model.registry.client(lead.environmentId) {
            WorkspaceIconView(client: client, workspace: lead.workspace, size: icon)
        } else if row.tab == nil {
            Glyph(.bubbleLeftAndBubbleRight)
                .foregroundStyle(.secondary)
        }
    }
}

/// The count that matters at a row's end: the threads that wait on him, alone; else the unread ones, then those at
/// work. One thread is its mark without a number.
struct WorkspaceRowEnd: View {
    let counts: WorkspaceThreads.Counts

    var body: some View {
        HStack(spacing: Layout.rowGap) {
            if counts.needs > 0 {
                count(counts.needs, .needsYou, "needs you", "need you")
            } else {
                if counts.unread > 0 { count(counts.unread, .unread, "unread", "unread") }
                if counts.working > 0 { count(counts.working, .working, "at work", "at work") }
            }
        }
    }

    private func count(_ n: Int, _ kind: RailMark.Kind, _ one: String, _ many: String) -> some View {
        HStack(spacing: Layout.tagGap) {
            if n > 1 {
                Text(n, format: .number)
                    .textStep(.stamp)
                    .contentTransition(.numericText())
            }
            RailMark(kind: kind)
        }
        .animation(Motion.numeric, value: n)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(n == 1 ? "1 thread \(one)" : "\(n) threads \(many)")
    }
}

/// A computer that lists nothing, while Home has no workspace at all: the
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

