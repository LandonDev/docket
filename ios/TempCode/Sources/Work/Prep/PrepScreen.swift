import SwiftUI
import TempCodeClient
import TempCodeContract

/// A meeting's page, in the detail (docs/IOS-DESIGN.md "Work on the phone", ### A meeting's page): the event's
/// title over one line (when, where, when to leave), then what the host keeps for it (`work.prep.page`). Before
/// the meeting the brief leads; after it the outcome does: the summary, his notes, what was decided, the tasks
/// he ticks and files, open questions, the follow-up mail that waits in the Outbox. The bar holds the one verb
/// where the meeting stands (Prepare, Preparing, Add Notes, Follow Up, Following Up) and More. Prepare and Follow
/// Up each start a Work thread that only drafts; nothing here sends.
struct PrepScreen: View {
    @Environment(AppModel.self) private var model
    let environmentId: String
    let workspaceId: String
    let eventId: String

    var body: some View {
        if let client = model.registry.client(environmentId) {
            PrepPageView(client: client, life: MessagesReads.host(environmentId: environmentId, workspaceId: workspaceId, registry: model.registry), workspaceId: workspaceId, eventId: eventId)
                .id("\(environmentId)|\(workspaceId)|\(eventId)")
        } else {
            EmptyState("Meeting Not Here", icon: .calendar, detail: "Its job’s computer is not paired with \(ThisDevice.thisDevice).")
                .tcGround()
                .navigationBarTitleDisplayMode(.inline)
        }
    }
}

