import XCTest

/// Servers on the phone and the iPad, used as he uses them (docs/agents/servers.md "14. The phone"): each part is one
/// launch against `scripts/ios-servers-host.ts`, whose control panel does what an agent, or he at his desk, does
/// meanwhile, and answers what the service itself holds. `scripts/ios-servers-proof.sh` runs it. Each check is a line of
/// `servers.log`, each step a picture beside it; `TC_SERVERS_PART` picks the parts (comma separated; all when unset).
final class ServersTests: XCTestCase {
    private let env = ProcessInfo.processInfo.environment
    private var out: String { env["TC_SERVERS_OUT"] ?? NSTemporaryDirectory() }
    private var ids: [String: String] {
        (try? JSONDecoder().decode([String: String].self, from: Data((env["TC_SERVERS_IDS"] ?? "{}").utf8))) ?? [:]
    }
    private var pad: Bool { MainActor.assumeIsolated { UIDevice.current.userInterfaceIdiom == .pad } }

    override func setUp() {
        continueAfterFailure = true
    }

    // MARK: - the walk's tools

    private func wants(_ part: String) -> Bool {
        let parts = (env["TC_SERVERS_PART"] ?? "").split(separator: ",").map(String.init)
        return parts.isEmpty || parts.contains(part)
    }

    @MainActor
    private func launch(_ extra: [String: String] = ["TC_TEST_ROUTE": "servers"], arguments: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["TC_TEST_PAIR_LINK"] = env["TC_TEST_PAIR_LINK"] ?? ""
        app.launchEnvironment["TC_TEST_PAIR_NAME"] = "Studio"
        // the simulator counts the Mac's keyboard as its own: the phone has none, the iPad's walk types on one
        app.launchEnvironment["TC_TEST_HARDWARE_KEYBOARD"] = pad ? "1" : "0"
        for (key, value) in extra { app.launchEnvironment[key] = value }
        app.launchArguments = arguments
        // a part that failed half way may have left it turned
        XCUIDevice.shared.orientation = pad ? .landscapeLeft : .portrait
        app.launch()
        return app
    }

    private func check(_ name: String, _ ok: Bool, _ seen: @autoclosure () -> Any = "") {
        let line = ok ? "PASS  \(name)\n" : "FAIL  \(name): \(seen())\n"
        let url = URL(fileURLWithPath: out).appending(path: "servers.log")
        if let handle = try? FileHandle(forWritingTo: url) {
            handle.seekToEndOfFile()
            handle.write(Data(line.utf8))
            try? handle.close()
        } else {
            try? Data(line.utf8).write(to: url)
        }
        XCTAssert(ok, line)
    }

    @MainActor
    private func shot(_ name: String, settle: TimeInterval = 0.6) {
        wait(settle)
        let png = XCUIScreen.main.screenshot().pngRepresentation
        try? png.write(to: URL(fileURLWithPath: out).appending(path: "\(pad ? "pad" : "phone")-\(name).png"))
    }

    @MainActor
    private func wait(_ seconds: TimeInterval) { RunLoop.current.run(until: .now.addingTimeInterval(seconds)) }

    @MainActor
    private func until(_ seconds: TimeInterval = 10, _ test: () -> Bool) -> Bool {
        let end = Date.now.addingTimeInterval(seconds * 2) // this Mac builds other things meanwhile
        while Date.now < end {
            if test() { return true }
            wait(0.2)
        }
        return test()
    }

    @MainActor
    private func at(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }

    @MainActor
    @discardableResult
    private func press(_ app: XCUIApplication, _ id: String, within seconds: TimeInterval = 10) -> Bool {
        let element = at(app, id)
        guard element.waitForExistence(timeout: seconds) else {
            check("there is \(id) to press", false, app.debugDescription.prefix(6000))
            return false
        }
        element.tap()
        return true
    }

    @MainActor
    @discardableResult
    private func choose(_ app: XCUIApplication, _ words: String) -> Bool {
        let button = app.buttons[words].firstMatch
        guard button.waitForExistence(timeout: 15) else {
            check("there is “\(words)” to press", false, app.debugDescription.prefix(6000))
            return false
        }
        button.tap()
        return true
    }

