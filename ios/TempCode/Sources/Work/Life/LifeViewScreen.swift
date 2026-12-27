import LifeKit
import LifeKitUI
import SwiftUI
import TempCodeClient
import TempCodeContract

/// One of a Work workspace's LifeOS views (milestone 47): LifeKitUI's Mail,
/// Tasks or Agenda, narrowed to the workspace's sector, inside the
/// workspace's `WorkLifeHost`; or one of the Work tab's places for every job
/// (`LifePlaceScreen`), inside the every-job host. The screens keep LifeOS's own type ladder
/// (the approved phone-life page); their sheets and Start Thread are `lifeSheets`'.
struct LifeViewScreen: View {
    enum Kind: String, CaseIterable, Identifiable {
        case mail, tasks, agenda, projects
        var id: String { rawValue }
        var title: String { rawValue.capitalized }
        var icon: Icon {
            switch self {
            // The Work list's glyph for each place, so a place has one glyph wherever it is named; Projects its own,
            // apart from Files' folder.
            case .mail: WorkPlace.mail.icon
            case .tasks: WorkPlace.tasks.icon
            case .agenda: WorkPlace.agenda.icon
            case .projects: .squareStack3dUp
            }
        }
    }

    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.shellPose) private var pose
    @Bindable var host: WorkLifeHost
    let view: Kind
    /// On Projects: one project's page, drawn once the job's session is ready (Today's Open project).
    var project: String? = nil
    var linkedTask: (sector: String, id: String)? = nil
    @State private var openedTask: String?
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            switch host.phase {
            case .loading:
                // The session signing in: an act in flight, not rows on their way (the kit's screens draw their own).
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .tcGround()
                    .tcTitle(view.title)
            case .unavailable(let words):
                let down = LifeosDownPress(host: host)
                // A sign-in this key may not open on the host is mended on a computer that manages it: the one line.
                EmptyState(words, icon: view.icon, detail: down.elsewhere) {
                    down.actions(retry: { await host.prepare() })
                }
                .tcGround()
                .tcTitle(view.title)
            case .ready:
                if let store = host.store, let scene = host.scene {
                    screen
                        .foot()
                        // The kit screen's own title (Inbox, Waiting on, the month), at the bar's leading edge where
                        // every title is drawn: the bar's own is clear (`TitleBar.leading`). Mail's mailbox and account
                        // pickers hang under it with the chevron right after the words; the kit hangs none of its own.
                        .modifier(KitTitle(title: kitTitle(scene), mailbox: view == .mail && !host.waitingOn, beside: view == .tasks))
                        .environment(\.lifeHostTitles, true)
                        .lifeChrome(store: store, scene: scene)
                        // Mail's outcomes go to this capsule only while it is on screen (`MailPresses.say`).
                        .task(id: ObjectIdentifier(scene)) { await MailPresses.shared.footShown(scene) }
                        .environment(\.lifeSectors, host.sectors)
                        .background {
                            if let linkedTask, openedTask != linkedTask.id, host.sector?.rawValue == linkedTask.sector, scenePhase == .active {
                                // Read through this job's own store. The task may have moved since Today listed it.
                                let query = store.live.query("tasks:get", ["id": .string(linkedTask.id)], as: TaskDetail.self)
                                Color.clear
                                    .onAppear { store.live.hold(query.key) }
                                    .onDisappear { store.live.release(query.key) }
                                    .onChange(of: query.value, initial: true) { _, value in
                                        guard query.failure == nil, let row = value?.task, row.id == linkedTask.id, row.sector == host.sector,
                                              host.store === store, host.sheet == nil else { return }
                                        openedTask = linkedTask.id
                                        host.present(.task(id: row.id), facing: .trailing)
                                    }
                            }
                        }
                }
            }
        }
        .navigationTitle(view.title)
        .lifeSheets(host)
        // A project's document or sheet, in the hosted editor (M5b).
        .onChange(of: host.openingDocument) {
            guard let item = host.openingDocument else { return }
            host.openingDocument = nil
            // Pushed over the project's page in the detail, so Back returns to it.
            navigator.detailStack.append(Route.file(environmentId: host.client.environment.id, item: item, sessionId: nil))
        }
        .toolbar {
            if view == .mail, host.phase == .ready {
                // On the open Duo, Mail's two pages share one bar, and its own items already fill the trailing edge:
                // a fifth there is folded by the system into a second "…". Waiting On sits by the title instead.
                ToolbarItem(placement: pose.isSplit ? .topBarLeading : .primaryAction) {
                    // One drawing in both states (a glyph has no filled twin). On, the chosen disc (`foreground` at
                    // 12 %, `tcChosen`) sits behind it and the title names the view; its trait says it to VoiceOver.
                    // A plain image, not a `Label`: the bar draws a label's icon as a bare image and drops the disc
                    // behind it (council 1, m2-04), as the job filter's plain image keeps its own.
                    Button {
                        host.waitingOn.toggle()
                    } label: {
                        Image(icon: .hourglass)
                            .padding(WaitingOnMark.inset)
                            .tcChosen(host.waitingOn)
                    }
                    .accessibilityLabel("Waiting On")
                    .accessibilityIdentifier("mail-waiting-on")
                }
            }
        }
        // Agenda's clash lines and leave times, read again when the host's clashes move.
        .task(id: view == .agenda ? host.client.work.clashesRev : -1) {
            if view == .agenda { await host.loadMarks() }
        }
        .preparing(host)
        .onAppear { ShownLifeHost.shared.host = host }
        .accessibilityIdentifier("life-\(view.rawValue)")
    }

    /// What the kit's screen calls itself: the mailbox or Waiting on, the sector's tasks, the month (with its year only
    /// when it is not this year's), Projects.
    private func kitTitle(_ scene: LifeScene) -> String {
        switch view {
        case .mail: host.waitingOn ? "Waiting on" : scene.mail.box.title
        case .tasks: host.sector?.label ?? view.title
        case .agenda: AgendaCalendar.title(for: scene.agenda.day, now: Date(), calendar: .autoupdatingCurrent)
        case .projects: view.title
        }
    }

    @ViewBuilder private var screen: some View {
        switch view {
        case .mail:
            // Waiting on: mail he sent that no one answered, with Nudge and Dismiss (LifeKitUI's own screen).
            if host.waitingOn { MailWaitingScreen() } else { MailScreen() }
        case .tasks: TasksScreen()
        case .agenda: AgendaScreen()
        case .projects:
            // The workspace's sector's projects; a project pushes in the shell's own stack.
            if let project {
                ProjectScreen(projectId: project)
                    .projectDestinations()
            } else if let sector = host.sector {
                ProjectsList(sector: sector)
                    .projectDestinations()
            } else {
                EmptyState("No Sector", icon: .folder)
                    .tcGround()
            }
        }
    }
}

