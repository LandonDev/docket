import SwiftUI
import TempCodeClient
import TempCodeContract

/// What a thread created (docs/box.md "Thread resources"): one group per
/// host the rows live on, each row the label, its identifier in mono, the
/// state word when it has one, and Remove. The ledger's push is the truth: a
/// row leaves when the host says it is gone, not when the button was tapped.
struct ResourcesSheet: View {
    let client: EnvironmentClient
    let sessionId: String
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var confirming: ThreadResource?
    @State private var confirmingAll = false
    @State private var failure: String?
    @State private var appeared = false

    var body: some View {
        let rows = client.resources.bySession[sessionId] ?? []
        let live = rows.filter { $0.removedAt == nil }
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let block = client.operateBlock {
                        Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                            .textStep(.meta)
                            .padding(.horizontal, Layout.textEdge)
                            .padding(.top, 12)
                    }
                    if rows.isEmpty {
                        // Nothing listed yet: the spinner until the host answers, then the fact.
                        Group {
                            if client.resources.bySession[sessionId] != nil {
                                EmptyState("No Resources", icon: .shippingbox)
                            } else if client.resources.failedLoads.contains(sessionId) {
                                EmptyState("Couldn't Load Resources", icon: .shippingbox) {
                                    Button("Retry") { Task { await client.resources.load(client, sessionId: sessionId) } }
                                        .tcButton(.secondary, size: .small)
                                }
                            } else {
                                ProgressView()
                                    .frame(maxWidth: .infinity)
                            }
                        }
                        .padding(.vertical, Layout.rowHeight)
                    } else {
                        ForEach(groups(rows), id: \.environmentId) { group in
                            GroupHeader(ResourceWords.hostHeading(group.environmentId, here: client.environment, paired: app.registry.ordered.map(\.environment)))
                            VStack(spacing: 0) {
                                ForEach(Array(group.rows.enumerated()), id: \.element.id) { index, row in
                                    if index > 0 { Hairline(inset: Layout.textEdge) }
                                    ResourceRow(row: row, removing: client.resources.removing.contains(row.id), canRemove: client.operateBlock == nil,
                                                host: ResourceWords.hostName(group.environmentId, here: client.environment, paired: app.registry.ordered.map(\.environment)),
                                                hostOpen: app.registry.client(group.environmentId)?.status.transport == .open) {
                                        confirming = row
                                    }
                                    .transition(.opacity)
                                }
                            }
                            .tcGroup()
                            .padding(.horizontal, Layout.textEdge)
                        }
                        // A key that may not remove sees no Remove all (the desktop's dialog has no Remove for it).
                        if live.count > 1, client.operateBlock == nil {
                            HStack {
                                Spacer()
                                Button("Remove all") { confirmingAll = true }
                                    .font(.footnote.weight(.medium))
                                    .foregroundStyle(Tint.destructiveText)
                                    .frame(minWidth: 44, minHeight: 44)
                                    .buttonStyle(.pressable)
                            }
                            .padding(.horizontal, Layout.textEdge)
                            .padding(.top, 4)
                        }
                    }
                    if let failure {
                        Text(failure)
                            .font(.footnote)
                            .foregroundStyle(Tint.destructiveText)
                            .padding(.horizontal, Layout.textEdge)
                            .padding(.top, 12)
                    }
                }
                .padding(.bottom, 24)
                .animation(appeared ? Motion.rowLeave : nil, value: rows.map(\.id))
            }
            .navigationTitle("Resources")
            .tcTitle("Resources")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
                .highVisibility()
            }
            .confirmationDialog(confirming.map { "Remove \(ResourceWords.kindLabel($0.kind)) \($0.label)?" } ?? "", isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }), titleVisibility: .visible) {
                Button("Remove", role: .destructive) {
                    if let row = confirming { remove([row.id]) }
                }
                Button("Cancel", role: .cancel) {}
            }
            .confirmationDialog("Remove \(live.count) resources?", isPresented: $confirmingAll, titleVisibility: .visible) {
                Button("Remove all", role: .destructive) { remove(nil) }
                Button("Cancel", role: .cancel) {}
            }
        }
        .tcSheet(.picker)
        .task {
            // The first load lands before any animation is keyed; rows that leave later fade.
            await client.resources.load(client, sessionId: sessionId)
            appeared = true
        }
    }

    private struct HostGroup {
        let environmentId: String
        let rows: [ThreadResource]
    }

    /// One group per host, in first-seen order.
    private func groups(_ rows: [ThreadResource]) -> [HostGroup] {
        var order: [String] = []
        var byHost: [String: [ThreadResource]] = [:]
        for row in rows {
            if byHost[row.environmentId] == nil { order.append(row.environmentId) }
            byHost[row.environmentId, default: []].append(row)
        }
        return order.map { HostGroup(environmentId: $0, rows: byHost[$0] ?? []) }
    }

    private func hostName(_ environmentId: String) -> String {
        ResourceWords.hostName(environmentId, here: client.environment, paired: app.registry.ordered.map(\.environment))
    }

    private func remove(_ ids: [String]?) {
        failure = nil
        Task {
            do {
                let results = try await client.removeResources(sessionId, ids: ids)
                if let failed = results.first(where: { $0.outcome == .failed }) {
                    failure = failed.note ?? "The host could not remove it."
                }
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}

/// One resource: the kind's glyph, the label, the identifier in mono, the
/// state word, and the trailing slot that is Remove, a spinner while a
/// removal is out, or "Waiting for box" while the row's host is away. A key
/// that may not remove sees the slot empty, never a Remove that does nothing.
struct ResourceRow: View {
    let row: ThreadResource
    let removing: Bool
    let canRemove: Bool
    var host = "the Mac"
    var hostOpen = false
    let remove: () -> Void

    private enum Trailing: Hashable {
        case remove, removing, waiting, removed, none
    }

    private var trailing: Trailing {
        if row.removedAt != nil { return .removed }
        if removing { return .removing }
        if ResourceWords.waitingLine(row, host: host, hostOpen: hostOpen) != nil { return .waiting }
        return canRemove ? .remove : .none
    }

    var body: some View {
        let trailing = trailing
        // A row waiting on its host or already gone reads muted; text is never an opacity.
        let quiet = trailing == .waiting || trailing == .removed
        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            MetaGlyph(Icon(named: ResourceWords.symbol(row.kind)), label: ResourceWords.kindLabel(row.kind))
                .frame(width: Layout.glyphWidth)
            VStack(alignment: .leading, spacing: 2) {
                Text(row.label)
                    .textStep(.title, tint: quiet ? Ink.muted : nil)
                    .lineLimit(1)
                Text(row.identifier)
                    .font(.footnote.monospaced())
                    .foregroundStyle(Ink.muted)
                    .lineLimit(1)
                    .truncationMode(.middle)
                if let state = ResourceWords.rowState(row, waiting: trailing == .waiting) {
                    Text(state)
                        .textStep(.stamp)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 8)
            ZStack {
                switch trailing {
                case .remove:
                    Button("Remove", action: remove)
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Tint.destructiveText)
                        .frame(minWidth: 44, minHeight: 44)
                        .buttonStyle(.pressable)
                        .transition(.opacity)
                case .removing:
                    ProgressView()
                        .controlSize(.mini)
                        .transition(.opacity)
                case .waiting:
                    Text(ResourceWords.waitingLine(row, host: host, hostOpen: hostOpen) ?? "")
                        .textStep(.stamp)
                        .transition(.opacity)
                case .removed, .none:
                    EmptyView()
                }
            }
            .animation(Motion.crossFade, value: trailing)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(minHeight: Layout.rowHeight)
        .accessibilityElement(children: .contain)
    }
}

/// "Archive <title>?" for a thread that holds something: the removal clause
/// with a switch on by default, the rows as stamp lines, and Archive at the
/// foot (archiving is reversible, so the label color, not destructive).
struct ArchiveWithResourcesSheet: View {
    struct Target: Identifiable {
        let client: EnvironmentClient
        let meta: SessionMeta

        var id: String { "\(client.environment.id):\(meta.id)" }
    }

    let target: Target
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var remove = true
    @State private var busy = false
    @State private var failure: String?
    @State private var confirmedAt = 0
    /// The content's height, so the sheet is as tall as what it says (the fleet confirm's rule).
    @State private var contentHeight: CGFloat = 280
    /// The inline navigation bar and the drag indicator above the content.
    @ScaledMetric(relativeTo: .body) private var chrome: CGFloat = 60

    var body: some View {
        let client = target.client
        let live = client.resources.live(for: target.meta.id)
        NavigationStack {
            VStack(alignment: .leading, spacing: 8) {
                Text("Archive \(target.meta.title.isEmpty ? "this thread" : target.meta.title)?")
                    .textStep(.screen)
                    .fixedSize(horizontal: false, vertical: true)
                VStack(alignment: .leading, spacing: 8) {
                    Toggle(isOn: $remove) {
                        Text(ResourceWords.removalClause(live, hostName: hostName))
                            .textStep(.meta)
                    }
                    ForEach(live, id: \.id) { row in
                        HStack(spacing: 6) {
                            Text(ResourceWords.kindLabel(row.kind))
                                .textStep(.stamp)
                            Text(row.label)
                                .font(.caption2.monospaced())
                                .foregroundStyle(Ink.muted)
                                .lineLimit(1)
                                .truncationMode(.middle)
                        }
                        .padding(.leading, Layout.textEdge)
                    }
                }
                .padding(12)
                .tcGroup()
                .padding(.top, 8)
                if let failure {
                    Text(failure)
                        .font(.footnote)
                        .foregroundStyle(Tint.destructiveText)
                }
                WideButton(busy ? "Archiving…" : "Archive", prominent: true) { archive() }
                    .disabled(busy || client.operateBlock != nil)
                    .padding(.top, 16)
            }
            .padding(Layout.textEdge)
            .frame(maxWidth: .infinity, alignment: .top)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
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
        .sensoryFeedback(.impact(weight: .light), trigger: confirmedAt)
    }

    private func hostName(_ environmentId: String) -> String {
        ResourceWords.hostName(environmentId, here: target.client.environment, paired: app.registry.ordered.map(\.environment))
    }

    private func archive() {
        guard !busy else { return }
        busy = true
        confirmedAt += 1
        failure = nil
        Task {
            defer { busy = false }
            do {
                try await target.client.archive(target.meta.id, removeResources: remove)
                dismiss()
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}
