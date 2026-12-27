import SwiftUI
import TempCodeClient
import TempCodeContract

// The phone's Computers as the desktop's Computers place has them (plan two's J2; docs/IOS-DESIGN.md "The fleet on
// the phone"): every computer's sentence on the list, and on its page its updates, its sync and its load. The fleet
// is read from the box, the one host that knows every computer (`hosts.facts`, `sync.status`, `fleet.wants`); each
// computer's agent apps are its own `doctor.get`, over the relay where it is reached through the box. Words:
// TempCodeClient's FleetWords.swift.

/// The client that answers for the fleet: the box (a paired host that is not a Mac), else the first host paired
/// here; nil with none.
@MainActor
func fleetSource(_ registry: ClientRegistry) -> EnvironmentClient? {
    let paired = registry.ordered.filter { !$0.environment.isRelayed }
    return paired.first { !isMacHost($0) } ?? paired.first
}

/// Whether `entry` is the box itself: the answering host's own row, when the box answers.
@MainActor
func isBoxEntry(_ entry: HostEntry?, source: EnvironmentClient?) -> Bool {
    guard let entry, entry.own == true, let source else { return false }
    return !isMacHost(source)
}

/// Keeps the fleet fresh while the Computers list or a computer's page is on screen (`HostExtras.run(.fleet)`); the
/// last to leave tells the box to stop pushing the facts here.
struct FleetPoller: View {
    let source: EnvironmentClient?

    var body: some View {
        // A background of the list: no size of its own to name.
        Color.clear
            .task(id: source?.environment.id) {
                guard let source else { return }
                await source.extras.run(.fleet)
            }
            .accessibilityHidden(true)
    }
}

/// The sentence under a computer's name: its facts joined with commas, the last dropping whole while the line has no
/// room (the desktop's `BarSentence`). Destructive while its state waits on him.
struct ComputerSentenceLine: View {
    let facts: [String]
    var tint: Color?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            // At accessibility sizes the whole sentence wraps rather than lose a fact.
            Text(facts.joined(separator: ", "))
                .textStep(.meta, tint: tint)
                .lineLimit(3)
        } else {
            ViewThatFits(in: .horizontal) {
                ForEach((1...max(1, facts.count)).reversed(), id: \.self) { n in
                    Text(facts.prefix(n).joined(separator: ", "))
                        .textStep(.meta, tint: tint)
                        .lineLimit(1)
                        .fixedSize()
                }
            }
            .accessibilityLabel(facts.joined(separator: ", "))
        }
    }
}

// MARK: - Updates

/// A computer's Updates: Docket (on a Mac or a PC; the box's is its Build section) and each agent app it has, the
/// newer version after an arrow, a manual install's command to copy, the spinner while a want is open; then
/// Update… (what one press does here, in the Update all sheet) or Cancel Update while one is open.
struct ComputerUpdatesSection: View {
    let client: EnvironmentClient
    let source: EnvironmentClient?
    @Environment(AppModel.self) private var model
    @State private var updating = false
    @State private var actionError: String?

    var body: some View {
        let id = client.environment.id
        let fleet = source?.extras.fleet
        let entry = fleet?.hosts?[id]
        let box = isBoxEntry(entry, source: source)
        // A computer this app cannot speak to (it needs an update) still takes one through the box.
        let online = client.hostState.link.takesWork || entry?.link == .up
        let want = fleet?.wants?.wants[id]
        let apps = client.extras.apps
        let docket = box ? nil : UpdateWords.docket(entry?.facts.docket, want: want, online: online)
        let lines = [docket].compactMap { $0 } + FleetItem.apps.compactMap { UpdateWords.app($0, apps?[$0], want: want, online: online) }
        let admin = source.map { HostExtrasAccess.update.allowed($0.environment) } ?? false
        let plan = source.map { UpdatePlan.make(planComputers(source: $0, registry: model.registry), when: .idle, holds: fleet?.wants?.holds ?? [], only: id, docket: !box) }
        let held = UpdateWords.held(fleet?.wants?.holds ?? [], environmentId: id) { other in fleet?.hosts?[other]?.name ?? "another computer" }
        if source != nil {
            Section {
                ForEach(lines, id: \.item) { line in
                    UpdateLineRow(line: line)
                }
                if apps == nil, client.extras.appsError == nil, online {
                    LookingRow()
                }
                if admin, want != nil {
                    Button("Cancel Update") { cancel() }
                        .tcButton(.secondary, fill: true)
                        .padding(.vertical, Layout.pageRowVertical)
                        .tcRow()
                } else if admin, let plan, !plan.targets.isEmpty {
                    Button("Update…") { updating = true }
                        .tcButton(.secondary, fill: true)
                        .padding(.vertical, Layout.pageRowVertical)
                        .accessibilityIdentifier("computer-update")
                        .tcRow()
                }
                RowErrorLine(message: $actionError)
                SectionNote(lines: FooterLines.join([held, admin ? nil : HostExtrasAccess.update.reason, client.extras.appsError]))
            } header: {
                // The box's Docket is its Build section's Updates row; here are its agent apps alone.
                SectionHeader(box ? "Agent apps" : "Updates")
            }
            .sheet(isPresented: $updating) {
                if let source { UpdateAllSheet(source: source, only: id, docket: !box) }
            }
        }
    }

