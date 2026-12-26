import SwiftUI
import TempCodeClient
import TempCodeContract

/// Masters (docs/IOS-DESIGN.md "Masters"): every master on every host in one
/// short list, by need and then by title (`MastersPage.pageRows`). A master
/// with nothing for him is two lines, its title and its status in its own
/// words; one that needs him lists those things under it, each one press. A
/// sub-master that needs him stands one step in. One count, of its threads at
/// work, and when its batch is done; no headings and no thread lists: the
/// board is one press away. The feed is each host's
/// `batch.masters` (Client/Masters.swift), asked while the page shows.
struct MastersScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @State private var orderFailure: MasterOrderFailure?

    var body: some View {
        masterList
        // A link change can replace the failed step's row while its alert is up.
        .alert(
            orderFailure?.title ?? "",
            isPresented: Binding(get: { orderFailure != nil }, set: { if !$0 { orderFailure = nil } }),
            presenting: orderFailure
        ) { (failure: MasterOrderFailure) in
            Button("OK", role: .cancel) {
                guard let target = failure.chat else { return }
                ThreadScreenModel.land(target.id, on: .chat)
                self.open(target, master: true)
            }
        } message: { (failure: MasterOrderFailure) in
            Text(failure.words)
        }
        .refreshable { await model.registry.refreshMasters() }
        .navigationTitle("Masters")
        .tcTitle("Masters")
        .pageMeasure(.page)
        .listOnScreen("masters")
        .onAppear { model.registry.showMasters(true) }
        .onDisappear { model.registry.showMasters(false) }
        .accessibilityIdentifier("masters")
    }

    private var masterList: some View {
        let registry = model.registry
        let clients = registry.ordered
        let hosts = registry.mastersForShell
        return Tick(every: MasterLayout.tick) { tick in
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
                        MasterBlock(row: row, now: now, host: facts(row.hostId), hostOf: facts, open: open, onFailure: showOrderFailure)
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
    }

    private func showOrderFailure(_ failure: MasterOrderFailure) {
        orderFailure = failure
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

private struct MasterOrderFailure {
    let title: String
    let words: String
    let chat: MastersPage.Target?
}

/// A host as the page reads it.
struct MasterHost {
    let name: String
    let down: Bool
    /// His key may send to the master and its link is up: Run again shows.
    let mayRun: Bool
    let client: EnvironmentClient?

    /// "The box is offline", "Mac mini is asleep": its one state's sentence where the age stood, as the menu bar's.
    var noLink: String {
        guard let state = client?.hostState, !state.link.takesWork else { return HostState(name: name, link: .offline(since: nil, why: nil)).words().sentence }
        return state.words().sentence
    }
}

/// One master: its title with its workspace after it, then its status with that status's age at the end. Under
/// it, only what only he can do, and a sub-master that needs him, one step in.
private struct MasterBlock: View {
    let row: MastersPage.PageRow
    let now: Int
    let host: MasterHost
    var hostOf: (String) -> MasterHost = { _ in MastersSample.host }
    let open: (MastersPage.Target, Bool) -> Void
    var onFailure: (MasterOrderFailure) -> Void = { _ in }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { open(.init(hostId: row.hostId, id: row.masterId), true) } label: {
                MasterLines(row: row, now: now, host: host)
            }
            .buttonStyle(.pressable)
            .accessibilityIdentifier("master-\(row.masterId)")
            ForEach(row.needs) { need in
                NeedLine(need: need, owner: row.masterId, ownerHost: host, hostOf: hostOf, open: open, onFailure: onFailure)
            }
            ForEach(row.subs) { sub in
                SubBlock(sub: sub, host: hostOf(sub.hostId), hostOf: hostOf, open: open, onFailure: onFailure)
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
        // At an accessibility size the name and the status wrap whole: a cut there loses words no scroll brings back.
        let lines: Int? = typeSize.isAccessibilitySize ? nil : 1
        VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
            // The workspace stands on the trailing edge over the time, in the time's step: one column of quiet facts
            // that keeps its edge on every row, never trailing the title wherever its words end. Large text: it
            // takes its own line under the title rather than lose letters beside it.
            let large = typeSize.isAccessibilitySize
            let head = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: MasterLayout.lineGap)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.rowGap))
            head {
                Text(row.title)
                    .textStep(.title, weight: unread ? .medium : .regular, tint: host.down ? Ink.muted : nil)
                    .lineLimit(lines)
                    .layoutPriority(1)
                if let workspace = workspace {
                    if !large { Spacer(minLength: 0) }
                    Text(workspace)
                        .textStep(large ? .title : .stamp, tint: Ink.muted)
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
                            .monospacedDigit()
                    }
                }
            }
            // When its batch is expected done, in its board's own words: the time, and under it on its edge how
            // far it has slipped.
            // Before it, how many of its threads are at work.
            if let facts = facts {
                facts
                    .foregroundStyle(Ink.foreground)
                    .font(TextStep.stamp.font)
                    .monospacedDigit()
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    .accessibilityIdentifier("master-finish-\(row.masterId)")
                if case .due(_, let later)? = finish, !later.isEmpty {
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

    /// Two lines at most, so a landed line or a long status ends on a word; whole at an accessibility size.
    private func status(_ lines: Int?) -> some View {
        Text(row.line)
            .textStep(.meta, tint: row.mark == .failed && !host.down ? Tint.destructiveText : nil)
            .lineLimit(lines == nil ? nil : MastersLook.statusLines)
    }

    /// The age of the status, or of the finish; a host out of reach says so there instead.
    private var when: String? {
        if host.down { return host.noLink }
        // The board's own words for a status's age ("33 min ago"), as its head and Updates say it.
        return row.at.map { MasterBoard.agoWords(ms: now - $0) }
    }

    /// When the master's batch is expected done, in its board's own words ("Done about 9:40 AM, 45 min later than
    /// planned"), while it is at work (`MastersPage.finish`); nil at rest, for a host out of reach, and for a time
    /// whose moment has passed.
    private var finish: MasterBoard.HeadFinish? {
        guard !host.down, let eta = row.eta else { return nil }
        return MasterBoard.finish(at: eta.at, slip: eta.slip, now: now)
    }

    /// "3 working, done about 9:40 AM"; either alone where the other is not known. A host out of reach says neither.
    private var facts: Text? {
        let working = host.down || row.working == 0 ? nil : "\(row.working) working"
        guard case .due(let time, _)? = finish else { return working.map { Text($0) } }
        let at = Text(time).fontWeight(.medium)
        return working.map { Text("\($0), done about \(at)") } ?? Text("Done about \(at)")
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
    let onFailure: (MasterOrderFailure) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .footnote) private var markWidth = GlyphMetrics.small

    var body: some View {
        let failed = need.kind == .step || need.kind == .failure
        let far = need.kind == .thread ? hostOf(need.open.hostId) : nil
        let detail = far?.down == true ? far?.noLink : need.detail
        let lastHeard = far?.down == true || ownerHost.down
        // Under a sub-master's name: what it needs, then an item's detail; its host out of reach says so last.
        let lines = NeedLineText.keyed(who.map { _ in [need.title, detail, ownerHost.down ? ownerHost.noLink : nil].compactMap { $0 } } ?? [detail].compactMap { $0 })
        let words = HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            Glyph(failed ? .exclamationmarkCircle : .tcStatusNeedsYou, size: .small)
                .foregroundStyle(lastHeard ? Ink.muted : failed ? Tint.destructive : Tint.warning)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                Text(who ?? need.title)
                    .textStep(.title, tint: lastHeard ? Ink.muted : failed && who == nil ? Tint.destructiveText : nil)
                // Each line by its words (a repeat by its place too), so a line that shifts moves rather than morphs.
                ForEach(Array(lines.enumerated()), id: \.element.lineId) { i, line in
                    Text(line.text).textStep(.meta, tint: failed && who != nil && i == 0 && !lastHeard ? Tint.destructiveText : nil)
                }
            }
            Spacer(minLength: 0)
        }
        Group {
            if let step = need.step, ownerHost.mayRun, let client = ownerHost.client {
                let large = typeSize.isAccessibilitySize
                let layout = large
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowVertical))
                    : AnyLayout(HStackLayout(alignment: .center, spacing: Layout.rowGap))
                layout {
                    words
                    // The order's one receipt, which the board reads too (`EnvironmentClient.orders`): it outlives this line.
                    let key = OrderReceipts.Key(masterId: owner, ask: .step(step))
                    let look = client.orders.look(key, asked: true, now: Int(Date.now.timeIntervalSince1970 * 1000))
                    Button {
                        // Not confirmed: no second order; the press opens the master to check.
                        if look.line != nil { return open(need.open, true) }
                        Task {
                            // Taken: the step's failure leaves the page. Refused: it stays, and he is told why; the host's
                            // "answer the question first" opens the master, where the card is. No answer: not confirmed.
                            switch await client.runStepAgain(masterId: owner, step: step) {
                            case .refused(let words)?:
                                let opensChat = OrderReceipts.opensMaster(words) || words == OrderReceipts.unconfirmedLine
                                let chat = opensChat ? need.open : nil
                                onFailure(MasterOrderFailure(title: "Couldn't do that", words: words, chat: chat))
                            case .unconfirmed?:
                                onFailure(MasterOrderFailure(title: "Couldn't confirm it", words: OrderReceipts.unconfirmedLine, chat: need.open))
                            case .taken?, nil:
                                break
                            }
                        }
                    } label: {
                        if case .pending? = client.orders.state(key) { ProgressView() } else { Text(look.title ?? "Run again") }
                    }
                    .tcButton(.secondary, size: .small)
                    .disabled(look.rests && look.line == nil)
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
}

/// A sub-master that needs him, one step in under its master: a line for each thing, its name leading.
private struct SubBlock: View {
    let sub: MastersPage.PageSub
    let host: MasterHost
    let hostOf: (String) -> MasterHost
    let open: (MastersPage.Target, Bool) -> Void
    let onFailure: (MasterOrderFailure) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(sub.needs) { need in
                NeedLine(need: need, owner: sub.masterId, ownerHost: host, who: sub.title, hostOf: hostOf, open: open, onFailure: onFailure)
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

/// One of a need's lines with its id: the words, and for a line that repeats an earlier one, its place as well.
private struct NeedLineText {
    let text: String
    let lineId: String

    static func keyed(_ texts: [String]) -> [NeedLineText] {
        var seen = Set<String>()
        return texts.enumerated().map { i, text in
            NeedLineText(text: text, lineId: seen.insert(text).inserted ? text : "\(text)\u{1f}\(i)")
        }
    }
}
