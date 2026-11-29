import CoreGraphics
import Foundation
import Testing
@testable import TempCodeClient

/// A thread beside its changes in the desk (docs/IOS-DESIGN.md "iPad"): when a diff opens beside the chat and when
/// it pushes, the shrink under an open pane, which diff a tap leaves in the pane, the share a file beside its chat
/// takes, the board's card as one line, and the ledger that makes the route wide.
@Suite struct BesideRulesTests {
    /// The hairline at 2× (`Hairline.thickness(scale:)`).
    private let hairline: CGFloat = 0.5

    // MARK: - when beside, when push

    @Test func `the 13-inch in landscape opens beside with or without the panel`() {
        #expect(BesideRules.open(frame: .desk, window: 1376, panelShown: true) == .beside)
        #expect(BesideRules.open(frame: .desk, window: 1376, panelShown: false) == .beside)
    }

    @Test func `the 13-inch upright opens beside alone, and with its panel standing it pushes`() {
        #expect(BesideRules.open(frame: .desk, window: 1032, panelShown: false) == .beside)
        // 1,032 less the 320 pt panel is 712: under the desk's two panes.
        #expect(BesideRules.open(frame: .desk, window: 1032, panelShown: true) == .push)
    }

    @Test func `the line is the window less a standing panel at 800`() {
        #expect(BesideRules.open(frame: .desk, window: 1120, panelShown: true) == .beside)
        #expect(BesideRules.open(frame: .desk, window: 1119, panelShown: true) == .push)
    }

    @Test func `outside the desk every diff pushes, as today`() {
        for frame in [ShellFrame.stack, .split] {
            for window in [CGFloat(390), 951, 999, 1376] {
                #expect(BesideRules.open(frame: frame, window: window, panelShown: false) == .push)
            }
        }
    }

    // MARK: - the columns

    @Test func `the pane takes the body less a 420 pt chat with the hairline counted`() throws {
        let columns = try #require(BesideRules.paneColumns(frame: .desk, open: true, body: 1056, hairline: hairline))
        #expect(columns.chat == 420)
        #expect(columns.gap == hairline)
        #expect(columns.hero + columns.gap + columns.chat == 1056)
        let open = try #require(BesideRules.paneColumns(frame: .desk, open: true, body: 1376, hairline: hairline))
        #expect(open.hero == 1376 - hairline - 420)
    }

    @Test func `no pane is drawn when none is open, outside the desk, or under both floors`() {
        #expect(BesideRules.paneColumns(frame: .desk, open: false, body: 1056, hairline: hairline) == nil)
        #expect(BesideRules.paneColumns(frame: .split, open: true, body: 900, hairline: hairline) == nil)
        // The mini in landscape with both sides standing: 1,133 less 640 leaves 493.
        #expect(BesideRules.paneColumns(frame: .desk, open: true, body: 493, hairline: hairline) == nil)
    }

    @Test func `the pane is drawn from the two panes' line, never in a narrower body`() throws {
        // Both sides standing on the 13-inch: 736 holds both floors but is under the line, so nothing is drawn.
        #expect(BesideRules.paneColumns(frame: .desk, open: true, body: 736, hairline: hairline) == nil)
        #expect(BesideRules.paneColumns(frame: .desk, open: true, body: 799, hairline: hairline) == nil)
        let line = try #require(BesideRules.paneColumns(frame: .desk, open: true, body: 800, hairline: hairline))
        #expect(line.hero >= ThreadPose.minHero)
        #expect(line.chat == 420)
    }

    // MARK: - the shrink

    @Test func `a pane with room in the window and the body stands beside`() {
        let place = BesideRules.place(frame: .desk, window: 1376, panelShown: true, body: 1056, hairline: hairline)
        guard case .beside(let columns) = place else { Issue.record("\(place)"); return }
        #expect(columns.chat == 420)
    }

    @Test func `a window that leaves the desk or loses the room turns the pane into the push`() {
        #expect(BesideRules.place(frame: .split, window: 980, panelShown: false, body: 980, hairline: hairline) == .push)
        #expect(BesideRules.place(frame: .stack, window: 390, panelShown: false, body: 390, hairline: hairline) == .push)
        // The panel opened over an upright 13-inch: 712 of window is left.
        #expect(BesideRules.place(frame: .desk, window: 1032, panelShown: true, body: 712, hairline: hairline) == .push)
    }

