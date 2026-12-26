import PhotosUI
import SwiftUI
import TempCodeClient
import TempCodeContract

/// A project's one remembered draft at the foot of its shell, the desktop's
/// new-chat screen: the composer's box (`ComposerBox`), the row under it
/// (`ComposerRowView`: the model and its effort, the permission mode), and
/// 4 pt under that the draft row: what the thread will be (its glyph and its
/// name, a menu of Chat, Master and Prototype and then the other types, each
/// with its one-line hint; Master is a chat born pinned, said as a type, and
/// no menu offers Orchestration: `ThreadChoices`), the thread's name ("Name
/// this thread", 80 characters, the title the first send gives it) and the host for a project
/// linked across hosts (every copy, then "New copy on <host>" through
/// `project.ensureLinked`); a key that cannot send reads why in the box above. Everything is
/// kept in `ProjectDraftStore` as it changes (written after 500 ms of
/// quiet), photos in memory only. Nothing reaches the host until the first
/// send (`sendDraft`), which waits for the host's catalog (asked again when
/// a host that was down comes up, the row saying "Waiting for <host>"
/// meanwhile) and carries the model and effort the picker shows; while the create
/// runs the button spins and the strip draws the thread's chip
/// (`DraftSending`); the box empties at the click and stays open, so what
/// is written meanwhile is the next draft, and a failed create gives the
/// sent text and photos back. The send opens the new thread in the shell.
/// The message's text is typed into a `ComposerDraft` the field alone reads;
/// each key still goes to the store at once, in memory, and this body reads
/// only whether the box has content, so it does not run per key.
struct DraftComposer: View {
    let scope: StripScope
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var focused = false
    /// The draft but for its message, which is `typed`'s (`current` joins them).
    @State private var draft = ProjectDraft()
    @State private var typed = ComposerDraft()
    @State private var choice = CatalogChoice(provider: .claude, model: "", reasoning: nil)
    @State private var busy = false
    @State private var failure: String?
    @State private var picking = false
    @State private var picked: [PhotosPickerItem] = []
    @State private var sentCount = 0
    /// The host the picker was last seeded for from the draft's saved pick.
    @State private var seededHost: String?
    /// Chats: the first computer that could take the draft, kept while it is on screen (`ChatSeat`).
    @State private var settledHost: String?
    /// A focus asked for and not yet given, and when this composer came on screen (`pushSettle`).
    @State private var focusPending = false
    @State private var shownAt: ContinuousClock.Instant?
    /// The navigation push that brings a draft on screen: the keyboard rises once it has settled, so the
    /// composer moves once, never with the push and again with the keyboard.
    private static let pushSettle: Duration = .milliseconds(350)
    private let store = ProjectDraftStore.shared
    #if DEBUG
    /// The launch action ran (a shell rebuilt by the send must not run it again).
    @MainActor static var launchActed = false
    #endif

    private var key: String { scope.key }

    /// One copy of the scope: the host it lives on, its workspace (none for Chats) and its project (none for chats).
    struct Copy: Identifiable {
        let client: EnvironmentClient
        let workspace: WorkspaceMeta?
        let project: ProjectMeta?
        var id: String { client.environment.id }
    }

    /// Every copy the scope has on a host the app knows, the lead's first.
    private var copies: [Copy] {
        switch scope.kind {
        case .project(let project):
            return project.members.compactMap { member in
                guard let client = model.registry.client(member.environmentId),
                      let workspace = client.workspaces.first(where: { $0.id == member.group.project.workspaceId }) else { return nil }
                return Copy(client: client, workspace: workspace, project: member.group.project)
            }
        case .workspaceChats(let workspace):
            return workspace.members.compactMap { member in
                model.registry.client(member.environmentId).map { Copy(client: $0, workspace: member.workspace, project: nil) }
            }
        case .chats(let work):
            return Self.chatHosts(work: work, model.registry).map { Copy(client: $0, workspace: nil, project: nil) }
        }
    }

    /// The computers whose key may start a chat outside every workspace; a Work Chat asks Work to be on there.
    static func chatHosts(work: Bool, _ registry: ClientRegistry) -> [EnvironmentClient] {
        registry.ordered.filter { work ? $0.work.isOn && $0.work.may(.sessionCreate) : $0.environment.allows(.operate) }
    }

