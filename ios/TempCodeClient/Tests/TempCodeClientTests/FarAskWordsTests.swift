import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func ask(_ id: String, at: Int = 1, floor: String? = nil, kind: FarAsk.Request.Kind = .run, method: FarAsk.Request.Method = .macRun, argv: [String]? = ["git", "status"], path: String? = nil, computer: FarAsk.Request.Computer? = nil) -> FarAsk {
    FarAsk(
        computer: "env_mini", computerName: "Mac mini", target: .own, floor: floor,
        request: .init(id: id, environmentId: "env_box", hostName: "box", sessionId: "s1", threadTitle: "Fix the gate", kind: kind, method: method, argv: argv, cwd: "/Users/me", path: path, computer: computer, createdAt: at, expiresAt: at + 1)
    )
}

@Suite struct FarAskWordsTests {
    @Test func namesTheHostWhatItWantsAndTheComputer() {
        #expect(FarAskWords.title(ask("a")) == "box wants to run on Mac mini")
        #expect(FarAskWords.title(ask("b", kind: .read, method: .macReadFile, argv: nil, path: "/Users/me/.ssh/id")) == "box wants to read on Mac mini")
        #expect(FarAskWords.title(ask("c", kind: .computer, method: .macComputer, argv: nil, computer: .init(app: "TextEdit", window: nil, actions: ["click Save"]))) == "box wants to use TextEdit on Mac mini")
    }

    @Test func showsTheCommandAsHeAgreesToIt() {
        #expect(FarAskWords.code(ask("a", argv: ["git", "commit", "-m", "it's done"])) == #"git commit -m 'it'\''s done'"#)
        #expect(FarAskWords.code(ask("b", kind: .read, method: .macReadFile, argv: nil, path: "/Users/me/.ssh/id")) == "/Users/me/.ssh/id")
        #expect(FarAskWords.code(ask("c", kind: .computer, method: .macComputer, argv: nil, computer: .init(app: "TextEdit", window: nil, actions: ["click Save", "type hi"]))) == "click Save\ntype hi")
    }

    @Test func asksFaceIDOnlyOnTheFloor() {
        #expect(!FarAskWords.needsFaceID(ask("a")))
        #expect(FarAskWords.needsFaceID(ask("b", floor: "sudo")))
        #expect(FarAskWords.faceIDReason(ask("b", floor: "sudo"), allow: true) == "Allow sudo on Mac mini")
    }

    @Test func oldestFirst() {
        #expect(FarAskWords.sorted([ask("b", at: 2), ask("a", at: 1)]).map(\.request.id) == ["a", "b"])
    }
}
