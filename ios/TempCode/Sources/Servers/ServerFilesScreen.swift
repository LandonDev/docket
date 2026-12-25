import PhotosUI
import QuickLook
import SwiftUI
import TempCodeClient
import TempCodeContract
import UniformTypeIdentifiers

/// A folder on a server: its rows, folders first. A folder pushes, a file opens. New folder and uploads from the phone
/// are its `+`; the title leads back up the path.
struct ServerFolderScreen: View {
    let serverId: String
    /// nil: where its login starts.
    let path: String?

    var body: some View {
        ServersKept { home, state in
            if let server = state.servers.first(where: { $0.id == serverId }) {
                FolderBody(home: home, server: server, folder: home.servers.folder(path ?? server.startIn ?? "~", on: serverId))
            } else {
                EmptyState("This server was removed", icon: .serverRack)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("server-folder")
    }
}

private struct FolderBody: View {
    let home: EnvironmentClient
    let server: ServerRow
    let folder: ServerFolder
    @Environment(ShellNavigator.self) private var navigator
    @AppStorage("servers.files.hidden") private var hidden = false
    @State private var query = ""
    @State private var naming: Naming?
    @State private var name = ""
    @State private var deleting: ServerFile?
    @State private var failure: String?
    @State private var photo: PhotosPickerItem?
    @State private var photos = false
    @State private var importing = false

    /// The one name he is asked for.
    private enum Naming: Equatable {
        case folder
        case rename(ServerFile)

        var title: LocalizedStringKey { self == .folder ? "New Folder" : "Rename" }
        var press: LocalizedStringKey { self == .folder ? "Create" : "Rename" }
    }

    private var rows: [ServerFile] {
        let words = query.trimmingCharacters(in: .whitespaces)
        return (folder.files ?? []).filter { (hidden || !words.isEmpty || !$0.name.hasPrefix(".")) && (words.isEmpty || $0.name.localizedCaseInsensitiveContains(words)) }
    }

    var body: some View {
        let title = folder.path == "~" || folder.path == server.startIn && folder.files == nil ? server.name : ServerPath.name(folder.path)
        let rows = rows
        Group {
            if folder.files == nil {
                if let failed = folder.failed {
                    FilesFailed(title: "Can’t Open \(title)", message: failed) { Task { await folder.load() } }
                } else {
                    Bones(inset: Layout.textEdge) {
                        ForEach(0..<8, id: \.self) { _ in FilesRowLabel.sample }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                }
            } else {
                list(rows)
            }
        }
        .searchable(text: $query, prompt: "Search \(title)")
        .navigationTitle(title)
        .tcTitle(title) {
            // the way back up, the folder he is in last
            ForEach(ServerPath.crumbs(folder.path).dropLast().reversed(), id: \.path) { crumb in
                Button(crumb.name, icon: .folder) { navigator.detailStack.append(Route.serverFolder(serverId: server.id, path: crumb.path)) }
            }
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu("Add", icon: .plus) {
                    Button("New Folder…", icon: .folder) { name = ""; naming = .folder }
                    Button("Upload a Photo…", icon: .photo) { photos = true }
                    Button("Upload a File…", icon: .trayAndArrowUp) { importing = true }
                }
                .accessibilityIdentifier("server-folder-add")
            }
            ToolbarItem(placement: .primaryAction) {
                Menu("Folder actions", icon: .ellipsis) {
                    Button("New Terminal Here", icon: .terminal, action: terminal)
                    Button("Copy Path", icon: .docOnDoc) { UIPasteboard.general.string = folder.path }
                    Toggle("Show Hidden Files", isOn: $hidden)
                }
                .accessibilityIdentifier("server-folder-menu")
            }
        }
        .alert(naming?.title ?? "", isPresented: Binding(get: { naming != nil }, set: { if !$0 { naming = nil } })) {
            TextField("Name", text: $name)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Cancel", role: .cancel) {}
            Button(naming?.press ?? "") { if let naming { named(naming) } }
        }
        .alert("Delete “\(deleting?.name ?? "")”?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), presenting: deleting) { file in
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) { act { try await folder.delete(file) } }
        } message: { file in
            Text(file.kind == .folder ? "Everything in it goes too. A server has no Trash." : "A server has no Trash.")
        }
        .alert(failure ?? "", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        }
        .photosPicker(isPresented: $photos, selection: $photo, matching: .any(of: [.images, .videos]))
        .onChange(of: photo) { _, picked in
            guard let picked else { return }
            photo = nil
            Task {
                await folder.upload(FilesNewSheet.photoName(picked.supportedContentTypes.first)) {
                    guard let data = try await picked.loadTransferable(type: Data.self) else { throw ServersError(code: "no-file", words: "The photo did not load.") }
                    return data
                }
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            for url in (try? result.get()) ?? [] {
                Task {
                    await folder.upload(url.lastPathComponent) {
                        let scoped = url.startAccessingSecurityScopedResource()
                        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                        // its size first: a film is not read whole to be refused
                        if let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > ServerFolder.largest { throw ServerFolder.tooLarge }
                        return try await Task.detached { try Data(contentsOf: url) }.value
                    }
                }
            }
        }
        .task { await folder.load() }
    }

    private func list(_ rows: [ServerFile]) -> some View {
        List {
            if let failed = folder.failed {
                FailedRead(words: failed, retry: { await folder.load() }, identifier: "server-folder-failed")
            }
            ForEach(folder.uploads) { upload in
                UploadLine(upload: upload) { folder.dismiss(upload.id) }
            }
            ForEach(rows, id: \.name) { file in
                Button { open(file) } label: {
                    let kind = ServerFileKind.of(file)
                    FilesRowLabel(icon: FilesGlyph.of(kind), tint: FilesGlyph.tint(kind), title: file.name, fact: kind == .folder ? "" : FilesRules.size(Int64(file.size)))
                }
                .buttonStyle(.pressable)
                .contextMenu { menu(file) }
                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                    Button("Delete", icon: .trash, role: .destructive) { deleting = file }.tcSwipe(.destructive)
                }
                .tcRow()
                .accessibilityIdentifier("server-file-\(file.name)")
            }
            if folder.cut { SectionNote("This folder holds more than fits here.") }
        }
        .tcList()
        .refreshable { await folder.load() }
        .overlay {
            if rows.isEmpty, folder.uploads.isEmpty, folder.failed == nil {
                if query.isEmpty { EmptyState("No Files", icon: .folder) } else { ContentUnavailableView.search(text: query) }
            }
        }
    }

    @ViewBuilder private func menu(_ file: ServerFile) -> some View {
        Button("Rename…", icon: .pencil) { name = file.name; naming = .rename(file) }
        Button("Copy Path", icon: .docOnDoc) { UIPasteboard.general.string = ServerPath.join(folder.path, file.name) }
        Divider()
        Button("Delete…", icon: .trash, role: .destructive) { deleting = file }
    }

    private func open(_ file: ServerFile) {
        let path = ServerPath.join(folder.path, file.name)
        navigator.detailStack.append(ServerFileKind.isFolder(file) ? Route.serverFolder(serverId: server.id, path: path) : .serverFile(serverId: server.id, path: path))
    }

    private func named(_ asked: Naming) {
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if let problem = ServerPath.problem(typed) { return failure = problem }
        act {
            switch asked {
            case .folder: try await folder.make(folder: typed)
            case .rename(let file): if typed != file.name { try await folder.rename(file, to: typed) }
            }
        }
    }

    private func terminal() {
        act { navigator.detailStack.append(Route.serverTerminal(id: try await NewTerminal.open(on: server.id, home: home, folder: folder.path).id)) }
    }

    private func act(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work() } catch { failure = ServersError.line(error) }
        }
    }
}

