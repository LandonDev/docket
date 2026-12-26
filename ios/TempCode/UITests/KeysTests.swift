import XCTest

/// The iPad's keys with a hardware keyboard and no window (`TC_PROOF_SET=keys`, scripts/ios-sim-proof.sh): each part
/// is one launch against the test server, each key typed through XCUITest, and what the screen shows after it (an
/// element, a field's focus or words) written as one line to `keys.log` with a shot taken a tenth of a second after
/// the key, so a slide that ran would show. `TC_KEYS_PART` picks the parts (comma separated; all when unset).
final class KeysTests: XCTestCase {
    private let env = ProcessInfo.processInfo.environment
    private var out: String { env["TC_KEYS_OUT"] ?? NSTemporaryDirectory() }
    private var parts: Set<String> { Set((env["TC_KEYS_PART"] ?? "").split(separator: ",").map(String.init)) }

    override func setUp() {
        continueAfterFailure = true
    }

    private func wants(_ part: String) -> Bool { parts.isEmpty || parts.contains(part) }

    @MainActor
    private func launch(_ extra: [String: String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["TC_TEST_PAIR_LINK"] = env["TC_TEST_PAIR_LINK"] ?? ""
        app.launchEnvironment["TC_TEST_PAIR_NAME"] = env["TC_TEST_PAIR_NAME"] ?? "Local test server"
        // The simulator's own keyboard is not connected without its window; the app is told one is.
        app.launchEnvironment["TC_TEST_HARDWARE_KEYBOARD"] = "1"
        for (key, value) in extra { app.launchEnvironment[key] = value }
        app.launch()
        sleep(10)
        return app
    }

    private func note(_ line: String) {
        let url = URL(fileURLWithPath: out).appending(path: "keys.log")
        try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
        let text = "\(line)\n"
        if let handle = try? FileHandle(forWritingTo: url) {
            handle.seekToEndOfFile(); handle.write(Data(text.utf8)); try? handle.close()
        } else {
            try? Data(text.utf8).write(to: url)
        }
        print("KEYS \(line)")
    }

    @MainActor
    private func shot(_ name: String) {
        let png = XCUIScreen.main.screenshot().pngRepresentation
        try? png.write(to: URL(fileURLWithPath: out).appending(path: "\(name).png"))
    }

    /// A key, a shot 0.1 s after it (a slide would be mid-way), then the settled shot.
    @MainActor
    private func key(_ app: XCUIApplication, _ key: String, _ flags: XCUIElement.KeyModifierFlags = [], _ name: String) {
        app.typeKey(key, modifierFlags: flags)
        usleep(100_000)
        shot("\(name)-0.1s")
        sleep(2)
        shot(name)
    }

    private func focus(_ element: XCUIElement) -> String {
        element.exists ? "\(element.value(forKey: "hasKeyboardFocus") ?? "?")" : "absent"
    }

    @MainActor
    private func says(_ app: XCUIApplication) -> String {
        let head = ["agents", "results", "changes", "notes"].filter { app.buttons["panel-\($0)"].exists }
        let sheet = app.navigationBars["New thread"].exists
        let back = app.navigationBars.buttons["BackButton"].exists || app.buttons["Back"].exists
        return "panelHead=\(head) sidebarButton=\(app.buttons["shell-sidebar-button"].exists) footHome=\(app.buttons["foot-tab-home"].exists) "
            + "newThreadSheet=\(sheet) back=\(back) diffBeside=\(app.otherElements["diff-beside"].exists) "
            + "comments=\(app.staticTexts["Comments"].exists) bars=\(app.navigationBars.allElementsBoundByIndex.map(\.identifier))"
    }

    /// The shell's keys over a chat with agents: ⌘B twice, ⇧⌘R twice, ⌘1 to ⌘3, ⇧⌘] and ⇧⌘[, ⌘N then Escape, ⌘K, ⇧⌘K,
    /// ⇧⌘T, ⌘[.
    @MainActor
    func testShellKeys() {
        guard wants("shell") else { return }
        XCUIDevice.shared.orientation = .landscapeLeft
        let app = launch(["TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Find the slow query", "TC_TEST_SEGMENT": "chat", "TC_TEST_PANEL": "agents"])
        note("shell start \(says(app))")
        shot("shell-0-start")
        for (k, flags, name) in [("b", XCUIElement.KeyModifierFlags.command, "cmd-b"), ("b", .command, "cmd-b-again"),
                                 ("r", [.command, .shift], "shift-cmd-r"), ("r", [.command, .shift], "shift-cmd-r-again"),
                                 ("1", .command, "cmd-1"), ("2", .command, "cmd-2"), ("3", .command, "cmd-3"),
                                 ("]", [.command, .shift], "shift-cmd-]"), ("[", [.command, .shift], "shift-cmd-["),
                                 ("n", .command, "cmd-n")] {
            key(app, k, flags, "shell-\(name)")
            note("shell \(name) \(says(app))")
        }
        key(app, XCUIKeyboardKey.escape.rawValue, [], "shell-escape-after-cmd-n")
        note("shell escape-after-cmd-n \(says(app))")
        key(app, "k", .command, "shell-cmd-k")
        note("shell cmd-k searchField=\(app.searchFields.firstMatch.exists) focus=\(focus(app.searchFields.firstMatch)) \(says(app))")
        key(app, XCUIKeyboardKey.escape.rawValue, [], "shell-escape-search")
        key(app, "k", [.command, .shift], "shell-shift-cmd-k")
        note("shell shift-cmd-k searchField=\(app.searchFields.firstMatch.exists) focus=\(focus(app.searchFields.firstMatch)) \(says(app))")
        key(app, XCUIKeyboardKey.escape.rawValue, [], "shell-escape-search-work")
        key(app, "t", [.command, .shift], "shell-shift-cmd-t")
        note("shell shift-cmd-t today=\(app.navigationBars["Today"].exists || app.staticTexts["Today"].exists) \(says(app))")
        key(app, "[", .command, "shell-cmd-[")
        note("shell cmd-[ \(says(app))")
        app.terminate()
    }

    /// ⌘[ over a pushed diff: the diff goes first, the sidebar's page stays.
    @MainActor
    func testBackOverDiff() {
        guard wants("back") else { return }
        XCUIDevice.shared.orientation = .landscapeLeft
        let app = launch(["TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Why does the gateway refuse", "TC_TEST_SEGMENT": "chat",
                          "TC_TEST_BESIDE": "diff", "TC_TEST_PANEL": "changes"])
        sleep(4)
        note("back start \(says(app)) sidebarTitle=\(app.navigationBars.allElementsBoundByIndex.first?.identifier ?? "-")")
        shot("back-0-diff")
        key(app, "[", .command, "back-cmd-[")
        note("back cmd-[ \(says(app))")
        key(app, "[", .command, "back-cmd-[-again")
        note("back cmd-[-again \(says(app))")
        app.terminate()
    }

    /// ⇧⌘R on a plain chat opens Notes; on a document with comments it toggles the Comments column. Escape shuts a
    /// sheet, then the pane.
    @MainActor
    func testPanelKeyAndEscape() {
        guard wants("panel") else { return }
        XCUIDevice.shared.orientation = .landscapeLeft
        var app = launch(["TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Read the config loader", "TC_TEST_SEGMENT": "chat"])
        note("plain start \(says(app))")
        key(app, "r", [.command, .shift], "plain-shift-cmd-r")
        note("plain shift-cmd-r \(says(app))")
        app.terminate()
        app = launch(["TC_TEST_ROUTE": "work-view", "TC_TEST_WORK_VIEW": "files", "TC_TEST_FILES": "@folder/Regional trip/Travel memo.tcdoc"])
        sleep(4)
        note("document start \(says(app))")
        shot("document-0-start")
        key(app, "r", [.command, .shift], "document-shift-cmd-r")
        note("document shift-cmd-r \(says(app))")
        key(app, "r", [.command, .shift], "document-shift-cmd-r-again")
        note("document shift-cmd-r-again \(says(app))")
        app.terminate()
        app = launch(["TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Add dark mode to the settings", "TC_TEST_SEGMENT": "board",
                      "TC_TEST_BESIDE": "diff", "TC_TEST_SHEET": "resources"])
        sleep(4)
        note("escape start sheets=\(app.sheets.count) \(says(app))")
        shot("escape-0-sheet-and-pane")
        key(app, XCUIKeyboardKey.escape.rawValue, [], "escape-1")
        note("escape first sheets=\(app.sheets.count) \(says(app))")
        key(app, XCUIKeyboardKey.escape.rawValue, [], "escape-2")
        note("escape second sheets=\(app.sheets.count) \(says(app))")
        app.terminate()
    }

    /// ↑ ↓ Return in GitHub's list, Search and the panel: the mark moves, Return opens, nothing slides.
    @MainActor
    func testListKeys() {
        guard wants("lists") else { return }
        XCUIDevice.shared.orientation = .landscapeLeft
        var app = launch(["TC_TEST_ROUTE": "inbox", "TC_TEST_OPEN": "github"])
        note("inbox start \(says(app))")
        for (k, name) in [(XCUIKeyboardKey.downArrow.rawValue, "down"), (XCUIKeyboardKey.downArrow.rawValue, "down-2"),
                          (XCUIKeyboardKey.upArrow.rawValue, "up"), (XCUIKeyboardKey.return.rawValue, "return")] {
            key(app, k, [], "inbox-\(name)")
            note("inbox \(name) \(says(app)) pullRequest=\(app.navigationBars["Pull Request"].exists)")
        }
        app.terminate()
        app = launch(["TC_TEST_ROUTE": "search", "TC_TEST_SEARCH": "hello"])
        sleep(2)
        note("search start field=\(focus(app.searchFields.firstMatch)) cells=\(app.cells.count)")
        for (k, name) in [(XCUIKeyboardKey.downArrow.rawValue, "down"), (XCUIKeyboardKey.downArrow.rawValue, "down-2"),
                          (XCUIKeyboardKey.return.rawValue, "return")] {
            key(app, k, [], "search-\(name)")
            note("search \(name) field=\(focus(app.searchFields.firstMatch)) \(says(app))")
        }
        app.terminate()
        app = launch(["TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Find the slow query", "TC_TEST_SEGMENT": "chat", "TC_TEST_PANEL": "agents"])
        note("panel start \(says(app))")
        for (k, name) in [(XCUIKeyboardKey.downArrow.rawValue, "down"), (XCUIKeyboardKey.upArrow.rawValue, "up"),
                          (XCUIKeyboardKey.return.rawValue, "return")] {
            key(app, k, [], "panel-\(name)")
            note("panel \(name) \(says(app))")
        }
        app.terminate()
    }

    /// Return in the composer under `returnSends` (TC_TEST_DESK_FLAGS), with the Return log (TC_TEST_KEYLOG): Return
    /// sends once, ⇧Return adds a line, ⌘Return sends, marked text is left alone; then ⌘, under `settingsKey`.
    @MainActor
    func testReturnAndComma() {
        guard wants("return") else { return }
        XCUIDevice.shared.orientation = .landscapeLeft
        let log = env["TC_KEYS_KEYLOG"] ?? (out + "/keylog.txt")
        var app = launch(["TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Read the config loader", "TC_TEST_SEGMENT": "chat",
                          "TC_TEST_DESK_FLAGS": "returnSends", "TC_TEST_KEYLOG": log])
        let field = composer(app)
        note("return field exists=\(field.exists) textFields=\(app.textFields.count) textViews=\(app.textViews.count)")
        // The field is looked up again before each read: SwiftUI hands the focused field a new element.
        func value() -> String { let f = composer(app); return f.exists ? "\(f.value ?? "")" : "absent" }
        func sent(_ words: String) -> Int { app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).count }
        if field.exists {
            field.tap()
            sleep(1)
            app.typeText("first line")
            app.typeKey(XCUIKeyboardKey.return.rawValue, modifierFlags: .shift)
            app.typeText("second line")
            sleep(1)
            note("return after shift-Return value=[\(value())]")
            shot("return-1-shift-return")
            app.typeKey(XCUIKeyboardKey.return.rawValue, modifierFlags: [])
            usleep(100_000)
            app.typeKey(XCUIKeyboardKey.return.rawValue, modifierFlags: [])
            sleep(2)
            note("return after Return (and one more at once) value=[\(value())] sent=\(sent("second line"))")
            shot("return-2-return")
            app.typeText("by command")
            app.typeKey(XCUIKeyboardKey.return.rawValue, modifierFlags: .command)
            sleep(2)
            note("return after cmd-Return value=[\(value())] sent=\(sent("by command"))")
            shot("return-3-cmd-return")
        }
        app.terminate()
        app = launch(["TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Read the config loader", "TC_TEST_SEGMENT": "chat",
                      "TC_TEST_DESK_FLAGS": "returnSends", "TC_TEST_KEYLOG": log, "TC_TEST_MARKED": "かな"])
        let marked = composer(app)
        if marked.exists {
            marked.tap()
            sleep(3)
            note("marked before Return value=[\(value())]")
            app.typeKey(XCUIKeyboardKey.return.rawValue, modifierFlags: [])
            sleep(2)
            note("marked after Return value=[\(value())] sent=\(sent("かな"))")
            shot("return-4-marked")
        }
        app.terminate()
        let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        app = launch(["TC_TEST_ROUTE": "home", "TC_TEST_DESK_FLAGS": "settingsKey"])
        key(app, ",", .command, "comma-bound")
        note("comma bound app.state=\(app.state.rawValue) settings.state=\(settings.state.rawValue) docketSettings=\(app.navigationBars["Settings"].exists)")
        app.terminate()
        app = launch(["TC_TEST_ROUTE": "home"])
        key(app, ",", .command, "comma-unbound")
        note("comma unbound app.state=\(app.state.rawValue) settings.state=\(settings.state.rawValue) docketSettings=\(app.navigationBars["Settings"].exists)")
        app.terminate()
    }

    /// The composer's field: by its placeholder ("Message"), else the screen's one text field or text view.
    @MainActor
    private func composer(_ app: XCUIApplication) -> XCUIElement {
        let byPlaceholder = NSPredicate(format: "placeholderValue CONTAINS[c] 'Message'")
        for _ in 0..<20 {
            for query in [app.textFields.matching(byPlaceholder), app.textViews.matching(byPlaceholder), app.textFields, app.textViews]
            where query.firstMatch.exists {
                return query.firstMatch
            }
            sleep(1)
        }
        return app.textFields.firstMatch
    }

    /// On a phone nothing answers: ⌘N and ⌘B leave the screen as it was.
    @MainActor
    func testPhoneKeys() {
        guard wants("phone") else { return }
        let app = launch(["TC_TEST_ROUTE": "home"])
        note("phone start \(says(app))")
        key(app, "n", .command, "phone-cmd-n")
        note("phone cmd-n \(says(app))")
        key(app, XCUIKeyboardKey.escape.rawValue, [], "phone-escape")
        key(app, "b", .command, "phone-cmd-b")
        note("phone cmd-b \(says(app))")
        app.terminate()
    }
}
