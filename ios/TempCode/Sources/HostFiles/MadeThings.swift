import SwiftUI
import TempCodeClient
import TempCodeContract

/// What a scope's threads made for him (docs/agents/resources.md): each its picture, its name, what it is and when.
/// A press asks the computer that holds it what it opens as, then opens that over the app, whichever computer it is.
struct MadeRows: View {
    let list: MadeList
    let asks: [MadeAsk]
    /// The thread the list is of: its own things do not name it.
    var thread: String?
    @Environment(AppModel.self) private var app
    @State private var opener = MadeOpener()

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let items = list.items, !items.isEmpty {
                LazyVStack(spacing: 0) {
                    ForEach(items) { item in
                        if item.id != items.first?.id { Hairline(inset: Layout.textEdge) }
                        MadeRowButton(item: item, by: item.row.by.sessionId == thread ? nil : item.row.by.title, isOpening: opener.opening == item.id, failure: opener.failed?.id == item.id ? opener.failed?.words : nil) {
                            opener.open(item, app: app)
                        }
                    }
                    if list.hasMore {
                        Hairline(inset: Layout.textEdge)
                        Button { Task { await list.loadMore(from: app.registry.ordered) } } label: {
                            Group { if list.isLoadingMore { ProgressView() } else { Text("More").textStep(.title) } }
                                .frame(maxWidth: .infinity, minHeight: Layout.rowHeight)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.pressable)
                        .disabled(list.isLoadingMore)
                        .accessibilityIdentifier("made-more")
                    }
                }
                .tcGroup()
                .padding(.horizontal, Layout.textEdge)
                .padding(.top, 12)
            }
            if !list.silent.isEmpty {
                SilentComputers(silent: list.silent) { Task { await list.load(asks, from: app.registry.ordered) } }
            }
        }
        .onDisappear { opener.stop() }
    }
}

extension View {
    /// Keeps a list read: at once, when its scope changes, and when a computer it needs comes back.
    func readsMade(_ list: MadeList, asks: [MadeAsk]) -> some View { modifier(MadeReading(list: list, asks: asks)) }
}

private struct MadeReading: ViewModifier {
    let list: MadeList
    let asks: [MadeAsk]
    @Environment(AppModel.self) private var app

    private struct Turn: Hashable {
        let asks: [MadeAsk]
        let open: [String]
    }

    func body(content: Content) -> some View {
        let named = Set(asks.map(\.environmentId))
        let open = app.registry.ordered.filter { named.contains($0.environment.id) && $0.status.transport == .open }.map(\.environment.id)
        content.task(id: Turn(asks: asks, open: open)) { await list.load(asks, from: app.registry.ordered) }
    }
}

/// The computers that gave nothing, each in its own words, over one Try Again.
struct SilentComputers: View {
    let silent: [MadeList.Silent]
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(silent) { computer in
                Text(computer.problem.words)
                    .textStep(.meta)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button("Try Again", action: retry)
                .font(.footnote.weight(.medium))
                .frame(minHeight: Layout.hitTarget)
                .buttonStyle(.pressable)
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.top, 12)
        .accessibilityIdentifier("made-silent")
    }
}

private struct MadeRowButton: View {
    let item: MadeItem
    let by: String?
    let isOpening: Bool
    let failure: String?
    let open: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let row = item.row, large = typeSize.isAccessibilitySize
        let stamp = EtaWords.clockWords(Int(row.changedAt), now: Int(Date.now.timeIntervalSince1970 * 1000))
        Button(action: open) {
            HStack(alignment: .top, spacing: Layout.rowGap) {
                MadePreview(row: row)
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title)
                        .textStep(.title)
                        .lineLimit(large ? 4 : 2)
                        .multilineTextAlignment(.leading)
                    if let failure {
                        Text(failure)
                            .textStep(.meta, tint: Tint.destructiveText)
                            .multilineTextAlignment(.leading)
                    } else {
                        Text([MadeWords.fact(row), by].compactMap(\.self).joined(separator: ", "))
                            .textStep(.meta)
                            .lineLimit(large ? 3 : 1)
                            .multilineTextAlignment(.leading)
                    }
                    if large { Text(stamp).textStep(.stamp) }
                }
                Spacer(minLength: Layout.rowGap)
                if isOpening {
                    ProgressView().controlSize(.small)
                } else if !large {
                    Text(stamp).textStep(.stamp).lineLimit(1)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
            .accessibilityElement(children: .combine)
        }
        .buttonStyle(.pressable)
        .accessibilityIdentifier("made-\(row.id)")
    }
}

