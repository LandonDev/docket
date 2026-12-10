import AVKit
import QuickLook
import SwiftUI
import TempCodeClient
import TempCodeContract

/// Where a file opens from the Files place. `page` is the one place a list hands a file to a screen: change
/// its `.item` line to send a seated file elsewhere (the phone-files build's reader).
enum FilesOpen {
    @MainActor @ViewBuilder
    static func page(client: EnvironmentClient, route: FileOpenRoute) -> some View {
        let files = client.work.files
        let far = files.far[route.workspaceId]?.value?.first { $0.places.contains { $0.id == route.placeId } }
        let place = files.places[route.workspaceId]?.value?.first { $0.id == route.placeId } ?? far?.places.first { $0.id == route.placeId }
        // A file of a computer the job's host reaches opens as the copy its host makes, with its progress
        // (`work.files.open`, the `work.files` push's `opening`); a key that may not seat one reads its facts.
        let opening: FilesRules.Opening = far != nil ? (files.caps.operate ? .item : .quickLook(.facts(host: far?.name ?? ""))) : place.map { FilesRules.opening(route.entry, place: $0, caps: files.caps) } ?? .quickLook(.facts(host: ""))
        switch opening {
        case .item:
            FileItemScreen(client: client, workspaceId: route.workspaceId, entry: route.entry, place: place)
        case .quickLook(let original):
            FileQuickLookScreen(client: client, workspaceId: route.workspaceId, entry: route.entry, original: original, place: place)
        }
    }
}

/// A file seated in the workspace's Files pane (`work.files.open`), on the phone's reader page
/// (`FileReaderPage`, docs/IOS-DESIGN.md "A file on the phone"): a document or sheet in the hosted editor, a
/// PDF, deck, picture or video natively. No thread stands beside it, so Ask finds or starts one. A document
/// or sheet kept as a file whose host will not open it in the hosted editor shows Quick Look in its place.
struct FileItemScreen: View {
    let client: EnvironmentClient
    let workspaceId: String
    let entry: FileEntry
    let place: FilePlace?
    @State private var item: CanvasItem?
    @State private var error: String?
    @State private var round = 0

    /// This file's copy progress alone, held before the open asks.
    @State private var copying: FileBox<Double>?

    /// How far the host's copy of a file on another computer has got, while it is made.
    private var copied: Double? { copying?.value }

    var body: some View {
        Group {
            if let item {
                FileReaderPage(client: client, item: item, thread: nil, workspaceId: workspaceId)
                    .environment(\.hostedFallback, fallback)
            } else if let error {
                FilesFailed(title: "Can’t Open \(entry.name)", message: error) { self.error = nil; round += 1 }
            } else if ![.pdf, .deck].contains(entry.kind) {
                if let copied {
                    // A file of another computer copied in: the bar follows its bytes.
                    ProgressView(value: copied)
                        .progressViewStyle(.linear)
                        .frame(width: ReaderMetrics.bar)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .accessibilityLabel("Copying \(entry.name)")
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            } else {
                // The paper's shape at once, as the reader's own loading draws it.
                ReaderLoading(aspect: entry.kind == .deck ? ReaderMetrics.slideAspect : ReaderMetrics.paperAspect, progress: copied)
                    .padding(Layout.textEdge)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Surface.sidebar, ignoresSafeAreaEdges: .bottom)
            }
        }
        .navigationTitle(ReaderVerbs.title(entry.name))
        .navigationBarTitleDisplayMode(.inline)
        // Until the file is seated: once it is, the reader page draws the one title.
        .toolbar { if item == nil { ReaderTitle(title: ReaderVerbs.title(entry.name)) } }
        .task(id: round) {
            // Seated once: back from a thread or Page Preview it asks nothing again (no second ticket, no tab reopened).
            guard item == nil else { return }
            if copying == nil { copying = client.work.files.openingBox(FilesRules.openingTag(entry.key)) }
            // A document or sheet goes to the hosted editor: its web view is made ready while the file is seated.
            if [.document, .sheet].contains(entry.kind) { HostedWebPool.shared.warm() }
            do {
                let seated = try await client.work.files.open(workspaceId, entry)
                client.work.canvas.warmTicket(seated)
                item = seated
            } catch {
                self.error = ActionError.wrap(error).message
            }
        }
        .accessibilityIdentifier("files-item")
    }

