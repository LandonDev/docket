import XCTest

/// The look gallery's controls (Sources/Design/LookGallery.swift) in the theme
/// the simulator wears: the page, its menu open on its tick, and its alert,
/// each kept as a screenshot. No host is needed.
final class LookTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testControlsUnderTheNeutralTint() throws {
        let app = XCUIApplication()
        app.launchEnvironment["TC_TEST_ROUTE"] = "look"
        app.launch()
        let menu = app.buttons["look-menu"]
        XCTAssertTrue(menu.waitForExistence(timeout: 60), "the look gallery never appeared")
        sleep(2)
        keep(app, "look-controls")

        // The caret: the field focused, then let go with Return so the keyboard leaves the rest in view.
        app.textFields["look-field"].tap()
        sleep(1)
        keep(app, "look-caret")
        app.typeText("\n")
        sleep(1)

        menu.tap()
        sleep(1)
        keep(app, "look-menu")
        app.buttons["Three"].firstMatch.tap()
        sleep(1)

        app.buttons["look-alert"].tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 10), "the alert never showed")
        sleep(1)
        keep(app, "look-alert")
        app.alerts.firstMatch.buttons["Cancel"].tap()
        sleep(1)

        app.swipeUp()
        sleep(1)
        keep(app, "look-lower")
        app.swipeUp()
        sleep(1)
        keep(app, "look-bottom")
    }

    /// Our glyphs where the system draws them: the rows page's menu opened, and a row swiped to its actions.
    @MainActor
    func testGlyphsInAMenuAndASwipe() throws {
        let app = XCUIApplication()
        app.launchEnvironment["TC_TEST_ROUTE"] = "look"
        app.launchEnvironment["TC_TEST_SEGMENT"] = "rows"
        app.launch()
        let menu = app.buttons["look-glyph-menu"]
        XCTAssertTrue(menu.waitForExistence(timeout: 60), "the rows page never appeared")
        sleep(2)
        menu.tap()
        sleep(2)
        keep(app, "glyph-menu")
        app.buttons["Pin"].firstMatch.tap()
        sleep(1)
        let row = app.descendants(matching: .any)["look-swipe-row"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the swipe row is not there")
        row.swipeLeft()
        sleep(2)
        keep(app, "glyph-swipe")
    }

    @MainActor
    private func keep(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
