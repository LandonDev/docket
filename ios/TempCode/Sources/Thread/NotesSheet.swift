import SwiftUI
import TempCodeClient
import TempCodeContract

/// The thread bar's notes glyph: `note.text`, with a dot when the notes
/// changed since this device last read them. Tapping presents the sheet: its
/// own, with a fresh editor each time, on a phone and the Duo, exactly as it
/// always was. On an iPad the thread screen hands it `open` and presents the
/// sheet itself (`threadNotesSheet`), so a sheet up as the window crosses into
/// the desk, where this button leaves, stays.
struct NotesButton: View {
    let client: EnvironmentClient
    let sessionId: String
    /// The iPad's: the thread screen's own presentation. Nil: the button's sheet.
    var open: (() -> Void)? = nil
    @State private var showing = false
    @AppStorage private var readAt: Double

    init(client: EnvironmentClient, sessionId: String, open: (() -> Void)? = nil) {
        self.client = client
        self.sessionId = sessionId
        self.open = open
        _readAt = AppStorage(wrappedValue: 0, NotesRead.key(sessionId))
    }

    var body: some View {
        let doc = client.notes[sessionId]?.doc
        let unread = Notes.unread(updatedAt: doc?.updatedAt, readAt: readAt == 0 ? nil : readAt)
        Button { if let open { open() } else { showing = true } } label: {
            Glyph(.noteText, size: .large)
                .overlay(alignment: .topTrailing) {
                    if unread {
                        Circle()
                            .fill(Ink.foreground)
                            .frame(width: NotesStyles.dot, height: NotesStyles.dot)
                            .offset(x: NotesStyles.dotX, y: NotesStyles.dotY)
                            .transition(.identity)
                    }
                }
                // The bar's glyphs share one 44 pt hit area and the same press (ThreadToolbar.swift).
                .frame(minWidth: 44, minHeight: 44)
        }
        .buttonStyle(.pressableStatic)
        .accessibilityLabel(unread ? "Notes, updated" : "Notes")
        .accessibilityIdentifier("thread-notes")
        .task(id: sessionId) { _ = await client.loadNotes(sessionId) }
        .sheet(isPresented: $showing) { NotesSheet(client: client, sessionId: sessionId) }
        // DEBUG proof: `TC_TEST_SHEET=notes` opens the sheet.
        .onAppear { if TestHooks.sheet == "notes" { if let open { open() } else { showing = true } } }
    }
}

extension View {
    /// The iPad's Notes sheet, presented by the thread screen (`keeper` is the screen's, made on an iPad alone): the
    /// editor the keeper gives as it opens, shared with the panel while both stand (`NotesHandoff`); when the registry
    /// replaces the host's client under the same id, the keeper points that editor's saves at the new client, so Done
    /// saves there with the draft as it is. On a phone and the Duo (no keeper) nothing is added.
    @ViewBuilder
    func threadNotesSheet(client: EnvironmentClient, sessionId: String, editor: Binding<NotesEditor?>, keeper: PanelNotesKeeper?) -> some View {
        if DeskDevice.pad, let keeper {
            modifier(ThreadNotesSheet(client: client, sessionId: sessionId, editor: editor, keeper: keeper))
        } else {
            self
        }
    }
}

private struct ThreadNotesSheet: ViewModifier {
    let client: EnvironmentClient
    let sessionId: String
    @Binding var editor: NotesEditor?
    let keeper: PanelNotesKeeper
    @Environment(\.shellFrame) private var frame

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: Binding(get: { editor != nil }, set: { if !$0 { editor = nil } })) {
                if let editor { DeskNotesSheet(client: client, sessionId: sessionId, editor: editor) }
            }
            // Pair Again under the same id: the same editor, its draft kept, saves through the new client.
            .onChange(of: ObjectIdentifier(client)) { keeper.retarget(PanelStore.Thread(client, sessionId), to: client) }
            #if DEBUG
            // iPad proof: the sheet up through a live cycle (`sheet`), in the desk alone.
            .onChange(of: editor == nil) { _, shut in if frame.isDesk { LayoutProbe.note("sheet", shut ? "none" : "notes") } }
            #endif
    }
}