/// A file on its way up, or why it is not there.
private struct UploadLine: View {
    let upload: ServerFolder.Upload
    let dismiss: () -> Void

    var body: some View {
        HStack(spacing: Layout.rowGap) {
            ServerPageLine(icon: upload.failed == nil ? .arrowUpCircle : .exclamationmarkCircle, title: upload.name, detail: upload.failed, busy: upload.failed == nil)
            if upload.failed != nil {
                Button("Dismiss", action: dismiss).tcButton(.ghost, size: .small)
            }
        }
        .tcRow()
        .accessibilityIdentifier("server-upload")
    }
}

/// A file on a server: its text to read and edit, the end of a log as it grows, or its Quick Look.
struct ServerFileScreen: View {
    let serverId: String
    let path: String

    var body: some View {
        ServersKept { home, state in
            FileBody(home: home, serverId: serverId, server: state.servers.first { $0.id == serverId }?.name ?? "the server", path: path)
                .id(path)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("server-file")
    }
}

private struct FileBody: View {
    let home: EnvironmentClient
    let serverId: String
    let server: String
    let path: String
    @Environment(\.dismiss) private var dismiss

    private enum Face {
        case waiting
        case text(ServerText, version: String)
        case log
        case look(URL)
        case failed(String)
    }

    @State private var face: Face = .waiting
    @State private var typed = ""
    @State private var progress = 0.0
    @State private var saving = false
    @State private var changed = false
    @State private var leaving = false
    @State private var failure: String?
    @State private var typing = false
    @State private var tail = ""
    @State private var end = 0
    @State private var kept: URL?

