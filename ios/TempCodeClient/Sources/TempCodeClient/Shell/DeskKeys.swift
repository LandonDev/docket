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

    public init(frame: ShellFrame = .desk, threadOnScreen: Bool = false, inStrip: Bool = false, stripCount: Int = 0, offersPanel: Bool = false, paneBeside: Bool = false, sheetUp: Bool = false, fieldHasKeys: Bool = false, hostedEditorHasKeys: Bool = false, searchFieldFocused: Bool = false, mentionListOpen: Bool = false, softwareKeyboardUp: Bool = false, workOn: Bool = false, filesInFront: Bool = false, canGoBack: Bool = false) {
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
    /// What the spike decides. Each default is the plan's first choice; the spike sets it once.
    public struct Flags: Sendable, Hashable {
        /// ⌘, opens Settings in the app menu; off, Settings sits in the Go menu with no key (the system's App
        /// menu may open the system's Settings).
        public var settingsKey: Bool
        /// A hardware Return sends and ⇧Return makes a new line; off, ⌘Return sends and Return is the system's.
        public var returnSends: Bool

        public init(settingsKey: Bool = true, returnSends: Bool = true) {
            self.settingsKey = settingsKey
            self.returnSends = returnSends
        }
    }

    /// What hears a key first: a sheet, a field being edited, a hosted web editor, the search field, a mention
    /// list, the software keyboard, a screen's own shortcut, then the shell.
    public static let precedence: [KeyHolder] = [.sheet, .field, .hostedEditor, .searchField, .mentionList, .softwareKeyboard, .screen, .shell]

    /// The table as written, with both flags on. ⌘W is the system's (it closes the window) and has no row.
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
        case .newThread, .search, .computers, .goHome, .goInbox, .settings, .listUp, .listDown, .listOpen:
            return true
        case .searchWork, .today, .goWork:
            return c.workOn
        case .toggleSidebar:
            // A stack has no sidebar to show.
            return c.frame != .stack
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
