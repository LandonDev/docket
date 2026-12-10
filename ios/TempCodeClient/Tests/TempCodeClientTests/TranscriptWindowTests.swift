import Testing
@testable import TempCodeClient

@Suite struct TranscriptWindowGrowthTests {
    @Test func `the window grows while the reader is still rows from its top, by a page of held rows`() {
        // The window starts at row 400 of the list.
        #expect(TranscriptWindow.reaches(index: 400, start: 400))
        #expect(TranscriptWindow.reaches(index: 424, start: 400))
        #expect(!TranscriptWindow.reaches(index: 425, start: 400))
        #expect(!TranscriptWindow.reaches(index: 399, start: 400), "a row above the window is not the window's")
        #expect(TranscriptWindow.grown(shown: 75, above: 400) == 225)
        #expect(TranscriptWindow.grown(shown: 225, above: 40) == 265, "every row held, when fewer than a page are")
        #expect(TranscriptWindow.grown(shown: 265, above: 0) == 265)
        #expect(TranscriptWindow.lookAhead < TranscriptWindow.cold)
    }

    @Test func `older rows are asked for while a page of held rows still lies above the window`() {
        #expect(!TranscriptWindow.asksOlder(above: 150, moreBefore: true, loading: false))
        #expect(TranscriptWindow.asksOlder(above: 149, moreBefore: true, loading: false))
        #expect(TranscriptWindow.asksOlder(above: 0, moreBefore: true, loading: false))
        #expect(!TranscriptWindow.asksOlder(above: 0, moreBefore: false, loading: false))
        #expect(!TranscriptWindow.asksOlder(above: 0, moreBefore: true, loading: true))
    }

    @Test func `rows that joined above move the list's bounds by what the anchor moved, or not at all`() {
        #expect(TranscriptWindow.correction(anchorTopBefore: 1_200, after: 9_640) == 8_440)
        #expect(TranscriptWindow.correction(anchorTopBefore: 1_200, after: 1_200.3) == nil)
        #expect(TranscriptWindow.correction(anchorTopBefore: 1_200, after: 1_100) == -100)
    }
}

@Suite struct TranscriptWindowReachTests {
    @Test func `the window grows a screen and a quarter from its top, further at speed, 2,400 pt at most`() {
        #expect(TranscriptWindow.reaches(distance: 1_000, viewport: 800, speed: 0))
        #expect(!TranscriptWindow.reaches(distance: 1_001, viewport: 800, speed: 0))
        #expect(TranscriptWindow.reaches(distance: 700, viewport: 400, speed: 0), "never under 700 pt")
        #expect(!TranscriptWindow.reaches(distance: 701, viewport: 400, speed: 0))
        #expect(TranscriptWindow.reaches(distance: 1_600, viewport: 800, speed: 1_000), "0.6 s of travel more")
        #expect(!TranscriptWindow.reaches(distance: 1_601, viewport: 800, speed: 1_000))
        #expect(TranscriptWindow.reaches(distance: 2_400, viewport: 800, speed: 9_000))
        #expect(!TranscriptWindow.reaches(distance: 2_401, viewport: 800, speed: 9_000))
        #expect(TranscriptWindow.reaches(distance: 1_000, viewport: 800, speed: -50), "a speed is never negative")
    }

    @Test func `the speed is the travel between two readings, and a pause starts it again`() {
        var speed = ScrollSpeed()
        speed.note(offset: 5_000, at: 1)
        #expect(speed.pointsPerSecond == 0)
        speed.note(offset: 4_900, at: 1.05)
        #expect(abs(speed.pointsPerSecond - 2_000) < 0.001)
        speed.note(offset: 4_900.5, at: 1.051)
        #expect(abs(speed.pointsPerSecond - 2_000) < 0.001, "two readings in one frame keep the last speed")
        speed.note(offset: 4_000, at: 2)
        #expect(speed.pointsPerSecond == 0, "a reading a quarter second old is a new start")
    }

    @Test func `a join's own shift is not the reader's travel`() {
        var speed = ScrollSpeed()
        speed.note(offset: 1_000, at: 1)
        speed.shifted(by: 8_000)
        speed.note(offset: 8_950, at: 1.05)
        #expect(abs(speed.pointsPerSecond - 1_000) < 0.001)
    }

    @Test func `four growths back to back, then a settle`() {
        var chain = GrowthChain()
        let burst = [1, 1.05, 1.1, 1.15, 1.2, 1.44].map { chain.grows(at: $0) }
        #expect(burst == [true, true, true, true, false, false], "the fifth waits")
        let settled = chain.grows(at: 1.45)
        #expect(settled, "0.3 s with no growth")
        #expect(chain.count == 1)
    }