/// A kit screen's title at the bar's leading edge: Mail's with the kit's `MailboxMenu` under it; beside a control the
/// kit puts in the bar's middle (Tasks' Today and All), the kit's title recipe with the bar's 8 pt item gap after the
/// words; the rest plain.
private struct KitTitle: ViewModifier {
    let title: String
    let mailbox: Bool
    let beside: Bool

    func body(content: Content) -> some View {
        if mailbox {
            content.tcTitle(title) { MailboxMenu() }
        } else if beside {
            content
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Text(title)
                            .textStep(.screen)
                            .lineLimit(1)
                            // The bar gives a leading item its ideal width only when it asks for it (the kit's `TitleText`).
                            .fixedSize(horizontal: true, vertical: false)
                            .padding(.trailing, KitTitleGap.beside)
                            .accessibilityHidden(true)
                    }
                    .sharedBackgroundVisibility(.hidden)
                }
        } else {
            content.tcTitle(title)
        }
    }
}

/// The bar's item gap between a leading title and a control in the bar's middle.
private enum KitTitleGap {
    static let beside: CGFloat = 8
}

/// The Waiting On bar control's glyph: this much round it, as the job filter's.
private enum WaitingOnMark {
    static let inset: CGFloat = 4
}

/// The sheets of a LifeOS session's screen (the kit's own, and New Thread about an item) and the threads it opens. One
/// session serves several screens at once (Mail over a person's page, a job's list beside its conversation), so only the
/// screen that came up last presents: two asked to raise one sheet raise neither well.
private struct LifeSheets: ViewModifier {
    @Bindable var host: WorkLifeHost
    @State private var screen = WorkLifeHost.Screen()
    @State private var owner = UUID()
    @Environment(NavigationRouter.self) private var router
    @Environment(ShellNavigator.self) private var navigator

