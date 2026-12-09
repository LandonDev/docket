import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func log(_ data: String, next: Int, source: Methods.SessionTaskLog.Output.Source = .file, file: String? = "f1", lastAt: Int? = nil, name: String? = nil, own: Bool? = nil, mark: String? = nil, seam: String? = nil) -> Methods.SessionTaskLog.Output {
    Methods.SessionTaskLog.Output(source: source, data: data, next: next, lastAt: lastAt, name: name, own: own, file: file, mark: mark, seam: seam)
}

@Suite("TaskTail")
struct TaskTailTests {
    @Test func `answers join by the offset each gives for the next`() {
        var tail = TaskTail()
        #expect(tail.next == nil)
        #expect(!tail.read)
        tail.take(log("one\ntwo\n", next: 8, lastAt: 100))
        tail.take(log("three\n", next: 14, lastAt: 200))
        #expect(tail.text == "one\ntwo\nthree\n")
        #expect(tail.next == 14)
        #expect(tail.lastAt == 200)
        #expect(tail.read)
        // An answer with nothing new changes nothing but the offset.
        tail.take(log("", next: 14))
        #expect(tail.text == "one\ntwo\nthree\n")
        #expect(tail.lastAt == 200)
    }

    @Test func `a named log is shown as itself, by its name and its last write; its own output by neither`() {
        let now = 1_765_000_000_000
        var tail = TaskTail()
        tail.take(log("error: the retry's failure\n", next: 27, lastAt: now - 300_000, name: "gate.log"))
        #expect(tail.sourceLine(now: now) == "gate.log, written \(EtaWords.clockWords(now - 300_000, now: now))")
        var own = TaskTail()
        own.take(log("EXIT 1\n", next: 7, lastAt: now - 300_000))
        #expect(own.sourceLine(now: now) == nil)
    }

    @Test func `the sheet's amber is the item's own: the log's name before it when its time is of that log, else over the log's own line`() {
        let lines = { (name: String?, source: String?, fact: (text: String, warn: Bool)?, from: String?, watches: String?) in
            TaskTail.sheetLines(host: nil, name: name, source: source, fact: fact, from: from, watches: watches).map { "\($0.warn ? "amber " : "")\($0.text)" }
        }
        // The amber's time is of the log on screen: the log's name goes before it.
        #expect(lines("gate.log", "gate.log, written 3:28 PM", ("no output for 11m", true), "gate.log", nil) == ["amber gate.log, no output for 11m"])
        // Of another stream (build.err wrote 11 minutes ago, build.out 40): the item's amber alone, over the log's own time.
        #expect(lines("build.out", "build.out, written 2:59 PM", ("no output for 11m", true), "build.err", nil) == ["amber No output for 11m", "build.out, written 2:59 PM"])
        // A host one version back says no source: the same.
        #expect(lines("build.out", "build.out, written 2:59 PM", ("no output for 11m", true), nil, nil) == ["amber No output for 11m", "build.out, written 2:59 PM"])
        // A wait whose title names its file: the amber age alone.
        #expect(lines("gate.log", "gate.log, written 3:28 PM", ("not written for 11m", true), "gate.log", "gate.log") == ["amber Not written for 11m"])
        #expect(lines(nil, nil, ("no output for 11m", true), nil, nil) == ["amber No output for 11m"])
        #expect(lines("gate.log", "gate.log, written 3:28 PM", ("last output 4m ago", false), "gate.log", nil) == ["gate.log, written 3:28 PM"])
        #expect(lines(nil, nil, ("last output 4m ago", false), nil, nil) == ["Last output 4m ago"])
        #expect(TaskTail.sheetLines(host: "The box isn't answering", name: "gate.log", source: "gate.log", fact: ("no output for 11m", true), from: nil, watches: nil).map(\.text) == ["The box isn't answering"])
    }

