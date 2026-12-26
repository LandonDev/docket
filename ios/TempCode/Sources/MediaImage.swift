import AVFoundation
import ImageIO
import PDFKit
import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

/// A picture, a clip or a PDF of a thread, in place: the picture itself, the clip's first frame under a play mark, the
/// PDF's first page. Read from the computer it is on (`EnvironmentClient.file`), decoded off the main actor at the size
/// it shows, kept in a small memory cache, drawn with the 1 px outline every image carries. A tap opens it whole. Two
/// rows of one picture share one load, and one that failed says why and tries again when its computer is back.
struct MediaImage: View {
    let client: EnvironmentClient
    let path: String?
    let name: String
    @Environment(\.openHostFile) private var openFile
    @State private var image: UIImage?
    @State private var problem: HostFileProblem?
    /// Thumbnails decode at the size they show (the width of a phone, 3× for the densest screen), never the original.
    static let displaySize = CGSize(width: 1_200, height: 960)
    /// The thumbnail's bounds in the user's field: the phone's width less the field's padding.
    static let maxHeight: CGFloat = 240

    init(client: EnvironmentClient, path: String?, name: String) {
        self.client = client
        self.path = path
        self.name = name
        _image = State(initialValue: path.flatMap { ImageCache.shared.image(for: ImageCache.key($0, on: client)) })
    }

    /// The kinds with a picture to stand in the row; any other attachment is its name.
    static func draws(_ kind: FileKind) -> Bool { [.picture, .clip, .pdf].contains(kind) }

    var body: some View {
        Button {
            if let path { openFile?(LinkedFile(path: path)) }
        } label: {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxHeight: Self.maxHeight)
                    .overlay {
                        if path.map({ FileKind(path: $0) }) == .clip { PlayMark() }
                    }
                    .clipShape(.rowCorner)
                    .hairlineBorder(RoundedRectangle.rowCorner, color: TranscriptStyle.imageOutline)
                    .accessibilityLabel(name)
            } else if problem != nil || path == nil {
                VStack(alignment: .leading, spacing: 2) {
                    Label(name, icon: .photo)
                        .labelStyle(.tcGlyph(.small))
                        .lineLimit(1)
                    if let problem { Text(problem.words).textStep(.meta) }
                }
                .font(.footnote)
                .foregroundStyle(Ink.muted)
                .frame(minHeight: Layout.rowHeight, alignment: .leading)
                .contentShape(Rectangle())
            } else {
                // The picture on its way: one bone block of its room.
                Bones.block(height: 120)
                    .frame(maxWidth: 200)
            }
        }
        .buttonStyle(.pressableStatic)
        .disabled(openFile == nil || path == nil)
        .contextMenu {
            if let image { Button("Copy Image", icon: .docOnDoc) { UIPasteboard.general.image = image } }
        }
        // Keyed on the link too: a load that failed while the computer was away runs again once it is back.
        .task(id: Attempt(path: path, open: client.status.transport == .open)) { await load() }
    }

    private struct Attempt: Hashable {
        let path: String?
        let open: Bool
    }

    private func load() async {
        guard let path, image == nil else { return }
        do throws(HostFileProblem) {
            image = try await MediaLoads.load(path, client: client)
            problem = nil
        } catch {
            if !Task.isCancelled { problem = error }
        }
    }

    /// The picture with its longest side at most `longest` pixels, decoded now and off the main actor, so its first draw never decodes on main.
    /// The downloaded bytes go when this returns.
    @concurrent nonisolated static func decode(_ data: Data, longest: CGFloat) async -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: longest,
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: cgImage)
    }

    /// A PDF's first page on white paper, drawn off the main actor.
    @concurrent nonisolated static func firstPage(_ data: Data, longest: CGFloat) async -> UIImage? {
        guard let page = PDFDocument(data: data)?.page(at: 0) else { return nil }
        let bounds = page.bounds(for: .cropBox)
        guard bounds.width > 0, bounds.height > 0 else { return nil }
        let scale = longest / max(bounds.width, bounds.height)
        return page.thumbnail(of: CGSize(width: bounds.width * scale, height: bounds.height * scale), for: .cropBox)
    }
}

/// The mark that says a still picture plays: white on a dark disc, so it reads over any frame.
struct PlayMark: View {
    var body: some View {
        Glyph(.playFill, size: .large)
            .foregroundStyle(.white)
            // The triangle's weight sits left of its box: a point brings it to the middle.
            .offset(x: 1)
            .frame(width: Layout.hitTarget, height: Layout.hitTarget)
            .background(.black.opacity(0.5), in: .circle)
            .accessibilityHidden(true)
    }
}

/// Loads in flight by file: a second row of the same picture, or a row scrolled away and back, waits on the first.
@MainActor
private enum MediaLoads {
    private static var running: [String: Task<Result<UIImage, HostFileProblem>, Never>] = [:]
    /// The most read for a picture in a row; a larger file is opened, not drawn in place.
    private static let limit = 40 * 1024 * 1024

    static func load(_ path: String, client: EnvironmentClient) async throws(HostFileProblem) -> UIImage {
        let key = ImageCache.key(path, on: client)
        if let hit = ImageCache.shared.image(for: key) { return hit }
        if let task = running[key] { return try await task.value.get() }
        let task = Task { () -> Result<UIImage, HostFileProblem> in
            do throws(HostFileProblem) { return .success(try await fetch(path, client: client)) } catch { return .failure(error) }
        }
        running[key] = task
        let result = await task.value
        running[key] = nil
        if case .success(let image) = result { ImageCache.shared.store(image, for: key) }
        return try result.get()
    }

    private static func fetch(_ path: String, client: EnvironmentClient) async throws(HostFileProblem) -> UIImage {
        let longest = max(MediaImage.displaySize.width, MediaImage.displaySize.height)
        let name = FileKind.name(of: path)
        let unreadable = HostFileProblem.said("Open it to see it")
        switch FileKind(path: path) {
        case .clip:
            guard let type = MeetingRecording.type(of: name) else { throw unreadable }
            let head = try await client.filePart(path, offset: 0, length: 1)
            let loader = RecordingLoader.file(path, type: type, size: Int(head.size), client: client)
            defer { loader.cancelAll() }
            let frames = AVAssetImageGenerator(asset: loader.asset)
            frames.appliesPreferredTrackTransform = true
            frames.maximumSize = CGSize(width: longest, height: longest)
            guard let frame = try? await frames.image(at: .zero).image else { throw unreadable }
            return UIImage(cgImage: frame)
        case .pdf:
            let data = try await client.file(path, limit: limit)
            guard let page = await MediaImage.firstPage(data, longest: longest) else { throw unreadable }
            return page
        default:
            let data = try await client.file(path, limit: limit)
            guard let picture = await MediaImage.decode(data, longest: longest) else { throw unreadable }
            return picture
        }
    }
}

final class ImageCache: Sendable {
    static let shared = ImageCache()
    private let cache = NSCache<NSString, UIImage>()

    private init() {
        cache.countLimit = 60
        // Decoded bitmaps are large: cap the cache by cost, not count alone.
        cache.totalCostLimit = 64 * 1024 * 1024
    }

    /// The same path on two computers is two files.
    static func key(_ path: String, on client: EnvironmentClient) -> String { "\(client.environment.id):\(path)" }

    func image(for key: String) -> UIImage? { cache.object(forKey: key as NSString) }
    func store(_ image: UIImage, for key: String) {
        let cost = Int(image.size.width * image.size.height * image.scale * image.scale * 4)
        cache.setObject(image, forKey: key as NSString, cost: cost)
    }
}
