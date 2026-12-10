import PDFKit
import SwiftUI
import TempCodeClient
import TempCodeContract

/// The reader's own sizes, written once (docs/IOS-DESIGN.md "A file on the phone").
enum ReaderMetrics {
    /// The page stamp's capsule and its distance from the foot.
    static let stamp: CGFloat = 28
    static let stampInset: CGFloat = 12
    /// The deck's filmstrip and the height of one thumbnail in it.
    static let filmstrip: CGFloat = 72
    static let thumbnail: CGFloat = 48
    /// The paper a file's loading draws: a letter page, and a slide.
    static let paperAspect: CGFloat = 8.5 / 11
    static let slideAspect: CGFloat = 16.0 / 9
    /// The loading bar's width inside the paper.
    static let bar: CGFloat = 120
    /// A paper kind's widest column.
    static let measure = TranscriptMetrics.documentColumn
}

/// What the page that hosts a file tells the kind's own view: Find was pressed, and whether the page has
/// Ask in its bar. The kind hands back what Ask should carry (its selection, else its page).
@MainActor @Observable
final class ReaderCommands {
    /// The hosting page has Ask in its bar, so the kind draws none of its own.
    let ownsAsk: Bool
    /// Moves when More's Find is pressed.
    private(set) var find = 0
    /// Ask with what the kind has picked; nil when the kind has nothing finer than the file.
    @ObservationIgnored var ask: (() -> Void)?
    /// Comment on the words he picked in a document; nil where the file takes no comments, and the
    /// hosted page's edit menu then has no Comment.
    var comment: ((String) -> Void)?
    /// The hosted editor's frame while one shows: More's Undo, Redo and Find ask its page.
    var frame: HostedFrame?

    init(ownsAsk: Bool) {
        self.ownsAsk = ownsAsk
    }

    func showFind() { find += 1 }
}

extension EnvironmentValues {
    /// A tap on a page, a slide or a picture, where the page that hosts it hides its bars on one.
    @Entry var readerTap: (() -> Void)? = nil
    /// The bars are hidden: the kind's foot (stamp, filmstrip, notes) goes with them.
    @Entry var readerImmersive = false
    /// What stands in a file's place where its host will not open it in the hosted editor: Files hands in its
    /// Quick Look, so a Word file still shows its pages. nil: the host's words alone.
    @Entry var hostedFallback: AnyView? = nil
}

/// More's rows for an open file (`ReaderVerbs.of`): the thread's Item segment and the reader page show the same.
struct ReaderMoreRows: View {
    let verbs: [ReaderVerb]
    let run: (ReaderVerb) -> Void

    var body: some View {
        // Undo and Redo lead, as in the system's Edit menu, set apart from the file's rows.
        let edits = verbs.filter { $0 == .undo || $0 == .redo }
        ForEach(edits) { row($0) }
        if !edits.isEmpty, verbs.count > edits.count { Divider() }
        ForEach(verbs.filter { $0 != .close && !edits.contains($0) }) { row($0) }
        if verbs.contains(.close) {
            Divider()
            row(.close)
        }
    }

    private func row(_ verb: ReaderVerb) -> some View {
        Button(verb.title, icon: Icon(named: verb.symbol)) { run(verb) }
            .accessibilityIdentifier("reader-\(verb.rawValue)")
    }
}

/// A file on its way: the paper's shape at once, with a bar that follows the bytes read. Once the file's first
/// page or slide is here (`FirstPicture`, M17) it fills the same shape, and the bar moves to the paper's foot.
struct ReaderLoading: View {
    var aspect: CGFloat = ReaderMetrics.paperAspect
    /// 0 to 1 once the host has said the size; nil before that.
    let progress: Double?
    /// "Drawing 5 pages", when the host says what it is doing.
    var words: String?
    /// The first page, drawn while the rest reads.
    var picture: UIImage?

