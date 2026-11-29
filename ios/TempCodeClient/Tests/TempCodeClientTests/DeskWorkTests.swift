import Foundation
import Testing
@testable import TempCodeClient

/// Work's layouts in the desk (docs/IOS-DESIGN.md "iPad"): the reader's companion column, the paper's cap while a
/// kind stands its own column, More without Comments while they stand, and a picture's zoom on its own viewport.
@Suite struct DeskWorkTests {
    private let hairline: CGFloat = 0.5

    // MARK: - the companion

    @Test func `beside a list on the 13-inch on its side the companion stands in 320 pt`() throws {
        let place = try #require(ReaderCompanionRule.place(width: 1056, hairline: hairline, frame: .desk, has: true, wanted: true))
        #expect(place == ReaderCompanionRule.Place(thing: 735.5, with: 320, stands: true))
    }

    @Test func `shut by the panel toggle the column keeps its place and does not stand`() throws {
        let place = try #require(ReaderCompanionRule.place(width: 1056, hairline: hairline, frame: .desk, has: true, wanted: false))
        #expect(!place.stands)
        #expect(place.with == Desk.panel)
    }

    @Test func `a file with nothing to go with it, a narrow reader and every frame but the desk get no column`() {
        #expect(ReaderCompanionRule.place(width: 1056, hairline: hairline, frame: .desk, has: false, wanted: true) == nil)
        // Upright beside its list: 712 pt.
        #expect(ReaderCompanionRule.place(width: 712, hairline: hairline, frame: .desk, has: true, wanted: true) == nil)
        #expect(ReaderCompanionRule.place(width: 899, hairline: hairline, frame: .desk, has: true, wanted: true) == nil)
        #expect(ReaderCompanionRule.place(width: 900, hairline: hairline, frame: .desk, has: true, wanted: true) != nil)
        // The open Duo, a small iPad window, the phone.
        #expect(ReaderCompanionRule.place(width: 951, hairline: hairline, frame: .split, has: true, wanted: true) == nil)
        #expect(ReaderCompanionRule.place(width: 1056, hairline: hairline, frame: .stack, has: true, wanted: true) == nil)
    }

    @Test func `a kind's own column stands only once the page has lifted its cap`() {
        let place = ReaderCompanionRule.place(width: 1056, hairline: hairline, frame: .desk, has: true, wanted: true)
        // The first frame, still under the 640 pt cap: no column squeezed into it.
        #expect(!ReaderCompanionRule.standsIn(place, own: 640, reader: 1056))
        #expect(ReaderCompanionRule.standsIn(place, own: 1056, reader: 1056))
        #expect(!ReaderCompanionRule.standsIn(nil, own: 1056, reader: 1056))
        var shut = place
        shut?.stands = false
        #expect(!ReaderCompanionRule.standsIn(shut, own: 1056, reader: 1056))
    }

    @Test func `the paper keeps its measure unless a kind's own column stands`() {
        #expect(ReaderCompanionRule.pageCap(keepsMeasure: true, spreadStands: false, measure: 640) == 640)
        #expect(ReaderCompanionRule.pageCap(keepsMeasure: true, spreadStands: true, measure: 640) == nil)
        // The hosted editor fills its pane either way.
        #expect(ReaderCompanionRule.pageCap(keepsMeasure: false, spreadStands: false, measure: 640) == nil)
    }

    @Test func `More drops Comments only in the desk while the comments truly stand`() {
        let verbs: [ReaderVerb] = [.find, .comments, .review, .preview]
        var standing = ReaderCompanionRule.Claim<Int>()
        standing.offer(.comments, stands: true, ownsLayout: false, by: 1)
        #expect(ReaderCompanionRule.verbs(verbs, frame: .desk, claim: standing) == [.find, .review, .preview])
        // The same window shrunk to 999 pt: the claim may still say it stood, More has Comments again.
        #expect(ReaderCompanionRule.verbs(verbs, frame: .split, claim: standing) == verbs)
        #expect(ReaderCompanionRule.verbs(verbs, frame: .stack, claim: standing) == verbs)
        // Shut, withdrawn, or a deck's notes standing: Comments stays.
        var shut = standing
        shut.offer(.comments, stands: false, ownsLayout: false, by: 1)
        #expect(ReaderCompanionRule.verbs(verbs, frame: .desk, claim: shut) == verbs)
        var gone = standing
        gone.withdraw(by: 1)
        #expect(ReaderCompanionRule.verbs(verbs, frame: .desk, claim: gone) == verbs)
        var notes = ReaderCompanionRule.Claim<Int>()
        notes.offer(.notes, stands: true, ownsLayout: true, by: 2)
        #expect(ReaderCompanionRule.verbs(verbs, frame: .desk, claim: notes) == verbs)
    }

