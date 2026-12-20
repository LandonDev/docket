import Foundation
import Testing
@testable import ComputerProtocol

@Suite struct AimWireTests {
    private func text(_ out: AimOut) throws -> String {
        String(decoding: try out.line(), as: UTF8.self)
    }

    @Test func outLinesAreOneSortedObjectEachWithItsType() throws {
        #expect(try text(.ready(accessibility: true, screenRecording: false, displays: 2)) == #"{"accessibility":true,"displays":2,"screenRecording":false,"type":"ready"}"# + "\n")
        #expect(try text(.started(t0: 12.5, via: "double-command", outlinedMs: 9.25)) == #"{"outlinedMs":9.25,"t0":12.5,"type":"started","via":"double-command"}"# + "\n")
        #expect(try text(.ask(id: 3, windowId: 77, x: 10, y: 20)) == #"{"id":3,"type":"ask","windowId":77,"x":10,"y":20}"# + "\n")
        #expect(try text(.unmark(n: 1, moved: [[2, 1]])) == #"{"moved":[[2,1]],"n":1,"type":"unmark"}"# + "\n")
        #expect(try text(.cancelled(why: "escape")) == #"{"type":"cancelled","why":"escape"}"# + "\n")
        #expect(try text(.refused(why: "accessibility")) == #"{"type":"refused","why":"accessibility"}"# + "\n")
        #expect(try text(.skipped(app: "1Password")) == #"{"app":"1Password","type":"skipped"}"# + "\n")
    }

    @Test func aMarkLeavesOutWhatIsNotKnown() throws {
        let line = AimMarkLine(n: 1, kind: "area", frame: Rect(x: 1, y: 2, w: 3, h: 4), what: "area 3 × 4 at 1, 2 · picture only", source: "picture")
        #expect(try text(.mark(line)) == #"{"mark":{"frame":{"h":4,"w":3,"x":1,"y":2},"kind":"area","n":1,"source":"picture","what":"area 3 × 4 at 1, 2 · picture only"},"type":"mark"}"# + "\n")
    }

    @Test func doneCarriesThePictureCropsMarksAndTimings() throws {
        let mark = AimMarkLine(n: 1, kind: "thing", frame: Rect(x: 0, y: 0, w: 10, h: 10), rect: Rect(x: 0, y: 0, w: 0.5, h: 0.5), what: "button \"OK\"", source: "ax", app: "Finder")
        let out = AimOut.done(picture: AimPicture(path: "/t/p.jpg", width: 20, height: 20, of: "window"), crops: [AimCrop(n: 1, path: "/t/c1.jpg", width: 10, height: 10)],
                              marks: [mark], window: nil, timings: AimTimings(outlinedMs: 4))
        let object = try JSONSerialization.jsonObject(with: try out.line()) as? [String: Any]
        #expect(object?["type"] as? String == "done")
        #expect((object?["picture"] as? [String: Any])?["of"] as? String == "window")
        #expect((object?["crops"] as? [Any])?.count == 1)
        #expect(object?["window"] == nil)
        #expect((object?["timings"] as? [String: Any])?["outlinedMs"] as? Double == 4)
    }

    @Test func inLinesParseByType() throws {
        #expect(try AimIn.parse(Data(#"{"type":"begin"}"#.utf8)) == .begin)
        #expect(try AimIn.parse(Data(#"{"type":"panel","frame":{"x":1,"y":2,"w":3,"h":4}}"#.utf8)) == .panel(frame: Rect(x: 1, y: 2, w: 3, h: 4)))
        #expect(try AimIn.parse(Data(#"{"type":"panel"}"#.utf8)) == .panel(frame: nil))
        #expect(try AimIn.parse(Data(#"{"type":"end","send":true}"#.utf8)) == .end(send: true))
        #expect(try AimIn.parse(Data(#"{"type":"end"}"#.utf8)) == .end(send: false))
        #expect(try AimIn.parse(Data(#"{"type":"pids","pids":[1,2]}"#.utf8)) == .pids([1, 2]))
        #expect(try AimIn.parse(Data(#"{"type":"answer","id":4,"what":"button \"Send\"","source":"docket"}"#.utf8))
            == .answer(id: 4, frame: nil, what: "button \"Send\"", where: nil, source: "docket"))
    }

    @Test func anUnknownTypeOrBadJSONIsRefused() {
        #expect(throws: AimWireError.unknownType("shoot")) { _ = try AimIn.parse(Data(#"{"type":"shoot"}"#.utf8)) }
        #expect(throws: (any Error).self) { _ = try AimIn.parse(Data("nope".utf8)) }
    }
}
