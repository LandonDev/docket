import Foundation

// The iPad's keys as data (docs/IOS-DESIGN.md "iPad", "Keyboard"): one row an act, the menu it lives in, its
// key, what hears the key before the shell, and when the act can be done. The app's `DeskCommands` builds the
// scene's menus from `DeskKeys.table`; the list helper and the composer bind their own rows. A named subset is
// held equal to the desktop's menu (src/shared/menuTree.ts) and tab keys (src/renderer/src/lib/tabKeys.ts) by
// scripts/ios-keys-parity.test.ts, which reads `rows` below from this file: keep each row on one line.

/// A key and its modifiers, written as a menu shows it: modifiers in the system's order (⌃⌥⇧⌘), then the key.
public struct KeyCombo: Sendable, Hashable, ExpressibleByStringLiteral, CustomStringConvertible {
    public enum Key: Sendable, Hashable {
        /// A printing key, lowercased (`n`, `[`, `1`, `,`).
        case character(Character)
        case `return`
        case escape
        case tab
        case up
        case down
    }

    public struct Modifiers: OptionSet, Sendable, Hashable {
        public let rawValue: UInt8
        public init(rawValue: UInt8) { self.rawValue = rawValue }
        public static let control = Modifiers(rawValue: 1)
        public static let option = Modifiers(rawValue: 2)
        public static let shift = Modifiers(rawValue: 4)
        public static let command = Modifiers(rawValue: 8)
    }

    public var key: Key
    public var modifiers: Modifiers

    public init(_ key: Key, _ modifiers: Modifiers = []) {
        self.key = key
        self.modifiers = modifiers
    }

    private static let symbols: [(Character, Modifiers)] = [("⌃", .control), ("⌥", .option), ("⇧", .shift), ("⌘", .command)]
    private static let named: [(String, Key)] = [("↩", .return), ("⎋", .escape), ("Tab", .tab), ("↑", .up), ("↓", .down)]

    /// From the menu's spelling ("⇧⌘]", "⌃⇧Tab", "⎋"); nil for anything else.
    public init?(parsing text: String) {
        var rest = Substring(text)
        var modifiers: Modifiers = []
        while let first = rest.first, let symbol = Self.symbols.first(where: { $0.0 == first }) {
            modifiers.insert(symbol.1)
            rest = rest.dropFirst()
        }
        if let named = Self.named.first(where: { $0.0 == rest }) {
            self.init(named.1, modifiers)
        } else if rest.count == 1, let character = rest.first, !character.isWhitespace {
            self.init(.character(Character(character.lowercased())), modifiers)
        } else {
            return nil
        }
    }

    /// A literal in the table; one that does not parse is a programmer's slip, caught by the tests.
    public init(stringLiteral text: String) {
        guard let combo = KeyCombo(parsing: text) else { preconditionFailure("not a key: \(text)") }
        self = combo
    }

    /// The menu's spelling: the inverse of `init(parsing:)`.
    public var text: String {
        let mods = Self.symbols.filter { modifiers.contains($0.1) }.map { String($0.0) }.joined()
        switch key {
        case .character(let c): return mods + c.uppercased()
        default: return mods + (Self.named.first { $0.1 == key }?.0 ?? "")
        }
    }

    public var description: String { text }
}

/// What hears a key before the shell, first first: `DeskKeys.precedence`.
public enum KeyHolder: String, Sendable, Hashable, CaseIterable {
    /// A sheet is up: its own keys, its cancel on Escape.
    case sheet
    /// A text field is being edited: the arrows, Return.
    case field
    /// A hosted web editor (a Work document, sheet or deck) has the keys: ⌘B, ⌘K, ⌘[ are its own there.
    case hostedEditor
    /// The search field is focused: Escape clears it, the arrows walk its hits.
    case searchField
    /// A mention list is open over the composer: the arrows and Return pick, Escape shuts it.
    case mentionList
    /// The software keyboard is up: Escape and Return are the system's.
    case softwareKeyboard
    /// The screen in front binds the key itself (`DeskKeys.existing`): Files' and a folder's ⌘N.
    case screen
    /// The desk: the menu's command, the list helper, the composer.
    case shell
}

/// One act and its key.
public struct DeskKey: Sendable, Hashable, Identifiable {
    public enum Act: String, Sendable, Hashable, CaseIterable {
        case newThread, search, searchWork, toggleSidebar, togglePanel
        case nextThread, previousThread
        case thread1, thread2, thread3, thread4, thread5, thread6, thread7, thread8, lastThread
        case back, today, computers
        case goHome, goWork, goInbox, settings
        case close
        case listUp, listDown, listOpen
        case send, newLine
    }