    @Test func `room in the window and not yet in the body is pending, never the push`() {
        // The 13-inch with both sides: room in the window, the body under the line until the list steps away.
        #expect(BesideRules.place(frame: .desk, window: 1376, panelShown: true, body: 736, hairline: hairline) == .pending)
        // The mini in landscape: the window has room, the body not until the list is away.
        #expect(BesideRules.place(frame: .desk, window: 1133, panelShown: true, body: 493, hairline: hairline) == .pending)
        guard case .beside = BesideRules.place(frame: .desk, window: 1133, panelShown: true, body: 813, hairline: hairline) else {
            Issue.record("the body with the list away holds both"); return
        }
    }

    /// The launch the Mac shot: a diff asked for at 1,376 with the panel standing while the split still shows the
    /// list, the body narrow for however many frames the split takes, then wide. The window decides every frame.
    @Test func `open, the list still standing for many frames, then the body wide: pending throughout, then the pane`() {
        let window: CGFloat = 1376
        #expect(BesideRules.open(frame: .desk, window: window, panelShown: true) == .beside)
        var places: [BesidePlace] = []
        for _ in 0..<600 {
            // Ten seconds at 60 Hz with the list standing: a body of 736.
            places.append(BesideRules.place(frame: .desk, window: window, panelShown: true, body: 736, hairline: hairline))
        }
        #expect(places.allSatisfy { $0 == .pending })
        let wide = BesideRules.place(frame: .desk, window: window, panelShown: true, body: 1056, hairline: hairline)
        #expect(wide == .beside(TwoPaneColumns(hero: 1056 - hairline - 420, gap: hairline, chat: 420)))
        // His press brings the list back: pending again, never the push; the list away, beside again.
        #expect(BesideRules.place(frame: .desk, window: window, panelShown: true, body: 736, hairline: hairline) == .pending)
        #expect(BesideRules.place(frame: .desk, window: window, panelShown: true, body: 1056, hairline: hairline) == wide)
    }

    @Test func `only the window losing its room pushes: a shrink under the line, the panel in a narrow desk, the split`() {
        // Beside at 1,120 with the panel, then the window shrinks to 1,100.
        #expect(BesideRules.place(frame: .desk, window: 1100, panelShown: true, body: 780, hairline: hairline) == .push)
        // An upright 13-inch: beside alone, pushed once the panel opens.
        guard case .beside = BesideRules.place(frame: .desk, window: 1032, panelShown: false, body: 1032, hairline: hairline) else {
            Issue.record("the upright 13-inch with the list away holds both"); return
        }
        #expect(BesideRules.place(frame: .desk, window: 1032, panelShown: true, body: 712, hairline: hairline) == .push)
        // Out of the desk.
        #expect(BesideRules.place(frame: .split, window: 999, panelShown: false, body: 999, hairline: hairline) == .push)
    }

    // MARK: - a fresh open asks the list to step away

    @Test func `open, his override shows the list, the request clears it, the list goes, the pane stands; a press suspends it`() {
        let route = "thread:box:t1"
        let window: CGFloat = 1376
        func place(_ visibility: SidebarVisibility) -> BesidePlace {
            // The body: the window less the panel, and less the list when the route shows it.
            let body = window - Desk.panel - (visibility.shown(route: route, wide: true) ? Desk.sidebar : 0)
            return BesideRules.place(frame: .desk, window: window, panelShown: true, body: body, hairline: hairline)
        }
        var visibility = SidebarVisibility(preference: true)
        // His press brought the list back over the wide route, before this open.
        visibility.toggled(to: true, route: route, wide: true)
        #expect(place(visibility) == .pending)
        // The fresh open's request: the route's override goes; his saved toggle stays.
        visibility = BesideRules.stepAside(visibility, route: route)
        #expect(visibility.preference)
        #expect(visibility.override == nil)
        #expect(!visibility.shown(route: route, wide: true))
        guard case .beside = place(visibility) else { Issue.record("the pane stands once the list is away"); return }
        // A later press brings the list back: pending, never pushed; hiding it again draws the pane.
        visibility.toggled(to: true, route: route, wide: true)
        #expect(place(visibility) == .pending)
        visibility.toggled(to: false, route: route, wide: true)
        guard case .beside = place(visibility) else { Issue.record("hiding the list resumes the pane"); return }
    }