    /// Quick Look takes a file whole, so the phone holds it whole.
    private static let largest = 64 * 1024 * 1024
    private static let tailBytes = 128 * 1024

    private var name: String { ServerPath.name(path) }
    private var dirty: Bool { if case .text(let was, _) = face { typed != was.text } else { false } }

    var body: some View {
        Group {
            switch face {
            case .waiting:
                if progress > 0 {
                    ProgressView(value: progress).progressViewStyle(.linear).frame(width: ReaderMetrics.bar).accessibilityLabel("Opening \(name)")
                } else {
                    ProgressView()
                }
            case .text: PlainText(text: $typed, editable: true, onFocus: { typing = $0 }).holdsDeskKeys(.field, while: typing)
            case .log: PlainText(text: .constant(tail), editable: false, atEnd: true)
            case .look(let url): LookView(url: url)
            case .failed(let words): FilesFailed(title: "Can’t Open \(name)", message: words) { Task { await load() } }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .navigationTitle(name)
        .tcTitle(name)
        .navigationBarBackButtonHidden(dirty)
        .toolbar {
            if dirty {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { leaving = true } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else { Button("Save") { save() }.keyboardShortcut("s").accessibilityIdentifier("server-file-save") }
                }
            } else if let shared = shared {
                ToolbarItem(placement: .primaryAction) {
                    ShareLink(item: shared, preview: SharePreview(name)) { Label("Share", icon: .squareAndArrowUp) }
                }
            }
        }
        .alert("“\(name)” changed on \(server)", isPresented: $changed) {
            Button("Cancel", role: .cancel) {}
            Button("Open Theirs") { Task { await load() } }
            Button("Replace", role: .destructive) { save(over: true) }
        } message: {
            Text("Somebody saved it after you opened it. Replace puts your text in place of theirs.")
        }
        .alert("Leave without saving?", isPresented: $leaving) {
            Button("Keep Editing", role: .cancel) {}
            Button("Discard Changes", role: .destructive) { dismiss() }
        }
        .alert(failure ?? "", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        }
        .task { await load() }
        .onDisappear { if let kept { OriginalFiles.remove(kept) } }
    }

    /// The file as he may send it on: the text as it is there, or what Quick Look shows.
    private var shared: ServerFileCopy? {
        switch face {
        case .text(let was, _): ServerFileCopy(name: name, bytes: was.bytes(was.text))
        case .look(let url): ServerFileCopy(name: name, file: url)
        case .waiting, .log, .failed: nil
        }
    }

    private func load() async {
        if case .failed = face { face = .waiting }
        let kind = ServerFileKind.of(name: name)
        do {
            if ServerFileKind.isLog(name) {
                try await follow()
            } else if ServerFileKind.looks(kind) || kind == .archive {
                try await look()
            } else {
                try await read()
            }
        } catch is CancellationError {
        } catch {
            face = .failed(ServersError.of(error)?.words ?? ((error as? OriginalFiles.Failure)?.description ?? ServersError.line(error)))
        }
    }

    /// The whole of it, as the system shows it: a picture, or the name and size of what has no view, to share on.
    private func look() async throws {
        try show(try await home.servers.whole(path, on: serverId, most: Self.largest) { progress = $0 })
    }

    private func show(_ data: Data) throws {
        if let kept { OriginalFiles.remove(kept) }
        let url = try OriginalFiles.place(for: name)
        try data.write(to: url)
        kept = url
        face = .look(url)
    }

    private func read() async throws {
        do {
            let got = try await home.servers.call(Methods.ServersFilesRead.self, .init(serverId: serverId, file: path))
            var data = Data(base64Encoded: got.data) ?? Data()
            if data.count < got.size { data = try await home.servers.whole(path, on: serverId, most: ServerFolder.largest) }
            guard let text = ServerText(data) else { return try show(data) }
            typed = text.text
            face = .text(text, version: got.version)
        } catch let error as ServersError where error.code == "too-large" {
            // of text this long its end is what he can read; the rest of the kinds are looked at whole
            if ServerFileKind.of(name: name) == .text { try await follow() } else { try await look() }
        }
    }

    /// The end of it, and what is added while he looks.
    private func follow() async throws {
        let first = try await piece(0, 1)
        end = max(0, first.size - Self.tailBytes)
        var whole = end == 0
        tail = ""
        face = .log
        while !Task.isCancelled {
            let got: ServerFilePiece
            do {
                got = try await piece(end, Methods.ServersFilesRead.pieceBytes)
            } catch where Self.passes(error) {
                try await Task.sleep(for: .seconds(2))
                continue
            }
            if got.size < end {
                // cut, or begun anew
                (end, tail, whole) = (0, "", true)
                continue
            }
            if let bytes = Data(base64Encoded: got.data), !bytes.isEmpty {
                var new = String(decoding: bytes, as: UTF8.self)
                if !whole, let line = new.firstIndex(of: "\n") { new = String(new[new.index(after: line)...]) }
                whole = true
                end += bytes.count
                // his phone keeps the newest of it
                tail = String((tail + new.replacing(/\u{1b}\[[0-9;?]*[ -\/]*[@-~]/, with: "")).suffix(4 * Self.tailBytes))
                if end < got.size { continue }
            }
            try await Task.sleep(for: .seconds(2))
        }
    }

    /// The link, or the way to the server, dropped: what is on screen stays, and it is asked again.
    private static func passes(_ error: any Error) -> Bool {
        guard let own = ServersError.of(error) else {
            switch error as? TransportError {
            case .notConnected?, .closed?: return true
            default: return false
            }
        }
        return ["service-away", "unreachable", "dropped", "timed-out"].contains(own.code)
    }

    private func piece(_ offset: Int, _ length: Int) async throws -> ServerFilePiece {
        try await home.servers.call(Methods.ServersFilesRead.self, .init(serverId: serverId, file: path, offset: offset, length: length, now: true))
    }

    /// `over`: he said his text goes in place of theirs.
    private func save(over: Bool = false) {
        guard case .text(let was, let version) = face, !saving else { return }
        saving = true
        let words = typed
        let bytes = was.bytes(words)
        Task {
            defer { saving = false }
            do {
                var base: String? = version
                if over {
                    do { base = try await home.servers.call(Methods.ServersFilesRead.self, .init(serverId: serverId, file: path, offset: 0, length: 1)).version } catch let error as ServersError where error.code == "no-file" { base = nil }
                }
                let written = try await home.servers.call(Methods.ServersFilesWrite.self, .init(serverId: serverId, file: path, data: bytes.base64EncodedString(), base: base))
                var now = was
                now.text = words
                face = .text(now, version: written.version)
            } catch let error as ServersError where error.code == "changed-since" {
                changed = true
            } catch {
                failure = ServersError.line(error)
            }
        }
    }
}

extension Methods.ServersFilesRead {
    /// `SERVERS_PIECE_BYTES`: the most one answer carries.
    static let pieceBytes = 1024 * 1024
}

/// A server's file on its way to another app, written out only when one asks.
struct ServerFileCopy: Transferable {
    let name: String
    var bytes: Data?
    var file: URL?

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .data) { copy in
            if let file = copy.file { return SentTransferredFile(file) }
            let url = try OriginalFiles.place(for: copy.name)
            try (copy.bytes ?? Data()).write(to: url)
            return SentTransferredFile(url)
        }
        .suggestedFileName { $0.name }
    }
}

/// A file's words in the code face, with none of a keyboard's help: a curly quote breaks a config file.
private struct PlainText: UIViewRepresentable {
    @Binding var text: String
    let editable: Bool
    /// Stands at its end, and stays there while more comes.
    var atEnd = false
    var onFocus: (Bool) -> Void = { _ in }

