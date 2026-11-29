import SwiftUI
import TempCodeClient
import TempCodeContract

/// One open file on its own page (docs/IOS-DESIGN.md "A file on the phone"): the system's bar with the
/// file's name, Ask and More; the kind's own view edge to edge under it. A tap on a page, a slide or a
/// picture hides the bars and the kind's foot, and a tap brings them back. Any screen that opens a canvas
/// item full screen pushes this (`Route.file`): Files, Money's receipt, a template's preview.
struct FileReaderPage: View {
    let client: EnvironmentClient
    let item: CanvasItem
    /// The thread that holds the file, when one does: Ask sends to it, and Close takes the file out of it.
    let thread: String?
    /// The Work workspace the file was opened from, where no thread holds it: Ask finds the thread that
    /// shows the file, or starts one there.
    var workspaceId: String? = nil
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.shellFrame) private var shellFrame
    @Environment(\.displayScale) private var displayScale
    @Environment(DeskState.self) private var desk: DeskState?
    @Environment(ShellNavigator.self) private var navigator
    @State private var commands = ReaderCommands(ownsAsk: true)
    @State private var immersive = false
    /// The top inset while the bars show: with them hidden the page keeps that much room above it, so it stays where it was.
    @State private var restingTop: CGFloat = 0
    @State private var asking: ContextChip?
    @State private var sharing = false
    /// The clicker on this deck's running show.
    @State private var clicking = false
    @State private var previewing = false
    @State private var failure: String?
    /// Print is reading its pages: a spinner stands in More's place.
    @State private var printing = false
    /// The file's comments and the changes that wait on it (`ReaderFrame` fills it).
    @State private var file: ReaderFile?
    @State private var sheet: ReaderSheet?
    /// The host's list has held the item open: once it no longer does, the page closes.
    @State private var listed = false
    /// What the file's view has to stand beside it in the desk's companion column, and whether it stands: an iPad's
    /// alone (`DeskDevice.pad`, fixed for the launch); nil on a phone and the Duo.
    @State private var companion: CompanionOffer? = DeskDevice.pad ? CompanionOffer() : nil

    /// The item as the host last pushed it (a file moved there is read, previewed and asked about at its new path),
    /// nil once the host's list no longer holds it: then More and Ask offer nothing.
    private var live: CanvasItem? { ReaderFile.live(item, in: client.work.canvas.items[item.sessionId]) }

    private var facts: ReaderFacts {
        ReaderFacts(
            mayClose: client.work.may(.canvasClose),
            mayGuestLink: client.work.may(.guestsCreate),
            inThread: thread != nil,
            waiting: file?.waiting ?? 0,
            previews: live.flatMap { client.work.canvas.preview(for: $0) } != nil,
            comments: file?.takesComments ?? false,
            finds: commands.frame?.offers.find ?? false,
            undo: commands.frame?.canUndo ?? false,
            redo: commands.frame?.canRedo ?? false,
            showing: client.work.may(.slidesShowPress) && client.work.shows.values.contains { $0.itemId == item.id },
            mayKeep: client.work.may(.canvasKeep)
        )
    }

    /// A Purdue workspace's file: its Share sheet says it is university data.
    private var purdue: Bool { client.workspaces.first { $0.id == item.workspaceId }?.sector == "purdue" }

    /// More's rows; on an iPad Comments goes while the comments stand in the desk's column beside the file.
    private var verbs: [ReaderVerb] {
        let verbs = live.map { ReaderVerbs.of($0, facts) } ?? []
        guard DeskDevice.pad, let companion else { return verbs }
        return ReaderCompanionRule.verbs(verbs, frame: shellFrame, claim: companion.claim)
    }

    /// The desk's room for the companion's column: the page's own width, his panel toggle and the paper's cap. nil
    /// outside the desk, where the reader is as it was.
    private func deskRoom(width: CGFloat) -> ReaderRoom? {
        guard DeskDevice.pad, shellFrame.isDesk else { return nil }
        return ReaderRoom(
            width: width, wanted: desk?.panelWanted ?? false,
            cap: ReaderVerbs.keepsMeasure(item) ? ReaderMetrics.measure : nil,
            hairline: Hairline.thickness(scale: displayScale))
    }

    /// The Panel button stands in the desk while the file has a companion with room beside it.
    private var offersPanel: Bool { DeskDevice.pad && shellFrame.isDesk && companion?.kind != nil }

    /// The paper's cap: as it always was off the iPad; on an iPad lifted for a kind that stands its own companion in
    /// the desk, which keeps the measure itself, inside the viewer's width.
    private func paperCap(room: ReaderRoom?) -> CGFloat {
        guard DeskDevice.pad, let companion else {
            return sizeClass == .regular && ReaderVerbs.keepsMeasure(item) ? ReaderMetrics.measure : .infinity
        }
        return ReaderCompanionRule.pageCap(
            keepsMeasure: sizeClass == .regular && ReaderVerbs.keepsMeasure(item),
            spreadStands: room != nil && companion.spreadStands, measure: ReaderMetrics.measure) ?? .infinity
    }

    /// Where Ask sends, for a key that may act: the thread beside the file, else the file's workspace, where
    /// Ask finds or starts the thread. A key that may only read has no Ask: the host would refuse its words.
    private var askTarget: AskTarget? {
        guard client.work.may(.sessionSend), let live else { return nil }
        if let thread { return .thread(thread) }
        if let workspaceId { return .file(workspaceId: workspaceId, item: live) }
        return nil
    }

    var body: some View {
        GeometryReader { proxy in
            let room = deskRoom(width: proxy.size.width)
            ReaderFrame(client: client, item: item, commands: commands, file: $file, sheet: $sheet, immersive: immersive) {
                // The kind's view reads, and builds Ask's chips, from the item at its present path; a move gives it a new view.
                ItemBodyView(client: client, item: live ?? item, ask: askTarget == nil ? nil : { asking = $0 })
                    .id(ReaderFile.Identity(live ?? item))
                    // A paper kind keeps the reading measure in a wide column; the hosted editor takes the whole width.
                    .frame(maxWidth: paperCap(room: room))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    // The stage behind a page, a slide or a picture; the page's own ground behind the rest. Never
                    // under the bar, whose band is the page's ground as on every pushed screen.
                    .background(ReaderVerbs.immerses(item) ? Surface.sidebar : Surface.background, ignoresSafeAreaEdges: .bottom)
            }
            // The iPad's desk: the room, the claim and the proof's facts (nothing off the iPad).
            .readerDesk(room: room, offer: companion)
            // The bar's room stays above the page while the bar is hidden: the page does not move.
            .padding(.top, immersive ? max(0, restingTop - proxy.safeAreaInsets.top) : 0)
            .onChange(of: proxy.safeAreaInsets.top, initial: true) { _, top in if !immersive { restingTop = top } }
        }
            // The band under the bar is the page's ground, as on every pushed screen.
            .background(Surface.background)
            // Its list read once as the page shows: pushes sent while the phone was away were lost, and a file the desktop
            // already had open was seated with no push, so a list held from before would read the item as gone.
            .task { await client.work.canvas.load(item.sessionId) }
            // Closed on another screen, or its tab gone: the page goes with it, and nothing of it stays mounted.
            .onChange(of: ReaderFile.presence(item, in: client.work.canvas.items[item.sessionId]), initial: true) { _, now in
                if now == .listed { listed = true } else if now == .gone, listed { dismiss() }
            }
            .environment(commands)
            // The bar leaves and returns on the fade the foot takes.
            .environment(\.readerTap, ReaderVerbs.immerses(item) ? { withAnimation(Motion.base) { immersive.toggle() } } : nil)
            .environment(\.readerImmersive, immersive)
            .navigationTitle(ReaderVerbs.title(of: live ?? item))
            .navigationBarTitleDisplayMode(.inline)
            .tabBarChrome(hidden: true)
            .toolbar(immersive ? .hidden : .automatic, for: .navigationBar)
            .toolbar {
                // The one title, at the leading edge beside Back; a long name keeps its extension.
                ReaderTitle(title: ReaderVerbs.title(of: live ?? item))
                if askTarget != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        if DeskDevice.pad && shellFrame.isDesk {
                            // The desk's bar has the room: Ask says its word, so it never reads as the comments' glyph.
                            Button("Ask") { ask() }
                                .accessibilityIdentifier("reader-ask")
                        } else {
                            Button("Ask", icon: .bubbleLeft) { ask() }
                                .accessibilityIdentifier("reader-ask")
                        }
                    }
                }
                if !verbs.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) {
                        if printing {
                            ProgressView().accessibilityLabel("Reading the pages to print")
                        } else {
                            Menu {
                                ReaderMoreRows(verbs: verbs, run: run)
                            } label: {
                                Image(icon: GlassMetrics.moreIcon)
                            }
                            .accessibilityLabel("More")
                            .accessibilityIdentifier("item-more")
                        }
                    }
                }
                if offersPanel, let kind = companion?.kind {
                    // The desk's Panel button, apart from Ask and More at the bar's trailing edge: the window's one
                    // panel toggle, here for the column beside the file.
                    ToolbarSpacer(.fixed, placement: .topBarTrailing)
                    ToolbarItem(placement: .topBarTrailing) { CompanionButton(kind: kind) }
                }
            }
            .sheet(item: $asking) { chip in
                if let askTarget {
                    AskSheet(client: client, target: askTarget, chip: chip) { thread in openThread(thread) }
                }
            }
            .sheet(isPresented: $sharing) {
                // The file as the host last named it: a link to a file moved since names its new path.
                if let source = ShareSource.of(live ?? item) {
                    ShareLinkSheet(client: client, source: source, title: (live ?? item).title, purdue: purdue)
                }
            }
            .fullScreenCover(isPresented: $clicking) {
                HostClicker(client: client, itemId: item.id) { clicking = false }
            }
            .navigationDestination(isPresented: $previewing) {
                if let live, let source = client.work.canvas.preview(for: live) { PagePreview(client: client, item: live, source: source).sidebarButtonPage() }
            }
            .alert("Couldn’t Do That", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
                Button("OK", role: .cancel) {}
            } message: { Text(failure ?? "") }
            .accessibilityIdentifier("reader-page")
            #if DEBUG
            // The reader's set: the tap that hides the bars, once the file has had time to show.
            .task {
                guard TestHooks.readerTap, ReaderVerbs.immerses(item) else { return }
                try? await Task.sleep(for: .seconds(8))
                immersive = true
            }
            // The Files proof (`TC_TEST_ACTION=files-ask:<words>`): Ask on a file with no thread, sent as the sheet sends
            // it; `files-ask` alone opens the sheet.
            .task {
                guard let action = TestHooks.action, action.hasPrefix("files-ask"), let workspaceId, TestHooks.once("files-ask") else { return }
                try? await Task.sleep(for: .seconds(4))
                let words = action.dropFirst("files-ask".count).drop { $0 == ":" }
                guard !words.isEmpty else { return ask() }
                if let thread = try? await client.work.ask(workspaceId: workspaceId, item: item, chip: ChipWords.item(item), text: String(words), session: { client.session($0) }) {
                    openThread(thread)
                }
            }
            // `TC_TEST_SHEET`: `reader-preview` pushes Page Preview; `reader-comments`, `reader-review` and
            // `reader-comment` open that sheet once the host has answered for the file.
            .task {
                guard let want = TestHooks.sheet, want.hasPrefix("reader-") else { return }
                // Ten seconds at most for the host's answer about the file's comments and changes, where it has any.
                var tries = 0
                while tries < 100, file == nil || (file?.review.map { !$0.loaded } ?? false) || (file?.comments.map { !$0.loaded } ?? false) {
                    try? await Task.sleep(for: .milliseconds(100))
                    tries += 1
                }
                try? await Task.sleep(for: .seconds(1))
                switch want {
                case "reader-preview": previewing = true
                case "reader-comments": sheet = .comments
                case "reader-review": sheet = .review
                case "reader-comment": sheet = .comment(quote: "The bus leaves the CoRec lot at 7:30 on Friday.")
                default: break
                }
            }
            #endif
    }

    /// What the kind has picked (a selection, else its page), else the file itself.
    private func ask() {
        if let picked = commands.ask { picked() } else if let live { asking = ChipWords.item(live) }
    }

    /// His words went to a thread: he is taken to it, on its Chat, where they are. The host's announcement that the
    /// file opened there (a new thread's seat) selects nothing (`WorkCanvas.landOnChat`).
    private func openThread(_ thread: String) {
        client.work.canvas.landOnChat(thread, file: (live ?? item).source)
        ThreadScreenModel.land(thread, on: .chat)
        navigator.open(.thread(environmentId: client.environment.id, sessionId: thread, seq: nil))
    }

    private func run(_ verb: ReaderVerb) {
        switch verb {
        case .undo: commands.frame?.run(.undo)
        case .redo: commands.frame?.run(.redo)
        case .clicker: clicking = true
        case .find: commands.showFind()
        case .print:
            Task {
                printing = true
                defer { printing = false }
                do { try await ReaderPrint.run(client: client, item: live ?? item) } catch { failure = ActionError.wrap(error).message }
            }
        case .guestLink: sharing = true
        case .close:
            Task {
                do {
                    try await client.work.canvas.close(item)
                    dismiss()
                } catch {
                    failure = ActionError.wrap(error).message
                }
            }
        case .preview: previewing = true
        case .keep:
            Task {
                do {
                    let name = try await client.work.canvas.keep(live ?? item)
                    FleetToastCenter.shared.post(note: MailRules.keptLine(name))
                } catch { failure = ActionError.wrap(error).message }
            }
        case .comments: sheet = .comments
        case .review: sheet = .review
        }
    }
}
