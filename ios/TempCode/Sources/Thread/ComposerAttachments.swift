import PhotosUI
import SwiftUI
import TempCodeClient
import TempCodeContract
import UniformTypeIdentifiers

// The photos and files of the next turn. Each one goes up to the thread's
// host the moment it is picked (EnvironmentClient.upload: begin, one chunk
// at a time, commit) and shows above the field as a 56 pt tile (a picture's
// thumbnail, any other file's glyph and name) with a 2 pt bar along its foot while
// it travels. Removing a chip cancels its upload; a failed one keeps its
// chip with the bar in the destructive tint and Retry in its menu, and the
// send waits until it is retried or removed.

/// One photo or file on its way to the host: the bytes, what the tile
/// shows, how far the upload is, and what the host answered.
@Observable
final class ComposerUpload: Identifiable {
    /// Where the bytes come from: the photo library, a picture pasted into the field, the camera, or a file picked in Files.
    enum Source {
        case photo(PhotosPickerItem)
        case pasted(NSItemProvider, UTType)
        case shot(Data)
        case file(URL)
    }

    let id = UUID()
    let source: Source
    /// `photo-<n>.<ext>` for a photo, the extension from the item's content type; a file's own name.
    let name: String
    let mime: String?
    private(set) var thumbnail: UIImage?
    private(set) var sent = 0
    private(set) var total = 0
    /// Why the upload stopped, until Retry.
    private(set) var failed: String?
    /// The file on the host, what the turn names.
    private(set) var committed: Attachment?
    private var data: Data?
    private var task: Task<Void, Never>?

    /// Thumbnails are decoded at this many points, three pixels each.
    static let thumbnailPoints: CGFloat = 56

    init(item: PhotosPickerItem, number: Int) {
        source = .photo(item)
        let type = item.supportedContentTypes.first
        let ext = type?.preferredFilenameExtension ?? "jpeg"
        name = "photo-\(number).\(ext)"
        mime = type?.preferredMIMEType ?? "image/\(ext)"
    }

    /// A photo just taken.
    init(shot: Data, number: Int) {
        source = .shot(shot)
        name = "photo-\(number).jpeg"
        mime = "image/jpeg"
    }