    @Test func `the reader is ready once its current viewer has drawn, never after a failure or a refusal`() {
        #expect(ReaderCompanionRule.paintReady(drawn: true, failed: false, refused: false))
        #expect(!ReaderCompanionRule.paintReady(drawn: false, failed: false, refused: false))
        // Drawn, then failed: the page shows the failure, not the paint.
        #expect(!ReaderCompanionRule.paintReady(drawn: true, failed: true, refused: false))
        #expect(!ReaderCompanionRule.paintReady(drawn: true, failed: false, refused: true))
    }

    @Test func `a paper kind beside a chat reads at the document measure in the desk alone`() {
        #expect(ReaderCompanionRule.paneCap(paper: true, frame: .desk) == 640)
        // A sheet, a deck, a picture take the pane.
        #expect(ReaderCompanionRule.paneCap(paper: false, frame: .desk) == nil)
        // The Duo and the phone: the pane as it was.
        #expect(ReaderCompanionRule.paneCap(paper: true, frame: .split) == nil)
        #expect(ReaderCompanionRule.paneCap(paper: true, frame: .stack) == nil)
    }

    @Test func `a PDF's viewer in the pane is the paper's measure and its margins, the paper itself at 640`() {
        #expect(ReaderCompanionRule.paneViewer(paper: true, margins: 16, frame: .desk) == 672)
        #expect(ReaderCompanionRule.paneViewer(paper: false, margins: 16, frame: .desk) == nil)
        #expect(ReaderCompanionRule.paneViewer(paper: true, margins: 16, frame: .split) == nil)
    }

    @Test func `with no column and no cap the file's column is the whole width from the leading edge`() {
        // Off the desk, and the desk with no room: the old direct path, exactly.
        let whole = ReaderCompanionRule.fileColumn(width: 393, thing: nil, cap: nil)
        #expect(whole.x == 0 && whole.width == 393)
        // The first frame under the page's cap: the cap here is the width already, so nothing moves.
        let under = ReaderCompanionRule.fileColumn(width: 640, thing: nil, cap: 640)
        #expect(under.x == 0 && under.width == 640)
        // The column standing beside a 1,056 pt reader: the paper's 640 centred in the viewer's 735.5.
        let beside = ReaderCompanionRule.fileColumn(width: 1056, thing: 735.5, cap: 640)
        #expect(beside.x == 47.75 && beside.width == 640)
        // A hosted editor keeps no cap: the viewer's whole width.
        let hosted = ReaderCompanionRule.fileColumn(width: 1056, thing: 735.5, cap: nil)
        #expect(hosted.x == 0 && hosted.width == 735.5)
    }

    @Test func `each companion names itself in its head`() {
        #expect(ReaderCompanionRule.Kind.comments.title == "Comments")
        #expect(ReaderCompanionRule.Kind.notes.title == "Notes")
        #expect(ReaderCompanionRule.Kind.frameNotes.title == "Comments")
        #expect(ReaderCompanionRule.Kind.meeting.title == "Transcript")
    }

    // MARK: - a picture's zoom

    @Test func `at rest the picture is its viewport's width, the screen's where the viewport is the screen`() {
        // The phone's whole screen: the same pixels as when the zoom read UIScreen.
        #expect(PictureZoom.width(viewport: 393, zoom: 1) == 393)
        #expect(PictureZoom.width(viewport: 393, zoom: 2.5) == 982.5)
        // Beside the list on the 13-inch: the reader's 1,056, not the screen's 1,376.
        #expect(PictureZoom.width(viewport: 1056, zoom: 1) == 1056)
    }

