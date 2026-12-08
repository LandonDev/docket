import CoreGraphics
import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

// The desktop's cases (src/main/server/looks.test.ts, prototype/prototypeBoard.test.ts,
// stageModel.test.ts, placeModel.test.ts), in their words.

private func look(_ id: String, _ round: Int = 1, at: Int = 1, width: Int? = nil, height: Int? = nil) -> Look {
    Look(id: id, round: round, title: "Look \(id)", note: "n", picture: nil, thumb: nil, width: width, height: height, url: nil, branch: nil, at: at)
}

private func doc(_ looks: [Look], picks: [LookPick] = [], notes: [LookNote]? = nil, id: String = "s") -> ThreadLooks {
    ThreadLooks(sessionId: id, looks: looks, picks: picks, notes: notes)
}

private func pick(_ lookId: String, _ threadId: String = "t", at: Int = 1, rev: String? = nil) -> LookPick {
    LookPick(lookId: lookId, threadId: threadId, at: at, rev: rev)
}

private func note(_ id: String, _ lookId: String, point: LookPoint? = nil, size: String? = nil, theme: String? = nil, sentAt: Int? = nil) -> LookNote {
    LookNote(id: id, lookId: lookId, text: "\(id) text", point: point, size: size, theme: theme, at: 1, sentAt: sentAt)
}

private func task(_ kind: SessionMeta.Background.Task.Kind) -> SessionMeta.Background.Task {
    SessionMeta.Background.Task(id: kind.rawValue, label: kind.rawValue, kind: kind, startedAt: 1)
}

private func background(agents: [String] = [], tasks: [SessionMeta.Background.Task] = []) -> SessionMeta.Background {
    SessionMeta.Background(tasks: tasks, agents: agents, batch: nil, watchingSince: nil)
}

private func meta(_ id: String, project: String = "p1", type: ThreadType? = .prototype, parent: String? = nil, status: SessionStatus = .idle, background: SessionMeta.Background? = nil) -> SessionMeta {
    SessionMeta(id: id, parentId: parent, projectId: project, workspaceId: nil, threadType: type, planPath: nil, provider: .claude, model: "claude-fable-5-2", reasoning: .high, agentType: .implementer, title: id, cwd: "/repo", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, background: background, createdAt: 1, updatedAt: 1)
}

private let one = [look("a"), look("b"), look("c")]
private let two = one + [look("d", 2), look("e", 2)]

@Suite struct LookRoundsTests {
    @Test func `rounds read newest first, each in the order pinned`() {
        #expect(LookRules.roundsOf(two).map(\.round) == [2, 1])
        #expect(LookRules.roundsOf(two).map { $0.looks.map(\.id) } == [["d", "e"], ["a", "b", "c"]])
        #expect(LookRules.roundsOf([]).isEmpty)
        #expect(LookRules.newestRound(two) == 2)
        #expect(LookRules.newestRound([]) == 0)
    }

    @Test func `a look's letter is its place in its round: A, B, … Z, then AA`() {
        #expect(LookRules.lookLetter(0) == "A")
        #expect(LookRules.lookLetter(1) == "B")
        #expect(LookRules.lookLetter(25) == "Z")
        #expect(LookRules.lookLetter(26) == "AA")
        #expect(LookRules.lookLetter(27) == "AB")
        #expect(LookRules.letterOf(two, "e") == "B")
        #expect(LookRules.letterOf(two, "c") == "C")
        #expect(LookRules.letterOf(two, "gone") == "")
    }

    @Test func `a look pinned again while he confirmed builds nothing and says so; the picture he saw, or a host with no revisions, goes ahead`() {
        let again = Look(id: "b", round: 1, title: "Phone first", note: "n", picture: nil, thumb: nil, width: nil, height: nil, url: nil, branch: nil, rev: "r2", at: 2)
        #expect(LookRules.changed(seen: "r1", again) == "\u{201C}Phone first\u{201D} was pinned again since you saw it. Look at it again, then pick it.")
        #expect(LookRules.changed(seen: "r2", again) == nil)
        let older = Look(id: "b", round: 1, title: "Phone first", note: "n", picture: nil, thumb: nil, width: nil, height: nil, url: nil, branch: nil, rev: nil, at: 2)
        #expect(LookRules.changed(seen: nil, older) == nil)
    }

