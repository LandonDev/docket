import Foundation
import Testing
@testable import TempCodeClient

/// The iPad's keys (docs/IOS-DESIGN.md "Keyboard"): the plan's table as data, who hears a key first, when each
/// act can be done, and what Return does in the composer.
@Suite struct DeskKeysTests {
    private typealias Act = DeskKey.Act

    private func key(_ act: Act, _ flags: DeskKeys.Flags = .asWritten) -> String? { DeskKeys.row(act, flags).key?.text }

    // MARK: - the table

    @Test func `the table is the plan's, row by row`() {
        let expected: [(Act, DeskKey.Menu?, String?, String?)] = [
            (.newThread, .file, "⌘N", nil),
            (.search, .go, "⌘K", nil),
            (.searchWork, .go, "⇧⌘K", nil),
            (.toggleSidebar, .view, "⌘B", nil),
            (.togglePanel, .view, "⇧⌘R", nil),
            (.nextThread, .thread, "⇧⌘]", "⌃Tab"),
            (.previousThread, .thread, "⇧⌘[", "⌃⇧Tab"),
            (.thread1, .thread, "⌘1", nil), (.thread2, .thread, "⌘2", nil), (.thread3, .thread, "⌘3", nil),
            (.thread4, .thread, "⌘4", nil), (.thread5, .thread, "⌘5", nil), (.thread6, .thread, "⌘6", nil),
            (.thread7, .thread, "⌘7", nil), (.thread8, .thread, "⌘8", nil),
            (.lastThread, .thread, "⌘9", nil),
            (.back, .go, "⌘[", nil),
            (.today, .go, "⇧⌘T", nil),
            (.computers, .go, "⇧⌘L", nil),
            (.goHome, .go, nil, nil), (.goWork, .go, nil, nil), (.goInbox, .go, nil, nil),
            (.settings, .app, "⌘,", nil),
            (.close, .view, "⎋", nil),
            (.listUp, nil, "↑", nil), (.listDown, nil, "↓", nil), (.listOpen, nil, "↩", nil),
            (.send, nil, "↩", nil), (.newLine, nil, "⇧↩", nil),
        ]
        #expect(DeskKeys.table(.asWritten).map(\.id) == expected.map(\.0))
        #expect(DeskKeys.table(.asWritten) == DeskKeys.rows)
        #expect(Set(DeskKeys.table().map(\.id)) == Set(Act.allCases))
        for (act, menu, first, second) in expected {
            let row = DeskKeys.row(act, .asWritten)
            #expect(row.menu == menu, "\(act)")
            #expect(row.key?.text == first, "\(act)")
            #expect(row.second?.text == second, "\(act)")
        }
    }

    @Test func `the menus hold the shell's acts; the list helper and the composer bind their own`() {
        for row in DeskKeys.table(.asWritten) {
            switch row.id {
            case .listUp, .listDown, .listOpen: #expect(row.handler == .list && row.menu == nil)
            case .send, .newLine: #expect(row.handler == .composer && row.menu == nil)
            default: #expect(row.handler == .menu && row.menu != nil, "\(row.id)")
            }
        }
    }

    @Test func `no row has ⌘W, which is the system's`() {
        for flags in [DeskKeys.Flags.asWritten, DeskKeys.Flags(settingsKey: false, returnSends: false)] {
            #expect(!DeskKeys.table(flags).flatMap(\.keys).contains("⌘W"))
        }
    }

    @Test func `no key is bound twice in one scope, under either flag`() {
        for flags in [DeskKeys.Flags.asWritten, DeskKeys.Flags(settingsKey: false, returnSends: false)] {
            for handler in [DeskKey.Handler.menu, .list, .composer] {
                let keys = DeskKeys.table(flags).filter { $0.handler == handler }.flatMap(\.keys)
                #expect(Set(keys).count == keys.count, "\(handler)")
            }
        }
    }

    @Test func `the eight shortcuts the app has are listed`() {
        #expect(DeskKeys.existing.count == 8)
        #expect(DeskKeys.existing.map(\.key.text) == ["⌘P", "⌘N", "⌘N", "⌘↩", "⌘↩", "⌘↩", "⌘↩", "⌘Z"])
    }