    private func cancel() {
        guard let source else { return }
        let id = client.environment.id
        Task {
            do {
                try await source.extras.cancelUpdate(environmentId: id)
            } catch {
                withAnimation(Motion.rowAppear) { actionError = ActionError.wrap(error).message }
            }
        }
    }
}

/// One item: its name with the line under it (where a want stands, why it is by hand, its command to copy) and the
/// version trailing, muted and tabular, the spinner before it while it updates.
struct UpdateLineRow: View {
    let line: UpdateLine

    var body: some View {
        // The value beside the name while both fit, else under it (PageRow's rule): a long build never squeezes the name.
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: Layout.pageRowGap) {
                lines.frame(maxWidth: .infinity, alignment: .leading)
                value.fixedSize()
            }
            VStack(alignment: .leading, spacing: 2) {
                lines
                value
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, Layout.pageRowVertical)
        .frame(minHeight: Layout.rowHeight)
        .animation(Motion.crossFade, value: line)
        .accessibilityElement(children: .combine)
        .tcRow(.ruled)
    }

    private var lines: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(line.item.name)
                .textStep(.title)
                .fixedSize()
            if let note = line.note {
                Text(note)
                    .textStep(.meta)
                    .lineLimit(2)
                    .contentTransition(.opacity)
            }
            if let command = line.command {
                // Selectable: a long press copies it.
                MonoLine(command, truncation: .middle)
                    .foregroundStyle(Ink.muted)
            }
        }
    }

    private var value: some View {
        HStack(spacing: ButtonMetrics.glyphGap) {
            if line.updating {
                ProgressView().controlSize(.mini)
            }
            Text(line.value ?? "—")
                .textStep(.title, tint: Ink.muted)
                .monospacedDigit()
                .lineLimit(1)
        }
    }
}

/// Every computer the box knows, as the update plan reads it, in his order.
@MainActor
func planComputers(source: EnvironmentClient, registry: ClientRegistry) -> [PlanComputer] {
    let fleet = source.extras.fleet
    guard let hosts = fleet.hosts else { return [] }
    let ordered = fleet.order.compactMap { hosts[$0] } + hosts.values.filter { !fleet.order.contains($0.environmentId) }.sorted { $0.name < $1.name }
    let master = MasterReleaseWatcher.shared.release
    return ordered.map { entry in
        let box = isBoxEntry(entry, source: source)
        let docket = entry.facts.docket
        let newer: String? = if box {
            (DriftLine.behind(master: master?.release, running: entry.build?.release) ?? 0) > 0 ? master?.version : nil
        } else {
            switch docket?.update?.phase {
            case .failed?, nil: nil
            default: docket?.update?.quick == true ? "quick update" : docket?.update?.version
            }
        }
        return PlanComputer(
            environmentId: entry.environmentId,
            name: entry.name,
            kind: PlanComputer.kind(entry.kind, box: box),
            online: entry.link == .up,
            docketVersion: docket?.version ?? entry.build?.version,
            docketNewer: newer,
            canUpdate: box || docket?.whenIdle != nil,
            apps: registry.client(entry.environmentId)?.extras.apps.map(PlanApp.of),
            running: entry.facts.threads?.running ?? 0
        )
    }
}

/// Update all… and a page's Update…: what one press does on each computer, what is skipped and why, how many running
/// threads pause, and Docket's one choice, when idle or now. The prose is the sheet, as tall as what it says; the
/// agent apps of every computer that answers are read again at the open, so the plan is the one he sees.
struct UpdateAllSheet: View {
    let source: EnvironmentClient
    var only: String?
    var docket = true
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var when: Methods.FleetUpdateRun.Params.Target.Docket.When = .idle
    @State private var busy = false
    @State private var error: String?
    @State private var contentHeight: CGFloat = 320
    @ScaledMetric(relativeTo: .body) private var chrome: CGFloat = 60