    @Test func `the zoom stays between one and four times the viewport`() {
        #expect(PictureZoom.clamp(0.3) == 1)
        #expect(PictureZoom.clamp(9) == 4)
        #expect(PictureZoom.clamp(.nan) == 1)
        #expect(PictureZoom.width(viewport: 400, zoom: 10) == 1600)
        #expect(PictureZoom.width(viewport: -5, zoom: 2) == 0)
    }

    @Test func `a second pinch goes on from the first`() {
        #expect(PictureZoom.zoom(from: 1, magnification: 2) == 2)
        #expect(PictureZoom.zoom(from: 2, magnification: 1.5) == 3)
        #expect(PictureZoom.zoom(from: 3, magnification: 2) == 4)
        #expect(PictureZoom.zoom(from: 2, magnification: 0.25) == 1)
    }

    @Test func `a pinch keeps the point under the fingers where it was`() {
        let viewport = CGSize(width: 400, height: 300)
        // From 1 to 2 about the viewport's centre: the centre's picture point (200, 150) is drawn at (400, 300).
        let content = CGSize(width: 800, height: 600)
        let offset = PictureZoom.offset(.zero, anchor: CGPoint(x: 200, y: 150), from: 1, to: 2, content: content, viewport: viewport)
        #expect(offset == CGPoint(x: 200, y: 150))
        // Already scrolled: the point under (100, 100) was (300, 250) at 2; at 3 it is (450, 375).
        let on = PictureZoom.offset(CGPoint(x: 200, y: 150), anchor: CGPoint(x: 100, y: 100), from: 2, to: 3, content: CGSize(width: 1200, height: 900), viewport: viewport)
        #expect(on == CGPoint(x: 350, y: 275))
    }

    @Test func `the scroll never runs past the picture`() {
        let viewport = CGSize(width: 400, height: 300)
        // A pinch about the corner pushes the offset out: it is held at the picture's end.
        let out = PictureZoom.offset(CGPoint(x: 400, y: 300), anchor: CGPoint(x: 400, y: 300), from: 2, to: 4, content: CGSize(width: 1600, height: 1200), viewport: viewport)
        #expect(out == CGPoint(x: 1200, y: 900))
        // Back to 1: nothing to scroll.
        let back = PictureZoom.offset(CGPoint(x: 600, y: 400), anchor: CGPoint(x: 10, y: 10), from: 3, to: 1, content: CGSize(width: 400, height: 300), viewport: viewport)
        #expect(back == .zero)
        // A picture shorter than its viewport never scrolls on that axis.
        #expect(PictureZoom.clamped(CGPoint(x: 50, y: 50), content: CGSize(width: 800, height: 200), viewport: viewport) == CGPoint(x: 50, y: 0))
    }
}

/// One Results model for a thread shown in the panel and the sheet at once (Desk/PanelResults.swift).
@Suite struct KeptModelsTests {
    private final class Model {
        let name: String
        init(_ name: String) { self.name = name }
    }

    @Test func `every ask for a thread gets the one model made for it`() {
        var kept = KeptModels<Model>(cap: 4)
        var made = 0
        let key = KeptModels<Model>.key(host: "box", thread: "t1")
        let first = kept.model(for: key) { made += 1; return Model("t1") }
        let again = kept.model(for: key) { made += 1; return Model("other") }
        #expect(first === again)
        #expect(made == 1)
    }

    @Test func `one thread id on two hosts is two threads`() {
        var kept = KeptModels<Model>(cap: 4)
        let box = kept.model(for: KeptModels<Model>.key(host: "box", thread: "t1")) { Model("box") }
        let mac = kept.model(for: KeptModels<Model>.key(host: "mac", thread: "t1")) { Model("mac") }
        #expect(box !== mac)
        #expect(KeptModels<Model>.key(host: "a", thread: "bc") != KeptModels<Model>.key(host: "ab", thread: "c"))
    }

