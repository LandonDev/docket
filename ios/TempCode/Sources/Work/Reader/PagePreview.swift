import PDFKit
import SwiftUI
import TempCodeClient
import TempCodeContract

/// Page Preview (docs/IOS-DESIGN.md "A file on the phone"): the file as it will print, in the system's
/// viewer, continuous, with the page stamp at its foot and Print as the one bar item. The pages are the
/// host's (`PagePreviewSource`): what shows is what prints.
struct PagePreview: View {
    let client: EnvironmentClient
    let item: CanvasItem
    let source: PagePreviewSource
    @State private var progress = ReadProgress()
    /// "Drawing 5 pages", once the host has said how many.
    @State private var words: String?
    /// The pages on screen, for Print.
    @State private var pages: Data?
    /// Page Preview has no Ask of its own: the viewer draws none.
    @State private var commands = ReaderCommands(ownsAsk: true)

    var body: some View {
        ItemLoad(
            loading: { AnyView(ReaderLoading(progress: progress.share, words: words)) },
            // Its failure in Work's words, naming the computer ("libreoffice is not installed on env_…" never shows).
            host: client.environment.name,
            read: { try await load() },
            onRead: { if pages != $0.data { pages = $0.data } }
        ) { read, _ in
            PdfPages(data: read.data, opened: read.opened, filmstrip: false, onAsk: nil)
        }
        .environment(commands)
        // The page's ground under the bar; the pages' own view draws the stage behind them.
        .background(Surface.background)
        .navigationTitle("Page Preview")
        .tcTitle("Page Preview")
        .tabBarChrome(hidden: true)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Print", icon: .printer) { if let pages { Self.print(pages, name: item.title) } }
                    .disabled(pages == nil)
                    .accessibilityIdentifier("preview-print")
            }
        }
        .accessibilityIdentifier("page-preview")
    }

    private func load() async throws -> PdfRead {
        let data = try await source.data(opened: { words = PagePreviewSource.loadingWords(pages: $0.pages) }, progress: { progress.share = $0 })
        // Opened once, off main; the viewer takes the same document.
        guard let opened = await PdfOffMain.open(data) else { throw Unreadable() }
        return PdfRead(data: data, opened: opened)
    }

    /// The system's print sheet over the pages shown.
    static func print(_ pages: Data, name: String) {
        let printer = UIPrintInteractionController.shared
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = name
        info.outputType = .general
        printer.printInfo = info
        printer.printingItem = pages
        printer.present(animated: true)
    }

    private struct Unreadable: LocalizedError, CustomStringConvertible {
        var description: String { "The pages did not open." }
        var errorDescription: String? { description }
    }
}

/// More's Print for a PDF and a deck: the reader already shows the pages that print, so there is no second
/// look at them. The bytes are read at one `rev` and handed to the system's print sheet.
enum ReaderPrint {
    @MainActor
    static func run(client: EnvironmentClient, item: CanvasItem) async throws {
        guard let source = client.work.canvas.printPages(for: item) else { return }
        // The bytes the reader already holds at this rev print as they are, with no second read.
        let pages = try await source.data(kept: ReaderCache.key(host: client.environment.id, file: ReaderPlaces.fileKey(item)))
        PagePreview.print(pages, name: ReaderVerbs.title(of: item))
    }
}