    @Test func `the request leaves another route's override and his toggle alone`() {
        var visibility = SidebarVisibility(preference: false)
        visibility.toggled(to: true, route: "files:a", wide: true)
        let after = BesideRules.stepAside(visibility, route: "thread:box:t1")
        #expect(after == visibility)
    }

    @Test func `a docked guest goes back on the request, and the upright desk with its panel then pushes`() {
        // The upright 13-inch: the panel stands, he called the list as a guest in its place.
        let sides = DeskSides(list: true, panel: true, offered: true, guest: true, width: 1032)
        #expect(sides.shown.sidebar)
        #expect(!sides.shown.panel)
        // With the guest docked the window has room (no panel standing) but the body never will: pending for ever.
        #expect(BesideRules.place(frame: .desk, window: 1032, panelShown: sides.shown.panel, body: sides.shown.detail, hairline: hairline) == .pending)
        let asked = BesideRules.stepAside(sides)
        #expect(!asked.guest)
        #expect(!asked.shown.sidebar)
        #expect(asked.shown.panel)
        // The panel stands again: 712 of window is left, so the diff is the push, never a pane waiting for ever.
        #expect(BesideRules.place(frame: .desk, window: 1032, panelShown: asked.shown.panel, body: asked.shown.detail, hairline: hairline) == .push)
    }

    // MARK: - the chat's measure notes in the detail's space

    @Test func `a chat beside a pane or a hero writes its edges in the detail's space`() {
        // The Mac's shot: a 635.5 pane, a 0.5 hairline, a 420 chat with its rows 16 in from each side.
        let columns = TwoPaneColumns(hero: 635.5, gap: 0.5, chat: 420)
        // The chat page beside a hero or a diff over it (two panes), and a lone chat page a pane stands beside.
        let origin = BesideRules.pageOrigin(index: 1, twoPane: true, lone: false, paneDrawn: true, columns: columns)
        #expect(origin == 636)
        #expect(BesideRules.pageOrigin(index: 0, twoPane: false, lone: true, paneDrawn: true, columns: columns) == 636)
        let edges = BesideRules.measureEdges(origin: origin, chat: columns.chat, inset: 16)
        #expect(edges.left == 652)
        #expect(edges.right == 1040)
        // The hero itself, a pager's page and a lone page with nothing beside it: their own space is the detail's.
        #expect(BesideRules.pageOrigin(index: 0, twoPane: true, lone: false, paneDrawn: true, columns: columns) == 0)
        #expect(BesideRules.pageOrigin(index: 1, twoPane: false, lone: false, paneDrawn: false, columns: columns) == 0)
        #expect(BesideRules.pageOrigin(index: 0, twoPane: false, lone: true, paneDrawn: false, columns: columns) == 0)
        // A third page in two panes starts past the chat page before it.
        #expect(BesideRules.pageOrigin(index: 2, twoPane: true, lone: false, paneDrawn: false, columns: columns) == 1056)
        let alone = BesideRules.measureEdges(origin: 0, chat: 1056, inset: 144)
        #expect(alone.left == 144 && alone.right == 912)
    }

    @Test func `with the sidebar away the window's room always gives the body's`() {
        // besideFits is asked of the window less a standing panel, which is the body once the list is away.
        for window in stride(from: CGFloat(1000), through: 1400, by: 1) {
            for panel in [false, true] {
                guard BesideRules.open(frame: .desk, window: window, panelShown: panel) == .beside else { continue }
                let body = window - (panel ? Desk.panel : 0)
                #expect(BesideRules.paneColumns(frame: .desk, open: true, body: body, hairline: hairline) != nil)
            }
        }
    }

    @Test func `a shrink from 1,120 to 1,100 with the panel standing is one transition`() {
        // At 1,120 the body (the list away) is 800: drawn, beside.
        #expect(BesideRules.paneColumns(frame: .desk, open: true, body: 800, hairline: hairline) != nil)
        // At 1,100 the body is 780: the pane stops drawing in the same pass the placement turns to the push.
        #expect(BesideRules.paneColumns(frame: .desk, open: true, body: 780, hairline: hairline) == nil)
        #expect(BesideRules.place(frame: .desk, window: 1100, panelShown: true, body: 780, hairline: hairline) == .push)
    }