    /// The menu bar's menu. `app` is the application's own menu, where the system puts Settings.
    public enum Menu: String, Sendable, Hashable, CaseIterable {
        case app = "Docket"
        case file = "File"
        case view = "View"
        case go = "Go"
        case thread = "Thread"
    }

    /// Who binds the key: a command in the menus, the list helper on a focused list, or the composer's field.
    public enum Handler: String, Sendable, Hashable {
        case menu, list, composer
    }

    public var id: Act
    /// The menu it is listed in; nil for a row the list helper or the composer binds, which no menu shows.
    public var menu: Menu?
    public var title: String
    public var key: KeyCombo?
    /// A second key for the same act (⌃Tab beside ⇧⌘]).
    public var second: KeyCombo?
    public var handler: Handler
    /// The holders that hear this key before the shell when they hold the keys; the order is `precedence`'s.
    public var takenFirstBy: Set<KeyHolder>

    public init(_ id: Act, _ menu: Menu?, _ title: String, _ key: KeyCombo? = nil, second: KeyCombo? = nil, handler: Handler = .menu, takenFirstBy: Set<KeyHolder> = [.sheet]) {
        self.id = id
        self.menu = menu
        self.title = title
        self.key = key
        self.second = second
        self.handler = handler
        self.takenFirstBy = takenFirstBy
    }

    /// Its keys, the first first.
    public var keys: [KeyCombo] { [key, second].compactMap { $0 } }
}

/// What the screen in front can do: the enabled rules read nothing else.
public struct DeskKeyContext: Sendable, Hashable {
    public var frame: ShellFrame
    /// A thread's screen is in front (a chat, a board, an agent's detail).
    public var threadOnScreen: Bool
    /// The screen in front shows a project's strip of threads.
    public var inStrip: Bool
    /// The threads in that strip.
    public var stripCount: Int
    /// The screen has a panel to show or hide (a thread's screen in the desk; one with nothing to show too,
    /// since a press there opens it on Notes).
    public var offersPanel: Bool
    /// A pane stands beside the chat (a diff, a file).
    public var paneBeside: Bool
    public var sheetUp: Bool
    /// A text field is being edited (the composer is one).
    public var fieldHasKeys: Bool
    public var hostedEditorHasKeys: Bool
    public var searchFieldFocused: Bool
    public var mentionListOpen: Bool
    public var softwareKeyboardUp: Bool
    /// Work is on for some host.
    public var workOn: Bool
    /// Files is the screen in front, with its own ⌘N.
    public var filesInFront: Bool
    /// The detail has something to go back from.
    public var canGoBack: Bool
    /// The tab on screen has the shell's sidebar press (the Inbox keeps its own split, with none).
    public var hasSidebarPress: Bool
    /// Some workspace can take a new thread now: the strip's project, or one of the tab's kind on a host.
    public var canStartThread: Bool
    /// Something the kit did not count stands in front (an alert, a prompt, a sheet outside `tcSheet`), over a
    /// counted sheet or over none: Escape is its.
    public var frontUncounted: Bool

    public init(frame: ShellFrame = .desk, threadOnScreen: Bool = false, inStrip: Bool = false, stripCount: Int = 0, offersPanel: Bool = false, paneBeside: Bool = false, sheetUp: Bool = false, fieldHasKeys: Bool = false, hostedEditorHasKeys: Bool = false, searchFieldFocused: Bool = false, mentionListOpen: Bool = false, softwareKeyboardUp: Bool = false, workOn: Bool = false, filesInFront: Bool = false, canGoBack: Bool = false, hasSidebarPress: Bool = true, canStartThread: Bool = true, frontUncounted: Bool = false) {
        self.frame = frame
        self.threadOnScreen = threadOnScreen
        self.inStrip = inStrip
        self.stripCount = stripCount
        self.offersPanel = offersPanel
        self.paneBeside = paneBeside
        self.sheetUp = sheetUp
        self.fieldHasKeys = fieldHasKeys
        self.hostedEditorHasKeys = hostedEditorHasKeys
        self.searchFieldFocused = searchFieldFocused
        self.mentionListOpen = mentionListOpen
        self.softwareKeyboardUp = softwareKeyboardUp
        self.workOn = workOn
        self.filesInFront = filesInFront
        self.canGoBack = canGoBack
        self.hasSidebarPress = hasSidebarPress
        self.canStartThread = canStartThread
        self.frontUncounted = frontUncounted
    }

