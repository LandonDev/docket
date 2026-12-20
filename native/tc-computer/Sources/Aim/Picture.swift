#if canImport(AppKit)
import AimKit
import ComputerProtocol
import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The capture's picture from the frozen display shots (§32.5): the extent's part of each display, its long edge
/// cut to 1,600 px, each mark drawn as a numbered outline outside its rect; and the clean crops.
enum Picture {
    static let quality = 0.85

    /// The extent drawn from the frozen shots, with the marks on it when `marks` is given.
    static func render(_ extent: PictureRule.Extent, displays: [AimDisplay], frozen: [UInt32: ImageRef], marks: [AimMark]) -> CGImage? {
        let frame = extent.frame
        let scale = displays.filter { PictureRule.overlaps($0.frame, frame) }.map(\.scale).max() ?? 1
        let size = PictureRule.size(points: frame, scale: scale)
        guard let ctx = context(size.width, size.height) else { return nil }
        let s = size.scale
        ctx.setFillColor(CGColor(gray: 0, alpha: 1))
        ctx.fill(CGRect(x: 0, y: 0, width: size.width, height: size.height))
        for d in displays where PictureRule.overlaps(d.frame, frame) {
            guard let image = frozen[d.id]?.image else { continue }
            ctx.draw(image, in: pixels(d.frame, in: frame, scale: s, height: size.height))
        }
        // each number wholly inside the picture and clear of the others (a pixel of its ring included)
        let unit = max(1, s)
        let badges = MarkBook.pictureBadges(marks.map(\.frame), in: frame, radius: (MarkBook.badgeRadius + 1) * unit / s)
        for (m, c) in zip(marks, badges) { drawMark(m, badge: c, ctx: ctx, picture: frame, scale: s, height: size.height) }
        return ctx.makeImage()
    }

    /// A clean crop at the display's full size: the crop rect cut out of the display shot holding its centre.
    static func crop(_ r: Rect, displays: [AimDisplay], frozen: [UInt32: ImageRef]) -> CGImage? {
        let centre = AimPoint(x: r.x + r.w / 2, y: r.y + r.h / 2)
        guard let d = displays.first(where: { WindowPick.contains($0.frame, centre) }), let image = frozen[d.id]?.image,
              let inside = PictureRule.intersect(r, d.frame) else { return nil }
        let k = Double(image.width) / d.frame.w
        let px = CGRect(x: (inside.x - d.frame.x) * k, y: (inside.y - d.frame.y) * k, width: inside.w * k, height: inside.h * k).integral
        return image.cropping(to: px)
    }

    /// The JPEG, created 0600: a picture of his screen is his alone (§32.5).
    static func jpeg(_ image: CGImage, to url: URL) -> Bool {
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return false }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return false }
        unlink(url.path)
        let fd = open(url.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        return (data as Data).withUnsafeBytes { raw in write(fd, raw.baseAddress, raw.count) == raw.count }
    }

    /// Each display's shot with `rects` (its own points) painted black: refused windows that appeared too late.
    static func blackout(_ frozen: [UInt32: ImageRef], _ rects: [UInt32: [Rect]], displays: [AimDisplay]) -> [UInt32: ImageRef] {
        var out = frozen
        for (id, list) in rects {
            guard let image = frozen[id]?.image, let d = displays.first(where: { $0.id == id }), let ctx = context(image.width, image.height) else { continue }
            let k = Double(image.width) / d.frame.w
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
            ctx.setFillColor(CGColor(gray: 0, alpha: 1))
            for r in list { ctx.fill(CGRect(x: r.x * k, y: Double(image.height) - (r.y + r.h) * k, width: r.w * k, height: r.h * k)) }
            if let painted = ctx.makeImage() { out[id] = ImageRef(image: painted) }
        }
        return out
    }

    private static func context(_ w: Int, _ h: Int) -> CGContext? {
        CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                  bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    }

    /// A global rect as the context's pixels: its origin is the bottom left.
    private static func pixels(_ r: Rect, in picture: Rect, scale s: Double, height: Int) -> CGRect {
        CGRect(x: (r.x - picture.x) * s, y: Double(height) - (r.y - picture.y + r.h) * s, width: r.w * s, height: r.h * s)
    }

    private static func drawMark(_ m: AimMark, badge c: AimPoint, ctx: CGContext, picture: Rect, scale s: Double, height: Int) {
        let unit = max(1, s)
        let r = pixels(m.frame, in: picture, scale: s, height: height).insetBy(dx: -3 * unit, dy: -3 * unit)
        ctx.setStrokeColor(CGColor(gray: 1, alpha: 1))
        ctx.setLineWidth(4 * unit)
        ctx.stroke(r)
        ctx.setStrokeColor(CGColor(gray: 0.1, alpha: 1))
        ctx.setLineWidth(2 * unit)
        ctx.stroke(r)
        let centre = CGPoint(x: (c.x - picture.x) * s, y: Double(height) - (c.y - picture.y) * s)
        let radius = MarkBook.badgeRadius * unit
        let badge = CGRect(x: centre.x - radius, y: centre.y - radius, width: radius * 2, height: radius * 2)
        ctx.setFillColor(CGColor(gray: 0.1, alpha: 1))
        ctx.fillEllipse(in: badge)
        ctx.setStrokeColor(CGColor(gray: 1, alpha: 1))
        ctx.setLineWidth(2 * unit)
        ctx.strokeEllipse(in: badge)
        let font = CTFontCreateUIFontForLanguage(.emphasizedSystem, 12 * unit, nil)
        let text = NSAttributedString(string: "\(m.n)", attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font as Any,
                                                                   NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 1, alpha: 1)])
        let line = CTLineCreateWithAttributedString(text)
        let bounds = CTLineGetBoundsWithOptions(line, .useOpticalBounds)
        ctx.textPosition = CGPoint(x: centre.x - bounds.width / 2 - bounds.minX, y: centre.y - bounds.height / 2 - bounds.minY)
        CTLineDraw(line, ctx)
    }
}
#endif