    /// A picture pasted into the field, as it was copied; nil for one that is no picture.
    init?(pasted provider: NSItemProvider, number: Int) {
        let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }.filter { $0.conforms(to: .image) }
        // The kinds a model reads come first: a copied screenshot offers several.
        guard let type = [UTType.png, .jpeg, .webP, .gif].first(where: types.contains) ?? types.first else { return nil }
        source = .pasted(provider, type)
        let ext = type.preferredFilenameExtension ?? "png"
        name = "photo-\(number).\(ext)"
        mime = type.preferredMIMEType ?? "image/\(ext)"
    }

    /// A file from Files. A sound goes with its audio mime: the host stamps it `audio`, and a model that takes no
    /// audio still gets the file.
    init(file url: URL) {
        source = .file(url)
        name = url.lastPathComponent
        mime = AttachmentUpload.audioMime(name) ?? UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
    }

    /// The file's name; nil for a photo.
    var fileName: String? {
        if case .file = source { name } else { nil }
    }

    /// Whether the chip can show the thing itself.
    private var isPicture: Bool { fileName.map { FileKind(path: $0) == .picture } ?? true }

    /// Still reading or uploading: neither on the host nor failed.
    var inFlight: Bool { committed == nil && failed == nil }

    /// Bytes sent of the whole, 0…1.
    var fraction: Double { total > 0 ? min(1, Double(sent) / Double(total)) : 0 }

    /// Read the photo (once) and send it; a second call retries after a failure.
    func start(_ client: EnvironmentClient, sessionId: String) {
        task?.cancel()
        failed = nil
        sent = 0
        task = Task { await run(client, sessionId: sessionId) }
    }

    func cancel() {
        task?.cancel()
        task = nil
    }

    private func run(_ client: EnvironmentClient, sessionId: String) async {
        do {
            if data == nil {
                let loaded = try await read()
                data = loaded
                total = loaded.count
                if isPicture {
                    let side = Self.thumbnailPoints * 3
                    thumbnail = await UIImage(data: loaded)?.byPreparingThumbnail(ofSize: CGSize(width: side, height: side))
                }
            }
            guard let data else { return }
            committed = try await client.upload(sessionId, name: name, mime: mime, data: data) { sent, total in
                self.sent = sent
                self.total = total
            }
        } catch {
            // A cancelled upload is a removed chip: nothing to say.
            guard !Task.isCancelled else { return }
            failed = (error as? ReadError)?.message ?? ActionError.wrap(error).message
        }
    }

    /// The bytes: the library's, or the file's under the access Files granted, read off the main thread.
    private func read() async throws -> Data {
        switch source {
        case .photo(let item):
            guard let loaded = try await item.loadTransferable(type: Data.self) else { throw ReadError.photo }
            return loaded
        case .shot(let data): return data
        case .pasted(let provider, let type):
            return try await withCheckedThrowingContinuation { answer in
                _ = provider.loadDataRepresentation(for: type) { data, _ in
                    answer.resume(with: data.map(Result.success) ?? .failure(ReadError.photo))
                }
            }
        case .file(let url):
            let loaded = await Task.detached {
                let granted = url.startAccessingSecurityScopedResource()
                defer { if granted { url.stopAccessingSecurityScopedResource() } }
                return try? Data(contentsOf: url, options: .mappedIfSafe)
            }.value
            guard let loaded else { throw ReadError.file }
            return loaded
        }
    }

    private enum ReadError: Error {
        case photo, file

        var message: String { self == .photo ? "Couldn't read the photo" : "Couldn't read the file" }
    }
}

/// The row of chips above the field: a horizontal scroll of 56 pt tiles at
/// the row radius with a hairline, the upload bar along each one's foot,
/// and a remove control at the top trailing corner.
struct AttachmentStrip: View {
    let uploads: [ComposerUpload]
    let onRemove: (ComposerUpload) -> Void
    let onRetry: (ComposerUpload) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let failing = uploads.filter { $0.failed != nil }
        let failed = failing.count
        VStack(alignment: .leading, spacing: TranscriptMetrics.wordGap) {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(Array(uploads.enumerated()), id: \.element.id) { index, upload in
                        AttachmentChip(thumbnail: upload.thumbnail, fileName: upload.fileName, bar: upload.committed == nil ? upload.fraction : nil, sent: upload.sent, failed: upload.failed, position: index + 1, count: uploads.count, onRemove: { onRemove(upload) }, onRetry: { onRetry(upload) })
                            .transition(Motion.appear(reduced: reduceMotion))
                    }
                }
            }
            .scrollIndicators(.hidden)
            // A failed upload says so in words; a tap on its chip tries again.
            if failed > 0 {
                Text(AttachmentWords.failedLine(count: failed, photos: failing.allSatisfy { $0.fileName == nil }, why: failing.first?.failed))
                    .transcriptType(TranscriptType.detail)
                    .foregroundStyle(Tint.destructiveText)
                    .transition(.opacity)
            }
        }
        .animation(Motion.crossFade, value: uploads.map(\.id))
        .animation(Motion.crossFade, value: failed)
    }
}

/// A draft's photos, waiting in memory for the thread their first send
/// makes: the same chips, with no bar until they travel.
struct DraftPhotoStrip: View {
    let photos: [DraftPhoto]
    let onRemove: (Int) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(Array(photos.enumerated()), id: \.offset) { index, photo in
                    DraftPhotoChip(photo: photo, position: index + 1, count: photos.count, onRemove: { onRemove(index) })
                        .transition(Motion.appear(reduced: reduceMotion))
                }
            }
        }
        .scrollIndicators(.hidden)
    }
}

