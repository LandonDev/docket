import SwiftUI
import TempCodeClient
import TempCodeContract
import ImageIO
import UIKit

/// A workspace's mark as the desktop's `ProjectLogoIcon` resolves it: the
/// repo's own icon or the GitHub avatar (`workspace.icon`, cached on disk)
/// inside a continuous corner with a one-pixel outline, else the git host's
/// mark, else a folder. The outline is pure black in light and pure white in
/// dark at 10 %, so it reads as the image's edge and never as a tint.
struct WorkspaceIconView: View {
    let client: EnvironmentClient
    let workspace: WorkspaceMeta
    var size: CGFloat = 20
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let icon = client.iconSlot(workspace.id).icon
        let shape = RoundedRectangle.corner(Radius.tile(size))
        Group {
            if let image = icon?.dataUrl.flatMap({ IconImages.shared.slot(for: "\(client.environment.id):\(workspace.id)", dataUrl: $0).image }) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .frame(width: size, height: size)
                    .clipShape(shape)
                    .hairlineBorder(shape, color: outline)
            } else if let host = icon?.host.flatMap(GitHost.init(rawValue:)) {
                HostMark(host: host)
                    .frame(width: size * 0.9, height: size * 0.9)
                    .frame(width: size, height: size)
                    .foregroundStyle(.secondary)
            } else {
                Glyph(.folder)
                    .foregroundStyle(.secondary)
                    .frame(width: size, height: size)
            }
        }
        .accessibilityHidden(true)
        // Asked once a launch: a row scrolled in after that starts nothing. The cached shell paints before the
        // socket is up, so the open socket asks again.
        .onAppear { ask() }
        .onChange(of: client.status.transport) { ask() }
    }

    private func ask() {
        guard !client.iconAsked(workspace.id) else { return }
        let client = client, id = workspace.id
        Task { await client.loadIcon(id) }
    }

    private var outline: Color {
        (scheme == .dark ? Color.white : Color.black).opacity(0.1)
    }
}

/// Decoded workspace icons by their workspace (`environmentId:workspaceId`), never by the whole base64 data URL: a
/// short key to bridge and hash at each paint. Each is a slot its row observes: a hit draws at once, a miss decodes
/// and downsamples off the main thread (`Thumbnail`) and lands in its slot alone. The slot keeps the URL it came
/// from, so a new icon decodes again; the same string compares at once.
final class IconImages {
    static let shared = IconImages()
    private let cache = NSCache<NSString, Slot>()
    /// Room for every icon of a large rail, so scrolling Home never decodes one again.
    static let capacity = 400
    /// The longest side an icon is decoded to, in pixels: a 32 pt tile at 3x.
    static let maxPixel = 96

    @Observable final class Slot {
        let dataUrl: String
        private(set) var image: UIImage?

        init(dataUrl: String) {
            self.dataUrl = dataUrl
            let side = IconImages.maxPixel
            Task { [weak self] in
                let decoded = await Task.detached(priority: .userInitiated) { Thumbnail.make(dataUrl: dataUrl, maxPixel: side) }.value
                guard let self, let decoded else { return }
                Motion.withoutAnimation { self.image = UIImage(cgImage: decoded.image) }
            }
        }
    }

    private init() {
        cache.countLimit = Self.capacity
    }

    func slot(for key: String, dataUrl: String) -> Slot {
        if let hit = cache.object(forKey: key as NSString), hit.dataUrl == dataUrl { return hit }
        let made = Slot(dataUrl: dataUrl)
        cache.setObject(made, forKey: key as NSString)
        return made
    }
}

/// An image decoded and downsampled by ImageIO, off the main actor: only the pixels a small tile draws, decoded
/// once here and never again at paint.
nonisolated enum Thumbnail {
    /// A decoded image, handed from the decoding task to the main actor.
    struct Decoded: @unchecked Sendable {
        let image: CGImage
    }

    static func make(dataUrl: String, maxPixel: Int) -> Decoded? {
        guard dataUrl.hasPrefix("data:"), let comma = dataUrl.firstIndex(of: ","),
              let data = Data(base64Encoded: String(dataUrl[dataUrl.index(after: comma)...]))
        else { return nil }
        return make(data: data, maxPixel: maxPixel)
    }

    static func make(data: Data, maxPixel: Int) -> Decoded? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceThumbnailMaxPixelSize: maxPixel,
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map(Decoded.init)
    }
}
