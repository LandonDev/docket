import Testing
@testable import TempCodeClient

/// The bones' times (BONES in lib/ease.ts): rows land top-down across the spread, the sweep stops at its cap.
@Suite struct BonesTimingTests {
    @Test func `the first row lands at once and the last at the end of the spread`() {
        #expect(MotionValues.boneLanding(index: 0, count: 6, reduced: false) == 0)
        #expect(MotionValues.boneLanding(index: 5, count: 6, reduced: false) == MotionValues.bonesSpread)
        #expect(abs(MotionValues.boneLanding(index: 1, count: 5, reduced: false) - MotionValues.bonesSpread / 4) < 1e-9)
    }

    @Test func `rows land in order, never past the spread`() {
        let times = (0..<8).map { MotionValues.boneLanding(index: $0, count: 8, reduced: false) }
        #expect(times == times.sorted())
        #expect(MotionValues.boneLanding(index: 20, count: 8, reduced: false) == MotionValues.bonesSpread)
    }

    @Test func `one row, or reduced motion, lands at once`() {
        #expect(MotionValues.boneLanding(index: 0, count: 1, reduced: false) == 0)
        #expect(MotionValues.boneLanding(index: 4, count: 6, reduced: true) == 0)
    }

    @Test func `the sweep stands twenty seconds and then is still`() {
        #expect(MotionValues.sweepLeft(elapsed: 0) == 20)
        #expect(MotionValues.sweepLeft(elapsed: 15) == 5)
        #expect(MotionValues.sweepLeft(elapsed: 25) == 0)
        #expect(MotionValues.sweepLeft(elapsed: -1) == 20)
    }

    @Test func `the hold is the desktop's 150 ms, so a fast answer shows no bones`() {
        #expect(MotionValues.bonesHold == 0.15)
    }
}