    /// Quick Look for a file-kept document or sheet, read only: what shows where the hosted editor will not.
    /// Only while the item is still at the path the entry names: moved on the host, the host's own words show instead.
    private var fallback: AnyView? {
        guard let place, FilesRules.original(entry, place: place) == .readOnly else { return nil }
        guard let item, ReaderFile.current(item, in: client.work.canvas.items[item.sessionId]).source == entry.ref else { return nil }
        return AnyView(FileQuickLookScreen(client: client, workspaceId: workspaceId, entry: entry, original: .readOnly, place: place, ownsTitle: false))
    }
}

/// Quick Look (docs/IOS-DESIGN.md "Files"): the host's preview pages in a pager over the file's facts, and
/// Open the original where the phone may read the bytes, into a temp file the system's Quick Look (or AVKit,
/// for sound and video) shows; the temp file goes when the preview closes or the screen does. Where the host
/// makes no preview yet (F3), the facts stand alone. A shared library's Office file whose host knows its web
/// address offers Open in Word (Excel, PowerPoint) under them.
struct FileQuickLookScreen: View {
    let client: EnvironmentClient
    let workspaceId: String
    let entry: FileEntry
    let original: FilesRules.Original
    let place: FilePlace?
    /// Drawn on its own page it names the file in the bar; inside the reader page, which draws the title, it does not.
    var ownsTitle = true
    /// The pages decoded and kept: the one shown and `pagesNear` either side; a page further off is asked again.
    @State private var pages: [Int: UIImage] = [:]
    /// The page shown.
    @State private var current = 1
    /// A page that did not come, with why; Try Again asks for it once more (`tries`).
    @State private var pageFailures: [Int: String] = [:]
    @State private var tries: [Int: Int] = [:]
    @State private var pageCount = 0
    /// The file's version the pages are of (`FilesRules.startsOver`), and the pager's round: a page of another
    /// version starts the pager over.
    @State private var version: String?
    @State private var round = 0
    /// The pager is starting over on a new version (the screen's task, not a page's), and why it could not.
    @State private var startingOver = false
    @State private var startFailed: String?
    @State private var reading = false
    @State private var failure: String?
    @State private var shown: URL?
    @State private var player: AVPlayer?
    /// The temp file read for this screen, removed when it closes.
    @State private var kept: URL?
    @State private var readTask: Task<Void, Never>?
    /// Where Open in Word goes, once the host named the file's address; nil hides it.
    @State private var office: OfficeLink?
    @Environment(\.openURL) private var openURL

    private var files: FilesHost { client.work.files }
    private var plays: Bool { [.audio, .video].contains(entry.kind) }