    /// Chats or Work Chats: the thread names no workspace.
    private var outside: ThreadDraft.Outside? {
        guard case .chats(let work) = scope.kind else { return nil }
        return work ? .workChats : .chats
    }

    /// The copy the first send starts on: the draft's host when it has a copy there, else the lead; for Chats the
    /// first computer that can take it (`ChatSeat`).
    private var target: Copy? {
        let copies = copies
        guard outside != nil else { return copies.first { $0.id == draft.environmentId } ?? copies.first }
        let id = ChatSeat.host(picked: draft.environmentId, settled: settledHost, among: copies.map { ChatSeat.Host(id: $0.id, takes: $0.client.operateBlock == nil) })
        return copies.first { $0.id == id }
    }

    /// Connected hosts with no copy of a linked project yet: "New copy" makes one there.
    private var newCopyHosts: [EnvironmentClient] {
        guard case .project = scope.kind, let lead = copies.first?.project, lead.linkId != nil else { return [] }
        let held = Set(copies.map(\.id))
        return model.registry.ordered.filter { !held.contains($0.environment.id) && $0.status.transport == .open }
    }

    private var block: String? {
        target.flatMap { target in target.client.operateBlock.map { $0.sendText(now: Date().timeIntervalSince1970 * 1000, host: target.client.environment.name) } }
    }

    /// The host's catalog has landed (the model is known) and nothing is in flight.
    private var canSend: Bool {
        DraftSend.canSend(hasContent: typed.hasContent, sending: busy, model: choice.catalog == nil ? "" : choice.key.model)
    }

    /// The draft as it stands: its fields with the text typed so far. Read by
    /// what acts (a key, a setter), never by the body.
    private var current: ProjectDraft {
        var whole = draft
        whole.text = typed.text
        return whole
    }

    /// Kept in the store at once, in memory; it writes after its quiet spell.
    private func keep() {
        store.set(key, current)
    }

    /// The store's copy becomes the one shown: the fields here, the text in the box.
    private func show(_ kept: ProjectDraft) {
        draft = kept
        typed.seed(kept.text)
    }

    private var photos: [DraftPhoto] { store.photos[key] ?? [] }

    /// The draft row's name, cut at 80 characters as it is typed.
    private var title: Binding<String> {
        Binding {
            draft.title ?? ""
        } set: { new in
            draft.title = ProjectDraft.cleanTitle(new)
            keep()
        }
    }

