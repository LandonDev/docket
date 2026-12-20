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

    /// Two marks in two windows give what they cover and the margin round it, never the displays whole; held inside
    /// the displays they touch.
    @Test func marksInTwoWindowsTakeTheirUnionAndAMarginOnly() {
        let m = PictureRule.displayMargin
        let two = [AimMark(kind: .thing, frame: rect(110, 110, 5, 5), window: safari, source: .ax),
                   AimMark(kind: .thing, frame: rect(610, 110, 5, 5), window: finder, source: .ax)]
        let got = PictureRule.extent(of: two, displays: [left, right])
        #expect(got == .display([left], frame: rect(110 - m, 110 - m, 505 + 2 * m, 5 + 2 * m)))
        let f = got!.frame
        #expect(f.w <= 505 + 2 * m && f.h <= 5 + 2 * m)
        #expect(got!.of == "display")
        // near a display's edge the margin stops at the edge
        let corner = [AimMark(kind: .thing, frame: rect(10, 10, 5, 5), window: safari, source: .ax),
                      AimMark(kind: .thing, frame: rect(610, 110, 5, 5), window: finder, source: .ax)]
        #expect(PictureRule.extent(of: corner, displays: [left, right])!.frame == rect(0, 0, 615 + m, 115 + m))
        // an area across two displays: its own rect and the margin, inside both
        let across = [AimMark(kind: .area, frame: rect(1900, 10, 100, 100), window: nil, source: .picture)]
        #expect(PictureRule.extent(of: across, displays: [left, right]) == .display([left, right], frame: rect(1900 - m, 0, 100 + 2 * m, 110 + m)))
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
        for e in [TapRule.Event.mouse, .key(code: TapRule.escape), .flagsPress, .moved] {
            #expect(TapRule.decide(e, at: pt(0, 0), aiming: false, sheet: nil, marked: false) == .pass)
        }
    }

    @Test func whileAimingClicksAndTheFourKeysAreTakenAndMovesPass() {
        #expect(TapRule.decide(.mouse, at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .take)
        #expect(TapRule.decide(.moved, at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .pass)
        for code in [TapRule.escape, TapRule.returnKey, TapRule.enter] {
            #expect(TapRule.decide(.key(code: code), at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .take)
        }
        #expect(TapRule.decide(.flagsPress, at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .take)
        #expect(TapRule.decide(.key(code: 0), at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .pass)
    }

    @Test func theSheetGetsItsOwnClicksAndEveryKey() {
        #expect(TapRule.decide(.mouse, at: pt(150, 150), aiming: true, sheet: sheet, marked: false) == .pass)
        #expect(TapRule.decide(.mouse, at: pt(50, 50), aiming: true, sheet: sheet, marked: false) == .take)
        #expect(TapRule.decide(.key(code: TapRule.returnKey), at: pt(50, 50), aiming: true, sheet: sheet, marked: false) == .pass)
        #expect(TapRule.decide(.flagsPress, at: pt(50, 50), aiming: true, sheet: sheet, marked: false) == .pass)
    }

    @Test func theUpOfATakenKeyIsTakenAfterTheAimEnds() {
        #expect(TapRule.decide(.keyUp(code: TapRule.escape, downTaken: true), at: pt(0, 0), aiming: false, sheet: nil, marked: false) == .take)
        #expect(TapRule.decide(.keyUp(code: TapRule.escape, downTaken: false), at: pt(0, 0), aiming: false, sheet: nil, marked: false) == .pass)
        #expect(TapRule.decide(.keyUp(code: 0, downTaken: false), at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .pass)
    }

    @Test func aReleaseWhosePressReachedTheAppReachesItToo() {
        // Return held as the aim began: its up is the app's
        #expect(TapRule.decide(.keyUp(code: TapRule.returnKey, downTaken: false), at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .pass)
        // Shift held as the aim began: its release is the app's; a Shift pressed while aiming is taken both ways
        #expect(TapRule.decide(.flagsRelease(pressTaken: false), at: pt(0, 0), aiming: true, sheet: nil, marked: false) == .pass)
        #expect(TapRule.decide(.flagsRelease(pressTaken: true), at: pt(0, 0), aiming: false, sheet: nil, marked: false) == .take)
    }

    @Test func onlyAMarkedF19IsTheHarnessTrigger() {
        #expect(TapRule.decide(.key(code: TapRule.f19), at: pt(0, 0), aiming: false, sheet: nil, marked: true) == .take)
        #expect(TapRule.decide(.key(code: TapRule.f19), at: pt(0, 0), aiming: false, sheet: nil, marked: false) == .pass)
    }
}