    var body: some View {
        VStack(spacing: 0) {
            if let player {
                VideoPlayer(player: player)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if pageCount > 0 {
                pager
            } else if startingOver {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let startFailed {
                FilesFailed(title: "Can’t Show \(entry.name)", message: startFailed) { round += 1 }
            } else {
                facts
            }
            foot
        }
        .tcGround()
        .navigationTitle(ReaderVerbs.title(entry.name))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { if ownsTitle { ReaderTitle(title: ReaderVerbs.title(entry.name)) } }
        .quickLookPreview($shown)
        .onChange(of: shown) { if shown == nil, player == nil { drop() } }
        .task { await files.seen(workspaceId, entry) }
        .task { await askOffice() }
        .task {
            await firstPage()
            #if DEBUG
            // The Files proof: Open the original once the screen is up (`TC_TEST_ACTION=files-original`).
            if TestHooks.action == "files-original", TestHooks.once("files-original") { readTask = Task { await openOriginal() } }
            #endif
        }
        // A start-over runs here, on the screen: the pager it replaces would cancel a task of its own.
        .task(id: round) {
            guard round > 0 else { return }
            await startOver()
        }
        .onDisappear {
            readTask?.cancel()
            player?.pause()
            drop()
        }
        .accessibilityIdentifier("files-quicklook")
    }

    // MARK: - the pager

    private var pager: some View {
        TabView(selection: $current) {
            ForEach(1 ... pageCount, id: \.self) { page in
                Group {
                    if let image = pages[page] {
                        Image(uiImage: image).resizable().scaledToFit().padding(Layout.textEdge)
                    } else if let failed = pageFailures[page] {
                        FilesFailed(title: "Can’t Show Page \(page)", message: failed) {
                            pageFailures[page] = nil
                            tries[page, default: 0] += 1
                        }
                    } else {
                        // The host draws the page on this ask: an act in flight, the root's spinner.
                        ProgressView()
                    }
                }
                .tag(page)
                .task(id: PageAsk(tries: tries[page, default: 0], near: abs(page - current) <= Self.pagesNear)) {
                    if abs(page - current) <= Self.pagesNear { await load(page) }
                }
            }
        }
        .id(round)
        .onChange(of: current) { pages = pages.filter { abs($0.key - current) <= Self.pagesNear } }
        .tabViewStyle(.page(indexDisplayMode: pageCount > 1 ? .automatic : .never))
        .indexViewStyle(.page(backgroundDisplayMode: .always))
        .accessibilityIdentifier("files-pager")
    }

    private func firstPage() async {
        // A preview only where the bytes may come here: a shared library's files are facts alone on the phone.
        guard let ref = entry.ref, original == .allowed || original == .readOnly else { return }
        guard let answer = try? await files.preview(workspaceId, ref, page: 1, width: previewWidth), let png = answer.png, let image = await Self.image(png) else { return }
        pages[1] = image
        version = answer.version
        pageCount = max(1, Int(answer.pages ?? 1))
    }

    /// Page 1 of the file's new version and its count, or why not, with Try Again (`startFailed`).
    private func startOver() async {
        guard let ref = entry.ref else { return }
        startFailed = nil
        startingOver = true
        defer { startingOver = false }
        do {
            let answer = try await files.preview(workspaceId, ref, page: 1, width: previewWidth)
            guard let png = answer.png, let image = await Self.image(png) else {
                startFailed = answer.none ?? "There is no preview of this page."
                return
            }
            pages = [1: image]
            current = 1
            version = answer.version
            pageCount = max(1, Int(answer.pages ?? 1))
        } catch {
            if !Task.isCancelled { startFailed = ActionError.wrap(error).message }
        }
    }

    /// One page; one that does not come says why (the host's `none`, or the failure) in place of a spinner that never ends.
    private func load(_ page: Int) async {
        guard pages[page] == nil, pageFailures[page] == nil, let ref = entry.ref else { return }
        // A reply to the pager before a start-over is of the old file: it is dropped.
        let mine = round
        do {
            let answer = try await files.preview(workspaceId, ref, page: page, width: previewWidth)
            guard mine == round else { return }
            if FilesRules.startsOver(pinned: version, answered: answer.version) {
                // Saved between two reads (a page drawn, or one the file no longer has): the pager starts over from
                // page 1 of the new version, with its count.
                pages = [:]
                pageFailures = [:]
                version = nil
                pageCount = 0
                round += 1
                return
            }
            if let png = answer.png, let image = await Self.image(png) {
                if !Task.isCancelled, mine == round { pages[page] = image }
            } else { pageFailures[page] = answer.none ?? "There is no preview of this page." }
        } catch {
            if !Task.isCancelled, mine == round { pageFailures[page] = ActionError.wrap(error).message }
        }
    }

    /// A phone's width at three pixels a point: the host makes it at most 2048 wide.
    private let previewWidth = 1290

    /// How many pages either side of the one shown stay decoded.
    private static let pagesNear = 2

    /// What a page's ask follows: Try Again, and whether the page is near enough the one shown to ask.
    private struct PageAsk: Equatable {
        let tries: Int
        let near: Bool
    }

    /// A page's picture, its base64 and PNG decoded off the main actor and ready to draw.
    private static func image(_ base64: String) async -> UIImage? {
        await Task.detached(priority: .userInitiated) { Data(base64Encoded: base64).flatMap(UIImage.init(data:))?.preparingForDisplay() }.value
    }

    // MARK: - the facts

    private var facts: some View {
        VStack(spacing: 12) {
            Glyph(FilesGlyph.of(entry.kind), size: .large)
                .foregroundStyle(FilesGlyph.tint(entry.kind))
            Text(ReaderVerbs.title(entry.name))
                .textStep(.screen)
                .multilineTextAlignment(.center)
                .lineLimit(3)
            factLine
            if let by = entry.by, !by.isEmpty {
                Text("Saved by \(by)").textStep(.meta)
            }
        }
        .padding(.horizontal, Layout.textEdge * 2)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }

    /// The kind in its own weight, then its size and when it changed as prose: two texts, never a dotted join
    /// (docs/IOS-DESIGN.md "Text hierarchy, not dotted joins").
    private var factLine: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(FilesWords.kind(entry.kind)).textStep(.meta, weight: .medium)
            if let detail = FilesRules.factDetail(size: entry.size, changed: entry.changed) {
                Text(detail).textStep(.meta)
            }
        }
        .multilineTextAlignment(.center)
    }