    /// Who holds the keys now, besides the shell.
    public var holders: Set<KeyHolder> {
        var out: Set<KeyHolder> = [.shell]
        if sheetUp { out.insert(.sheet) }
        if fieldHasKeys { out.insert(.field) }
        if hostedEditorHasKeys { out.insert(.hostedEditor) }
        if searchFieldFocused { out.insert(.searchField) }
        if mentionListOpen { out.insert(.mentionList) }
        if softwareKeyboardUp { out.insert(.softwareKeyboard) }
        if filesInFront { out.insert(.screen) }
        return out
    }
}

/// A shortcut a screen binds itself today. A desk key never shares one in a scope it reaches, but ⌘N, which
/// Files and a folder keep while they are in front (`KeyHolder.screen`).
public struct ExistingKey: Sendable, Hashable {
    public enum Scope: String, Sendable, Hashable {
        case files, folder, outboxItem, messages, itemPage, outbox
    }

    public var scope: Scope
    public var title: String
    public var key: KeyCombo
    /// Where it is bound, under ios/TempCode/Sources.
    public var file: String

    public init(_ scope: Scope, _ title: String, _ key: KeyCombo, _ file: String) {
        self.scope = scope
        self.title = title
        self.key = key
        self.file = file
    }
}

public enum DeskKeys {
    /// What the runs decided (findings/ipad-ui/plan/spike.md, decisions 4 and 5, and the Mac's key run of
    /// 2026-11-29). ⌘, is on: bound, it opened Docket's Settings and the Settings app stayed shut (unbound, the
    /// system's ⌘, brings the Settings app forward). Return to send is off: in the key run no hardware Return,
    /// ⇧Return or ⌘Return reached the composer's field. A run that proves it turns its flag on here, once.
    public struct Flags: Sendable, Hashable {
        /// ⌘, opens Settings in the app menu; off, Settings sits in the Go menu with no key.
        public var settingsKey: Bool
        /// A hardware Return sends and ⇧Return makes a new line; off, ⌘Return sends and Return is the system's.
        public var returnSends: Bool

        public init(settingsKey: Bool = true, returnSends: Bool = false) {
            self.settingsKey = settingsKey
            self.returnSends = returnSends
        }

        /// The plan's table as written: both on. `rows` is this table.
        public static let asWritten = Flags(settingsKey: true, returnSends: true)
    }

    /// What hears a key first: a sheet, a field being edited, a hosted web editor, the search field, a mention
    /// list, the software keyboard, a screen's own shortcut, then the shell.
    public static let precedence: [KeyHolder] = [.sheet, .field, .hostedEditor, .searchField, .mentionList, .softwareKeyboard, .screen, .shell]

    /// The table as written (`Flags.asWritten`). ⌘W is the system's (it closes the window) and has no row.
    public static let rows: [DeskKey] = [
        DeskKey(.newThread, .file, "New Thread", "⌘N", takenFirstBy: [.sheet, .screen]),
        DeskKey(.search, .go, "Search…", "⌘K", takenFirstBy: [.sheet, .hostedEditor]),
        DeskKey(.searchWork, .go, "Search Work…", "⇧⌘K", takenFirstBy: [.sheet, .hostedEditor]),
        DeskKey(.toggleSidebar, .view, "Show or Hide Sidebar", "⌘B", takenFirstBy: [.sheet, .hostedEditor]),
        DeskKey(.togglePanel, .view, "Show or Hide Panel", "⇧⌘R"),
        DeskKey(.nextThread, .thread, "Next Thread", "⇧⌘]", second: "⌃Tab"),
        DeskKey(.previousThread, .thread, "Previous Thread", "⇧⌘[", second: "⌃⇧Tab"),
        DeskKey(.thread1, .thread, "Thread 1", "⌘1"),
        DeskKey(.thread2, .thread, "Thread 2", "⌘2"),
        DeskKey(.thread3, .thread, "Thread 3", "⌘3"),
        DeskKey(.thread4, .thread, "Thread 4", "⌘4"),
        DeskKey(.thread5, .thread, "Thread 5", "⌘5"),
        DeskKey(.thread6, .thread, "Thread 6", "⌘6"),
        DeskKey(.thread7, .thread, "Thread 7", "⌘7"),
        DeskKey(.thread8, .thread, "Thread 8", "⌘8"),
        DeskKey(.lastThread, .thread, "Last Thread", "⌘9"),
        DeskKey(.back, .go, "Back", "⌘[", takenFirstBy: [.sheet, .hostedEditor]),
        DeskKey(.today, .go, "Today", "⇧⌘T"),
        DeskKey(.computers, .go, "Computers", "⇧⌘L"),
        // The tabs, with no key (the desktop has none). The Search tab is the Search… row above: one row a place.
        DeskKey(.goHome, .go, "Home"),
        DeskKey(.goWork, .go, "Work"),
        DeskKey(.goInbox, .go, "Inbox"),
        DeskKey(.settings, .app, "Settings…", "⌘,"),
        DeskKey(.close, .view, "Close", "⎋", takenFirstBy: [.sheet, .searchField, .mentionList, .softwareKeyboard]),
        DeskKey(.listUp, nil, "Previous Row", "↑", handler: .list, takenFirstBy: [.sheet, .field, .hostedEditor, .searchField, .mentionList]),
        DeskKey(.listDown, nil, "Next Row", "↓", handler: .list, takenFirstBy: [.sheet, .field, .hostedEditor, .searchField, .mentionList]),
        DeskKey(.listOpen, nil, "Open Row", "↩", handler: .list, takenFirstBy: [.sheet, .field, .hostedEditor, .searchField, .mentionList]),
        DeskKey(.send, nil, "Send", "↩", handler: .composer, takenFirstBy: [.sheet, .mentionList, .softwareKeyboard]),
        DeskKey(.newLine, nil, "New Line", "⇧↩", handler: .composer, takenFirstBy: [.sheet, .mentionList, .softwareKeyboard]),
    ]

