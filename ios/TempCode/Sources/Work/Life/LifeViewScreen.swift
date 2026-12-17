import LifeKit
import LifeKitUI
import SwiftUI
import TempCodeClient
import TempCodeContract

/// One of a Work workspace's LifeOS views (milestone 47): LifeKitUI's Mail,
/// Tasks or Agenda, narrowed to the workspace's sector, inside the
/// workspace's `WorkLifeHost`; or one of the Work tab's places for every job
/// (`LifePlaceScreen`), inside the every-job host. The screens keep LifeOS's own type ladder
/// (the approved phone-life page); their sheets and Start Thread are this
/// screen's.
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
    @State private var sheetOwner = UUID()
    @Environment(NavigationRouter.self) private var router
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
        .onChange(of: host.sheet?.id) { _, id in
            if id == nil { router.lifeSheets.set(sheetOwner, presented: false) }
        }
        .sheet(item: $host.sheet) { presented in
            if let store = host.store, let scene = host.scene {
                LifeSheetView(presented.sheet)
                    .onAppear { router.lifeSheets.set(sheetOwner, presented: true) }
                    .onDisappear { router.lifeSheets.set(sheetOwner, presented: false) }
                    .sheetPage(facing: presented.side, size: presented.sheet.size)
                    .lifeChrome(store: store, scene: scene)
                    .lifeHostLook()
                    // A presentation starts its own styles: the root's three inks, neutral tint, spinner and switch again
                    // (`tcSheet` carries them for our own sheets; the kit's sheet keeps its own presentation, `sheetPage`).
                    .rootLook()
            }
        }
        .sheet(item: $host.starting) { chip in
            StartThreadSheet(host: host, chip: chip)
        }
        .sheet(item: $host.asking) { draft in
            StartThreadSheet(host: host, chip: draft.chip, ask: draft)
        }
        .onChange(of: host.started) {
            guard let session = host.started else { return }
            host.started = nil
            navigator.open(.thread(environmentId: host.client.environment.id, sessionId: session.id, seq: nil))
        }
        // A nudge's thread, or the chat Ask found beside a mail.
        .onChange(of: host.opening) {
            guard let id = host.opening else { return }
            host.opening = nil
            navigator.open(.thread(environmentId: host.client.environment.id, sessionId: id, seq: nil))
        }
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
        .task(id: ObjectIdentifier(host)) { await host.prepare() } // a fresh session from a parent redraw is asked for too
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

extension ContextChip: @retroactive Identifiable {
    public var id: String { ChipWords.line(self) }
}

/// Start Thread on a task, a mail or an event: the item as a chip in the box above his words.
/// Nothing runs until he presses Start.
struct StartThreadSheet: View {
    @Environment(\.dismiss) private var dismiss
    let host: WorkLifeHost
    let chip: ContextChip
    /// Ask on a mail: the first send makes the chat beside it (`mailAdopt`), else an ordinary thread.
    var ask: AskDraft?
    @State private var text = ""
    @State private var saving = false
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ItemChip(chip: chip)
                        .padding(.vertical, Layout.rowVertical)
                        .tcRow()
                    TextField(ask == nil ? "What should it do?" : "Ask about this mail", text: $text, axis: .vertical)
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
            }
            .tcList()
            .navigationTitle(ask == nil ? "New Thread" : "Ask")
            .tcTitle(ask == nil ? "New Thread" : "Ask")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button(ask == nil ? "Start" : "Ask") { Task { await start() } }
                            .disabled(ask != nil && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            .accessibilityIdentifier("start-thread-start")
                    }
                }
            }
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

    private func start() async {
        saving = true
        defer { saving = false }
        do {
            let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
            let session: SessionMeta
            if let ask {
                session = try await host.client.work.startMailChat(workspaceId: ask.workspaceId, mailThreadId: ask.mailThreadId, about: chip, text: words)
            } else {
                guard let workspaceId = host.startIn else { return }
                session = try await host.client.work.startThread(workspaceId: workspaceId, about: chip, text: words)
            }
            dismiss()
            host.started = session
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
