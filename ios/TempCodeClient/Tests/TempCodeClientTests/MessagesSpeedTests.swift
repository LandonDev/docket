import Foundation
import Testing
@testable import TempCodeClient

/// The Messages, People and Digest places' kept work (Work/Messages/KeptValue.swift and its callers): a value made
/// again only when its inputs move, a key in a conversation's field that writes no observed desk, and the same words
/// as before every change.
@Suite @MainActor struct MessagesSpeedTests {
    // MARK: - KeptValue

    @Test func keptValueIsMadeOncePerKey() {
        let kept = KeptValue<[Int], String>()
        var made = 0
        let make = { made += 1; return "v\(made)" }
        #expect(kept.value(for: [1, 2], make) == "v1")
        #expect(kept.value(for: [1, 2], make) == "v1")
        #expect(made == 1)
        #expect(kept.value(for: [1, 3], make) == "v2")
        #expect(kept.value(for: [1, 2], make) == "v3") // one value kept: the last key's
        #expect(made == 3)
    }

    // MARK: - a message's shown words

    @Test func shownWordsAreTheFileMarkersAnswerAndFollowTheMessage() {
        let file = ChatFile(id: "f1", name: "budget.pdf", status: .stored)
        let text = "Here it is\n\n\n[budget.pdf]\nthanks"
        var message = ChatMessage(id: "speed-m1", who: ChatWho(name: "Dana", me: false), text: text, sentAt: 1, files: [file])
        #expect(MessagesRules.shownWords(message) == MessagesRules.fileMarkers(text, names: ["budget.pdf"]))
        // New words under the same id are shown, not the kept ones.
        message.text = "Changed [budget.pdf]"
        #expect(MessagesRules.shownWords(message) == MessagesRules.fileMarkers(message.text, names: ["budget.pdf"]))
        // No files: the words as they are.
        let plain = ChatMessage(id: "speed-m2", who: ChatWho(name: "Dana", me: false), text: "a\n\n\n\nb", sentAt: 1)
        #expect(MessagesRules.shownWords(plain) == "a\n\n\n\nb")
    }

    // MARK: - the field's words

    @Test func typingWritesNoDeskUntilOneIsWritten() {
        let desks = MessagesDesks()
        desks.type("k", "Hel")
        desks.type("k", "Hello")
        #expect(desks.desks["k"] == nil) // nothing observed moved
        #expect(desks.desk("k").field == "Hello")
        // A write takes the typed words in first.
        let press = desks.update("k") { $0.press(attempt: "a1") }
        #expect(press?.words == "Hello")
        #expect(desks.desk("k").field == "")
        desks.type("k", "next")
        desks.update("k") { $0.undo() }
        #expect(desks.desk("k").field == "Hello\nnext") // the words come back before what he typed since
    }

    @Test func theFirstKeyAfterARefusalClearsIt() {
        let desks = MessagesDesks()
        desks.type("k", "Hello")
        desks.update("k") { _ = $0.press(attempt: "a1") }
        desks.update("k") { $0.putBack("Not sent.") }
        #expect(desks.desk("k").refusal == "Not sent.")
        desks.type("k", "Hello!")
        #expect(desks.desk("k").refusal == nil)
        #expect(desks.desks["k"]?.field == "Hello!")
    }

    @Test func aReplyFitsWithSomeWordsWithinTheLimit() {
        #expect(!ReplyDesk.fits("  \n "))
        #expect(ReplyDesk.fits(" On it. "))
        #expect(ReplyDesk.fits(String(repeating: "a", count: MessagesRules.replyMax)))
        #expect(!ReplyDesk.fits(String(repeating: "a", count: MessagesRules.replyMax + 1)))
    }

    // MARK: - People's search

    @Test func aFoldedDirectoryFindsWhatTheSlowSearchFound() {
        let rows = [
            DirectoryPerson(id: "a", name: "José Álvarez", emails: ["jose@purdue.edu"]),
            DirectoryPerson(id: "b", name: "Dana Reyes", emails: ["dana@cosmic.gg"])
        ]
        let list = PeopleRules.Searchable(rows)
        for query in ["jose alv", "COSMIC", "  ", "dana club", "purdue"] {
            #expect(PeopleRules.find(list, query).map(\.id) == PeopleRules.find(rows, query).map(\.id), "\(query)")
        }
        #expect(PeopleRules.find(list, "jose alv").map(\.id) == ["a"])
    }

    // MARK: - the digest's minute

    @Test func theDigestClockIsTheMinute() {
        let at = Date(timeIntervalSince1970: 1_700_000_059.9)
        #expect(DigestModel.minute(at) == Date(timeIntervalSince1970: 1_700_000_040))
        #expect(DigestModel.minute(Date(timeIntervalSince1970: 1_700_000_040)) == Date(timeIntervalSince1970: 1_700_000_040))
    }
}