/// A thing's small picture as its computer drew it, in the look the phone wears; its kind's mark where there is none.
private struct MadePreview: View {
    let row: MadeRow
    @Environment(\.colorScheme) private var scheme
    @State private var image: UIImage?
    @ScaledMetric(relativeTo: .subheadline) private var side: CGFloat = 44

    private var address: String? { row.previews.map { scheme == .dark ? $0.dark : $0.light } ?? row.thumb }

    var body: some View {
        let frame = RoundedRectangle.rowCorner
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFill().frame(width: side, height: side, alignment: .top)
            } else {
                Glyph(MadeGlyph.of(row.kind)).foregroundStyle(MadeGlyph.tint(row.kind)).frame(width: side, height: side).background(Surface.muted)
            }
        }
        .clipShape(frame)
        .hairlineBorder(frame, color: TranscriptStyle.imageOutline)
        .accessibilityHidden(true)
        .task(id: scheme) {
            // A text preview is a drawing the system's picture reader does not take: its kind's mark says as much.
            guard let address, address.hasPrefix("data:image/"), !address.hasPrefix("data:image/svg"), let bytes = LookRules.dataURLBytes(address) else { return }
            image = await MediaImage.decode(bytes, longest: side * 3 * 1.5)
        }
    }
}

enum MadeGlyph {
    static func of(_ kind: MadeRow.Kind) -> Icon {
        switch kind {
        case .page: .docRichtext
        case .looks: .photo
        case .plan, .run: .listBulletRectangle
        case .report, .document: .docText
        case .sheet: .tablecells
        case .deck: .rectangleOnRectangle
        case .board: .squareGrid2x2
        case .file, .unknown: .doc
        }
    }

    static func tint(_ kind: MadeRow.Kind) -> Color {
        switch kind {
        case .looks: KindTint.image
        case .document, .report: KindTint.doc
        case .sheet: KindTint.sheet
        case .deck: KindTint.slides
        case .page, .plan, .run, .board, .file, .unknown: Ink.muted
        }
    }
}

/// One opening at a time: the last row pressed is the one that opens.
@MainActor @Observable
final class MadeOpener {
    private(set) var opening: String?
    private(set) var failed: (id: String, words: String)?
    @ObservationIgnored private var task: Task<Void, Never>?

    func stop() {
        task?.cancel()
        opening = nil
    }

    func open(_ item: MadeItem, app: AppModel) {
        task?.cancel()
        failed = nil
        opening = item.id
        task = Task {
            let words = await show(item, app: app)
            guard !Task.isCancelled else { return }
            opening = nil
            failed = words.map { (item.id, $0) }
        }
    }

    /// Opens it; the words of why not, else nil.
    private func show(_ item: MadeItem, app: AppModel) async -> String? {
        guard let client = app.registry.client(item.environmentId) else { return "Its computer is no longer paired" }
        let row = item.row
        do {
            let opened = try await client.open(row)
            guard !Task.isCancelled else { return nil }
            switch opened {
            case .page(let render):
                AppCover.present(MadeCover { HtmlRenderScreen(render: render, client: client) }.environment(app))
            case .html(let html):
                // The filed copy has no page of its own on its computer: the reader takes it from here.
                let render = HtmlRender(sessionId: row.by.sessionId, pageId: "made-\(AttachmentUpload.sha256Hex(Data(html.utf8)).prefix(32))", title: row.title, height: HtmlRender.maxHeight)
                HtmlPages.shared.hold(html, for: render, client: client)
                AppCover.present(MadeCover { HtmlRenderScreen(render: render, client: client) }.environment(app))
            case .text(let text):
                AppCover.present(MadeCover { WordsScreen(title: row.title, text: text, isMarkdown: FileKind.ext(of: row.title).isEmpty || FileKind.isMarkdown(row.title), client: client) }.environment(app))
            case .pictures(let pictures):
                AppCover.present(MadeCover { PictureSetScreen(title: row.title, pictures: pictures, client: client) }.environment(app))
            case .file(let path):
                AppCover.present(HostFileCover(place: HostFilePlace(threadHost: client.environment.id, cwd: nil), file: LinkedFile(path: path)).environment(app).environment(app.router))
            case .thread(let id):
                AppCover.dismissAll { app.router.pending = .thread(environmentId: client.environment.id, sessionId: id, seq: nil) }
            case .work(let workspaceId, let source):
                let seated = try await client.work.openFound(workspaceId: workspaceId, ref: source, name: row.title, key: row.id)
                guard !Task.isCancelled else { return nil }
                AppCover.dismissAll { app.router.pending = .file(environmentId: client.environment.id, item: seated, sessionId: nil) }
            }
            return nil
        } catch let problem as HostFileProblem {
            return problem.words
        } catch {
            return client.problem(error).words
        }
    }
}