    @Test func `his pick of a look, and what its one button does`() {
        let picked = doc(one, picks: [pick("b", "build-b")])
        #expect(LookRules.pickOf(picked, one[1]) == pick("b", "build-b"))
        #expect(LookRules.pickOf(picked, one[0]) == nil)
        // A pick is of one picture: the look pinned again is not picked, and the newest pick of a picture wins.
        let first = Look(id: "b", round: 1, title: "Look b", note: "n", picture: nil, thumb: nil, width: nil, height: nil, url: nil, branch: nil, rev: "r1", at: 1)
        let again = Look(id: "b", round: 1, title: "Look b", note: "n", picture: nil, thumb: nil, width: nil, height: nil, url: nil, branch: nil, rev: "r2", at: 2)
        let both = doc([first], picks: [pick("b", "old", rev: "r1"), pick("b", "archived-then-again", at: 3, rev: "r1")])
        #expect(LookRules.pickOf(both, first)?.threadId == "archived-then-again")
        #expect(LookRules.pickOf(both, again) == nil)
        #expect(LookRules.press(both, again, standing: { _ in true }) == .build)
        #expect(LookRules.press(picked, one[0], standing: { _ in true }) == .build)
        #expect(LookRules.press(picked, one[1], standing: { _ in true }) == .open(threadId: "build-b"))
        // The build archived or deleted since: Build this again, never a link to a thread that is gone.
        #expect(LookRules.press(picked, one[1], standing: { $0 != "build-b" }) == .build)
        #expect(LookRules.Press.build.title == "Build this")
        #expect(LookRules.Press.open(threadId: "t").title == "Open build")
        #expect(LookRules.buildQuestion(Look(id: "x", round: 1, title: "Two modes", note: "", picture: nil, thumb: nil, width: nil, height: nil, url: nil, branch: nil, at: 1)) == "Build \u{201C}Two modes\u{201D}?")
    }
}

@Suite struct LookStateTests {
    @Test func `a thread works while queued, starting or running; watching counts before a look and while a subagent or a non-shell task is out`() {
        for status in [SessionStatus.queued, .starting, .running] {
            #expect(LookRules.looksAtWork(LooksThread(status: status), pinned: 3))
        }
        for status in [SessionStatus.idle, .waiting, .error, .stopped, .paused, .done] {
            #expect(!LookRules.looksAtWork(LooksThread(status: status), pinned: 3))
        }
        #expect(LookRules.looksAtWork(LooksThread(status: .watching, background: background(tasks: [task(.shell)])), pinned: 0))
        #expect(!LookRules.looksAtWork(LooksThread(status: .watching, background: background(tasks: [task(.shell)])), pinned: 1))
        #expect(!LookRules.looksAtWork(LooksThread(status: .watching), pinned: 1))
        #expect(LookRules.looksAtWork(LooksThread(status: .watching, background: background(agents: ["s1"])), pinned: 1))
        for kind in [SessionMeta.Background.Task.Kind.monitor, .workflow, .cron] {
            #expect(LookRules.looksAtWork(LooksThread(status: .watching, background: background(tasks: [task(.shell), task(kind)])), pinned: 1))
        }
    }

    @Test func `showing is the newest round's count once the thread stopped and he picked none of it`() {
        #expect(LookRules.showingCount(LooksThread(status: .idle), doc([])) == 0)
        #expect(LookRules.showingCount(LooksThread(status: .running), doc(one)) == 0)
        #expect(LookRules.showingCount(LooksThread(status: .idle), doc(one)) == 3)
        #expect(LookRules.showingCount(LooksThread(status: .idle), doc(two)) == 2)
        #expect(LookRules.showingCount(LooksThread(status: .idle), doc(one, picks: [pick("a")])) == 0)
        // A pick in an earlier round: the newest is still shown.
        #expect(LookRules.showingCount(LooksThread(status: .idle), doc(two, picks: [pick("a")])) == 2)
        #expect(LookRules.showingWords(4) == "Showing you 4 looks")
        #expect(LookRules.showingWords(1) == "Showing you 1 look")
    }

    @Test func `a root prototype watching no more than shell tasks reads as settled where its looks are not held`() {
        #expect(LookRules.watchesPreview(meta("p", status: .watching)))
        #expect(LookRules.watchesPreview(meta("p", status: .watching, background: background(tasks: [task(.shell)]))))
        #expect(!LookRules.watchesPreview(meta("p", status: .watching, background: background(agents: ["x"]))))
        #expect(!LookRules.watchesPreview(meta("p", parent: "root", status: .watching)))
        #expect(!LookRules.watchesPreview(meta("c", type: .chat, status: .watching)))
        #expect(!LookRules.watchesPreview(meta("i", status: .idle)))
    }
}