    /// The table under the spike's flags: Settings moves to the Go menu without its key, and Send moves to
    /// ⌘Return with Return and ⇧Return left to the system.
    public static func table(_ flags: Flags = Flags()) -> [DeskKey] {
        rows.map { row in
            var row = row
            switch row.id {
            case .settings where !flags.settingsKey:
                row.menu = .go
                row.key = nil
            case .send where !flags.returnSends:
                row.key = "⌘↩"
            case .newLine where !flags.returnSends:
                row.key = nil
            default: break
            }
            return row
        }
    }

    public static func row(_ act: DeskKey.Act, _ flags: Flags = Flags()) -> DeskKey {
        table(flags).first { $0.id == act }!
    }

    /// The eight shortcuts the app binds today (`grep -rn keyboardShortcut ios/TempCode/Sources`).
    public static let existing: [ExistingKey] = [
        ExistingKey(.files, "Go To", "⌘P", "Work/Files/FilesScreen.swift"),
        ExistingKey(.files, "New", "⌘N", "Work/Files/FilesScreen.swift"),
        ExistingKey(.folder, "New", "⌘N", "Work/Files/FolderScreen.swift"),
        ExistingKey(.outboxItem, "Send", "⌘↩", "Work/OutboxItemScreen.swift"),
        ExistingKey(.outboxItem, "Send", "⌘↩", "Work/OutboxItemScreen.swift"),
        ExistingKey(.messages, "Send", "⌘↩", "Work/Messages/ChatScreen.swift"),
        ExistingKey(.itemPage, "Send", "⌘↩", "Work/Items/ItemPage.swift"),
        ExistingKey(.outbox, "Undo", "⌘Z", "Work/OutboxPresses.swift"),
    ]

    /// Who hears the act's key now: the first holder in `precedence` that holds the keys and takes this one,
    /// else the shell.
    public static func hearer(of act: DeskKey.Act, in context: DeskKeyContext) -> KeyHolder {
        let taken = rows.first { $0.id == act }?.takenFirstBy ?? []
        let holders = context.holders
        return precedence.first { holders.contains($0) && taken.contains($0) } ?? .shell
    }

    /// Whether the screen in front can do the act. One it cannot is shown disabled, never hidden. A sheet
    /// covers the shell, so every act under it waits, but Close, which shuts it.
    public static func enabled(_ act: DeskKey.Act, in c: DeskKeyContext) -> Bool {
        if act == .close { return c.sheetUp || c.paneBeside }
        guard !c.sheetUp else { return false }
        switch act {
        case .newThread:
            return c.canStartThread
        case .search, .computers, .goHome, .goInbox, .settings, .listUp, .listDown, .listOpen:
            return true
        case .searchWork, .today, .goWork:
            return c.workOn
        case .toggleSidebar:
            // A stack has no sidebar to show, and the Inbox's split has no shell press.
            return c.frame != .stack && c.hasSidebarPress
        case .togglePanel:
            return c.frame == .desk && c.offersPanel
        case .nextThread, .previousThread:
            // Another thread in the strip to move to: past the one on screen, or any from a project's draft.
            return c.inStrip && c.stripCount > (c.threadOnScreen ? 1 : 0)
        case .lastThread:
            return c.inStrip && c.stripCount > 0
        case .back:
            return c.canGoBack
        case .send, .newLine:
            return c.threadOnScreen && c.fieldHasKeys
        case .thread1, .thread2, .thread3, .thread4, .thread5, .thread6, .thread7, .thread8:
            return c.inStrip && c.stripCount >= threadNumber(act)!
        case .close:
            return true // answered above
        }
    }

