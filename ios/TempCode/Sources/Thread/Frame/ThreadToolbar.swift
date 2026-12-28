import SwiftUI
import TempCodeClient
import TempCodeContract

/// The toolbar's way into the subagents, the desktop's agents cue
/// (`AgentsCue`): while any subagent works, waits or is queued at any depth
/// (a master's batch is its board's), the loudest live state's glyph
/// (waiting's amber dot, else working's dot, else the queued ring) and the
/// live count beside it, amber while one needs you. Working is the still
/// dot while the thread's own turn runs (one moving mark on screen), a
/// spinner otherwise. With nothing live, the agents glyph alone. The glyph
/// and the count cross-fade; the press dims. In a vertical bar
/// (`\.tcVerticalBar`, the Duo's inner display in landscape) the glyph
/// stands alone: the system shows no custom view vertically, and the count
/// stays in the accessibility label.
struct AgentsButton: View {
    let cue: AgentsCue?
    /// The glyph with nothing live, a dot on it, and what a reader hears then: the phone's one way in to the thread's
    /// things (`ThingsButton`) wears the same cue.
    var rest: Icon = .person2
    var dot = false
    var name = "Agents"
    var identifier = "thread-agents"
    let action: () -> Void
    @Environment(\.tcVerticalBar) private var verticalBar

    var body: some View {
        Button(action: action) {
            HStack(spacing: TranscriptMetrics.wordGap) {
                glyph
                    .transition(.opacity)
                    .id(cue?.state)
                if let cue, !verticalBar {
                    Text("\(cue.waiting > 0 ? cue.waiting : cue.total)")
                        .font(.footnote)
                        .foregroundStyle(cue.state == .waiting ? AnyShapeStyle(Tint.warningText) : AnyShapeStyle(.primary))
                        .numeric(cue.total)
                        .transition(.opacity)
                }
            }
            .animation(Motion.crossFade, value: cue)
            .frame(minWidth: TranscriptMetrics.hitArea, minHeight: TranscriptMetrics.hitArea)
        }
        .buttonStyle(.pressableStatic)
        .accessibilityLabel(cue?.line ?? name)
        .accessibilityIdentifier(identifier)
    }

    @ViewBuilder private var glyph: some View {
        switch cue?.state {
        case .waiting?:
            Circle().fill(Tint.warning).frame(width: TranscriptMetrics.stepDot, height: TranscriptMetrics.stepDot)
                .frame(width: TranscriptMetrics.glyphSlot, height: TranscriptMetrics.glyphSlot)
        case .working?:
            if cue?.still == true {
                Circle().fill(.secondary).frame(width: TranscriptMetrics.stepDot, height: TranscriptMetrics.stepDot)
                    .frame(width: TranscriptMetrics.glyphSlot, height: TranscriptMetrics.glyphSlot)
            } else {
                ProgressView().controlSize(.mini)
            }
        case .queued?:
            Glyph(.circleDashed, size: .small)
                .foregroundStyle(Ink.muted)
        case nil:
            Glyph(rest, size: .large)
                .overlay(alignment: .topTrailing) {
                    if dot {
                        Circle()
                            .fill(Ink.foreground)
                            .frame(width: NotesStyles.dot, height: NotesStyles.dot)
                            .offset(x: NotesStyles.dotX, y: NotesStyles.dotY)
                    }
                }
        }
    }
}

/// The agents button where the bar draws it, with its own read of the thread's children: whether it shows
/// (`SegmentRules.showsAgents`, `PanelBar.showsAgents`) and its cue. A subagent's meta moves while it works,
/// several times a minute; read here, each push runs this view and not the screen.
struct AgentsSlot: View {
    let client: EnvironmentClient
    let sessionId: String
    let segments: [ThreadSegment]
    let frame: ShellFrame
    let action: () -> Void

    var body: some View {
        if PanelBar.showsAgents(frame: frame, agents: SegmentRules.showsAgents(children: client.children(of: sessionId).count, segments: segments)) {
            AgentsButton(cue: client.agentsCue(of: sessionId), action: action)
        }
    }
}