@Suite struct TapGuardTests {
    @Test func anAimCountsWhileTheMainActorBeatsAndTheAimIsYoung() {
        #expect(TapGuard.live(aiming: true, beat: 100, started: 90, now: 101))
    }

    @Test func aMainActorSilentForTwoSecondsEndsIt() {
        #expect(!TapGuard.live(aiming: true, beat: 100, started: 90, now: 102))
    }

    @Test func anAimOlderThanTenMinutesEndsIt() {
        #expect(!TapGuard.live(aiming: true, beat: 700, started: 100, now: 700.5))
    }

    @Test func notAimingIsNeverLive() {
        #expect(!TapGuard.live(aiming: false, beat: 100, started: 100, now: 100))
    }

    @Test(arguments: ["NSWorkspaceWillSleepNotification", "NSWorkspaceScreensDidSleepNotification", "NSWorkspaceSessionDidResignActiveNotification",
                      "com.apple.screenIsLocked", "NSApplicationDidChangeScreenParametersNotification"])
    func eachStopEndsAnAim(_ name: String) {
        #expect(AimStop.cancels(name))
    }

    @Test func eachStopSaysWhy() {
        #expect(AimStop.why("NSWorkspaceWillSleepNotification") == "sleep")
        #expect(AimStop.why("com.apple.screenIsLocked") == "lock")
        #expect(AimStop.why("NSWorkspaceSessionDidResignActiveNotification") == "session")
        #expect(AimStop.why("NSApplicationDidChangeScreenParametersNotification") == "displays")
    }

    @Test func aDisplayNoticeThatChangesNothingIsNotAChange() {
        let main = AimDisplay(id: 1, frame: rect(0, 0, 1920, 1080), scale: 1)
        let side = AimDisplay(id: 2, frame: rect(1920, 0, 1600, 900), scale: 2)
        // a wake: the same displays, in another order
        #expect(!AimStop.displaysChanged(before: [main, side], after: [side, main]))
        // one came or went
        #expect(AimStop.displaysChanged(before: [main], after: [main, side]))
        #expect(AimStop.displaysChanged(before: [main, side], after: [main]))
        // one moved, resized or changed scale
        #expect(AimStop.displaysChanged(before: [main, side], after: [main, AimDisplay(id: 2, frame: rect(-1600, 0, 1600, 900), scale: 2)]))
        #expect(AimStop.displaysChanged(before: [main], after: [AimDisplay(id: 1, frame: rect(0, 0, 2560, 1440), scale: 1)]))
        #expect(AimStop.displaysChanged(before: [side], after: [AimDisplay(id: 2, frame: side.frame, scale: 1)]))
    }

    @Test func otherNotificationsDoNot() {
        #expect(!AimStop.cancels("com.apple.screenIsUnlocked"))
        #expect(!AimStop.cancels("NSWorkspaceDidWakeNotification"))
    }
}

@Suite struct ShotGuardTests {
    let pass = AimWindow(id: 1, pid: 50, frame: rect(100, 100, 300, 200), app: "1Password", bundle: "com.1password.1password")
    let agent = AimWindow(id: 2, pid: 60, frame: rect(1900, 50, 100, 100), app: "SecurityAgent", bundle: "com.apple.SecurityAgent")
    let notes = AimWindow(id: 3, pid: 70, frame: rect(0, 0, 500, 500), app: "Notes", bundle: "com.apple.Notes")

    @Test func aRefusedPidOnScreenThatTheShotWouldNotExcludeBlocksIt() {
        #expect(ShotGuard.missing(onScreen: [50, 60], excluded: [50, 1]) == [60])
        #expect(ShotGuard.missing(onScreen: [50], excluded: [50, 60]).isEmpty)
    }

    @Test func aRefusedWindowThatAppearedFromAnUnexcludedPidIsLate() {
        #expect(ShotGuard.late([notes, pass, agent], excluded: [50]).map(\.id) == [2])
        #expect(ShotGuard.late([notes, pass], excluded: [50]).isEmpty)
    }

