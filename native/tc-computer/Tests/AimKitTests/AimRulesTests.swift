import AXText
import ComputerProtocol
import Foundation
import Testing
@testable import AimKit

private func rect(_ x: Double, _ y: Double, _ w: Double, _ h: Double) -> Rect { Rect(x: x, y: y, w: w, h: h) }
private func pt(_ x: Double, _ y: Double) -> AimPoint { AimPoint(x: x, y: y) }

@Suite struct WindowPickTests {
    let list = [
        AimWindow(id: 1, pid: 10, layer: 25, frame: rect(0, 0, 500, 24), app: "Menu extra"),
        AimWindow(id: 2, pid: 99, frame: rect(0, 0, 2000, 2000), app: "Docket aim panel"),
        AimWindow(id: 3, pid: 20, alpha: 0, frame: rect(0, 0, 800, 800), app: "Clear"),
        AimWindow(id: 4, pid: 30, frame: rect(100, 100, 400, 300), app: "Safari"),
        AimWindow(id: 5, pid: 40, frame: rect(0, 0, 1000, 1000), app: "Finder"),
    ]

    @Test func theFrontNormalWindowHoldingThePointWins() {
        #expect(WindowPick.under(pt(150, 150), in: list, skipping: [99])?.id == 4)
        #expect(WindowPick.under(pt(600, 600), in: list, skipping: [99])?.id == 5)
    }

    @Test func ownWindowsOtherLayersAndClearWindowsAreSkipped() {
        #expect(WindowPick.under(pt(10, 10), in: list, skipping: [99])?.id == 5)
        #expect(WindowPick.under(pt(10, 10), in: list, skipping: [])?.id == 2)
    }

    @Test func aPointOutsideEveryWindowHasNone() {
        #expect(WindowPick.under(pt(5000, 10), in: list, skipping: []) == nil)
    }

    @Test func theRightAndBottomEdgesAreOutside() {
        #expect(WindowPick.contains(rect(0, 0, 10, 10), pt(9.99, 9.99)))
        #expect(!WindowPick.contains(rect(0, 0, 10, 10), pt(10, 5)))
    }
}

@Suite struct DoubleCommandTests {
    /// Feeds the edges in order; which of them fired.
    func run(_ edges: [(DoubleCommand.Flags?, Double)]) -> [Bool] {
        var d = DoubleCommand()
        var fired: [Bool] = []
        for (flags, t) in edges {
            if let flags { fired.append(d.flags(flags, at: t)) } else { d.key(); fired.append(false) }
        }
        return fired
    }

    @Test func twoBareTapsInTimeFire() {
        #expect(run([(.command, 0), (.released, 0.1), (.command, 0.2), (.released, 0.3)]) == [false, false, false, true])
    }

    @Test func aSlowSecondTapDoesNot() {
        #expect(run([(.command, 0), (.released, 0.1), (.command, 0.6), (.released, 0.7)]).last == false)
    }

    @Test func aChordOrAnotherModifierResets() {
        #expect(run([(.command, 0), (.released, 0.1), (.command, 0.2), (nil, 0.25), (.released, 0.3)]).last == false)
        #expect(run([(.command, 0), (.other, 0.05), (.released, 0.1), (.command, 0.2), (.released, 0.3)]).last == false)
    }

    @Test func aHeldCommandIsNotATap() {
        #expect(run([(.command, 0), (.released, 0.5), (.command, 0.6), (.released, 0.7)]).last == false)
    }
}

@Suite struct GestureTests {
    @Test func aPressMovedFourPointsOrLessIsAClick() {
        #expect(Gesture.of(down: pt(10, 10), up: pt(14, 6)) == .click(pt(10, 10)))
    }

    @Test func pastFourPointsOnEitherAxisIsADragOfTheArea() {
        #expect(Gesture.of(down: pt(50, 40), up: pt(10, 45)) == .drag(rect(10, 40, 40, 5)))
        #expect(Gesture.dragging(down: pt(0, 0), now: pt(0, 4.5)))
        #expect(!Gesture.dragging(down: pt(0, 0), now: pt(4, 4)))
    }
}

