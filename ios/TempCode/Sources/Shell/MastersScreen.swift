import SwiftUI
import TempCodeClient
import TempCodeContract

/// Masters (docs/IOS-DESIGN.md "Masters"): every master on every host in one
/// short list, by need and then by title (`MastersPage.pageRows`). A master
/// with nothing for him is two lines, its title and its status in its own
/// words; one that needs him lists those things under it, each one press. A
/// sub-master that needs him stands one step in. No headings, no counts, no
/// thread lists: the board is one press away. The feed is each host's
/// `batch.masters` (Client/Masters.swift), asked while the page shows.
struct MastersScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator

    var body: some View {
        let registry = model.registry
        let clients = registry.ordered
        let hosts = registry.mastersForShell
        Tick(every: MasterLayout.tick) { tick in
            let now = Int(tick.timeIntervalSince1970 * 1000)
            let rows = MastersPage.pageRows(hosts, now: now)
            let loading = TestHooks.action == "masters-bones"
                || MastersPage.loading(rowsEmpty: rows.isEmpty, hosts: clients.map { (transport: $0.status.transport, answered: $0.masters.answered) })
            List {
                if loading {
                    Bones {
                        VStack(spacing: 0) {
                            ForEach(MastersSample.rows) { MasterBlock(row: $0, now: MastersSample.now, host: MastersSample.host, open: { _, _ in }) }
                        }
                    }
                    .allowsHitTesting(false)
                    .tcRow()
                } else {
                    ForEach(rows) { row in
                        MasterBlock(row: row, now: now, host: facts(row.hostId), hostOf: facts, open: open)
                            .tcRow()
                    }
                }
            }
            .tcList()
            .overlay {
                if !loading, rows.isEmpty {
                    EmptyState("No masters at work", icon: .star)
                }
            }
            .animation(Motion.rowAppear, value: rows.map(\.id))
        }
        .refreshable { await registry.refreshMasters() }
        .navigationTitle("Masters")
        .tcTitle("Masters")
        .pageMeasure(.page)
        .listOnScreen("masters")
        .onAppear { registry.showMasters(true) }
        .onDisappear { registry.showMasters(false) }
        .accessibilityIdentifier("masters")
    }

    /// What a row reads of its host: its name, and whether its link is down (its rows are as last heard).
    private func facts(_ hostId: String) -> MasterHost {
        guard let client = model.registry.client(hostId) else { return MasterHost(name: hostId, down: false, mayRun: false, client: nil) }
        let down = client.status.transport != .open
        return MasterHost(name: client.environment.name, down: down, mayRun: !down && client.environment.allows(.operate), client: client)
    }

    /// A press on a master, or the batch thread that asks: that thread, over the page, on its own host. A press on
    /// a master also sees its failures, so they call him no more here.
    private func open(_ target: MastersPage.Target, master: Bool) {
        if master { model.registry.client(target.hostId)?.sawMaster(target.id) }
        navigator.detailStack.append(Route.thread(environmentId: target.hostId, sessionId: target.id, seq: nil))
    }
}

extension ClientRegistry {
    /// The empty proof gives the page and Home's needs-you mark the same feed.
    var mastersForShell: [HostMasters] {
        TestHooks.action == "masters-empty" ? [] : mastersByHost
    }
}

/// A host as the page reads it.
struct MasterHost {
    let name: String
    let down: Bool
    /// His key may send to the master and its link is up: Run again shows.
    let mayRun: Bool
    let client: EnvironmentClient?

    /// "No link to the box": the menu bar item's words where the age stood.
    var noLink: String { "No link to \(nameInLine(name))" }
}

