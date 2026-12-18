import ComputerProtocol
import Foundation

/// What the focus check reads of one element: AX in the service (`AXFocusNode`), a fake in tests.
public protocol FocusNode {
    func isSame(_ other: Self) -> Bool
    var parent: Self? { get }
    var role: String? { get }
    var frame: ComputerProtocol.Rect? { get }
    /// The element's own AXFocused.
    var reportsFocused: Bool { get }
}

/// The app's answer to AXFocusedUIElement: an element, "none" (kAXErrorNoValue), or no answer at all.
public enum FocusAnswer<N: FocusNode> {
    case element(N)
    case none
    case unknown
}

/// Whether keys posted now reach the named field (docs/computer-protocol.md §25.9). Safari in the background, once a
/// page's field took AXFocused, answers no focused element at all while the field says it is focused, and keys posted
/// to its pid land in the field (MacBook Pro, macOS 27.2, 2026-12-17; the Mac mini's code card of that day failed so).
/// With its address bar focused it names the bar, and the page's field still says focused: the field's own word is
/// never enough alone. So the keyboard is in the named field when the app's focused element is that object or one
/// inside it; or, for a field in a page, when the app names a twin of it (role and frame) or anything else in the
/// same web area, or names nothing, while the field says it is focused. Anything else is focus elsewhere: no key goes.
public enum FocusMatch {
    static let insideDepth = 8
    static let pageDepth = 256
    static let framePoints = 1.0

    public static func holds<N: FocusNode>(named: N, focused: FocusAnswer<N>) -> Bool {
        switch focused {
        case .unknown:
            return false
        case .none:
            return named.reportsFocused && webArea(named) != nil
        case .element(let f):
            if f.isSame(named) || inside(f, named) { return true }
            guard samePage(named, f) else { return false }
            return twins(named, f) || named.reportsFocused
        }
    }

    /// One field read twice: the same object, or twins in the same web area (the paste's second check).
    public static func sameField<N: FocusNode>(_ a: N, _ b: N) -> Bool {
        a.isSame(b) || (samePage(a, b) && twins(a, b))
    }

    static func inside<N: FocusNode>(_ e: N, _ outer: N) -> Bool {
        var cur = e.parent
        for _ in 0 ..< insideDepth {
            guard let c = cur else { return false }
            if c.isSame(outer) { return true }
            cur = c.parent
        }
        return false
    }

    static func twins<N: FocusNode>(_ a: N, _ b: N) -> Bool {
        guard let ra = a.role, ra == b.role, let fa = a.frame, let fb = b.frame else { return false }
        return near(fa, fb)
    }

    static func samePage<N: FocusNode>(_ a: N, _ b: N) -> Bool {
        guard let pa = webArea(a), let pb = webArea(b) else { return false }
        return pa.isSame(pb) || twins(pa, pb)
    }

    static func webArea<N: FocusNode>(_ e: N) -> N? {
        var cur: N? = e
        for _ in 0 ..< pageDepth {
            guard let c = cur else { return nil }
            if c.role == "AXWebArea" { return c }
            cur = c.parent
        }
        return nil
    }

    static func near(_ a: Rect, _ b: Rect) -> Bool {
        abs(a.x - b.x) < framePoints && abs(a.y - b.y) < framePoints && abs(a.w - b.w) < framePoints && abs(a.h - b.h) < framePoints
    }
}