    @Test func `the thread asked for longest ago goes first past the cap`() {
        var kept = KeptModels<Model>(cap: 2)
        let a = kept.model(for: "a") { Model("a") }
        _ = kept.model(for: "b") { Model("b") }
        // Asked again: "a" is now the newest, so "b" goes when "c" comes.
        #expect(kept.model(for: "a") { Model("a2") } === a)
        _ = kept.model(for: "c") { Model("c") }
        #expect(kept.count == 2)
        #expect(kept.model(for: "a") { Model("a3") } === a)
        #expect(kept.model(for: "b") { Model("b2") }.name == "b2")
        #expect(KeptModels<Model>(cap: 0).cap == 1)
    }
}

/// Who offers the reader page its companion (Desk/ReaderCompanion.swift `CompanionOffer`).
@Suite struct CompanionClaimTests {
    @Test func `the last view to offer holds the column, and only its own leaving clears it`() {
        var claim = ReaderCompanionRule.Claim<Int>()
        claim.offer(.notes, stands: true, ownsLayout: true, by: 1)
        #expect(claim.kind == .notes)
        #expect(claim.spreadStands)
        // A new kind seated before the old one left: the old one's leaving clears nothing of the new one's.
        claim.offer(.frameNotes, stands: true, ownsLayout: true, by: 2)
        claim.withdraw(by: 1)
        #expect(claim.kind == .frameNotes)
        claim.withdraw(by: 2)
        #expect(claim.kind == nil)
        #expect(!claim.stands)
        #expect(claim.owner == nil)
    }

    @Test func `comments beside a document never lift the paper's cap`() {
        var claim = ReaderCompanionRule.Claim<Int>()
        claim.offer(.comments, stands: true, ownsLayout: false, by: 1)
        #expect(claim.stands)
        #expect(!claim.spreadStands)
        // Shut by the panel toggle: still offered (the bar keeps its button), standing no more.
        claim.offer(.comments, stands: false, ownsLayout: false, by: 1)
        #expect(claim.kind == .comments)
        #expect(!claim.stands)
    }
}

/// One read of a thread's Results for the panel's offer and its list (Desk/PanelResults.swift), stamped by the
/// revision and the host link's generation.
@Suite struct ReadRevisionTests {
    private typealias Stamp = ReadRevision.Stamp