    var body: some View {
        let fleet = source.extras.fleet
        let plan = UpdatePlan.make(planComputers(source: source, registry: model.registry), when: when, holds: fleet.wants?.holds ?? [], only: only, docket: docket)
        let name = only.flatMap { fleet.hosts?[$0]?.name }
        let movesDocket = plan.targets.contains { $0.docket != nil }
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(name.map { "Update \($0)?" } ?? "Update every computer?")
                        .textStep(.screen)
                        .fixedSize(horizontal: false, vertical: true)
                    if plan.targets.isEmpty {
                        Text(only == nil ? "Every computer is up to date." : "It is up to date.")
                            .textStep(.meta)
                    }
                    ForEach(plan.rows.filter { !$0.changes.isEmpty || !$0.skipped.isEmpty }, id: \.environmentId) { row in
                        VStack(alignment: .leading, spacing: 2) {
                            if only == nil {
                                Text(row.name).textStep(.title)
                            }
                            ForEach(row.changes, id: \.self) { Text($0).textStep(.meta, tint: Ink.foreground) }
                            ForEach(row.skipped, id: \.self) { Text($0).textStep(.meta) }
                            if row.later, !row.changes.isEmpty {
                                Text("Offline: it updates when it is back").textStep(.meta)
                            }
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    if movesDocket {
                        Picker("Docket", selection: $when) {
                            Text("When Idle").tag(Methods.FleetUpdateRun.Params.Target.Docket.When.idle)
                            Text("Now").tag(Methods.FleetUpdateRun.Params.Target.Docket.When.now)
                        }
                        .pickerStyle(.segmented)
                        .padding(.top, 4)
                        // Idle installs wait for a moment with no thread running; only Now pauses any.
                        if when == .now, let pauses = plan.pausesWords {
                            Text(pauses).textStep(.meta)
                        }
                    }
                    if let error {
                        Text(error).textStep(.meta, tint: Tint.destructiveText)
                    }
                    if !plan.targets.isEmpty {
                        WideButton("Update", prominent: true, busy: busy) { Task { await run(plan.targets) } }
                            .disabled(busy)
                            .padding(.top, 16)
                    }
                }
                .padding(Layout.textEdge)
                .frame(maxWidth: .infinity, alignment: .top)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
        }
        .tcSheet(.confirm, fitted: contentHeight + chrome)
        .interactiveDismissDisabled(busy)
        .task {
            // Each computer's agent apps, read now: the plan names only what it knows to be behind.
            let ids = only.map { [$0] } ?? Array((fleet.hosts ?? [:]).keys)
            await withTaskGroup(of: Void.self) { group in
                for id in ids {
                    guard let client = model.registry.client(id), client.status.transport == .open else { continue }
                    group.addTask { await client.extras.refreshApps() }
                }
            }
        }
    }

    private func run(_ targets: [Methods.FleetUpdateRun.Params.Target]) async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await source.extras.runUpdate(targets)
            dismiss()
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}

// MARK: - Sync

/// A computer's sync, one record a kind as the box folds them: the kind, its state with when it last went through
/// (destructive when it needs him), the spinner while a round runs; then Sync Now. What is off says nothing; a
/// computer with nothing on says "Nothing syncs".
struct ComputerSyncSection: View {
    let environmentId: String
    let source: EnvironmentClient?
    @State private var actionError: String?

    var body: some View {
        if let source, let computer = source.extras.fleet.sync?[environmentId], !computer.records.isEmpty {
            let fleet = source.extras.fleet
            let records = computer.records.filter { $0.state != .off }
            let admin = HostExtrasAccess.sync.allowed(source.environment)
            let syncing = fleet.syncingAll || fleet.syncing.contains(environmentId)
            Section {
                if records.isEmpty {
                    Text("Nothing syncs")
                        .textStep(.title, tint: Ink.muted)
                        .frame(minHeight: Layout.rowHeight)
                        .tcRow(.ruled)
                }
                // One timeline per row: a List splits a ForEach into rows, not a single view holding one.
                ForEach(records, id: \.kind) { record in
                    Tick(every: 30) { tick in
                        SyncRecordRow(record: record, now: tick.timeIntervalSince1970 * 1000, syncing: syncing || record.state == .syncing)
                    }
                    .tcRow(.ruled)
                }
                if admin, !records.isEmpty {
                    Button(syncing ? "Syncing…" : "Sync Now") { syncNow() }
                        .tcButton(.secondary, fill: true)
                        .disabled(syncing || computer.link != .up)
                        .animation(Motion.crossFade, value: syncing)
                        .padding(.vertical, Layout.pageRowVertical)
                        .tcRow()
                }
                RowErrorLine(message: $actionError)
                if !admin { SectionNote(HostExtrasAccess.sync.reason) }
            } header: {
                SectionHeader("Sync")
            }
        }
    }

    private func syncNow() {
        guard let source else { return }
        let id = environmentId
        Task {
            do {
                try await source.extras.syncNow(host: id)
            } catch {
                withAnimation(Motion.rowAppear) { actionError = ActionError.wrap(error).message }
            }
        }
    }
}

