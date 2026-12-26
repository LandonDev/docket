import SwiftUI
import TempCodeClient
import TempCodeContract

/// The fleet switches on the phone (docs/box.md "The fleet switches"): Pause
/// all, Resume all, Stop all and Archive done as rows in a host's menu and a
/// project's menu, a confirm sheet whose count stays live while it shows, and
/// one text line at the foot for the outcome. The rules and the words are the
/// client package's `ThreadBatch`; this file is the chrome and the one place
/// the request, the confirm and the run meet, so Home, a host header and a
/// thread's menu share them.

// MARK: - the rows

/// Menu content: the four rows in the desktop's order, each disabled when
/// nothing qualifies, never hidden. A key that cannot act reads the reason
/// as the first line. Where Mark all read exists these rows come after it.
struct FleetSwitchRows: View {
    let client: EnvironmentClient
    let scope: BatchScope
    /// Off inside a menu that already prints the reason as its first line.
    var showsBlock = true

    var body: some View {
        let block = client.operateBlock
        let open = Self.open(client.listedSessions, client.batchSelection(scope))
        if let block, showsBlock {
            Text(block.text(now: Date().timeIntervalSince1970 * 1000))
        }
        ForEach(BatchAction.allCases, id: \.self) { action in
            Button(role: action == .stop ? .destructive : nil) {
                FleetSwitches.shared.request(action, client: client, scope: scope)
            } label: {
                Label(ThreadBatch.label(action), icon: Icon(named: ThreadBatch.symbol(action)))
            }
            .disabled(block != nil || !open.contains(action))
        }
    }

    /// The actions with at least one root to act on: what the disabled state needs, not four whole counts. One pass
    /// over the roots in scope that stops once every action has one; each root is judged by `ThreadBatch.targets`
    /// itself, so the rule stays the client's.
    static func open(_ metas: [SessionMeta], _ sel: BatchSelection) -> Set<BatchAction> {
        var open = Set<BatchAction>()
        for meta in metas where meta.parentId == nil && ThreadBatch.inScope(meta, sel.scope) {
            for action in BatchAction.allCases where !open.contains(action) && !ThreadBatch.targets(action, [meta], sel).isEmpty {
                open.insert(action)
            }
            if open.count == BatchAction.allCases.count { break }
        }
        return open
    }
}

// MARK: - the request, the confirm, the run

/// A batch a menu asked for that waits for its confirm.
struct PendingBatch: Identifiable {
    let client: EnvironmentClient
    let action: BatchAction
    let scope: BatchScope

    var id: String { "\(client.environment.id)|\(action.rawValue)|\(scope)" }
}

@MainActor @Observable
final class FleetSwitches {
    static let shared = FleetSwitches()

    /// The confirm the sheet host presents; nil once answered or cancelled.
    var pending: PendingBatch?

    private init() {}

    /// A menu picked an action: resume runs at once, the rest wait for the confirm.
    func request(_ action: BatchAction, client: EnvironmentClient, scope: BatchScope) {
        guard ThreadBatch.needsConfirm(action) else {
            // No confirm (a Resume): the press names what the menu counted, as a confirm's would.
            let shown = BatchShown(ThreadBatch.targets(action, client.listedSessions, client.batchSelection(scope)))
            Task { await run(action, client: client, scope: scope, shown: shown) }
            return
        }
        pending = PendingBatch(client: client, action: action, scope: scope)
    }

    func cancel() {
        pending = nil
    }

    /// The confirm's OK, or a resume: the action over what qualifies now, the
    /// answer as the toast. A refusal before the wire (a read key, a link
    /// down) is the toast's line too.
    ///
    /// `shown`: what the press named (the confirm's count). Over a selection
    /// the action reaches no thread outside it, and stops no turn of a
    /// thread the confirm counted in the queue.
    func run(_ action: BatchAction, client: EnvironmentClient, scope: BatchScope, shown: BatchShown? = nil) async {
        let toast: BatchToast
        do {
            toast = try await client.batch(action, scope: scope, shown: shown)
        } catch {
            let message = ActionError.wrap(error).message
            toast = BatchToast(headline: message, succeeded: 0, failed: [])
        }
        FleetToastCenter.shared.post(toast)
    }

    /// The scope of a thread: its project when it has one, else its host.
    static func scope(of meta: SessionMeta, client: EnvironmentClient) -> BatchScope {
        if let project = client.projects.first(where: { $0.id == meta.projectId }) {
            return .project(id: project.id, name: project.name, cwd: project.cwd)
        }
        return .host(name: client.environment.name)
    }

