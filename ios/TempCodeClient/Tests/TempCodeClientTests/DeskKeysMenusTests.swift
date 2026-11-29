import Foundation
import Testing
@testable import TempCodeClient

/// The scene's menus from the key table: what each menu holds, when a command answers its key or yields it, the
/// context made from the window's facts, where Back and the strip's keys go, and the list helper's marks
/// (docs/IOS-DESIGN.md "Keyboard").
@Suite struct DeskKeysMenusTests {
    private typealias Act = DeskKey.Act

    // MARK: - the menus

    @Test func `the menus are the table's menu rows, in the bar's order, with ⌘, off`() {
        let off = DeskKeys.Flags(settingsKey: false)
        let menus = DeskKeys.menus(off)
        #expect(menus.map(\.menu) == [.file, .view, .go, .thread])
        let menuRows = DeskKeys.table(off).filter { $0.handler == .menu }
        #expect(menus.flatMap(\.rows).count == menuRows.count)
        for (menu, rows) in menus { #expect(rows == menuRows.filter { $0.menu == menu }, "\(menu)") }
        #expect(menus.first { $0.menu == .go }?.rows.last?.id == .settings)
        #expect(menus.first { $0.menu == .go }?.rows.last?.key == nil)
        #expect(!menus.flatMap(\.rows).contains { [.listUp, .listDown, .listOpen, .send, .newLine].contains($0.id) })
    }

    @Test func `with ⌘, proven, Settings is the app menu's with its key, and so are the shipped flags`() {
        #expect(DeskKeys.menus().map(\.menu) == [.app, .file, .view, .go, .thread])
        let menus = DeskKeys.menus(.asWritten)
        #expect(menus.map(\.menu) == [.app, .file, .view, .go, .thread])
        #expect(menus.first?.rows.map(\.id) == [.settings])
        #expect(menus.first?.rows.first?.key == "⌘,")
    }

    // MARK: - a command answers its key, or yields it

    @Test func `a command answers when the screen can act and nothing in front takes its key`() {
        let desk = DeskKeyContext(frame: .desk, offersPanel: true, workOn: true, canGoBack: true)
        for act in [Act.newThread, .search, .searchWork, .toggleSidebar, .togglePanel, .back, .today, .computers, .goHome, .goWork, .goInbox, .settings] {
            #expect(DeskKeys.commandEnabled(act, in: desk), "\(act)")
        }
    }

    @Test func `⌘N is Files' New while its button stands in front, else New Thread, through one binding`() {
        let files = DeskKeyContext(filesInFront: true, canStartThread: false)
        #expect(DeskKeys.newTarget(files) == .files)
        #expect(DeskKeys.commandEnabled(.newThread, in: files))
        #expect(DeskKeys.title(DeskKeys.row(.newThread), in: files) == "New")
        let thread = DeskKeyContext()
        #expect(DeskKeys.newTarget(thread) == .thread)
        #expect(DeskKeys.title(DeskKeys.row(.newThread), in: thread) == "New Thread")
        #expect(DeskKeys.newTarget(DeskKeyContext(canStartThread: false)) == nil)
        #expect(DeskKeys.newTarget(DeskKeyContext(sheetUp: true, filesInFront: true)) == nil)
        #expect(DeskKeys.commandEnabled(.search, in: files))
    }

    @Test func `a hosted editor keeps ⌘B, ⌘K, ⇧⌘K and ⌘[: those commands yield, the rest answer`() {
        let editing = DeskKeyContext(frame: .desk, offersPanel: true, hostedEditorHasKeys: true, workOn: true, canGoBack: true)
        for act in [Act.toggleSidebar, .search, .searchWork, .back] {
            #expect(!DeskKeys.commandEnabled(act, in: editing), "\(act)")
        }
        for act in [Act.newThread, .togglePanel, .today, .computers] {
            #expect(DeskKeys.commandEnabled(act, in: editing), "\(act)")
        }
    }

    @Test func `Escape shuts the front sheet first, yields to search, a mention list and the keyboard, then shuts the pane`() {
        #expect(DeskKeys.closeTarget(DeskKeyContext(paneBeside: true, sheetUp: true, searchFieldFocused: true)) == .sheet)
        #expect(DeskKeys.commandEnabled(.close, in: DeskKeyContext(sheetUp: true)))
        for held in [DeskKeyContext(paneBeside: true, searchFieldFocused: true), DeskKeyContext(paneBeside: true, mentionListOpen: true), DeskKeyContext(paneBeside: true, softwareKeyboardUp: true)] {
            #expect(DeskKeys.closeTarget(held) == nil)
            #expect(!DeskKeys.commandEnabled(.close, in: held))
        }
        #expect(DeskKeys.closeTarget(DeskKeyContext(paneBeside: true)) == .pane)
        #expect(DeskKeys.closeTarget(DeskKeyContext()) == nil)
        #expect(!DeskKeys.commandEnabled(.close, in: DeskKeyContext(frame: .stack, sheetUp: true)))
    }

    @Test func `in a stack no command answers: the keys are the desk's and the split's`() {
        let stack = DeskKeyContext(frame: .stack, offersPanel: true, workOn: true, canGoBack: true)
        for row in DeskKeys.menus().flatMap(\.rows) {
            #expect(!DeskKeys.commandEnabled(row.id, in: stack), "\(row.id)")
        }
        #expect(DeskKeys.commandEnabled(.newThread, in: DeskKeyContext(frame: .split)))
    }

    @Test func `the sidebar key needs the shell's press: the Inbox has none`() {
        #expect(!DeskKeys.enabled(.toggleSidebar, in: DeskKeyContext.of(DeskKeyFacts(frame: .desk, sidebarPress: false))))
        #expect(DeskKeys.enabled(.toggleSidebar, in: DeskKeyContext.of(DeskKeyFacts(frame: .desk))))
    }

    @Test func `under a sheet no command answers but Close, which shuts it`() {
        let sheet = DeskKeyContext(threadOnScreen: true, inStrip: true, stripCount: 9, offersPanel: true, paneBeside: true, sheetUp: true, workOn: true, canGoBack: true)
        for row in DeskKeys.menus().flatMap(\.rows) {
            #expect(DeskKeys.commandEnabled(row.id, in: sheet) == (row.id == .close), "\(row.id)")
        }
    }

    @Test func `New Thread needs a workspace that can take one`() {
        #expect(!DeskKeys.commandEnabled(.newThread, in: DeskKeyContext.of(DeskKeyFacts(canStartThread: false))))
        #expect(DeskKeys.commandEnabled(.newThread, in: DeskKeyContext.of(DeskKeyFacts())))
    }

    // MARK: - the context from the window's facts

    @Test func `the context is the facts, read one for one`() {
        let facts = DeskKeyFacts(frame: .split, detailStack: 1, workOn: true, sheets: 0, holders: [.hostedEditor, .screen, .mentionList], threadOnScreen: true, paneBeside: true, offersPanel: true, strip: ["a", "b", "c"], stripSelected: "b")
        let c = DeskKeyContext.of(facts)
        #expect(c == DeskKeyContext(frame: .split, threadOnScreen: true, inStrip: true, stripCount: 3, offersPanel: true, paneBeside: true, hostedEditorHasKeys: true, mentionListOpen: true, workOn: true, filesInFront: true, canGoBack: true))
    }

    @Test func `a sheet counted is a sheet up; none is none`() {
        #expect(DeskKeyContext.of(DeskKeyFacts(sheets: 2)).sheetUp)
        #expect(!DeskKeyContext.of(DeskKeyFacts()).sheetUp)
    }

    @Test func `no strip is no strip; a thread the strip does not hold counts as its draft`() {
        let bare = DeskKeyContext.of(DeskKeyFacts(threadOnScreen: true))
        #expect(!bare.inStrip && bare.stripCount == 0 && bare.threadOnScreen)
        let outside = DeskKeyContext.of(DeskKeyFacts(threadOnScreen: true, strip: ["a"], stripSelected: "z"))
        #expect(!outside.threadOnScreen)
        #expect(DeskKeys.enabled(.nextThread, in: outside))
        let draft = DeskKeyContext.of(DeskKeyFacts(strip: ["a", "b"]))
        #expect(draft.inStrip && draft.stripCount == 2 && !draft.threadOnScreen)
    }

    // MARK: - Back

    @Test func `Back pops the front screen's own push before any stack`() {
        #expect(DeskKeys.back(front: true, detailStack: 2, sidebar: 3) == .front)
        #expect(DeskKeys.back(front: true, detailStack: 0, sidebar: 0) == .front)
        #expect(DeskKeyContext.of(DeskKeyFacts(frontBack: true)).canGoBack)
        // A push in the detail is never passed over for the sidebar.
        #expect(DeskKeys.back(front: false, detailStack: 1, sidebar: 4) == .detail)
    }

    @Test func `Back pops the detail's stack first, then the sidebar's, else nothing`() {
        #expect(DeskKeys.back(detailStack: 2, sidebar: 1) == .detail)
        #expect(DeskKeys.back(detailStack: 0, sidebar: 1) == .sidebar)
        #expect(DeskKeys.back(detailStack: 0, sidebar: 0) == nil)
        #expect(DeskKeyContext.of(DeskKeyFacts(sidebarDepth: 1)).canGoBack)
        #expect(!DeskKeyContext.of(DeskKeyFacts()).canGoBack)
    }

    // MARK: - the strip's keys

    private let ids = ["a", "b", "c"]

    @Test func `Next and Previous go round the strip`() {
        #expect(DeskKeys.stripTarget(.nextThread, ids: ids, selected: "a") == "b")
        #expect(DeskKeys.stripTarget(.nextThread, ids: ids, selected: "c") == "a")
        #expect(DeskKeys.stripTarget(.previousThread, ids: ids, selected: "a") == "c")
        #expect(DeskKeys.stripTarget(.previousThread, ids: ids, selected: "b") == "a")
    }

    @Test func `from the draft Next is the first and Previous the last`() {
        #expect(DeskKeys.stripTarget(.nextThread, ids: ids, selected: nil) == "a")
        #expect(DeskKeys.stripTarget(.previousThread, ids: ids, selected: nil) == "c")
        #expect(DeskKeys.stripTarget(.nextThread, ids: ids, selected: "z") == "a")
    }

    @Test func `Thread n is the nth, Last the last, and a move to the thread on screen is none`() {
        #expect(DeskKeys.stripTarget(.thread2, ids: ids, selected: "a") == "b")
        #expect(DeskKeys.stripTarget(.thread4, ids: ids, selected: "a") == nil)
        #expect(DeskKeys.stripTarget(.lastThread, ids: ids, selected: "a") == "c")
        #expect(DeskKeys.stripTarget(.thread1, ids: ids, selected: "a") == nil)
        #expect(DeskKeys.stripTarget(.nextThread, ids: ["a"], selected: "a") == nil)
        #expect(DeskKeys.stripTarget(.nextThread, ids: [], selected: nil) == nil)
        #expect(DeskKeys.stripTarget(.back, ids: ids, selected: "a") == nil)
    }

    // MARK: - ↑, ↓ and Return in a list

    @Test func `↓ marks the first with nothing marked, ↑ the last`() {
        #expect(ListMove.mark(.down, from: nil, in: ids) == "a")
        #expect(ListMove.mark(.up, from: nil, in: ids) == "c")
        #expect(ListMove.mark(.down, from: nil as String?, in: []) == nil)
    }

    @Test func `the mark moves one row and holds at the ends`() {
        #expect(ListMove.mark(.down, from: "a", in: ids) == "b")
        #expect(ListMove.mark(.up, from: "b", in: ids) == "a")
        #expect(ListMove.mark(.up, from: "a", in: ids) == "a")
        #expect(ListMove.mark(.down, from: "c", in: ids) == "c")
    }

    @Test func `a mark the list lost is as none, and Return opens only a row it holds`() {
        #expect(ListMove.mark(.down, from: "z", in: ids) == "a")
        #expect(ListMove.open("b", in: ids) == "b")
        #expect(ListMove.open("z", in: ids) == nil)
        #expect(ListMove.open(nil as String?, in: ids) == nil)
    }

    // MARK: - the fix round

    @Test func `a list hears its keys plain alone`() {
        #expect(ListMove.key(.up, modifiers: []) == .step(.up))
        #expect(ListMove.key(.down, modifiers: []) == .step(.down))
        #expect(ListMove.key(.return, modifiers: []) == .open)
        #expect(ListMove.key(.return, modifiers: [.command]) == nil)
        #expect(ListMove.key(.down, modifiers: [.shift]) == nil)
        #expect(ListMove.key(.up, modifiers: [.option]) == nil)
        #expect(ListMove.key(.escape, modifiers: []) == nil)
    }

    @Test func `Return sends only when the field's marks are read clear`() {
        func act(_ marks: DeskKeys.FieldMarks, _ modifiers: KeyCombo.Modifiers = [.command]) -> DeskKeys.ReturnAct {
            DeskKeys.returnAct(key: .return, modifiers: modifiers, phase: .down, hardware: true, marks: marks, mentionListOpen: false, returnSends: false, canSend: true)
        }
        #expect(act(.clear) == .send)
        #expect(act(.marked) == .system)
        #expect(act(.unknown) == .system)
        #expect(act(.clear, []) == .system)
    }

    @Test func `Files is in front by its routes`() {
        #expect(DeskKeys.filesInFront(sidebarFiles: false, detail: .files, detailPushed: false))
        #expect(!DeskKeys.filesInFront(sidebarFiles: false, detail: .files, detailPushed: true))
        #expect(DeskKeys.filesInFront(sidebarFiles: true, detail: nil, detailPushed: false))
        #expect(DeskKeys.filesInFront(sidebarFiles: true, detail: .file, detailPushed: false))
        #expect(!DeskKeys.filesInFront(sidebarFiles: true, detail: .other, detailPushed: false))
        #expect(!DeskKeys.filesInFront(sidebarFiles: false, detail: nil, detailPushed: false))
        // A Files list behind a hidden sidebar is not in front: New Thread keeps the key.
        #expect(!DeskKeys.filesInFront(sidebarFiles: true, sidebarShown: false, detail: nil, detailPushed: false))
        #expect(DeskKeys.filesInFront(sidebarFiles: false, sidebarShown: false, detail: .files, detailPushed: false))
        let files = DeskKeyContext.of(DeskKeyFacts(holders: [.screen]))
        #expect(DeskKeys.newTarget(files) == .files)
    }

    @Test func `a key that lands in a hidden list brings it on screen first, never by his toggle`() {
        #expect(DeskKeys.reveal(listShown: true, deskPress: .guest(true)) == nil)
        #expect(DeskKeys.reveal(listShown: false, deskPress: .guest(true)) == .guest)
        #expect(DeskKeys.reveal(listShown: false, deskPress: .toggle(true)) == .landing)
        #expect(DeskKeys.reveal(listShown: false, deskPress: nil) == .landing)
        #expect(DeskKeys.reveal(listShown: false, deskPress: .guest(false)) == .landing)
    }

    @Test func `no row is marked until a hardware arrow is pressed in the list`() {
        let ids = ["a", "b", "c"]
        // Appearing, taking focus and the pointer never mark a row.
        var marked: String? = nil
        for event in [ListMove.Event.appeared, .focused, .pointer, .key(.open)] {
            marked = ListMove.marked(after: event, marked: marked, in: ids)
            #expect(marked == nil, "\(event)")
        }
        // The first arrow marks; the pointer and Return keep it.
        marked = ListMove.marked(after: .key(.step(.down)), marked: marked, in: ids)
        #expect(marked == "a")
        #expect(ListMove.marked(after: .pointer, marked: marked, in: ids) == "a")
        #expect(ListMove.marked(after: .focused, marked: marked, in: ids) == "a")
        #expect(ListMove.marked(after: .key(.open), marked: marked, in: ids) == "a")
        // A touch, focus leaving or the list coming back takes it away.
        for event in [ListMove.Event.touched, .focusLost, .appeared] {
            #expect(ListMove.marked(after: event, marked: marked, in: ids) == nil, "\(event)")
        }
    }

    // MARK: - the third review

    @Test func `over a wide route a key reveals the list by that route's own override, never a landing`() {
        #expect(DeskKeys.reveal(listShown: false, deskPress: nil, wide: true) == .routeOverride)
        #expect(DeskKeys.reveal(listShown: false, deskPress: .toggle(true), wide: true) == .routeOverride)
        #expect(DeskKeys.reveal(listShown: false, deskPress: .guest(true), wide: true) == .guest)
        #expect(DeskKeys.reveal(listShown: false, deskPress: nil, wide: false) == .landing)
        #expect(DeskKeys.reveal(listShown: true, deskPress: nil, wide: true) == nil)
    }

    @Test func `Escape goes to what is truly in front: an uncounted prompt over a counted sheet takes it`() {
        #expect(DeskKeys.closeTarget(DeskKeyContext(paneBeside: true, sheetUp: true, frontUncounted: true)) == .front)
        #expect(DeskKeys.closeTarget(DeskKeyContext(frontUncounted: true)) == .front)
        #expect(DeskKeys.closeTarget(DeskKeyContext(paneBeside: true, sheetUp: true)) == .sheet)
        #expect(DeskKeys.commandEnabled(.close, in: DeskKeyContext(sheetUp: true, frontUncounted: true)))
    }

    @Test func `a list's keys walk only the rows whose tap opens something, in order`() {
        let rows = [(id: "h", opens: false), (id: "a", opens: true), (id: "x", opens: false), (id: "b", opens: true)]
        #expect(ListMove.keyed(rows, id: \.id, takes: \.opens) == ["a", "b"])
        #expect(ListMove.keyed([(id: String, opens: Bool)](), id: \.id, takes: \.opens).isEmpty)
    }

    @Test func `the window's arrows and Return go to a list only when one is on screen and nothing holds them`() {
        #expect(ListMove.keysGoToList(DeskKeyContext(), hasList: true))
        #expect(!ListMove.keysGoToList(DeskKeyContext(), hasList: false))
        #expect(!ListMove.keysGoToList(DeskKeyContext(frame: .stack), hasList: true))
        #expect(!ListMove.keysGoToList(DeskKeyContext(sheetUp: true), hasList: true))
        for held in [DeskKeyContext(fieldHasKeys: true), DeskKeyContext(hostedEditorHasKeys: true), DeskKeyContext(searchFieldFocused: true), DeskKeyContext(mentionListOpen: true)] {
            #expect(!ListMove.keysGoToList(held, hasList: true))
        }
    }

    @Test func `a row draws one fill: pressed over selected over marked over hovered`() {
        #expect(RowFill.of(pressed: true, selected: true, marked: true, hovered: true) == .press)
        #expect(RowFill.of(pressed: false, selected: true, marked: true, hovered: true) == .selected)
        #expect(RowFill.of(pressed: false, selected: false, marked: true, hovered: true) == .mark)
        #expect(RowFill.of(pressed: false, selected: false, marked: false, hovered: true) == .hover)
        #expect(RowFill.of(pressed: false, selected: false, marked: false, hovered: false) == nil)
        #expect(RowFill.of(pressed: true, selected: false, marked: false, hovered: false) == .press)
    }
}
