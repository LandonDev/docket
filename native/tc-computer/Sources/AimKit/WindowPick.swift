import ComputerProtocol
import Foundation

/// A point on the screen, in global points with the origin at the top left of the main display.
public struct AimPoint: Codable, Hashable, Sendable {
    public var x: Double
    public var y: Double

    public init(x: Double, y: Double) {
        self.x = x
        self.y = y
    }
}

/// One row of the window list (CGWindowListCopyWindowInfo), front to back, as the rules read it.
public struct AimWindow: Hashable, Sendable {
    public var id: Int
    public var pid: Int32
    public var layer: Int
    public var alpha: Double
    public var frame: Rect
    public var app: String
    public var title: String?
    public var bundle: String?

    public init(id: Int, pid: Int32, layer: Int = 0, alpha: Double = 1, frame: Rect, app: String, title: String? = nil, bundle: String? = nil) {
        self.id = id
        self.pid = pid
        self.layer = layer
        self.alpha = alpha
        self.frame = frame
        self.app = app
        self.title = title
        self.bundle = bundle
    }
}

/// The window under the pointer (docs/computer-protocol.md §32.3).
public enum WindowPick {
    /// The first window of the list, front to back, on the normal layer, not see-through, holding the point and
    /// not of a skipped process (the engine's own). A refused app's window is picked like any other, so nothing
    /// behind it can be marked through it; the caller refuses it.
    public static func under(_ p: AimPoint, in windows: [AimWindow], skipping pids: Set<Int32>) -> AimWindow? {
        windows.first { w in
            w.layer == 0 && w.alpha > 0 && !pids.contains(w.pid) && contains(w.frame, p)
        }
    }

    /// Today's appshot's window (appshot-helper.swift `frontmostWindow`): the first normal-layer window, front to
    /// back, not see-through, at least 80 × 60, of no skipped process and never Docket's own by its names.
    public static func front(in windows: [AimWindow], skipping pids: Set<Int32>) -> AimWindow? {
        windows.first { w in
            w.layer == 0 && w.alpha > 0 && !pids.contains(w.pid) && !docketNames.contains(w.app) && w.frame.w >= 80 && w.frame.h >= 60
        }
    }

    /// Docket's names, old and new: its main process can hide from a pid list.
    public static let docketNames: Set<String> = ["Docket", "TempCode"]

    public static func contains(_ r: Rect, _ p: AimPoint) -> Bool {
        p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h
    }
}
