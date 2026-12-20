import ComputerProtocol
import Foundation

/// A display as the picture rule reads it.
public struct AimDisplay: Hashable, Sendable {
    public var id: UInt32
    /// global points
    public var frame: Rect
    /// pixels per point
    public var scale: Double

    public init(id: UInt32, frame: Rect, scale: Double) {
        self.id = id
        self.frame = frame
        self.scale = scale
    }
}

/// What a capture's picture shows and how big it is (§32.5).
public enum PictureRule {
    public static let longEdge = 1600.0
    public static let mostCrops = 6
    /// a mark smaller than this share of the picture also gets a clean crop
    public static let cropShare = 0.25
    /// a crop's margin around its mark, points
    public static let cropMargin = 8.0

    public enum Extent: Equatable, Sendable {
        case window(AimWindow)
        /// the displays the marks touch, as one picture
        case display([AimDisplay], frame: Rect)

        public var frame: Rect {
            switch self {
            case .window(let w): w.frame
            case .display(_, let frame): frame
            }
        }

        public var of: String {
            switch self {
            case .window: "window"
            case .display: "display"
            }
        }
    }

    /// Around marks in several windows: room for each mark's number and enough of what is near it to read it.
    public static let displayMargin = 48.0

    /// All marks in one window: that window. Marks in several windows, or an area across windows: what the marks
    /// cover and `displayMargin` round it, held inside the displays they touch, never those displays whole: he sees
    /// the marks on the sheet, not the rest of his screens. Nil with no mark (the caller takes the window under the
    /// pointer whole).
    public static func extent(of marks: [AimMark], displays: [AimDisplay]) -> Extent? {
        guard let first = marks.first else { return nil }
        if let w = first.window, marks.allSatisfy({ $0.window?.id == w.id }) { return .window(w) }
        let touched = displays.filter { d in marks.contains { overlaps(d.frame, $0.frame) } }
        let chosen = touched.isEmpty ? Array(displays.prefix(1)) : touched
        guard let screens = union(chosen.map(\.frame)), let covered = union(marks.map(\.frame)) else { return nil }
        let grown = Rect(x: covered.x - displayMargin, y: covered.y - displayMargin, w: covered.w + 2 * displayMargin, h: covered.h + 2 * displayMargin)
        return .display(chosen, frame: intersect(grown, screens) ?? screens)
    }

    static func union(_ rects: [Rect]) -> Rect? {
        rects.reduce(nil) { (acc: Rect?, r) in acc.map { join($0, r) } ?? r }
    }

    /// The picture's pixel size: native scale, its long edge cut to `longEdge`, never upscaled.
    public static func size(points: Rect, scale: Double) -> (width: Int, height: Int, scale: Double) {
        let native = max(points.w, points.h) * scale
        let k = native > 0 ? min(1, longEdge / native) : 1
        let s = scale * k
        return (max(1, Int((points.w * s).rounded(.down))), max(1, Int((points.h * s).rounded(.down))), s)
    }

    /// A mark's rect as fractions of the picture, held inside it.
    public static func fraction(_ r: Rect, of picture: Rect) -> Rect {
        guard picture.w > 0, picture.h > 0 else { return Rect(x: 0, y: 0, w: 0, h: 0) }
        let x0 = clamp((r.x - picture.x) / picture.w), y0 = clamp((r.y - picture.y) / picture.h)
        let x1 = clamp((r.x + r.w - picture.x) / picture.w), y1 = clamp((r.y + r.h - picture.y) / picture.h)
        return Rect(x: round4(x0), y: round4(y0), w: round4(x1 - x0), h: round4(y1 - y0))
    }

    /// The marks that get a clean crop, in mark order: under a quarter of the picture, at most six. Each crop is
    /// the mark and its margin, held inside the picture.
    public static func crops(_ marks: [AimMark], picture: Rect) -> [(n: Int, rect: Rect)] {
        let area = picture.w * picture.h
        guard area > 0 else { return [] }
        return marks
            .filter { $0.frame.w * $0.frame.h < cropShare * area && $0.frame.w > 0 && $0.frame.h > 0 }
            .prefix(mostCrops)
            .compactMap { m in
                let grown = Rect(x: m.frame.x - cropMargin, y: m.frame.y - cropMargin, w: m.frame.w + 2 * cropMargin, h: m.frame.h + 2 * cropMargin)
                return intersect(grown, picture).map { (m.n, $0) }
            }
    }

    public static func overlaps(_ a: Rect, _ b: Rect) -> Bool { intersect(a, b) != nil }

    public static func intersect(_ a: Rect, _ b: Rect) -> Rect? {
        let x0 = max(a.x, b.x), y0 = max(a.y, b.y)
        let x1 = min(a.x + a.w, b.x + b.w), y1 = min(a.y + a.h, b.y + b.h)
        guard x1 > x0, y1 > y0 else { return nil }
        return Rect(x: x0, y: y0, w: x1 - x0, h: y1 - y0)
    }

    public static func join(_ a: Rect, _ b: Rect) -> Rect {
        let x0 = min(a.x, b.x), y0 = min(a.y, b.y)
        return Rect(x: x0, y: y0, w: max(a.x + a.w, b.x + b.w) - x0, h: max(a.y + a.h, b.y + b.h) - y0)
    }

    /// The window a rect lies wholly in, front to back; nil when it crosses windows or lies in none.
    public static func window(holding r: Rect, in windows: [AimWindow], skipping pids: Set<Int32>) -> AimWindow? {
        let centre = AimPoint(x: r.x + r.w / 2, y: r.y + r.h / 2)
        guard let w = WindowPick.under(centre, in: windows, skipping: pids) else { return nil }
        let inside = r.x >= w.frame.x && r.y >= w.frame.y && r.x + r.w <= w.frame.x + w.frame.w && r.y + r.h <= w.frame.y + w.frame.h
        guard inside else { return nil }
        // a window in front that covers part of the rect makes it an area across windows
        let front = windows.prefix { $0.id != w.id }.filter { $0.layer == 0 && $0.alpha > 0 && !pids.contains($0.pid) }
        return front.contains { overlaps($0.frame, r) } ? nil : w
    }

    private static func clamp(_ v: Double) -> Double { min(1, max(0, v)) }
    private static func round4(_ v: Double) -> Double { (v * 10_000).rounded() / 10_000 }
}
