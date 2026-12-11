import Foundation
import Observation
import Synchronization
import Testing
import TempCodeContract
@testable import TempCodeClient

/// True when a reader that ran `read` was told of a change `change` made.
@MainActor
private func hears(_ read: () -> Void, when change: () -> Void) -> Bool {
    let told = Mutex(false)
    withObservationTracking(read) { told.withLock { $0 = true } }
    change()
    return told.withLock { $0 }
}

/// The draft as a text view reads it (ComposerTextView.swift): the view keeps its own words, so it hears of a
/// named write and of nothing a key does.
@MainActor
@Suite struct ComposerFieldDraftTests {
    @Test func `a key from the text view moves no revision and tells no reader of it`() {
        let draft = ComposerDraft()
        #expect(draft.revision == 0)
        #expect(!hears({ _ = draft.revision }, when: { draft.typeFromField("h") }))
        #expect(!hears({ _ = draft.revision }, when: { draft.typeFromField("hello\nthere") }))
        #expect(!hears({ _ = draft.revision }, when: { draft.typeFromField("") }))
        #expect(draft.revision == 0)
        // The system's field's echo is no named write either.
        draft.type("typed in the old field")
        #expect(draft.revision == 0)
    }

    @Test func `every named write moves the revision once, and its reader hears it`() {
        let draft = ComposerDraft()
        #expect(hears({ _ = draft.revision }, when: { draft.seed("a proof's draft") }))
        #expect(draft.revision == 1)
        #expect(hears({ _ = draft.revision }, when: { draft.clear() }))
        #expect(draft.revision == 2)
        #expect(hears({ _ = draft.revision }, when: { draft.restore("given back") }))
        #expect(draft.revision == 3 && draft.text == "given back")
        draft.typeFromField("given back @al")
        #expect(draft.revision == 3)
        #expect(hears({ _ = draft.revision }, when: { draft.takeMention() }))
        #expect(draft.revision == 4 && draft.text == "given back ")
        // A clear of an empty box is still a named write: the view is asked to match, and finds it does.
        draft.clear()
        draft.clear()
        #expect(draft.revision == 6 && draft.text.isEmpty)
    }

    @Test func `the text view's echo is stored as given and is a person's edit`() {
        let draft = ComposerDraft()
        var edits = 0
        draft.onEdit = { edits += 1 }
        draft.typeFromField("\n a \u{3000}")
        #expect(draft.text == "\n a \u{3000}", "stored as the view gave it")
        #expect(draft.trimmed == "a")
        #expect(edits == 1)
        draft.typeFromField("\n a \u{3000}")
        #expect(edits == 2, "the view tells only of a change, so each call is one")
        draft.clear()
        #expect(edits == 2, "a named write is no edit")
    }

    @Test func `outside the field a key from the text view tells only a flag that flipped`() {
        let draft = ComposerDraft()
        #expect(hears({ _ = draft.hasContent }, when: { draft.typeFromField("h") }), "empty to filled")
        #expect(!hears({ _ = draft.hasContent }, when: { draft.typeFromField("he") }))
        #expect(!hears({ _ = draft.mention }, when: { draft.typeFromField("hello") }))
        #expect(hears({ _ = draft.mention }, when: { draft.typeFromField("hello @") }), "the mention list opens")
        #expect(draft.mention == "")
        #expect(hears({ _ = draft.mention }, when: { draft.typeFromField("hello @al") }))
        #expect(draft.mention == "al")
        #expect(!hears({ _ = draft.hasContent }, when: { draft.typeFromField("hello @ali") }))
        #expect(hears({ _ = draft.hasContent }, when: { draft.typeFromField(" \n") }), "filled to white space alone")
        #expect(!draft.hasContent && draft.mention == nil)
    }
}

@Suite struct ComposerFieldHeightTests {
    @Test func `the field tells its height only when it moved by more than half a point`() {
        #expect(ComposerHeight.reportSlack == 0.5)
        #expect(!ComposerHeight.moved(from: 22, to: 22))
        #expect(!ComposerHeight.moved(from: 22, to: 22.4))
        #expect(!ComposerHeight.moved(from: 22, to: 21.5), "half a point exactly is no move")
        #expect(ComposerHeight.moved(from: 22, to: 44), "a wrapped line")
        #expect(ComposerHeight.moved(from: 44, to: 22), "a line taken back")
        #expect(ComposerHeight.moved(from: 0, to: 22), "the first measure")
        #expect(ComposerHeight.moved(from: 22, to: 22.6))
    }