    @Test func `the drawing and the placement never disagree: a drawn pane is always beside`() {
        // Every body a window can leave (the window less a standing list and a standing panel).
        for window in stride(from: CGFloat(1000), through: 1400, by: 4) {
            for panel in [false, true] {
                for list in [false, true] {
                    let body = window - (panel ? Desk.panel : 0) - (list ? Desk.sidebar : 0)
                    let drawn = BesideRules.paneColumns(frame: .desk, open: true, body: body, hairline: hairline)
                    let place = BesideRules.place(frame: .desk, window: window, panelShown: panel, body: body, hairline: hairline)
                    if let drawn {
                        #expect(place == .beside(drawn))
                    } else if case .beside = place {
                        Issue.record("beside with nothing drawn at \(window), \(body)")
                    }
                    // A window with room never pushes, whatever the body.
                    if BesideRules.open(frame: .desk, window: window, panelShown: panel) == .beside {
                        #expect(place != .push)
                    }
                }
            }
        }
    }

    // MARK: - one layout for a Work chat

    @Test func `on an iPad a Work chat is the pager's tree with or without an item; off it, today's rule`() {
        #expect(BesideRules.paged(kindSegments: 1, work: true, pad: true))
        #expect(BesideRules.paged(kindSegments: 2, work: true, pad: true))
        // Off the iPad a Work chat with no item is the lone chat, as now.
        #expect(!BesideRules.paged(kindSegments: 1, work: true, pad: false))
        #expect(BesideRules.paged(kindSegments: 2, work: true, pad: false))
        // A plain chat stays the lone chat everywhere; a kind with a hero pages everywhere.
        #expect(!BesideRules.paged(kindSegments: 1, work: false, pad: true))
        #expect(BesideRules.paged(kindSegments: 2, work: false, pad: false))
    }

    // MARK: - the board line's landing

    @Test func `every ask has its own landing, the same row again included`() {
        let first = BesideRules.ChatLanding.next(after: nil, seq: 40)
        let again = BesideRules.ChatLanding.next(after: first, seq: 40)
        let other = BesideRules.ChatLanding.next(after: again, seq: 12)
        #expect(first.seq == 40 && again.seq == 40 && other.seq == 12)
        #expect(first != again)
        #expect([first.ask, again.ask, other.ask] == [Int](1...3))
    }

    @Test func `a diff drawn again goes back to where its column was, and a fresh one opens at the top`() {
        #expect(BesideRules.restoreY(0) == nil)
        #expect(BesideRules.restoreY(0.5) == nil)
        #expect(BesideRules.restoreY(1_240) == 1_240)
    }

    // MARK: - one model for an open diff

    private final class Model {}

    @Test func `the pane turned into the push keeps its one model`() throws {
        var slot = BesideSlot<String, Model>()
        slot.tap("a.ts", answer: .beside, make: Model.init)
        let model = try #require(slot.open?.model)
        #expect(slot.pane == "a.ts")
        #expect(slot.pushed == nil)
        slot.toPush()
        #expect(slot.pane == nil)
        let pushed = try #require(slot.pushed)
        #expect(pushed.model === model)
        #expect(pushed.diff == "a.ts")
        slot.popped()
        #expect(slot.open == nil)
    }

    @Test func `the same diff tapped again keeps its model; another diff makes its own`() throws {
        var slot = BesideSlot<String, Model>()
        slot.tap("a.ts", answer: .beside, make: Model.init)
        let first = try #require(slot.open?.model)
        slot.tap("a.ts", answer: .beside, make: Model.init)
        #expect(slot.open?.model === first)
        slot.tap("b.ts", answer: .beside, make: Model.init)
        #expect(slot.open?.model !== first)
        #expect(slot.pane == "b.ts")
    }

    @Test func `a tap with no room pushes; the pane's close ends only a pane, Back ends only a push`() {
        var slot = BesideSlot<String, Model>()
        slot.tap("a.ts", answer: .push, make: Model.init)
        #expect(slot.pane == nil)
        #expect(slot.pushed?.diff == "a.ts")
        slot.close()
        #expect(slot.pushed != nil)
        slot.popped()
        #expect(slot.open == nil)
        slot.tap("a.ts", answer: .beside, make: Model.init)
        slot.popped()
        #expect(slot.pane == "a.ts")
        slot.close()
        #expect(slot.open == nil)
    }