struct SyncRecordRow: View {
    let record: SyncRecord
    let now: Double
    let syncing: Bool

    var body: some View {
        let line = SyncRecordWords.line(record, now: now)
        HStack(spacing: Layout.pageRowGap) {
            VStack(alignment: .leading, spacing: 2) {
                Text(SyncRecordWords.kind(record.kind))
                    .textStep(.title)
                Text(line)
                    .textStep(.meta, tint: SyncRecordWords.needsHim(record) ? Tint.destructive : nil)
                    .lineLimit(3)
                    .contentTransition(.opacity)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if syncing {
                ProgressView().controlSize(.mini).transition(.opacity)
            }
        }
        .padding(.vertical, Layout.pageRowVertical)
        .frame(minHeight: Layout.rowHeight)
        .animation(Motion.crossFade, value: line)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Load

/// What the computer runs and how busy it is, from its facts: threads, CPU and memory. Absent while it says none.
struct ComputerLoadSection: View {
    let entry: HostEntry?

    var body: some View {
        let facts = entry?.facts
        if facts?.threads != nil || facts?.load != nil {
            Section {
                if let t = facts?.threads {
                    PageRow("Threads", value: ComputerSentence.threadsWords(running: t.running, waiting: t.waiting, cap: t.cap))
                        .monospacedDigit()
                        .tcRow(.ruled)
                }
                if let load = facts?.load {
                    if let cpu = ComputerSentence.cpuWords(cpu: load.cpu, cores: load.cores) {
                        PageRow("CPU", value: cpu)
                            .monospacedDigit()
                            .tcRow(.ruled)
                    }
                    PageRow("Memory", value: ComputerSentence.memoryWords(used: load.memUsed, total: load.memTotal))
                        .monospacedDigit()
                        .tcRow(.ruled)
                }
            } header: {
                SectionHeader("Load")
            }
        }
    }
}

/// What runs there, thread by thread, heaviest first, then Docket itself and the other programs (the desktop's
/// Running list on a computer's page). A press opens the thread. Absent on a computer from before the call.
struct ComputerRunningSection: View {
    let client: EnvironmentClient
    @Environment(ShellNavigator.self) private var navigator
    @State private var all = false

    /// The rows at first: a glance; the rest behind one press.
    private static let first = 6

    var body: some View {
        if let report = client.extras.running {
            let groups = RunningList.groups(report)
            let shown = all ? groups : Array(groups.prefix(Self.first))
            Section {
                ForEach(shown) { group in
                    Button { navigator.open(.thread(environmentId: client.environment.id, sessionId: group.id, seq: nil)) } label: {
                        RunningRow(title: group.title, line: group.line(now: report.at), bad: group.bad != nil, cost: RunningList.cost(cpu: group.cpu, memory: group.memory))
                    }
                    .buttonStyle(.pressable)
                    .tcRow(.ruled)
                }
                if groups.count > shown.count {
                    Button { all = true } label: { PageRow("\(groups.count - shown.count) More") { EmptyView() } }
                        .buttonStyle(.pressable)
                        .tcRow(.ruled)
                }
                ForEach(RunningList.rest(report)) { line in
                    RunningRow(title: line.name, line: nil, bad: false, cost: RunningList.cost(cpu: line.cpu, memory: line.memory))
                        .tcRow(.ruled)
                }
            } header: {
                SectionHeader("Running")
            }
        }
    }
}

private struct RunningRow: View {
    let title: String
    let line: String?
    let bad: Bool
    let cost: String
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.pageRowGap))
        layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).textStep(.title).lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                if let line {
                    Text(line).textStep(.meta, tint: bad ? Tint.destructiveText : nil).lineLimit(2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(cost)
                .textStep(.meta)
                .monospacedDigit()
                .fixedSize()
        }
        .padding(.vertical, Layout.pageRowVertical)
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// What a computer does now: its load, then what runs there. On every computer's page, reached straight or through
/// another, above its updates.
struct ComputerNowSections: View {
    let client: EnvironmentClient
    @Environment(AppModel.self) private var model

    var body: some View {
        ComputerLoadSection(entry: fleetSource(model.registry)?.extras.fleet.hosts?[client.environment.id])
        ComputerRunningSection(client: client)
    }
}

/// The page's fleet sections, in order, for a paired computer's page and a relayed one's alike.
struct ComputerFleetSections: View {
    let client: EnvironmentClient
    @Environment(AppModel.self) private var model

    var body: some View {
        let source = fleetSource(model.registry)
        ComputerUpdatesSection(client: client, source: source)
        ComputerSyncSection(environmentId: client.environment.id, source: source)
    }
}