    func body(content: Content) -> some View {
        content
            .onAppear { host.cameUp(screen) }
            .onChange(of: host.sheet?.id) { _, id in
                if id == nil { router.lifeSheets.set(owner, presented: false) }
            }
            .sheet(item: shown($host.sheet)) { presented in
                if let store = host.store, let scene = host.scene {
                    LifeSheetView(presented.sheet)
                        .onAppear { router.lifeSheets.set(owner, presented: true) }
                        .onDisappear { router.lifeSheets.set(owner, presented: false) }
                        .sheetPage(facing: presented.side, size: presented.sheet.size)
                        .lifeChrome(store: store, scene: scene)
                        .lifeHostLook()
                        // A presentation starts its own styles: the root's three inks, neutral tint, spinner and switch again
                        // (`tcSheet` carries them for our own sheets; the kit's sheet keeps its own presentation, `sheetPage`).
                        .rootLook()
                }
            }
            .sheet(item: shown($host.starting)) { draft in StartThreadSheet(host: host, draft: draft) }
            .onChange(of: host.opening) {
                guard let thread = host.opening, host.presents(screen) else { return }
                host.opening = nil
                navigator.open(.thread(environmentId: thread.environmentId, sessionId: thread.sessionId, seq: nil))
            }
    }

    private func shown<Item>(_ item: Binding<Item?>) -> Binding<Item?> {
        Binding(get: { host.presents(screen) ? item.wrappedValue : nil }, set: { item.wrappedValue = $0 })
    }
}

extension View {
    /// Makes this screen's LifeOS session: when it comes on screen, for a fresh session a parent's redraw hands it, and
    /// when its computer's link comes up after the first try failed.
    func preparing(_ host: WorkLifeHost) -> some View {
        self.task(id: ObjectIdentifier(host)) { await host.prepare() }
            .onChange(of: host.client.work.linkUps) { Task { await host.linkedAgain() } }
    }

    /// The sheets and the threads this LifeOS session's screen raises: every screen on a `WorkLifeHost` carries it.
    func lifeSheets(_ host: WorkLifeHost) -> some View {
        modifier(LifeSheets(host: host))
    }
}