    @Test func `no menu key collides with a screen's own but ⌘N, which Files keeps while it is in front`() {
        for flags in [DeskKeys.Flags.asWritten, DeskKeys.Flags(settingsKey: false, returnSends: false)] {
            let menuKeys = DeskKeys.table(flags).filter { $0.handler == .menu }
            for existing in DeskKeys.existing {
                let clashes = menuKeys.filter { $0.keys.contains(existing.key) }.map(\.id)
                #expect(clashes == (existing.key == "⌘N" ? [.newThread] : []), "\(existing.file)")
            }
        }
        // The rule that names it: with Files in front its screen hears ⌘N.
        #expect(DeskKeys.hearer(of: .newThread, in: DeskKeyContext(filesInFront: true)) == .screen)
        #expect(DeskKeys.hearer(of: .newThread, in: DeskKeyContext()) == .shell)
        #expect(DeskKeys.enabled(.newThread, in: DeskKeyContext(filesInFront: true)))
    }

    @Test func `every key in the table reads back as it is written`() {
        for key in DeskKeys.table(.asWritten).flatMap(\.keys) + DeskKeys.table(.init(settingsKey: false, returnSends: false)).flatMap(\.keys) {
            #expect(KeyCombo(parsing: key.text) == key)
        }
        #expect(KeyCombo(parsing: "⌃⇧Tab") == KeyCombo(.tab, [.control, .shift]))
        #expect(KeyCombo(parsing: "⌘N") == KeyCombo(.character("n"), .command))
        #expect(KeyCombo(parsing: "⌘") == nil)
        #expect(KeyCombo(parsing: "⌘Return") == nil)
    }

    // MARK: - the spike's flags

    @Test func `settingsKey is on, and with it off Settings sits in the Go menu with no key`() {
        // The key run proved the app's ⌘, opens Docket's Settings ahead of the system's.
        #expect(DeskKeys.Flags().settingsKey)
        #expect(DeskKeys.Flags.asWritten.settingsKey)
        let off = DeskKeys.row(.settings, .init(settingsKey: false))
        #expect(off.menu == .go)
        #expect(off.key == nil)
        #expect(DeskKeys.row(.settings, .asWritten).menu == .app)
        // With no flags named the table is the shipped one: Settings in the app menu on ⌘,, ⌘Return to send.
        #expect(DeskKeys.row(.settings).menu == .app)
        #expect(DeskKeys.row(.settings).key?.text == "⌘,")
        #expect(DeskKeys.row(.send).key?.text == "⌘↩")
    }

    @Test func `with returnSends off, ⌘Return sends and Return is the system's`() {
        // The spike's decision 4: off until a hardware Return and marked text are proven in the composer.
        #expect(!DeskKeys.Flags().returnSends)
        #expect(DeskKeys.Flags.asWritten.returnSends)
        let off = DeskKeys.Flags(returnSends: false)
        #expect(key(.send, off) == "⌘↩")
        #expect(key(.newLine, off) == nil)
        #expect(key(.send) == "↩")
        #expect(key(.newLine) == "⇧↩")
    }

    // MARK: - who hears a key first

    @Test func `the precedence runs from a sheet to the shell`() {
        #expect(DeskKeys.precedence == [.sheet, .field, .hostedEditor, .searchField, .mentionList, .softwareKeyboard, .screen, .shell])
        #expect(Set(DeskKeys.precedence) == Set(KeyHolder.allCases))
    }

    @Test func `a sheet hears a key before anything else`() {
        let all = DeskKeyContext(sheetUp: true, fieldHasKeys: true, hostedEditorHasKeys: true, searchFieldFocused: true, mentionListOpen: true, softwareKeyboardUp: true, filesInFront: true)
        for act in Act.allCases where DeskKeys.row(act, .asWritten).key != nil {
            #expect(DeskKeys.hearer(of: act, in: all) == .sheet, "\(act)")
        }
    }

    @Test func `a hosted editor keeps ⌘B, ⌘K and ⌘[, and the shell keeps the rest`() {
        let editing = DeskKeyContext(hostedEditorHasKeys: true)
        #expect(DeskKeys.hearer(of: .toggleSidebar, in: editing) == .hostedEditor)
        #expect(DeskKeys.hearer(of: .search, in: editing) == .hostedEditor)
        #expect(DeskKeys.hearer(of: .back, in: editing) == .hostedEditor)
        #expect(DeskKeys.hearer(of: .togglePanel, in: editing) == .shell)
        #expect(DeskKeys.hearer(of: .thread1, in: editing) == .shell)
    }

