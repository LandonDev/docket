import SwiftUI
import TempCodeClient
import TempCodeContract

/// Away as the phone presses it: one state over every computer. A press goes to each computer in reach that takes
/// one from this phone; the linked ones pass it on to those that are not.
@MainActor
enum AwayPresses {
    /// The page's rows from every computer that has answered on this link; nil while none has.
    static func sheet(_ clients: [EnvironmentClient]) -> AwaySheet? {
        let hosts = clients.filter { $0.work.awayRead == .answered }.compactMap { client in
            client.work.away.map { snapshot in
                let decided = snapshot.decided.threads.compactMap { client.currentSession($0.sessionId) }
                return AwaySheet.Host(snapshot, places: client.work.awayPlaces, work: client.work.isOn, threads: Dictionary(decided.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }))
            }
        }
        return hosts.isEmpty ? nil : AwaySheet(hosts)
    }

    static func takers(_ clients: [EnvironmentClient]) -> [EnvironmentClient] {
        clients.filter { $0.status.transport == .open && $0.work.awayRead == .answered && $0.work.may(.awaySet) }
    }

    /// Sets every workspace, or the one `space` names. What refused is said by name.
    static func set(_ on: Bool, space: String? = nil, on clients: [EnvironmentClient]) async {
        var refused: [(name: String, why: String)] = []
        await withTaskGroup(of: (String, String)?.self) { group in
            for client in takers(clients) {
                group.addTask {
                    do {
                        try await client.work.setAway(on, space: space)
                        return nil
                    } catch {
                        return await (client.environment.name, ActionError.wrap(error).message)
                    }
                }
            }
            for await answer in group { if let answer { refused.append(answer) } }
        }
        guard let first = refused.min(by: { $0.name < $1.name }) else { return }
        FleetToastCenter.shared.post(message: "Away not changed on \(nameInLine(first.name)): \(first.why)")
    }
}

/// Away as one check item in a computer's menu: every workspace, with how many are away while not all are.
struct AwayMenuItem: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let clients = model.registry.ordered
        if let sheet = AwayPresses.sheet(clients) {
            Toggle(isOn: Binding(get: { sheet.all }, set: { on in Task { await AwayPresses.set(on, on: clients) } })) {
                // A menu draws a second line of the label as the item's subtitle.
                Label {
                    Text("Away")
                    if !sheet.all, sheet.some > 0 { Text("In \(sheet.some == 1 ? "1 workspace" : "\(sheet.some) workspaces")") }
                } icon: {
                    Image(icon: .moon)
                }
            }
            .disabled(AwayPresses.takers(clients).isEmpty)
            .accessibilityIdentifier("away-all")
        }
    }
}

/// Away for one workspace, in its row's menu.
struct AwaySpaceItem: View {
    @Environment(AppModel.self) private var model
    let client: EnvironmentClient
    let workspaceId: String

    var body: some View {
        let clients = model.registry.ordered
        if let key = client.work.awayPlaces.first(where: { $0.workspaceId == workspaceId })?.key,
           let sheet = AwayPresses.sheet(clients), let space = sheet.spaces.first(where: { $0.id == key }) {
            Toggle(isOn: Binding(get: { space.on }, set: { on in Task { await AwayPresses.set(on, space: key, on: clients) } })) {
                Label("Away", icon: .moon)
            }
            .disabled(sheet.held || AwayPresses.takers(clients).isEmpty)
        }
    }
}

/// Settings → Away: one switch over everything, then one for each workspace of any computer, then what was decided
/// without him. The computers keep one state among themselves, so no switch names a computer.
struct AwaySettingsScreen: View {
    @Environment(AppModel.self) private var model
    /// Where a pressed switch sits until the computers have answered, by workspace key; "" is the one over all.
    @State private var pressed: [String: Bool] = [:]

