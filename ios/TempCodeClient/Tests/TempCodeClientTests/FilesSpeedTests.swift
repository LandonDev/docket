import Foundation
import Synchronization
import Testing
@testable import TempCodeClient
import TempCodeContract

/// Files kept small and quiet: the most-recent keys, a box that tells no one of a write it already holds, the
/// pictures and folders a run keeps, and a push that lists again only a folder on screen.

private func row(_ name: String, kind: FileEntry.Kind = .pdf) -> FileEntry {
    FileEntry(key: "file:box:/w/\(name)", ref: .file(.init(host: "box", path: "/w/\(name)")), folder: nil, name: name, kind: kind, size: 1000, changed: 1_700_000_000_000)
}

struct RecentKeysTests {
    @Test func `a touch puts a key last and answers what fell off, oldest first`() {
        var keys = RecentKeys(cap: 2)
        #expect(keys.touch("a") == [])
        #expect(keys.touch("b") == [])
        #expect(keys.touch("a") == [])
        #expect(keys.order == ["b", "a"])
        #expect(keys.touch("c") == ["b"])
        #expect(keys.order == ["a", "c"])
        keys.remove("a")
        #expect(keys.order == ["c"])
        keys.removeAll()
        #expect(keys.order.isEmpty)
    }
}

@MainActor struct FilesSpeedHostTests {
    private let root = FolderRef.place(.init(id: "folder"))

    private func host(_ wire: StubFilesWire) -> FilesHost {
        FilesHost(wire: wire, environmentId: "env_box", caps: .init(operate: true, approve: true))
    }

    @Test func `a box notifies only when its value moves`() async {
        let box = FileBox<Double>(nil)
        let told = Mutex(0)
        func watch() { withObservationTracking { _ = box.value } onChange: { told.withLock { $0 += 1 } } }
        watch()
        box.set(nil)
        #expect(told.withLock { $0 } == 0)
        box.set(0.5)
        #expect(told.withLock { $0 } == 1)
        watch()
        box.set(0.5)
        #expect(told.withLock { $0 } == 1)
        #expect(box.value == 0.5)
    }

    @Test func `a tile's box fills when its picture lands, and one tile's write reaches no other`() async {
        let wire = StubFilesWire()
        let files = host(wire)
        let rows = [row("A.pdf"), row("B.pdf")]
        let a = files.thumbBox(rows[0]), b = files.thumbBox(rows[1])
        let png = Data([1, 2, 3]).base64EncodedString()
        await wire.answer("work.files.thumbs", #"{"thumbs":["\#(png)",null]}"#)
        await files.loadThumbs("w1", rows, size: FilesRules.thumbSize)
        #expect(a.value == Data([1, 2, 3]))
        #expect(b.value == nil)
        #expect(files.thumbBox(rows[0]) === a)
    }

    @Test func `a copy's progress reaches its row's box and leaves when it opens`() async {
        let wire = StubFilesWire()
        let files = host(wire)
        let entry = row("Roster.xlsx")
        let tag = FilesRules.openingTag(entry.key)
        let box = files.openingBox(tag)
        files.apply(.workFiles(WorkFilesPush(workspaceId: "w1", opening: .init(of: tag, done: 25, total: 100))))
        #expect(box.value == 0.25)
        await wire.refuse("work.files.open", "Purdue PC is not reachable now.")
        _ = try? await files.open("w1", entry)
        #expect(box.value == nil)
    }

    @Test func `the folders listed longest ago and off screen are forgotten past the cap`() async {
        let wire = StubFilesWire()
        let files = host(wire)
        let shownFolder = FolderRef.file(.init(host: "box", path: "/w/On"))
        files.showing("w1", shownFolder, true)
        await wire.answer("work.files.list", #"{"entries":[]}"#)
        await files.list("w1", shownFolder)
        for index in 0...FilesHost.foldersKept {
            await wire.answer("work.files.list", #"{"entries":[]}"#)
            await files.list("w1", .file(.init(host: "box", path: "/w/\(index)")))
        }
        #expect(files.listing("w1", shownFolder) != nil)
        #expect(files.listing("w1", .file(.init(host: "box", path: "/w/0"))) == nil)
        #expect(files.listing("w1", .file(.init(host: "box", path: "/w/\(FilesHost.foldersKept)"))) != nil)
    }

    @Test func `a push lists again only a folder on screen`() async throws {
        let wire = StubFilesWire()
        let files = host(wire)
        await wire.answer("work.files.list", #"{"entries":[]}"#)
        await files.list("w1", root)
        files.apply(.workFiles(WorkFilesPush(workspaceId: "w1", at: FilesRules.key(root))))
        try await Task.sleep(for: .milliseconds(50))
        #expect(await wire.methods() == ["work.files.list"])
        files.showing("w1", root, true)
        await wire.answer("work.files.list", #"{"entries":[]}"#)
        files.apply(.workFiles(WorkFilesPush(workspaceId: "w1", at: FilesRules.key(root))))
        try await Task.sleep(for: .milliseconds(50))
        #expect(await wire.methods() == ["work.files.list", "work.files.list"])
    }
}

@MainActor struct ReceiptStampTests {
    @Test func `a receipt's name keeps its stamp's form`() throws {
        let date = try #require(ISO8601DateFormatter().date(from: "2026-03-04T05:06:00Z"))
        let local = DateFormatter()
        local.locale = Locale(identifier: "en_US_POSIX")
        local.dateFormat = "yyyy-MM-dd 'at' HH.mm"
        #expect(Receipt.stamp(date) == local.string(from: date))
        #expect(Receipt.stamp(date).count == "2026-03-04 at 05.06".count)
    }
}