    /// 1 to 8 for Thread 1 to Thread 8.
    public static func threadNumber(_ act: DeskKey.Act) -> Int? {
        guard act.rawValue.hasPrefix("thread"), let n = Int(act.rawValue.dropFirst("thread".count)) else { return nil }
        return n
    }

    // MARK: - Return in the composer

    public enum KeyPhase: Sendable, Hashable {
        case down, `repeat`, up
    }

    /// What a Return in the composer's field does.
    public enum ReturnAct: Sendable, Hashable {
        case send
        case newLine
        /// Ours, and nothing happens: a held Return that sent must not then type new lines, and an empty box
        /// does not grow one.
        case swallow
        /// Left to the system: it types a new line, confirms marked text, or the mention list picks.
        case system
    }

    /// The Return rule, on the key event the composer's field gets. Only a hardware key-down acts: the
    /// software keyboard's Return, a marked-text confirm and an open mention list are left alone. ⇧Return makes
    /// a new line; with `returnSends` off, ⌘Return sends and Return is the system's. ⌘Return sends in both.
    public static func returnAct(key: KeyCombo.Key, modifiers: KeyCombo.Modifiers, phase: KeyPhase, hardware: Bool, markedText: Bool, mentionListOpen: Bool, returnSends: Bool, canSend: Bool) -> ReturnAct {
        guard key == .return, hardware, !markedText, !mentionListOpen else { return .system }
        let sends = modifiers == [.command] || (returnSends && modifiers.isEmpty)
        if sends {
            switch phase {
            case .down: return canSend ? .send : .swallow
            case .repeat: return .swallow
            case .up: return .system
            }
        }
        if returnSends, modifiers == [.shift] {
            return phase == .down ? .newLine : .system
        }
        return .system
    }
}

// MARK: - The menus, the context and the acts' targets (the Keys piece)

extension DeskKeys {
    /// The menus in the bar's order with their rows in the table's order: what `DeskCommands` draws, and nothing
    /// else. The list's and the composer's rows are in no menu.
    public static func menus(_ flags: Flags = Flags()) -> [(menu: DeskKey.Menu, rows: [DeskKey])] {
        let table = table(flags).filter { $0.handler == .menu }
        return DeskKey.Menu.allCases.compactMap { menu in
            let rows = table.filter { $0.menu == menu }
            return rows.isEmpty ? nil : (menu, rows)
        }
    }

    /// Whether the menu's command answers its key now: the screen can do the act, and no holder in front of the
    /// shell takes the key. A command that yields is disabled rather than shadowing the holder's binding, so the
    /// key reaches Files' own ⌘N, a hosted editor's ⌘B, a sheet's Escape; only one live binding ever holds a key.
    /// The keys are the desk's at a regular width only: in a stack (the phone, a narrow window) no command answers.
    public static func commandEnabled(_ act: DeskKey.Act, in context: DeskKeyContext) -> Bool {
        guard context.frame != .stack else { return false }
        if act == .close { return closeTarget(context) != nil }
        if act == .newThread { return newTarget(context) != nil }
        return enabled(act, in: context) && hearer(of: act, in: context) == .shell
    }

    /// What Escape's Close shuts, in order: the front sheet (its own dismiss, registered by the kit's `tcSheet`);
    /// nothing while the search field, a mention list or the software keyboard has it (each hears Escape itself);
    /// then the pane beside the chat. Nil: Close is disabled and Escape is the system's.
    public enum CloseTarget: Sendable, Hashable {
        /// What stands in front and the kit did not count: Escape is handed to it (its own cancel), never to the
        /// counted sheet beneath it.
        case front
        case sheet, pane
    }

    public static func closeTarget(_ c: DeskKeyContext) -> CloseTarget? {
        if c.frontUncounted { return .front }
        if c.sheetUp { return .sheet }
        if c.searchFieldFocused || c.mentionListOpen || c.softwareKeyboardUp { return nil }
        return c.paneBeside ? .pane : nil
    }