    func makeCoordinator() -> Words { Words(text: $text, onFocus: onFocus) }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        view.font = UIFontMetrics(forTextStyle: .footnote).scaledFont(for: .monospacedSystemFont(ofSize: UIFont.preferredFont(forTextStyle: .footnote, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large)).pointSize, weight: .regular))
        view.adjustsFontForContentSizeCategory = true
        view.textColor = UIColor(Ink.foreground)
        view.backgroundColor = .clear
        view.tintColor = UIColor(Tint.accent)
        view.autocorrectionType = .no
        view.autocapitalizationType = .none
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.smartInsertDeleteType = .no
        view.spellCheckingType = .no
        view.isFindInteractionEnabled = true
        view.alwaysBounceVertical = true
        view.keyboardDismissMode = .interactive
        view.textContainerInset = UIEdgeInsets(top: Layout.rowGap, left: Layout.textEdge - view.textContainer.lineFragmentPadding, bottom: Layout.textEdge, right: Layout.textEdge - view.textContainer.lineFragmentPadding)
        view.accessibilityIdentifier = "server-file-text"
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.text = $text
        view.isEditable = editable
        guard view.text != text else { return }
        let low = view.contentOffset.y >= view.contentSize.height - view.bounds.height - 2 * Layout.rowHeight
        view.text = text
        if atEnd, low { Task { view.scrollRangeToVisible(NSRange(location: (view.text as NSString).length, length: 0)) } }
    }

    final class Words: NSObject, UITextViewDelegate {
        var text: Binding<String>
        let onFocus: (Bool) -> Void
        init(text: Binding<String>, onFocus: @escaping (Bool) -> Void) {
            self.text = text
            self.onFocus = onFocus
        }
        func textViewDidChange(_ view: UITextView) { text.wrappedValue = view.text }
        func textViewDidBeginEditing(_ view: UITextView) { onFocus(true) }
        func textViewDidEndEditing(_ view: UITextView) { onFocus(false) }
    }
}