/// When this device last read each thread's notes: the dot answers "did
/// this phone read the latest", so the mark is per device and never synced.
enum NotesRead {
    static func key(_ id: String) -> String { "thread.notesRead.\(id)" }

    static func mark(_ id: String, _ updatedAt: Double?) {
        guard let updatedAt else { return }
        UserDefaults.standard.set(updatedAt, forKey: key(id))
    }
}

/// The thread's notes at the large detent: the five sections as a page,
/// Edit for the whole text, the menu for Copy as brief. A push while open
/// replaces the sections in place and keeps the reader's section where it
/// was; swiping down saves whatever the editor holds.
struct NotesSheet: View {
    let client: EnvironmentClient
    let sessionId: String
    @State private var editor: NotesEditor
    @State private var painted = false
    @State private var copied = 0
    @FocusState private var focused: Bool

    init(client: EnvironmentClient, sessionId: String) {
        self.client = client
        self.sessionId = sessionId
        _editor = State(initialValue: NotesEditor { try await client.saveNotes(sessionId, text: $0) })
    }

    var body: some View {
        let state = client.notes[sessionId]
        let doc = state?.doc
        let block = client.operateBlock
        let readOnly = block.map { !$0.isTransient } ?? false
        let current = editor.editing ? editor.draft : (doc?.text ?? "")
        NavigationStack {
            Group {
                if editor.editing {
                    editorPage(doc: doc)
                } else if let doc {
                    NotesDocument(display: Notes.display(doc.text), environmentId: client.environment.id, sessionId: sessionId, painted: painted)
                } else if state?.isLoading != false {
                    ProgressView()
                        .controlSize(.small)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 40)
                } else {
                    failed(state?.error)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .navigationTitle("Notes")
            .tcTitle("Notes")
            .tcNavigationBar(visible: false)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Button("Copy as brief", icon: .docOnDoc) {
                            UIPasteboard.general.string = Notes.brief(current, title: client.session(sessionId)?.title ?? "Untitled")
                            copied += 1
                        }
                        .disabled(doc == nil || Notes.isEmpty(current))
                    } label: {
                        Glyph(GlassMetrics.moreIcon, size: .large)
                    }
                    .accessibilityLabel("More")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    if readOnly, let block {
                        Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                            .font(.footnote)
                            .foregroundStyle(Ink.muted)
                            .lineLimit(1)
                            .minimumScaleFactor(0.85)
                    } else if editor.editing {
                        Button("Done") {
                            Task {
                                await editor.finish()
                                focused = false
                            }
                        }
                        .font(.body.weight(.semibold))
                    } else {
                        Button("Edit") { editor.begin(from: doc) }
                        .disabled(doc == nil)
                    }
                }
                .highVisibility()
            }
        }
        .tcSheet(.document)
        .sensoryFeedback(.impact(weight: .light), trigger: copied)
        .task { _ = await client.loadNotes(sessionId, refresh: true) }
        // Read as it lands, the sheet being open.
        .onChange(of: doc?.updatedAt, initial: true) { NotesRead.mark(sessionId, doc?.updatedAt) }
        // Nothing animates until the first document has painted.
        .onChange(of: doc == nil, initial: true) {
            guard doc != nil, !painted else { return }
            Task {
                await Task.yield()
                painted = true
            }
        }
        .onDisappear {
            let editor = editor
            Task { await editor.flush() }
        }
    }

    /// The fetch failed and nothing is held: the kit's empty state, the
    /// reason as its line, Retry.
    private func failed(_ error: ActionError?) -> some View {
        let message = error?.message
        return EmptyState("Couldn't load notes", icon: .exclamationmarkTriangle, detail: message?.isEmpty == false ? message : nil) {
            Button("Retry") { Task { _ = await client.loadNotes(sessionId, refresh: true) } }
                .tcButton(.secondary, size: .small)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, NotesStyles.inset)
        .padding(.top, 40)
    }

    /// The whole file in a plain body-size editor; one quiet line under it
    /// only when something needs saying, the remote change winning over the
    /// failed save.
    private func editorPage(doc: ThreadNotesDoc?) -> some View {
        let theirs = editor.remoteChanged(doc)
        return VStack(spacing: 0) {
            TextEditor(text: Binding(get: { editor.draft }, set: { editor.change($0) }))
                .font(.body)
                .scrollContentBackground(.hidden)
                .textInputAutocapitalization(.sentences)
                .focused($focused)
                // The keyboard comes up once the editor is on screen, not in the update that inserts it.
                .onAppear { focused = true }
                // TextEditor's own 5 pt text inset keeps the page's 20 pt edge.
                .padding(.horizontal, NotesStyles.inset - 5)
                .padding(.top, NotesStyles.pageTop - 8)
                .accessibilityLabel("Notes text")
            if theirs || editor.state == .failed {
                HStack(spacing: 12) {
                    Text(theirs ? "The thread updated the notes meanwhile" : "Not saved")
                        .font(.footnote)
                        .foregroundStyle(Ink.muted)
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    if theirs {
                        PillButton("Load theirs") { editor.loadTheirs(doc) }
                    }
                }
                .padding(.horizontal, NotesStyles.inset)
                .padding(.vertical, 8)
                .background(Surface.popover)
                .overlay(alignment: .top) { Hairline() }
            }
        }
    }
}

