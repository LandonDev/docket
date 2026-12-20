import ComputerProtocol
import Foundation

/// Click or drag (§32.4): a press that moves past `dragPoints` on either axis is a drag and takes an area.
public enum Gesture: Equatable, Sendable {
    case click(AimPoint)
    case drag(Rect)

    public static let dragPoints = 4.0

    public static func of(down: AimPoint, up: AimPoint) -> Gesture {
        let dx = abs(up.x - down.x), dy = abs(up.y - down.y)
        guard dx > dragPoints || dy > dragPoints else { return .click(down) }
        return .drag(Rect(x: min(down.x, up.x), y: min(down.y, up.y), w: dx, h: dy))
    }

    /// Whether a press held so far has become a drag (the overlay draws the area from then on).
    public static func dragging(down: AimPoint, now: AimPoint) -> Bool {
        abs(now.x - down.x) > dragPoints || abs(now.y - down.y) > dragPoints
    }
}

/// A press that starts on the note sheet is the sheet's, through to its release (§32.4): the tap passes it to the
/// sheet, and the engine makes no mark of it, not even when the sheet moves away before the release.
public struct SheetPress: Sendable {
    private var held = false

    public init() {}

    /// A button goes down: true when it is the sheet's and the engine ignores it.
    public mutating func down(at p: AimPoint, sheet: Rect?) -> Bool {
        held = sheet.map { WindowPick.contains($0, p) } ?? false
        return held
    }

    /// A drag of the press: true while the press is the sheet's.
    public func dragged() -> Bool { held }

    /// The release: true when it ends the sheet's press.
    public mutating func up() -> Bool {
        defer { held = false }
        return held
    }
}