    /// Where Back goes, from what is in front: a push the front screen keeps itself (a diff pushed by item, the
    /// Agents push), which it pops; else the detail's own stack, as its Back button pops; else the sidebar's, as the
    /// sidebar's Back does. Never the sidebar while a push shows in the detail. Nil: nothing can go back.
    public enum BackStep: Sendable, Hashable {
        case front, detail, sidebar
    }

    public static func back(front: Bool = false, detailStack: Int, sidebar: Int) -> BackStep? {
        if front { return .front }
        if detailStack > 0 { return .detail }
        if sidebar > 0 { return .sidebar }
        return nil
    }

    /// The strip's thread an act moves to, among `ids` in the strip's order with `selected` on screen (nil: the
    /// project's draft, or a thread the strip does not hold). Next and Previous go round, as the desktop's tabs do;
    /// from the draft Next is the first and Previous the last. Thread n is the nth; Last the last. Nil: no move.
    public static func stripTarget(_ act: DeskKey.Act, ids: [String], selected: String?) -> String? {
        guard !ids.isEmpty else { return nil }
        let at = selected.flatMap { ids.firstIndex(of: $0) }
        let target: String?
        switch act {
        case .nextThread: target = at.map { ids[($0 + 1) % ids.count] } ?? ids.first
        case .previousThread: target = at.map { ids[($0 + ids.count - 1) % ids.count] } ?? ids.last
        case .lastThread: target = ids.last
        default:
            guard let n = threadNumber(act), n <= ids.count else { return nil }
            target = ids[n - 1]
        }
        return target == selected ? nil : target
    }
}

/// What the window says about the screen in front, as plain facts: the root's, the screen's and the strip's. The
/// app gathers them from the views that know each (`DeskKeyBoard`); the context is made from them alone.
public struct DeskKeyFacts: Sendable, Hashable {
    public var frame: ShellFrame
    /// Pushed screens over the detail's root, and routes over the sidebar's root, in the tab on screen.
    public var detailStack: Int
    public var sidebarDepth: Int
    public var workOn: Bool
    /// Sheets up over the window.
    public var sheets: Int
    /// Holders other than a sheet that hold the keys now (a hosted editor, a mention list, Files' own ⌘N).
    public var holders: Set<KeyHolder>
    /// A thread's screen is in front, with a pane beside its chat or not.
    public var threadOnScreen: Bool
    public var paneBeside: Bool
    /// The screen in front draws a panel (`DeskState.panelOffered`).
    public var offersPanel: Bool
    /// The strip's threads in the tab on screen, nil with no strip.
    public var strip: [String]?
    public var stripSelected: String?
    /// The tab on screen has the shell's sidebar press.
    public var sidebarPress: Bool
    /// The screen in front keeps a push of its own it can pop (`BackStep.front`).
    public var frontBack: Bool
    /// Some workspace can take a new thread.
    public var canStartThread: Bool

    public init(frame: ShellFrame = .desk, detailStack: Int = 0, sidebarDepth: Int = 0, workOn: Bool = false, sheets: Int = 0, holders: Set<KeyHolder> = [], threadOnScreen: Bool = false, paneBeside: Bool = false, offersPanel: Bool = false, strip: [String]? = nil, stripSelected: String? = nil, sidebarPress: Bool = true, frontBack: Bool = false, canStartThread: Bool = true) {
        self.frame = frame
        self.detailStack = detailStack
        self.sidebarDepth = sidebarDepth
        self.workOn = workOn
        self.sheets = sheets
        self.holders = holders
        self.threadOnScreen = threadOnScreen
        self.paneBeside = paneBeside
        self.offersPanel = offersPanel
        self.strip = strip
        self.stripSelected = stripSelected
        self.sidebarPress = sidebarPress
        self.frontBack = frontBack
        self.canStartThread = canStartThread
    }
}