    @Test func `the first ask reads, a second for the same stamp joins it`() {
        var revision = ReadRevision()
        do { let got = revision.ask(Stamp(rev: 3, link: 1)); #expect(got) }
        do { let got = revision.ask(Stamp(rev: 3, link: 1)); #expect(!got) }
        do { let got = revision.landed(ok: true); #expect(!got) }
        #expect(revision.applied == Stamp(rev: 3, link: 1))
        do { let got = revision.ask(Stamp(rev: 3, link: 1)); #expect(!got) }
    }

    @Test func `a push while a read is out queues exactly one more`() {
        var revision = ReadRevision()
        do { let got = revision.ask(1); #expect(got) }
        do { let got = revision.ask(2); #expect(!got) }
        do { let got = revision.ask(3); #expect(!got) }
        do { let got = revision.landed(ok: true); #expect(got) }
        #expect(revision.reading == Stamp(rev: 3))
        do { let got = revision.landed(ok: true); #expect(!got) }
        #expect(revision.applied == Stamp(rev: 3))
    }

    @Test func `the link coming up while an offline read fails reads again at the same revision`() {
        // The review's case: the read of revision 0 went out before the link was up and fails; the link comes up
        // (generation 1) while it is out. The failed read queues the new generation's read.
        var revision = ReadRevision()
        do { let got = revision.ask(Stamp(rev: 0, link: 0)); #expect(got) }
        do { let got = revision.ask(Stamp(rev: 0, link: 1)); #expect(!got) }
        do { let got = revision.landed(ok: false); #expect(got) }
        #expect(revision.reading == Stamp(rev: 0, link: 1))
        do { let got = revision.landed(ok: true); #expect(!got) }
        #expect(revision.applied == Stamp(rev: 0, link: 1))
    }

    @Test func `a failure with nothing newer asked stops, and the next ask reads again`() {
        var revision = ReadRevision()
        do { let got = revision.ask(5); #expect(got) }
        do { let got = revision.landed(ok: false); #expect(!got) }
        #expect(revision.applied == nil)
        #expect(revision.reading == nil)
        do { let got = revision.ask(5); #expect(got) }
    }

    @Test func `an older stamp never undoes a newer one, and a new generation outranks any revision`() {
        var revision = ReadRevision()
        do { let got = revision.ask(4); #expect(got) }
        do { let got = revision.landed(ok: true); #expect(!got) }
        do { let got = revision.ask(2); #expect(!got) }
        #expect(revision.requested == Stamp(rev: 4))
        #expect(Stamp(rev: 0, link: 2) > Stamp(rev: 9, link: 1))
    }
}

/// Only a key's latest ask lands, and nothing is kept for a key with nothing in flight (FilesHost).
@Suite struct LatestAskTests {
    @Test func `an earlier ask answering late lands nothing`() {
        var asks = LatestAsk<String>()
        let launch = asks.next("job")
        let reconnect = asks.next("job")
        #expect(!asks.isLatest("job", launch))
        #expect(asks.isLatest("job", reconnect))
        let other = asks.next("other")
        #expect(asks.isLatest("other", other))
        #expect(asks.isLatest("job", reconnect))
    }

    @Test func `a finished ask keeps nothing, and the launch read landing after it still lands nothing`() {
        var asks = LatestAsk<String>()
        let launch = asks.next("job")
        let reconnect = asks.next("job")
        asks.finish("job", reconnect)
        #expect(asks.count == 0)
        // The launch read answers last: it was never the latest, and the finished one is gone.
        #expect(!asks.isLatest("job", launch))
        asks.finish("job", launch)
        #expect(asks.count == 0)
        // A new ask after both: a newer ticket than either, from the one serial.
        let again = asks.next("job")
        #expect(again > reconnect && asks.isLatest("job", again))
    }

    @Test func `a refused host clears every ask in flight`() {
        var asks = LatestAsk<String>()
        let a = asks.next("a")
        _ = asks.next("b")
        asks.clear()
        #expect(asks.count == 0)
        #expect(!asks.isLatest("a", a))
    }
}

/// A page's ground in an iPad's shell is its drawing stack's column (Shell/ShellSplit.swift).
@Suite struct DeskColumnGroundTests {
    @Test func `the sidebar's ground only in the sidebar's stack beside content`() {
        #expect(DeskColumnGround.sidebar(column: .sidebar, split: true))
        // A sidebar route pushed on the detail's stack (the strip's archived list) is a detail page.
        #expect(!DeskColumnGround.sidebar(column: .detail, split: true))
        // Collapsed to a stack: every page is the page.
        #expect(!DeskColumnGround.sidebar(column: .sidebar, split: false))
    }
}

/// A client replaced by Pair Again, or a key whose access was lost, takes its kept models with it.
@Suite struct KeptModelsEvictionTests {
    private final class Client {}
    private final class Model {
        let client: Client
        init(_ client: Client) { self.client = client }
    }

    @Test func `two client objects under one host id are two keys`() {
        let old = Client(), new = Client()
        #expect(KeptModels<Model>.key(instance: old, thread: "t") != KeptModels<Model>.key(instance: new, thread: "t"))
        #expect(KeptModels<Model>.key(instance: old, thread: "t") == KeptModels<Model>.key(instance: old, thread: "t"))
    }

    @Test func `models of a dropped client go and the rest stay`() {
        let old = Client(), other = Client()
        var kept = KeptModels<Model>(cap: 4)
        _ = kept.model(for: "a") { Model(old) }
        let stays = kept.model(for: "b") { Model(other) }
        kept.removeAll { $0.client === old }
        #expect(kept.count == 1)
        #expect(kept.model(for: "b") { Model(other) } === stays)
        // The dropped key is made afresh, and the cap still counts it once.
        _ = kept.model(for: "a") { Model(other) }
        _ = kept.model(for: "c") { Model(other) }
        _ = kept.model(for: "d") { Model(other) }
        _ = kept.model(for: "e") { Model(other) }
        #expect(kept.count == 4)
    }
}