/// The iPad's Notes sheet (`threadNotesSheet`): `NotesSheet`'s page and bar over the parts the desk's panel draws too
/// (`NotesContent`, `NotesCopyMenu`, `NotesEditButton`), on the editor the thread screen's keeper gives
/// (`PanelNotesKeeper`), shared with the panel while the two stand together at the desk's boundary, so a draft is
/// never split. A phone and the Duo present master's `NotesSheet`, whole.
struct DeskNotesSheet: View {
    let client: EnvironmentClient
    let sessionId: String
    @State private var editor: NotesEditor

    init(client: EnvironmentClient, sessionId: String, editor: NotesEditor) {
        self.client = client
        self.sessionId = sessionId
        _editor = State(initialValue: editor)
    }

    var body: some View {
        NavigationStack {
            NotesContent(client: client, sessionId: sessionId, editor: editor)
                .navigationTitle("Notes")
                .tcTitle("Notes")
                .tcNavigationBar(visible: false)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        NotesCopyMenu(client: client, sessionId: sessionId, editor: editor)
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        NotesEditButton(client: client, sessionId: sessionId, editor: editor)
                    }
                    .highVisibility()
                }
        }
        .tcSheet(.document)
    }
}

/// The notes page and its lifecycle, wherever it is drawn: the read page, the editor, the loading and failed
/// states; the load and the refresh on open, the read mark as a doc lands, the first paint's stillness, and the
/// save of whatever the editor holds when it leaves. `inset` is the page's side edge: the sheet's 20 pt, the
/// panel's 16.
struct NotesContent: View {
    let client: EnvironmentClient
    let sessionId: String
    let editor: NotesEditor
    var inset: CGFloat = NotesStyles.inset
    @State private var painted = false
    @FocusState private var focused: Bool
    /// The ground the page stands on (the sheet's popover, the panel's sidebar): the editor's quiet line takes it.
    @Environment(\.columnGround) private var ground