    /// What Home plugs in (HomeSlots.swift): the host menu, the project menu and the restart note, on top of `base`.
    static func homeSlots(_ base: HomeSlots = HomeSlots()) -> HomeSlots {
        var slots = base
        slots.hostMenu = { client in AnyView(FleetSwitchRows(client: client, scope: .host(name: client.environment.name))) }
        slots.projectBatch = { client, project in AnyView(FleetSwitchRows(client: client, scope: .project(id: project.id, name: project.name, cwd: project.cwd))) }
        slots.hostNotes = { client in BootResumeNotes.shared.notes(for: client) }
        return slots
    }
}

/// Presents the pending confirm: one modifier on the root `TabView`, so
/// every menu in the app shares the sheet.
struct FleetSwitchHost: ViewModifier {
    func body(content: Content) -> some View {
        let switches = FleetSwitches.shared
        return content
            .sheet(item: Binding(get: { switches.pending }, set: { if $0 == nil { switches.cancel() } })) { pending in
                FleetConfirmSheet(pending: pending)
            }
    }
}

/// Docks the outcome line above the tab bar: on each tab's root view, inside
/// its navigation stack, so the tab bar and the other tabs never move.
struct FleetToastInset: ViewModifier {
    func body(content: Content) -> some View {
        let center = FleetToastCenter.shared
        return content
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if let notice = center.notice {
                    FleetToastLine(notice: notice) { center.dismiss() }
                        // In the desk, over the detail column between the sides, not the window.
                        .deskDetailCentred()
                        .transition(.opacity)
                        // A notice never rides a keyboard, real or the zero-height one UIKit reports around a fold.
                        .ignoresSafeArea(.keyboard, edges: .bottom)
                }
            }
        // No implicit animation over the whole tab: the center animates its own change (`FleetToastCenter.change`), so
        // a pop or a list move in the same frame keeps its own motion.
    }
}

/// The outcome line in the desk: inset by the sides that stand, so it centres over the detail column. A child of the
/// inset alone, so only the line, while it shows, reads the sides. On a phone nothing is installed (`DeskDevice.pad`
/// is fixed for the launch). On an iPad off the desk, and on the Inbox (no navigator), the frame is read first and
/// neither side is: the padding is 0, which proposes and takes exactly the line's own size.
private extension View {
    @ViewBuilder
    func deskDetailCentred() -> some View {
        if DeskDevice.pad { modifier(DeskDetailEdges()) } else { self }
    }
}

private struct DeskDetailEdges: ViewModifier {
    @Environment(\.shellFrame) private var frame
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?
    @Environment(DeskState.self) private var desk: DeskState?

    private var edges: DeskColumns.Edges {
        // Off the desk the sides are never read, so the line subscribes to neither.
        guard frame.isDesk else { return DeskColumns.Edges(leading: 0, trailing: 0) }
        return DeskColumns.detailEdges(frame: frame, sidebar: navigator?.sidebarVisible ?? false, panel: desk?.panelShown ?? false)
    }

    func body(content: Content) -> some View {
        let edges = edges
        content
            .padding(.leading, edges.leading)
            .padding(.trailing, edges.trailing)
    }
}

extension View {
    /// The fleet switches' confirm sheet, on the root view.
    func fleetSwitchHost() -> some View {
        modifier(FleetSwitchHost())
    }

    /// The fleet switches' outcome line, on a tab's root view.
    func fleetToastInset() -> some View {
        modifier(FleetToastInset())
    }
}

// MARK: - the confirm sheet

/// "Pause 15 running threads on the box?": the count is read from the client
/// while the sheet shows and its digits roll; the confirm fills the width at
/// the foot. No clean-up switch (I R15): a batch archive never deletes
/// anything — resources leave only from a thread's Resources, by name.
struct FleetConfirmSheet: View {
    let pending: PendingBatch
    @State private var confirmedAt = 0
    /// The content's height, so the sheet is as tall as what it says.
    @State private var contentHeight: CGFloat = 280
    @Environment(\.dismiss) private var dismiss
    /// The inline navigation bar and the drag indicator above the content.
    @ScaledMetric(relativeTo: .body) private var chrome: CGFloat = 60

