import ImageIO
import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

/// An image attachment: `fs.media` names its `/asset/file` URL and the key
/// fetches it. Decoded off the main actor at the size it shows, kept in a
/// small memory cache, drawn with the 1 px outline every image carries, and
/// copied from the context menu. Two rows of one picture share one load, and
/// one that failed tries again when the link comes back. Nothing animates
/// when the cached image paints.
struct MediaImage: View {
    let client: EnvironmentClient
    let path: String?
    let name: String
    @State private var image: UIImage?
    @State private var failed = false
    /// Thumbnails decode at the size they show (the width of a phone, 3× for the densest screen), never the original.
    static let displaySize = CGSize(width: 1_200, height: 960)
    /// The thumbnail's bounds in the user's field: the phone's width less the field's padding.
    static let maxHeight: CGFloat = 240

    init(client: EnvironmentClient, path: String?, name: String) {
        self.client = client
        self.path = path
        self.name = name
        _image = State(initialValue: path.flatMap { ImageCache.shared.image(for: $0) })
    }

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxHeight: Self.maxHeight)
                    .clipShape(.rowCorner)
                    .hairlineBorder(RoundedRectangle.rowCorner, color: TranscriptStyle.imageOutline)
                    .contextMenu {
                        Button("Copy Image", icon: .docOnDoc) { UIPasteboard.general.image = image }
                    }
                    .accessibilityLabel(name)
            } else if failed || path == nil {
                Label(name, icon: .photo)
                    .labelStyle(.tcGlyph(.small))
                    .font(.footnote)
                    .foregroundStyle(Ink.muted)
                    .lineLimit(1)
            } else {
                // The picture on its way: one bone block of its room.
                Bones.block(height: 120)
                    .frame(maxWidth: 200)
            }
        }
        // Keyed on the link too: a load that failed while the socket was down runs again once it is open.
        .task(id: Attempt(path: path, open: client.status.transport == .open)) { await load() }
    }

    private struct Attempt: Hashable {
        let path: String?
        let open: Bool
    }

    /// The host an `fs.media` URL names: today the URL's own host. The media
    /// host thread's seam: it reads the `&host=` the host stamps on the URL
    /// and the `/asset/<host>/` prefix, so a box thread's image streams from
    /// the box.
    static func hostOf(_ url: URL) -> String? {
        url.host
    }

    private func load() async {
        guard let path else { return }
        if let cached = ImageCache.shared.image(for: path) {
            image = cached
            failed = false
            return
        }
        if let loaded = await MediaLoads.load(path, client: client) {
            image = loaded
            failed = false
        } else {
            failed = true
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
}

/// Loads in flight by path: a second row of the same picture, or a row scrolled away and back, waits on the first.
private enum MediaLoads {
    private static var running: [String: Task<UIImage?, Never>] = [:]

    static func load(_ path: String, client: EnvironmentClient) async -> UIImage? {
        if let task = running[path] { return await task.value }
        let task = Task { await fetch(path, client: client) }
        running[path] = task
        let image = await task.value
        running[path] = nil
        return image
    }

    private static func fetch(_ path: String, client: EnvironmentClient) async -> UIImage? {
        guard let media = try? await client.request(Methods.FsMedia.self, .init(path: path)),
              let url = URL(string: media.url),
              let request = client.assetRequest(host: MediaImage.hostOf(url) ?? "", path: String(url.path.dropFirst())),
              let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let decoded = await MediaImage.decode(data, longest: max(MediaImage.displaySize.width, MediaImage.displaySize.height))
        else { return nil }
        ImageCache.shared.store(decoded, for: path)
        return decoded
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

    func image(for key: String) -> UIImage? { cache.object(forKey: key as NSString) }
    func store(_ image: UIImage, for key: String) {
        let cost = Int(image.size.width * image.size.height * image.scale * image.scale * 4)
        cache.setObject(image, forKey: key as NSString, cost: cost)
    }
}