/// One master: its title with its workspace after it, then its status with that status's age at the end. Under
/// it, only what only he can do, and a sub-master that needs him, one step in.
private struct MasterBlock: View {
    let row: MastersPage.PageRow
    let now: Int
    let host: MasterHost
    var hostOf: (String) -> MasterHost = { _ in MastersSample.host }
    let open: (MastersPage.Target, Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { open(.init(hostId: row.hostId, id: row.masterId), true) } label: {
                MasterLines(row: row, now: now, host: host)
            }
            .buttonStyle(.pressable)
            .accessibilityIdentifier("master-\(row.masterId)")
            ForEach(row.needs) { need in
                NeedLine(need: need, owner: row.masterId, ownerHost: host, hostOf: hostOf, open: open)
            }
            ForEach(row.subs) { sub in
                SubBlock(sub: sub, host: hostOf(sub.hostId), hostOf: hostOf, open: open)
            }
        }
    }
}

/// A master's two lines.
private struct MasterLines: View {
    let row: MastersPage.PageRow
    let now: Int
    let host: MasterHost
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Medium while the host's read mark is older than the master's news.
        let unread = host.client?.masters.briefs.first { $0.id == row.masterId }.map(MastersPage.unread) ?? false
        let lines = typeSize.isAccessibilitySize ? CardMetrics.wrapLines : 1
        VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
            // Large text: the workspace takes its own line rather than lose letters beside the title.
            let head = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: MasterLayout.lineGap)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.tagGap))
            head {
                Text(row.title)
                    .textStep(.title, weight: unread ? .medium : .regular, tint: host.down ? Ink.muted : nil)
                    .lineLimit(lines)
                    .layoutPriority(1)
                if let workspace = workspace {
                    Text(workspace)
                        .textStep(.title, tint: Ink.muted)
                        .lineLimit(lines)
                }
            }
            if typeSize.isAccessibilitySize {
                // Large text: the time takes its own line under the status, never a cut word.
                status(lines)
                if let when { Text(when).textStep(.stamp) }
            } else {
                HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                    status(lines)
                    Spacer(minLength: 0)
                    if let when {
                        Text(when)
                            .textStep(.stamp)
                            .lineLimit(1)
                            .numeric(when)
                    }
                }
            }
            // When its batch is expected done, in its board's own words: the time, and under it on its edge how
            // far it has slipped.
            if case .due(let time, let later)? = finish {
                Text("Done about \(Text(time).fontWeight(.medium))")
                    .foregroundStyle(Ink.foreground)
                    .font(TextStep.stamp.font)
                    .monospacedDigit()
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    .accessibilityIdentifier("master-finish-\(row.masterId)")
                if !later.isEmpty {
                    Text(later)
                        .textStep(.stamp)
                        .monospacedDigit()
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                }
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// Two lines at most, so a landed line or a long status ends on a word; at an accessibility size, the title's.
    private func status(_ lines: Int) -> some View {
        Text(row.line)
            .textStep(.meta, tint: row.mark == .failed && !host.down ? Tint.destructiveText : nil)
            .lineLimit(max(lines, MastersLook.statusLines))
    }

    /// The age of the status, or of the finish; a host out of reach says so there instead.
    private var when: String? {
        if host.down { return host.noLink }
        return row.at.map { MasterBoard.ageWords(ms: now - $0) }
    }

    /// When the master's batch is expected done, in its board's own words ("Done about 9:40 AM, 45 min later than
    /// planned"), while it is at work (`MastersPage.finish`); nil at rest, for a host out of reach, and for a time
    /// whose moment has passed.
    private var finish: MasterBoard.HeadFinish? {
        guard !host.down, let brief = host.client?.masters.briefs.first(where: { $0.id == row.masterId }), let eta = MastersPage.finish(HeldMaster(brief)) else { return nil }
        return MasterBoard.finish(at: eta.at, slip: eta.slip, now: now)
    }

    /// The master's workspace, as its host lists it; nothing while the host has not listed it.
    private var workspace: String? {
        guard let client = host.client, let meta = client.session(row.masterId) else { return nil }
        let id = meta.workspaceId ?? client.projects.first { $0.id == meta.projectId }?.workspaceId
        return client.workspaces.first { $0.id == id }?.name
    }
}

