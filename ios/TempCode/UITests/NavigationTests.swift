import XCTest

/// The shell walked as a thumb walks it (`TC_PROOF_SET=nav`, scripts/ios-sim-proof.sh, over `seedWork` and `seedNav` of
/// scripts/lib/ios-work-seeds.ts): a tap, an edge swipe or a press on a tab, then what must be on screen. A line a step
/// in `nav.log`, with a shot of it.
final class NavigationTests: XCTestCase {
    private let env = ProcessInfo.processInfo.environment
    private var out: String { env["TC_NAV_OUT"] ?? NSTemporaryDirectory() }
    /// Counted over the whole class: each test starts the app afresh, so one wrong step hides none of the others.
    @MainActor private static var step = 0

    override func setUp() { continueAfterFailure = true }

    private func note(_ line: String) {
        let url = URL(fileURLWithPath: out).appending(path: "nav.log")
        let before = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        try? (before + line + "\n").write(to: url, atomically: true, encoding: .utf8)
        print("NAV \(line)")
    }

    @MainActor
    private func launch(_ extra: [String: String] = [:]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment = ["TC_TEST_PAIR_LINK": env["TC_TEST_PAIR_LINK"] ?? "", "TC_TEST_PAIR_NAME": env["TC_TEST_PAIR_NAME"] ?? "Local test server"].merging(extra) { $1 }
        app.launch()
        return app
    }

    /// Whether `what` shows, said and shot. The waits are long for a Mac under load; a step that is right never waits them out.
    @MainActor @discardableResult
    private func expect(_ said: String, _ what: XCUIElement, gone: XCUIElement? = nil, wait: TimeInterval = 40) -> Bool {
        Self.step += 1
        let step = Self.step
        var held = what.waitForExistence(timeout: wait)
        let until = Date().addingTimeInterval(20)
        while held, !(what.isHittable && gone?.isHittable != true), Date() < until { usleep(200_000) }
        held = held && what.isHittable && gone?.isHittable != true
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: out).appending(path: String(format: "%02d.png", step)))
        note("\(String(format: "%02d", step)) \(held ? "OK" : "WRONG") \(said)")
        if !held { XCTFail(said); note(String(XCUIApplication().debugDescription.prefix(5000))) }
        return held
    }

    @MainActor private func row(_ app: XCUIApplication, _ name: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND identifier BEGINSWITH 'workspace-'", name)).firstMatch
    }

    @MainActor private func thread(_ app: XCUIApplication, _ title: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    }

    /// A launch that starts clean on Home, whatever the last one left.
    private let home = ["TC_TEST_ROUTE": "home"]

    /// A thread at rest: once he has read it, it stands behind the job's "1 finished".
    @MainActor private func openInvoices(_ app: XCUIApplication) {
        let it = thread(app, "Overdue invoices")
        if !it.waitForExistence(timeout: 3) { app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'finished-'")).firstMatch.tap() }
        it.tap()
    }

    /// A swipe from the screen's left edge, the system's Back.
    @MainActor private func edgeBack(_ app: XCUIApplication) {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.002, dy: 0.5)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)))
    }

    @MainActor private func tab(_ app: XCUIApplication, _ name: String) -> XCUIElement { app.tabBars.buttons[name].firstMatch }

    @MainActor
    func test1ThreadsAndTheSwitcher() {
        let app = launch(home)
        let unify = row(app, "Unify"), composer = app.buttons["switcher"].firstMatch, places = app.buttons["work-view-mail"].firstMatch
        guard expect("Home lists the job", unify, wait: 180) else { return }
        expect("a repo linked to a job has no row of its own", row(app, "ios-workspace"), gone: row(app, "cosmic-web"))

        unify.tap()
        expect("a tap on the job opens its page, its places at the top", places)
        expect("the linked repo's threads stand on the job's page under its name", app.staticTexts["cosmic-web"].firstMatch)
        openInvoices(app)
        expect("a tap on a thread opens it", composer, gone: places)

        composer.tap()
        let other = row(app, "ios-workspace")
        expect("the switcher lists the other workspaces", other)
        other.tap()
        expect("a pick there opens that repo's page", app.buttons["repo-menu"].firstMatch, gone: composer)
        thread(app, "Rename the config keys again").tap()
        expect("a thread of it opens", composer)
        composer.tap()
        thread(app, "Overdue invoices").tap()
        expect("the switcher's first row is the last thread", thread(app, "Overdue invoices"))
        edgeBack(app)
        expect("the edge swipe goes back to that thread's job", places, gone: composer)
        edgeBack(app)
        expect("and then to Home", unify, gone: places)
    }

    @MainActor
    func test2Tabs() {
        let app = launch(home)
        let unify = row(app, "Unify"), places = app.buttons["work-view-mail"].firstMatch
        guard expect("Home again", unify, wait: 180) else { return }
        unify.tap()
        expect("the job's page again", places)
        app.buttons["work-view-files"].firstMatch.tap()
        expect("Files opens from the job's page", app.staticTexts["Files"].firstMatch, gone: places)
        tab(app, "Home").tap()
        expect("a second press on Home goes to its top", unify)

        tab(app, "Today").tap()
        _ = app.buttons["work-outbox"].firstMatch.waitForExistence(timeout: 5)
        tab(app, "Today").tap()
        let outbox = app.buttons["work-outbox"].firstMatch
        expect("Today shows the places for every job over the day", outbox)
        outbox.tap()
        expect("the Outbox opens", app.staticTexts["Outbox"].firstMatch, gone: outbox)
        edgeBack(app)
        expect("the edge swipe goes back to the places", outbox)
    }

    /// Where he left off: a thread in Home, then the app closed.
    @MainActor
    func test3LeftOff() {
        var app = launch(home)
        let unify = row(app, "Unify"), composer = app.buttons["switcher"].firstMatch
        guard expect("Home before he leaves", unify, wait: 180) else { return }
        unify.tap()
        openInvoices(app)
        expect("a thread is open", composer)
        sleep(2)
        app.terminate()
        app = launch()
        expect("the app opens again on that thread", app.buttons["switcher"].firstMatch, wait: 90)
        edgeBack(app)
        expect("over its job's page", app.buttons["work-view-mail"].firstMatch)
        edgeBack(app)
        expect("over Home", row(app, "Unify"))
        sleep(1)
        app.terminate()
    }

    /// From outside, on a cold launch: a notice about a thread of the linked repo.
    @MainActor
    func test4Notice() {
        let app = launch(["TC_TEST_ROUTE": "notification", "TC_TEST_NOTIFICATION": "Overdue invoices"])
        expect("a notice opens its thread", app.buttons["switcher"].firstMatch, wait: 90)
        sleep(2)
        edgeBack(app)
        expect("Back from it is its job's page", app.buttons["work-view-mail"].firstMatch)
        edgeBack(app)
        expect("and Home after that", row(app, "Unify"))
    }
}