    private var mode: Binding<PermissionPolicy> {
        Binding {
            draft.permission ?? .edits
        } set: { policy in
            draft.permission = policy
            keep()
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let failure {
                QuietLine(icon: .exclamationmarkCircle, text: failure, tint: Tint.destructiveText)
                    .transition(.opacity)
            }
            if !photos.isEmpty {
                DraftPhotoStrip(photos: photos) { store.removePhoto(key, at: $0) }
                    .transition(Motion.appear(reduced: reduceMotion))
            }
            VStack(spacing: ComposerMetrics.rowGap) {
                TCGlassContainer {
                    ComposerBox(placeholder: ComposerRules.placeholder(for: nil), draft: typed, focused: $focused, blocked: block, canAttach: block == nil, attachEnabled: photos.count < ComposerBar.maxPhotos, onAttach: { picking = true }) {
                        ComposerButton(intent: .send, enabled: canSend, offersQueue: false, holding: .constant(false), reduced: reduceMotion, busy: busy, onTap: send, onQueue: {})
                    }
                }
                if let client = target?.client {
                    ComposerRowView(client: client, choice: choice, draftMode: mode, waiting: CatalogLoad.waitLine(hostName: client.environment.name, transport: client.status.transport, hasCatalog: choice.catalog != nil))
                    DraftRow(pick: ThreadChoices.Pick(type: draft.threadType, master: draft.master), first: outside == .chats ? ThreadChoices.outside : ThreadChoices.first, environmentId: target?.id, title: title, copies: copies, newCopyHosts: newCopyHosts, setPick: setPick, setHost: setHost, newCopy: newCopy, titleDone: { focused = true })
                }
            }
        }
        // Its parts' height, never what the bottom bar offers (BottomDock's rule).
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, ComposerBar.edge)
        .padding(.vertical, 6)
        .background(alignment: .top) { BottomEdgeFade() }
        .animation(Motion.crossFade, value: failure)
        .animation(reduceMotion ? nil : Motion.collapse, value: photos.isEmpty)
        .sensoryFeedback(.impact(weight: .light), trigger: sentCount)
        .photosPicker(isPresented: $picking, selection: $picked, maxSelectionCount: max(1, ComposerBar.maxPhotos - photos.count), matching: .images)
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            Task { await add(items) }
        }
        .onChange(of: key, initial: true) {
            show(store.draft(key) ?? ProjectDraft())
            seededHost = nil
            settledHost = nil
            // A person's edit is kept under the key shown now, and takes the refusal away.
            typed.onEdit = {
                if failure != nil { failure = nil }
                keep()
            }
        }
        // The drafts wait 500 ms of quiet before they are written; leaving writes them now.
        .onChange(of: scenePhase) { if scenePhase != .active { store.flush() } }
        .onAppear { shownAt = ContinuousClock.now }
        .onDisappear {
            store.flush()
            // A composer that left takes no focus when it comes back.
            focusPending = false
        }
        .onChange(of: store.focusRequest, initial: true) {
            guard store.focusRequest == key else { return }
            show(store.draft(key) ?? current)
            focusPending = true
            store.focusRequest = nil
        }
        // The focus waits out what is left of the push; asked of a composer already at rest it is given at
        // once. Leaving cancels the wait.
        .task(id: focusPending) {
            guard focusPending else { return }
            let rest = Self.pushSettle - (shownAt.map { ContinuousClock.now - $0 } ?? .zero)
            if rest > .zero { try? await Task.sleep(for: rest) }
            guard !Task.isCancelled, focusPending else { return }
            focusPending = false
            focused = true
        }
        // The model and effort follow the catalog of the host the draft starts on; a pick is kept with the draft.
        // A host whose link was down answered nothing: its coming up runs this again.
        .task(id: target.map { CatalogChoice.trigger($0.client) }) {
            guard let client = target?.client else { return }
            // The saved pick seeds the picker once per host; the link coming and going keeps the picker.
            if seededHost != client.environment.id, let provider = draft.provider, let model = draft.model {
                choice = CatalogChoice(provider: provider, model: model, reasoning: draft.reasoning)
            }
            seededHost = client.environment.id
            await choice.load(client)
        }
        .onChange(of: target.flatMap { $0.client.operateBlock == nil ? $0.id : nil }, initial: true) { _, host in
            if settledHost == nil { settledHost = host }
        }
        .onChange(of: choice.key) { keepChoice() }
        .onChange(of: choice.reasoning) { keepChoice() }
        #if DEBUG
        .task {
            // The proof's `draft:` on a shell with no thread open: the text lands as if typed; nothing sends.
            // `new-chat`: the chat draft New thread focused types its message and sends it, once.
            // `draft-type:master`: the draft takes that choice, as a pick in its type menu would.
            guard !Self.launchActed, let action = TestHooks.action else { return }
            if action.hasPrefix("draft-type:") {
                Self.launchActed = true
                let id = String(action.dropFirst(11))
                if let pick = (ThreadChoices.first + ThreadChoices.others).first(where: { $0.id == id }) { setPick(pick) }
            } else if action.hasPrefix("draft:") {
                Self.launchActed = true
                typed.seed(String(action.dropFirst(6)))
                keep()
                focused = true
            } else if action == "new-chat" {
                Self.launchActed = true
                typed.seed("A chat started from its draft")
                keep()
                for _ in 0..<50 where choice.catalog == nil { try? await Task.sleep(for: .milliseconds(100)) }
                send()
            } else if action == "new-chat-wait" {
                // A draft opened while its host is down (the test server's `/hold`): the row
                // says "Waiting for <host>", and the send goes once the host is up and its catalog lands.
                Self.launchActed = true
                typed.seed("A chat sent once its host came up")
                keep()
                for _ in 0..<TestHooks.catalogWaitTicks where choice.catalog == nil { try? await Task.sleep(for: .milliseconds(100)) }
                send()
            } else if action == "new-chat-held" {
                // The send in flight for the shot: a named chat whose create the hook holds (`send`).
                Self.launchActed = true
                typed.seed("A chat held while its create runs")
                draft.title = "Held mid-send"
                keep()
                for _ in 0..<50 where choice.catalog == nil { try? await Task.sleep(for: .milliseconds(100)) }
                send()
            }
        }
        #endif
    }

    private func keepChoice() {
        guard choice.picked else { return }
        draft.provider = choice.key.provider
        draft.model = choice.key.model
        draft.reasoning = choice.reasoning
        keep()
    }

    /// One state a draft: the type and the pin move together, so a pin left behind never comes back with the next chat.
    private func setPick(_ pick: ThreadChoices.Pick) {
        draft.threadType = pick.type
        draft.master = pick.master
        keep()
    }

    private func setHost(_ environmentId: String) {
        draft.environmentId = environmentId
        keep()
    }

    /// A copy of the linked project on `client`'s host, found or made; the draft then starts there.
    private func newCopy(_ client: EnvironmentClient) {
        guard let lead = copies.first, let project = lead.project, let workspace = lead.workspace, let params = ProjectDrafts.ensureLinkedParams(project: project, workspace: workspace) else { return }
        Task {
            do {
                let result = try await client.ensureLinked(params)
                if result.project != nil {
                    setHost(client.environment.id)
                } else {
                    failure = result.note ?? "No checkout of this project on \(client.environment.name)"
                }
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }

    private func add(_ items: [PhotosPickerItem]) async {
        for item in items.prefix(ComposerBar.maxPhotos - photos.count) {
            guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
            let type = item.supportedContentTypes.first
            let number = photos.count + 1
            store.addPhoto(key, DraftPhoto(name: "photo-\(number).\(type?.preferredFilenameExtension ?? "jpeg")", mime: type?.preferredMIMEType, data: data))
        }
    }

    /// The first send: the thread made on the draft's copy and opened in the
    /// shell. The box empties at the click, as the desktop's composer does:
    /// what was sent (its text, name and photos) rides the strip's chip while
    /// the create runs, and what is written meanwhile is the next draft. Only
    /// a failed create gives the sent words and photos back.
    private func send() {
        guard canSend, let target else { return }
        busy = true
        sentCount += 1
        let key = key
        let (sent, sentPhotos) = store.take(key)
        let text = sent.text.trimmingCharacters(in: .whitespacesAndNewlines)
        // A keyboard action never animates: the field empties at once.
        Motion.withoutAnimation { show(store.draft(key) ?? sent.taken) }
        let client = target.client
        let thread = ProjectDrafts.threadDraft(sent, workspaceId: target.workspace?.id, projectId: target.project?.id, outside: outside, provider: choice.key.provider, model: choice.key.model, reasoning: choice.reasoning)
        store.beginSending(key, DraftSending(environmentId: client.environment.id, workspaceId: target.workspace?.id, projectId: target.project?.id, title: DraftSending.title(of: sent, text: text), threadType: sent.threadType, provider: thread.provider, model: thread.model, startedAt: Int(Date().timeIntervalSince1970 * 1_000)))
        Task {
            defer { busy = false }
            do {
                #if DEBUG
                // The proof's held send: the spinner and the chip stay up long enough to be shot.
                if TestHooks.action == "new-chat-held" { try? await Task.sleep(for: .seconds(TestHooks.draftHoldSeconds)) }
                #endif
                let meta = try await client.sendDraft(thread, text: text, photos: sentPhotos)
                store.created(key, sessionId: meta.id)
                navigator.open(.thread(environmentId: client.environment.id, sessionId: meta.id, seq: nil))
                // The chip stands in until the thread's meta lands in the host's list.
                for _ in 0..<100 where client.session(meta.id) == nil { try? await Task.sleep(for: .milliseconds(100)) }
                store.endSending(key)
            } catch {
                store.endSending(key)
                store.restore(key, draft: sent, photos: sentPhotos)
                show(store.draft(key) ?? sent)
                failure = ActionError.wrap(error).message
            }
        }
    }
}

/// The draft row, 24 pt under the composer's row and on its edges: the type
/// chip, the thread's name, the host for a linked project. Quiet controls in
/// the detail type and secondary, each touch reaching 44 pt.
private struct DraftRow: View {
    let pick: ThreadChoices.Pick
    /// The choices over the menu's rule; the rarer types follow.
    let first: [ThreadChoices.Pick]
    /// The host the draft starts on.
    let environmentId: String?
    @Binding var title: String
    let copies: [DraftComposer.Copy]
    let newCopyHosts: [EnvironmentClient]
    let setPick: (ThreadChoices.Pick) -> Void
    let setHost: (String) -> Void
    let newCopy: (EnvironmentClient) -> Void
    /// Return in the name: back to the message.
    let titleDone: () -> Void
    @ScaledMetric(relativeTo: .caption) private var titleMin = ComposerMetrics.titleMin

    var body: some View {
        // One row and one name field, whatever fits: a second copy of the field would take the focus from
        // the first as his words grew. A narrow row gives the host's name up (its glyph stays).
        HStack(spacing: TranscriptMetrics.glyphGap * 2) {
            typeMenu
                .fixedSize()
            titleField
            Spacer(minLength: 0)
            if copies.count > 1 || !newCopyHosts.isEmpty {
                hostMenu
                    // Offered the row less the type and the name's least width: its name shows when that holds it.
                    .layoutPriority(1)
            }
        }
        .transcriptType(TranscriptType.detail)
        .foregroundStyle(.secondary)
        .lineLimit(1)
        .padding(.horizontal, ComposerMetrics.inset)
        .frame(minHeight: ComposerMetrics.row)
    }

    /// The thread's name, the desktop's DraftTitleField: one line sized to
    /// its words and giving way before the pickers do, the placeholder in the
    /// row's quiet color, the typed name in the primary one.
    private var titleField: some View {
        TextField("Name this thread", text: $title)
            .foregroundStyle(.primary)
            .submitLabel(.next)
            .onSubmit(titleDone)
            .textInputAutocapitalization(.sentences)
            .frame(minWidth: titleMin)
            .rowHit()
            // It gives way first: the pickers keep their words.
            .layoutPriority(-1)
            .accessibilityLabel("Thread name")
    }

    /// Chat, Master and Prototype first, the desktop's draft switch, then the rarer types under a rule.
    private var typeMenu: some View {
        Menu {
            Section {
                ForEach(first) { choice in typeRow(choice) }
            }
            Section {
                ForEach(ThreadChoices.others) { choice in typeRow(choice) }
            }
        } label: {
            HStack(spacing: TranscriptMetrics.wordGap) {
                Glyph(pick.icon, size: .small)
                    .foregroundStyle(pick.tint)
                Text(pick.label)
            }
            .rowHit()
        }
        .menuOrder(.fixed)
        .quietMenu()
        .accessibilityLabel("Thread type: \(pick.label)")
    }

    private func typeRow(_ choice: ThreadChoices.Pick) -> some View {
        Button {
            setPick(choice)
        } label: {
            Label {
                Text(choice.label)
                Text(choice.hint)
            } icon: {
                Image(icon: choice == pick ? .checkmark : choice.icon)
            }
        }
    }

    private var hostMenu: some View {
        let current = copies.first { $0.id == environmentId } ?? copies.first
        return Menu {
            ForEach(copies) { copy in
                // One that cannot take the thread now stands with why.
                let block = copy.client.operateBlock?.text(now: Date().timeIntervalSince1970 * 1000)
                Button {
                    setHost(copy.id)
                } label: {
                    Label {
                        Text(copy.client.environment.name)
                        if let block { Text(block) }
                    } icon: {
                        if copy.id == current?.id { Image(icon: .checkmark) }
                    }
                }
                .disabled(block != nil && copy.id != current?.id)
            }
            if !newCopyHosts.isEmpty {
                Section {
                    ForEach(newCopyHosts, id: \.environment.id) { client in
                        Button("New copy on \(client.environment.name)", icon: .plus) { newCopy(client) }
                    }
                }
            }
        } label: {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: TranscriptMetrics.wordGap) {
                    Glyph(.desktopcomputer, size: .small)
                    Text(current?.client.environment.name ?? "")
                }
                Glyph(.desktopcomputer, size: .small)
            }
            .rowHit()
        }
        .menuOrder(.fixed)
        .quietMenu()
        .accessibilityLabel("Host: \(current?.client.environment.name ?? "")")
    }
}