@Suite struct MarkBookTests {
    func mark(_ x: Double) -> AimMark { AimMark(kind: .area, frame: rect(x, 0, 10, 10), window: nil, source: .picture) }

    @Test func marksAreNumberedInTheOrderMade() {
        var book = MarkBook()
        let first = book.add(mark(0)), second = book.add(mark(100))
        #expect(first == 1 && second == 2)
        #expect(book.marks.map(\.n) == [1, 2])
    }

    @Test func removingAMarkMovesTheLaterOnesUp() {
        var book = MarkBook()
        for x in [0.0, 100, 200] { book.add(mark(x)) }
        let moved = book.remove(1)
        #expect(moved.map(\.from) == [2, 3] && moved.map(\.to) == [1, 2])
        #expect(book.marks.map(\.n) == [1, 2])
        #expect(book.marks.map(\.frame.x) == [100, 200])
        let none = book.remove(7)
        #expect(none.isEmpty)
    }

    @Test func aClickOnANumberFindsItsMarkAndTheNewestWins() {
        var book = MarkBook()
        book.add(mark(0))
        book.add(mark(5))
        #expect(book.badge(at: pt(4, 1)) == 2)
        #expect(book.badge(at: pt(-8, 0)) == 1)
        #expect(book.badge(at: pt(60, 60)) == nil)
    }

    @Test func factsFoundLaterReachTheMarkByItsStableId() {
        var book = MarkBook()
        for x in [0.0, 100] { book.add(mark(x)) }
        let second = book.marks[1].id
        book.remove(1)
        let found = book.update(id: second) { $0.source = .ax }
        let gone = book.update(id: 99) { $0.source = .ax }
        #expect(found && !gone)
        #expect(book.marks[0].n == 1 && book.marks[0].source == .ax)
    }

    @Test func theBookHoldsTwentyMarks() {
        var book = MarkBook()
        for i in 0..<MarkBook.most { book.add(mark(Double(i))) }
        let over = book.add(mark(999))
        #expect(over == nil)
    }
}

@Suite struct PictureRuleTests {
    let left = AimDisplay(id: 1, frame: rect(0, 0, 1920, 1080), scale: 1)
    let right = AimDisplay(id: 2, frame: rect(1920, 0, 1600, 900), scale: 2)
    let safari = AimWindow(id: 4, pid: 30, frame: rect(100, 100, 400, 300), app: "Safari")
    let finder = AimWindow(id: 5, pid: 40, frame: rect(600, 100, 400, 300), app: "Finder")

    @Test func marksInOneWindowTakeThatWindow() {
        let marks = [AimMark(kind: .thing, frame: rect(110, 110, 50, 20), window: safari, source: .ax),
                     AimMark(kind: .area, frame: rect(200, 200, 50, 20), window: safari, source: .picture)]
        #expect(PictureRule.extent(of: marks, displays: [left, right]) == .window(safari))
    }

    @Test func marksInTwoWindowsOrAnAreaAcrossWindowsTakeTheDisplay() {
        let two = [AimMark(kind: .thing, frame: rect(110, 110, 5, 5), window: safari, source: .ax),
                   AimMark(kind: .thing, frame: rect(610, 110, 5, 5), window: finder, source: .ax)]
        #expect(PictureRule.extent(of: two, displays: [left, right]) == .display([left], frame: left.frame))
        let across = [AimMark(kind: .area, frame: rect(1900, 10, 100, 100), window: nil, source: .picture)]
        #expect(PictureRule.extent(of: across, displays: [left, right]) == .display([left, right], frame: rect(0, 0, 3520, 1080)))
        #expect(PictureRule.extent(of: [], displays: [left]) == nil)
    }