    var body: some View {
        NavigationStack {
            Tick(every: 30) { tick in
                body(now: tick)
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
        .sensoryFeedback(.impact(weight: .light), trigger: confirmedAt)
    }

    private func body(now: Date) -> some View {
        let client = pending.client
        let targets = ThreadBatch.targets(pending.action, client.listedSessions, client.batchSelection(pending.scope, now: now))
        let queued = targets.count(where: ThreadBatch.isQueued)
        let copy = ThreadBatch.confirm(pending.action, count: targets.count, scope: pending.scope, queued: queued)
        return VStack(alignment: .leading, spacing: 8) {
            // The sheet's title in the one title recipe.
            Text(copy.title)
                .textStep(.screen)
                .contentTransition(.numericText())
                .animation(Motion.numeric, value: targets.count)
                .fixedSize(horizontal: false, vertical: true)
            if let body = copy.body {
                Text(body)
                    .textStep(.meta)
                    .fixedSize(horizontal: false, vertical: true)
            }
            // Nothing to act on: the title says so, and Cancel is the one way out.
            if !targets.isEmpty {
                WideButton(copy.confirmLabel, prominent: true, danger: copy.danger) {
                    confirmedAt += 1
                    dismiss()
                    // What the sheet counted at this press is what the action may reach.
                    let shown = BatchShown(targets)
                    Task { await FleetSwitches.shared.run(pending.action, client: client, scope: pending.scope, shown: shown) }
                }
                .padding(.top, 16)
            }
        }
        .padding(Layout.textEdge)
        .frame(maxWidth: .infinity, alignment: .top)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
    }
}

// MARK: - the toast

/// What the line at the foot shows: a batch's outcome, or one message (a
/// single action that failed).
enum FleetNotice: Hashable {
    case batch(BatchToast)
    case message(String)
    /// Where something went: plain words that leave like a clean batch.
    case note(String)
    /// What he just did, with the way back (`FleetToastCenter.undo`); the id tells two alike apart.
    case undoable(String, UUID)

    var summary: String {
        switch self {
        case .batch(let toast): toast.summary
        case .message(let text), .note(let text), .undoable(let text, _): text
        }
    }

    /// Waits for a tap: a failure must be read.
    var sticky: Bool {
        switch self {
        case .batch(let toast): !toast.failed.isEmpty
        case .message: true
        case .note, .undoable: false
        }
    }
}

/// The one outcome line at the foot. A clean result leaves after four
/// seconds; one with a failure waits for a tap.
@MainActor @Observable
final class FleetToastCenter {
    static let shared = FleetToastCenter()

    private(set) var notice: FleetNotice?
    /// His own press's success that came while a failure he has not read was up: shown once he taps the failure away.
    private var queued: FleetNotice?
    private var leave: Task<Void, Never>?

    private init() {}

    static let lingerSeconds: Double = 4

    func post(_ toast: BatchToast) {
        show(.batch(toast), own: true)
    }

    /// One action's failure, in the same line. His own cancel of the owner's check ("Nothing was sent.") is no failure:
    /// it is said plainly (`ToastSlot.isPlain`).
    func post(message: String) {
        show(ToastSlot.isPlain(message) ? .note(message) : .message(message), own: true)
    }

    /// An outcome that needs nothing more: in the plain ink, gone after four seconds. `own`: it answers a press he just
    /// made (false for one that comes with no press, as Mail's late "Sent").
    func post(note: String, own: Bool = true) {
        show(.note(note), own: own)
    }

    /// What he just did, with Undo beside it while the line stands.
    func post(note: String, undo: @escaping @MainActor () -> Void) {
        let id = UUID()
        self.undo = (id, undo)
        show(.undoable(note, id), own: true)
    }

    /// Undo pressed: once, and the line goes.
    func pressUndo(_ id: UUID) {
        guard let held = undo, held.id == id else { return }
        undo = nil
        dismiss()
        held.run()
    }
    @ObservationIgnored private var undo: (id: UUID, run: @MainActor () -> Void)?

    /// A line that no longer holds goes (Mail's "Checking whether it went" once the mail is found sent).
    func withdraw(_ line: String) {
        if notice?.summary == line { dismiss() }
    }

    private func show(_ next: FleetNotice, own: Bool, spoken: Bool = false) {
        // Spoken as it comes, whatever its fate: VoiceOver never misses his own press's outcome.
        if !spoken { AccessibilityNotification.Announcement(next.summary).post() }
        switch ToastSlot.fate(nextSticky: next.sticky, own: own, upSticky: notice?.sticky) {
        case .drop: return
        case .queue: queued = next; return
        case .show: break
        }
        leave?.cancel()
        change(to: next)
        guard !next.sticky else { return }
        leave = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Self.lingerSeconds))
            guard !Task.isCancelled, self?.notice == next else { return }
            self?.change(to: nil)
        }
    }

    /// The line comes, goes or changes in its own transaction: the inset and the line cross-fade, nothing else does.
    private func change(to next: FleetNotice?) {
        withAnimation(Motion.crossFade) { notice = next }
    }

    func dismiss() {
        leave?.cancel()
        change(to: nil)
        // What waited behind the failure shows now, once.
        if let next = queued {
            queued = nil
            show(next, own: true, spoken: true)
        }
    }
}

