// src/shared/etaPercent.ts PERCENT_CASES, row for row: the cases every reader's function is held to.

import Testing
import TempCodeContract
@testable import TempCodeClient

private struct Case {
    let worked: Int, total: Int, rate: Int, floor: Int?, asOf: Int, now: Int, percent: Int
}

private func row(_ worked: Int, _ total: Int, _ rate: Int, floor: Int? = nil, _ asOf: Int, _ now: Int, _ percent: Int) -> Case {
    Case(worked: worked, total: total, rate: rate, floor: floor, asOf: asOf, now: now, percent: percent)
}

private let CASES: [Case] = [
    // Half the expected work behind it, the clock running: a minute on, a sixtieth more of an hour's work.
    row(1_800_000, 3_600_000, 1, 1_000, 1_000, 50),
    row(1_800_000, 3_600_000, 1, 1_000, 61_000, 51),
    // Each point, not fives: 37 minutes of 60.
    row(2_220_000, 3_600_000, 0, 0, 0, 61),
    // Not started: nothing behind it.
    row(0, 3_600_000, 0, 0, 500_000, 0),
    // At the instant of its time and past it: 99, never 100.
    row(1_800_000, 3_600_000, 1, 0, 1_800_000, 99),
    row(1_800_000, 3_600_000, 1, 0, 9_000_000, 99),
    // A clock that stands still (stopped on a limit, waiting to start) says the same later.
    row(900_000, 3_600_000, 0, 0, 7_200_000, 25),
    // Held where it stood while the time slipped a little: the floor, until the work catches up and passes it.
    row(1_800_000, 4_000_000, 1, floor: 50, 0, 0, 50),
    row(1_800_000, 4_000_000, 1, floor: 50, 0, 200_000, 50),
    row(1_800_000, 4_000_000, 1, floor: 50, 0, 400_000, 55),
    // A batch: three clocks running.
    row(3_600_000, 14_400_000, 3, 0, 1_200_000, 50),
    // A reader whose clock is behind the host's: nothing is taken off.
    row(1_800_000, 3_600_000, 1, 5_000, 0, 50),
    // The clock stood still for part of the time since `asOf`: counted back, the work behind it is below zero there, and right now.
    row(-300_000, 3_600_000, 1, 0, 420_000, 3),
    row(-300_000, 3_600_000, 1, 0, 0, 0),
    // Nothing expected: no division by nothing.
    row(0, 0, 0, 0, 0, 0),
]

@Suite struct EtaPercentTests {
    @Test("the percent every reader says, case for case") func cases() {
        for c in CASES {
            #expect(EtaPercent.percent(worked: c.worked, total: c.total, rate: c.rate, floor: c.floor, asOf: c.asOf, now: c.now) == c.percent, "worked \(c.worked) of \(c.total) at \(c.now)")
        }
    }

    @Test("a time with no progress has no percent; with it, the percent counts on from the time's own instant") func ofEta() {
        let basis = EtaBasis(from: .estimates, samples: 3)
        let bare = ThreadEta(at: 3_600_000, low: 0, high: 7_200_000, asOf: 1_000, basis: basis)
        #expect(EtaPercent.of(bare, now: 1_000) == nil)
        #expect(EtaPercent.of(nil as ThreadEta?, now: 1_000) == nil)
        let timed = ThreadEta(at: 3_600_000, low: 0, high: 7_200_000, asOf: 1_000, basis: basis, progress: .init(worked: 1_800_000, total: 3_600_000, rate: 1))
        #expect(EtaPercent.of(timed, now: 1_000) == 50)
        #expect(EtaPercent.of(timed, now: 61_000) == 51)
        #expect(EtaPercent.words(62) == "62%")
    }
}