    var body: some View {
        RoundedRectangle.inlineCorner
            .fill(Surface.card)
            .overlay {
                if let picture {
                    Image(uiImage: picture).resizable().scaledToFit()
                }
            }
            .clipShape(RoundedRectangle.inlineCorner)
            .hairlineBorder(RoundedRectangle.inlineCorner)
            .aspectRatio(aspect, contentMode: .fit)
            .overlay(alignment: picture == nil ? .center : .bottom) {
                VStack(spacing: 8) {
                    ProgressView(value: progress ?? 0)
                        .progressViewStyle(.linear)
                        .frame(width: ReaderMetrics.bar)
                    if let words {
                        Text(words).textStep(.meta).monospacedDigit()
                    }
                }
                .padding(.bottom, picture == nil ? 0 : ReaderMetrics.stampInset)
            }
            .frame(maxWidth: ReaderMetrics.measure)
            .padding(Layout.textEdge)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // The desktop's stage (`--stage`, the sidebar's ground) under the paper, not under the bar.
            .background(Surface.sidebar, ignoresSafeAreaEdges: .bottom)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(words ?? "Loading")
            .accessibilityValue(progress.map { Text($0, format: .percent.precision(.fractionLength(0))) } ?? Text(""))
            .accessibilityIdentifier("reader-loading")
    }
}

/// The bytes a file's read has brought so far, for its loading bar, and its first page once that is here.
@MainActor @Observable
final class ReadProgress {
    var share: Double?
    var picture: UIImage?
    /// The first picture being drawn off the main thread, cancelled by a read that starts again.
    @ObservationIgnored private var drawing: Task<Void, Never>?

    /// Draws the first picture once, as it lands, off the main thread: a PNG as it is, a slide's one-page PDF at the
    /// reader's width.
    func show(_ first: FirstPicture) {
        drawing?.cancel()
        drawing = Task {
            let drawn = await Task.detached(priority: .userInitiated) { Self.draw(first) }.value
            if !Task.isCancelled, let drawn { picture = drawn }
        }
    }

    /// No picture from a read before: the next read's own, or none.
    func clear() {
        drawing?.cancel()
        drawing = nil
        if picture != nil { picture = nil }
    }

    private nonisolated static func draw(_ first: FirstPicture) -> UIImage? {
        switch first.kind {
        case .png:
            return UIImage(data: first.data)?.preparingForDisplay()
        case .pdf:
            guard let page = PDFDocument(data: first.data)?.page(at: 0) else { return nil }
            let box = page.bounds(for: .cropBox)
            let width = CGFloat(FirstPicture.widthMax) / 2
            return page.thumbnail(of: CGSize(width: width, height: width * box.height / max(1, box.width)), for: .cropBox)
        }
    }
}

/// The reader's one title: the file's name at the bar's leading edge beside Back, as every screen's title is, cut
/// in the middle so a long name keeps its ending and the bar's gap before the presses. The screen keeps its
/// `.navigationTitle` for Back's history and VoiceOver and calls no `tcTitle`: one title drawn, never two.
struct ReaderTitle: ToolbarContent {
    let title: String

    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Text(title)
                .textStep(.screen)
                .lineLimit(1)
                .truncationMode(.middle)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: Layout.barTitleMax, alignment: .leading)
                .fixedSize(horizontal: true, vertical: false)
        }
        .sharedBackgroundVisibility(.hidden)
    }
}

/// "4 of 12" on glass at a page's foot.
struct PageStamp: View {
    let words: String

    var body: some View {
        // Foreground words on a solid popover capsule with a hairline: glass washed out over white paper in dark.
        Text(words)
            .textStep(.meta, tint: Ink.foreground)
            .monospacedDigit()
            .padding(.horizontal, 12)
            .frame(minHeight: ReaderMetrics.stamp)
            .background(Surface.popover, in: Capsule())
            .hairlineBorder(Capsule())
            .padding(.bottom, ReaderMetrics.stampInset)
            .accessibilityIdentifier("pdf-page")
    }
}
