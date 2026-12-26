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
/// this thread", 80 characters, the title the first send gives it). Over the box stands
/// where the thread files and the computer it runs on (`DraftWhereRow`): a pick moves the
/// draft whole; a key that cannot send reads why in the box. Everything is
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
    @Environment(NewThreadPresenter.self) private var presenter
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

    /// What the draft's settings are read for: the computer, the workspace there, and its link coming up.
    private struct Settings: Hashable {
        var host: String?
        var workspaceId: String?
        var open: Bool
    }

    /// The settings the row follows while he picked no model, and whether the catalog that names them is here.
    private struct Follows: Hashable {
        var provider: ProviderId
        var model: String
        var reasoning: Reasoning
        var picked: Bool
        var landed: Bool
    }

    private var at: DraftWhere { DraftWhere(scope: scope, draft: draft, settled: settledHost, registry: model.registry) }

    /// The computers whose key may start a chat outside every workspace; a Work Chat asks Work to be on there.
    static func chatHosts(work: Bool, _ registry: ClientRegistry) -> [EnvironmentClient] {
        registry.ordered.filter { work ? $0.work.isOn && $0.work.may(.sessionCreate) : $0.environment.allows(.operate) }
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

    /// The access shown is the one the thread starts with: his pick, else his setting for new threads there.
    private func mode(_ at: DraftWhere) -> Binding<PermissionPolicy> {
        Binding {
            DraftDefaults.permission(picked: draft.permission, defaults: defaults(at), approves: at.client?.environment.allows(.approve) ?? true)
        } set: { policy in
            draft.permission = policy
            keep()
        }
    }

    private func defaults(_ at: DraftWhere) -> ThreadDefaults? {
        at.client.flatMap { DraftDefaults.shared.of($0.environment.id, workspaceId: at.workspaceId) }
    }

    var body: some View {
        let at = at
        let known = defaults(at)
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
                DraftWhereRow(at: at, workOn: at.clients.contains { $0.work.isOn && $0.work.may(.sessionCreate) }, file: { file($0, at) }, setHost: setHost)
                TCGlassContainer {
                    ComposerBox(placeholder: ComposerRules.placeholder(for: nil), draft: typed, focused: $focused, blocked: at.block, canAttach: at.block == nil, attachEnabled: photos.count < ComposerBar.maxPhotos, onAttach: { picking = true }) {
                        ComposerButton(intent: .send, enabled: canSend && at.block == nil, offersQueue: false, holding: .constant(false), reduced: reduceMotion, busy: busy, onTap: send, onQueue: {})
                    }
                }
                if let client = at.client {
                    ComposerRowView(client: client, choice: choice, draftMode: mode(at), waiting: CatalogLoad.waitLine(hostName: client.environment.name, transport: client.status.transport, hasCatalog: choice.catalog != nil))
                }
                DraftRow(pick: ThreadChoices.Pick(type: draft.threadType, master: draft.master), first: at.outside == .chats ? ThreadChoices.outside : ThreadChoices.first, title: title, setPick: setPick, titleDone: { focused = true })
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
            if store.moved == key {
                // The draft was moved here, not opened: there is no push for the keyboard to wait out.
                store.moved = nil
                shownAt = ContinuousClock.now - Self.pushSettle
            }
            // A person's edit is kept under the key shown now, and takes the refusal away.
            typed.onEdit = {
                if failure != nil { failure = nil }
                keep()
            }
        }
        // The drafts wait 500 ms of quiet before they are written; leaving writes them now.
        .onChange(of: scenePhase) { if scenePhase != .active { store.flush() } }
        .onAppear { if shownAt == nil { shownAt = ContinuousClock.now } }
        .onDisappear {
            store.flush()
            // A composer that left takes no focus when it comes back.
            focusPending = false
            shownAt = nil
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
        .task(id: at.client.map { CatalogChoice.trigger($0) }) {
            guard let client = at.client else { return }
            // The saved pick seeds the picker once per host; the link coming and going keeps the picker.
            if seededHost != client.environment.id, let provider = draft.provider, let model = draft.model {
                choice = CatalogChoice(provider: provider, model: model, reasoning: draft.reasoning)
            }
            seededHost = client.environment.id
            await choice.load(client)
        }
        // With no pick the row shows his settings for new threads there, and the send leaves them to the host.
        .task(id: Settings(host: at.client?.environment.id, workspaceId: at.workspaceId, open: at.client?.status.transport == .open)) {
            if let client = at.client, client.status.transport == .open { await DraftDefaults.shared.ask(client, workspaceId: at.workspaceId) }
        }
        .onChange(of: known.map { Follows(provider: $0.provider, model: $0.model, reasoning: $0.reasoning, picked: draft.model != nil, landed: choice.catalog != nil) }, initial: true) { _, follows in
            if let follows, !follows.picked { choice.show(provider: follows.provider, model: follows.model, reasoning: follows.reasoning) }
        }
        // What the menu of places lists of LifeOS, asked once as the draft comes on screen.
        .task(id: at.clients.filter { $0.work.isOn && $0.status.transport == .open }.map(\.environment.id)) {
            await withTaskGroup(of: Void.self) { group in
                for client in at.clients { group.addTask { await LifeProjects.shared.ask(client) } }
            }
        }
        .onChange(of: at.client.flatMap { $0.operateBlock == nil ? $0.environment.id : nil }, initial: true) { _, host in
            if settledHost == nil { settledHost = host }
        }
        .onChange(of: choice.key) { keepChoice() }
        .onChange(of: choice.reasoning) { keepChoice() }
        #if DEBUG
        .task {
            // The proof's `draft:` on a shell with no thread open: the text lands as if typed; nothing sends.
            // `new-chat`: the chat draft New thread focused types its message and sends it, once. `draft-send` is
            // the same on the draft that is open, wherever it files (Home opens a workspace's for `new-chat`).
            // `draft-type:master`: the draft takes that choice, as a pick in its type menu would.
            guard !Self.launchActed, let action = TestHooks.action else { return }
            if action.hasPrefix("draft-type:") {
                Self.launchActed = true
                let id = String(action.dropFirst(11))
                if let pick = (ThreadChoices.first + ThreadChoices.others).first(where: { $0.id == id }) { setPick(pick) }
            } else if action.hasPrefix("draft-file:") {
                // `draft-file:<job>/<place>`: words typed, then the draft filed there, as picks in the menu of places would.
                Self.launchActed = true
                typed.seed("Words that stay with the draft")
                keep()
                focused = true
                try? await Task.sleep(for: .seconds(2))
                if let found = DraftWhere.named(String(action.dropFirst(11)), clients: at.clients) { file(.place(found.place, found.tab), self.at) }
            } else if action.hasPrefix("draft:") {
                Self.launchActed = true
                typed.seed(String(action.dropFirst(6)))
                keep()
                focused = true
            } else if action == "new-chat" || action == "draft-send" {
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

    /// He filed the draft somewhere else. In the same shell only its place changes; else the draft moves whole, its
    /// photos too, and its new shell opens with the keyboard still up.
    private func file(_ pick: DraftWhereRow.Pick, _ at: DraftWhere) {
        let to: String?
        var filed: ProjectDraft.Filed?
        switch pick {
        case .chats(let work): to = work ? HomeSections.workChatsKey : HomeSections.chatsKey
        case .place(let place, let tab):
            to = DraftWhere.shellKey(place, clients: at.clients)
            filed = .init(tab: tab.id, place: place.id)
        }
        guard let to else { return }
        failure = nil
        // Chats has no master: its batch needs a place to land.
        if case .chats(work: false) = pick { draft.master = false }
        guard to != key else {
            draft = draft.filing(filed)
            settledHost = nil
            return keep()
        }
        keep()
        let held = focused
        store.move(from: key, to: to, filed: filed)
        if !held { store.focusRequest = nil }
        presenter.show(to)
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
        let at = at
        guard canSend, at.block == nil, let client = at.client, let destination = at.destination(scope: scope) else { return }
        failure = nil
        busy = true
        sentCount += 1
        let key = key
        let (sent, sentPhotos) = store.take(key)
        let text = sent.text.trimmingCharacters(in: .whitespacesAndNewlines)
        // A keyboard action never animates: the field empties at once.
        Motion.withoutAnimation { show(store.draft(key) ?? sent.taken) }
        // No pick of his: the host's own settings name the model, as it does the access.
        let settings = defaults(at)
        let hostPicks = sent.model == nil && settings?.provider == choice.key.provider && settings?.model == choice.key.model
        let thread = ProjectDrafts.threadDraft(sent, workspaceId: destination.workspaceId, projectId: destination.projectId, outside: at.outside, fromJob: destination.fromJob, hostPicks: hostPicks, provider: choice.key.provider, model: choice.key.model, reasoning: choice.reasoning)
        store.beginSending(key, DraftSending(environmentId: client.environment.id, workspaceId: destination.workspaceId, projectId: destination.projectId, title: DraftSending.title(of: sent, text: text), threadType: sent.threadType, provider: thread.provider, model: thread.model, startedAt: Int(Date().timeIntervalSince1970 * 1_000)))
        Task {
            defer { busy = false }
            do {
                #if DEBUG
                // The proof's held send: the spinner and the chip stay up long enough to be shot.
                if TestHooks.action == "new-chat-held" { try? await Task.sleep(for: .seconds(TestHooks.draftHoldSeconds)) }
                #endif
                let meta = try await client.sendDraft(thread, to: destination, text: text, photos: sentPhotos)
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
/// chip and the thread's name. Quiet controls in the detail type and
/// secondary, each touch reaching 44 pt.
private struct DraftRow: View {
    let pick: ThreadChoices.Pick
    /// The choices over the menu's rule; the rarer types follow.
    let first: [ThreadChoices.Pick]
    @Binding var title: String
    let setPick: (ThreadChoices.Pick) -> Void
    /// Return in the name: back to the message.
    let titleDone: () -> Void

    var body: some View {
        // One row and one name field, whatever fits: a second copy of the field would take the focus from
        // the first as his words grew.
        HStack(spacing: TranscriptMetrics.glyphGap * 2) {
            typeMenu
                .fixedSize()
            titleField
            Spacer(minLength: 0)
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
            .frame(minWidth: ComposerMetrics.titleMin)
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
}