/// One thing only he can do, on one line with one press: it opens the master or the batch thread that asks; a
/// failed step's line is Run again where he may press it, and nothing else.
private struct NeedLine: View {
    let need: MastersPage.PageNeed
    let owner: String
    let ownerHost: MasterHost
    /// A sub-master's name: it leads the line, what it needs under it, as a batch thread that asks reads.
    var who: String? = nil
    let hostOf: (String) -> MasterHost
    let open: (MastersPage.Target, Bool) -> Void
    @State private var running = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .footnote) private var markWidth = GlyphMetrics.small

    var body: some View {
        let failed = need.kind == .step || need.kind == .failure
        let far = need.kind == .thread ? hostOf(need.open.hostId) : nil
        let detail = far?.down == true ? far?.noLink : need.detail
        let lastHeard = far?.down == true || ownerHost.down
        // Under a sub-master's name: what it needs, then an item's detail; its host out of reach says so last.
        let lines = who.map { _ in [need.title, detail, ownerHost.down ? ownerHost.noLink : nil].compactMap { $0 } } ?? [detail].compactMap { $0 }
        let words = HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            Glyph(failed ? .exclamationmarkCircle : .tcStatusNeedsYou, size: .small)
                .foregroundStyle(lastHeard ? Ink.muted : failed ? Tint.destructive : Tint.warning)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                Text(who ?? need.title)
                    .textStep(.title, tint: lastHeard ? Ink.muted : failed && who == nil ? Tint.destructiveText : nil)
                ForEach(lines.indices, id: \.self) { i in
                    Text(lines[i]).textStep(.meta, tint: failed && who != nil && i == 0 && !lastHeard ? Tint.destructiveText : nil)
                }
            }
            Spacer(minLength: 0)
        }
        if let step = need.step, ownerHost.mayRun, let client = ownerHost.client {
            let large = typeSize.isAccessibilitySize
            let layout = large
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowVertical))
                : AnyLayout(HStackLayout(alignment: .center, spacing: Layout.rowGap))
            layout {
                words
                Button {
                    running = true
                    Task {
                        try? await client.runStepAgain(masterId: owner, step: step)
                        running = false
                    }
                } label: {
                    if running { ProgressView() } else { Text("Run again") }
                }
                .tcButton(.secondary, size: .small)
                .disabled(running)
                .accessibilityIdentifier("run-again-\(owner)")
                .padding(.leading, large ? markWidth + Layout.rowGap : 0)
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
        } else {
            Button { open(need.open, need.kind != .thread) } label: {
                words
                    .padding(.vertical, Layout.rowVertical)
                    .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityElement(children: .combine)
        }
    }
}

/// A sub-master that needs him, one step in under its master: a line for each thing, its name leading.
private struct SubBlock: View {
    let sub: MastersPage.PageSub
    let host: MasterHost
    let hostOf: (String) -> MasterHost
    let open: (MastersPage.Target, Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(sub.needs) { need in
                NeedLine(need: need, owner: sub.masterId, ownerHost: host, who: sub.title, hostOf: hostOf, open: open)
            }
        }
        .padding(.leading, Layout.indent)
    }
}

/// The page's own numbers.
private enum MastersLook {
    /// A status line wraps once before it is cut.
    static let statusLines = 2
}

/// The bones' sample: three masters at work, the usual length of a status line.
private enum MastersSample {
    static let now = 60_000
    static let host = MasterHost(name: "", down: false, mayRun: false, client: nil)
    static let rows: [MastersPage.PageRow] = [
        .init(hostId: "", masterId: "a", title: "Docket Philosophy", tier: .working, mark: .working, line: "Four of nine have landed and the gate runs", at: 0),
        .init(hostId: "", masterId: "b", title: "Update 39 Master", tier: .working, mark: .working, line: "Landing the last three lanes, then the gate", at: 0),
        .init(hostId: "", masterId: "c", title: "Work workspaces", tier: .working, mark: .working, line: "Paused until the Mac is back", at: 0),
    ]
}
