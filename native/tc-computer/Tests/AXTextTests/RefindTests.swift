@testable import AXText
import ComputerProtocol
import Testing

/// "Elements found again" (§4.2): an index the re-read's match lost is found by its role, name and place.

/// A page's menu, as Tracker's page menus were in Aside: its items under a group that is rebuilt (`holder`) when the
/// menu opens again, so the parent match loses them.
private func menuPage(_ t: Tree, holder: String, items: [String] = ["Close", "Archive"], at y: Double = 100) -> AXSnapshot {
    let menu = t.node("AXMenu", frame: Rect(x: 20, y: y, w: 120, h: 60), items.enumerated().map { i, name in
        t.node("AXMenuItem", title: name, frame: Rect(x: 20, y: y + Double(i) * 20, w: 120, h: 20), actions: ["AXPress"])
    })
    let area = t.node("AXWebArea", title: "Tracker", frame: windowFrame, [
        t.node("AXPopUpButton", description: "Task actions", frame: Rect(x: 20, y: 60, w: 80, h: 20), actions: ["AXPress"]),
        t.node("AXGroup", description: holder, frame: Rect(x: 20, y: y, w: 120, h: 60), [menu])
    ])
    return snapshot([t.window(title: "Tracker - Aside", [area])])
}

private func index(named name: String, role: String, in base: Base?) -> Int? {
    base?.structure.first { $0.value.name == name && $0.value.role == role }?.key
}

func refindIDs(_ tree: KeptTree, named name: String) -> [NodeID] {
    var out: [NodeID] = []
    func walk(_ nodes: [KeptNode]) {
        for n in nodes {
            if n.facts.rawName == name { out.append(n.id) }
            walk(n.children)
        }
    }
    walk(tree.roots)
    return out
}

@Suite struct RefindTests {
    @Test func aMenuItemUnderARebuiltParentIsFoundByItsRoleAndName() throws {
        let reader = Reader()
        reader.read(menuPage(Tree(), holder: "menu 1"))
        let close = try #require(index(named: "Close", role: "menu item", in: reader.base))
        let again = menuPage(Tree(start: 5000), holder: "menu 2")
        let tree = Keep.tree(again)
        // the re-read's own match gives the item a new number: its parent's name changed
        let fresh = reader.book.assign(tree, base: reader.base, sameWindow: true)
        #expect(!fresh.index.values.contains(close))
        let want = try #require(Refind.want(close, in: reader.base!.structure))
        #expect(want.ancestors.first == Refind.key("group", "menu 1"))
        #expect(Refind.match(want, in: tree) == .one(refindIDs(tree, named: "Close")[0]))
    }

    @Test func severalAlikeAreToldApartByTheirNamedAncestorsThenByTheirPlace() {
        let t = Tree()
        let open = { (y: Double) in t.node("AXButton", title: "Open", frame: Rect(x: 10, y: y, w: 60, h: 20), actions: ["AXPress"]) }
        let tree = Keep.tree(snapshot([t.window([
            t.node("AXGroup", description: "CA duo inner", [open(40)]),
            t.node("AXGroup", description: "CA duo outer", [open(80)])
        ])]))
        let both = refindIDs(tree, named: "Open")
        #expect(both.count == 2)
        let outer = Refind.Want(role: "button", subrole: nil, name: "Open", ancestors: [Refind.key("group", "CA duo outer"), Refind.key("window", "Untitled")])
        #expect(Refind.match(outer, in: tree) == .one(both[1]))
        // no ancestor tells them apart: the place does
        let placed = Refind.Want(role: "button", subrole: nil, name: "Open", ancestors: [], frame: Rect(x: 10, y: 41, w: 60, h: 20))
        #expect(Refind.match(placed, in: tree) == .one(both[0]))
        // nor the place: several, for the failure to list
        let lost = Refind.Want(role: "button", subrole: nil, name: "Open", ancestors: [], frame: Rect(x: 300, y: 300, w: 60, h: 20))
        #expect(Refind.match(lost, in: tree) == .several(both))
    }

    @Test func aMenuThatClosedLeavesNothingToFind() throws {
        let reader = Reader()
        reader.read(menuPage(Tree(), holder: "menu 1"))
        let close = try #require(index(named: "Close", role: "menu item", in: reader.base))
        let want = try #require(Refind.want(close, in: reader.base!.structure))
        #expect(Refind.match(want, in: Keep.tree(menuPage(Tree(start: 5000), holder: "menu 1", items: []))) == .none)
    }

    @Test func aNamelessElementIsNeverLookedFor() {
        let structure = [3: BaseNode(parent: 0, position: 0, dom: nil, role: "group", subrole: nil, name: "")]
        #expect(Refind.want(3, in: structure) == nil)
        #expect(Refind.want(4, in: structure) == nil)
    }

    /// The recorded chrome/menu-open, rebuilt whole (new element ids): the Size menu's "Large" is one element.
    @Test func theRecordedOpenMenusItemIsFoundAgainInARebuiltTree() throws {
        let ids = NodeIDSource()
        let reader = Reader()
        reader.read(try Goldens.snapshot("chrome/menu-open", ids: ids), space: try Goldens.space("chrome/menu-open"))
        let large = try #require(index(named: "Large", role: "menu item", in: reader.base))
        let want = try #require(Refind.want(large, in: reader.base!.structure))
        let rebuilt = Keep.tree(try Goldens.snapshot("chrome/menu-open", ids: ids))
        guard case .one(let id) = Refind.match(want, in: rebuilt) else { Issue.record("one Large"); return }
        #expect(id == refindIDs(rebuilt, named: "Large").first)
    }
}