private struct PrepPageView: View {
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.openURL) private var openURL
    let client: EnvironmentClient
    /// The job's LifeOS session, where New Thread reads the threads about this meeting; nil for a job not listed yet.
    let life: WorkLifeHost?
    let workspaceId: String
    let eventId: String
    @State private var page: PrepPagePhone?
    @State private var readError: String?
    @State private var line: String?
    /// The line is a read that did not refresh, so Retry reads again; a press that failed keeps its reason, no Retry.
    @State private var lineRead = false
    @State private var starting = false
    @State private var ticks = PrepTicks()
    /// His notes as he types, read only by the notes section and its quiet timer, so a key re-runs those alone.
    @State private var notes = PrepNotes()
    @State private var writing = false
    @FocusState private var notesFocused: Bool

    private var now: Double { Date().timeIntervalSince1970 * 1000 }

    var body: some View {
        content
            .navigationTitle(page?.event.title ?? "Meeting")
            .tcTitle(page?.event.title ?? "Meeting")
            .toolbar {
                if let page {
                    ToolbarItem(placement: .primaryAction) { verb(page) }
                    ToolbarItem(placement: .primaryAction) { more(page) }
                }
            }
            .refreshable { await read() }
            // Read again on its push, and when its computer comes back.
            .readsHost(client, rev: client.work.prepRev[workspaceId] ?? 0, holds: page != nil) { await read() }
            .modifier(PrepThreads(life: life))
            .background { PrepNotesQuiet(notes: notes) { await save(force: false) } }
            .onChange(of: phase) { _, now in if now != .active { Task { await save(force: true) } } }
            .onDisappear { Task { await save(force: true) } }
            .pageMeasure(.page)
            .accessibilityIdentifier("prep")
    }

    // MARK: - the page

    @ViewBuilder private var content: some View {
        if let page {
            List {
                Section {
                    Text(PrepRules.whenLine(page.event, now: now, calendar: .current))
                        .textStep(.meta)
                        .padding(.vertical, Layout.rowVertical)
                        .tcRow()
                    if let join = PrepRules.joinURL(page.event), !PrepRules.isOver(page.event, now: now, calendar: .current) {
                        Button { openURL(join) } label: {
                            Text("Join")
                                .textStep(.title, tint: Tint.link)
                                .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.pressable)
                        .tcRow()
                        .accessibilityHint(join.host() ?? "")
                        .accessibilityIdentifier("prep-join")
                    }
                    if let line {
                        stateLine(line, retry: lineRead)
                    } else if let words = PrepRules.problemWords(page.problems) {
                        stateLine(words, retry: true)
                    }
                }
                if page.doc.after != nil {
                    after(page)
                    brief(page, title: "Brief")
                } else {
                    if showsNotes(page) { notes(page) }
                    brief(page, title: nil)
                }
                facts(page)
            }
            .tcList()
            .scrollDismissesKeyboard(.interactively)
        } else if let failure = readError {
            EmptyState("Can’t Read This Meeting", icon: .calendar, detail: failure) {
                // The bones in the error's place while it reads, then the page or the new reason.
                Button("Try Again") { self.readError = nil; Task { await read() } }
                    .tcButton(.secondary, size: .small)
            }
            .tcGround()
        } else {
            PageBones(label: "Loading the meeting")
        }
    }

    /// A fault in one line, the failed-read row of every Work place; `retry`: what it says is the read's, and Try
    /// Again reads the page again.
    private func stateLine(_ words: String, retry: Bool) -> some View {
        FailedRead(words: words, retry: retry ? { await read() } : nil, identifier: "prep-state", tint: Tint.destructiveText)
    }

    /// The brief: what matters, what was agreed, the files it names; its bones while its thread writes.
    @ViewBuilder private func brief(_ page: PrepPagePhone, title: String?) -> some View {
        if let brief = page.doc.brief {
            lines(title, brief.matters)
            lines("Agreed", brief.agreed)
        } else if PrepRules.briefWorks(page, now: now) {
            Section {
                Bones(label: "Preparing the brief") {
                    VStack(alignment: .leading, spacing: Layout.rowVertical) {
                        ForEach(0..<3, id: \.self) { _ in Text(verbatim: "A line the brief will hold").textStep(.title) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .tcRow()
            }
        }
    }

    /// After the meeting: the summary, his notes, what was decided, the tasks to file, open questions, the mail.
    @ViewBuilder private func after(_ page: PrepPagePhone) -> some View {
        if let after = page.doc.after {
            lines(nil, after.summary)
            notes(page)
            lines("Decided", after.decisions)
            todo(page)
            lines("Open questions", after.questions)
        }
        if !page.drafts.isEmpty {
            Section {
                ForEach(page.drafts, id: \.outboxId) { draft in
                    LineRow(title: PrepRules.draftLine(draft), line: "Waits in the Outbox", trail: nil, open: { navigator.open(.outboxItem(environmentId: client.environment.id, ref: OutboxModel.key(.lifeos(.init(table: .outbox, id: draft.outboxId))))) })
                        .padding(.vertical, Layout.rowVertical)
                        .tcRow()
                }
            } header: {
                SectionHeader("Mail")
            }
        }
    }

    /// The facts LifeOS gives: last time, who is coming, the open tasks, the files and links.
    @ViewBuilder private func facts(_ page: PrepPagePhone) -> some View {
        if let last = page.last {
            Section {
                ForEach(PrepRules.keyed(last.decided + last.open), id: \.id) { line in Text(line.value.text).textStep(.title).padding(.vertical, Layout.rowVertical).tcRow() }
                ForEach(last.tasks, id: \.id) { task in LineRow(title: task.title, line: PrepRules.taskLine(task), trail: nil, open: opens(task)).padding(.vertical, Layout.rowVertical).tcRow() }
            } header: {
                SectionHeader(PrepRules.lastLabel(last, calendar: .current))
            }
        }
        if !page.people.isEmpty {
            Section {
                ForEach(page.people, id: \.name) { person in
                    LineRow(title: person.name, line: PrepRules.personLine(person), trail: person.declined == true ? "Declined" : person.mail.map { TimeFormat.stamp(Int($0.at)) }, open: route(person).map { route in { navigator.open(route) } })
                        .padding(.vertical, Layout.rowVertical)
                        .tcRow()
                }
            } header: {
                SectionHeader("People")
            } footer: {
                // On the column's ground, never the system's footer band (`tcFooter`).
                Group {
                    if let more = PrepRules.moreWords(page.morePeople) { Text(more).textStep(.meta) }
                }
                .tcFooter()
            }
        }
        if !page.tasks.isEmpty {
            Section {
                ForEach(page.tasks, id: \.id) { task in
                    LineRow(title: task.title, line: PrepRules.taskLine(task), trail: task.dueAt.map { TodayWords.taskDue($0, timed: task.dueTimed) }, open: opens(task))
                        .padding(.vertical, Layout.rowVertical)
                        .tcRow()
                }
            } header: {
                SectionHeader("Tasks")
            }
        }
        let files = page.files + (page.doc.brief?.files ?? [])
        if !files.isEmpty {
            Section {
                ForEach(PrepRules.keyed(files), id: \.id) { keyed in
                    let file = keyed.value
                    Group {
                        if let url = file.url.flatMap(URL.init(string:)) {
                            Link(destination: url) { LineRow(title: file.title, line: url.host(), trail: nil, open: nil) }
                        } else {
                            LineRow(title: file.title, line: nil, trail: nil, open: nil)
                        }
                    }
                    .padding(.vertical, Layout.rowVertical)
                    .tcRow()
                }
            } header: {
                SectionHeader("Files and links")
            }
        }
    }

    @ViewBuilder private func lines(_ title: String?, _ lines: [PrepLine]) -> some View {
        if !lines.isEmpty {
            Section {
                ForEach(PrepRules.keyed(lines), id: \.id) { line in Text(line.value.text).textStep(.title).padding(.vertical, Layout.rowVertical).tcRow() }
            } header: {
                if let title { SectionHeader(title) }
            }
        }
    }

    /// His notes, kept as he types (the house's draft rule).
    private func notes(_ page: PrepPagePhone) -> some View {
        PrepNotesSection(
            notes: notes,
            kept: page.doc.notes?.text ?? "",
            file: page.notesFile,
            mayWrite: client.work.may(.prepNotes),
            focused: $notesFocused
        ) { await save(force: true) }
    }

    /// The suggested tasks: none ticked at first; Tick All, and Add N Tasks while any is ticked.
    @ViewBuilder private func todo(_ page: PrepPagePhone) -> some View {
        let tasks = PrepRules.shownTasks(page)
        if !tasks.isEmpty {
            let mayFile = client.work.may(.prepDecide)
            Section {
                ForEach(tasks, id: \.id) { task in suggestion(task, mayFile: mayFile) }
            } header: {
                SectionHeader("To do")
            } footer: {
                // On the column's ground, never the system's footer band (`tcFooter`).
                Group {
                    if mayFile, !PrepTicks.open(tasks).isEmpty {
                        let count = ticks.toFile(tasks).count
                        HStack(spacing: Layout.rowGap) {
                            if !ticks.failed.isEmpty {
                                // Each refused row says which and why in red; the foot keeps only the press.
                                PillButton("Try Again") { Task { await file(ticks.retrying) } }
                            } else {
                                PillButton("Tick All") { ticks.tickAll(tasks) }.disabled(ticks.filing)
                            }
                            Spacer(minLength: Layout.rowGap)
                            if count > 0 {
                                Button(PrepRules.addLabel(count)) { Task { await file(ticks.toFile(tasks)) } }
                                    .tcButton(.primary, size: .small)
                                    .disabled(ticks.filing)
                                    .accessibilityIdentifier("prep-add-tasks")
                            }
                        }
                    }
                }
                .tcFooter()
            }
        }
    }

    private func suggestion(_ task: PrepSuggestion, mayFile: Bool) -> some View {
        let filed = task.state == .filed
        let ticked = filed || ticks.isTicked(task.id)
        return Button {
            withAnimation(reduceMotion ? nil : Motion.fast) { ticks.toggle(task.id) }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                // The Outbox's tick at a row's size: a `primary` disc with the check, else the muted ring.
                OutboxTick(on: ticked, side: 18)
                VStack(alignment: .leading, spacing: 2) {
                    Text(task.title).textStep(.title)
                    if let why = ticks.failed[task.id] {
                        Text(why).textStep(.meta, tint: Tint.destructiveText)
                    } else if let who = task.who, !who.isEmpty {
                        Text(who).textStep(.meta)
                    }
                }
                Spacer(minLength: Layout.rowGap)
                if let due = task.due { Text(TodayWords.taskDue(due, timed: task.dueTimed)).textStep(.stamp) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .padding(.vertical, Layout.rowVertical)
        .tcRow()
        .disabled(filed || !mayFile || ticks.filing)
        .sensoryFeedback(.selection, trigger: ticked)
        .accessibilityAddTraits(ticked ? .isSelected : [])
    }

    // MARK: - the bar

    @ViewBuilder private func verb(_ page: PrepPagePhone) -> some View {
        switch PrepRules.verb(page, now: now, calendar: .current) {
        case .prepare?:
            if client.work.may(.prepBrief) {
                Button("Prepare") { Task { await start(follow: false) } }.disabled(starting).accessibilityIdentifier("prep-verb")
            }
        case .followUp?:
            if client.work.may(.prepFollowUp) {
                Button("Follow Up") { Task { await start(follow: true) } }.disabled(starting).accessibilityIdentifier("prep-verb")
            }
        case .addNotes?:
            if client.work.may(.prepNotes) {
                Button("Add Notes") { notesFocused = true }.accessibilityIdentifier("prep-verb")
            }
        case let working?:
            Button { openThread(page) } label: {
                HStack(spacing: Layout.tagGap) {
                    ProgressView()
                    Text(PrepRules.label(working))
                }
            }
            .accessibilityIdentifier("prep-verb")
        case nil:
            EmptyView()
        }
    }

    private func more(_ page: PrepPagePhone) -> some View {
        Menu {
            if PrepRules.thread(page) != nil {
                Button("Open Thread", icon: .bubbleLeft) { openThread(page) }
            }
            if let life, life.startsThreads {
                Button("New Thread", icon: .plusBubble) {
                    life.startThread(about: ChipWords.lifeos(.event, table: .events, id: eventId, label: page.event.title), sector: life.sector)
                }
                .accessibilityIdentifier("prep-thread")
            }
            if page.doc.brief != nil, !PrepRules.isOver(page.event, now: now, calendar: .current), !PrepRules.briefWorks(page, now: now), client.work.may(.prepBrief) {
                Button("Prepare Again", icon: .arrowClockwise) { Task { await start(follow: false, restart: true) } }
            }
            if !showsNotes(page), client.work.may(.prepNotes) {
                Button("Add Notes", icon: .squareAndPencil) { writing = true; notesFocused = true }
            }
        } label: {
            Label("More", icon: .ellipsisCircle)
        }
        .accessibilityIdentifier("prep-more")
    }

    /// The notes show once there are some, once the meeting is over, or once he asks for them.
    private func showsNotes(_ page: PrepPagePhone) -> Bool {
        writing || page.doc.notes != nil || PrepRules.isOver(page.event, now: now, calendar: .current)
    }

    // MARK: - reads and presses

    private func fetch() async throws -> PrepPagePhone {
        #if DEBUG
        if TestHooks.lifeFixtures { return try PrepFixtures.page(eventId) }
        #endif
        return try await client.work.prepPage(workspaceId: workspaceId, eventId: eventId)
    }

    private func read() async {
        do {
            let fresh = try await fetch()
            page = fresh
            readError = nil
            line = nil
            lineRead = false
            ticks.keep(PrepRules.shownTasks(fresh))
            if var next = notes.desk {
                next.heard(fresh.doc.notes?.text ?? "")
                notes.desk = next
            }
        } catch {
            if page == nil {
                readError = ActionError.wrap(error).message
            } else {
                line = "This page did not refresh"
                lineRead = true
            }
        }
    }

    private func start(follow: Bool, restart: Bool = false) async {
        starting = true
        defer { starting = false }
        await save(force: true)
        do {
            _ = follow
                ? try await client.work.followUp(workspaceId: workspaceId, eventId: eventId, restart: restart)
                : try await client.work.prepare(workspaceId: workspaceId, eventId: eventId, restart: restart)
            await read()
        } catch {
            line = ActionError.wrap(error).message
            lineRead = false
        }
    }

    private func openThread(_ page: PrepPagePhone) {
        guard let sessionId = PrepRules.thread(page) else { return }
        navigator.open(.thread(environmentId: client.environment.id, sessionId: sessionId, seq: nil))
    }

    private func file(_ ids: [String]) async {
        guard !ids.isEmpty else { return }
        ticks.begin()
        do {
            let answer = try await client.work.decideTasks(workspaceId: workspaceId, eventId: eventId, taskIds: ids, accept: true)
            ticks.answered(ids, failed: answer.failed.map { ($0.id, $0.error) })
            page = answer.page
            ticks.keep(PrepRules.shownTasks(answer.page))
        } catch {
            ticks.lost()
            line = ActionError.wrap(error).message
            lineRead = false
        }
    }

    private func save(force: Bool) async {
        guard var next = notes.desk, let sent = next.take(now: Date().timeIntervalSince1970, force: force) else { return }
        notes.desk = next
        do {
            let answer = try await client.work.keepNotes(workspaceId: workspaceId, eventId: eventId, text: sent.text, base: sent.base)
            next = notes.desk ?? next
            next.answered(sent: sent.text, kept: answer.page.doc.notes?.text ?? "", conflict: answer.conflict == true, now: Date().timeIntervalSince1970)
            notes.desk = next
            page = answer.page
        } catch {
            next = notes.desk ?? next
            next.failed("Not saved: \(ActionError.wrap(error).message)")
            notes.desk = next
        }
    }

    /// A task opens on its own in the job's Tasks.
    private func opens(_ task: PrepTask) -> (() -> Void)? {
        guard let sector = life?.sector?.rawValue else { return nil }
        return { navigator.open(.lifeTask(environmentId: client.environment.id, workspaceId: workspaceId, sector: sector, taskId: task.id)) }
    }

    /// Someone on the meeting opens their page when they are one of the job's people.
    private func route(_ person: PrepPagePhone.People) -> Route? {
        person.personId.map { .person(environmentId: client.environment.id, workspaceId: workspaceId, personId: $0) }
    }
}

/// New Thread about the meeting, with the threads already about it: the job's LifeOS session raises the sheet.
private struct PrepThreads: ViewModifier {
    let life: WorkLifeHost?

    func body(content: Content) -> some View {
        if let life {
            content
                .lifeSheets(life)
                .task(id: ObjectIdentifier(life)) { await life.prepare() }
        } else {
            content
        }
    }
}

/// His notes as he types. Only the notes section and its quiet timer read it, so a key re-runs those, never the page.
@MainActor @Observable private final class PrepNotes {
    var desk: PrepNotesDesk?
}

/// The notes field and its footer: what was kept, his words over it, Keep Mine when another window changed them.
private struct PrepNotesSection: View {
    let notes: PrepNotes
    let kept: String
    let file: PrepPagePhone.NotesFile?
    let mayWrite: Bool
    var focused: FocusState<Bool>.Binding
    let keepMine: () async -> Void

    var body: some View {
        Section {
            if let file {
                LineRow(title: file.title, line: file.error, trail: nil, open: nil)
                    .padding(.vertical, Layout.rowVertical)
                    .tcRow()
            }
            TextField("Notes", text: Binding(
                get: { notes.desk?.text ?? kept },
                set: { words in
                    var next = notes.desk ?? PrepNotesDesk(kept: kept)
                    next.edit(words, at: Date().timeIntervalSince1970)
                    notes.desk = next
                }
            ), axis: .vertical)
            .lineLimit(3...)
            .focused(focused)
            .disabled(!mayWrite)
            .workFieldRow(focused: focused.wrappedValue)
            .accessibilityIdentifier("prep-notes")
        } header: {
            SectionHeader("Notes")
        } footer: {
            // On the column's ground, never the system's footer band (`tcFooter`).
            Group {
                if let words = notes.desk?.line {
                    HStack(alignment: .firstTextBaseline) {
                        Text(words).textStep(.meta)
                        if words == PrepNotesDesk.changedLine {
                            PillButton("Keep Mine") { Task { await keepMine() } }
                        }
                    }
                }
            }
            .tcFooter()
        }
    }
}

/// Saves his words once he stops typing: the page's own timer, kept out of the page's body so a key does not re-run it.
private struct PrepNotesQuiet: View {
    let notes: PrepNotes
    let save: () async -> Void

    var body: some View {
        Color.clear
            .accessibilityHidden(true)
            .task(id: notes.desk?.due) {
                guard let due = notes.desk?.due else { return }
                let wait = due - Date().timeIntervalSince1970
                if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
                if !Task.isCancelled { await save() }
            }
    }
}

#if DEBUG
/// The meeting pages of LifeKit's fixture day (`TC_TEST_OPEN=prep:<sector>:before|after`): one ahead with its brief, one
/// over with its outcome. Reads only.
private enum PrepFixtures {
    static func page(_ eventId: String) throws -> PrepPagePhone {
        let hour = 3_600_000.0
        let now = (Date().timeIntervalSince1970 * 1000 / hour).rounded() * hour
        let over = eventId == "after"
        let start = over ? now - 3 * hour : now + 2 * hour
        let brief = #"{"matters":[{"text":"The venue wants a deposit by Friday"},{"text":"Two trailers are still without a date"}],"agreed":[{"text":"Priya owns the bracket"}],"files":[],"at":\#(now)}"#
        let after = #"{"summary":[{"text":"The budget stands, with the deposit moved into January"}],"decisions":[{"text":"Pay the deposit on Friday"}],"questions":[{"text":"Who signs for the arena?"}],"at":\#(now),"tasks":[{"id":"a","title":"Pay the arena deposit","who":"Priya Shah","due":\#(now + 48 * hour),"state":"proposed"},{"id":"b","title":"Send the new budget round","state":"proposed"}]}"#
        let json = #"""
        {"workspaceId":"w","sector":"purdue","rev":1,"state":"\#(over ? "after" : "briefed")",
         "event":{"id":"\#(eventId)","title":"Budget sync","startsAt":\#(start),"endsAt":\#(start + hour),"allDay":false,"location":"https://meet.example/budget"},
         "people":[{"name":"Dana Lee","address":"dana@cosmicgames.example","personId":"p-dana","mail":{"id":"th3","subject":"Spring LAN arena hold","at":\#(now - 5 * hour),"unread":true}},{"name":"Priya Shah","address":"pshah@purdue.example"}],
         "morePeople":0,"files":[],"tasks":[{"id":"t6","title":"Book the arena for the spring LAN","dueAt":\#(now + 24 * hour),"why":"waiting","who":"Karen Mills"}],
         "last":{"eventId":"last","title":"Budget sync","startsAt":\#(now - 168 * hour),"decided":[{"text":"Keep the prize pool as it is"}],"open":[],"tasks":[]},
         "doc":{"brief":\#(brief),"notes":\#(over ? #"{"text":"Deposit moves to January","at":\#(now)}"# : "null"),"after":\#(over ? after : "null")},
         "briefSessionId":null,"followSessionId":null,"briefUntil":null,"followUntil":null,"briefStartedAt":null,"followStartedAt":null,
         "drafts":[],"notesFile":null,"problems":[]}
        """#
        return try JSONDecoder().decode(PrepPagePhone.self, from: Data(json.utf8))
    }
}
#endif