/// One draft photo: its thumbnail decoded once, off the main thread, and kept, so a key in the draft or a
/// photo added beside it never decodes the picture again in a body.
private struct DraftPhotoChip: View {
    let photo: DraftPhoto
    let position: Int
    let count: Int
    let onRemove: () -> Void
    @State private var thumbnail: UIImage?

    /// The photo, told apart without comparing its bytes.
    private var key: String { "\(photo.name)|\(photo.data.count)" }

    var body: some View {
        AttachmentChip(thumbnail: thumbnail, bar: nil, sent: 0, failed: nil, position: position, count: count, onRemove: onRemove, onRetry: {})
            .task(id: key) {
                let side = ComposerUpload.thumbnailPoints * 3
                thumbnail = await UIImage(data: photo.data)?.byPreparingThumbnail(ofSize: CGSize(width: side, height: side))
            }
    }
}

/// One photo or file: the thumbnail (`muted` until it is decoded) or the
/// file's glyph over its name, the bar in
/// `primary` while it travels and in the destructive tint once it failed
/// (`bar` nil: none), the remove control with a 44 pt touch, and Retry on a
/// tap of a failed one (its context menu too).
private struct AttachmentChip: View {
    let thumbnail: UIImage?
    /// A file's name, drawn under its glyph; nil for a photo.
    var fileName: String?
    /// The upload's fraction while it travels; nil once the host has it, or before it goes.
    let bar: Double?
    let sent: Int
    let failed: String?
    let position: Int
    let count: Int
    let onRemove: () -> Void
    let onRetry: () -> Void

    private var size: CGFloat { ComposerUpload.thumbnailPoints }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Group {
                if let image = thumbnail {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                } else if let fileName {
                    VStack(spacing: TranscriptMetrics.wordGap) {
                        TranscriptGlyph(FilesGlyph.of(ServerFileKind.of(name: fileName)))
                        Text(fileName)
                            .transcriptType(TranscriptType.detail)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    .foregroundStyle(Ink.muted)
                    .padding(.horizontal, TranscriptMetrics.wordGap)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Surface.muted)
                } else {
                    Surface.muted
                }
            }
            .frame(width: size, height: size)
            .overlay(alignment: .bottomLeading) {
                if let bar {
                    Rectangle()
                        .fill(failed == nil ? Tint.primary : Tint.destructive)
                        .frame(width: failed == nil ? size * bar : size, height: 2)
                        .animation(Motion.numeric, value: sent)
                }
            }
            .clipShape(RoundedRectangle.rowCorner)
            // The tile's outline, so a light photo still has an edge.
            .hairlineBorder(RoundedRectangle.rowCorner, color: TranscriptStyle.imageOutline)
            .onTapGesture { if failed != nil { onRetry() } }
            Button(action: onRemove) {
                Glyph(.xmarkCircleFill)
                    .foregroundStyle(Ink.foreground)
                    .padding(2)
                    .background(Surface.popover, in: Circle())
                    .padding(4)
                    // The glyph sits in the corner; its touch is the corner's 44 pt square.
                    .frame(minWidth: Layout.rowHeight, minHeight: Layout.rowHeight, alignment: .topTrailing)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityLabel(fileName.map { "Remove \($0)" } ?? "Remove photo \(position)")
        }
        .contextMenu {
            if failed != nil {
                Button("Retry", icon: .arrowClockwise, action: onRetry)
            }
            Button("Remove", icon: .xmark, role: .destructive, action: onRemove)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }

    private var label: String {
        let base = fileName.map { "\($0), \(position) of \(count)" } ?? "Photo \(position) of \(count)"
        if let failed { return "\(base), failed: \(failed). Double-tap to retry" }
        guard let bar else { return base }
        return "\(base), uploading \(Int((bar * 100).rounded()))%"
    }
}