/// A made thing over the app, with one way out.
private struct MadeCover<Page: View>: View {
    @ViewBuilder let page: Page
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            page
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close", icon: .xmark) { dismiss() }
                            .labelStyle(.iconOnly)
                            .accessibilityIdentifier("made-close")
                    }
                }
        }
    }
}

/// Words with no file behind them: a filed report or note.
private struct WordsScreen: View {
    let title: String
    let text: String
    let isMarkdown: Bool
    let client: EnvironmentClient

    var body: some View {
        Group {
            if isMarkdown { MarkdownPage(text: text, client: client, folder: nil) } else { CodeReader(text: text) }
        }
        .background(Surface.background)
        .navigationTitle(title)
        .tcTitle(title)
        .toolbar { ToolbarItem(placement: .primaryAction) { ShareLink(item: text, preview: SharePreview(title)) } }
    }
}

/// A set's pictures down the page, each over its words.
private struct PictureSetScreen: View {
    let title: String
    let pictures: [MadePicture]
    let client: EnvironmentClient

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 24) {
                ForEach(pictures) { SetPicture(picture: $0, client: client) }
            }
            .padding(Layout.textEdge)
            .frame(maxWidth: ReadingMeasure.documentCap)
            .frame(maxWidth: .infinity)
        }
        .background(Surface.background)
        .overlay { if pictures.isEmpty { EmptyState("No Pictures", icon: .photo) } }
        .navigationTitle(title)
        .tcTitle(title)
    }
}

private struct SetPicture: View {
    let picture: MadePicture
    let client: EnvironmentClient
    @State private var image: UIImage?
    @State private var problem: HostFileProblem?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Group {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                        .contextMenu {
                            Button("Copy Image", icon: .docOnDoc) { UIPasteboard.general.image = image }
                            ShareLink(item: Image(uiImage: image), preview: SharePreview(picture.words ?? "Picture", image: Image(uiImage: image)))
                        }
                } else if let problem {
                    Text(problem.words).textStep(.meta).frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
                } else {
                    Rectangle().fill(Surface.muted).aspectRatio(picture.aspect ?? 1.5, contentMode: .fit)
                }
            }
            .clipShape(.rowCorner)
            .hairlineBorder(RoundedRectangle.rowCorner, color: image == nil ? .clear : TranscriptStyle.imageOutline)
            if let words = picture.words { Text(words).textStep(.meta) }
        }
        .accessibilityElement(children: .combine)
        .task(id: client.status.transport == .open) {
            guard image == nil else { return }
            do throws(HostFileProblem) {
                let bytes = try await client.picture(picture)
                image = await MediaImage.decode(bytes, longest: 2_400)
                problem = image == nil ? .said("This picture could not be read") : nil
            } catch {
                if !Task.isCancelled { problem = error }
            }
        }
    }
}

/// A job's Resources, from its place in Files.
struct JobResourcesSheet: View {
    let key: String
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var list = MadeList()

    var body: some View {
        let asks = MadeAsk.job(key, among: app.registry.ordered)
        NavigationStack {
            ScrollView {
                MadeRows(list: list, asks: asks).padding(.bottom, 24)
            }
            .overlay {
                if list.items == nil { ProgressView() } else if list.items?.isEmpty == true, list.silent.isEmpty { EmptyState("No Resources", icon: .shippingbox) }
            }
            .refreshable { await list.load(asks, from: app.registry.ordered) }
            .navigationTitle("Resources")
            .tcTitle("Resources")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .tcSheet(.document)
        .readsMade(list, asks: asks)
        .accessibilityIdentifier("job-resources")
    }
}
