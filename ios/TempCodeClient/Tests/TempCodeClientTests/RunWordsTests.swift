import Testing
import TempCodeContract
@testable import TempCodeClient

// The desktop's src/shared/runWords.test.ts, the cases a client draws from, case for case.

private let min = 60_000
private typealias Life = RunWords.Life
private typealias Count = SessionMeta.BusyWith.Count
private func busy(
    quietSince: Int? = nil, neverPrinted: Bool? = nil, notStarted: Bool? = nil, lastOutputAt: Int? = nil, count: Count? = nil, watches: String? = nil
) -> SessionMeta.BusyWith {
    SessionMeta.BusyWith(line: "", quietSince: quietSince, neverPrinted: neverPrinted, notStarted: notStarted, lastOutputAt: lastOutputAt, count: count, watches: watches)
}
private func fact(_ text: String, warn: Bool) -> RunWords.LineFact { RunWords.LineFact(text: text, warn: warn) }

@Suite struct RunWordsLineFactTests {
    @Test("says the count while output is fresh, else when it last printed, and nothing when the host saw none") func fresh() {
        #expect(RunWords.lineFact(busy(lastOutputAt: 1_000, count: Count(done: 428, total: 1471)), now: 3_000) == fact("428 of 1471", warn: false))
        #expect(RunWords.lineFact(busy(lastOutputAt: 1_000), now: 3_000) == fact("last output just now", warn: false))
        // A command that prints without a stop is refreshed on the wire once a minute: it never reads "1m ago" between.
        #expect(RunWords.lineFact(busy(lastOutputAt: 0), now: 75_000) == fact("last output just now", warn: false))
        #expect(RunWords.lineFact(busy(lastOutputAt: 0, count: Count(done: 79, total: 94)), now: 6 * min) == fact("last output 6m ago", warn: false))
        #expect(RunWords.lineFact(busy(), now: 5 * min) == nil)
        #expect(RunWords.lineFact(nil, now: 5 * min) == nil)
        // A host not heard: nothing, neither a quiet that would count up nor a last output that would age.
        #expect(RunWords.lineFact(busy(quietSince: 0, lastOutputAt: 0), now: 40 * min, heard: false) == nil)
        #expect(RunWords.lineFact(busy(lastOutputAt: 1_000), now: 3_000, heard: false) == nil)
    }

    @Test("says in amber that it has gone quiet, and a wait by the file it watches") func quiet() {
        #expect(RunWords.lineFact(busy(quietSince: 0, lastOutputAt: 0, count: Count(done: 79, total: 94)), now: 11 * min) == fact("no output for 11m", warn: true))
        #expect(RunWords.lineFact(busy(quietSince: 0, neverPrinted: true), now: 31 * min) == fact("no output in 31m", warn: true))
        #expect(RunWords.lineFact(busy(lastOutputAt: 0, watches: "test.log"), now: 4 * min) == fact("written 4m ago", warn: false))
        // The count in the file a wait watches is another command's: the wait says only that the file was written.
        #expect(RunWords.lineFact(busy(lastOutputAt: 1_000, count: Count(done: 428, total: 1471), watches: "test.log"), now: 3_000) == fact("written just now", warn: false))
        #expect(RunWords.lineFact(busy(quietSince: 0, lastOutputAt: 0, watches: "test.log"), now: 11 * min) == fact("not written for 11m", warn: true))
        // A command that never started says so in its lead, not here.
        #expect(RunWords.lineFact(busy(notStarted: true), now: 5 * min) == nil)
    }
}