@Suite struct LookStateLineTests {
    @Test func `says nothing before the first look`() {
        #expect(LookRules.stateLine(LooksThread(status: .running), doc([])) == nil)
    }

    @Test func `counts the looks while the thread still builds the round, naming the round past the first`() {
        #expect(LookRules.stateLine(LooksThread(status: .running), doc(Array(one.prefix(1)))) == "1 look so far")
        #expect(LookRules.stateLine(LooksThread(status: .running), doc(one)) == "3 looks so far")
        #expect(LookRules.stateLine(LooksThread(status: .starting), doc(two)) == "Round 2, 2 looks so far")
    }

    @Test func `reads "Showing you N looks" once the thread has stopped: the newest round alone`() {
        #expect(LookRules.stateLine(LooksThread(status: .idle), doc(one)) == "Showing you 3 looks")
        #expect(LookRules.stateLine(LooksThread(status: .idle), doc(two)) == "Showing you 2 looks")
        #expect(LookRules.stateLine(LooksThread(status: .waiting), doc(Array(one.prefix(1)))) == "Showing you 1 look")
    }

    @Test func `names the picked look once he has picked from the newest round, and shows again when a new round follows a pick`() {
        #expect(LookRules.stateLine(LooksThread(status: .idle), doc(one, picks: [pick("b")])) == "Picked B")
        #expect(LookRules.stateLine(LooksThread(status: .idle), doc(one, picks: [pick("c", "t2", at: 2), pick("a", "t1")])) == "Picked A and C")
        #expect(LookRules.stateLine(LooksThread(status: .idle), doc(two, picks: [pick("b")])) == "Showing you 2 looks")
        #expect(LookRules.stateLine(LooksThread(status: .watching, background: background()), doc(one)) == "Showing you 3 looks")
        #expect(LookRules.stateLine(LooksThread(status: .watching, background: background(agents: ["s1"])), doc(one)) == "3 looks so far")
    }

    @Test func `a round: its count, and the letters he picked from it; the newest says only its count`() {
        #expect(LookRules.roundFacts(doc(two), round: 1) == "3 looks")
        #expect(LookRules.roundFacts(doc([look("a")]), round: 1) == "1 look")
        #expect(LookRules.roundFacts(doc(two, picks: [pick("b")]), round: 1) == "3 looks, picked B")
        let picks = [pick("c", "t"), pick("a", "u", at: 2), pick("b", "v", at: 3)]
        #expect(LookRules.roundFacts(doc(two, picks: picks), round: 1) == "3 looks, picked A, B and C")
        #expect(LookRules.roundFacts(doc(two, picks: picks), round: 2) == "2 looks")
        #expect(LookRules.roundFacts(doc(two, picks: [pick("d")]), round: 2) == "2 looks, picked A")
        #expect(LookRules.roundFacts(doc(two, picks: [pick("d")]), round: 2, newest: true) == "2 looks")
        #expect(LookRules.roundTitle(1) == "Round 1")
    }
}

@Suite struct LookNotesTests {
    @Test func `his notes: on one look, and the unsent ones`() {
        let held = doc(one, notes: [note("n1", "a"), note("n2", "b", sentAt: 5), note("n3", "a")])
        #expect(LookRules.notesOn(held, "a").map(\.id) == ["n1", "n3"])
        #expect(LookRules.unsentNotes(held).map(\.id) == ["n1", "n3"])
        #expect(LookRules.notesOf(doc(one)).isEmpty)
        #expect(LookRules.notesOf(nil).isEmpty)
    }

    @Test func `where a note points, in words`() {
        #expect(LookRules.pointWords(note("n", "a")) == "")
        #expect(LookRules.pointWords(note("n", "a", point: LookPoint(x: 0.25, y: 0.5, what: nil))) == "at 25% across, 50% down")
        #expect(LookRules.pointWords(note("n", "a", point: LookPoint(x: 0.1, y: 0.904, what: nil), size: "Phone", theme: "Dark")) == "at 10% across, 90% down of Phone, Dark")
        #expect(LookRules.pointWords(note("n", "a", point: LookPoint(x: 0.5, y: 0.5, what: "the button \"Save\""), size: "Desktop")) == "at the button \"Save\" (50% across, 50% down of Desktop)")
    }

    @Test func `names Send by its count`() {
        #expect(LookRules.sendNotesWords(1) == "Send note")
        #expect(LookRules.sendNotesWords(3) == "Send 3 notes")
    }
}