    @Test func `the field is its lines tall, never under one and never past the cap`() {
        let line = ComposerHeight.line
        let cap = ComposerHeight.maxLines
        #expect(ComposerHeight.fieldHeight(lines: 1, maxLines: cap, line: line) == line)
        #expect(ComposerHeight.fieldHeight(lines: 0, maxLines: cap, line: line) == line, "an empty field is one line")
        #expect(ComposerHeight.fieldHeight(lines: 3, maxLines: cap, line: line) == 3 * line)
        #expect(ComposerHeight.fieldHeight(lines: cap, maxLines: cap, line: line) == Double(cap) * line)
        #expect(ComposerHeight.fieldHeight(lines: cap + 1, maxLines: cap, line: line) == Double(cap) * line, "past the cap it scrolls")
        #expect(ComposerHeight.fieldHeight(lines: 400, maxLines: cap, line: line) == Double(cap) * line)
        // The field at its cap and the box's padding are the box at its tallest.
        #expect(ComposerHeight.fieldHeight(lines: cap, maxLines: cap, line: line) + 2 * (ComposerHeight.edge + ComposerHeight.ring) + 2 * ComposerHeight.fieldPad <= ComposerHeight.maxHeight)
        // At the accessibility sizes the cap is two lines.
        #expect(ComposerHeight.fieldHeight(lines: 5, maxLines: ComposerHeight.maxLines(accessibilityText: true), line: 40) == 80)
    }

    @Test func `an insert eases the height when it is a paste of lines, read from the insert alone`() {
        #expect(!ComposerHeight.eases(inserted: "a"))
        #expect(!ComposerHeight.eases(inserted: "\n"), "Return is a key")
        #expect(!ComposerHeight.eases(inserted: ""), "a delete")
        #expect(!ComposerHeight.eases(inserted: "a long paste on one line"))
        #expect(!ComposerHeight.eases(inserted: "é"), "one key of more than one byte")
        #expect(!ComposerHeight.eases(inserted: "日"))
        #expect(ComposerHeight.eases(inserted: "line one\nline two"))
        #expect(ComposerHeight.eases(inserted: "a\n"))
    }
}

/// The button's facts joined with the draft's one flag (`ComposerSend`): the same answers the bar gave when it
/// read the draft itself.
@Suite struct ComposerSendTests {
    @Test func `the button's answers are the rules', with a chip counted as words`() {
        for status: SessionStatus? in [nil, .idle, .running, .waiting, .watching, .paused, .done] {
            for sending in [false, true] {
                for chips in [false, true] {
                    for photos in [false, true] {
                        for words in [false, true] {
                            for holding in [false, true] {
                                let send = ComposerSend(status: status, sending: sending, hasChips: chips, hasPhotos: photos)
                                let text = words || chips
                                let intent = ComposerRules.intent(status: status, sending: sending, hasText: text, hasPhotos: photos, holding: holding)
                                #expect(send.intent(words: words, holding: holding) == intent)
                                #expect(send.offersQueue(words: words) == ComposerRules.offersQueue(status: status, sending: sending, hasText: text, hasPhotos: photos))
                                #expect(send.enabled(words: words, holding: holding) == ComposerRules.enabled(intent, hasText: text, hasPhotos: photos, photosSettled: true, inFlight: false))
                                #expect(send.unsent(words: words) == (text || photos))
                            }
                        }
                    }
                }
            }
        }
    }

    @Test func `the first key turns Send on, and nothing else of the facts moved`() {
        let idle = ComposerSend(status: .idle, sending: false)
        #expect(idle.intent(words: false) == .send && !idle.enabled(words: false))
        #expect(idle.intent(words: true) == .send && idle.enabled(words: true))
        let running = ComposerSend(status: .running, sending: false)
        #expect(running.intent(words: false) == .pause && running.enabled(words: false))
        #expect(running.intent(words: true) == .steer && running.offersQueue(words: true))
        #expect(running.intent(words: true, holding: true) == .queue)
    }

