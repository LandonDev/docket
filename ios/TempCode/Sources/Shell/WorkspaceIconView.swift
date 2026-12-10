import SwiftUI
import TempCodeClient
import TempCodeContract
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
        let icon = client.icons[workspace.id]
        let shape = RoundedRectangle.corner(Radius.tile(size))
        Group {
            if let image = icon?.dataUrl.flatMap({ IconImages.shared.image(for: "\(client.environment.id):\(workspace.id)", dataUrl: $0) }) {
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
        // The cached shell paints before the socket is up; the open socket asks again.
        .task(id: "\(workspace.id):\(client.status.transport.rawValue)") { await client.loadIcon(workspace.id) }
    }

    private var outline: Color {
        (scheme == .dark ? Color.white : Color.black).opacity(0.1)
    }
}

/// Decoded workspace icons by their workspace (`environmentId:workspaceId`), never by the whole base64 data URL: a
/// short key to bridge and hash at each paint. The entry keeps the URL it came from, so a new icon decodes again;
/// the same string compares at once. Small images, so decoding at paint is fine once each.
final class IconImages: Sendable {
    static let shared = IconImages()
    private let cache = NSCache<NSString, Entry>()
    /// Room for every icon of a large rail, so scrolling Home never decodes one again.
    static let capacity = 400

    private final class Entry {
        let dataUrl: String
        let image: UIImage

        init(dataUrl: String, image: UIImage) {
            self.dataUrl = dataUrl
            self.image = image
        }
    }

    private init() {
        cache.countLimit = Self.capacity
    }

    func image(for key: String, dataUrl: String) -> UIImage? {
        if let hit = cache.object(forKey: key as NSString), hit.dataUrl == dataUrl { return hit.image }
        guard let comma = dataUrl.firstIndex(of: ","), dataUrl.hasPrefix("data:"),
              let data = Data(base64Encoded: String(dataUrl[dataUrl.index(after: comma)...])),
              let image = UIImage(data: data)
        else { return nil }
        cache.setObject(Entry(dataUrl: dataUrl, image: image), forKey: key as NSString)
        return image
    }
}
