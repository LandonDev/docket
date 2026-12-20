import ComputerProtocol
import Foundation

/// One mark as the engine holds it, in global screen points.
public struct AimMark: Hashable, Sendable {
    public enum Kind: String, Codable, Hashable, Sendable { case thing, area }
    public enum Source: String, Codable, Hashable, Sendable {
        /// the app's accessibility tree
        case ax
        /// Docket named it over the wire (`answer`)
        case docket
        /// nothing but the picture
        case picture
    }

    /// stable for the aim; `n` moves when an earlier mark is removed
    public var id: Int
    public var n: Int
    public var kind: Kind
    public var frame: Rect
    /// the window it lies wholly in; nil for an area across windows
    public var window: AimWindow?
    public var facts: ThingFacts?
    public var source: Source

    public init(id: Int = 0, n: Int = 0, kind: Kind, frame: Rect, window: AimWindow?, facts: ThingFacts? = nil, source: Source) {
        self.id = id
        self.n = n
        self.kind = kind
        self.frame = frame
        self.window = window
        self.facts = facts
        self.source = source
    }

    public var what: String {
        kind == .area && facts == nil ? WhatLine.area(frame) : WhatLine.of(facts, frame: frame)
    }
}

/// The marks of one aim, numbered in the order made, 1…n with no gap (§32.4).
public struct MarkBook: Sendable {
    /// a number's badge: a circle this wide, its centre on the mark's top-left corner
    public static let badgeRadius = 10.0
    public static let most = 20

    public private(set) var marks: [AimMark] = []
    private var made = 0

    public init() {}

    /// Adds a mark; its number, or nil when the book is full.
    @discardableResult
    public mutating func add(_ mark: AimMark) -> Int? {
        guard marks.count < Self.most else { return nil }
        var m = mark
        made += 1
        m.id = made
        m.n = marks.count + 1
        marks.append(m)
        return m.n
    }

    /// Removes mark `n`; the ones after it move up by one. The numbers that changed, old to new.
    @discardableResult
    public mutating func remove(_ n: Int) -> [(from: Int, to: Int)] {
        guard let i = marks.firstIndex(where: { $0.n == n }) else { return [] }
        marks.remove(at: i)
        var moved: [(Int, Int)] = []
        for j in i..<marks.count {
            moved.append((marks[j].n, j + 1))
            marks[j].n = j + 1
        }
        return moved
    }

    /// What became known of mark `id` after it was placed; false when it is gone.
    @discardableResult
    public mutating func update(id: Int, _ change: (inout AimMark) -> Void) -> Bool {
        guard let i = marks.firstIndex(where: { $0.id == id }) else { return false }
        change(&marks[i])
        return true
    }

    /// The badge's centre for a mark's frame.
    public static func badgeCentre(_ frame: Rect) -> AimPoint {
        AimPoint(x: frame.x, y: frame.y)
    }

    /// The badges' centres in the picture the thread gets, in global points: each on its mark's top-left corner, held a
    /// radius inside the picture so no number is cut, and stepped along the mark's top edge by one diameter while it
    /// would cover an earlier badge. The screen keeps `badgeCentre`; only the picture moves a badge.
    public static func pictureBadges(_ frames: [Rect], in picture: Rect, radius r: Double) -> [AimPoint] {
        let lowX = picture.x + r, highX = max(lowX, picture.x + picture.w - r)
        let lowY = picture.y + r, highY = max(lowY, picture.y + picture.h - r)
        func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { min(max(v, lo), hi) }
        var placed: [AimPoint] = []
        for f in frames {
            var c = AimPoint(x: clamp(f.x, lowX, highX), y: clamp(f.y, lowY, highY))
            var steps = 0
            while steps <= frames.count, placed.contains(where: { (($0.x - c.x) * ($0.x - c.x) + ($0.y - c.y) * ($0.y - c.y)).squareRoot() < 2 * r }) {
                // along the top edge; past the picture's right edge, the next row down
                c.x += 2 * r
                if c.x > highX { c.x = lowX; c.y = clamp(c.y + 2 * r, lowY, highY) }
                steps += 1
            }
            placed.append(c)
        }
        return placed
    }

    /// The mark whose number is under the point: the newest wins where badges overlap.
    public func badge(at p: AimPoint) -> Int? {
        marks.last { m in
            let c = Self.badgeCentre(m.frame)
            let dx = p.x - c.x, dy = p.y - c.y
            return (dx * dx + dy * dy).squareRoot() <= Self.badgeRadius + 2
        }?.n
    }
}
