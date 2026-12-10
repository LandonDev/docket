import XCTest

/// The simulator proof (scripts/ios-sim-proof.sh): launch with a pairing
/// link in the environment, see the host appear and connect, open its
/// threads, open a thread, and keep a screenshot of each screen.
final class ProofTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testEnvironmentsThreadsAndATranscript() throws {
        let app = XCUIApplication()
        let env = ProcessInfo.processInfo.environment
        app.launchEnvironment["TC_TEST_PAIR_LINK"] = env["TC_TEST_PAIR_LINK"] ?? ""
        app.launchEnvironment["TC_TEST_PAIR_NAME"] = env["TC_TEST_PAIR_NAME"] ?? ""
        app.launch()

        let host = app.cells.matching(identifier: "environment-row").firstMatch
        XCTAssertTrue(host.waitForExistence(timeout: 60), "the paired host never appeared")
        // Online is the quiet dot alone (docs/DESIGN.md "A computer's state"): the row's word goes once it connects.
        let connecting = host.staticTexts["Connecting…"]
        wait(for: [expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: connecting)], timeout: 60)
        keep(app, "01-hosts")

        host.tap()
        let thread = app.cells.matching(identifier: "thread-row").firstMatch
        XCTAssertTrue(thread.waitForExistence(timeout: 60), "no thread listed")
        keep(app, "02-threads")

        thread.tap()
        let item = app.otherElements.matching(identifier: "transcript-item").firstMatch
        XCTAssertTrue(item.waitForExistence(timeout: 60), "the transcript never painted")
        // Let the first page settle and images load.
        sleep(3)
        keep(app, "03-thread")
        app.swipeDown()
        sleep(1)
        keep(app, "04-thread-earlier")
    }

    @MainActor
    func testMasterSelectionKeepsTheDraftAndLeavesTheLastRowReachable() throws {
        let env = ProcessInfo.processInfo.environment
        let link = try XCTUnwrap(env["TC_TEST_PAIR_LINK"])
        let app = XCUIApplication()
        app.launchEnvironment = [
            "TC_TEST_PAIR_LINK": link,
            "TC_TEST_PAIR_NAME": env["TC_TEST_PAIR_NAME"] ?? "Local test server",
            "TC_TEST_ROUTE": "home",
        ]
        app.launch()
        XCTAssertTrue(app.staticTexts["ios-workspace"].waitForExistence(timeout: 60))

        let draft = "Keep this draft"
        app.launchEnvironment = [
            "TC_TEST_ROUTE": "thread",
            "TC_TEST_THREAD": "Run the billing batch",
            "TC_TEST_SEGMENT": "board",
            "TC_TEST_OPEN": "select",
            "TC_TEST_ACTION": "draft:\(draft)",
        ]
        app.launch()

        let done = app.buttons["Done"]
        XCTAssertTrue(done.waitForExistence(timeout: 30), app.debugDescription)
        XCTAssertFalse(app.textViews.firstMatch.isHittable)
        XCTAssertFalse(app.textFields.firstMatch.isHittable)

        let last = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == %@ OR label BEGINSWITH %@", "master-row-ios-orders-done", "Currency table")
        ).firstMatch
        for _ in 0..<3 {
            if last.isHittable && last.frame.maxY <= done.frame.minY { break }
            app.swipeUp()
        }
        XCTAssertTrue(last.isHittable)
        XCTAssertLessThanOrEqual(last.frame.maxY, done.frame.minY)

        done.tap()
        let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        XCTAssertEqual(field.value as? String, draft)
    }

    @MainActor
    private func keep(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