extension DeskKeyContext {
    /// The context the enabled rules read, from the window's facts. A thread the strip does not hold is not counted
    /// as on screen for the strip's moves (`stripTarget` treats it as the draft).
    public static func of(_ facts: DeskKeyFacts) -> DeskKeyContext {
        let strip = facts.strip ?? []
        return DeskKeyContext(
            frame: facts.frame,
            threadOnScreen: facts.threadOnScreen && facts.stripSelected.map(strip.contains) != false,
            inStrip: facts.strip != nil,
            stripCount: strip.count,
            offersPanel: facts.offersPanel,
            paneBeside: facts.paneBeside,
            sheetUp: facts.sheets > 0,
            fieldHasKeys: facts.holders.contains(.field),
            hostedEditorHasKeys: facts.holders.contains(.hostedEditor),
            searchFieldFocused: facts.holders.contains(.searchField),
            mentionListOpen: facts.holders.contains(.mentionList),
            softwareKeyboardUp: facts.holders.contains(.softwareKeyboard),
            workOn: facts.workOn,
            filesInFront: facts.holders.contains(.screen),
            canGoBack: DeskKeys.back(front: facts.frontBack, detailStack: facts.detailStack, sidebar: facts.sidebarDepth) != nil,
            hasSidebarPress: facts.sidebarPress,
            canStartThread: facts.canStartThread
        )
    }
}

// MARK: - ↑, ↓ and Return in a list

/// The list helper's rule (`ListKeys` in the app): which row is marked after a key, among the list's rows in order.
public enum ListMove {
    public enum Step: Sendable, Hashable {
        case up, down
    }

    /// From the marked row, one up or down, held at the ends (a list does not go round). With none marked, ↓ marks
    /// the first and ↑ the last. A mark the list no longer holds is as none. Nil: the list is empty.
    public static func mark<ID: Hashable>(_ step: Step, from marked: ID?, in ids: [ID]) -> ID? {
        guard !ids.isEmpty else { return nil }
        guard let marked, let at = ids.firstIndex(of: marked) else {
            return step == .down ? ids.first : ids.last
        }
        switch step {
        case .up: return ids[max(0, at - 1)]
        case .down: return ids[min(ids.count - 1, at + 1)]
        }
    }

    /// The list's own keys: ↑, ↓ and Return with no modifier. ⌘Return, ⇧↓ and the rest are a window shortcut's or
    /// the system's, so a focused list never answers beside them.
    public enum Key: Sendable, Hashable {
        case step(Step), open
    }

    public static func key(_ key: KeyCombo.Key, modifiers: KeyCombo.Modifiers) -> Key? {
        guard modifiers.isEmpty else { return nil }
        switch key {
        case .up: return .step(.up)
        case .down: return .step(.down)
        case .return: return .open
        default: return nil
        }
    }

    /// What happens to a list with keys.
    public enum Event: Sendable, Hashable {
        /// The list came on screen, or took focus (its own, or as the window's first list): no row is marked by it.
        case appeared, focused
        /// The pointer crossed a row: its hover fill, never the mark.
        case pointer
        /// He touched the list, or the keys went elsewhere: the mark leaves.
        case touched, focusLost
        /// A plain ↑, ↓ or Return in the list (`key(_:modifiers:)`).
        case key(Key)
    }

    /// The marked row after an event: only a hardware arrow marks a row; Return keeps the mark it opens; a touch or
    /// focus leaving takes it away; the list appearing, taking focus or a pointer move never marks one.
    public static func marked<ID: Hashable>(after event: Event, marked: ID?, in ids: [ID]) -> ID? {
        switch event {
        case .appeared, .touched, .focusLost: return nil
        case .focused, .pointer, .key(.open): return marked
        case .key(.step(let step)): return mark(step, from: marked, in: ids)
        }
    }

    /// Whether the window's plain ↑, ↓ and Return go to a list now: at a regular width, with no sheet up, a list on
    /// screen to take them, and nothing in front of the shell holding them (a field being edited, a hosted editor, the
    /// search field, a mention list). The window binds them as key commands and hands them to that one list, so a list
    /// needs no focus of its own, and text input keeps its arrows and Return first.
    public static func keysGoToList(_ c: DeskKeyContext, hasList: Bool) -> Bool {
        c.frame != .stack && !c.sheetUp && hasList && DeskKeys.hearer(of: .listDown, in: c) == .shell
    }

    /// The rows a list's keys walk, in order: those whose tap opens something (`takes`), by their ids.
    public static func keyed<Row, ID: Hashable>(_ rows: [Row], id: (Row) -> ID, takes: (Row) -> Bool) -> [ID] {
        rows.filter(takes).map(id)
    }

    /// The row Return opens: the marked one, while the list still holds it.
    public static func open<ID: Hashable>(_ marked: ID?, in ids: [ID]) -> ID? {
        guard let marked, ids.contains(marked) else { return nil }
        return marked
    }
}

// MARK: - The fix round: the field's marks, Files in front, the hidden list