    @Test func `Escape closes only after search, a mention list and the keyboard have had it`() {
        #expect(DeskKeys.hearer(of: .close, in: DeskKeyContext(searchFieldFocused: true)) == .searchField)
        #expect(DeskKeys.hearer(of: .close, in: DeskKeyContext(mentionListOpen: true)) == .mentionList)
        #expect(DeskKeys.hearer(of: .close, in: DeskKeyContext(softwareKeyboardUp: true)) == .softwareKeyboard)
        #expect(DeskKeys.hearer(of: .close, in: DeskKeyContext(searchFieldFocused: true, mentionListOpen: true)) == .searchField)
        #expect(DeskKeys.hearer(of: .close, in: DeskKeyContext(paneBeside: true)) == .shell)
    }

    @Test func `a field being edited keeps the arrows and Return from the lists`() {
        #expect(DeskKeys.hearer(of: .listDown, in: DeskKeyContext(fieldHasKeys: true)) == .field)
        #expect(DeskKeys.hearer(of: .listOpen, in: DeskKeyContext(mentionListOpen: true)) == .mentionList)
        #expect(DeskKeys.hearer(of: .listUp, in: DeskKeyContext()) == .shell)
    }

    @Test func `the composer's Return goes to an open mention list first`() {
        #expect(DeskKeys.hearer(of: .send, in: DeskKeyContext(fieldHasKeys: true, mentionListOpen: true)) == .mentionList)
        #expect(DeskKeys.hearer(of: .send, in: DeskKeyContext(fieldHasKeys: true)) == .shell)
    }

    // MARK: - when each act can be done

    private let base = DeskKeyContext()

    @Test func `a sheet up disables every act under it but Close`() {
        let sheet = DeskKeyContext(threadOnScreen: true, inStrip: true, stripCount: 9, offersPanel: true, sheetUp: true, fieldHasKeys: true, workOn: true, canGoBack: true)
        for act in Act.allCases {
            #expect(DeskKeys.enabled(act, in: sheet) == (act == .close), "\(act)")
        }
    }

    @Test func `the acts any screen can do are on`() {
        for act in [Act.newThread, .search, .computers, .goHome, .goInbox, .settings, .listUp, .listDown, .listOpen] {
            #expect(DeskKeys.enabled(act, in: base), "\(act)")
        }
    }

    @Test func `Work's acts need Work on`() {
        for act in [Act.searchWork, .today, .goWork] {
            #expect(!DeskKeys.enabled(act, in: base), "\(act)")
            #expect(DeskKeys.enabled(act, in: DeskKeyContext(workOn: true)), "\(act)")
        }
    }

    @Test func `the sidebar key needs a sidebar: never in a stack`() {
        #expect(DeskKeys.enabled(.toggleSidebar, in: DeskKeyContext(frame: .desk)))
        #expect(DeskKeys.enabled(.toggleSidebar, in: DeskKeyContext(frame: .split)))
        #expect(!DeskKeys.enabled(.toggleSidebar, in: DeskKeyContext(frame: .stack)))
    }

    @Test func `the panel key needs the desk and a screen with a panel`() {
        #expect(DeskKeys.enabled(.togglePanel, in: DeskKeyContext(frame: .desk, offersPanel: true)))
        #expect(!DeskKeys.enabled(.togglePanel, in: DeskKeyContext(frame: .desk, offersPanel: false)))
        #expect(!DeskKeys.enabled(.togglePanel, in: DeskKeyContext(frame: .split, offersPanel: true)))
    }

    @Test func `next and previous need another thread in the strip to move to`() {
        for act in [Act.nextThread, .previousThread] {
            #expect(DeskKeys.enabled(act, in: DeskKeyContext(threadOnScreen: true, inStrip: true, stripCount: 2)), "\(act)")
            #expect(!DeskKeys.enabled(act, in: DeskKeyContext(threadOnScreen: true, inStrip: true, stripCount: 1)), "\(act)")
            // A project's draft: its one thread is another to move to.
            #expect(DeskKeys.enabled(act, in: DeskKeyContext(inStrip: true, stripCount: 1)), "\(act)")
            #expect(!DeskKeys.enabled(act, in: DeskKeyContext(threadOnScreen: true, stripCount: 3)), "\(act)")
        }
    }

