import Foundation
import Testing
@testable import TempCodeClient

/// The files a thread edited, for the panel's Changes (docs/IOS-DESIGN.md "The panel"), from its edit rows.
@Suite struct ThreadChangesTests {
    private typealias Edit = ThreadChanges.Edit

    @Test func `no edits, no files`() {
        #expect(ThreadChanges.files([]).isEmpty)
    }

    @Test func `one file is one entry with its name and its folder`() {
        let files = ThreadChanges.files([Edit(path: "Sources/App/Main.swift", additions: 4, deletions: 1, seq: 7)])
        #expect(files.count == 1)
        #expect(files[0].path == "Sources/App/Main.swift")
        #expect(files[0].name == "Main.swift")
        #expect(files[0].folder == "Sources/App")
        #expect(files[0].additions == 4)
        #expect(files[0].deletions == 1)
        #expect(files[0].seq == 7)
    }

    @Test func `a file at the top has no folder`() {
        #expect(ThreadChanges.files([Edit(path: "README.md", additions: 1, deletions: 0, seq: 1)])[0].folder == "")
    }

    @Test func `a file edited twice sums its counts, as the board does, and opens at its newest edit`() {
        let files = ThreadChanges.files([
            Edit(path: "a.swift", additions: 3, deletions: 1, seq: 2),
            Edit(path: "b.swift", additions: 1, deletions: 0, seq: 5),
            Edit(path: "a.swift", additions: 2, deletions: 4, seq: 9),
        ])
        #expect(files.map(\.path) == ["a.swift", "b.swift"])
        #expect(files[0].additions == 5)
        #expect(files[0].deletions == 5)
        #expect(files[0].seq == 9)
    }

    @Test func `a failed edit counts nothing, and a file whose every edit failed is not listed`() {
        let files = ThreadChanges.files([
            Edit(path: "a.swift", additions: 3, deletions: 1, seq: 2),
            Edit(path: "a.swift", additions: 50, deletions: 50, seq: 4, failed: true),
            Edit(path: "b.swift", additions: 9, deletions: 9, seq: 6, failed: true),
        ])
        #expect(files.map(\.path) == ["a.swift"])
        #expect(files[0].additions == 3)
        // The failed edit is not what a tap opens.
        #expect(files[0].seq == 2)
    }

    @Test func `a path under two spellings is one file`() {
        let files = ThreadChanges.files([
            Edit(path: "./src/a.swift", additions: 1, deletions: 0, seq: 1),
            Edit(path: "src/a.swift", additions: 1, deletions: 0, seq: 2),
            Edit(path: "src//./a.swift", additions: 1, deletions: 0, seq: 3),
        ])
        #expect(files.map(\.path) == ["src/a.swift"])
        #expect(files[0].additions == 3)
    }

    @Test func `under the thread's folder an absolute path is the relative one a patch tool writes`() {
        let files = ThreadChanges.files([
            Edit(path: "/repo/src/a.swift", additions: 1, deletions: 0, seq: 1),
            Edit(path: "src/a.swift", additions: 2, deletions: 0, seq: 2),
            Edit(path: "/elsewhere/b.swift", additions: 1, deletions: 0, seq: 3),
        ], root: "/repo/")
        #expect(files.map(\.path) == ["/elsewhere/b.swift", "src/a.swift"])
        #expect(files[1].additions == 3)
    }

    @Test func `the order is the desktop's Changes: by path, not by first edit`() {
        let files = ThreadChanges.files([
            Edit(path: "src/z.swift", additions: 1, deletions: 0, seq: 1),
            Edit(path: "b.swift", additions: 1, deletions: 0, seq: 2),
            Edit(path: "A.swift", additions: 1, deletions: 0, seq: 3),
            Edit(path: "src/a.swift", additions: 1, deletions: 0, seq: 4),
        ])
        #expect(files.map(\.path) == ["A.swift", "b.swift", "src/a.swift", "src/z.swift"])
    }

    @Test func `the order holds whatever order the edits came in`() {
        let edits = (0..<20).map { Edit(path: "f\($0 % 7).swift", additions: $0, deletions: 0, seq: $0) }
        #expect(ThreadChanges.files(edits) == ThreadChanges.files(edits.reversed()))
    }

    @Test func `bookkeeping under .temp-code is not work to review`() {
        let files = ThreadChanges.files([
            Edit(path: ".temp-code/notes.md", additions: 10, deletions: 0, seq: 1),
            Edit(path: "/repo/.temp-code/plan.md", additions: 10, deletions: 0, seq: 2),
            Edit(path: "a.swift", additions: 1, deletions: 0, seq: 3),
        ], root: "/repo")
        #expect(files.map(\.path) == ["a.swift"])
    }
}