/// The fleet switches' outcome, floating above the tab bar as the kit's
/// toast (`tcToast`: glass, 12 pt corners): the count in medium ("Paused 14"), and under it, when anything failed,
/// "1 failed: Search (harness not responding)" in the destructive tint. A
/// whole-call failure is the one line in the destructive tint. Tap to dismiss.
struct FleetToastLine: View {
    let notice: FleetNotice
    let dismiss: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            switch notice {
            case .message(let message):
                FailureWords(message)
            case .note(let note):
                Text(note)
            case .undoable(let note, let id):
                HStack(spacing: Layout.rowGap) {
                    Text(note)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button("Undo") { FleetToastCenter.shared.pressUndo(id) }
                        .tcButton(.ghost, size: .small)
                }
            case .batch(let toast):
                Text(toast.headline)
                    .fontWeight(.medium)
                if let failure = toast.failureLine {
                    FailureWords(failure, lineLimit: 2)
                }
            }
        }
        .font(.footnote)
        .multilineTextAlignment(.leading)
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .tcToast()
        .padding(.horizontal, ComposerBar.edge)
        // Full width to 440 pt, then centered: a glass line across the unfolded display reads as a bar.
        .frame(maxWidth: ToastMeasure.maxWidth)
        .frame(maxWidth: .infinity)
        .padding(.bottom, 6)
        .contentShape(Rectangle())
        .onTapGesture { dismiss() }
        .modifier(ToastSpoken(notice: notice))
    }
}

/// One element that dismisses, unless the line holds a press of its own.
private struct ToastSpoken: ViewModifier {
    let notice: FleetNotice

    func body(content: Content) -> some View {
        if case .undoable = notice {
            content.accessibilityElement(children: .contain)
        } else {
            content
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isButton)
                .accessibilityLabel(notice.summary)
                .accessibilityHint("Dismiss")
        }
    }
}

// MARK: - the restart note

/// "7 threads resumed after restart": the client's `bootResume` is already
/// once per boot (the boot's time kept in the cache); the line shows for
/// fifteen seconds whenever a new one lands.
@MainActor @Observable
final class BootResumeNotes {
    static let shared = BootResumeNotes()

    private(set) var shown: [String: BootResumeNotice] = [:]
    private var leaves: [String: Task<Void, Never>] = [:]
    private var noted: [String: Int] = [:]

    private init() {}

    static let lingerSeconds: Double = 15

    /// Every client's notice, read whenever one changes.
    func observe(_ clients: [EnvironmentClient]) {
        for client in clients {
            guard let notice = client.bootResume else { continue }
            note(environmentId: client.environment.id, notice: notice)
        }
    }

    func note(environmentId: String, notice: BootResumeNotice) {
        guard notice.count > 0, noted[environmentId] != notice.at else { return }
        noted[environmentId] = notice.at
        shown[environmentId] = notice
        leaves[environmentId]?.cancel()
        leaves[environmentId] = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Self.lingerSeconds))
            guard !Task.isCancelled else { return }
            self?.shown[environmentId] = nil
        }
    }

    /// The line for a host, when one shows.
    func line(for client: EnvironmentClient) -> String? {
        shown[client.environment.id].map { StatusWords.bootResume(count: $0.count) }
    }

    /// Home's `hostNotes` slot: the one line, or nothing.
    func notes(for client: EnvironmentClient) -> [HomeNote] {
        line(for: client).map { [HomeNote(id: "boot-resume:\(client.environment.id)", text: $0)] } ?? []
    }
}

// MARK: - one root's state rows

/// Menu content for one root: Start now on a queued thread (`session.start`,
/// past its `after`), Resume on a stopped one (`session.resume` boots a
/// fresh harness). Nothing for any other status. A failure goes to
/// `onFailure` when the menu has an alert, else to the line at the foot.
struct RowStateActions: View {
    let client: EnvironmentClient
    let meta: SessionMeta
    var onFailure: ((String) -> Void)?

    var body: some View {
        let block = client.operateBlock
        if meta.status == .queued {
            Button {
                act { try await client.start(meta.id) }
            } label: {
                Label("Start now", icon: .play)
            }
            .disabled(block != nil)
        }
        if meta.status == .stopped {
            Button {
                act { try await client.resume(meta.id) }
            } label: {
                Label("Resume", icon: .arrowClockwise)
            }
            .disabled(block != nil)
        }
    }

    private func act(_ body: @escaping () async throws -> Void) {
        let onFailure = onFailure
        Task {
            do {
                try await body()
            } catch {
                let message = ActionError.wrap(error).message
                if let onFailure { onFailure(message) } else { FleetToastCenter.shared.post(message: message) }
            }
        }
    }
}

// MARK: - archive a master

enum ArchivePrompt {
    static func archive(_ client: EnvironmentClient, _ meta: SessionMeta, present: (MasterArchiveConfirmationSheet.Target) -> Void) async throws {
        do {
            try await client.archive(meta.id)
        } catch let check as ArchiveCheck {
            present(MasterArchiveConfirmationSheet.Target(client: client, meta: meta, check: check))
        }
    }
}
