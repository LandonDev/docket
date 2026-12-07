import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

/// A prototype's looks on a master's board row (the desktop's LookStrip):
/// up to four small pictures in a row under its line, each at its own shape
/// and one height, the small copies the board's digest names. A picture on
/// its way is a bone block; one that cannot be read is an empty frame.
struct LookStrip: View {
    let client: EnvironmentClient
    let thumbs: [BoardDigest.Looks.Thumb]
    @ScaledMetric(relativeTo: .subheadline) private var height = LooksLayout.stripHeight

    var body: some View {
        HStack(spacing: LooksLayout.stripGap) {
            ForEach(thumbs, id: \.id) { thumb in
                LookThumb(client: client, path: thumb.thumb, height: height)
                    .accessibilityLabel(thumb.title)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("look-strip")
    }
}

/// One small picture at a fixed height, its width from its own shape once read (16:10 before).
private struct LookThumb: View {
    let client: EnvironmentClient
    let path: String?
    let height: CGFloat
    @State private var image: UIImage?
    @State private var missing = false

    var body: some View {
        let frame = RoundedRectangle.corner(Radius.row)
        let aspect = image.map { $0.size.width / max(1, $0.size.height) } ?? 1.6
        Group {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .clipShape(frame)
                    .hairlineBorder(frame, color: TranscriptStyle.imageOutline)
            } else if missing || path == nil {
                frame.fill(Surface.card)
                    .hairlineBorder(frame, color: TranscriptStyle.imageOutline)
            } else {
                Bones.block(height: height, label: nil)
            }
        }
        .frame(width: height * aspect, height: height)
        .accessibilityAddTraits(.isImage)
        .task(id: path) {
            guard let path else { return }
            if let held = LookImages.shared.image(for: path) {
                image = held
                return
            }
            guard await client.lookPictures.read(path) != nil, let decoded = await LookImages.shared.decode(path, pictures: client.lookPictures) else {
                missing = true
                return
            }
            image = decoded
        }
    }
}