extension View {
    /// Writes `\.tcVerticalBar` for a toolbar item's content from the system's `toolbarVerticalEdge` (27.1),
    /// reading that one key. The kit's `tcVerticalBarFromSystem` reads the whole environment, so every
    /// environment write above the bar (focus, the keyboard, a transition) ran the trailing group again. Before
    /// 27.1 no bar is vertical and nothing is read: the key keeps its default, false.
    /// `stands` hears it too, as the item first draws and whenever the bar turns.
    @ViewBuilder
    func threadVerticalBar(stands: Binding<Bool>? = nil) -> some View {
        if #available(iOS 27.1, *) {
            modifier(VerticalBarKey(stands: stands))
        } else {
            self
        }
    }
}

/// The one environment key the vertical bar's rule needs (`Duo.inVerticalBar`).
@available(iOS 27.1, *)
private struct VerticalBarKey: ViewModifier {
    let stands: Binding<Bool>?
    @Environment(\.toolbarVerticalEdge) private var edge

    func body(content: Content) -> some View {
        content.environment(\.tcVerticalBar, edge != nil)
            .onChange(of: edge != nil, initial: true) { _, now in
                guard let stands else { return }
                Duo.barStood = now
                if stands.wrappedValue != now { stands.wrappedValue = now }
            }
    }
}

/// The ellipsis menu, its items in `ThreadMenuItem.items`' order: the
/// reason a lesser key cannot act (first, when there is one), Rename, then
/// in a project's shell "Account…" (the account chip's sheet, since the shell
/// has no subtitle for the chip), Move to, Pin, the master pin (with New master from
/// this… under it on a pinned master), slot (d) for the
/// fleet switches and Resources (thread 20), then a divider and Archive
/// (roots). A subagent moves with its parent. Failures
/// go to `onFailure` and the screen's "Couldn't do that" alert.
struct ThreadMenu: View {
    let client: EnvironmentClient
    let session: SessionMeta
    var inShell = false
    let onRename: () -> Void
    let onFailure: (String) -> Void
    /// iPad panel: a way into a panel section (`PanelCue`); true when the desk's panel took it, else the menu opens
    /// its own sheet as it does on the phone.
    var onCue: ((PanelCue.Way) -> Bool)? = nil
    /// New master from this… on a pinned master: the screen opens its sheet (`NewMasterSheet`).
    var onNewMaster: (() -> Void)? = nil
    /// The iPad proof's `sheet` notes are written in the desk alone.
    @Environment(\.shellFrame) private var frame
    /// Slot (d), thread 20: the Resources sheet and the archive prompt the menu opens.
    @Environment(AppModel.self) private var app
    @State private var moving: MoveThreadSheet.Pick?
    @State private var showResources = false
    @State private var archiving: MasterArchiveConfirmationSheet.Target?
    @State private var showAccount = false
    /// A Work thread's Results (milestone 46).
    @State private var showResults = false

    /// The shell's navigator, for the Prototypes page a prototype's menu pushes.
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?

    private var block: ActionBlock? { client.operateBlock }
    private var root: Bool { session.parentId == nil }
    private var routed: Bool { client.accountScope(session) != nil }

