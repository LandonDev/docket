import SwiftUI
import TempCodeClient
import TempCodeContract

/// What the thread's agents wait on him for, one line over the composer (`ThreadNeed`; the desktop's need line): an
/// agent's question, whose thread it opens, else the sends the thread or its agents hold, which open in a sheet with
/// Send, Edit and Discard on each. A send whose own held row is on screen is not said a second time. It reads the
/// tree and the held lists itself, so neither runs the dock.
struct ThreadNeedLine: View {
    let client: EnvironmentClient
    let sessionId: String
    let open: (ThreadScreenRoute) -> Void
    @Environment(AppModel.self) private var app
    @State private var reviewing = false

    var body: some View {
        let held = held
        // A stack, not a Group: a Group with nothing in it is no view, and what hangs on it never runs.
        VStack(spacing: 0) {
            if let need = need(held) {
                row(need)
            }
        }
        .frame(maxWidth: .infinity)
        .sheet(isPresented: $reviewing) { HeldSheet(held: held) }
        // The last one went or was discarded: nothing is left to review.
        .onChange(of: held.isEmpty) { _, none in if none { reviewing = false } }
        #if DEBUG
        .onChange(of: held.isEmpty, initial: true) { _, none in if !none, TestHooks.open == "held-sheet", TestHooks.once("held-sheet") { reviewing = true } }
        #endif
    }

    private func need(_ held: [HeldSheet.Entry]) -> ThreadNeed? {
        if let asks = ThreadNeed.asks(ThreadNeed.waiting(under: sessionId, children: { client.children(of: $0) })) { return asks }
        return ThreadNeed.sends(held.map(\.item).filter { !HeldInView.shared.shows($0) })
    }

    /// The waiting sends of the thread's tree on whichever computer holds them, the failed first, then the oldest: a
    /// job's send waits at the job's home while its thread runs on another.
    private var held: [HeldSheet.Entry] {
        let hosts = app.registry.ordered
        func parent(_ id: String) -> String? {
            if let own = client.session(id)?.parentId { return own }
            for host in hosts { if let far = host.session(id)?.parentId { return far } }
            return nil
        }
        var out: [HeldSheet.Entry] = []
        for host in hosts {
            for item in host.work.items where item.n != nil && OutboxModel.needsHim(item) {
                if ThreadNeed.written(item.sessionId, under: sessionId, parent: parent) { out.append(HeldSheet.Entry(client: host, item: item)) }
            }
        }
        return out.sorted { a, b in
            let (aFailed, bFailed) = (a.item.state == .failed, b.item.state == .failed)
            return aFailed == bFailed ? a.item.createdAt < b.item.createdAt : aFailed
        }
    }

    private func row(_ need: ThreadNeed) -> some View {
        HStack(spacing: TranscriptMetrics.wordGap) {
            switch need {
            case .asks(let words, let id):
                Glyph(.tcStatusNeedsYou, size: .small).foregroundStyle(Tint.warningText)
                said(words, Tint.warningText)
                Spacer(minLength: 0)
                StripButton("Open", icon: .chevronRight) { open(ThreadScreenRoute(sessionId: id)) }
            case .sends(let words, let failed):
                Glyph(failed ? .exclamationmarkCircle : WorkGlyph.outboxIcon, size: .small).foregroundStyle(failed ? Tint.destructiveText : Ink.muted)
                said(words, failed ? Tint.destructiveText : Ink.muted)
                Spacer(minLength: 0)
                StripButton("Review", icon: .chevronUp) { reviewing = true }
            }
        }
        .frame(minHeight: ComposerMetrics.slot)
        .padding(.horizontal, ComposerBar.edge)
        .padding(.top, BottomDock.edgePadding)
        .background { DockGround() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("thread-need")
    }

    private func said(_ words: String, _ ink: Color) -> some View {
        Text(words)
            .transcriptType(TranscriptType.detail)
            .foregroundStyle(ink)
            .lineLimit(2)
    }
}

/// Each waiting send of the tree, opened to the act as it will go, with its own Send, Edit and Discard (`HeldInline`).
struct HeldSheet: View {
    struct Entry: Identifiable {
        let client: EnvironmentClient
        let item: OutboxItem
        var id: String { "\(client.environment.id):\(OutboxModel.key(item.ref))" }
    }

    let held: [Entry]
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Layout.pageRowGap) {
                    ForEach(held) { entry in
                        HeldInline(n: entry.item.n ?? 0, act: OutboxModel.title(entry.item), client: entry.client, writer: entry.item.sessionId, opened: true) { dismiss() }
                    }
                }
                .padding(.horizontal, Layout.textEdge)
                .padding(.vertical, Layout.pageRowGap)
            }
            .scrollBounceBehavior(.basedOnSize)
            .tcGround()
            .navigationTitle("Held")
            .tcTitle("Held")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
        .tcSheet(.document)
        .accessibilityIdentifier("held-sheet")
    }
}

/// The held rows a transcript has on screen, by the item's key: the line over the composer leaves those out.
@MainActor @Observable
final class HeldInView {
    static let shared = HeldInView()
    private var counts: [String: Int] = [:]

    func shows(_ item: OutboxItem) -> Bool { counts[OutboxModel.key(item.ref)] != nil }

    func enter(_ key: String) { counts[key, default: 0] += 1 }

    func leave(_ key: String) {
        guard let count = counts[key] else { return }
        counts[key] = count > 1 ? count - 1 : nil
    }
}