    var body: some View {
        let state = client.notes[sessionId]
        let doc = state?.doc
        Group {
            if editor.editing {
                editorPage(doc: doc)
            } else if let doc {
                NotesDocument(display: Notes.display(doc.text), environmentId: client.environment.id, sessionId: sessionId, painted: painted, inset: inset)
            } else if state?.isLoading != false {
                ProgressView()
                    .controlSize(.small)
                    .frame(maxWidth: .infinity)
                    .padding(.top, PanelMetrics.stateTop)
            } else {
                failed(state?.error)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .task(id: sessionId) { _ = await client.loadNotes(sessionId, refresh: true) }
        // Read as it lands, the page being open.
        .onChange(of: doc?.updatedAt, initial: true) { NotesRead.mark(sessionId, doc?.updatedAt) }
        // Nothing animates until the first document has painted.
        .onChange(of: doc == nil, initial: true) {
            guard doc != nil, !painted else { return }
            Task {
                await Task.yield()
                painted = true
            }
        }
        // Done ended the edit: the field it held goes with it.
        .onChange(of: editor.editing) { _, editing in if !editing { focused = false } }
        .onDisappear {
            let editor = editor
            Task { await editor.flush() }
        }
    }

    /// The fetch failed and nothing is held: the kit's empty state, the
    /// reason as its line, Retry.
    private func failed(_ error: ActionError?) -> some View {
        let message = error?.message
        return EmptyState("Couldn't load notes", icon: .exclamationmarkTriangle, detail: message?.isEmpty == false ? message : nil) {
            Button("Retry") { Task { _ = await client.loadNotes(sessionId, refresh: true) } }
                .tcButton(.secondary, size: .small)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, inset)
        .padding(.top, PanelMetrics.stateTop)
    }

    /// The whole file in a plain body-size editor; one quiet line under it
    /// only when something needs saying, the remote change winning over the
    /// failed save.
    private func editorPage(doc: ThreadNotesDoc?) -> some View {
        let theirs = editor.remoteChanged(doc)
        return VStack(spacing: 0) {
            TextEditor(text: Binding(get: { editor.draft }, set: { editor.change($0) }))
                .font(.body)
                .scrollContentBackground(.hidden)
                .textInputAutocapitalization(.sentences)
                .focused($focused)
                // The keyboard comes up once the editor is on screen, not in the update that inserts it.
                .onAppear { focused = true }
                // TextEditor's own 5 pt text inset keeps the page's edge.
                .padding(.horizontal, inset - PanelMetrics.editorTextInset)
                .padding(.top, NotesStyles.pageTop - PanelMetrics.editorTopInset)
                .accessibilityLabel("Notes text")
            if theirs || editor.state == .failed {
                HStack(spacing: PanelMetrics.noticeGap) {
                    Text(theirs ? "The thread updated the notes meanwhile" : "Not saved")
                        .textStep(.meta)
                        .lineLimit(1)
                    Spacer(minLength: Layout.washInset)
                    if theirs {
                        PillButton("Load theirs") { editor.loadTheirs(doc) }
                    }
                }
                .padding(.horizontal, inset)
                .padding(.vertical, PanelMetrics.noticeVertical)
                .background(ground.color)
                .overlay(alignment: .top) { Hairline() }
            }
        }
    }
}

/// The notes' More menu: Copy as brief, off until there is something to copy. The sheet's bar holds it, and the
/// desk panel's head while Notes is shown.
struct NotesCopyMenu: View {
    let client: EnvironmentClient
    let sessionId: String
    let editor: NotesEditor
    @State private var copied = 0

    var body: some View {
        let doc = client.notes[sessionId]?.doc
        let current = editor.editing ? editor.draft : (doc?.text ?? "")
        Menu {
            Button("Copy as brief", icon: .docOnDoc) {
                UIPasteboard.general.string = Notes.brief(current, title: client.session(sessionId)?.title ?? "Untitled")
                copied += 1
            }
            .disabled(doc == nil || Notes.isEmpty(current))
        } label: {
            Glyph(GlassMetrics.moreIcon, size: .large)
        }
        .accessibilityLabel("More")
        .sensoryFeedback(.impact(weight: .light), trigger: copied)
    }
}

/// Edit, Done while editing, or the reason a key cannot write, in the place the sheet's bar and the panel's head
/// give it.
struct NotesEditButton: View {
    let client: EnvironmentClient
    let sessionId: String
    let editor: NotesEditor

    var body: some View {
        let doc = client.notes[sessionId]?.doc
        let block = client.operateBlock
        if let block, !block.isTransient {
            Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                .textStep(.meta)
                .lineLimit(1)
                .minimumScaleFactor(PanelMetrics.fitScale)
        } else if editor.editing {
            Button("Done") {
                Task { await editor.finish() }
            }
            .font(.body.weight(.semibold))
        } else {
            Button("Edit") { editor.begin(from: doc) }
                .disabled(doc == nil)
        }
    }
}

/// The five sections as a page: headings on the document ladder's second
/// step, bodies through the plan page's block stack (PlanBlockView,
/// PlanType's spacing), an empty section folded to its heading in faint,
/// extras after. Keyed by heading
/// so a push replaces a body in place and the reader's section stays anchored.
private struct NotesDocument: View {
    let display: ParsedNotes
    let environmentId: String
    let sessionId: String
    let painted: Bool
    var inset: CGFloat = NotesStyles.inset
    @State private var position = ScrollPosition(idType: String.self)

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: NotesStyles.sectionGap) {
                if !display.preamble.isEmpty {
                    NotesBody(text: display.preamble, key: NotesStyles.key(environmentId, sessionId, "\u{0}preamble"))
                        .id("\u{0}preamble")
                }
                ForEach(display.sections, id: \.heading) { section in
                    NotesSectionView(section: section, key: NotesStyles.key(environmentId, sessionId, section.heading), painted: painted)
                        .id(section.heading)
                }
            }
            .scrollTargetLayout()
            .padding(.horizontal, inset)
            .padding(.top, NotesStyles.pageTop)
            .padding(.bottom, NotesStyles.pageBottom)
            .frame(maxWidth: NotesStyles.measure, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollPosition($position, anchor: .top)
        .textSelection(.enabled)
        .transaction { if !painted { $0.animation = nil } }
    }
}

/// One section: the heading, faint while empty, and the body cross-fading
/// in when it changes. Nothing else moves.
private struct NotesSectionView: View {
    let section: NoteSection
    let key: String
    let painted: Bool