    var body: some View {
        Menu {
            blockLine
            ForEach(ThreadMenuItem.items(root: root, inShell: inShell, routed: routed, sheeted: !DeskDevice.pad), id: \.self) { item in
                switch item {
                case .rename: renameItem
                case .account:
                    Button { showAccount = true } label: { Label("Account…", icon: .personCropCircle) }
                case .move: moveMenu
                case .pin: pinItem
                case .master:
                    MasterPinButton(client: client, session: session, onFailure: onFailure)
                    if let onNewMaster, MasterSuccessor.offered(session, mayCreate: client.environment.allows(.operate)) {
                        Button(action: onNewMaster) { Label(MasterSuccessor.menuLabel, icon: .arrowshapeTurnUpRight) }
                            .disabled(block != nil)
                    }
                case .fleet: fleetSection
                case .resources: resourcesItem
                case .archive:
                    Divider()
                    archiveItem
                }
            }
            if root, session.threadType == .prototype, let projectId = session.projectId, let navigator {
                Button { navigator.detailStack.append(Route.prototypes(environmentId: client.environment.id, projectId: projectId)) } label: {
                    Label("Prototypes", icon: .rectangleSplit3x1)
                }
            }
            // The phone's sheet of the thread's things holds them (ThreadThingsSheet.swift).
            if DeskDevice.pad, root, session.scope == .work {
                Button { if onCue?(.results) != true { showResults = true } } label: { Label("Results", icon: .arrowUturnBackwardCircle) }
            }
        } label: {
            Glyph(.ellipsis, size: .large)
                .frame(minWidth: 44, minHeight: 44)
        }
        .buttonStyle(.pressableStatic)
        .accessibilityLabel("More")
        .accessibilityIdentifier("thread-menu")
        .sheet(item: $moving) { MoveThreadSheet(pick: $0) }
        .task(id: moveBox?.environment.id) {
            await moveBox?.extras.run(.moveTargets)
        }
        .sheet(isPresented: $showResources) { ResourcesSheet(client: client, sessionId: session.id) }
        .sheet(isPresented: $showAccount) { AccountMenu(client: client, session: session) }
        .sheet(isPresented: $showResults) { ResultsSheet(client: client, sessionId: session.id) }
        .task(id: inShell ? client.status.transport : nil) {
            // The chip loads the accounts and the catalog; in the shell the menu
            // does, since the snapshot is what says a harness has logins to show.
            guard inShell, client.status.transport == .open else { return }
            async let catalog = client.loadCatalog()
            await client.loadAccounts()
            _ = await catalog
            #if DEBUG
            if TestHooks.open == "account", routed { showAccount = true }
            #endif
        }
        .sheet(item: $archiving) { MasterArchiveConfirmationSheet(target: $0) }
        #if DEBUG
        // iPad proof: the sheet up through a live cycle (`sheet`), in the desk alone.
        .onChange(of: showResources) { _, now in if frame.isDesk { LayoutProbe.note("sheet", now ? "resources" : "none") } }
        // The pad cycles launch with it up (`TC_SHEET=resources`): a window that becomes a desk with it up says so too.
        .onChange(of: frame.isDesk) { _, desk in if desk, showResources { LayoutProbe.note("sheet", "resources") } }
        .onChange(of: showResults) { _, now in if frame.isDesk { LayoutProbe.note("sheet", now ? "results" : "none") } }
        .onChange(of: showAccount) { _, now in if frame.isDesk { LayoutProbe.note("sheet", now ? "account" : "none") } }
        #endif
        .task {
            // DEBUG proof: `TC_TEST_SHEET=resources` opens the sheet.
            guard root, let sheet = TestHooks.sheet else { return }
            if sheet == "resources" { showResources = true }
            if sheet == "results", DeskDevice.pad { showResults = true }
        }
    }

    /// Slot (d), thread 20: Start now or Resume for this root's state, then the
    /// fleet switches of its project (else its host).
    @ViewBuilder private var fleetSection: some View {
        RowStateActions(client: client, meta: session, onFailure: onFailure)
        FleetSwitchRows(client: client, scope: FleetSwitches.scope(of: session, client: client), showsBlock: false)
    }

    @ViewBuilder private var resourcesItem: some View {
        Button {
            showResources = true
        } label: {
            Label("Resources…", icon: .shippingbox)
        }
    }

    /// Why the actions below are disabled, when they are.
    @ViewBuilder private var blockLine: some View {
        if let block {
            Text(block.text(now: Date().timeIntervalSince1970 * 1000))
        }
    }

    @ViewBuilder private var renameItem: some View {
        Button(action: onRename) {
            Label("Rename…", icon: .pencil)
        }
        .disabled(block != nil)
    }

