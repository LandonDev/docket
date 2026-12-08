import ComputerProtocol
import Foundation

/// "Elements found again" (docs/computer-protocol.md §4.2): an index the window's re-read could not match (its
/// parent was rebuilt too, or it moved under another) is looked for by what it was: its role, subrole and name. One
/// such element is it; among several, the one under the same named ancestors, else the one in the same place (its
/// frame within `nearPoints`). A nameless element is never looked for: too many look alike.
public enum Refind {
    /// What the model's read showed of the element.
    public struct Want: Sendable, Equatable {
        public var role: String
        public var subrole: String?
        public var name: String
        /// the named ancestors' role and name, nearest first
        public var ancestors: [String]
        public var frame: Rect?

        public init(role: String, subrole: String?, name: String, ancestors: [String] = [], frame: Rect? = nil) {
            self.role = role
            self.subrole = subrole
            self.name = name
            self.ancestors = ancestors
            self.frame = frame
        }
    }

    public enum Answer: Sendable, Equatable {
        case one(NodeID)
        /// in reading order, at most `NamedTarget.candidatesMax`
        case several([NodeID])
        case none
    }

    /// How far a frame's edges may move and still be the same place.
    public static let nearPoints = 4.0

    /// The element `index` was in the base's structure; nil for one it never held, or one with no name.
    public static func want(_ index: Int, in structure: [Int: BaseNode]) -> Want? {
        guard let node = structure[index], !node.name.isEmpty else { return nil }
        var ancestors: [String] = []
        var up = node.parent
        var seen: Set<Int> = [index]
        while up != 0, let p = structure[up], seen.insert(up).inserted {
            if !p.name.isEmpty { ancestors.append(key(p.role, p.name)) }
            up = p.parent
        }
        return Want(role: node.role, subrole: node.subrole, name: node.name, ancestors: ancestors, frame: node.frame)
    }

    public static func match(_ want: Want, in tree: KeptTree) -> Answer {
        var hits: [(id: NodeID, ancestors: [String], frame: Rect?)] = []
        func walk(_ nodes: [KeptNode], ancestors: [String]) {
            for n in nodes where n.kind == .element {
                let name = n.facts.rawName ?? ""
                if n.facts.line.role == want.role, n.subrole == want.subrole, name == want.name {
                    hits.append((n.id, ancestors, n.frame))
                }
                walk(n.children, ancestors: name.isEmpty ? ancestors : [key(n.facts.line.role, name)] + ancestors)
            }
        }
        walk(tree.roots, ancestors: [])
        if hits.count == 1 { return .one(hits[0].id) }
        if hits.isEmpty { return .none }
        let placed = hits.filter { $0.ancestors == want.ancestors }
        if placed.count == 1 { return .one(placed[0].id) }
        if let frame = want.frame {
            let pool = placed.isEmpty ? hits : placed
            let near = pool.filter { $0.frame.map { same($0, frame) } ?? false }
            if near.count == 1 { return .one(near[0].id) }
        }
        return .several(Array(hits.prefix(NamedTarget.candidatesMax).map(\.id)))
    }

    static func key(_ role: String, _ name: String) -> String { role + "\u{1}" + name }

    static func same(_ a: Rect, _ b: Rect) -> Bool {
        abs(a.x - b.x) <= nearPoints && abs(a.y - b.y) <= nearPoints && abs(a.w - b.w) <= nearPoints && abs(a.h - b.h) <= nearPoints
    }
}