/// New Thread about a task, a mail, an event, a conversation or a person: the item as a chip over the job it starts in,
/// his words, and under them the threads already about it, which open. Ask on a mail makes the chat beside it.
/// Nothing runs until he presses Start.
struct StartThreadSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var model
    let host: WorkLifeHost
    let draft: ItemDraft
    @State private var text = ""
    @State private var saving = false
    @State private var error: String?
    @FocusState private var focused: Bool

    private var ask: Bool { draft.mailThreadId != nil }

    var body: some View {
        let links = links
        let threads = ItemThreads.rows(links?.value ?? [], known: known)
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: Layout.tagGap) {
                        ItemChip(chip: draft.chip)
                        Text(draft.seat.name).textStep(.meta)
                            .accessibilityLabel("In \(draft.seat.name)")
                            .accessibilityIdentifier("start-thread-job")
                    }
                    .padding(.vertical, Layout.rowVertical)
                    .tcRow()
                    TextField(ask ? "Ask about this mail" : "What should it do?", text: $text, axis: .vertical)
                        .lineLimit(3...12)
                        .focused($focused)
                        // The field's edge takes the accent while it holds the caret (its focus is this sheet's).
                        .tcField(focused: focused)
                        .padding(.vertical, Layout.rowVertical)
                        .tcRow()
                        .accessibilityIdentifier("start-thread-text")
                } footer: {
                    if let error { Text(error).textStep(.meta, tint: Tint.destructiveText).tcFooter() }
                }
                // Under the field, so a read that lands moves nothing he is touching.
                if !threads.isEmpty {
                    Section {
                        ForEach(threads) { thread in
                            LineRow(title: thread.title, line: thread.done ? "Done" : nil, trail: TimeFormat.stamp(Int(thread.at))) {
                                dismiss()
                                host.opening = ThreadAt(environmentId: thread.environmentId, sessionId: thread.sessionId)
                            }
                            .padding(.vertical, Layout.rowVertical)
                            .tcRow()
                            .accessibilityIdentifier("item-thread")
                        }
                    } header: {
                        SectionHeader("Threads about this")
                    }
                }
            }
            .tcList()
            .navigationTitle(ask ? "Ask" : "New Thread")
            .tcTitle(ask ? "Ask" : "New Thread")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button(ask ? "Ask" : "Start") { Task { await start() } }
                            .disabled(ask && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            .accessibilityIdentifier("start-thread-start")
                    }
                }
            }
            .holdingChats(host.store, keys: links.map { [$0.key] } ?? [])
            .onAppear {
                focused = true
                #if DEBUG
                // The work set: `TC_TEST_ACTION=start-thread` writes the words and presses Start.
                if TestHooks.action == "start-thread", TestHooks.once("start-thread") {
                    text = "Draft a reply that confirms the hold"
                    Task {
                        try? await Task.sleep(for: .seconds(3))
                        await start()
                    }
                }
                #endif
            }
        }
        .tcSheet(.form)
    }

    /// The item's links, live on the session its screen reads; nil for a kind LifeOS links no thread to (a person).
    private var links: LiveQuery<[ItemLink]>? {
        guard let entity = ItemThreads.entity(draft.chip) else { return nil }
        return host.store?.live.query(ItemThreads.query, ["entity": .object(["table": .string(entity.table), "id": .string(entity.id)])])
    }

    private func known(_ environmentId: String, _ sessionId: String) -> ItemThreads.Known {
        guard let client = model.registry.client(environmentId) else { return .unpaired }
        if let session = client.session(sessionId) { return .here(title: session.title) }
        return client.status.fresh ? .gone : .unheard
    }

    private func start() async {
        saving = true
        defer { saving = false }
        do {
            let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
            let client = draft.seat.client, workspaceId = draft.seat.workspaceId
            let session = if let mail = draft.mailThreadId {
                try await client.work.startMailChat(workspaceId: workspaceId, mailThreadId: mail, about: draft.chip, text: words)
            } else {
                try await client.work.startThread(workspaceId: workspaceId, about: draft.chip, text: words)
            }
            dismiss()
            host.opening = ThreadAt(environmentId: client.environment.id, sessionId: session.id)
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}

/// An item chip in a composer box: 28 pt, the row corner, the `muted` step, the kind's glyph in muted and its label.
struct ItemChip: View {
    let chip: ContextChip
    var onRemove: (() -> Void)?
    /// The chip's height grows with the text, from the strip's chip at the default size.
    @ScaledMetric(relativeTo: .footnote) private var height = StripMetrics.chip
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: 6) {
            Glyph(Self.icon(chip.kind), size: .small)
                .foregroundStyle(.secondary)
            Text(chip.label)
                .textStep(.meta)
                .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
            if let onRemove {
                // The × reaches 44 pt around it without making the chip taller.
                Button(action: onRemove) {
                    Glyph(.xmark, size: .small)
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.pressableControl)
                .accessibilityLabel("Remove")
                    // The hit shape reaches 44 pt around the glyph; the layout keeps the glyph's own size, so the ×
                    // never overlaps the label at large sizes.
                    .contentShape(Rectangle().inset(by: -(Layout.rowHeight - StripMetrics.glyph) / 2))
            }
        }
        .padding(.horizontal, 8)
        .frame(minHeight: height)
        .background(Surface.muted, in: .corner(Radius.row))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("item-chip")
    }

    /// The kind's glyph to draw.
    static func icon(_ kind: ContextChip.Kind) -> Icon { Icon(named: symbol(kind)) }

    /// The kind's glyph by name, for callers that keep names (ComposerMentions wraps it in `Icon(named:)`).
    static func symbol(_ kind: ContextChip.Kind) -> String {
        switch kind {
        // The desktop's chip glyphs (work/canvas/ComposerChips.tsx `CHIP_GLYPH`), by their names in the icon table.
        case .task: "tc.kind.task"
        case .mail: Symbol.mail
        case .event: Symbol.agenda
        case .project: "briefcase"
        case .person: "person"
        case .doc: "tc.kind.doc"
        case .file: "doc"
        case .msform: "list.bullet.rectangle"
        // A poll or a booking page: the desktop draws CalendarCheck, which the phone's icon table does not hold yet.
        case .meet: "calendar"
        case .item: "tc.kind.template"
        case .held: WorkGlyph.outbox
        case .routine: "clock"
        case .card: "rectangle.split.3x1"
        case .chat: "tc.kind.chat"
        case .selection, .unknown: "text.quote"
        }
    }
}

