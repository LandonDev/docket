import SwiftUI
import TempCodeClient
import TempCodeContract

// Send to thread… and Report to Docket… (docs/agents/send-to-thread.md): a
// message's menu opens one picker; the rules are the client package's
// Rendering/Forward.swift.

/// What a message's menu asks for.
struct ForwardAsk: Identifiable, Hashable {
    enum Kind: Hashable { case send, report }
    let kind: Kind
    let source: ForwardSource
    /// Opens on step 2 to this thread with this line (the proof's `send-line`).
    var start: ThreadRef?
    var words = ""
    let id = UUID()
}

/// The one open picker, shared by every transcript: the root presents it.
@MainActor @Observable
final class ForwardCenter {
    static let shared = ForwardCenter()
    var pending: ForwardAsk?

    private init() {}

    func open(_ kind: ForwardAsk.Kind, _ source: ForwardSource, start: ThreadRef? = nil, words: String = "") {
        pending = ForwardAsk(kind: kind, source: source, start: start, words: words)
    }
}

/// Presents the picker: one modifier on the root, so a transcript in any tab, or beside a file in the desk, shares it.
struct ForwardSheetHost: ViewModifier {
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        let center = ForwardCenter.shared
        content
            .sheet(item: Binding(get: { center.pending }, set: { center.pending = $0 })) { ask in
                ForwardSheet(ask: ask, registry: model.registry) { ref in
                    model.router.pending = .thread(environmentId: ref.environmentId, sessionId: ref.sessionId, seq: nil)
                }
            }
    }
}

/// The message's menu rows after Copy: Send to thread… and Report to Docket…. A row the phone cannot name yet (its
/// host has not echoed it) and a reply still landing offer neither.
struct ForwardMenuItems: View {
    let source: ForwardSource?

    var body: some View {
        if let source, !source.text.isEmpty {
            Button("Send to thread…", icon: .arrowshapeTurnUpRight) { ForwardCenter.shared.open(.send, source) }
            Button("Report to Docket…", icon: .flag) { ForwardCenter.shared.open(.report, source) }
        }
    }
}

/// One sheet in two steps, like the desktop's picker (chrome/SendToThread.tsx):
///
/// 1. The field finds a thread: the masters first, newest first, then the other threads, newest first, across every
///    project and paired computer, the order taken as the sheet opens. A row is the thread's type glyph and title,
///    and under it in muted where it lives.
/// 2. The bar names the action. "To <thread>" wraps above the field for his line, and the message that goes
///    stands under the field cut to three lines. Send (Report) works with or without a line; Back returns to the list.
///
/// Report to Docket… opens on step 2 with the master the global defaults name (`reportTo`). With none it opens on
/// step 1 over the masters alone and keeps the pick (laid on the set as it stands, where this phone's key may write
/// settings; else for this report alone); one from inside that master picks any thread for this once.
/// The send closes the sheet once the host takes it, and one toast says where it went; a refusal leaves the sheet as it
/// was, his line in it, with the reason in a toast. While the send is out the target and the line hold and the sheet
/// cannot be swiped away. A send whose answer never came may be there: the sheet stays, says it could not confirm the
/// send to the thread it went to, and its one press opens that thread, never a second send (`ForwardPress`).
struct ForwardSheet: View {
    let ask: ForwardAsk
    let registry: ClientRegistry
    /// Opens a thread in the shell, under the sheet once it has gone.
    let onOpen: (ThreadRef) -> Void
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool
    @ScaledMetric(relativeTo: .subheadline) private var glyphWidth = Layout.glyphWidth

    /// The order as the sheet opened: a busy thread's pushes move no row under his finger.
    @State private var order: [ThreadRef] = []
    @State private var target: ThreadRef?
    /// The kept master: step 2 is all there is, Back is Cancel.
    @State private var fixed = false
    /// The pick is the master that takes reports from now on.
    @State private var keeps = false
    /// Report to Docket reads the global defaults before it knows which step it opens on.
    @State private var loading: Bool
    @State private var query = ""
    @State private var words = ""
    @State private var saving = false
    @State private var failed = false
    /// His press of Send, with the thread and words it went with: while it is out or unconfirmed the target and the line
    /// hold, and what the sheet says of the send is of that thread (`ForwardPress`).
    @State private var press: ForwardPress?
    /// The target is the master reports are kept for (Settings' pick or one just picked to keep), so Send checks it
    /// is still a master.
    @State private var toKept = false

    init(ask: ForwardAsk, registry: ClientRegistry, onOpen: @escaping (ThreadRef) -> Void) {
        self.ask = ask
        self.registry = registry
        self.onOpen = onOpen
        _loading = State(initialValue: ask.kind == .report)
    }