    @MainActor
    private func back(_ app: XCUIApplication) {
        let button = app.navigationBars.buttons["BackButton"].firstMatch
        if button.exists { button.tap() } else { app.navigationBars.buttons.element(boundBy: 0).tap() }
        wait(0.7)
    }

    /// The control panel: what an agent (`thread`) or he at his desk asks of the service. nil when it was refused.
    @discardableResult
    private func ask(_ path: String, _ body: [String: Any]) -> Any? {
        guard let base = env["TC_SERVERS_CONTROL"], let url = URL(string: base + path) else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        nonisolated(unsafe) var answer: Any?
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: request) { data, response, _ in
            if (response as? HTTPURLResponse)?.statusCode == 200, let data { answer = try? JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed) }
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + 25)
        return answer
    }

    @discardableResult
    private func call(_ method: String, _ params: [String: Any], thread: String? = nil) -> [String: Any]? {
        var body: [String: Any] = ["method": method, "params": params]
        if let thread { body["thread"] = thread }
        let answer = ask("/call", body) as? [String: Any]
        return answer?["done"] as? [String: Any] ?? (answer?["waits"] as? [String: Any])
    }

    private func state() -> [String: Any] { call("servers.state", [:]) ?? [:] }
    private func rows(_ of: String) -> [[String: Any]] { state()[of] as? [[String: Any]] ?? [] }
    private func terminal(_ id: String) -> [String: Any]? { rows("terminals").first { $0["id"] as? String == id } }
    private func cells(_ id: String) -> [Int] { [terminal(id)?["cols"] as? Int ?? 0, terminal(id)?["rows"] as? Int ?? 0] }
    private func driver(_ id: String) -> String { ((terminal(id)?["driver"] as? [String: Any])?["who"] as? String) ?? "nobody" }
    /// What the shell shows, by the service's own copy of its screen: no picture has to be read.
    private func screen(_ id: String) -> String { (call("servers.terminal.text", ["terminalId": id, "lines": 60])?["text"] as? String) ?? "" }
    private func newest(on name: String) -> String {
        rows("terminals").filter { $0["serverId"] as? String == ids[name] && $0["state"] as? String == "open" }
            .max { ($0["openedAt"] as? Int ?? 0) < ($1["openedAt"] as? Int ?? 0) }?["id"] as? String ?? ""
    }
    private func text(of file: String, on name: String) -> String {
        guard let data = call("servers.files.read", ["serverId": ids[name] ?? "", "file": file])?["data"] as? String else { return "" }
        return String(decoding: Data(base64Encoded: data) ?? Data(), as: UTF8.self)
    }

    /// Typed where the caret is. XCTest ends the whole walk at a key with no caret to take it, so that is a line of its own.
    @MainActor
    private func type(_ app: XCUIApplication, _ words: String) {
        guard app.keyboards.firstMatch.waitForExistence(timeout: 15) else { return check("a keyboard is up to type \(words.debugDescription)", false) }
        app.typeText(words)
    }

    // MARK: - the parts

    /// One test for all of them: after each test XCTest waits five minutes for the simulator's crash reporter (Xcode 27.1).
    /// The last line lets the script end the run without that wait.
    @MainActor
    func testServers() {
        walkList()
        walkTerminal()
        walkThread()
        walkAsks()
        walkSignIn()
        walkNotice()
        walkFiles()
        walkLooks()
        walkPad()
        check("the walk came to its end", true)
    }

    /// The list by group, its search, and a server that shows another key.
    @MainActor
    private func walkList() {
        guard wants("list") else { return }
        let app = launch()
        check("the list shows every server", at(app, "server-row-web-1").waitForExistence(timeout: 40), app.debugDescription.prefix(6000))
        for name in ids.keys.sorted() { check("\(name) has a row", at(app, "server-row-\(name)").exists) }
        check("it is in its groups", app.staticTexts["Production"].exists && app.staticTexts["Testing"].exists && app.staticTexts["No group"].exists)
        shot("01-list")

        let find = app.searchFields.firstMatch
        check("the search is within reach", find.waitForExistence(timeout: 15))
        if find.exists {
            find.tap()
            find.typeText("web")
            check("the search leaves what matches", until { !self.at(app, "server-row-db-1").exists } && at(app, "server-row-web-2").exists)
            shot("03-search")
            find.buttons.firstMatch.tap()
            for word in ["Cancel", "Close", "close"] where app.buttons[word].firstMatch.exists { app.buttons[word].firstMatch.tap(); break }
        }

        press(app, "server-row-old-shop")
        shot("04-offline")
        check("one that is off says why, and offers another try", at(app, "server-trouble").waitForExistence(timeout: 15))
        if !pad { back(app) }

        press(app, "server-row-mail")
        check("another key is shown, old and new", at(app, "server-changed-key").waitForExistence(timeout: 15))
        shot("05-changed-key")
        choose(app, "Trust the New Key")
        check("trusted, the question goes", until { !self.at(app, "server-changed-key").exists }, app.debugDescription.prefix(4000))
    }

    /// A shell of his own: typed in, the keys a phone lacks, a turn of the phone, and the way back to it.
    @MainActor
    private func walkTerminal() {
        guard wants("terminal") else { return }
        let app = launch()
        press(app, "server-row-web-1", within: 40)
        shot("10-server")
        press(app, "server-new-terminal")
        check("a new terminal opens", until(15) { !self.newest(on: "web-1").isEmpty })
        let id = newest(on: "web-1")
        check("the shell greets him", until { self.screen(id).contains("deploy@web-1") }, screen(id))
        check("the keyboard is up at once", until(5) { app.keyboards.firstMatch.exists })
        shot("11-terminal")
        let held = cells(id)
        check("the shell is as wide as the screen holds", held[0] >= 40 && held[0] <= (pad ? 220 : 70) && held[1] >= 8, held)

        type(app, "cd shop && ./deploy.sh\n")
        check("what he types runs", until(20) { self.screen(id).contains("Release 214 is live") }, screen(id))
        shot("12-deployed")

        type(app, "cat sho")
        press(app, "key-tab")
        check("Tab completes", until { self.screen(id).contains("cat shop.conf") }, screen(id))
        type(app, "\n")
        type(app, "tail -f access.log\n")
        wait(2)
        shot("13-following")
        press(app, "key-ctrl")
        shot("14-ctrl-held", settle: 0.2)
        type(app, "c")
        type(app, "echo stopped\n")
        check("Ctrl and C stop what runs, and Ctrl lets go after one key", until { self.screen(id).contains("\nstopped") }, screen(id))
        press(app, "key-up")
        press(app, "key-up")
        check("Up brings the last commands", until { self.screen(id).trimmingCharacters(in: .whitespacesAndNewlines).hasSuffix("tail -f access.log") }, screen(id).suffix(200))
        // Ctrl and U clear the line; Esc after it, since a shell joins Esc to the key that follows
        press(app, "key-ctrl")
        type(app, "u")
        press(app, "key-esc")
        press(app, "key-ctrl")
        type(app, "c")

        press(app, "key-keyboard")
        check("the keyboard goes, and the shell takes its room", until { self.cells(id)[1] > held[1] + 4 }, cells(id))
        shot("15-no-keyboard")

        let tall = cells(id)
        XCUIDevice.shared.orientation = pad ? .portrait : .landscapeLeft
        check("turned, the shell is refitted once it stands still", until { self.cells(id)[0] != tall[0] }, cells(id))
        shot("16-turned", settle: 1.2)
        XCUIDevice.shared.orientation = pad ? .landscapeLeft : .portrait
        check("turned back, it is as it was", until { self.cells(id) == tall }, "\(cells(id)) for \(tall)")

        press(app, "terminal-menu")
        shot("17-menu")
        choose(app, "Larger Text")
        check("larger text holds fewer columns", until { self.cells(id)[0] < tall[0] }, cells(id))
        press(app, "terminal-menu")
        choose(app, "Smaller Text")

        press(app, "key-keyboard")
        check("and comes back", until(4) { app.keyboards.firstMatch.exists })

        // a look at another app, then a long one
        XCUIDevice.shared.press(.home)
        wait(3)
        app.activate()
        shot("18-back-at-once", settle: 0.25)
        check("back, it stands on the same terminal", at(app, "terminal-page").exists)
        check("a short look keeps the keyboard", driver(id) == "owner", driver(id))
        XCUIDevice.shared.press(.home)
        check("a phone put away lets the shell go", until(32) { self.driver(id) == "nobody" }, driver(id))
        call("servers.terminal.type", ["terminalId": id, "text": "echo while away\r"])
        app.activate()
        shot("19-back-after-long", settle: 0.25)
        type(app, "echo typed-on-return\n")
        check("what he types as he comes back is whole", until { self.screen(id).contains("\ntyped-on-return") }, screen(id))
        check("back, it has the shell again", until(8) { self.driver(id) == "owner" }, driver(id))
        shot("20-back-caught-up", settle: 1)

        back(app)
        check("the page lists what still runs", at(app, "terminal-row-\(id)").waitForExistence(timeout: 15))
        shot("21-still-running")
        press(app, "terminal-row-\(id)")
        press(app, "terminal-menu")
        choose(app, "End Terminal…")
        choose(app, "End")
        check("ended, its last screen stays and says so", at(app, "terminal-line").waitForExistence(timeout: 15))
        shot("22-ended")
    }

    /// An agent's shell, reached from its thread: watched without a trace, taken over, handed back.
    @MainActor
    private func walkThread() {
        guard wants("thread") else { return }
        guard let web = ids["web-1"], let made = call("servers.terminal.open", ["serverId": web, "cols": 100, "rows": 30, "title": "restart"], thread: "release"), let id = made["id"] as? String else {
            return check("the agent opens a shell", false)
        }
        call("servers.terminal.type", ["terminalId": id, "text": "cd shop && ./restart.sh\r"], thread: "release")
        let app = launch(["TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Put release 214 live"])
        check("the thread shows its shell over the composer", at(app, "thread-terminals").waitForExistence(timeout: 40), app.debugDescription.prefix(6000))
        shot("30-thread")
        press(app, "thread-terminals")
        check("it opens on the shell", at(app, "terminal-page").waitForExistence(timeout: 15))
        shot("31-watching", settle: 1.2)
        check("no keyboard comes up to watch", !app.keyboards.firstMatch.exists)
        XCUIDevice.shared.orientation = pad ? .portrait : .landscapeLeft
        shot("32-watching-turned", settle: 1.2)
        check("a phone that watches reshapes nothing", cells(id) == [100, 30], cells(id))
        XCUIDevice.shared.orientation = pad ? .landscapeLeft : .portrait
        wait(1)

        press(app, "terminal-verb")
        check("Take Over gives him the keyboard", until { self.driver(id) == "owner" }, driver(id))
        check("the shell takes this screen's size", until { self.cells(id) != [100, 30] }, cells(id))
        shot("33-taken-over", settle: 1)
        type(app, "n\n")
        check("he answers the question", until { self.screen(id).contains("Left running") }, screen(id))
        check("the agent's typing is refused meanwhile", ask("/call", ["thread": "release", "method": "servers.terminal.type", "params": ["terminalId": id, "text": "ls\r"]]) == nil)
        press(app, "terminal-verb")
        check("Hand Back lets go", until { self.driver(id) != "owner" }, driver(id))
        call("servers.terminal.type", ["terminalId": id, "text": "echo the agent again\r"], thread: "release")
        check("the agent types again", until { self.screen(id).contains("\nthe agent again") }, screen(id))
        shot("34-handed-back", settle: 1)
        back(app)
        check("Back leads to the thread", at(app, "thread-terminals").waitForExistence(timeout: 15))
        call("servers.terminal.open", ["serverId": web, "cols": 100, "rows": 30, "title": "logs"], thread: "release")
        check("two shells are picked from a menu", app.staticTexts["2 terminals"].waitForExistence(timeout: 15))
        press(app, "thread-terminals")
        shot("35-two")
    }

    /// The acts that wait for him: a command, a one-time yes, a password, and the answer from the notice.
    @MainActor
    private func walkAsks() {
        guard wants("asks") else { return }
        guard let db = ids["db-1"] else { return check("db-1 is there", false) }
        let app = launch(["TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Check the nightly backup"])
        _ = app.wait(for: .runningForeground, timeout: 20)
        wait(8)
        @MainActor func run(_ command: String) -> String { (call("servers.run", ["serverId": db, "command": command], thread: "backup")?["id"] as? String) ?? "" }
        @MainActor func waits() -> [[String: Any]] { rows("waits") }

        _ = run("rm -rf ./shop/releases/212 && ls ./shop/releases")
        let card = at(app, "server-wait")
        check("the card comes to the thread", card.waitForExistence(timeout: 12), app.debugDescription.prefix(6000))
        shot("40-ask")
        check("the card says exactly what would run", app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "rm -rf ./shop/releases/212 && ls")).firstMatch.exists)
        choose(app, "Deny")
        check("denied, it goes, and nothing ran", until { waits().isEmpty && !card.exists }, waits())
        check("the folder is still there", (call("servers.files.list", ["serverId": db, "folder": "~/shop/releases"])?["files"] as? [[String: Any]])?.contains { $0["name"] as? String == "212" } == true)

        _ = run("uptime")
        check("another comes", card.waitForExistence(timeout: 15))
        choose(app, "Allow once")
        check("allowed, it runs", until { self.rows("runs").contains { $0["command"] as? String == "uptime" && $0["endedAt"] is Int } }, rows("runs"))

        call("servers.access.set", ["of": ["at": "server", "id": db], "access": "free"], thread: "backup")
        check("an act that is his alone asks for one yes", card.waitForExistence(timeout: 15))
        shot("41-owner")
        check("and offers no standing one", !app.buttons["Allow for this thread"].exists && !app.buttons["Allow for This Thread"].exists)
        choose(app, "Deny")
        check("it goes", until { waits().isEmpty })

        // a server pointed at another address: what it was and will be, and what is forgotten with it
        call("servers.save", ["id": db, "patch": ["host": "10.9.8.7"]], thread: "backup")
        check("a server pointed elsewhere asks him first", card.waitForExistence(timeout: 15))
        check("with the new address and what is forgotten", app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'host 10.9.8.7' AND label CONTAINS 'known identity are forgotten'")).firstMatch.exists, app.debugDescription.prefix(6000))
        shot("41-pointed-elsewhere")
        choose(app, "Deny")
        check("denied, it stays where it was", until { waits().isEmpty && self.rows("servers").contains { $0["id"] as? String == db && $0["host"] as? String == "127.0.0.1" } })

        _ = ask("/call", ["thread": "backup", "method": "servers.secret.ask", "params": ["of": ["at": "server", "id": db]]])
        let field = at(app, "server-secret")
        check("a password is typed on the card", field.waitForExistence(timeout: 15))
        shot("42-secret")
        if field.exists {
            field.tap()
            field.typeText("not-a-real-one")
            shot("43-secret-typed")
            choose(app, "Save")
            check("saved, the ask is answered", until { waits().isEmpty }, waits())
        }
    }

    /// A sign-in that waits for him: a passphrase typed on the phone, one he says no to, and a touch given at the computer.
    @MainActor
    private func walkSignIn() {
        guard wants("signin") else { return }
        guard let vault = ids["vault"] else { return check("vault is there", false) }
        func asks() -> Bool { rows("live").contains { $0["asks"] is [String: Any] } }
        let app = launch()
        press(app, "server-row-vault", within: 40)
        press(app, "server-new-terminal")
        let card = at(app, "server-sign-in")
        check("the card comes while the terminal opens", card.waitForExistence(timeout: 15), app.debugDescription.prefix(6000))
        check("it says which key and which server", app.staticTexts["Passphrase for id_ed25519, to sign in to vault"].exists)
        check("and how long he has", app.staticTexts.matching(NSPredicate(format: "label ENDSWITH ' s left'")).firstMatch.exists)
        shot("46-passphrase")
        choose(app, "Cancel")
        check("a no takes it away", until { !card.exists && !asks() })
        check("and the page says why nothing opened", app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'was not given'")).firstMatch.waitForExistence(timeout: 10), app.debugDescription.prefix(6000))
        shot("47-no-answer")

        press(app, "server-new-terminal")
        let field = at(app, "server-sign-in-field")
        check("he is asked again", field.waitForExistence(timeout: 15))
        guard field.exists else { return }
        field.tap()
        field.typeText("open sesame")
        shot("48-passphrase-typed")
        choose(app, "Sign In")
        check("signed in, his terminal opens", at(app, "terminal-page").waitForExistence(timeout: 20), app.debugDescription.prefix(6000))
        check("and the card is gone", until { !card.exists })
        shot("49-signed-in", settle: 1.5)

        ask("/touch", ["server": vault])
        check("a touch is asked for over what is open", card.waitForExistence(timeout: 15))
        check("and said to be given at the computer", app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH 'Touch it at '")).firstMatch.exists)
        shot("49-touch")
        choose(app, "Cancel")
        check("it goes", until { !card.exists && !asks() })

        // the same over the composer of a thread that has a shell there
        call("servers.terminal.open", ["serverId": vault, "cols": 80, "rows": 24, "title": "backup"], thread: "release")
        let thread = launch(["TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Put release 214 live"])
        check("the thread has its shell there", at(thread, "thread-terminals").waitForExistence(timeout: 40))
        ask("/touch", ["server": vault])
        check("the thread shows the sign-in its shell brought on", at(thread, "server-sign-in").waitForExistence(timeout: 10), thread.debugDescription.prefix(6000))
        shot("49-touch-in-thread")
        choose(thread, "Cancel")
        check("answered there, it goes", until { !asks() })
    }

    /// The same act denied from its notice, with the app in the background: a notice never offers Allow.
    @MainActor
    private func walkNotice() {
        guard wants("notice"), let device = env["TC_SERVERS_DEVICE"], let db = ids["db-1"] else { return }
        let app = launch(["TC_TEST_ROUTE": "settings"])
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let notify = app.switches["push-row"].firstMatch
        guard notify.waitForExistence(timeout: 40) else { return check("Settings has its notices row", false, app.debugDescription.prefix(6000)) }
        // its switch stands at the row's end
        let knob = notify.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5))
        if notify.value as? String == "1" { knob.tap(); wait(2) }
        knob.tap()
        let permit = springboard.alerts.buttons["Allow"].firstMatch
        check("the phone asks whether Docket may notify", permit.waitForExistence(timeout: 15), "\(notify.value ?? "") \(notify.label)")
        shot("43-notices", settle: 0.2)
        if permit.exists { permit.tap() }
        wait(2)

        call("servers.run", ["serverId": db, "command": "df -h"], thread: "backup")
        guard until(10, { !self.rows("waits").isEmpty }), let waiting = rows("waits").first?["id"] as? String else { return check("one more waits", false) }
        XCUIDevice.shared.press(.home)
        wait(1)
        let sent = ask("/notice", ["device": device, "thread": "backup", "wait": waiting, "body": "Run on db-1: df -h"])
        shot("44-sent", settle: 1.5)
        let notice = springboard.otherElements["NotificationShortLookView"].firstMatch
        check("the notice comes", notice.waitForExistence(timeout: 10), "\(sent ?? "refused") \(springboard.debugDescription.prefix(4000))")
        shot("44-notice", settle: 0.2)
        guard notice.exists else { return }
        notice.press(forDuration: 1.2)
        let deny = springboard.buttons["Deny"].firstMatch
        check("it has Deny alone", deny.waitForExistence(timeout: 15) && !springboard.buttons["Allow"].firstMatch.exists)
        shot("45-notice-open")
        let ran = rows("runs").count
        if deny.exists { deny.tap() }
        check("Deny on the notice ends the wait, and nothing ran", until(15) { self.rows("waits").isEmpty } && rows("runs").count == ran, rows("waits"))
    }

    /// His files there: a folder, an edit, one that changed under him, a picture, a log that grows, and the copies.
    @MainActor
    private func walkFiles() {
        guard wants("files") else { return }
        guard let web = ids["web-1"], let db = ids["db-1"] else { return check("the servers are there", false) }
        let app = launch()
        press(app, "server-row-web-1", within: 40)
        press(app, "server-files")
        press(app, "server-file-shop")
        check("the folder opens, folders first", at(app, "server-file-releases").waitForExistence(timeout: 15))
        check("a hidden file stays hidden", !at(app, "server-file-.env").exists)
        shot("50-folder")

        press(app, "server-file-shop.conf")
        let words = at(app, "server-file-text")
        check("a text file opens as text", words.waitForExistence(timeout: 15))
        shot("51-text")
        words.tap()
        words.typeText("# from the phone\n")
        shot("52-edited")
        press(app, "server-file-save")
        check("saved, it is so on the server", until { self.text(of: "~/shop/shop.conf", on: "web-1").contains("# from the phone") }, text(of: "~/shop/shop.conf", on: "web-1"))
        if let home = env["TC_SERVERS_HOME"] { try? "listen 9090;\n".write(toFile: "\(home)/shop/shop.conf", atomically: true, encoding: .utf8) }
        words.typeText("# and more\n")
        press(app, "server-file-save")
        check("a file that changed there meanwhile asks first", app.alerts.firstMatch.waitForExistence(timeout: 15))
        shot("53-changed-since")
        if app.alerts.firstMatch.exists { app.alerts.buttons["Open Theirs"].tap() }
        check("theirs is opened, not written over", until { (words.value as? String)?.contains("listen 9090") == true } && text(of: "~/shop/shop.conf", on: "web-1") == "listen 9090;\n", words.value ?? "")
        back(app)

        press(app, "server-file-logo.png")
        shot("54-picture", settle: 3)
        back(app)
        press(app, "server-file-access.log")
        _ = words.waitForExistence(timeout: 15)
        let first = (words.value as? String) ?? ""
        check("a log is shown from its end, and follows", until { ((words.value as? String) ?? "").count > first.count })
        shot("55-log")
        back(app)

        press(app, "server-folder-add")
        shot("56-add")
        choose(app, "New Folder…")
        type(app, "from-phone")
        choose(app, "Create")
        check("a new folder stands there", at(app, "server-file-from-phone").waitForExistence(timeout: 15))
        at(app, "server-file-from-phone").press(forDuration: 1)
        shot("57-row-menu")
        choose(app, "Delete…")
        app.alerts.buttons["Delete"].tap()
        check("deleted, it is gone", until { !self.at(app, "server-file-from-phone").exists })

        press(app, "server-folder-add")
        choose(app, "Upload a Photo…")
        let photo = app.images.matching(NSPredicate(format: "label BEGINSWITH 'Photo'")).firstMatch
        if photo.waitForExistence(timeout: 12) {
            photo.tap()
            check("a photo of the phone's is there", until(25) { app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'server-file-IMG_'")).firstMatch.exists }, app.debugDescription.prefix(4000))
        } else {
            check("the photo picker shows a photo", false, app.debugDescription.prefix(4000))
        }
        shot("58-uploaded")
        back(app)
        back(app)

        // a copy his desk started, onto a name that is taken
        call("servers.transfers.start", ["from": [["at": "server", "serverId": db, "file": "~/shop/config.yml"]], "to": ["at": "server", "serverId": web, "file": "~/shop"], "clash": "ask"])
        let copy = at(app, "server-copy")
        check("the server's page shows the copy", copy.waitForExistence(timeout: 10), app.debugDescription.prefix(6000))
        shot("59-copy-asks")
        choose(app, "Answer")
        choose(app, "Replace")
        check("answered, it ends", until(15) { self.rows("transfers").contains { $0["state"] as? String == "done" } }, rows("transfers"))
        shot("60-copied")
    }

    /// The screens in the dark, and at a large reading size: pictures to look at, with nothing cut from the list's names.
    @MainActor
    private func walkLooks() {
        guard wants("looks") else { return }
        defer { XCUIDevice.shared.appearance = .light }
        let looks: [(String, XCUIDevice.Appearance, [String])] = [
            ("dark", .dark, []),
            ("large", .light, ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        ]
        for (look, appearance, arguments) in looks {
            XCUIDevice.shared.appearance = appearance
            let app = launch(arguments: arguments)
            check("\(look): the list", at(app, "server-row-web-1").waitForExistence(timeout: 40))
            shot("70-\(look)-list")
            press(app, "server-row-web-1")
            shot("71-\(look)-server")
            press(app, "server-files")
            press(app, "server-file-shop")
            _ = at(app, "server-file-releases").waitForExistence(timeout: 15)
            shot("72-\(look)-folder")
            back(app)
            back(app)
            press(app, "server-new-terminal")
            _ = app.keyboards.firstMatch.waitForExistence(timeout: 15)
            type(app, "cd shop && ./deploy.sh\n")
            wait(6)
            shot("73-\(look)-terminal")
            app.terminate()
        }
    }

    /// The iPad in one launch: the list beside a terminal, a hardware keyboard's keys, a turn, and an act that waits.
    @MainActor
    private func walkPad() {
        guard pad, wants("pad"), let db = ids["db-1"] else { return }
        let app = launch()
        press(app, "server-row-web-1", within: 40)
        press(app, "server-new-terminal")
        check("pad: the list stands beside the terminal", at(app, "terminal-page").waitForExistence(timeout: 15) && at(app, "server-row-web-1").exists)
        let id = newest(on: "web-1")
        check("pad: the shell is his", until { self.driver(id) == "owner" && self.screen(id).contains("deploy@web-1") }, driver(id))
        // each as a key of a keyboard that is attached, not as text put in
        for letter in "sleep 60" { app.typeKey(String(letter), modifierFlags: []) }
        app.typeKey(.return, modifierFlags: [])
        wait(1)
        app.typeKey("c", modifierFlags: .control)
        for letter in "echo keys" { app.typeKey(String(letter), modifierFlags: []) }
        app.typeKey(.return, modifierFlags: [])
        check("pad: keys, Return and Ctrl-C reach the shell", until { self.screen(id).contains("\nkeys") && self.screen(id).contains("^C") }, screen(id))
        app.typeKey(.upArrow, modifierFlags: [])
        check("pad: Up brings the last command", until { self.screen(id).components(separatedBy: "echo keys").count == 3 }, screen(id))
        app.typeKey("u", modifierFlags: .control)
        shot("80-beside")
        let wide = cells(id)
        XCUIDevice.shared.orientation = .portrait
        check("pad: turned, the shell is refitted", until { self.cells(id) != wide }, cells(id))
        shot("81-turned", settle: 1.2)
        XCUIDevice.shared.orientation = .landscapeLeft
        // the software keyboard may stand there now, so the width alone
        check("pad: turned back, it is as wide as it was", until { self.cells(id)[0] == wide[0] }, "\(cells(id)) for \(wide)")

        press(app, "server-row-db-1")
        call("servers.run", ["serverId": db, "command": "df -h"], thread: "backup")
        check("pad: an act that waits stands on the server's page", at(app, "server-wait").waitForExistence(timeout: 10), app.debugDescription.prefix(6000))
        shot("82-ask")
        choose(app, "Allow once")
        check("pad: allowed, it runs", until { self.rows("runs").contains { $0["command"] as? String == "df -h" && $0["endedAt"] is Int } }, rows("runs"))
    }
}