    var body: some View {
        let clients = model.registry.ordered
        let sheet = AwayPresses.sheet(clients)
        let locked = AwayPresses.takers(clients).isEmpty
        List {
            Section {
                if let sheet {
                    PageRow("All workspaces") {
                        flip("All workspaces", on: sheet.all, key: "").disabled(locked)
                    }
                    .tcRow(.ruled)
                    if let line = AwayWords.stretch(sheet, now: Int(Date.now.timeIntervalSince1970 * 1000)) {
                        NavigationLink { AwayHistoryScreen().sidebarButtonPage() } label: {
                            PageRow(sheet.on ? "Decided without you" : "Last time away", detail: line) { EmptyView() }
                        }
                        .accessibilityIdentifier("away-last")
                        .tcRow(.ruled)
                    }
                } else if waiting(clients) {
                    SettingsPlaceholderRows(labels: ["All workspaces"], toggles: true, look: .ruled)
                }
                SectionNote(lines: notes(clients, answered: sheet != nil, locked: locked))
                ForEach(failed(clients), id: \.environment.id) { client in
                    FailedRead(words: "\(nameAtStart(client.environment.name)) did not answer.", retry: { await client.work.readAway() }, identifier: "away-failed")
                }
            }
            if let sheet {
                Section {
                    ForEach(sheet.spaces) { space in
                        PageRow(space.name, detail: space.decided == 0 ? nil : space.decided == 1 ? "1 decision" : "\(space.decided) decisions") {
                            flip(space.name, on: space.on, key: space.id).disabled(locked || sheet.held)
                        }
                        .tcRow(.ruled)
                    }
                    if sheet.held { SectionNote(AwayWords.held) }
                } header: {
                    SectionHeader("Workspaces")
                }
            } else if waiting(clients) {
                Section {
                    SettingsPlaceholderRows(labels: ["Workspace", "Another one", "Chats"], toggles: true, look: .ruled)
                } header: {
                    SectionHeader("Workspaces")
                }
            }
        }
        .tcList()
        .pageMeasure(.page)
        .navigationTitle("Away")
        .tcTitle("Away")
        .accessibilityIdentifier("away-settings")
        // A workspace made since the link came up has its row too.
        .task { for client in clients { await client.work.readAwayPlaces() } }
    }

    private func flip(_ title: String, on: Bool, key: String) -> some View {
        Toggle(title, isOn: Binding(get: { pressed[key] ?? on }, set: { next in
            pressed[key] = next
            Task {
                await AwayPresses.set(next, space: key.isEmpty ? nil : key, on: model.registry.ordered)
                pressed[key] = nil
            }
        }))
        .labelsHidden()
        .accessibilityIdentifier("away-\(key.isEmpty ? "all" : key)")
    }

    private func waiting(_ clients: [EnvironmentClient]) -> Bool {
        clients.contains { SettingsView.awaySection($0) == .waiting }
    }

    private func failed(_ clients: [EnvironmentClient]) -> [EnvironmentClient] {
        clients.filter { if case .failed = SettingsView.awaySection($0) { true } else { false } }
    }

    private func notes(_ clients: [EnvironmentClient], answered: Bool, locked: Bool) -> [String] {
        var lines: [String] = []
        if answered {
            lines.append(AwayWords.footer)
            if locked { lines.append("\(ThisDevice.Opening.thisPhone) may not change Away.") }
        } else if !waiting(clients), failed(clients).isEmpty {
            lines.append("No computer is in reach.")
        }
        return lines
    }
}