    @Test func `the pushed value changes with the model, so a destination never keeps an old one`() throws {
        var slot = BesideSlot<String, Model>()
        slot.tap("a.ts", answer: .push, make: Model.init)
        let first = try #require(slot.pushed)
        slot.popped()
        slot.tap("a.ts", answer: .push, make: Model.init)
        let second = try #require(slot.pushed)
        #expect(first != second)
    }

    // MARK: - which diff a tap leaves

    @Test func `the same diff tapped again keeps the pane; another replaces it`() {
        #expect(BesideRules.tap("src/a.ts#4", over: "src/a.ts#4") == .keep)
        #expect(BesideRules.tap("src/b.ts#9", over: "src/a.ts#4") == .replace)
        #expect(BesideRules.tap("src/a.ts#4", over: nil as String?) == .replace)
    }

    // MARK: - the body's mode and columns

    @Test func `a pane makes the pager two panes, and a lone chat stays one segment`() {
        #expect(BesideRules.mode(.pager, paneDrawn: true) == .twoPane)
        #expect(BesideRules.mode(.single, paneDrawn: true) == .single)
        #expect(BesideRules.mode(.twoPane, paneDrawn: true) == .twoPane)
        for mode in [ThreadLayoutMode.single, .pager, .twoPane] {
            #expect(BesideRules.mode(mode, paneDrawn: false) == mode)
        }
    }

    @Test func `the pane's columns win over the hero's`() {
        let pane = TwoPaneColumns(hero: 635.5, gap: hairline, chat: 420)
        let got = BesideRules.columns(frame: .desk, hero: .board, mode: .twoPane, pane: pane, width: 1056, hairline: hairline, division: nil, fit: 400)
        #expect(got == pane)
    }

    @Test func `a file beside its chat takes the desktop's share in the desk`() {
        let got = BesideRules.columns(frame: .desk, hero: .item, mode: .twoPane, pane: nil, width: 1376, hairline: hairline, division: nil, fit: nil)
        #expect(got.chat == 420)
        #expect(got.hero == 1376 - hairline - 420)
        // With the panel open the document reads at 1,056 less the chat.
        let panel = BesideRules.columns(frame: .desk, hero: .item, mode: .twoPane, pane: nil, width: 1056, hairline: hairline, division: nil, fit: nil)
        #expect(panel.hero == 1056 - hairline - 420)
    }

    @Test func `a board in the desk and every hero outside it keep today's columns, the Duo's band included`() {
        let board = BesideRules.columns(frame: .desk, hero: .board, mode: .twoPane, pane: nil, width: 1056, hairline: hairline, division: nil, fit: 400)
        #expect(board == ThreadPose.columns(width: 1056, hairline: hairline, division: nil, fit: 400))
        let band = CGRect(x: 475, y: 0, width: 26, height: 700)
        for frame in [ShellFrame.stack, .split] {
            let item = BesideRules.columns(frame: frame, hero: .item, mode: .twoPane, pane: nil, width: 951, hairline: hairline, division: band, fit: nil)
            #expect(item == ThreadPose.columns(width: 951, hairline: hairline, division: band, fit: nil))
            #expect(item.gapIsDivision)
        }
    }

    // MARK: - the proof's note

    @Test func `the note is terminal once decided: diff, file, pushed or none; pending only while undecided`() {
        // The launch hook still waiting: pending, whatever stands.
        #expect(BesideRules.note(frame: .desk, hookWaiting: true, paneOpen: false, paneDrawn: false, hero: nil, mode: .single) == "pending")
        // The hook opened the diff as a push (no room): pushed.
        #expect(BesideRules.note(frame: .desk, pushed: true, paneOpen: false, paneDrawn: false, hero: nil, mode: .single) == "pushed")
        // The hook gave up, or nothing asked: none.
        #expect(BesideRules.note(frame: .desk, hookWaiting: false, paneOpen: false, paneDrawn: false, hero: nil, mode: .single) == "none")
        // A file the size pages (no room for two panes): none.
        #expect(BesideRules.note(frame: .desk, paneOpen: false, paneDrawn: false, hero: .item, mode: .pager) == "none")
        // Drawn beats waiting.
        #expect(BesideRules.note(frame: .desk, hookWaiting: true, paneOpen: true, paneDrawn: true, hero: nil, mode: .single) == "diff")
    }

