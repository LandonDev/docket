import Foundation

/// A picture's pinch to zoom (Work/Items/MediaItemView.swift): it reads its own viewport, never the screen, so a
/// picture in a window, beside a list or beside its companion fills the room it has. At 1 the picture is the
/// viewport's width, at most four times it; a pinch keeps the point under the fingers where it was and the scroll
/// never runs past the picture. Pure: the view hands its viewport, its scroll offset and the pinch.
public enum PictureZoom {
    /// The least and the most: the viewport's width, and four times it.
    public static let range: ClosedRange<CGFloat> = 1...4

    public static func clamp(_ zoom: CGFloat) -> CGFloat {
        guard zoom.isFinite else { return range.lowerBound }
        return min(range.upperBound, max(range.lowerBound, zoom))
    }

    /// The picture's drawn width at `zoom` in a viewport `viewport` wide.
    public static func width(viewport: CGFloat, zoom: CGFloat) -> CGFloat {
        max(0, viewport) * clamp(zoom)
    }

    /// A pinch: the zoom it started from times its magnification, clamped. A second pinch goes on from the first.
    public static func zoom(from start: CGFloat, magnification: CGFloat) -> CGFloat {
        clamp(clamp(start) * magnification)
    }

    /// The scroll offset after the zoom moves from `old` to `new`: the picture's point under `anchor` (in the
    /// viewport's space) stays under it, and the offset stays inside the picture drawn `content` big.
    public static func offset(_ offset: CGPoint, anchor: CGPoint, from old: CGFloat, to new: CGFloat, content: CGSize, viewport: CGSize) -> CGPoint {
        let old = clamp(old), new = clamp(new)
        let scale = new / old
        let x = (offset.x + anchor.x) * scale - anchor.x
        let y = (offset.y + anchor.y) * scale - anchor.y
        return clamped(CGPoint(x: x, y: y), content: content, viewport: viewport)
    }

    /// An offset kept inside the picture: never before its start, never past its end, 0 on an axis it fits.
    public static func clamped(_ offset: CGPoint, content: CGSize, viewport: CGSize) -> CGPoint {
        let maxX = max(0, content.width - viewport.width)
        let maxY = max(0, content.height - viewport.height)
        return CGPoint(x: min(maxX, max(0, offset.x)), y: min(maxY, max(0, offset.y)))
    }
}