    @Test func theLongEdgeIsCutTo1600AndNeverUpscaled() {
        let big = PictureRule.size(points: rect(0, 0, 3200, 1800), scale: 2)
        #expect(big.width == 1600 && big.height == 900)
        let small = PictureRule.size(points: rect(0, 0, 400, 300), scale: 2)
        #expect(small.width == 800 && small.height == 600 && small.scale == 2)
    }

    @Test func rectsBecomeFractionsHeldInsideThePicture() {
        #expect(PictureRule.fraction(rect(150, 175, 100, 75), of: safari.frame) == rect(0.125, 0.25, 0.25, 0.25))
        #expect(PictureRule.fraction(rect(0, 0, 200, 200), of: safari.frame) == rect(0, 0, 0.25, 0.3333))
    }

    @Test func smallMarksGetCropsSixAtMost() {
        var marks = (1...8).map { AimMark(n: $0, kind: .area, frame: rect(Double($0) * 10, 10, 5, 5), window: nil, source: .picture) }
        marks.append(AimMark(n: 9, kind: .area, frame: rect(0, 0, 1900, 1000), window: nil, source: .picture))
        let crops = PictureRule.crops(marks, picture: left.frame)
        #expect(crops.map(\.n) == [1, 2, 3, 4, 5, 6])
        #expect(crops[0].rect == rect(2, 2, 21, 21))
        let bigOnly = PictureRule.crops([marks[8]], picture: left.frame)
        #expect(bigOnly.isEmpty)
    }

    @Test func anAreaBelongsToTheOneWindowHoldingItWhole() {
        let list = [safari, finder]
        #expect(PictureRule.window(holding: rect(120, 120, 50, 50), in: list, skipping: [])?.id == 4)
        #expect(PictureRule.window(holding: rect(450, 120, 200, 50), in: list, skipping: []) == nil)
        let covering = AimWindow(id: 9, pid: 50, frame: rect(150, 150, 20, 20), app: "Notes")
        #expect(PictureRule.window(holding: rect(120, 120, 50, 50), in: [covering, safari], skipping: []) == nil)
    }
}

@Suite struct WhatLineTests {
    @Test func aThingSaysItsRoleAndName() {
        #expect(WhatLine.of(ThingFacts(role: "AXButton", name: "Book a mooring"), frame: rect(0, 0, 1, 1)) == "button \"Book a mooring\"")
        #expect(WhatLine.of(ThingFacts(role: "AXLink", name: "Say \"hi\""), frame: rect(0, 0, 1, 1)) == "link \"Say \\\"hi\\\"\"")
    }

    @Test func aSecureFieldSaysOnlyThatItIsOne() {
        let facts = ThingFacts(role: "AXTextField", subrole: "AXSecureTextField", name: "Password", path: ["Sign in"], url: "https://x.test")
        #expect(WhatLine.of(facts, frame: rect(0, 0, 1, 1)) == "a password field")
        #expect(facts.named.name == nil && facts.named.domId == nil && facts.named.classes.isEmpty)
        #expect(WhatLine.whereLine(facts, app: "Safari", window: "Sign in") == "Safari › \"Sign in\" › https://x.test")
    }

    @Test func aMarkWithNothingKnownSaysItsAreaAndPlace() {
        #expect(WhatLine.of(nil, frame: rect(1136.2, 318, 240, 96.4)) == "area 240 × 96 at 1136, 318 · picture only")
        let m = AimMark(kind: .area, frame: rect(1136, 318, 240, 96), window: nil, source: .picture)
        #expect(m.what == "area 240 × 96 at 1136, 318 · picture only")
    }

    @Test func whereReadsAppWindowThenPathOutward() {
        let facts = ThingFacts(role: "AXButton", name: "OK", path: ["Footer", "Sheet"])
        #expect(WhatLine.whereLine(facts, app: "Finder", window: "Downloads") == "Finder › \"Downloads\" › \"Sheet\" › \"Footer\"")
        #expect(WhatLine.whereLine(nil, app: nil, window: nil) == nil)
    }

