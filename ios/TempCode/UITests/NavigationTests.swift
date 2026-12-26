import XCTest

/// The shell walked as a thumb walks it (`TC_PROOF_SET=nav`, scripts/ios-sim-proof.sh, over `seedWork` and `seedNav` of
/// scripts/lib/ios-work-seeds.ts): a tap, an edge swipe or a press on a tab, then what must be on screen. A line a step
/// in `nav.log`, with a shot of it.
final class NavigationTests: XCTestCase {
    private let env = ProcessInfo.processInfo.environment
    private var out: String { env["TC_NAV_OUT"] ?? NSTemporaryDirectory() }
    private var step = 0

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

    /// Whether `what` shows within a few seconds, said and shot.
    @MainActor @discardableResult
    private func expect(_ said: String, _ what: XCUIElement, gone: XCUIElement? = nil, wait: TimeInterval = 8) -> Bool {
        step += 1
        var held = what.waitForExistence(timeout: wait)
        let until = Date().addingTimeInterval(4)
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

    /// A swipe from the screen's left edge, the system's Back.
    @MainActor private func edgeBack(_ app: XCUIApplication) {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.002, dy: 0.5)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)))
    }

    @MainActor private func tab(_ app: XCUIApplication, _ name: String) -> XCUIElement { app.tabBars.buttons[name].firstMatch }

    @MainActor
    func testTheShell() {
        var app = launch()
        let unify = row(app, "Unify"), composer = app.buttons["switcher"].firstMatch, places = app.buttons["work-view-mail"].firstMatch
        guard expect("Home lists the job", unify, wait: 60) else { return }
        expect("a repo linked to a job has no row of its own", row(app, "ios-workspace"), gone: row(app, "cosmic-web"))

        unify.tap()
        expect("a tap on the job opens its page, its places at the top", places)
        expect("the linked repo's threads stand on the job's page under its name", app.staticTexts["cosmic-web"].firstMatch)
        thread(app, "Overdue invoices").tap()
        expect("a tap on a thread opens it", composer, gone: places)

        composer.tap()
        let other = row(app, "ios-workspace")
        expect("the switcher lists the other workspaces", other)
        other.tap()
        expect("a pick there opens that repo's page", app.buttons["repo-menu"].firstMatch, gone: composer)
        thread(app, "Thread A").tap()
        expect("a thread of it opens", composer)
        composer.tap()
        thread(app, "Overdue invoices").tap()
        expect("the switcher's first row is the last thread", thread(app, "Overdue invoices"))
        edgeBack(app)
        expect("the edge swipe goes back to that thread's job", places, gone: composer)
        edgeBack(app)
        expect("and then to Home", unify, gone: places)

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
        expect("a second press on Today shows the places for every job", outbox)
        outbox.tap()
        expect("the Outbox opens", app.staticTexts["Outbox"].firstMatch, gone: outbox)
        edgeBack(app)
        expect("the edge swipe goes back to the places", outbox)

        // Where he left off: a thread in Home while Needs You is on screen, then the app closed.
        tab(app, "Home").tap()
        unify.tap()
        thread(app, "Overdue invoices").tap()
        expect("a thread is open", composer)
        sleep(2)
        app.terminate()
        app = launch()
        expect("the app opens again on that thread", app.buttons["switcher"].firstMatch, wait: 20)
        edgeBack(app)
        expect("over its job's page", app.buttons["work-view-mail"].firstMatch)
        edgeBack(app)
        expect("over Home", row(app, "Unify"))
        sleep(1)
        app.terminate()

        // From outside, on a cold launch: a notice about a thread of the linked repo.
        app = launch(["TC_TEST_ROUTE": "notification", "TC_TEST_NOTIFICATION": "Overdue invoices"])
        expect("a notice opens its thread", app.buttons["switcher"].firstMatch, wait: 20)
        sleep(2)
        edgeBack(app)
        expect("Back from it is its job's page", app.buttons["work-view-mail"].firstMatch)
        edgeBack(app)
        expect("and Home after that", row(app, "Unify"))
    }
}