extension DeskKeys {
    /// What the composer's field says of marked text: UIKit's answer through the field's text input, or unknown when
    /// the field's input could not be read. Unknown is never taken for clear.
    public enum FieldMarks: Sendable, Hashable {
        case marked, clear, unknown
    }

    /// The Return rule with the field's marks read three ways: marked or unknown leaves the key to the system.
    public static func returnAct(key: KeyCombo.Key, modifiers: KeyCombo.Modifiers, phase: KeyPhase, hardware: Bool, marks: FieldMarks, mentionListOpen: Bool, returnSends: Bool, canSend: Bool) -> ReturnAct {
        guard marks == .clear else { return .system }
        return returnAct(key: key, modifiers: modifiers, phase: phase, hardware: hardware, markedText: false, mentionListOpen: mentionListOpen, returnSends: returnSends, canSend: canSend)
    }

    /// What a detail column's root is to Files (`Route.filesSpot`, Shell/DeskKeys+Routes.swift).
    public enum FilesSpot: Sendable, Hashable {
        /// A job's Files view.
        case files
        /// A file Files opened.
        case file
        case other
    }

    /// Files is the screen in front, by the routes alone (never by when its toolbar's button appears): the detail's
    /// root is a job's Files view with nothing pushed over it, or the sidebar's top is Files or a folder while the
    /// detail is empty or shows a file Files opened. Its own ⌘N is then the one ⌘N, and New Thread yields.
    /// `sidebarShown`: the sidebar's column is on screen; a Files list behind a hidden sidebar is not in front.
    public static func filesInFront(sidebarFiles: Bool, sidebarShown: Bool = true, detail: FilesSpot?, detailPushed: Bool) -> Bool {
        if detail == .files { return !detailPushed }
        return sidebarFiles && sidebarShown && (detail == nil || detail == .file)
    }

    /// How a key that lands in the sidebar (⌘K, ⇧⌘K, Today, Computers) brings a hidden list on screen first.
    public enum ListReveal: Sendable, Hashable {
        /// Over a standing panel in a narrow desk: the guest list, which writes nothing of his.
        case guest
        /// Over a wide route (a thread with an item or a diff beside it), where a landing never shows the list: that
        /// route's own sidebar override, as his press there would set it, gone when he leaves the route.
        case routeOverride
        /// Elsewhere: a landing over his hidden toggle, as a tab's press lands on its list; his toggle is never written.
        case landing
    }

    /// Nil when the list already shows. `deskPress` is what his sidebar press would do in the desk now
    /// (`DeskSides.pressSidebar` on a copy), nil outside the desk.
    public static func reveal(listShown: Bool, deskPress: DeskSides.SidebarPress?, wide: Bool = false) -> ListReveal? {
        guard !listShown else { return nil }
        if case .guest(true)? = deskPress { return .guest }
        return wide ? .routeOverride : .landing
    }

    /// Who ⌘N is for now: Files' New, while its button is on screen in the front column (`filesInFront`: the board
    /// sets it from the button's own registration and the routes); else New Thread where a workspace can take one;
    /// nil under a sheet or with neither. One binding, the scene's, for both: a Files button binds no ⌘N on the iPad.
    public enum NewTarget: Sendable, Hashable {
        case files, thread
    }

    public static func newTarget(_ c: DeskKeyContext) -> NewTarget? {
        guard !c.sheetUp else { return nil }
        if c.filesInFront { return .files }
        return c.canStartThread ? .thread : nil
    }

    /// A menu row's title now: the File menu's ⌘N says Files' own "New" while it is Files'.
    public static func title(_ row: DeskKey, in c: DeskKeyContext) -> String {
        row.id == .newThread && newTarget(c) == .files ? "New" : row.title
    }
}

// MARK: - One row treatment

/// The one fill a row draws, of four states that can stand at once (a pressed, selected, marked and hovered row):
/// pressed over selected over marked over hovered. One fill, in the kit's row inset and corner; never two stacked.
public enum RowFill: Sendable, Hashable {
    /// The press wash (the kit's `PressFeedback`).
    case press
    /// The kit's selected step (`tcRow(.selected)`, a card's own): drawn by the kit; the keys' and pointer's fills stand aside.
    case selected
    /// The arrow keys' mark: the selected step's fill on a row that is not selected.
    case mark
    /// The pointer's 5 % fill.
    case hover

    public static func of(pressed: Bool, selected: Bool, marked: Bool, hovered: Bool) -> RowFill? {
        if pressed { return .press }
        if selected { return .selected }
        if marked { return .mark }
        return hovered ? .hover : nil
    }
}