    @Test func `the size decides pane or push: the upright 13-inch with its panel pushes, landscape stands`() {
        // 1,032 less a standing 320 pt panel is 712, under the 800 pt floor: the diff is the push, noted pushed.
        #expect(BesideRules.open(frame: .desk, window: 1032, panelShown: true) == .push)
        #expect(BesideRules.open(frame: .desk, window: 1376, panelShown: true) == .beside)
        #expect(BesideRules.open(frame: .desk, window: 1032, panelShown: false) == .beside)
    }

    @Test func `a diff open but not yet drawn is noted pending, never diff`() {
        #expect(BesideRules.note(frame: .desk, paneOpen: true, paneDrawn: false, hero: nil, mode: .single) == "pending")
        #expect(BesideRules.note(frame: .desk, paneOpen: true, paneDrawn: false, hero: .item, mode: .twoPane) == "pending")
        #expect(BesideRules.note(frame: .desk, paneOpen: true, paneDrawn: true, hero: nil, mode: .single) == "diff")
        #expect(BesideRules.note(frame: .split, paneOpen: true, paneDrawn: false, hero: nil, mode: .single) == "none")
    }

    @Test func `the note names the diff, a file at its share, or nothing`() {
        #expect(BesideRules.note(frame: .desk, paneOpen: true, paneDrawn: true, hero: .board, mode: .twoPane) == "diff")
        #expect(BesideRules.note(frame: .desk, paneOpen: true, paneDrawn: true, hero: nil, mode: .single) == "diff")
        #expect(BesideRules.note(frame: .desk, paneOpen: false, paneDrawn: false, hero: .item, mode: .twoPane) == "file")
        #expect(BesideRules.note(frame: .desk, paneOpen: false, paneDrawn: false, hero: .item, mode: .pager) == "none")
        #expect(BesideRules.note(frame: .split, paneOpen: false, paneDrawn: false, hero: .item, mode: .twoPane) == "none")
    }

    // MARK: - the card rule

    @Test func `a waiting card is one line on the board only in two panes in the desk`() {
        #expect(BesideRules.cardIsLine(frame: .desk, mode: .twoPane))
        #expect(!BesideRules.cardIsLine(frame: .desk, mode: .pager))
        #expect(!BesideRules.cardIsLine(frame: .desk, mode: .single))
        // The open Duo and a split window draw the card as now, in two panes or not.
        for frame in [ShellFrame.stack, .split] {
            for mode in [ThreadLayoutMode.single, .pager, .twoPane] {
                #expect(!BesideRules.cardIsLine(frame: frame, mode: mode))
            }
        }
    }

    @Test func `the launch hook's clock counts only time its target is on screen`() {
        var clock = BesideRules.HookClock()
        #expect(clock.remaining(at: 0) == nil)
        clock.shown(true, at: 100)
        #expect(clock.remaining(at: 100) == 30)
        // Hidden at 20 s of showing, back 15 s later: the 15 s hidden do not count.
        clock.shown(false, at: 120)
        #expect(clock.remaining(at: 135) == nil)
        #expect(!clock.expired(at: 135))
        clock.shown(true, at: 135)
        #expect(clock.elapsed(at: 135) == 20)
        #expect(clock.remaining(at: 140) == 5)
        #expect(!clock.expired(at: 145))
        #expect(clock.expired(at: 145.1))
        // Shown again while shown changes nothing.
        clock.shown(true, at: 140)
        #expect(clock.elapsed(at: 140) == 25)
    }

    @Test func `only the screen the launch opened, at the front of the selected tab, is the hook's target`() {
        func target(_ performs: Bool = true, _ focused: Bool = true, _ onScreen: Bool = true, _ pushed: Bool = false, _ route: String? = "box:t1",
                    launch: String? = "box:t1") -> Bool {
            BesideRules.isLaunchTarget(performsLaunchAction: performs, tabFocused: focused, onScreen: onScreen, pushedOver: pushed, routeThread: route,
                                       launchThread: launch, thread: "box:t1")
        }
        // Another thread opened later in the selected tab meets the rest of the test but was not the launch's.
        #expect(!target(launch: "box:t9"))
        #expect(!target(launch: nil))
        #expect(target())
        #expect(!target(false))
        #expect(!target(true, false))
        #expect(!target(true, true, false))
        #expect(!target(true, true, true, true))
        #expect(!target(true, true, true, false, "box:t2"))
        #expect(!target(true, true, true, false, nil))
    }