    // MARK: - the foot: Open the original, or why it stays where it is

    @ViewBuilder private var foot: some View {
        VStack(spacing: 8) {
            // Under a preview the facts are one line: a text file's preview is a sketch, which says nothing of it.
            if pageCount > 0, player == nil {
                factLine
            }
            if let failure {
                Text(FilesRules.sentence(failure)).textStep(.meta, tint: Tint.destructiveText).multilineTextAlignment(.center)
            }
            switch original {
            case .allowed:
                openButton
            case .readOnly:
                Text("Edit on your computer").textStep(.meta)
                // The system's Quick Look has no viewer for our own two formats: their pages above are the look.
                if ReaderVerbs.title(entry.name) == entry.name { openButton }
            case .tooBig:
                Text("Over 50 MB. Open it on your computer.").textStep(.meta)
            case .facts(let host):
                Text(host.isEmpty ? "Open it on your computer." : "On \(host)").textStep(.meta)
                if let office {
                    WideButton(office.app.title, icon: .arrowUpForwardApp, prominent: true) { open(office) }
                        .accessibilityIdentifier("files-open-office")
                        .transition(.opacity)
                }
            }
        }
        .animation(Motion.crossFade, value: office)
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var openButton: some View {
        if player == nil {
            if reading {
                ProgressView().frame(minHeight: 44)
            } else {
                WideButton(plays ? "Play" : "Open the Original", icon: plays ? .playFill : .eye, prominent: true) {
                    readTask = Task { await openOriginal() }
                }
                .accessibilityIdentifier("files-open-original")
            }
        }
    }

    private func openOriginal() async {
        failure = nil
        if let kept { return show(kept) }
        reading = true
        defer { reading = false }
        do {
            let file = try await files.original(workspaceId, entry)
            // The screen closed while it read: nothing shows it, so it goes now.
            guard !Task.isCancelled else { return OriginalFiles.remove(file) }
            kept = file
            show(file)
        } catch {
            if !Task.isCancelled { failure = ActionError.wrap(error).message }
        }
    }

    private func show(_ file: URL) {
        if plays {
            player = AVPlayer(url: file)
            player?.play()
        } else {
            shown = file
        }
    }

    // MARK: - Open in Word

    /// Asked once as the page opens, and only of a shared library's Office file (`FilesRules.officeApp`).
    private func askOffice() async {
        guard let place, FilesRules.officeApp(entry, place: place) != nil,
              let found = await files.officeAddress(workspaceId, entry),
              let links = FilesRules.officeLinks(found.app, address: found.address) else { return }
        let link = OfficeLink(app: found.app, url: links.app, web: links.web)
        office = link
        #if DEBUG
        // The Files proof: press Open in Word once it shows (`TC_TEST_ACTION=files-office`).
        if TestHooks.action == "files-office", TestHooks.once("files-office") { open(link) }
        #endif
    }

    /// The Office app where one takes the file; else the address in Safari, as Word for the web.
    private func open(_ office: OfficeLink) {
        guard UIApplication.shared.canOpenURL(office.url) else { return openURL(office.web) }
        openURL(office.url) { opened in
            if !opened { openURL(office.web) }
        }
    }

    /// The temp file goes with its preview.
    private func drop() {
        if let kept { OriginalFiles.remove(kept) }
        kept = nil
        player = nil
    }
}

/// Open in Word's two ways out: the Office app's link and the file's web address.
private struct OfficeLink: Equatable {
    let app: FilesRules.OfficeApp
    let url: URL
    let web: URL
}

/// A kind's word (`ENTRY_KIND_WORDS`).
enum FilesWords {
    static func kind(_ kind: FileEntry.Kind) -> String {
        switch kind {
        case .folder: "Folder"
        case .document: "Document"
        case .sheet: "Sheet"
        case .deck: "Deck"
        case .pdf: "PDF"
        case .picture: "Picture"
        case .video: "Video"
        case .audio: "Audio"
        case .text: "Text"
        case .archive: "Archive"
        case .form: "Microsoft form"
        case .other, .unknown: "File"
        }
    }
}