    @Test func lateWindowsArePaintedBlackOnEachDisplayTheyTouchInItsOwnPoints() {
        let left = AimDisplay(id: 1, frame: rect(0, 0, 1920, 1080), scale: 1)
        let right = AimDisplay(id: 2, frame: rect(1920, 0, 1600, 900), scale: 2)
        let paint = ShotGuard.blackout([agent], displays: [left, right])
        #expect(paint[1] == [rect(1900, 50, 20, 100)])
        #expect(paint[2] == [rect(0, 50, 80, 100)])
    }
}

@Suite struct FrontWindowTests {
    @Test func theFrontWindowIsTodaysAppshotsWindow() {
        let list = [
            AimWindow(id: 1, pid: 5, frame: rect(0, 0, 50, 50), app: "Tiny"),
            AimWindow(id: 2, pid: 6, frame: rect(0, 0, 800, 600), app: "Docket"),
            AimWindow(id: 3, pid: 7, frame: rect(0, 0, 800, 600), app: "TempCode"),
            AimWindow(id: 4, pid: 8, frame: rect(0, 0, 800, 600), app: "Helper"),
            AimWindow(id: 5, pid: 9, frame: rect(0, 0, 800, 600), app: "Safari"),
        ]
        #expect(WindowPick.front(in: list, skipping: [8])?.id == 5)
        #expect(WindowPick.front(in: list, skipping: [])?.id == 4)
    }
}

@Suite struct ValueRuleTests {
    @Test(arguments: [("AXTextField", nil), ("AXSearchField", nil), ("AXComboBox", nil), ("AXTextField", "AXSearchField"),
                      ("AXTextArea", "AXSecureTextField"), ("AXSecureTextField", nil)] as [(String, String?)])
    func aSingleLineEntryFieldsValueIsNeverRead(_ role: String, _ subrole: String?) {
        #expect(!mayReadValue(role: role, subrole: subrole))
    }

    @Test func aTextAreasValueAndPlainTextAreRead() {
        #expect(mayReadValue(role: "AXTextArea", subrole: nil))
        #expect(mayReadValue(role: "AXStaticText", subrole: nil))
    }
}

@Suite struct PostedTests {
    /// An event whose source cannot be read is never his: the watch counts it as posted.
    @Test func anEventWithNoSourceIsNotHeard() {
        #expect(!Posted.heard(source: nil, acceptPosted: false))
        #expect(Posted.heard(source: nil, acceptPosted: true))
        #expect(Posted.heard(source: (pid: 0, userData: 0), acceptPosted: false))
        #expect(!Posted.heard(source: (pid: 4242, userData: 0), acceptPosted: false))
    }

    /// A program's ⌘ down, up, down, up: the watch hears none of it, so no aim begins.
    @Test func aPostedCommandPairStartsNoAim() {
        var d = DoubleCommand()
        var fired = false
        let edges: [(DoubleCommand.Flags, Double)] = [(.command, 1.0), (.released, 1.05), (.command, 1.1), (.released, 1.15)]
        for (flags, time) in edges where Posted.heard(sourcePid: 4242, userData: 0, acceptPosted: false) {
            fired = d.flags(flags, at: time) || fired
        }
        #expect(!fired)
        // the same pair from the keyboard (no source process) is heard and fires
        var his = DoubleCommand()
        var heard = false
        for (flags, time) in edges where Posted.heard(sourcePid: 0, userData: 0, acceptPosted: false) {
            heard = his.flags(flags, at: time) || heard
        }
        #expect(heard)
    }

    @Test func inputsOwnMarkIsPostedWhateverTheSource() {
        #expect(Posted.isPosted(sourcePid: 0, userData: Posted.inputMark))
        #expect(Posted.isPosted(sourcePid: 77, userData: 0))
        #expect(!Posted.isPosted(sourcePid: 0, userData: 0))
        #expect(Posted.inputMark == 0x7463_6370)
    }

    @Test func aProofOptsInToPostedEvents() {
        #expect(Posted.heard(sourcePid: 4242, userData: Posted.inputMark, acceptPosted: true))
        #expect(!Posted.heard(sourcePid: 4242, userData: 0, acceptPosted: false))
    }