/// What was decided without him, over every computer, newest first; a press opens the thread at that row.
struct AwayHistoryScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @State private var history = AwayHistory()
    /// The computers still to answer, and those that did not.
    @State private var reading = true
    @State private var unread: [String] = []
    @State private var readingMore = false

    var body: some View {
        let rows = history.rows
        List {
            if rows.isEmpty, reading {
                SettingsPlaceholderRows(labels: ["What it decided while you were away", "And another", "And a third"], look: .ruled)
            } else if rows.isEmpty, unread.isEmpty {
                EmptyState("Nothing Decided Yet", icon: .moon)
            }
            ForEach(days(rows), id: \.title) { day in
                Section {
                    ForEach(day.rows) { row in
                        Button {
                            navigator.open(.thread(environmentId: row.environmentId, sessionId: row.row.sessionId, seq: row.row.seq))
                        } label: {
                            AwayDecisionRow(row: row)
                        }
                        .buttonStyle(.pressable)
                        .tcRow(.ruled)
                    }
                } header: {
                    SectionHeader(day.title)
                }
            }
            if !unread.isEmpty, let line = OutboxModel.unreadLine(unread.map { model.registry.client($0)?.environment.name ?? "A computer" }) {
                FailedRead(words: line, retry: { await read(unread) }, identifier: "away-history-unread", insets: nil, tint: Tint.destructiveText)
            }
            if !history.more.isEmpty, !rows.isEmpty {
                // The end of what is read asks for the next pages as it comes on screen.
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: Layout.rowHeight)
                    .tcRow()
                    .onAppear { Task { await readMore() } }
                    .id(rows.count)
            }
        }
        .tcList()
        .pageMeasure(.page)
        .navigationTitle("Decided Without You")
        .tcTitle("Decided Without You")
        .accessibilityIdentifier("away-history")
        .task {
            await read(model.registry.ordered.filter { $0.status.lastHello?.features?.contains(AwayHistory.feature) == true }.map(\.environment.id))
            reading = false
        }
    }

    private func read(_ ids: [String], from: [String: AwayHistory.Cursor] = [:]) async {
        var missed: [String] = []
        await withTaskGroup(of: (String, AwayHistory.Page?).self) { group in
            for id in ids {
                guard let work = model.registry.client(id)?.work else { continue }
                let before = from[id]
                group.addTask { (id, try? await work.awayHistory(before: before)) }
            }
            for await (id, page) in group {
                if let page { history.take(id, page) } else { missed.append(id) }
            }
        }
        unread = unread.filter { !ids.contains($0) } + missed.sorted()
    }

    private func readMore() async {
        guard !readingMore else { return }
        readingMore = true
        defer { readingMore = false }
        // One computer's page may all be older than what another still holds back: read on until a row shows.
        let shown = history.rows.count
        while history.rows.count == shown, !Task.isCancelled {
            let more = history.more.filter { !unread.contains($0.environmentId) }
            guard !more.isEmpty else { return }
            await read(more.map(\.environmentId), from: Dictionary(more.map { ($0.environmentId, $0.before) }, uniquingKeysWith: { a, _ in a }))
        }
    }

    private func days(_ rows: [AwayHistory.Row]) -> [(title: String, rows: [AwayHistory.Row])] {
        var out: [(title: String, rows: [AwayHistory.Row])] = []
        let calendar = Calendar.current
        for row in rows {
            let date = Date(timeIntervalSince1970: Double(row.row.ts) / 1000)
            let title = calendar.isDateInToday(date) ? "Today" : calendar.isDateInYesterday(date) ? "Yesterday" : date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
            if out.last?.title == title { out[out.count - 1].rows.append(row) } else { out.append((title, [row])) }
        }
        return out
    }
}

private struct AwayDecisionRow: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let row: AwayHistory.Row

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(words)
                .textStep(.title)
                .fixedSize(horizontal: false, vertical: true)
            let stamp = Text(Date(timeIntervalSince1970: Double(row.row.ts) / 1000).formatted(date: .omitted, time: .shortened))
            if typeSize.isAccessibilitySize {
                Text(row.place).textStep(.meta)
                stamp.textStep(.stamp)
            } else {
                HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                    Text(row.place).textStep(.meta).lineLimit(1)
                    Spacer(minLength: 0)
                    stamp.textStep(.stamp)
                }
            }
        }
        .padding(.vertical, Layout.pageRowVertical)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// "Allowed: npm test"; a decision is its own words.
    private var words: String { row.label.map { "\($0): \(row.row.away.text)" } ?? row.row.away.text }
}
