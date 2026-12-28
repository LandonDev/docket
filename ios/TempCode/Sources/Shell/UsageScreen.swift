import SwiftUI
import TempCodeClient
import TempCodeContract

/// Settings → Usage: what the accounts have used, as the desktop's status line adds them up. One sum a provider over
/// every account and every computer, with its next refill in his own time; a press shows each account's own. The
/// limits that stopped threads stand first, with Resume.
struct UsageScreen: View {
    @Environment(AppModel.self) private var model
    /// The computers whose accounts were asked for over an open link.
    @State private var asked: Set<String> = []

    var body: some View {
        let clients = model.registry.ordered
        let now = Int(Date.now.timeIntervalSince1970 * 1000)
        let rows = Usage.rows(clients.compactMap(\.accounts.snapshot), now: now)
        let stops = LimitStops.read(clients)
        let open = clients.filter { $0.status.transport == .open }.map(\.environment.id)
        List {
            if !stops.lines.isEmpty {
                Section { HomeLimitStrip(stops: stops) } header: { SectionHeader("Stopped by a limit") }
            }
            if rows.isEmpty {
                switch Usage.blank(clients.map { (transport: $0.status.transport, asked: asked.contains($0.environment.id)) }) {
                case .reading:
                    Bones {
                        ForEach(0..<2, id: \.self) { _ in
                            UsageBlock(row: .sample, now: now)
                        }
                    }
                    .tcRow(.ruled)
                case .outOfReach: SectionNote("No computer is in reach.")
                case .none:
                    EmptyState("No Usage Yet", icon: .chartBarDocHorizontal, detail: "The accounts your computers sign in with show here.")
                        .tcRow()
                }
            }
            ForEach(rows) { row in
                Group {
                    if row.main?.parts.isEmpty == false {
                        NavigationLink {
                            UsageAccounts(provider: row.id).sidebarButtonPage()
                        } label: {
                            UsageBlock(row: row, now: now)
                        }
                    } else {
                        UsageBlock(row: row, now: now)
                    }
                }
                .accessibilityIdentifier("usage-\(row.id)")
                .tcRow(.ruled)
            }
        }
        .tcList()
        .pageMeasure(.page)
        .navigationTitle("Usage")
        .tcTitle("Usage")
        .accessibilityIdentifier("usage")
        .refreshable { await load(force: true) }
        // Again as each link opens: a read made before it fails at once.
        .task(id: open) {
            await load()
            if !Task.isCancelled { asked.formUnion(open) }
        }
    }

    private func load(force: Bool = false) async {
        await withTaskGroup(of: Void.self) { group in
            for client in model.registry.ordered { group.addTask { await client.loadAccounts(force: force) } }
        }
    }
}

/// One provider: its name and what is used of the whole, the bar with a length for each account, when the next one
/// refills, then its other limits, each a line and a bar of its own.
private struct UsageBlock: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let row: Usage.Provider
    let now: Int

    var body: some View {
        VStack(alignment: .leading, spacing: Layout.rowGap) {
            UsageLine(name: row.name, provider: ProviderId(rawValue: row.id), sum: row.main, warns: row.warns)
            VStack(alignment: .leading, spacing: 2) {
                ForEach(Array(Usage.notes(row, now: now).enumerated()), id: \.offset) { index, note in
                    Text(note).textStep(.meta, tint: index == 0 && row.out ? Tint.warningText : nil)
                }
            }
            ForEach(row.others) { sum in
                UsageLine(name: sum.name, sum: sum, warns: false)
            }
        }
        .monospacedDigit()
        .padding(.vertical, Layout.pageRowVertical)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A name, "896% of 1450%" and the bar under them.
private struct UsageLine: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let name: String
    /// The provider's own line: its mark, and its name a step heavier.
    var provider: ProviderId?
    let sum: Usage.Sum?
    let warns: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.rowGap))
            layout {
                HStack(alignment: .firstTextBaseline, spacing: ButtonMetrics.glyphGap) {
                    if let provider { ProviderGlyph(provider: provider, beside: .row).accessibilityHidden(true) }
                    Text(name).textStep(.title, weight: provider == nil ? nil : .medium)
                }
                if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                if let sum { Text(Usage.words(sum)).textStep(.meta, tint: warns ? Tint.warningText : nil) }
            }
            if let sum { UsageBar(parts: sum.parts, warns: warns) }
        }
    }
}

/// Every account on one bar: a length for what its plan counts, filled by its use.
private struct UsageBar: View {
    let parts: [Usage.Part]
    let warns: Bool

    var body: some View {
        Canvas { context, size in
            let whole = parts.reduce(0) { $0 + $1.weight }
            guard whole > 0 else { return }
            let gap = 1.0
            let room = max(0, size.width - gap * Double(parts.count - 1))
            var x = 0.0
            for part in parts {
                let width = room * part.weight / whole
                context.fill(Path(CGRect(x: x, y: 0, width: width, height: size.height)), with: .color(Surface.muted))
                context.fill(Path(CGRect(x: x, y: 0, width: width * part.used, height: size.height)), with: .color(warns ? Tint.warning : Ink.muted))
                x += width + gap
            }
        }
        .frame(height: Layout.meterHeight)
        .clipShape(Capsule())
        .accessibilityHidden(true)
    }
}

/// One provider's accounts: each one's plan, what it has used of its own week, when that refills, and its other limits.
struct UsageAccounts: View {
    @Environment(AppModel.self) private var model
    let provider: String

    var body: some View {
        let now = Int(Date.now.timeIntervalSince1970 * 1000)
        let row = Usage.rows(model.registry.ordered.compactMap(\.accounts.snapshot), now: now).first { $0.id == provider }
        List {
            if let row, let main = row.main {
                ForEach(main.parts) { part in
                    VStack(alignment: .leading, spacing: 6) {
                        AccountWords(part: part, others: Usage.others(part, in: row), now: now)
                        UsageBar(parts: [part], warns: false)
                    }
                    .padding(.vertical, Layout.pageRowVertical)
                    .accessibilityElement(children: .combine)
                    .tcRow(.ruled)
                }
            }
        }
        .monospacedDigit()
        .tcList()
        .pageMeasure(.page)
        .navigationTitle(row?.name ?? "Usage")
        .tcTitle(row?.name ?? "Usage")
        .accessibilityIdentifier("usage-accounts")
    }
}

private struct AccountWords: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let part: Usage.Part
    let others: String?
    let now: Int

    var body: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.rowGap))
        layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(part.name).textStep(.title)
                Text(Usage.line(part, now: now)).textStep(.meta)
                if let others { Text(others).textStep(.meta) }
            }
            if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
            Text(Usage.percent(part.used)).textStep(.title, tint: Ink.muted)
        }
    }
}

private extension Usage.Provider {
    /// The bones' shape: two limits, one line under the first.
    static var sample: Usage.Provider {
        let part = Usage.Part(id: "a", name: "Account", plan: "Plan", weight: 1, used: 0.5)
        let sum = Usage.Sum(name: "5 hours", used: 0.5, whole: 1, parts: [part])
        return Usage.Provider(id: "sample", name: "Provider", week: sum, hours: sum)
    }
}
