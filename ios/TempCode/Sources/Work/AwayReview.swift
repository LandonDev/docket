import SwiftUI
import TempCodeClient
import TempCodeContract
import UserNotifications

/// Away from computer on the phone (phone-outbox.html, "Back from Away"):
/// a check item in the host menu, one notice when it ends, and the review,
/// sorted by what he must do: held sends with their verb, what failed, each
/// thread's decisions, then each write on his files with Undo.

/// Away as check items in the host menu, beside the fleet switches: Away for Code and Away for Work, each
/// with the decisions its threads made this stretch under its name; one Away for a host one release behind
/// (`AwayKinds.switches`).
struct AwayMenuItem: View {
    let client: EnvironmentClient

    var body: some View {
        let threads = client.listedSessions
        ForEach(client.work.awaySwitches { id in threads.first { $0.id == id }?.scope }) { item in
            Toggle(isOn: Binding(
                get: { item.on },
                set: { on in
                    Task {
                        do { try await client.work.setAway(item.kind, on) } catch {
                            FleetToastCenter.shared.post(message: "Away not changed: \(ActionError.wrap(error).message)")
                        }
                    }
                }
            )) {
                // A menu draws a second line of the label as the item's subtitle.
                Label {
                    Text(item.title)
                    if let tally = item.tally { Text(tally) }
                } icon: {
                    Image(icon: Self.glyph(item.kind))
                }
            }
            .disabled(!client.work.may(.awaySet))
            .accessibilityIdentifier("away-\(item.id)")
        }
    }

    /// The kind's glyph, as the tab its threads live in draws it: Home's house for Code, Work's briefcase; the
    /// moon for an older host's one switch.
    private static func glyph(_ kind: AwayKinds.Kind?) -> Icon {
        switch kind {
        case .code: .house
        case .work: .briefcase
        case nil: .moon
        }
    }
}

/// What every host's ended stretch adds up to, for the notice.
@MainActor
enum AwayEnds {
    static func ended(_ clients: [EnvironmentClient]) -> [EnvironmentClient] {
        clients.filter { $0.work.awayEnd != nil }
    }

    static func counts(_ clients: [EnvironmentClient]) -> OutboxModel.AwayCounts {
        let work = clients.filter(\.work.isOn)
        let items = work.flatMap(\.work.items)
        return OutboxModel.AwayCounts(
            held: items.count { $0.state != .failed },
            failed: items.count { $0.state == .failed },
            decided: ended(clients).compactMap(\.work.awayEnd).flatMap(\.decided.threads).reduce(0) { $0 + $1.count }
        )
    }

    /// When the notice last lit the phone.
    private static var told = Date.distantPast

    /// The lock screen's one notice when the app is not in front: "Away ended", what waits. Each computer ends its
    /// stretch as it hears of it, so for ten minutes a later one's word takes the notice's place and lights nothing.
    static func notify(_ line: String) {
        let again = Date.now.timeIntervalSince(told) < 600
        if !again { told = .now }
        let content = UNMutableNotificationContent()
        content.title = "Away ended"
        content.body = line
        content.threadIdentifier = "tc.away"
        content.interruptionLevel = again ? .passive : .active
        let request = UNNotificationRequest(identifier: "tc.away.end", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request)
    }
}

/// Home's note while an end waits to be reviewed: one line and Review.
struct AwayEndNote: View {
    @Environment(AppModel.self) private var model
    @State private var reviewing = false

    var body: some View {
        let clients = model.registry.ordered
        if !AwayEnds.ended(clients).isEmpty {
            QuietNote(text: "Away ended. " + (OutboxModel.awayLine(AwayEnds.counts(clients)) ?? "Nothing waits for you."), action: ("Review", { reviewing = true }))
                .tcRow()
                .accessibilityIdentifier("away-ended")
                .sheet(isPresented: $reviewing, onDismiss: { for client in clients { client.work.reviewedAway() } }) {
                    AwayReviewSheet()
                }
                #if DEBUG
                .task { if TestHooks.sheet == "away" { try? await Task.sleep(for: .seconds(1)); reviewing = true } }
                #endif
        }
    }
}

