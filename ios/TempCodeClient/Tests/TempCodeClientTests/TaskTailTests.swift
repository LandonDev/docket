import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func log(_ data: String, next: Int, source: Methods.SessionTaskLog.Output.Source = .file, file: String? = "f1", lastAt: Int? = nil, own: Bool? = nil) -> Methods.SessionTaskLog.Output {
    Methods.SessionTaskLog.Output(source: source, data: data, next: next, lastAt: lastAt, own: own, file: file)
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

    @Test func `a file that became another, or an offset that went back, starts over and is read again from its start`() {
        var tail = TaskTail()
        tail.take(log("old run\n", next: 8))
        // The answer came from the old file's offset into the new file: it may be the new one's tail alone.
        tail.take(log("tail of the new\n", next: 40, file: "f2"))
        #expect(tail.text == "")
        #expect(tail.next == nil)
        tail.take(log("new run\ntail of the new\n", next: 40, file: "f2"))
        #expect(tail.text == "new run\ntail of the new\n")
        #expect(tail.next == 40)
        // The same file cut short.
        tail.take(log("again\n", next: 6, file: "f2"))
        #expect(tail.text == "")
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
        #expect(tail.text == "")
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

    @Test func `nothing to read yet says so until output comes`() {
        var tail = TaskTail()
        tail.take(log("", next: 0, source: Methods.SessionTaskLog.Output.Source.none, file: nil))
        #expect(tail.none)
        tail.take(log("hello\n", next: 6, source: .live, file: nil))
        #expect(!tail.none)
        #expect(tail.text == "hello\n")
    }
}
