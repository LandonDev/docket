import XCTest

/// A thread's files on the paired computer and on one behind it (`TC_PROOF_SET=files-anywhere`, scripts/ios-sim-proof.sh,
/// over the seeds of scripts/lib/ios-files-seeds.ts): every link of the reply tapped once, what it opened written as a
/// line of `files.log` with the time it took, and a shot of it; then a computer that falls asleep and comes back while
/// a file waits, and what Resources lists. Taps go through XCUITest, with no window.
final class FilesAnywhereTests: XCTestCase {
    private let env = ProcessInfo.processInfo.environment
    private var out: String { env["TC_FILES_OUT"] ?? NSTemporaryDirectory() }
    private static let farName = "Studio Mac"
    private static let farId = "env_relayAvailable00000000"

    /// What a link opens, as the element that says it is on screen.
    private enum Shown: String, CaseIterable {
        case look = "host-file", text = "host-file-text", page = "host-file-page", words = "host-file-words", folder = "host-file-folder", failed = "host-file-failed"
    }

    private static let links: [(words: String, shown: Shown)] = [
        ("Trail map", .look), ("Tall poster", .look), ("Loop sketch", .look), ("Badge", .look), ("Field handbook", .look),
        ("Warm-up clip", .look), ("Bell", .look), ("Letter", .look), ("Budget", .look), ("Briefing", .look),
        ("Live page", .page), ("Read me", .words), ("Loader at its line", .text), ("Long log", .text), ("Stops", .text),
        ("Whole folder", .folder), ("Gone", .failed),
    ]

    override func setUp() { continueAfterFailure = true }

    @MainActor
    private func launch(on computer: String?, _ extra: [String: String] = [:]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment = [
            "TC_TEST_PAIR_LINK": env["TC_TEST_PAIR_LINK"] ?? "", "TC_TEST_PAIR_NAME": env["TC_TEST_PAIR_NAME"] ?? "Local test server",
            "TC_TEST_ROUTE": "thread", "TC_TEST_THREAD": "Trail guide files", "TC_TEST_COMPUTER": computer ?? "",
        ].merging(extra) { $1 }
        app.launch()
        return app
    }

    private func note(_ line: String) {
        let url = URL(fileURLWithPath: out).appending(path: "files.log")
        let before = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        try? (before + line + "\n").write(to: url, atomically: true, encoding: .utf8)
        print("FILES \(line)")
    }