    @Test func `sixteen points of a drag toward older rows puts the keyboard away, once`() {
        #expect(!KeyboardDrag.dismisses(translation: 15.9, keyboardUp: true, dismissed: false))
        #expect(KeyboardDrag.dismisses(translation: 16, keyboardUp: true, dismissed: false))
        #expect(!KeyboardDrag.dismisses(translation: 80, keyboardUp: false, dismissed: false))
        #expect(!KeyboardDrag.dismisses(translation: 80, keyboardUp: true, dismissed: true))
        #expect(!KeyboardDrag.dismisses(translation: -80, keyboardUp: true, dismissed: false), "a drag toward newer rows keeps it")
    }
}

@Suite struct WindowJoinTests {
    @Test func `a list that moved nothing itself is shifted by what the anchor moved`() {
        var join = WindowJoin(top: 1_200, offset: 1_000, at: 10)
        let pass = join.laidOut(top: 9_640, offset: 1_000, grown: true, moving: false, at: 10.01)
        #expect(pass.shift == 8_440)
        #expect(!pass.over)
        #expect(join.offset == 9_440 && join.top == 9_640)
    }

    @Test func `a list that moved its own offset is not moved twice`() {
        // The 270 pt jump: the list made up the page's height itself and the old rule added it again.
        var join = WindowJoin(top: 1_200, offset: 1_000, at: 10)
        let whole = join.laidOut(top: 9_640, offset: 9_440, grown: true, moving: true, at: 10.01)
        #expect(whole.shift == nil && !whole.over)
        // Made up in part: only the rest is written.
        join = WindowJoin(top: 1_200, offset: 1_000, at: 10)
        let part = join.laidOut(top: 9_640, offset: 9_170, grown: true, moving: true, at: 10.01)
        #expect(part.shift == 270)
    }

    @Test func `the rows have not joined yet: nothing moves, and the hold is dropped after a second`() {
        var join = WindowJoin(top: 1_200, offset: 1_000, at: 10)
        var pass = join.laidOut(top: 1_230, offset: 1_000, grown: false, moving: false, at: 10.5)
        #expect(pass.shift == nil && !pass.over)
        pass = join.laidOut(top: nil, offset: 1_000, grown: true, moving: false, at: 10.9)
        #expect(pass.shift == nil && !pass.over, "no frame for the anchor yet")
        pass = join.laidOut(top: 1_230, offset: 1_000, grown: false, moving: false, at: 11.01)
        #expect(pass.shift == nil && pass.over)
    }

    @Test func `later passes keep the anchor where it is on screen for 0.3 s`() {
        var join = WindowJoin(top: 1_200, offset: 1_000, at: 10)
        _ = join.laidOut(top: 9_640, offset: 1_000, grown: true, moving: false, at: 10)
        join.turnEnded()
        // The new rows took their heights: the anchor moved 120 pt more and the list made up 100 of it.
        var pass = join.laidOut(top: 9_760, offset: 9_540, grown: true, moving: false, at: 10.1)
        #expect(pass.shift == 20 && !pass.over)
        pass = join.laidOut(top: 9_760, offset: 9_560, grown: true, moving: false, at: 10.2)
        #expect(pass.shift == nil && !pass.over, "nothing moved: no write")
        pass = join.laidOut(top: 9_900, offset: 9_560, grown: true, moving: false, at: 10.31)
        #expect(pass.shift == nil && pass.over, "past the window the list is left alone")
    }

    @Test func `a pass after a step of the reader's scroll ends the join and writes nothing`() {
        var join = WindowJoin(top: 1_200, offset: 1_000, at: 10)
        _ = join.laidOut(top: 9_640, offset: 1_000, grown: true, moving: true, at: 10)
        // A second pass in the same turn is still the list's own doing.
        var pass = join.laidOut(top: 9_700, offset: 9_440, grown: true, moving: true, at: 10.001)
        #expect(pass.shift == 60 && !pass.over)
        join.turnEnded()
        pass = join.laidOut(top: 9_800, offset: 9_300, grown: true, moving: true, at: 10.02)
        #expect(pass.shift == nil && pass.over)
    }

    @Test func `a landing a turn late under a moving reader falls back to the anchor's move`() {
        var join = WindowJoin(top: 1_200, offset: 1_000, at: 10)
        join.turnEnded()
        // The offset holds 40 pt of the reader's fling: it is not taken for the list's own.
        let pass = join.laidOut(top: 9_640, offset: 960, grown: true, moving: true, at: 10.02)
        #expect(pass.shift == 8_440)
    }
}