    var body: some View {
        let empty = section.body.isEmpty
        VStack(alignment: .leading, spacing: NotesStyles.headingGap) {
            Text(section.heading)
                .transcriptType(TranscriptType.documentH2)
                .foregroundStyle(empty ? Ink.faint : Ink.foreground)
                .animation(painted ? Motion.crossFade : nil, value: empty)
            if !empty {
                NotesBody(text: section.body, key: key)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(empty ? "\(section.heading), empty" : section.heading)
    }
}

/// A section's markdown as plan blocks, parsed through the plan pages' cache
/// (a long body parses off the main actor and keeps the old document until
/// the new one lands; a short one parses in place, so a reopened sheet never
/// paints notes that are minutes old). The old and new bodies overlap while
/// they cross-fade, so the page never jumps twice.
private struct NotesBody: View {
    let text: String
    let key: String

    var body: some View {
        // A leading blank line keeps a body that opens with `---` from being read as frontmatter.
        let source = "\n" + text
        let cached = ThreadCaches.plans.document(key, text: source)
        let document = cached?.textHash == source.hashValue || source.utf8.count > PlanPages.syncLimit ? cached : PlanDocument.parse(source)
        ZStack(alignment: .topLeading) {
            if let document {
                VStack(alignment: .leading, spacing: PlanType.gap) {
                    ForEach(Array(document.blocks.enumerated()), id: \.offset) { index, block in
                        PlanBlockView(block: Self.clamped(block), first: index == 0)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .id(document.textHash)
                .transition(.opacity.animation(Motion.crossFade))
            } else {
                Text(String(text.prefix(PlanPages.syncLimit)))
                    .transcriptType(PlanType.prose)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .transition(.opacity.animation(Motion.crossFade))
            }
        }
    }

    /// A heading inside a body never outranks its section's heading.
    private static func clamped(_ block: PlanBlock) -> PlanBlock {
        if case .heading(let level, let text) = block { return .heading(max(level, 4), text) }
        return block
    }
}