    /// While aiming a posted click is taken and makes no mark (the tap hands it to no one); a posted key cannot
    /// write in the open sheet or press Return; outside an aim a posted event passes as before.
    @Test func aPostedClickWhileAimingMakesNoMark() {
        let sheet = Rect(x: 100, y: 100, w: 344, h: 200)
        #expect(TapRule.decide(.mouse, at: pt(10, 10), aiming: true, sheet: nil, marked: false, posted: true) == .take)
        #expect(TapRule.decide(.mouse, at: pt(150, 150), aiming: true, sheet: sheet, marked: false, posted: true) == .take)
        #expect(TapRule.decide(.key(code: TapRule.returnKey), at: pt(150, 150), aiming: true, sheet: sheet, marked: false, posted: true) == .take)
        #expect(TapRule.decide(.key(code: 0), at: pt(150, 150), aiming: true, sheet: sheet, marked: false, posted: true) == .take)
        #expect(TapRule.decide(.flagsPress, at: pt(0, 0), aiming: true, sheet: nil, marked: false, posted: true) == .take)
        #expect(TapRule.decide(.mouse, at: pt(10, 10), aiming: false, sheet: nil, marked: false, posted: true) == .pass)
        // his own click inside the sheet still reaches it
        #expect(TapRule.decide(.mouse, at: pt(150, 150), aiming: true, sheet: sheet, marked: false, posted: false) == .pass)
    }
}

@Suite struct SheetPressTests {
    let sheet = Rect(x: 100, y: 100, w: 344, h: 200)

    /// One click on the sheet is the sheet's alone: no mark of the window beneath, even if the sheet moves before
    /// the release.
    @Test func aPressOnTheSheetIsTheSheetsThroughToItsRelease() {
        var p = SheetPress()
        let down = p.down(at: pt(150, 150), sheet: sheet)
        let dragged = p.dragged()
        let up = p.up()
        #expect(down && dragged && up)
        // the next press outside it is a mark again
        let downOut = p.down(at: pt(20, 20), sheet: sheet)
        let draggedOut = p.dragged()
        let upOut = p.up()
        #expect(!downOut && !draggedOut && !upOut)
    }

    @Test func withNoSheetEveryPressIsAMark() {
        var p = SheetPress()
        let down = p.down(at: pt(150, 150), sheet: nil)
        let up = p.up()
        #expect(!down && !up)
    }
}

@Suite struct LeftOutOfShotsTests {
    /// Notification Center is never in a picture, and is not refused: a mark beside a banner still works.
    @Test func notificationCenterIsLeftOutOfEveryShot() {
        #expect(Refused.leftOut(bundle: "com.apple.notificationcenterui"))
        #expect(!Refused.leftOut(bundle: "com.apple.TextEdit"))
        #expect(!Refused.leftOut(bundle: nil))
        #expect(!Refused.refuses(bundle: "com.apple.notificationcenterui", name: "Notification Center"))
    }
}

@Suite struct PictureBadgeTests {
    let picture = Rect(x: 100, y: 50, w: 400, h: 300)
    let r = 11.0

    func inside(_ c: AimPoint) -> Bool {
        c.x - r >= picture.x && c.x + r <= picture.x + picture.w && c.y - r >= picture.y && c.y + r <= picture.y + picture.h
    }

    /// A mark on the picture's own edge keeps its whole number in the picture.
    @Test func aMarkAtThePicturesEdgeHasItsWholeBadge() {
        let b = MarkBook.pictureBadges([Rect(x: 100, y: 50, w: 80, h: 20)], in: picture, radius: r)
        #expect(b.count == 1 && inside(b[0]))
        let corner = MarkBook.pictureBadges([Rect(x: 490, y: 340, w: 10, h: 10)], in: picture, radius: r)
        #expect(inside(corner[0]))
    }

    /// Two marks with one frame give two numbers side by side, not one over the other.
    @Test func twoMarksWithOneFrameGiveTwoBadgesApart() {
        let f = Rect(x: 100, y: 50, w: 400, h: 300)
        let b = MarkBook.pictureBadges([f, f, f], in: picture, radius: r)
        #expect(b.allSatisfy(inside))
        for i in 0 ..< b.count { for j in 0 ..< i { #expect(((b[i].x - b[j].x) * (b[i].x - b[j].x) + (b[i].y - b[j].y) * (b[i].y - b[j].y)).squareRoot() >= 2 * r) } }
    }
}