    @Test func mayNameRefusesASecureFieldByRoleOrSubrole() {
        #expect(!mayName(role: "AXSecureTextField", subrole: nil))
        #expect(!mayName(role: "AXTextField", subrole: "AXSecureTextField"))
        #expect(mayName(role: "AXTextField", subrole: nil))
        #expect(mayName(role: nil, subrole: nil))
    }
}

@Suite struct DriftAndRefusedTests {
    @Test func aWindowThatMovedAfterTheFreezeTurnsAThingIntoAnArea() {
        #expect(Drift.keepsThing(frozen: rect(0, 0, 100, 100), live: rect(0.5, 0, 100, 100)))
        #expect(!Drift.keepsThing(frozen: rect(0, 0, 100, 100), live: rect(20, 0, 100, 100)))
        #expect(!Drift.keepsThing(frozen: rect(0, 0, 100, 100), live: nil))
    }

    @Test func passwordAppsAndPromptsAreRefused() {
        for id in ["com.1password.1password", "com.1password.safari", "com.agilebits.onepassword7", "com.apple.Passwords", "com.apple.keychainaccess",
                   "com.apple.SecurityAgent", "com.apple.LocalAuthentication.UIAgent", "COM.BITWARDEN.DESKTOP"] {
            #expect(Refused.refuses(bundle: id, name: nil), "\(id)")
        }
        #expect(Refused.refuses(bundle: nil, name: "SecurityAgent"))
        #expect(!Refused.refuses(bundle: "com.apple.Safari", name: "Safari"))
        #expect(!Refused.refuses(bundle: "com.1passwordfan.app", name: nil))
    }
}

@Suite struct TapRuleTests {
    let sheet = Rect(x: 100, y: 100, w: 300, h: 200)

    @Test func nothingIsTakenWhileNotAiming() {
        for e in [TapRule.Event.mouse, .key(code: TapRule.escape), .flags, .moved] {
            #expect(TapRule.decide(e, at: pt(0, 0), aiming: false, sheet: nil, marked: false) == .pass)
        }
    }

    @Test func whileAimingClicksAndTheFourKeysAreTakenAndMovesPass() {
        #expect(TapRule.decide(.mouse, at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .take)
        #expect(TapRule.decide(.moved, at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .pass)
        for code in [TapRule.escape, TapRule.returnKey, TapRule.enter] {
            #expect(TapRule.decide(.key(code: code), at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .take)
        }
        #expect(TapRule.decide(.flags, at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .take)
        #expect(TapRule.decide(.key(code: 0), at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .pass)
    }

    @Test func theSheetGetsItsOwnClicksAndEveryKey() {
        #expect(TapRule.decide(.mouse, at: pt(150, 150), aiming: true, sheet: sheet, marked: false) == .pass)
        #expect(TapRule.decide(.mouse, at: pt(50, 50), aiming: true, sheet: sheet, marked: false) == .take)
        #expect(TapRule.decide(.key(code: TapRule.returnKey), at: pt(50, 50), aiming: true, sheet: sheet, marked: false) == .pass)
        #expect(TapRule.decide(.flags, at: pt(50, 50), aiming: true, sheet: sheet, marked: false) == .pass)
    }

    @Test func theUpOfATakenKeyIsTakenAfterTheAimEnds() {
        #expect(TapRule.decide(.keyUp(code: TapRule.escape, downTaken: true), at: pt(0, 0), aiming: false, sheet: nil, marked: false) == .take)
        #expect(TapRule.decide(.keyUp(code: TapRule.escape, downTaken: false), at: pt(0, 0), aiming: false, sheet: nil, marked: false) == .pass)
        #expect(TapRule.decide(.keyUp(code: 0, downTaken: false), at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .pass)
    }

    @Test func onlyAMarkedF19IsTheHarnessTrigger() {
        #expect(TapRule.decide(.key(code: TapRule.f19), at: pt(0, 0), aiming: false, sheet: nil, marked: true) == .take)
        #expect(TapRule.decide(.key(code: TapRule.f19), at: pt(0, 0), aiming: false, sheet: nil, marked: false) == .pass)
    }
}