    @Test func `Thread n needs n threads in the strip, and the last any`() {
        let three = DeskKeyContext(threadOnScreen: true, inStrip: true, stripCount: 3)
        #expect(DeskKeys.enabled(.thread1, in: three))
        #expect(DeskKeys.enabled(.thread3, in: three))
        #expect(!DeskKeys.enabled(.thread4, in: three))
        #expect(!DeskKeys.enabled(.thread8, in: three))
        #expect(DeskKeys.enabled(.lastThread, in: three))
        #expect(!DeskKeys.enabled(.lastThread, in: DeskKeyContext(inStrip: true, stripCount: 0)))
        #expect(!DeskKeys.enabled(.thread1, in: DeskKeyContext(threadOnScreen: true, stripCount: 3)))
        #expect((1...8).map { DeskKeys.threadNumber(Act(rawValue: "thread\($0)")!) } == Array(1...8))
        #expect(DeskKeys.threadNumber(.lastThread) == nil)
    }

    @Test func `Back needs something to go back from`() {
        #expect(DeskKeys.enabled(.back, in: DeskKeyContext(canGoBack: true)))
        #expect(!DeskKeys.enabled(.back, in: base))
    }

    @Test func `Close needs a pane beside the chat or a sheet`() {
        #expect(DeskKeys.enabled(.close, in: DeskKeyContext(paneBeside: true)))
        #expect(DeskKeys.enabled(.close, in: DeskKeyContext(sheetUp: true)))
        #expect(!DeskKeys.enabled(.close, in: base))
    }

    @Test func `Send and New Line need a thread's composer with the keys`() {
        for act in [Act.send, .newLine] {
            #expect(DeskKeys.enabled(act, in: DeskKeyContext(threadOnScreen: true, fieldHasKeys: true)), "\(act)")
            #expect(!DeskKeys.enabled(act, in: DeskKeyContext(threadOnScreen: true)), "\(act)")
            #expect(!DeskKeys.enabled(act, in: DeskKeyContext(fieldHasKeys: true)), "\(act)")
        }
    }

    // MARK: - Return in the composer

    private func returnAct(_ modifiers: KeyCombo.Modifiers = [], phase: DeskKeys.KeyPhase = .down, hardware: Bool = true, marked: Bool = false, mentions: Bool = false, returnSends: Bool = true, canSend: Bool = true, key: KeyCombo.Key = .return) -> DeskKeys.ReturnAct {
        DeskKeys.returnAct(key: key, modifiers: modifiers, phase: phase, hardware: hardware, markedText: marked, mentionListOpen: mentions, returnSends: returnSends, canSend: canSend)
    }

    @Test func `a hardware Return sends on key-down`() {
        #expect(returnAct() == .send)
    }

    @Test func `a held Return sends once and types nothing after`() {
        #expect(returnAct(phase: .repeat) == .swallow)
        #expect(returnAct(phase: .up) == .system)
    }

    @Test func `Return with nothing to send does nothing`() {
        #expect(returnAct(canSend: false) == .swallow)
    }

    @Test func `⇧Return makes a new line, on key-down only`() {
        #expect(returnAct(.shift) == .newLine)
        #expect(returnAct(.shift, phase: .repeat) == .system)
    }

    @Test func `a marked-text confirm, the mention list and the software keyboard are left alone`() {
        #expect(returnAct(marked: true) == .system)
        #expect(returnAct(mentions: true) == .system)
        #expect(returnAct(hardware: false) == .system)
        #expect(returnAct(.shift, hardware: false) == .system)
    }

    @Test func `with returnSends off, ⌘Return sends and Return and ⇧Return are the system's`() {
        #expect(returnAct(.command, returnSends: false) == .send)
        #expect(returnAct(.command, phase: .repeat, returnSends: false) == .swallow)
        #expect(returnAct(returnSends: false) == .system)
        #expect(returnAct(.shift, returnSends: false) == .system)
    }

    @Test func `⌘Return sends with returnSends on too; other modifiers and keys are the system's`() {
        #expect(returnAct(.command) == .send)
        #expect(returnAct(.option) == .system)
        #expect(returnAct([.command, .shift]) == .system)
        #expect(returnAct(key: .escape) == .system)
    }
}
