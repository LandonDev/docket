import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// Results on the phone (docs/agents/work-outbox.md "Results"): the desktop's results.test.ts cases, and a batch's
/// Undo sending what the phone drew.
@Suite struct ResultRulesTests {
    private func result(summary: String = "Moved 20 things and made 1 folder in Esports Staff, General", ref: JSONValue? = nil, undoneAt: Int? = nil) -> WorkResult {
        WorkResult(id: "r1", sessionId: "s1", rootId: "s1", workspaceId: "w1", kind: "file.act", summary: summary, account: nil, ref: ref,
                   undo: .init(pillar: .files, verb: "files_undo", args: nil, label: "Undo all"), undoneAt: undoneAt, createdAt: 1)
    }

    private func batch(_ n: Int) -> JSONValue {
        .object(["batch": .array((0..<n).map { .string("a\($0)") }), "last": .number(10)])
    }

    /// The params `WorkHost.undo` sends, as the host reads them.
    private func sent(_ row: WorkResult) throws -> [String: Any] {
        let data = try JSONEncoder().encode(Methods.WorkOutboxUndo.Params(id: row.id, shown: ResultRules.shown(row)))
        return try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @Test func `file batch rows lead with counts and show the destination below`() {
        let row = result(summary: "Moved 20 things and made 1 folder in Esports Staff, General; each moved thing takes its new folder's permissions", ref: batch(5))
        let words = ResultRules.rowWords(row)
        #expect(words.title == "Moved 20 things and made 1 folder")
        #expect(words.destination == "Esports Staff, General")
        #expect(words.note == nil)
    }

    @Test func `batch rows keep what the host could not do or undo`() {
        let row = result(summary: "Moved 5 things in General; Events; each moved thing takes its new folder's permissions; not done: A.txt. Not undone: B.txt", ref: batch(2), undoneAt: 5)
        let words = ResultRules.rowWords(row)
        #expect(words.title == "Moved 5 things")
        #expect(words.destination == "General; Events")
        #expect(words.note == "Not done: A.txt\nNot undone: B.txt")
    }

    @Test func `a batch without one destination keeps its counts as the title`() {
        let row = result(summary: "Moved 1 thing, copied 2 things, renamed 3 things and made 4 folders; each moved thing takes its new folder's permissions", ref: batch(4))
        let words = ResultRules.rowWords(row)
        #expect(words.title == "Moved 1 thing, copied 2 things, renamed 3 things and made 4 folders")
        #expect(words.destination == nil)
    }

    @Test func `a single act keeps its wording and drops only the batch's permissions clause`() {
        let row = result(summary: "Did move; it takes its new folder's permissions", ref: batch(1))
        #expect(ResultRules.rowWords(row).title == "Did move")
        #expect(ResultRules.rowWords(row).destination == nil)
        let other = result(summary: "Changed the date in General")
        #expect(ResultRules.rowWords(other).title == other.summary)
        #expect(ResultRules.rowWords(other).destination == nil)
    }

    @Test func `an undone row whose words end with what was left is partly undone`() {
        #expect(ResultRules.partlyUndone(result(summary: "Moved 2 things in General\(ResultRules.notUndone)B.txt changed since, so it was left as it is.", undoneAt: 5)))
        #expect(!ResultRules.partlyUndone(result(summary: "Moved 2 things in General", undoneAt: 5)))
        // Not undone at all: the words alone say nothing of an Undo.
        #expect(!ResultRules.partlyUndone(result(summary: "x\(ResultRules.notUndone)y")))
    }

    @Test func `an undone row says Partly undone or Undone, and a row not undone says nothing`() {
        #expect(ResultRules.undoneWord(result(summary: "Moved 2 things\(ResultRules.notUndone)B.txt", undoneAt: 5)) == "Partly undone")
        #expect(ResultRules.undoneWord(result(undoneAt: 5)) == "Undone")
        #expect(ResultRules.undoneWord(result()) == nil)
    }

    @Test func `a batch's Undo says how many acts the phone drew, any other row's says nothing`() throws {
        #expect(ResultRules.shown(result(ref: batch(5))) == 5)
        #expect(try sent(result(ref: batch(5)))["shown"] as? Int == 5)
        #expect(try sent(result(ref: .object(["held": .object(["at": .string("host"), "id": .string("h1")])])))["shown"] == nil)
        #expect(try sent(result())["shown"] == nil)
        #expect(ResultRules.shown(result(ref: .object(["batch": .array([])]))) == nil)
    }

    @Test func `a batch that grew is said on its row in the host's words, any other refusal is not`() {
        #expect(ResultRules.onRow("More was done since you opened this. Look at it again, then undo.") == ResultRules.batchGrew)
        #expect(ResultRules.onRow("couldn't undo: the thread that wrote it is gone") == nil)
    }
}