@Suite struct RunWordsLifeTests {
    @Test("says one fact, in whole minutes") func oneFact() {
        #expect(RunWords.lifeWords(Life(lastOutputAt: 100), now: 100 + 2_000) == "Last output just now")
        #expect(RunWords.lifeWords(Life(lastOutputAt: 0), now: 4 * min + 30_000) == "Last output 4m ago")
        #expect(RunWords.lifeWords(Life(lastOutputAt: 0, quietSince: 0), now: 11 * min) == "No output for 11m")
        #expect(RunWords.lifeWords(Life(quietSince: 0), now: 31 * min) == "No output in 31m")
        #expect(RunWords.lifeWords(Life(notStarted: true), now: 0) == "Not started")
        #expect(RunWords.lifeWords(Life(watches: "gate.log"), now: 0) == "Watches gate.log")
        // A wait prints nothing of its own: its fact is the file it watches, and when that was last written.
        #expect(RunWords.lifeWords(Life(lastOutputAt: 100, watches: "gate.log"), now: 100 + 2_000) == "gate.log written just now")
        #expect(RunWords.lifeWords(Life(lastOutputAt: 0, watches: "gate.log"), now: 4 * min) == "gate.log written 4m ago")
        #expect(RunWords.lifeWords(Life(lastOutputAt: 0, quietSince: 0, watches: "test.log"), now: 11 * min) == "test.log not written for 11m")
        #expect(RunWords.lifeWords(Life(), now: 0) == "No output yet")
        // The host sees no file of its output: nothing true to say.
        #expect(RunWords.lifeWords(nil, now: 0) == nil)
    }

    @Test("gives the status line its quiet fact only when quiet") func quietFact() {
        #expect(RunWords.quietWords(Life(lastOutputAt: 0), now: 5 * min) == nil)
        #expect(RunWords.quietWords(Life(lastOutputAt: 0, quietSince: 0), now: 11 * min) == "no output for 11m")
    }

    @Test("says how an item ended") func ended() {
        #expect(RunWords.endedWords(.finished, endedAt: 0, now: 3 * min) == "Finished 3m ago")
        #expect(RunWords.endedWords(.failed, endedAt: 0, now: 20_000) == "Failed just now")
        #expect(RunWords.endedWords(.stopped, endedAt: 0, now: 65 * min) == "Stopped 1h 5m ago")
    }
}

@Suite struct RunWordsLeadTests {
    private func lead(_ line: String?) -> [String?] {
        let split = RunWords.lead(of: line)
        return [split.lead, split.about]
    }

    @Test("splits a busy line at its lead") func splits() {
        #expect(lead("Running whole suite then bundle check") == ["Running", "whole suite then bundle check"])
        #expect(lead("Waiting on Review the payment flow") == ["Waiting on", "Review the payment flow"])
        #expect(lead("Waiting for test.log") == ["Waiting", "for test.log"])
        #expect(lead("Landing, behind 2 in the queue") == ["Landing", "behind 2 in the queue"])
        #expect(lead("Not started: read the run's final reply") == ["Not started:", "read the run's final reply"])
        #expect(lead("Not started Read the run's final reply") == ["Not started", "Read the run's final reply"])
    }

    @Test("finds none in a sentence of another kind") func none() {
        #expect(lead("Blocked, A errored") == [nil, "Blocked, A errored"])
        #expect(lead("Gate running since 14:02") == [nil, "Gate running since 14:02"])
        #expect(lead(nil) == [nil, ""])
    }

    @Test("puts Waiting on before an older host's bare subject, never before a sentence") func older() {
        #expect(RunWords.olderWatchLine("3 subagents") == "Waiting on 3 subagents")
        #expect(RunWords.olderWatchLine("Review the perf pass") == "Waiting on Review the perf pass")
        #expect(RunWords.olderWatchLine("Blocked, A errored") == "Blocked, A errored")
        #expect(RunWords.olderWatchLine("Gate running since 14:02") == "Gate running since 14:02")
        #expect(RunWords.olderWatchLine("Waiting for test.log") == "Waiting for test.log")
        #expect(RunWords.olderWatchLine(nil) == "Waiting on background work")
    }
}

// The age after the line, as the desktop's TurnEnd.tsx `WatchingLine` says it (duration under a minute, minuteAge after).
@Suite struct RunWordsAgeTests {
    @Test("seconds for the first minute, whole minutes after") func age() {
        #expect(RunWords.lineAge(ms: 0) == "0s")
        #expect(RunWords.lineAge(ms: 42_000) == "42s")
        #expect(RunWords.lineAge(ms: 59_400) == "59s")
        #expect(RunWords.lineAge(ms: 59_600) == "1m")
        #expect(RunWords.lineAge(ms: 60_000) == "1m")
        #expect(RunWords.lineAge(ms: 22 * min + 59_000) == "22m")
        #expect(RunWords.lineAge(ms: 125 * min) == "2h 5m")
        #expect(RunWords.lineAge(ms: -5_000) == "0s")
    }
}