    private var report: Bool { ask.kind == .report }

    private func meta(_ ref: ThreadRef) -> SessionMeta? {
        registry.client(ref.environmentId)?.session(ref.sessionId)
    }

    var body: some View {
        NavigationStack {
            Group {
                if loading {
                    ProgressView()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .tcGround()
                } else if let target, let meta = meta(target) {
                    line(meta)
                } else {
                    list
                }
            }
            .navigationTitle(title)
            .tcTitle(title)
            .toolbar { toolbar }
        }
        .tcSheet(.picker)
        // A swipe never takes the sheet away while its send is out: the answer is said here.
        .interactiveDismissDisabled(press?.state == .pending)
        .task { await open() }
    }

    private var title: String {
        ForwardTargets.sheetTitle(report: report, pickingReportMaster: keeps && target == nil)
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            if target != nil, !fixed, !loading, ForwardPress.free(press) {
                Button("Back") {
                    target = nil
                    toKept = false
                }
            } else {
                Button("Cancel") { dismiss() }
                    // While the send is out, its answer is still to be said here.
                    .disabled(press?.state == .pending)
            }
        }
        if target != nil, !loading {
            ToolbarItem(placement: .confirmationAction) {
                Button(press?.state == .unconfirmed ? "Open" : report ? "Report" : "Send") { press?.state == .unconfirmed ? openTarget() : send() }
                    .font(.body.weight(.semibold))
            }
            .highVisibility()
        }
    }

    // MARK: - step 1

    private var list: some View {
        let rows = ForwardTargets.rows(order, source: ask.source.thread, query: query, mastersOnly: keeps, meta: meta)
        let both = !rows.masters.isEmpty && !rows.threads.isEmpty
        let empty = rows.masters.isEmpty && rows.threads.isEmpty
        return List {
            Section {
                ForEach(rows.masters) { row($0) }
            } header: {
                if both { SectionHeader("Masters") }
            }
            Section {
                ForEach(rows.threads) { row($0) }
            } header: {
                if both { SectionHeader("Threads") }
            }
            if empty || failed {
                Section {
                    if failed {
                        Text("Couldn't keep that pick. Try again.")
                            .textStep(.meta, tint: Tint.destructiveText)
                            .tcRow()
                    }
                    if empty {
                        Text(ForwardTargets.none(query: query, keeps: keeps))
                            .textStep(.meta)
                            .tcRow()
                    }
                }
            }
        }
        .tcList()
        .contentMargins(.top, 0, for: .scrollContent)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search")
        .overlay(alignment: .topTrailing) {
            if saving {
                ProgressView()
                    .padding(Layout.textEdge)
            }
        }
    }

    private func row(_ row: ForwardRow) -> some View {
        let place = place(row.ref, row.meta)
        return Button { pick(row.ref) } label: {
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                Glyph(row.kind.icon, label: row.kind.label)
                    .foregroundStyle(row.kind.tint)
                    .frame(width: glyphWidth)
                VStack(alignment: .leading, spacing: 0) {
                    Text(row.meta.title.isEmpty ? "Untitled" : row.meta.title)
                        .textStep(.title)
                        .lineLimit(1)
                    if !place.isEmpty {
                        Text(place)
                            .textStep(.meta)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .disabled(saving)
        .tcRow()
        .accessibilityElement(children: .combine)
    }

    /// Its project (else its workspace), then its computer when that is not the message's.
    private func place(_ ref: ThreadRef, _ meta: SessionMeta) -> String {
        let client = registry.client(ref.environmentId)
        let project = meta.projectId.flatMap { id in client?.projects.first { $0.id == id }?.name }
            ?? meta.workspaceId.flatMap { id in client?.workspaces.first { $0.id == id }?.name }
        let host = ref.environmentId == ask.source.thread.environmentId ? nil : client?.environment.name
        return ForwardTargets.place(project, host: host)
    }

    // MARK: - step 2

    private func line(_ meta: SessionMeta) -> some View {
        let name = meta.title.isEmpty ? "Untitled" : meta.title
        return ScrollView {
            VStack(alignment: .leading, spacing: Layout.rowGap) {
                Text("\(Text("To").foregroundStyle(Ink.muted)) \(name)")
                    .textStep(.title)
                    .fixedSize(horizontal: false, vertical: true)
                TextField("Add a line", text: $words, axis: .vertical)
                    .lineLimit(1...6)
                    .textStep(.title)
                    .focused($focused)
                    .tcField(focused: focused)
                    .disabled(!ForwardPress.free(press))
                    .onChange(of: words) { if words.count > 4_000 { words = String(words.prefix(4_000)) } }
                Text(ask.source.text.trimmingCharacters(in: .whitespacesAndNewlines))
                    .textStep(.meta)
                    .lineLimit(3)
                    .padding(.horizontal, Layout.fieldPadding)
                    .accessibilityLabel(Text("Message: \(ask.source.text)"))
                if let warning = press?.warning {
                    Text(warning)
                        .textStep(.meta, tint: Tint.warningText)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Layout.fieldPadding)
                }
            }
            .padding(Layout.textEdge)
        }
        .tcGround()
        .onAppear { focused = true }
    }

    // MARK: - acts

    private func open() async {
        let hosts = registry.ordered.map { (environmentId: $0.environment.id, metas: $0.listedSessions) }
        order = ForwardTargets.order(hosts, source: ask.source.thread)
        if let start = ask.start {
            target = start
            words = ask.words
        }
        guard report else { return }
        let kept = ForwardTargets.reportTarget(await reportTo(), meta: meta)
        // A report from inside the kept master itself has nowhere to go: it picks a thread for this once.
        if let kept, kept != ask.source.thread {
            target = kept
            fixed = true
            toKept = true
        } else {
            keeps = kept == nil
            if keeps { order = ForwardTargets.order(hosts, source: nil) }
        }
        loading = false
    }

    /// The global defaults' `reportTo`, from the first host that answers (the set is one copy, followed by every host).
    private func reportTo() async -> ThreadDefaults.ReportTo? {
        for client in registry.ordered {
            if let defaults = try? await client.globalDefaults() { return defaults.reportTo }
        }
        return nil
    }

    private func pick(_ ref: ThreadRef) {
        guard !saving, ForwardPress.free(press) else { return }
        failed = false
        guard keeps, let writer = registry.ordered.first(where: { !$0.environment.isRelayed && $0.environment.allows(.admin) && $0.operateBlock == nil }) else {
            // A key that may not write settings keeps the pick for this report alone.
            toKept = keeps
            target = ref
            focused = true
            return
        }
        saving = true
        Task {
            do {
                let set = try await writer.globalDefaults()
                try await writer.setGlobalDefaults(ForwardTargets.keeping(ref, on: set))
                saving = false
                toKept = true
                target = ref
                focused = true
            } catch {
                saving = false
                failed = true
            }
        }
    }

    /// The thread the unconfirmed send went to, whatever the sheet shows.
    private func openTarget() {
        guard let press else { return }
        dismiss()
        onOpen(press.target)
    }

    private func send() {
        guard ForwardPress.free(press), let target else { return }
        // The kept master lost its pin, or went, since the sheet opened: none is picked, so the masters are listed again.
        if report, !ForwardTargets.reportGoes(toKept: toKept, meta: meta(target)) {
            self.target = nil
            fixed = false
            keeps = true
            toKept = false
            return
        }
        let source = ask.source
        let words = words
        let report = report
        let client = registry.client(target.environmentId)
        let built = ForwardSend.params(target: target, targetMeta: meta(target), features: client?.status.lastHello?.features, source: source,
                                       sourceMeta: meta(source.thread), words: words, report: report)
        let title = meta(target)?.title ?? ""
        press = ForwardPress(target: target, title: title, words: words, report: report)
        let paused = meta(target)?.status == .paused
        // The sheet stays, his line in it, until the host takes the message: a send that does not go leaves it as it was.
        Task {
            switch built {
            case .failure(let refusal):
                FleetToastCenter.shared.post(message: refusal.words)
                press = nil
            case .success(let params):
                guard let client else {
                    press = nil
                    return FleetToastCenter.shared.post(message: ForwardSend.gone)
                }
                // A key that may not act there says where to send from, never "Try again".
                if let block = client.operateBlock {
                    press = nil
                    return FleetToastCenter.shared.post(message: block.sendText(now: Date().timeIntervalSince1970 * 1000, host: client.environment.name))
                }
                do {
                    let kind = try await client.forward(params)
                    dismiss()
                    FleetToastCenter.shared.post(note: ForwardSend.sentWords(kind, title: title, report: report, paused: paused))
                } catch is Unconfirmed {
                    // It may be there: the press stays spent, and the sheet's one press opens the thread to look.
                    focused = false
                    press?.lost()
                    AccessibilityNotification.Announcement(ForwardSend.unconfirmedWords(title: title, report: report)).post()
                } catch {
                    press = nil
                    FleetToastCenter.shared.post(message: ForwardSend.failureWords(ActionError.wrap(error).message))
                }
            }
        }
    }
}