    // MARK: - the sides under a pushed diff

    @Test func `a pushed diff keeps the upright desk's sides: the panel stands, the list stays away`() {
        // The thread stands upright with its panel: one side at a time, the panel resting, the list away.
        let thread = DeskSides(list: true, panel: true, offered: true, guest: false, width: 1032)
        #expect(thread.shown.panel)
        #expect(!thread.shown.sidebar)
        #expect(thread.shown.detail == 712)
        // The diff pushed over it offers the thread's panel: the same sides, the same 712 pt column.
        let pushed = DeskSides(list: true, panel: true, offered: BesideRules.pushedDiffOffersPanel(frame: .desk), guest: false, width: 1032)
        #expect(pushed.shown == thread.shown)
        // What it did before: a page that offered no panel brought the list back and dropped the panel.
        let before = DeskSides(list: true, panel: true, offered: false, guest: false, width: 1032)
        #expect(before.shown.sidebar)
        #expect(!before.shown.panel)
        #expect(before.shown.detail != thread.shown.detail || before.shown.sidebar != thread.shown.sidebar)
    }

    @Test func `in landscape a pushed diff keeps both sides as the thread had them`() {
        let thread = DeskSides(list: true, panel: true, offered: true, guest: false, width: 1376)
        let pushed = DeskSides(list: true, panel: true, offered: BesideRules.pushedDiffOffersPanel(frame: .desk), guest: false, width: 1376)
        #expect(pushed.shown == thread.shown)
        #expect(!BesideRules.pushedDiffOffersPanel(frame: .split))
    }

    @Test func `the pushed diff's file is its Changes row in the panel's spelling`() {
        #expect(BesideRules.chosenFile(path: "/repo/src/a.swift", root: "/repo") == "src/a.swift")
        #expect(BesideRules.chosenFile(path: "./src/a.swift", root: "/repo") == "src/a.swift")
        #expect(BesideRules.chosenFile(path: "src//a.swift", root: nil) == "src/a.swift")
        let files = ThreadChanges.files([ThreadChanges.Edit(path: "/repo/src/a.swift", additions: 2, deletions: 1, seq: 4)], root: "/repo")
        #expect(files.first?.path == BesideRules.chosenFile(path: "src/a.swift", root: "/repo"))
    }

    // MARK: - the pushed diff's own panel

    @Test func `the pushed diff's Changes keeps its file even when the source lists none`() {
        let active = ThreadChanges.File(path: "src/b.swift", additions: 3, deletions: 1, seq: 9)
        #expect(BesideRules.pushedFiles([], active: active) == [active])
        let a = ThreadChanges.File(path: "src/a.swift", additions: 1, deletions: 0, seq: 2)
        let c = ThreadChanges.File(path: "src/c.swift", additions: 1, deletions: 0, seq: 5)
        #expect(BesideRules.pushedFiles([a, c], active: active).map(\.path) == ["src/a.swift", "src/b.swift", "src/c.swift"])
        // Already listed: the list as the source has it, never twice.
        let listed = ThreadChanges.File(path: "src/b.swift", additions: 5, deletions: 2, seq: 11)
        #expect(BesideRules.pushedFiles([a, listed], active: active) == [a, listed])
    }

    @Test func `a pick in the pushed diff's panel replaces the push at every width and keeps a same-file model`() throws {
        final class Model {}
        var slot = BesideSlot<String, Model>()
        slot.tap("a.ts", answer: .push, make: Model.init)
        let first = try #require(slot.pushed?.model)
        // Another file: replaced in the push, never moved to a pane, whatever the window now holds.
        slot.replacePush("b.ts", make: Model.init)
        #expect(slot.pane == nil)
        #expect(slot.pushed?.diff == "b.ts")
        #expect(slot.pushed?.model !== first)
        // The same file again: its model stays.
        let second = try #require(slot.pushed?.model)
        slot.replacePush("b.ts", make: Model.init)
        #expect(slot.pushed?.model === second)
    }

