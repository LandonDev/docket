import ComputerProtocol
import Foundation

/// §27.9: a target by its name, resolved when the step runs. Among the elements an earlier step of the call made
/// appear (an opened menu, a new window or sheet) first, then the target window; in each, an exact name before a
/// case-blind one; among several, one with a role-default action before one without; still several, the step
/// fails `named_target` `several` with up to five of them; none, `no-match`, with the close names (`close`). A text's
/// value answers only when no name does ("Names found by value": Device Hub's sidebar rows show `text = "CA duo inner"`).
public enum NamedTarget {
    public struct Candidate: Sendable, Equatable {
        public var id: NodeID
        /// the quoted name of its line (a menu item's title), uncut
        public var name: String
        public var actionable: Bool
        /// an earlier step of the call made it appear
        public var madeAppear: Bool
        /// AXSecureTextField (§27.7a)
        public var secure: Bool
        /// a text's value, not a name: it answers only when no name does
        public var byValue: Bool

        public init(id: NodeID, name: String, actionable: Bool, madeAppear: Bool, secure: Bool = false, byValue: Bool = false) {
            self.id = id
            self.name = name
            self.actionable = actionable
            self.madeAppear = madeAppear
            self.secure = secure
            self.byValue = byValue
        }
    }

    public enum Answer: Sendable, Equatable {
        case one(Candidate)
        /// in reading order, at most `candidatesMax`
        case several([Candidate])
        case none
    }

    public static let candidatesMax = 5

    /// A name as matched: trimmed, three dots read as an ellipsis, so `Save...` finds `Save…`.
    public static func normal(_ s: String) -> String {
        s.trimmed.replacingOccurrences(of: "...", with: "…")
    }

    public static func match(_ name: String, among candidates: [Candidate]) -> Answer {
        let want = normal(name)
        guard !want.isEmpty else { return .none }
        let folded = want.lowercased()
        for (byValue, appeared) in [(false, true), (false, false), (true, true), (true, false)] {
            let scope = candidates.filter { $0.madeAppear == appeared && $0.byValue == byValue }
            for exact in [true, false] {
                let hits = scope.filter { exact ? normal($0.name) == want : normal($0.name).lowercased() == folded }
                guard !hits.isEmpty else { continue }
                let acting = hits.filter(\.actionable)
                let pool = acting.isEmpty ? hits : acting
                return pool.count == 1 ? .one(pool[0]) : .several(Array(pool.prefix(candidatesMax)))
            }
        }
        return .none
    }

    /// The candidates whose name or value holds the wanted words, or is held in them, at least `closeMin` characters
    /// long: what a `no-match` lists (an image "Ready for testing" for "Move this to Ready for testing"), actionable
    /// first, in reading order, at most `candidatesMax`.
    public static func close(_ name: String, among candidates: [Candidate]) -> [Candidate] {
        let want = normal(name).lowercased()
        guard !want.isEmpty else { return [] }
        var seen = Set<NodeID>()
        let near = candidates.filter { c in
            let have = normal(c.name).lowercased()
            guard have.count >= closeMin, !c.secure, seen.insert(c.id).inserted else { return false }
            return have.contains(want) || want.contains(have)
        }
        return Array((near.filter(\.actionable) + near.filter { !$0.actionable }).prefix(candidatesMax))
    }

    /// §7.1: whether the words show among the candidates: a name or a text's value that matches as `match` would, or
    /// holds them case-blind when they are at least `closeMin` characters long ("Welcome" in "Welcome back, Ana").
    /// A secure field's name counts; its value is never a candidate.
    public static func shows(_ name: String, among candidates: [Candidate]) -> Bool {
        if match(name, among: candidates) != .none { return true }
        let want = normal(name).lowercased()
        guard want.count >= closeMin else { return false }
        return candidates.contains { normal($0.name).lowercased().contains(want) }
    }

    /// A close name shorter than this lists nothing: one letter is in every word.
    public static let closeMin = 3

    /// Every named element of a snapshot root, in reading order: the reader's keep rule's names, a zero-size element
    /// walked through but never a candidate (a closed menu's items), scroll bars left out; and each text's value, marked.
    public static func candidates(_ root: AXNode, madeAppear: Bool) -> [Candidate] {
        var out: [Candidate] = []
        func visit(_ n: AXNode, root: Bool) {
            if !root, n.role == "AXScrollBar" { return }
            let zero = !root && (n.frame.map(Viewport.isZero) ?? false)
            if !zero {
                let f = Facts.of(n, FactContext(focusedID: nil))
                if let name = f.rawName {
                    out.append(Candidate(id: n.id, name: name, actionable: f.hasRoleDefault, madeAppear: madeAppear, secure: n.subrole == "AXSecureTextField"))
                } else if n.role == "AXStaticText", let value = f.rawValue, !value.trimmed.isEmpty {
                    out.append(Candidate(id: n.id, name: value, actionable: false, madeAppear: madeAppear, byValue: true))
                }
            }
            for c in n.children { visit(c, root: false) }
        }
        visit(root, root: true)
        return out
    }
}
