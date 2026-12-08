@testable import AXText
import ComputerProtocol
import Foundation
import Testing

/// §27.9: a target by its name.
@Suite struct NamedTargetTests {
    func c(_ id: NodeID, _ name: String, actionable: Bool = true, appeared: Bool = false) -> NamedTarget.Candidate {
        NamedTarget.Candidate(id: id, name: name, actionable: actionable, madeAppear: appeared)
    }

    @Test func whatTheCallMadeAppearComesFirst() {
        let all = [c(1, "Team"), c(2, "Team", appeared: true)]
        #expect(NamedTarget.match("Team", among: all) == .one(all[1]))
    }

    @Test func exactBeforeCaseBlind() {
        let all = [c(1, "team"), c(2, "Team")]
        #expect(NamedTarget.match("Team", among: all) == .one(all[1]))
        #expect(NamedTarget.match("TEAM", among: all) == .several(all))
        #expect(NamedTarget.match("TEAM", among: [all[0]]) == .one(all[0]))
    }

    @Test func anActionableElementWinsOverItsLabel() {
        let all = [c(1, "Name", actionable: false), c(2, "Name")]
        #expect(NamedTarget.match("Name", among: all) == .one(all[1]))
    }

    @Test func severalOfEqualRankRefuseWithAtMostFive() {
        let all = (1...7).map { c(NodeID($0), "Delete") }
        #expect(NamedTarget.match("Delete", among: all) == .several(Array(all.prefix(5))))
    }

    @Test func noneIsNone() {
        #expect(NamedTarget.match("Missing", among: [c(1, "Team")]) == .none)
        #expect(NamedTarget.match("  ", among: [c(1, " ")]) == .none)
    }

    /// Device Hub's sidebar, as the journal read it on 11-17: each row shows its device as a text's value, not a name
    @Test func aTextsValueAnswersOnlyWhenNoNameDoes() {
        let t = Tree()
        let row = { (device: String, y: Double) in
            t.node("AXRow", frame: Rect(x: 0, y: y, w: 200, h: 24), [t.node("AXStaticText", value: .string(device), frame: Rect(x: 8, y: y, w: 180, h: 24))])
        }
        let window = t.window(title: "CA duo inner – iOS 27.1", [
            t.node("AXOutline", description: "Devices", frame: Rect(x: 0, y: 40, w: 200, h: 200), [row("CA duo inner", 40), row("CA duo outer land", 64)]),
            t.node("AXButton", title: "Open", frame: Rect(x: 300, y: 40, w: 60, h: 24), actions: ["AXPress"])
        ])
        let candidates = NamedTarget.candidates(window, madeAppear: false)
        guard case .one(let inner) = NamedTarget.match("CA duo inner", among: candidates) else { Issue.record("one row text"); return }
        #expect(inner.byValue && inner.name == "CA duo inner")
        // a name always wins over a value
        let named = candidates + [NamedTarget.Candidate(id: 999, name: "CA duo inner", actionable: true, madeAppear: false)]
        #expect(NamedTarget.match("CA duo inner", among: named) == .one(named.last!))
        #expect(NamedTarget.match("Open", among: candidates).isOne)
    }

    /// The journal's misses that asked for more words than the name had, or a part of it
    @Test func aMissListsTheCloseNamesActionableFirst() {
        let all = [c(1, "Ready for testing", actionable: false), c(2, "Ready"), c(3, "To do"), c(4, "Apple TV", actionable: false), c(5, "Go")]
        #expect(NamedTarget.match("Move this to Ready for testing", among: all) == .none)
        #expect(NamedTarget.close("Move this to Ready for testing", among: all).map(\.id) == [2, 1])
        #expect(NamedTarget.close("Stream to Apple TV", among: all).map(\.id) == [4])
        // a short name is in too many words to be close
        #expect(NamedTarget.close("Go to the page", among: all).isEmpty)
        #expect(NamedTarget.close("Nothing near", among: all).isEmpty)
        // a password field is never listed
        #expect(NamedTarget.close("Password", among: [NamedTarget.Candidate(id: 9, name: "Password", actionable: true, madeAppear: false, secure: true)]).isEmpty)
    }

    @Test func threeDotsFindAnEllipsis() {
        let all = [c(1, "Save…")]
        #expect(NamedTarget.match("Save...", among: all) == .one(all[0]))
        #expect(NamedTarget.match(" save… ", among: all) == .one(all[0]))
    }

    /// The recorded chrome/menu-open: the Size pop up's menu is open; its items are named, the pop up's own copies are values.
    @Test func theRecordedOpenMenusItemsResolveByName() throws {
        let s = try Goldens.snapshot("chrome/menu-open", ids: NodeIDSource())
        let window = s.roots[0]
        let menu = try #require(first(window) { $0.role == "AXMenu" && $0.children.contains { ($0.title ?? $0.description) == "Large" } })
        let candidates = NamedTarget.candidates(menu, madeAppear: true) + NamedTarget.candidates(window, madeAppear: false)
        guard case .one(let large) = NamedTarget.match("large", among: candidates) else { Issue.record("one Large"); return }
        #expect(large.madeAppear && large.name == "Large")
        guard case .one(let size) = NamedTarget.match("Size", among: candidates) else { Issue.record("one Size"); return }
        #expect(!size.madeAppear)
        #expect(NamedTarget.match("Extra large", among: candidates) == .none)
    }

    @Test func aPasswordFieldIsMarkedAndAClosedMenusItemsAreNoCandidates() {
        let t = Tree()
        let closed = t.node("AXMenu", frame: Rect(x: 0, y: 0, w: 0, h: 0), [t.node("AXMenuItem", title: "Hidden", frame: Rect(x: 0, y: 0, w: 0, h: 0), actions: ["AXPress"])])
        let window = t.window([
            t.node("AXTextField", "AXSecureTextField", description: "Password", frame: Rect(x: 10, y: 40, w: 100, h: 20)),
            t.node("AXPopUpButton", description: "Plan", frame: Rect(x: 10, y: 70, w: 100, h: 20), actions: ["AXPress"], [closed])
        ])
        let candidates = NamedTarget.candidates(window, madeAppear: false)
        #expect(candidates.map(\.name) == ["Untitled", "Password", "Plan"])
        #expect(candidates.first { $0.name == "Password" }?.secure == true)
    }
}

extension NamedTarget.Answer {
    var isOne: Bool { if case .one = self { true } else { false } }
}

/// §7.1: the words a `wait` until shown or gone waits for.
@Suite struct NamedShowsTests {
    func c(_ id: NodeID, _ name: String, byValue: Bool = false) -> NamedTarget.Candidate {
        NamedTarget.Candidate(id: id, name: name, actionable: false, madeAppear: false, byValue: byValue)
    }

    @Test func aWholeNameOrAPartOfOneShows() {
        let all = [c(1, "Sign in"), c(2, "Welcome back, Ana", byValue: true)]
        #expect(NamedTarget.shows("sign in", among: all))
        #expect(NamedTarget.shows("Welcome", among: all))
        #expect(NamedTarget.shows("welcome back", among: all))
        #expect(!NamedTarget.shows("Signed in", among: all))
    }

    @Test func aShortPartIsNoMatch() {
        #expect(!NamedTarget.shows("We", among: [c(1, "Welcome")]))
        #expect(NamedTarget.shows("OK", among: [c(1, "OK")]))
    }
}
