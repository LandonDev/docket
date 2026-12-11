import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

/// The pieces a prototype's views share (docs/IOS-DESIGN.md "Prototype: the
/// looks are the hero"): their lengths, every one of them the kit's or built
/// from it.
enum LooksLayout {
    /// Between tiles, across and down.
    static let tileGap: CGFloat = 16
    /// Between a tile's frame and its caption, and between the caption's lines.
    static let captionGap: CGFloat = 8
    static let lineGap: CGFloat = 2
    /// The stage's caption column beside the picture where the width allows (an iPad).
    static let stageColumn: CGFloat = 340
    /// The strip of small pictures on a board row: each one's height.
    static let stripHeight: CGFloat = 44
    static let stripGap: CGFloat = 6
    /// A board row's strip starts at the row's text, past its leading column.
    static let stripInset: CGFloat = Layout.glyphWidth + Layout.rowGap
}

/// A look's picture in its frame: the frame takes the picture's own shape
/// before the picture arrives (`width`/`height`), bones while it loads, a
/// muted "No picture" where the look has none or its read failed. The small
/// copy shows first, then gives way to the full picture (`LookRules.pictureStep`). The
/// bytes come from the host's memory cache (`LookPictures`); the decoded
/// image is kept here by path.
struct LookPicture: View {
    let client: EnvironmentClient
    let look: Look
    /// Limit tall pictures in a multi-column row to a landscape frame's height.
    var inGrid = false
    /// Pinch to zoom, and pan the zoomed picture (the stage).
    var zoomable = false
    @State private var image: UIImage?
    @State private var missing = false

    init(client: EnvironmentClient, look: Look, inGrid: Bool = false, zoomable: Bool = false) {
        self.client = client
        self.look = look
        self.inGrid = inGrid
        self.zoomable = zoomable
        // A picture decoded before draws in the first frame, never bones first.
        let held = LookImages.shared
        _image = State(initialValue: look.picture.flatMap { held.image(for: $0) } ?? look.thumb.flatMap { held.image(for: $0) })
    }

    var body: some View {
        let frame = RoundedRectangle.corner(Radius.field)
        Color.clear
            .aspectRatio(LookRules.previewAspect(look, inGrid: inGrid), contentMode: .fit)
            .overlay(alignment: .leading) {
                content
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .aspectRatio(LookRules.aspect(look), contentMode: .fit)
                    .clipShape(frame)
                    .hairlineBorder(frame, color: TranscriptStyle.imageOutline)
            }
            .animation(Motion.crossFade, value: image == nil)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(look.title)
            .accessibilityAddTraits(.isImage)
            .task(id: [look.thumb, look.picture]) { await load() }
    }

    private var content: some View {
        ZStack {
            if let image, zoomable {
                ZoomedPicture(image: image)
                    .transition(.opacity)
            } else if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .transition(.opacity)
            } else if missing || (look.picture == nil && look.thumb == nil) {
                Surface.card
                Text("No picture")
                    .textStep(.meta)
            } else {
                GeometryReader { proxy in Bones.block(height: proxy.size.height, label: nil) }
            }
        }
    }

    private func load() async {
        let pictures = client.lookPictures
        missing = false
        while true {
            let step = LookRules.pictureStep(thumb: look.thumb, picture: look.picture, full: true) { LookImages.shared.image(for: $0) != nil || pictures.held($0) != nil }
            if let shown = step.show, let decoded = await LookImages.shared.decode(shown, pictures: pictures) { image = decoded }
            guard let next = step.read, !Task.isCancelled else { return }
            guard await pictures.read(next) != nil else {
                // A picture that failed under a small copy already shown keeps the small one.
                if image == nil { missing = true }
                return
            }
        }
    }
}

/// A picture that pinches to zoom (`PictureZoom`'s range, one to four times) and pans once zoomed; a double tap
/// goes to twice and back. At its own size no drag is taken, so the stage's swipe to the next look passes through.
private struct ZoomedPicture: View {
    let image: UIImage
    @State private var zoom: CGFloat = 1
    @State private var pinchFrom: CGFloat?
    @State private var pan: CGSize = .zero
    @State private var panFrom: CGSize?

    var body: some View {
        Image(uiImage: image)
            .resizable()
            .scaledToFit()
            .scaleEffect(zoom)
            .offset(pan)
            .gesture(
                MagnifyGesture()
                    .onChanged { value in
                        let from = pinchFrom ?? zoom
                        if pinchFrom == nil { pinchFrom = zoom }
                        zoom = PictureZoom.zoom(from: from, magnification: value.magnification)
                    }
                    .onEnded { _ in
                        pinchFrom = nil
                        if zoom <= 1 { withAnimation(Motion.layout) { pan = .zero } }
                    }
            )
            .gesture(
                DragGesture()
                    .onChanged { value in
                        let from = panFrom ?? pan
                        if panFrom == nil { panFrom = pan }
                        pan = CGSize(width: from.width + value.translation.width, height: from.height + value.translation.height)
                    }
                    .onEnded { _ in panFrom = nil },
                including: zoom > 1 ? .all : .subviews
            )
            .onTapGesture(count: 2) {
                withAnimation(Motion.layout) {
                    zoom = zoom > 1 ? 1 : 2
                    pan = .zero
                }
            }
    }
}

/// Decoded look pictures, by path, in memory alone: a pin never reuses a path, so a path held is never stale.
@MainActor
final class LookImages {
    static let shared = LookImages()
    private let cache = NSCache<NSString, UIImage>()
    /// Decodes under way, by path: two tiles of one look wait on one decode.
    private var decoding: [String: Task<UIImage?, Never>] = [:]

    private init() {
        cache.countLimit = 80
        cache.totalCostLimit = 128 * 1024 * 1024
    }

    func image(for path: String) -> UIImage? { cache.object(forKey: path as NSString) }

    /// The image for a path whose bytes are held: read and decoded once, both off the main thread, for display.
    func decode(_ path: String, pictures: LookPictures) async -> UIImage? {
        if let hit = image(for: path) { return hit }
        if let running = decoding[path] { return await running.value }
        guard let data = pictures.held(path) else { return nil }
        let task = Task.detached(priority: .userInitiated) { () -> UIImage? in
            guard let raw = UIImage(data: data) else { return nil }
            return raw.preparingForDisplay() ?? raw
        }
        decoding[path] = task
        let decoded = await task.value
        decoding[path] = nil
        if let decoded {
            let cost = Int(decoded.size.width * decoded.size.height * decoded.scale * decoded.scale * 4)
            cache.setObject(decoded, forKey: path as NSString, cost: cost)
        }
        return decoded
    }
}
