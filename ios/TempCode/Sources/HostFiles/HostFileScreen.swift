import AVKit
import SwiftUI
import TempCodeClient
import TempCodeContract

/// Where a thread's file is looked for: its own computer, and the folder its short names are read against.
struct HostFilePlace: Hashable {
    let threadHost: String
    let cwd: String?
}

/// A thread's file over the app, with the folders and files he goes on to pushed inside it.
struct HostFileCover: View {
    let place: HostFilePlace
    let file: LinkedFile
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            HostFileScreen(place: place, file: file)
                .environment(\.closeCover) { dismiss() }
                .navigationDestination(for: LinkedFile.self) { HostFileScreen(place: place, file: $0).environment(\.closeCover, nil) }
        }
    }
}

/// One file or folder of a thread, whichever of his computers it is on: a picture, a PDF, an Office file and sound in
/// the system's viewer, a clip that plays as it is read, text at its line, an HTML file as its live page, a folder as
/// its list. A computer that is away says so, and the file fills by itself once it is back.
struct HostFileScreen: View {
    let place: HostFilePlace
    let file: LinkedFile
    @Environment(AppModel.self) private var app
    @State private var model = HostFileModel()

    var body: some View {
        Group {
            switch model.face {
            case .waiting:
                if let progress = model.progress {
                    ProgressView(value: progress).progressViewStyle(.linear).frame(width: ReaderMetrics.bar).accessibilityLabel("Opening \(file.name)")
                } else {
                    ProgressView()
                }
            case .text(let words): CodeReader(text: words, line: file.line)
            case .words(let words, let host): MarkdownPage(text: words, client: host, folder: HostPath.folder(of: file.path))
            case .look(let url): LookView(url: url).ignoresSafeArea(edges: .bottom)
            case .clip(let player): ClipPlayer(player: player)
            case .page(let page, let host): LivePageView(client: host, page: page)
            case .folder(let rows): HostFolderList(rows: rows)
            case .failed(let failure):
                EmptyState(failure.title, icon: failure.waits ? .desktopcomputer : .exclamationmarkTriangle, detail: failure.words) {
                    Button("Try Again") { Task { await load() } }.tcButton(.secondary, size: .small)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Surface.background)
        .navigationTitle(file.name)
        .coverTitle(file.name)
        .toolbar {
            if let copy = model.copy {
                ToolbarItem(placement: .primaryAction) {
                    ShareLink(item: copy, preview: SharePreview(file.name))
                        .accessibilityIdentifier("host-file-share")
                }
            }
        }
        .task { if model.isUnread { await load() } }
        // The computer it waits for is back: the file fills by itself.
        .onChange(of: app.registry.ordered.filter { $0.isUp }.map(\.environment.id)) { was, now in
            if model.waits, !Set(now).subtracting(was).isEmpty { Task { await load() } }
        }
        .onDisappear { model.pause() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(model.face.named)
    }

    private func load() async {
        await model.load(file, place: place, clients: app.registry.ordered)
    }
}

/// One file's read: which computer has it, and what of it is on screen.
@MainActor @Observable
final class HostFileModel {
    struct Failure: Error, Equatable {
        let title: String
        let words: String
        /// A computer being away is why: one coming back is worth another try.
        let waits: Bool
    }

    enum Face {
        case waiting
        case text(String)
        /// Markdown, as its document.
        case words(String, EnvironmentClient)
        case look(URL)
        case clip(AVPlayer)
        case page(LivePage, EnvironmentClient)
        case folder([HostFolderRow])
        case failed(Failure)

        /// What a proof reads the screen by.
        var named: String {
            switch self {
            case .waiting: "host-file-waiting"
            case .text: "host-file-text"
            case .words: "host-file-words"
            case .look, .clip: "host-file"
            case .page: "host-file-page"
            case .folder: "host-file-folder"
            case .failed: "host-file-failed"
            }
        }
    }

    private(set) var face: Face = .waiting
    /// 0 to 1 once the size is known.
    private(set) var progress: Double?
    /// The file for the share sheet, whose own Copy and Save take it from there.
    private(set) var copy: HostFileCopy?
    @ObservationIgnored private var loader: RecordingLoader?
    @ObservationIgnored private var kept: URL?
    @ObservationIgnored private var round = 0

    /// The system's viewer takes a file whole, so the phone holds it whole.
    private static let largest = 64 * 1024 * 1024
    /// Words past this are the system's viewer's: a text view lays out every line of them.
    private static let mostText = 2 * 1024 * 1024

    var isUnread: Bool { if case .waiting = face { true } else { false } }
    var waits: Bool { if case .failed(let failure) = face { failure.waits } else { false } }

    isolated deinit {
        loader?.cancelAll()
        if let kept { OriginalFiles.remove(kept) }
    }

    func pause() {
        if case .clip(let player) = face { player.pause() }
    }

    func load(_ file: LinkedFile, place: HostFilePlace, clients: [EnvironmentClient]) async {
        round += 1
        let mine = round
        face = .waiting
        progress = nil
        copy = nil
        do {
            let (client, head) = try await find(file, place: place, clients: clients)
            guard mine == round else { return }
            let next: Face = if let head {
                try await open(file, on: client, head: head, cwd: place.cwd)
            } else {
                .folder(try await client.folder(file.path))
            }
            guard mine == round, !Task.isCancelled else { return }
            face = next
        } catch let failure as Failure {
            if mine == round { face = .failed(failure) }
        } catch let problem as HostFileProblem {
            if mine == round { face = .failed(Failure(title: "Can’t Open \(file.name)", words: problem.words, waits: problem.waitsForLink)) }
        } catch {
            if mine == round, !Task.isCancelled { face = .failed(Failure(title: "Can’t Open \(file.name)", words: ActionError.wrap(error).message, waits: false)) }
        }
    }

    /// The first computer that has it, asked in turn, with the file's first bytes; nil bytes for a folder. The thread's
    /// own computer being away ends the search: what lies at the same path elsewhere is another file.
    private func find(_ file: LinkedFile, place: HostFilePlace, clients: [EnvironmentClient]) async throws -> (EnvironmentClient, HostFilePart?) {
        let order = HostPath.askOrder(file, threadHost: place.threadHost, computers: clients.map { ($0.environment.id, $0.environment.name, $0.status.lastHello?.build?.platform ?? $0.environment.platform) })
        var missing: [String] = []
        for id in order {
            guard let client = clients.first(where: { $0.environment.id == id }) else { continue }
            let isHome = id == place.threadHost
            if !isHome, !client.isUp { continue }
            do throws(HostFileProblem) {
                return (client, try await client.filePart(file.path, offset: 0, length: EnvironmentClient.firstPart))
            } catch {
                switch error {
                case .folder: return (client, nil)
                case .missing: missing.append(client.environment.name)
                case _ where isHome: if case .outside = error { missing.append(client.environment.name) } else { throw error }
                default: break
                }
            }
        }
        throw Failure(title: "Can’t Find \(file.name)", words: missing.isEmpty ? "None of your computers that are on has it" : "It is not on \(missing.map(nameInLine).formatted(.list(type: .or)))", waits: false)
    }

    private func open(_ file: LinkedFile, on client: EnvironmentClient, head: HostFilePart, cwd: String?) async throws -> Face {
        let path = file.path, name = file.name
        copy = HostFileCopy(name: name) { try await client.file(path, limit: Self.largest) }
        var kind = FileKind(path: path)
        if kind == .unknown { kind = FileKind.readsAsText(head.bytes) ? .text : .office }
        // A page read at a line is its code.
        if kind == .page, file.line != nil { kind = .text }
        switch kind {
        case .page:
            return .page(try await client.livePage(path, cwd: cwd), client)
        case .clip:
            guard let type = MeetingRecording.type(of: name) else { throw HostFileProblem.said("This clip plays on your computer") }
            return .clip(player(path, type: type, size: Int(head.size), client: client))
        case .text where head.size <= Double(Self.mostText):
            let bytes = try await whole(path, on: client, head: head)
            if let text = ServerText(bytes) {
                // At a line, a document is its source: that is where the line is.
                return FileKind.isMarkdown(name) && file.line == nil ? .words(text.text, client) : .text(text.text)
            }
            return .look(try keep(bytes, name: name))
        case .picture, .sound, .pdf, .office, .text, .unknown:
            return .look(try keep(try await whole(path, on: client, head: head), name: name))
        }
    }

    private func whole(_ path: String, on client: EnvironmentClient, head: HostFilePart) async throws -> Data {
        if Double(head.bytes.count) >= head.size { return head.bytes }
        progress = 0
        defer { progress = nil }
        return try await client.file(path, limit: Self.largest) { [weak self] in self?.progress = $0 }
    }

    private func keep(_ bytes: Data, name: String) throws -> URL {
        if let kept { OriginalFiles.remove(kept) }
        let url = try OriginalFiles.place(for: name)
        try bytes.write(to: url)
        kept = url
        copy = HostFileCopy(name: name, file: url)
        return url
    }

    private func player(_ path: String, type: String, size: Int, client: EnvironmentClient) -> AVPlayer {
        let loader = RecordingLoader.file(path, type: type, size: size, client: client)
        self.loader = loader
        return AVPlayer(playerItem: AVPlayerItem(asset: loader.asset))
    }
}

extension EnvironmentClient {
    /// What the first ask reads: most files whole, and enough of any to tell words from bytes.
    static let firstPart = 256 * 1024
}

extension RecordingLoader {
    /// A clip of a thread's computer, read by range as it plays.
    static func file(_ path: String, type: String, size: Int, client: EnvironmentClient) -> RecordingLoader {
        RecordingLoader(size: size, type: type) { offset, length in
            // Two parts to a range, so the replies streaming on the same socket come in between.
            var bytes = Data()
            while bytes.count < length {
                let part = try await client.filePart(path, offset: offset + bytes.count, length: min(512 * 1024, length - bytes.count)).bytes
                if part.isEmpty { break }
                bytes.append(part)
            }
            return bytes
        }
    }

    /// The asset that reads through this loader; the caller keeps the loader as long as the asset.
    var asset: AVURLAsset {
        let asset = AVURLAsset(url: URL(string: "\(Self.scheme)://file/clip")!)
        asset.resourceLoader.setDelegate(self, queue: queue)
        return asset
    }
}

/// A file on its way to another app, read from its computer only when one asks.
struct HostFileCopy: Transferable {
    let name: String
    var file: URL?
    var read: (@Sendable () async throws -> Data)?

    init(name: String, file: URL) {
        self.name = name
        self.file = file
    }

    init(name: String, read: @escaping @Sendable () async throws -> Data) {
        self.name = name
        self.read = read
    }

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .data) { copy in
            if let file = copy.file { return SentTransferredFile(file) }
            let url = try OriginalFiles.place(for: copy.name)
            try (try await copy.read?() ?? Data()).write(to: url)
            return SentTransferredFile(url)
        }
        .suggestedFileName { $0.name }
    }
}

/// The system's player over the page; a clip that will not play says so.
private struct ClipPlayer: View {
    let player: AVPlayer
    @State private var failure: String?

    var body: some View {
        if let failure {
            EmptyState("Can’t Play This", icon: .exclamationmarkTriangle, detail: failure)
        } else {
            VideoPlayer(player: player)
                .ignoresSafeArea(edges: .bottom)
                .task {
                    player.play()
                    guard let item = player.currentItem else { return }
                    for await status in item.publisher(for: \.status).values where status == .failed {
                        failure = item.error.map { ActionError.wrap($0).message } ?? "The clip did not play"
                    }
                }
        }
    }
}

/// A folder's own rows, each opened in the same place.
private struct HostFolderList: View {
    let rows: [HostFolderRow]

    var body: some View {
        List(rows) { row in
            NavigationLink(value: LinkedFile(path: row.path)) {
                let kind: FileEntry.Kind = row.isFolder ? .folder : ServerFileKind.of(name: row.name)
                FilesRowLabel(icon: FilesGlyph.of(kind), tint: FilesGlyph.tint(kind), title: row.name, fact: row.size.map { FilesRules.size(Int64($0)) } ?? "")
            }
            .navigationLinkIndicatorVisibility(.hidden)
            .tcRow()
        }
        .tcList()
        .overlay { if rows.isEmpty { EmptyState("No Files", icon: .folder) } }
    }
}