    @Test func `a file written over in place and grown past the place read starts over, and an older host's answers join as before`() {
        var tail = TaskTail()
        tail.take(log("step 1 of 3\nstep 2 of 3\n", next: 24, mark: "m1"))
        tail.take(log("step 3 of 3\n", next: 36, mark: "m2", seam: "m1"))
        #expect(tail.text == "step 1 of 3\nstep 2 of 3\nstep 3 of 3\n")
        // The same file, written over from its start and grown past 36 before the next ask: the bytes before the
        // place asked from are not the ones read.
        tail.take(log("linking\n", next: 60, mark: "m9", seam: "m5"))
        #expect(tail.text == "step 1 of 3\nstep 2 of 3\nstep 3 of 3\n")
        #expect(tail.stale)
        #expect(tail.next == nil)
        tail.take(log("run two: compiling\nlinking\n", next: 60, mark: "m9"))
        #expect(!tail.stale)
        #expect(tail.text == "run two: compiling\nlinking\n")
        // A host from before the marks sends neither: answers join by their offsets alone.
        var older = TaskTail()
        older.take(log("one\n", next: 4))
        older.take(log("two\n", next: 8))
        #expect(older.text == "one\ntwo\n")
    }

    @Test func `while the text read again from its start is due, the old text stays on screen until the answer replaces it`() {
        var tail = TaskTail()
        tail.take(log("step 1 of 3\n", next: 12, mark: "m1"))
        #expect(tail.read)
        // Written over in place: the old text stays, never "No output yet", until the new text comes; a read is due.
        tail.take(log("linking\n", next: 40, mark: "m9", seam: "m5"))
        #expect(tail.text == "step 1 of 3\n")
        #expect(!tail.read)
        #expect(tail.stale)
        tail.take(log("run two: compiling\nlinking\n", next: 40, mark: "m9"))
        #expect(tail.read)
        #expect(tail.text == "run two: compiling\nlinking\n")
        // A file that became another reads the same way.
        tail.take(log("tail of the new\n", next: 60, file: "f2"))
        #expect(!tail.read)
        // The new file is empty when read from its start: only now is there no output, and the old text goes.
        tail.take(log("", next: 0, file: "f2"))
        #expect(tail.read)
        #expect(tail.text == "")
        #expect(!tail.stale)
    }

    @Test func `a line redrawn across two answers reads as its last drawing, and a colour code cut between them goes`() {
        var tail = TaskTail()
        tail.take(log("tests [2/9]", next: 11))
        tail.take(log("\rtests [4/9]\n", next: 24))
        #expect(tail.text == "tests [4/9]\n")
        // Split right after the return: the return is kept for the next answer, whose words replace the line.
        tail.take(log("tests [5/9]\r", next: 36))
        tail.take(log("tests [6/9]\n", next: 48))
        #expect(tail.text == "tests [4/9]\ntests [6/9]\n")
        tail.take(log("\u{1B}[3", next: 52))
        tail.take(log("2mok\u{1B}[0m\n", next: 64))
        #expect(tail.text == "tests [4/9]\ntests [6/9]\nok\n")
    }

    @Test func `a file that became another, or an offset that went back, starts over and is read again from its start`() {
        var tail = TaskTail()
        tail.take(log("old run\n", next: 8, lastAt: 100, name: "gate.log"))
        // The answer came from the old file's offset into the new file: it may be the new one's tail alone.
        tail.take(log("tail of the new\n", next: 40, file: "f2", lastAt: 900, name: "gate.log"))
        #expect(tail.text == "old run\n")
        #expect(tail.next == nil)
        // The old text keeps its own write time until the new file's answer replaces it.
        #expect(tail.lastAt == 100)
        tail.take(log("new run\ntail of the new\n", next: 40, file: "f2", lastAt: 900, name: "gate.log"))
        #expect(tail.text == "new run\ntail of the new\n")
        #expect(tail.lastAt == 900)
        #expect(tail.next == 40)
        // The same file cut short.
        tail.take(log("again\n", next: 6, file: "f2"))
        #expect(tail.text == "new run\ntail of the new\n")
        #expect(tail.next == nil)
        tail.take(log("again\n", next: 6, file: "f2"))
        #expect(tail.text == "again\n")
    }