/// The review, as a document sheet: the span, then Held, Failed, Decided
/// without you, Written on your files, each left out when empty.
struct AwayReviewSheet: View {
    /// The kind glyph's column grows with the glyph, as the type does.
    @ScaledMetric(relativeTo: .footnote) private var glyph = Layout.glyphWidth
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(ShellNavigator.self) private var navigator
    @State private var written: [(environmentId: String, result: WorkResult)] = []
    /// Still reading each host's writes: Written shows its spinner, and nothing says "Nothing happened" yet.
    @State private var reading = true
    /// Hosts whose writes did not come back: named under Written with Try Again, which reads them alone.
    @State private var unread: [String] = []
    @State private var undoing: Set<String> = []
    /// A batch's Undo the host refused because it grew since it was drawn: its words, on its row until he presses again.
    @State private var refused: [String: String] = [:]

    var body: some View {
        let clients = model.registry.ordered
        let ends = AwayEnds.ended(clients)
        let entries = OutboxEntries.of(clients)
        let held = entries.filter { $0.item.state != .failed }
        let failed = entries.filter { $0.item.state == .failed }
        let decided = ends.flatMap { client in client.work.awayEnd?.decided.threads.map { (client: client, thread: $0) } ?? [] }
        NavigationStack {
            List {
                if let span = span(ends) {
                    Text(span)
                        .textStep(.meta)
                        .padding(.vertical, Layout.rowVertical)
                        .tcRow()
                }
                if !held.isEmpty {
                    Section { ForEach(held) { heldRow($0) } } header: { SectionHeader("Held") }
                }
                if !failed.isEmpty {
                    Section { ForEach(failed) { heldRow($0) } } header: { SectionHeader("Failed") }
                }
                if !decided.isEmpty {
                    Section {
                        ForEach(decided, id: \.thread.sessionId) { row in
                            Button {
                                dismiss()
                                navigator.open(.thread(environmentId: row.client.environment.id, sessionId: row.thread.sessionId, seq: nil))
                            } label: {
                                HStack {
                                    Text(row.client.listedSessions.first { $0.id == row.thread.sessionId }?.title ?? "A thread")
                                        .textStep(.title)
                                        .lineLimit(1)
                                    Spacer(minLength: 8)
                                    Text(row.thread.count == 1 ? "1 decision" : "\(row.thread.count) decisions")
                                        .textStep(.stamp)
                                }
                                .frame(minHeight: Layout.rowHeight)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.pressable)
                            .tcRow()
                        }
                    } header: {
                        SectionHeader("Decided without you")
                    }
                }
                if reading || !written.isEmpty || !unread.isEmpty {
                    Section {
                        if reading {
                            ProgressView()
                                .frame(maxWidth: .infinity, minHeight: Layout.rowHeight)
                                .accessibilityLabel("Reading what was written")
                                .tcRow()
                        }
                        ForEach(written, id: \.result.id) { row in
                            let words = ResultRules.lines(row.result)
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(words.title)
                                        .textStep(.title)
                                        .lineLimit(2)
                                    if let account = row.result.account {
                                        Text(account).textStep(.meta).lineLimit(1)
                                    }
                                    // What an Undo left, under the row's own words with the right word leading it:
                                    // "Undo unconfirmed: …" claims nothing either way (Sol R10-S2).
                                    if let line = words.line {
                                        Text(line)
                                            .textStep(.meta)
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                    if let line = refused[row.result.id] {
                                        Text(line)
                                            .textStep(.meta, tint: Tint.destructiveText)
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                                Spacer(minLength: 8)
                                if let word = ResultRules.undoneWord(row.result) {
                                    Text(word).textStep(.stamp)
                                } else if row.result.undo != nil {
                                    Button(row.result.undo?.label ?? "Undo") { Task { await undo(row) } }
                                        .tcButton(.secondary, size: .small)
                                        .disabled(undoing.contains(row.result.id))
                                }
                            }
                            .padding(.vertical, Layout.rowVertical)
                            .frame(minHeight: Layout.rowHeight)
                            .tcRow(.ruled)
                        }
                        // A partial read says so, by host, in the house failed row: Try Again reads the hosts that
                        // did not answer, the row and its spinner staying until they do.
                        if !reading, let line = OutboxModel.unreadLine(unread.map { id in clients.first { $0.environment.id == id }?.environment.name ?? "A host" }) {
                            FailedRead(words: line, retry: { await reread(ends) }, identifier: "away-unread", insets: nil, tint: Tint.destructiveText)
                        }
                    } header: {
                        SectionHeader("Written on your files")
                    }
                }
                if !reading, unread.isEmpty, held.isEmpty, failed.isEmpty, decided.isEmpty, written.isEmpty {
                    Text("Nothing happened while you were away.")
                        .textStep(.meta)
                        .padding(.vertical, Layout.rowVertical)
                        .tcRow()
                }
                Section {
                } footer: {
                    // On the column's ground, never the system's footer band (`tcFooter`).
                    Group {
                        Text("Away never sends a held item.").textStep(.meta)
                    }
                    .tcFooter()
                }
            }
            .tcList()
            .navigationTitle("While You Were Away")
            .tcTitle("While You Were Away")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .task { await loadWritten(ends) }
            // An Undo he runs on his desktop reaches the open sheet (Sol R12-S3): when a host's Results change, or
            // its link comes back with a push the phone missed, its listed rows are read again by id. The first
            // load's end joins the stamp (Sol R14-O2): a push that lands while the list is still loading rereads
            // once the rows exist, so no row keeps an Undo the desktop already ran.
            .task(id: "\(reading)|" + clients.map { "\($0.environment.id):\($0.work.resultsRev):\($0.work.linkUps)" }.joined(separator: "|")) { await refresh() }
        }
        .tcSheet(.document)
        .accessibilityIdentifier("away-review")
    }

    /// The listed rows, read again by id per host (`work.outbox.results` with `ids`): each row the host answers for
    /// takes its fresh Result, so a stamp or a gone Undo drawn elsewhere lands here too. A host that does not answer
    /// leaves its rows as listed; the batch-count guard still reads what is drawn now.
    private func refresh() async {
        guard !reading, !written.isEmpty else { return }
        for id in Set(written.map(\.environmentId)) {
            guard let client = model.registry.client(id) else { continue }
            let listed = written.filter { $0.environmentId == id }.map(\.result.id)
            guard let fresh = try? await client.work.results(ids: listed) else { continue }
            written = written.map { $0.environmentId == id ? ($0.environmentId, OutboxModel.refreshed($0.result, from: fresh)) : $0 }
        }
    }

    /// A held row: what it does and its verb, which opens the item.
    private func heldRow(_ entry: OutboxModel.Entry) -> some View {
        Button {
            dismiss()
            // Over the Outbox, so Send returns to the list and its Undo (ShellNavigator.openHeld).
            Task { await navigator.openHeld(.outboxItem(environmentId: entry.environmentId, ref: OutboxModel.key(entry.item.ref))) }
        } label: {
            // A failed send leads with the failure mark and gives its reason under the title; its kind glyph never
            // turns red. The verb stays trailing on the title's first line.
            let failed = entry.item.state == .failed
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                Group {
                    if failed {
                        Glyph(.exclamationmarkCircle).foregroundStyle(Tint.destructive)
                    } else {
                        Glyph(WorkGlyph.icon(entry.item.kind)).foregroundStyle(Ink.muted)
                    }
                }
                .frame(width: glyph)
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(entry.item.summary)
                            .textStep(.title)
                            .lineLimit(1)
                        Spacer(minLength: 8)
                        // The verb says what the item does, muted: the row opens the item, it does not send.
                        Text(OutboxModel.pressWord(entry.item, fallback: entry.item.verb))
                            .textStep(.meta)
                    }
                    if failed, let reason = OutboxModel.rowWords(entry.item).line {
                        Text(reason)
                            .textStep(.meta, tint: Tint.destructiveText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .tcRow()
    }

    /// "5:40 PM to 9:55 PM": the widest stretch any host was away.
    private func span(_ ends: [EnvironmentClient]) -> String? {
        let all = ends.compactMap(\.work.awayEnd)
        guard let since = all.map(\.since).min(), let until = all.map(\.until).max() else { return nil }
        let from = Date(timeIntervalSince1970: Double(since) / 1000)
        let to = Date(timeIntervalSince1970: Double(until) / 1000)
        let time = Date.FormatStyle(date: .omitted, time: .shortened)
        return Calendar.current.isDate(from, inSameDayAs: to)
            ? "\(from.formatted(time)) to \(to.formatted(time))"
            : "\(from.formatted(.dateTime.month(.abbreviated).day().hour().minute())) to \(to.formatted(time))"
    }

    /// Every Work host's writes in the stretch, newest first: a host reached through another reads Away
    /// on its carrier's lane, so the widest span the ended hosts give stands for all of them. Cut at the
    /// moment he came back and never a send (`OutboxModel.awayWrites`); a host that does not answer is
    /// named, never read as having written nothing.
    private func loadWritten(_ ends: [EnvironmentClient]) async {
        defer { reading = false }
        await read(model.registry.ordered.filter(\.work.isOn).map(\.environment.id), ends: ends)
    }

    /// Reads again only the hosts that did not answer.
    private func reread(_ ends: [EnvironmentClient]) async {
        await read(unread, ends: ends)
    }

    private func read(_ hosts: [String], ends: [EnvironmentClient]) async {
        let stretches = ends.compactMap(\.work.awayEnd)
        guard let since = stretches.map(\.since).min(), let until = stretches.map(\.until).max() else { return }
        var rows = written
        var missed: [String] = []
        for id in hosts {
            guard let client = model.registry.client(id) else { continue }
            do {
                rows += OutboxModel.awayWrites(try await client.work.results(since: since), until: until).map { (id, $0) }
            } catch {
                missed.append(id)
            }
        }
        written = rows.sorted { $0.result.createdAt > $1.result.createdAt }
        // The hosts asked are named again only once they answered, so a second try keeps its line in place.
        unread = unread.filter { !hosts.contains($0) } + missed
    }

    private func undo(_ row: (environmentId: String, result: WorkResult)) async {
        guard let client = model.registry.client(row.environmentId) else { return }
        undoing.insert(row.result.id)
        refused[row.result.id] = nil
        defer { undoing.remove(row.result.id) }
        // Undo acts outward again: the link and the owner's check first, under the key frozen before it.
        let key = PressGates.key(client.environment, revoked: client.work.keyRevoked)
        if let line = await PressGates.shared.pass(client, .outboxUndo, ref: row.result.id, rev: String(row.result.createdAt), reason: "Undo \(row.result.summary)") {
            return FleetToastCenter.shared.post(message: line)
        }
        do {
            let undone = try await client.work.undo(row.result, key: key)
            if let index = written.firstIndex(where: { $0.result.id == undone.id }) { written[index].result = undone }
        } catch {
            let message = ActionError.wrap(error).message
            // A batch that grew since it was drawn: said on its row, and that host's writes read again so he sees what it holds now.
            guard let line = ResultRules.onRow(message) else { return FleetToastCenter.shared.post(message: "Not undone: \(message)") }
            refused[row.result.id] = line
            written.removeAll { $0.environmentId == row.environmentId }
            await read([row.environmentId], ends: AwayEnds.ended(model.registry.ordered))
        }
    }
}