@Suite struct LookCaptionTests {
    @Test func `the detail follows the title until it needs the space beneath the action`() {
        #expect(LookRules.inlineCaptionDetailTop(titleBottom: 18, actionBottom: 32, detailWidth: 200, actionLeading: 250, gap: 2) == 20)
        #expect(LookRules.inlineCaptionDetailTop(titleBottom: 18, actionBottom: 32, detailWidth: 300, actionLeading: 250, gap: 2) == 34)
        #expect(LookRules.inlineCaptionDetailTop(titleBottom: 36, actionBottom: 32, detailWidth: 300, actionLeading: 250, gap: 2) == 38)
    }

    @Test func `phone notes open large at accessibility sizes`() {
        let standard = LookRules.notesSheetKind(isAccessibilitySize: false)
        let accessible = LookRules.notesSheetKind(isAccessibilitySize: true)
        #expect(SheetRules.shape(standard, in: .phone).detents == [.medium, .large])
        #expect(SheetRules.shape(accessible, in: .phone).detents == [.large])
    }
}

@Suite struct LookWidthTests {
    @Test func `one column on a phone; columns of at least 320 pt from the width`() {
        #expect(LookRules.gridColumns(width: 390, spacing: 16) == 1)
        #expect(LookRules.gridColumns(width: 655, spacing: 16) == 1)
        #expect(LookRules.gridColumns(width: 656, spacing: 16) == 2)
        #expect(LookRules.gridColumns(width: 1_024, spacing: 16) == 3)
        #expect(LookRules.gridColumns(width: 0, spacing: 16) == 1)
    }

    @Test func `compare is offered where two frames of 320 pt fit, up to four, never more than the round holds`() {
        #expect(LookRules.compareCount(width: 402, spacing: 16, looks: 4) == 0)
        #expect(LookRules.compareCount(width: 874, spacing: 16, looks: 4) == 2)
        #expect(LookRules.compareCount(width: 1_366, spacing: 16, looks: 4) == 4)
        #expect(LookRules.compareCount(width: 1_366, spacing: 16, looks: 3) == 3)
        #expect(LookRules.compareCount(width: 1_366, spacing: 16, looks: 1) == 0)
        #expect(LookRules.compareCount(width: 1_800, spacing: 16, looks: 12) == 4)
    }

    @Test func `compare opens on the look he came from and the ones after it, wrapping`() {
        #expect(LookRules.compareStart(round: one, from: "b", count: 2).map(\.id) == ["b", "c"])
        #expect(LookRules.compareStart(round: one, from: "c", count: 2).map(\.id) == ["c", "a"])
        #expect(LookRules.compareStart(round: one, from: "a", count: 4).map(\.id) == ["a", "b", "c"])
        #expect(LookRules.compareStart(round: one, from: "gone", count: 2).map(\.id) == ["a", "b"])
    }

    @Test func `a frame takes the picture's shape before it arrives`() {
        #expect(LookRules.frameHeight(look("a", width: 1280, height: 800), width: 320) == 200)
        #expect(LookRules.frameHeight(look("a"), width: 320) == nil)
        #expect(LookRules.aspect(look("a", width: 390, height: 844)) == CGFloat(390) / 844)
        #expect(LookRules.aspect(look("a")) == 1.6)
    }
    @Test func `multi-column previews cap tall pictures while a single column keeps their shape`() {
        let portrait = look("a", width: 390, height: 844)
        let wide = look("b", width: 800, height: 400)
        #expect(LookRules.previewAspect(portrait, inGrid: true) == 1.6)
        #expect(LookRules.previewAspect(portrait, inGrid: false) == CGFloat(390) / 844)
        #expect(LookRules.previewAspect(wide, inGrid: true) == 2)
        #expect(LookRules.previewAspect(look("c"), inGrid: true) == 1.6)
    }

    @Test func `the stage fits the selected picture to the room it has`() {
        #expect(LookRules.fittedHeight(look("a", width: 1280, height: 800), width: 320, limit: 600) == 200)
        #expect(LookRules.fittedHeight(look("b", width: 390, height: 844), width: 320, limit: 600) == 600)
        #expect(LookRules.fittedHeight(look("c"), width: 320, limit: 600) == 200)
        #expect(LookRules.fittedHeight(look("a"), width: 320, limit: -1) == 0)
    }
}