    @Test func `a command that ends keeps what it printed: nothing to read changes nothing, and the transcript is read whole`() {
        var tail = TaskTail()
        tail.take(log("line 1\n", next: 7, source: .live, file: nil))
        tail.take(log("", next: 0, source: Methods.SessionTaskLog.Output.Source.none, file: nil))
        #expect(tail.text == "line 1\n")
        #expect(!tail.none)
        #expect(tail.next == 7)
        // The host's keep gave way to the call's result: read again from its start, never laid on at the old offset.
        tail.take(log("line 2\n", next: 14, source: .transcript, file: nil))
        #expect(tail.text == "line 1\n")
        #expect(tail.next == nil)
        tail.take(log("line 1\nline 2\n", next: 14, source: .transcript, file: nil))
        #expect(tail.text == "line 1\nline 2\n")
    }

    @Test func `colour codes go, and a line redrawn in place reads as its last drawing`() {
        var tail = TaskTail()
        tail.take(log("\u{1B}[32m✓\u{1B}[0m passed\r\n[1/9]\r[2/9]\r[3/9]\nend\n", next: 40))
        #expect(tail.text == "✓ passed\n[3/9]\nend\n")
    }

    @Test func `only the newest is kept, from a line's start`() {
        var tail = TaskTail()
        let line = String(repeating: "x", count: 99) + "\n"
        tail.take(log(String(repeating: line, count: 700), next: 70_000))
        #expect(tail.text.count <= TaskTail.keep)
        #expect(tail.text.hasPrefix("x"))
        #expect(tail.text.count % 100 == 0)
        #expect(tail.text.hasSuffix("x\n"))
    }

    @Test func `the host's fall back to the item's own output starts over once, and the page follows that from then on`() {
        var tail = TaskTail()
        tail.take(log("from the log\n", next: 13))
        #expect(!tail.own)
        // The log is gone: the host answers the item's own output from its start, and says so.
        tail.take(log("own line 1\n", next: 11, source: .live, file: nil, own: true))
        #expect(tail.own)
        #expect(tail.text == "own line 1\n")
        #expect(tail.next == 11)
        // Asked as its own output from the offset, it grows; the same words are never laid on twice.
        tail.take(log("own line 2\n", next: 22, source: .live, file: nil))
        #expect(tail.text == "own line 1\nown line 2\n")
        #expect(tail.own)
    }

    @Test func `an empty console says the host's state first: opened offline, a drop after an empty answer, a refusal`() {
        var tail = TaskTail()
        // Opened with the link down: never "Reading the output…" for ever.
        #expect(tail.emptyWords(heard: false, refusal: nil, host: "box") == "box isn't answering")
        #expect(tail.emptyWords(heard: true, refusal: nil, host: "box") == "Reading the output…")
        tail.take(log("", next: 0, source: Methods.SessionTaskLog.Output.Source.none, file: nil))
        // A good empty read with the host in reach: none yet.
        #expect(tail.emptyWords(heard: true, refusal: nil, host: "box") == "No output yet")
        // The link drops after that: the outage, not "No output yet".
        #expect(tail.emptyWords(heard: false, refusal: nil, host: "box") == "box isn't answering")
        // A read the host refused: its words.
        #expect(tail.emptyWords(heard: true, refusal: "unknown task: t1", host: "box") == "unknown task: t1")
        // Over text, the same line, and none while the host answers.
        #expect(TaskTail.hostLine(heard: false, refusal: nil, host: "box") == "box isn't answering")
        #expect(TaskTail.hostLine(heard: true, refusal: nil, host: "box") == nil)
    }

    @Test func `nothing to read yet says so until output comes`() {
        var tail = TaskTail()
        tail.take(log("", next: 0, source: Methods.SessionTaskLog.Output.Source.none, file: nil))
        #expect(tail.none)
        tail.take(log("hello\n", next: 6, source: .live, file: nil))
        #expect(!tail.none)
        #expect(tail.text == "hello\n")
    }
}