/// The system's own view of a file, in the page.
private struct LookView: UIViewControllerRepresentable {
    let url: URL

    func makeCoordinator() -> Source { Source(url: url) }

    func makeUIViewController(context: Context) -> QLPreviewController {
        let look = QLPreviewController()
        look.dataSource = context.coordinator
        return look
    }

    func updateUIViewController(_ look: QLPreviewController, context: Context) {}

    final class Source: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(url: URL) { self.url = url }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem { url as NSURL }
    }
}

/// The copies to and from a server, under way and ended: they go on in the service whatever is on screen.
struct CopiesSection: View {
    let home: EnvironmentClient
    let state: ServersState
    let serverId: String

    var body: some View {
        let copies = CopyWords.ordered(state.transfers.filter { CopyWords.touches($0, serverId) })
        let ended = copies.filter(CopyWords.over)
        if !copies.isEmpty {
            Section {
                ForEach(copies, id: \.id) { CopyLine(home: home, servers: state.servers, copy: $0) }
            } header: {
                SectionHeader("Copies") {
                    if !ended.isEmpty {
                        Button("Clear Ended") {
                            Task { for copy in ended { _ = try? await home.servers.call(Methods.ServersTransfersAct.self, .init(id: copy.id, act: .clear)) } }
                        }
                        .tcButton(.ghost, size: .small)
                    }
                }
            }
        }
    }
}

private struct CopyLine: View {
    let home: EnvironmentClient
    let servers: [ServerRow]
    let copy: ServerTransfer
    @Environment(AppModel.self) private var model
    @State private var asking = false
    @State private var failure: String?
    @ScaledMetric(relativeTo: .subheadline) private var side: CGFloat = Layout.glyphWidth

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            VStack(alignment: .leading, spacing: Layout.emptyGap) {
                Text(CopyWords.name(copy)).textStep(.title).lineLimit(1).truncationMode(.middle)
                Text(CopyWords.route(copy, servers: servers) { model.registry.client($0)?.environment.name })
                    .textStep(.meta).lineLimit(1).truncationMode(.middle)
                if CopyWords.moves(copy), let fraction = CopyWords.fraction(copy) {
                    ProgressView(value: fraction)
                        .progressViewStyle(.linear)
                        .accessibilityLabel("Copying")
                    Text(CopyWords.left(copy)).textStep(.stamp).monospacedDigit()
                } else {
                    Text(failure ?? CopyWords.line(copy))
                        .textStep(.meta, tint: failure != nil || copy.state == .failed ? Tint.destructiveText : nil)
                        .lineLimit(3)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            presses
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .tcRow()
        .confirmationDialog(CopyWords.clash(copy), isPresented: $asking, titleVisibility: .visible) {
            Button("Replace", role: .destructive) { act(.answer, .replace) }
            Button("Skip") { act(.answer, .skip) }
            Button("Keep Both") { act(.answer, .both) }
            Button("Stop the Copy") { act(.stop) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("server-copy")
    }

    @ViewBuilder private var presses: some View {
        switch copy.state {
        case .clash: Button("Answer") { asking = true }.tcButton(.secondary, size: .small)
        case .failed: Button("Retry") { act(.resume) }.tcButton(.secondary, size: .small)
        case .paused: Button("Go On") { act(.resume) }.tcButton(.secondary, size: .small)
        case .running, .queued:
            Button("Pause") { act(.pause) }.tcButton(.ghost, size: .small)
            Button("Stop") { act(.stop) }.tcButton(.ghost, size: .small)
        case .waiting, .done, .stopped, .unknown: EmptyView()
        }
    }

    private func act(_ what: Methods.ServersTransfersAct.Params.Act, _ clash: Methods.ServersTransfersAct.Params.Clash? = nil) {
        failure = nil
        Task {
            do { _ = try await home.servers.call(Methods.ServersTransfersAct.self, .init(id: copy.id, act: what, clash: clash)) } catch { failure = ServersError.line(error) }
        }
    }
}