    @MainActor
    private func shot(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: out).appending(path: "\(name).png"))
    }

    /// The link of these words, brought clear of the bars.
    @MainActor
    private func link(_ app: XCUIApplication, _ words: String) -> XCUIElement? {
        let found = app.links[words].firstMatch
        guard found.waitForExistence(timeout: 5) else { return nil }
        let screen = app.frame.height
        for _ in 0 ..< 6 {
            let y = found.frame.midY
            if y > screen * 0.2, y < screen * 0.8 { break }
            // A drag held still at its end moves the list by its own length and no more.
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: y < screen * 0.2 ? 0.35 : 0.7))
            let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: y < screen * 0.2 ? 0.7 : 0.35))
            from.press(forDuration: 0.05, thenDragTo: to, withVelocity: .fast, thenHoldForDuration: 0.2)
        }
        return found
    }

    /// What the reader shows once it no longer waits; nil after `limit`.
    @MainActor
    private func face(_ app: XCUIApplication, limit: TimeInterval = 25) -> Shown? {
        let end = Date().addingTimeInterval(limit)
        let faces = app.descendants(matching: .any).matching(NSPredicate(format: "identifier IN %@", Shown.allCases.map(\.rawValue)))
        while Date() < end {
            if app.state != .runningForeground { return nil }
            if faces.firstMatch.exists { return Shown(rawValue: faces.firstMatch.identifier) }
            usleep(100_000)
        }
        return nil
    }

    @MainActor
    func testEveryKindOpensInOneTap() {
        for (side, computer) in [("near", nil), ("far", Self.farName as String?)] {
            let app = launch(on: computer)
            guard app.links["Trail map"].firstMatch.waitForExistence(timeout: 60) else {
                shot("\(side)-no-thread")
                XCTFail("\(side): the thread never showed its links")
                note("\(side) the thread never showed its links: \(app.debugDescription.prefix(6000))")
                continue
            }
            sleep(2)
            shot("\(side)-0-thread")
            for (index, step) in Self.links.enumerated() {
                if app.state != .runningForeground {
                    note("\(side) \(step.words): the app had stopped, opened again")
                    app.launch()
                    _ = app.links["Trail map"].firstMatch.waitForExistence(timeout: 60)
                    sleep(2)
                }
                guard let target = link(app, step.words) else {
                    note("\(side) \(step.words): NO LINK")
                    XCTFail("\(side): no link for \(step.words)")
                    continue
                }
                let started = Date()
                target.tap()
                let shown = face(app)
                let took = Date().timeIntervalSince(started)
                sleep(2)
                shot("\(side)-\(index + 1)-\(step.words.replacingOccurrences(of: " ", with: "-"))")
                let right = shown == step.shown
                note("\(side) \(step.words): \(right ? "OK" : "WRONG \(shown?.rawValue ?? "nothing")") \(String(format: "%.1f", took)) s")
                XCTAssertTrue(right, "\(side): \(step.words)")
                let close = app.buttons["cover-close"].firstMatch
                if close.exists { close.tap(); _ = close.waitForNonExistence(timeout: 5) }
            }
            if let thread = link(app, "The gateway thread") {
                thread.tap()
                let there = app.staticTexts["Why does the gateway refuse http for Codex?"].firstMatch.waitForExistence(timeout: 15)
                sleep(2)
                shot("\(side)-thread-link")
                note("\(side) thread link: \(there ? "OK" : "WRONG")")
                XCTAssertTrue(there)
            }
            app.terminate()
        }
    }

    @MainActor
    func testAFileWaitsForItsComputerAndFillsByItself() async throws {
        let app = launch(on: Self.farName)
        XCTAssertTrue(app.links["Trail map"].firstMatch.waitForExistence(timeout: 60))
        sleep(2)
        try await power("asleep")
        sleep(2)
        try XCTUnwrap(link(app, "Trail map")).tap()
        let said = face(app) == .failed && app.staticTexts["\(Self.farName) is asleep"].exists
        sleep(1)
        shot("asleep-1-waits")
        note("asleep says so: \(said ? "OK" : "WRONG") \(app.staticTexts.allElementsBoundByIndex.map(\.label).filter { $0.contains(Self.farName) })")
        XCTAssertTrue(said)
        try await power("awake")
        let started = Date()
        let filled = app.descendants(matching: .any)[Shown.look.rawValue].firstMatch.waitForExistence(timeout: 60)
        sleep(3)
        shot("asleep-2-filled")
        note("awake fills by itself: \(filled ? "OK" : "WRONG") \(String(format: "%.1f", Date().timeIntervalSince(started) - 3)) s")
        XCTAssertTrue(filled)
    }

    @MainActor
    func testResourcesListAndOpenFromAnyComputer() {
        for (name, thread) in [("thread", "Trail guide files"), ("master", "Ship the stats pipeline")] {
            let app = launch(on: Self.farName, ["TC_TEST_THREAD": thread, "TC_TEST_SHEET": "resources"])
            let rows = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'made-' AND NOT identifier IN {'made-more', 'made-silent'}"))
            let there = rows.firstMatch.waitForExistence(timeout: 60)
            sleep(2)
            shot("resources-\(name)")
            note("resources \(name): \(there ? "OK" : "WRONG") \(rows.allElementsBoundByIndex.map(\.label))")
            XCTAssertTrue(there)
            for index in 0 ..< min(rows.count, 6) {
                let row = rows.element(boundBy: index)
                let label = row.label
                row.tap()
                let close = app.buttons["cover-close"].firstMatch
                let opened = close.waitForExistence(timeout: 20)
                sleep(3)
                shot("resources-\(name)-\(index + 1)")
                note("resources \(name) \(label): \(opened ? "OK" : "WRONG")")
                XCTAssertTrue(opened, label)
                if close.exists { close.tap(); _ = close.waitForNonExistence(timeout: 5) }
            }
            app.terminate()
        }
    }

    private func power(_ state: String) async throws {
        var ask = URLRequest(url: try XCTUnwrap(URL(string: (env["TC_TEST_CONTROL_URL"] ?? "") + "/presence")))
        ask.httpMethod = "POST"
        ask.setValue("application/json", forHTTPHeaderField: "content-type")
        ask.httpBody = try JSONSerialization.data(withJSONObject: ["environmentId": Self.farId, "power": state])
        _ = try await URLSession.shared.data(for: ask)
    }
}