    private var moveBox: EnvironmentClient? {
        let registry = app.registry
        let box = registry.carrier(of: client.environment.id) ?? registry.ordered.first {
            !$0.environment.isRelayed && registry.platform($0.environment.id) == "linux"
        }
        guard let box, box.environment.allows(.admin) else { return nil }
        return box
    }

    @ViewBuilder private var moveMenu: some View {
        if let box = moveBox {
            let from = client.environment.id
            let targets = ThreadMove.targets(from: from, box: box.environment, fleet: box.extras.fleet)
            if !targets.isEmpty {
                let reason = ThreadMove.blocker(session, sending: client.thread(session.id)?.dock.sending == true,
                                                looksPinned: client.looks(of: session.id)?.doc?.looks.isEmpty == false)
                    ?? (box.status.transport == .open ? nil : "the box is not connected")
                Menu {
                    ForEach(targets) { target in
                        Button {
                            moving = .init(box: box, sessionId: session.id, from: from, target: target, work: session.scope == .work)
                        } label: {
                            Text(target.name)
                            if let reason { Text(reason) }
                        }
                        .disabled(reason != nil)
                    }
                } label: {
                    Label("Move to", icon: .arrowshapeTurnUpRight)
                }
            }
        }
    }

    @ViewBuilder private var pinItem: some View {
        Button {
            act { try await client.setPinned(session.id, !session.pinned) }
        } label: {
            Label(session.pinned ? "Unpin" : "Pin", icon: session.pinned ? .pinSlash : .pin)
        }
        .disabled(block != nil)
    }

    /// Ask only when the host finds work in the batch.
    @ViewBuilder private var archiveItem: some View {
        Button(role: session.archived ? nil : .destructive) {
            act {
                if session.archived {
                    if let note = try await client.setArchived(session.id, false) { FleetToastCenter.shared.post(note: note) }
                } else {
                    try await ArchivePrompt.archive(client, session) { archiving = $0 }
                }
            }
        } label: {
            Label(session.archived ? "Unarchive" : "Archive", icon: session.archived ? .trayAndArrowUp : .archivebox)
        }
        .disabled(block != nil)
    }

    private func act(_ body: @escaping () async throws -> Void) {
        Task {
            do {
                try await body()
            } catch {
                onFailure(ActionError.wrap(error).message)
            }
        }
    }
}

private struct MoveThreadSheet: View {
    struct Pick: Identifiable {
        let box: EnvironmentClient
        let sessionId: String
        let from: String
        let target: ThreadMove.Target
        let work: Bool
        var id: String { target.id }
    }

    let pick: Pick
    @Environment(\.dismiss) private var dismiss
    @State private var parts = [ThreadMove.checking]
    @State private var failure: String?
    @State private var busy = false
    @State private var contentHeight: CGFloat = 220
    @ScaledMetric(relativeTo: .body) private var chrome: CGFloat = 60

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 8) {
                Text("Move this thread to \(nameInLine(pick.target.name))?")
                    .textStep(.screen)
                    .fixedSize(horizontal: false, vertical: true)
                if !pick.work {
                    ForEach(parts, id: \.self) { part in
                        Text(part).textStep(.meta).fixedSize(horizontal: false, vertical: true)
                    }
                }
                if let failure {
                    Text(failure).textStep(.meta, tint: Tint.destructiveText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                WideButton("Move", prominent: true, busy: busy) { move() }
                    .disabled(busy)
                    .padding(.top, 16)
            }
            .padding(Layout.textEdge)
            .frame(maxWidth: .infinity, alignment: .top)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(busy)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
        }
        .tcSheet(.confirm, fitted: contentHeight + chrome)
        .interactiveDismissDisabled(busy)
        .task {
            if !pick.work { parts = await pick.box.previewMove(pick.sessionId, from: pick.from) }
        }
    }

    private func move() {
        guard !busy else { return }
        busy = true
        failure = nil
        Task {
            defer { busy = false }
            do {
                try await pick.box.moveThread(pick.sessionId, from: pick.from, to: pick.target.id)
                dismiss()
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}