    @Test func `nothing acts while blocked, while an action is out, or while a photo is still going up`() {
        #expect(!ComposerSend(status: .idle, sending: false, blocked: true).enabled(words: true))
        #expect(!ComposerSend(status: .running, sending: false, blocked: true).enabled(words: false), "not even Pause")
        #expect(!ComposerSend(status: .idle, sending: false, inFlight: true).enabled(words: true))
        #expect(!ComposerSend(status: .idle, sending: false, hasPhotos: true, photosSettled: false).enabled(words: true))
        #expect(ComposerSend(status: .idle, sending: false, hasPhotos: true, photosSettled: true).enabled(words: false), "a photo alone sends")
    }

    @Test func `a hardware Return sends or steers and never pauses`() {
        #expect(ComposerSend(status: .idle, sending: false).returnSends(words: true))
        #expect(!ComposerSend(status: .idle, sending: false).returnSends(words: false), "an empty box sends nothing")
        #expect(ComposerSend(status: .running, sending: false).returnSends(words: true), "it steers")
        #expect(!ComposerSend(status: .running, sending: false).returnSends(words: false), "Pause is the button's alone")
        #expect(ComposerSend(status: .running, sending: false, hasChips: true).returnSends(words: false), "a chip is words")
        #expect(!ComposerSend(status: .idle, sending: false, blocked: true).returnSends(words: true))
    }

    @Test func `the facts compare equal until one of them moves`() {
        let facts = ComposerSend(status: .running, sending: false, hasChips: true)
        #expect(facts == ComposerSend(status: .running, sending: false, hasChips: true))
        #expect(facts != ComposerSend(status: .running, sending: false, hasChips: true, inFlight: true))
        #expect(facts != ComposerSend(status: .idle, sending: false, hasChips: true))
    }
}

/// The text view's scroll past its cap (ComposerTextView.swift): the caret's line kept in sight after an edit, the
/// last line reachable, and only a sideways drag held from a back swipe.
@Suite struct ComposerFieldScrollTests {
    @Test func `a field scrolls only past its own cap`() {
        #expect(!ComposerHeight.scrolls(lines: 6, maxLines: 6))
        #expect(ComposerHeight.scrolls(lines: 7, maxLines: 6))
        #expect(ComposerHeight.scrolls(lines: 3, maxLines: ComposerHeight.maxLines(accessibilityText: true)))
        #expect(ComposerHeight.maxLines == 6)
    }

    @Test func `a caret below the viewport brings its line up with the margin under it`() {
        // Six 22 pt lines in sight, the caret on the ninth.
        let offset = ComposerHeight.caretOffset(caretTop: 176, caretBottom: 198, offset: 0, viewport: 132, content: 198, margin: 5.5)
        #expect(offset == 66, "never past the content's end")
        #expect(ComposerHeight.caretOffset(caretTop: 154, caretBottom: 176, offset: 0, viewport: 132, content: 220, margin: 5.5) == 49.5)
    }

    @Test func `a caret above the viewport brings its line down`() {
        #expect(ComposerHeight.caretOffset(caretTop: 22, caretBottom: 44, offset: 88, viewport: 132, content: 220, margin: 5.5) == 16.5)
        #expect(ComposerHeight.caretOffset(caretTop: 0, caretBottom: 22, offset: 88, viewport: 132, content: 220, margin: 5.5) == 0)
    }

    @Test func `a caret in sight leaves the scroll where the person put it`() {
        #expect(ComposerHeight.caretOffset(caretTop: 66, caretBottom: 88, offset: 22, viewport: 132, content: 220, margin: 5.5) == nil)
    }

    @Test func `the end shows the last line, the empty one after a line break included`() {
        #expect(ComposerHeight.endOffset(offset: 0, viewport: 132, content: 220) == 88)
        #expect(ComposerHeight.endOffset(offset: 88, viewport: 132, content: 220) == nil)
        #expect(ComposerHeight.endOffset(offset: 0, viewport: 132, content: 100) == nil, "content shorter than the view never scrolls")
    }

    @Test func `only a drag mostly across holds the back swipe`() {
        #expect(ComposerHeight.sideways(dx: 300, dy: 20))
        #expect(!ComposerHeight.sideways(dx: 10, dy: -400))
        #expect(!ComposerHeight.sideways(dx: 0, dy: 0))
    }
}
