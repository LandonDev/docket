import Foundation
import Testing
@testable import TempCodeClient

/// The media lane's pure parts: which canvas lists are asked, the copy written off the main actor and a form's
/// row keys.
struct MediaSpeedTests {
    @Test func anItemSeatedInNoThreadAsksNoList() {
        #expect(!WorkCanvas.lists(""))
        #expect(WorkCanvas.lists("s1"))
    }

    @Test func aWrittenCopyIsWholeOrAbsent() async throws {
        let file = MediaFiles.file(item: "writer-\(UUID().uuidString)", version: "v1")
        defer { MediaFiles.remove(file) }
        let writer = try MediaWriter(to: file)
        #expect(try await writer.append(base64: Data([1, 2]).base64EncodedString()) == 2)
        try await writer.append(Data([3]))
        #expect(!FileManager.default.fileExists(atPath: file.path()))
        try await writer.finish()
        #expect(try Data(contentsOf: file) == Data([1, 2, 3]))

        let cut = try MediaWriter(to: file.appendingPathExtension("b"))
        await #expect(throws: ChunkedRead.Failure.notBase64) { try await cut.append(base64: "not base64!") }
        await cut.discard()
        #expect(!FileManager.default.fileExists(atPath: file.appendingPathExtension("b").appendingPathExtension("part").path()))
    }

    @Test func aRowKeepsItsKeyWhenOneComesInAbove() {
        let before = ResponseKeys.of([["a", "1"], ["b", "2"]])
        let after = ResponseKeys.of([["c", "3"], ["a", "1"], ["b", "2"]])
        #expect(Array(after.dropFirst()) == before)
        // The same answers twice stay apart.
        let twice = ResponseKeys.of([["a"], ["a"]])
        #expect(Set(twice).count == 2)
    }
}