@Suite struct LookPictureTests {
    @Test func `the small copy first, the picture itself in its place, never the other way round`() {
        let none: (String) -> Bool = { _ in false }
        #expect(LookRules.pictureStep(thumb: "s", picture: "p", full: false, held: none) == .init(show: nil, read: "s"))
        #expect(LookRules.pictureStep(thumb: "s", picture: "p", full: true, held: none) == .init(show: nil, read: "s"))
        #expect(LookRules.pictureStep(thumb: "s", picture: "p", full: true, held: { $0 == "s" }) == .init(show: "s", read: "p"))
        #expect(LookRules.pictureStep(thumb: "s", picture: "p", full: false, held: { $0 == "s" }) == .init(show: "s", read: nil))
        // The picture itself held: it shows, the small one is never asked for after it.
        #expect(LookRules.pictureStep(thumb: "s", picture: "p", full: true, held: { $0 == "p" }) == .init(show: "p", read: nil))
        #expect(LookRules.pictureStep(thumb: "s", picture: "p", full: true, held: { _ in true }) == .init(show: "p", read: nil))
        // A thumbnail-only caller still wants the small copy.
        #expect(LookRules.pictureStep(thumb: "s", picture: "p", full: false, held: { $0 == "p" }) == .init(show: nil, read: "s"))
        // No small copy: the picture is both.
        #expect(LookRules.pictureStep(thumb: nil, picture: "p", full: false, held: none) == .init(show: nil, read: "p"))
        #expect(LookRules.pictureStep(thumb: nil, picture: nil, full: true, held: none) == .init(show: nil, read: nil))
    }

    @Test func `a data URL's bytes`() {
        #expect(LookRules.dataURLBytes("data:image/png;base64,AAEC") == Data([0, 1, 2]))
        #expect(LookRules.dataURLBytes("data:text/plain,hi%20there") == Data("hi there".utf8))
        #expect(LookRules.dataURLBytes("/tmp/a.png") == nil)
        #expect(LookRules.dataURLBytes("data:image/png;base64") == nil)
    }
}

@Suite struct LookPlaceTests {
    private func proto(_ id: String, project: String = "p1", type: ThreadType = .prototype, parent: String? = nil, status: SessionStatus = .idle) -> SessionMeta {
        meta(id, project: project, type: type, parent: parent, status: status)
    }

    private let docs: [String: ThreadLooks] = [
        "old": ThreadLooks(sessionId: "old", looks: [look("a", 1, at: 10), look("b", 1, at: 20)], picks: [pick("b", "build-b", at: 30)], notes: nil),
        "new": ThreadLooks(sessionId: "new", looks: [look("c", 1, at: 15), look("d", 2, at: 50), look("e", 2, at: 40)], picks: [], notes: nil),
        "none": ThreadLooks(sessionId: "none", looks: [], picks: [], notes: nil),
    ]

    private func docOf(_ meta: SessionMeta) -> ThreadLooks? {
        docs[meta.id] ?? docs[String(meta.id.prefix { $0 != "-" })]
    }

    @Test func `lists only root prototype threads of the given projects that have looks, the one with the newest look first`() {
        let threads = [proto("old"), proto("new", project: "p2"), proto("none"), proto("old-chat", type: .chat), proto("old-sub", parent: "root"), proto("old-elsewhere", project: "p9"), proto("unread")]
        let rows = LookRules.placeRows(threads, docOf: docOf, projectIds: ["p1", "p2"])
        #expect(rows.map(\.id) == ["new", "old"])
        #expect(rows.map(\.at) == [50, 20])
    }

    @Test func `says each row's state, its rounds and its newest round's looks`() {
        let rows = LookRules.placeRows([proto("old"), proto("new", status: .running)], docOf: docOf, projectIds: ["p1"])
        #expect(rows[0].line == "Round 2, 2 looks so far")
        #expect(rows[0].rounds == 2)
        #expect(rows[0].newest.map(\.id) == ["d", "e"])
        #expect(rows[1].line == "Picked B")
        #expect(rows[1].rounds == 1)
    }

    @Test func `two rows whose newest looks are at once keep one order`() {
        let same = ["x": doc([look("a", 1, at: 5)], id: "x"), "y": doc([look("b", 1, at: 5)], id: "y")]
        #expect(LookRules.placeRows([proto("y"), proto("x")], docOf: { same[$0.id] }, projectIds: ["p1"]).map(\.id) == ["x", "y"])
    }

    @Test func `names the rounds only past the first, and counts the looks`() {
        #expect(LookRules.roundsWords(1) == "")
        #expect(LookRules.roundsWords(0) == "")
        #expect(LookRules.roundsWords(3) == "3 rounds")
        #expect(LookRules.looksIn(docs["new"]!) == 3)
        #expect(LookRules.looksIn(docs["none"]!) == 0)
    }
}