/// LifeOS down on a job's computer, answered by one rule wherever it is read: Mail, Tasks, Agenda, People, a person,
/// Messages and a conversation (IOS-DESIGN "LifeOS down", `LifeosPress`). Try Again only for silence, a spinner for a
/// connect, "Open on <computer>" (Settings → Connections there) for a sign-in this key may open, else where to sign in.
@MainActor
struct LifeosDownPress {
    let host: WorkLifeHost

    private var name: String { host.client.environment.name }
    /// Settings → Connections on the host, where its LifeOS sign-in is made: the host asks admin for a Settings target
    /// (reveal.ts), beyond reveal, as Connections' own "Open on" does.
    private var maySignIn: Bool { host.client.work.may(.reveal) && host.client.environment.caps.contains(.admin) }
    var press: LifeosPress { .of(host.down, connecting: host.connecting, maySignIn: maySignIn, host: name) }
    /// Where a sign-in this key may not open is mended; nil for every other state.
    var elsewhere: String? { LifeosPress.elsewhere(host.down, maySignIn: maySignIn, host: name) }

    /// The reason with where to sign in after it, for a page whose title is not the reason.
    func line(_ words: String) -> String {
        LifeosPress.line(words, down: host.down, maySignIn: maySignIn, host: name)
    }

    func openSignIn() async {
        do {
            try await host.client.work.reveal(RevealTarget(settings: .connections))
            FleetToastCenter.shared.post(note: "Opened on \(name)")
        } catch {
            FleetToastCenter.shared.post(message: ActionError.wrap(error).message)
        }
    }

    /// An unavailable page's actions; `retry` is its Try Again.
    @ViewBuilder func actions(retry: @escaping () async -> Void) -> some View {
        switch press {
        case .wait: ProgressView()
        case .tryAgain: Button("Try Again") { Task { await retry() } }.tcButton(.secondary, size: .small)
        case .open(let label): Button(label) { Task { await openSignIn() } }.tcButton(.secondary, size: .small)
        case .none: EmptyView()
        }
    }

    /// A list's failed row (`WorkPlaceScreen`): the words with where to sign in, and its press. `retry` also answers a
    /// page that failed under a session that reads, as before; a sign-in this key may not open gets none, and a
    /// connect the spinner in the press's place (`waits`), as `actions` gives a page.
    func row(_ failure: String?, retry: @escaping () async -> Void) -> (words: String?, retry: (() async -> Void)?, press: String, waits: Bool) {
        guard let failure else { return (nil, nil, "Try Again", false) }
        switch press {
        case .wait: return (failure, nil, "Try Again", true)
        case .tryAgain: return (failure, retry, "Try Again", false)
        case .open(let label): return (failure, { await openSignIn() }, label, false)
        case .none: return (line(failure), host.down == nil ? retry : nil, "Try Again", false)
        }
    }
}