    @Test func `a pane moving from one navigator to another tells both, each once`() {
        final class Nav {}
        let a = Nav(), b = Nav()
        #expect(BesideRules.navigatorsToTell(leaving: ObjectIdentifier(a), joining: ObjectIdentifier(b)) == [ObjectIdentifier(a), ObjectIdentifier(b)])
        #expect(BesideRules.navigatorsToTell(leaving: ObjectIdentifier(a), joining: ObjectIdentifier(a)) == [ObjectIdentifier(a)])
        #expect(BesideRules.navigatorsToTell(leaving: nil, joining: ObjectIdentifier(b)) == [ObjectIdentifier(b)])
        #expect(BesideRules.navigatorsToTell(leaving: ObjectIdentifier(a), joining: nil) == [ObjectIdentifier(a)])
    }

    // MARK: - the item a launch asks for

    @Test func `the asked item is picked by kind, then by title, and waited for when absent`() {
        let items = [("doc", "Spring LAN floor plan"), ("pdf", "Sign-up sheet"), ("pdf", "Seating")]
        func pick(_ want: String?) -> String? {
            BesideRules.pickItem(items, want: want, kind: { $0.0 }, title: { $0.1 })?.1
        }
        #expect(pick("pdf") == "Sign-up sheet")
        #expect(pick("floor") == "Spring LAN floor plan")
        #expect(pick(nil) == "Spring LAN floor plan")
        #expect(pick("") == "Spring LAN floor plan")
        // No kind of that name: a title that holds it.
        #expect(pick("sheet") == "Sign-up sheet")
        // Asked and not there yet: nothing, never another item.
        #expect(pick("deck") == nil)
        #expect(BesideRules.pickItem([("doc", "A")], want: "pdf", kind: { $0.0 }, title: { $0.1 }) == nil)
    }


    // MARK: - the ledger

    private final class Thing {}

    @Test func `two screens of one thread in one navigator: one leaving never takes back the other's pane`() {
        let navigator = Thing(), visible = Thing(), hidden = Thing()
        let owner = ObjectIdentifier(navigator)
        var ledger = BesideRules.Ledger()
        // The visible screen opens its pane; a second screen of the same thread (restored at launch) says it has none.
        ledger.set(true, owner: owner, environmentId: "box", sessionId: "t1", holder: ObjectIdentifier(visible))
        ledger.set(false, owner: owner, environmentId: "box", sessionId: "t1", holder: ObjectIdentifier(hidden))
        #expect(ledger.isOpen(owner: owner, environmentId: "box", sessionId: "t1"))
        // Both open, then one leaves: still open; the last leaves: closed.
        ledger.set(true, owner: owner, environmentId: "box", sessionId: "t1", holder: ObjectIdentifier(hidden))
        ledger.set(false, owner: owner, environmentId: "box", sessionId: "t1", holder: ObjectIdentifier(visible))
        #expect(ledger.isOpen(owner: owner, environmentId: "box", sessionId: "t1"))
        ledger.set(false, owner: owner, environmentId: "box", sessionId: "t1", holder: ObjectIdentifier(hidden))
        #expect(!ledger.isOpen(owner: owner, environmentId: "box", sessionId: "t1"))
        #expect(ledger == BesideRules.Ledger())
    }

    @Test func `the ledger answers per navigator and per thread, and forgets a pane taken back`() {
        let navigator = Thing(), other = Thing(), screen = Thing()
        var ledger = BesideRules.Ledger()
        ledger.set(true, owner: ObjectIdentifier(navigator), environmentId: "box", sessionId: "t1", holder: ObjectIdentifier(screen))
        #expect(ledger.isOpen(owner: ObjectIdentifier(navigator), environmentId: "box", sessionId: "t1"))
        // Another tab's navigator, another host, another thread: not open.
        #expect(!ledger.isOpen(owner: ObjectIdentifier(other), environmentId: "box", sessionId: "t1"))
        #expect(!ledger.isOpen(owner: ObjectIdentifier(navigator), environmentId: "mac", sessionId: "t1"))
        #expect(!ledger.isOpen(owner: ObjectIdentifier(navigator), environmentId: "box", sessionId: "t2"))
        ledger.set(false, owner: ObjectIdentifier(navigator), environmentId: "box", sessionId: "t1", holder: ObjectIdentifier(screen))
        #expect(!ledger.isOpen(owner: ObjectIdentifier(navigator), environmentId: "box", sessionId: "t1"))
        #expect(ledger == BesideRules.Ledger())
    }
}
