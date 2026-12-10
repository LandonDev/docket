import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// The reader's speed rules: the PDF layer touches only the pages it drew or draws (`PdfLayerPlan`), a prep page's
/// rows keep their ids as rows come and go (`PrepRules.keyed`), and Print takes the reader's bytes when it holds
/// them at the pages' rev (`PagePreviewSource.data(kept:)`).
struct ReaderSpeedTests {
    // MARK: the PDF layer's pages

    private func mark(page: Int) -> PdfMarkPhone {
        PdfMarkPhone(id: "m\(page)", page: page, quads: [], text: "words", by: "him", at: 0)
    }

    private func field(page: Int) -> PdfFieldPhone {
        PdfFieldPhone(key: "f\(page)", label: "F", type: "text", page: page, bbox: [0.1, 0.1, 0.5, 0.12], value: nil, proposed: nil, state: .empty, provenance: [])
    }

    @Test func `a layer with nothing drawn and nothing to draw is idle`() {
        #expect(PdfLayerPlan.idle(drawn: [], marks: [], fields: []))
        #expect(!PdfLayerPlan.idle(drawn: [2], marks: [], fields: []))
        #expect(!PdfLayerPlan.idle(drawn: [], marks: [mark(page: 1)], fields: []))
        #expect(!PdfLayerPlan.needsWidgets(fields: []))
        #expect(PdfLayerPlan.needsWidgets(fields: [field(page: 1)]))
    }

    @Test func `the pages drawn before and the pages to draw, each once, in order, inside the file`() {
        let pages = PdfLayerPlan.pages(drawn: [7, 3], marks: [mark(page: 3), mark(page: 5)], fields: [field(page: 1)], widgetPages: [9, 40], pageCount: 10)
        #expect(pages == [1, 3, 5, 7, 9])
        // A page past the file's end, or before its start, is never asked for.
        #expect(PdfLayerPlan.pages(drawn: [0], marks: [mark(page: 12)], fields: [], widgetPages: [], pageCount: 10).isEmpty)
    }

    // MARK: a prep page's rows

    @Test func `rows keep their ids by value, and a repeated row is told apart by its turn`() {
        let first = PrepRules.keyed(["a", "b", "a"])
        #expect(first.map(\.value) == ["a", "b", "a"])
        #expect(Set(first.map(\.id)).count == 3)
        // A row added in front leaves the others' ids as they were.
        let next = PrepRules.keyed(["c", "a", "b", "a"])
        #expect(Array(next.dropFirst().map(\.id)) == first.map(\.id))
    }
}

@MainActor
struct PrintKeptTests {
    @Test func `Print takes the reader's bytes at the pages' rev and reads nothing`() async throws {
        let cache = ReaderCache()
        cache.keep(Data("kept".utf8), for: "k", rev: "r1")
        var reads = 0
        let source = PagePreviewSource(open: { PrintPages(rev: "r1", size: 4) }, read: { rev, _, _ in
            reads += 1
            return FileBytes(data: Data("read".utf8).base64EncodedString(), size: 4, rev: rev)
        })
        #expect(String(decoding: try await source.data(kept: "k", cache: cache), as: UTF8.self) == "kept")
        #expect(reads == 0)
        // Bytes of another rev are not the pages: they are read.
        cache.keep(Data("old!".utf8), for: "k", rev: "r0")
        let moved = PagePreviewSource(open: { PrintPages(rev: "r2", size: 4) }, read: { rev, _, _ in
            reads += 1
            return FileBytes(data: Data("read".utf8).base64EncodedString(), size: 4, rev: rev)
        })
        #expect(String(decoding: try await moved.data(kept: "k", cache: cache), as: UTF8.self) == "read")
        #expect(reads == 1)
    }
}
