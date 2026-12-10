import UIKit

/// The system font's weights and one template glyph, loaded off the main thread at launch, so the first rows to
/// mount do not pay for the font tables and the asset catalog's first read (T3 Code's `RenderWarmup`, which took its
/// first row mount from 28.6 to 22.6 ms). Nothing is kept: the system's own caches hold what this loads.
nonisolated enum RenderWarmup {
    private static let weights: [UIFont.Weight] = [.regular, .medium, .semibold]
    private static let sample = "Docket 0123456789"

    static func start() {
        DispatchQueue.global(qos: .userInitiated).async {
            let size = UIFont.preferredFont(forTextStyle: .body).pointSize
            for weight in Self.weights {
                let font = UIFont.systemFont(ofSize: size, weight: weight)
                _ = (Self.sample as NSString).boundingRect(with: .zero, options: .usesLineFragmentOrigin, attributes: [.font: font], context: nil)
            }
            guard let glyph = UIImage(named: Icon.circle.assetName)?.withRenderingMode(.alwaysTemplate) else { return }
            _ = UIGraphicsImageRenderer(size: glyph.size).image { _ in glyph.draw(at: .zero) }
        }
    }
}
