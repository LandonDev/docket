import CoreGraphics
import Foundation
import TempCodeContract

// A prototype thread's looks on the phone (docs/agents/prototype-threads.md,
// docs/IOS-DESIGN.md "Prototype: the looks are the hero"): the rules of
// src/shared/looks.ts and the desktop's prototype/prototypeBoard.ts,
// stageModel.ts and placeModel.ts, in their words. Pure over the wire's
// `ThreadLooks`, so every rule is tested without a host.

/// A thread as the looks' rules read it: its status, and what it still waits on in the background.
public struct LooksThread: Hashable, Sendable {
    public var status: SessionStatus
    public var background: SessionMeta.Background?

    public init(status: SessionStatus, background: SessionMeta.Background? = nil) {
        self.status = status
        self.background = background
    }

    public init(_ meta: SessionMeta) {
        self.init(status: meta.status, background: meta.background)
    }
}

/// One round: its number and its looks in the order pinned.
public struct LookRound: Hashable, Sendable, Identifiable {
    public var id: Int { round }
    public let round: Int
    public let looks: [Look]

    public init(round: Int, looks: [Look]) {
        self.round = round
        self.looks = looks
    }
}

public enum LookRules {
    // MARK: rounds and letters (looks.ts)

    /// The newest round's number; 0 with no looks.
    public static func newestRound(_ looks: [Look]) -> Int {
        looks.reduce(0) { max($0, $1.round) }
    }

    /// The looks of one round, in the order pinned.
    public static func looksOfRound(_ looks: [Look], _ round: Int) -> [Look] {
        looks.filter { $0.round == round }
    }

    /// The rounds, newest first, each with its looks in the order pinned.
    public static func roundsOf(_ looks: [Look]) -> [LookRound] {
        Set(looks.map(\.round)).sorted(by: >).map { LookRound(round: $0, looks: looksOfRound(looks, $0)) }
    }

    /// A look's letter within its round, as he and the thread say it ("build B"): A, B, … Z, then AA.
    public static func lookLetter(_ index: Int) -> String {
        var n = index
        var out = ""
        repeat {
            out = String(UnicodeScalar(UInt8(65 + n % 26))) + out
            n = n / 26 - 1
        } while n >= 0
        return out
    }

    /// The letter of one look among its thread's looks; "" when it is not there.
    public static func letterOf(_ looks: [Look], _ lookId: String) -> String {
        guard let look = looks.first(where: { $0.id == lookId }),
              let index = looksOfRound(looks, look.round).firstIndex(where: { $0.id == lookId })
        else { return "" }
        return lookLetter(index)
    }

    /// His pick of a look as it stands, when he has made it: of that very revision, never another picture of the
    /// look (shared/looks.ts `pickOf`). The newest such pick wins, as the host keeps one a revision.
    public static func pickOf(_ doc: ThreadLooks, _ look: Look) -> LookPick? {
        doc.picks.last { $0.lookId == look.id && ($0.rev ?? "") == (look.rev ?? "") }
    }

    // MARK: its state (looks.ts)

    /// The statuses a thread works in: it is not showing looks while in one.
    static let atWork: Set<SessionStatus> = [.queued, .starting, .running, .watching]

    /// No subagent out, and no background task but shell tasks (a dev server is one).
    static func previewOnly(_ background: SessionMeta.Background?) -> Bool {
        (background?.agents.isEmpty ?? true) && !(background?.tasks ?? []).contains { $0.kind != .shell }
    }

    /// Whether a prototype still works: a watch counts as work before a look
    /// is pinned, while a subagent of it is out, and while it waits on
    /// anything but shell tasks; with looks pinned and only shell tasks left,
    /// what it watches is its own preview.
    public static func looksAtWork(_ thread: LooksThread, pinned: Int = 0) -> Bool {
        if thread.status != .watching { return atWork.contains(thread.status) }
        return pinned == 0 || !previewOnly(thread.background)
    }

    /// For a client that does not hold a thread's looks (a board row, the rail): a root prototype that watches no
    /// more than a preview reads as settled.
    public static func watchesPreview(_ meta: SessionMeta) -> Bool {
        meta.status == .watching && meta.threadType == .prototype && meta.parentId == nil && previewOnly(meta.background)
    }

    /// How many looks the thread is showing him: the newest round's count
    /// while the thread has stopped working and he has picked none of that
    /// round; 0 otherwise.
    public static func showingCount(_ thread: LooksThread, _ doc: ThreadLooks) -> Int {
        if looksAtWork(thread, pinned: doc.looks.count) { return 0 }
        let round = newestRound(doc.looks)
        guard round > 0 else { return 0 }
        let shown = looksOfRound(doc.looks, round)
        if shown.contains(where: { pickOf(doc, $0) != nil }) { return 0 }
        return shown.count
    }

    /// "Showing you 4 looks".
    public static func showingWords(_ count: Int) -> String {
        "Showing you \(count) look\(count == 1 ? "" : "s")"
    }

    /// "A", "A and C", "A, B and C".
    static func andList(_ items: [String]) -> String {
        guard let last = items.last else { return "" }
        return items.count > 1 ? "\(items.dropLast().joined(separator: ", ")) and \(last)" : last
    }

    /// The page's state line (prototypeBoard.ts `boardLine`): "Showing you 4
    /// looks" once the thread has stopped and waits on his pick; the letters
    /// he picked from the newest round once he has ("Picked A and C"); a
    /// count while the thread still builds the round; nil before the first look.
    public static func stateLine(_ thread: LooksThread, _ doc: ThreadLooks) -> String? {
        let round = newestRound(doc.looks)
        guard round > 0 else { return nil }
        let shown = looksOfRound(doc.looks, round)
        let picked = shown.enumerated().compactMap { pickOf(doc, $0.element) != nil ? lookLetter($0.offset) : nil }
        if !picked.isEmpty { return "Picked \(andList(picked))" }
        let showing = showingCount(thread, doc)
        if showing > 0 { return showingWords(showing) }
        let count = "\(shown.count) look\(shown.count == 1 ? "" : "s") so far"
        return round > 1 ? "Round \(round), \(count)" : count
    }

    /// A round's line (stageModel.ts `roundFacts`): "4 looks", and for a round
    /// before the newest what he picked from it ("4 looks, picked B").
    public static func roundFacts(_ doc: ThreadLooks, round: Int, newest: Bool = false) -> String {
        let shown = looksOfRound(doc.looks, round)
        let picked = newest ? [] : shown.filter { pickOf(doc, $0) != nil }.map { letterOf(doc.looks, $0.id) }
        let count = "\(shown.count) look\(shown.count == 1 ? "" : "s")"
        return picked.isEmpty ? count : "\(count), picked \(andList(picked))"
    }

    /// A folded round's row: "Round 1".
    public static func roundTitle(_ round: Int) -> String { "Round \(round)" }

    // MARK: his notes (looks.ts, stageModel.ts)

    /// His notes on a thread's looks, in the order written.
    public static func notesOf(_ doc: ThreadLooks?) -> [LookNote] { doc?.notes ?? [] }

    /// His notes on one look.
    public static func notesOn(_ doc: ThreadLooks?, _ lookId: String) -> [LookNote] {
        notesOf(doc).filter { $0.lookId == lookId }
    }

    /// The notes that have not reached the thread yet.
    public static func unsentNotes(_ doc: ThreadLooks?) -> [LookNote] {
        notesOf(doc).filter { $0.sentAt == nil }
    }

    static func percent(_ n: Double) -> String { "\(Int((n * 100).rounded()))%" }

    /// Where a note points, in words: what is there on a live page, the view he had, and how far across and down.
    public static func pointWords(_ note: LookNote) -> String {
        guard let point = note.point else { return "" }
        let view = [note.size, note.theme].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: ", ")
        let where_ = "\(percent(point.x)) across, \(percent(point.y)) down\(view.isEmpty ? "" : " of \(view)")"
        if let what = point.what, !what.isEmpty { return "at \(what) (\(where_))" }
        return "at \(where_)"
    }

    /// "Send 3 notes" / "Send note".
    public static func sendNotesWords(_ count: Int) -> String {
        count == 1 ? "Send note" : "Send \(count) notes"
    }

    // MARK: a look's press

    /// What a look's one button does: Build this, or Open build once picked (the pick's thread).
    public enum Press: Hashable, Sendable {
        case build
        case open(threadId: String)

        public var title: String {
            switch self {
            case .build: "Build this"
            case .open: "Open build"
            }
        }
    }

    /// Open build while the build of the picture he picked is there and not archived (`standing`, the thread as this
    /// window holds it now); a build archived or deleted since leaves Build this, which starts a fresh one, as on the
    /// desktop (LookParts.tsx `BuildPress`).
    public static func press(_ doc: ThreadLooks, _ look: Look, standing: (String) -> Bool) -> Press {
        guard let pick = pickOf(doc, look), standing(pick.threadId) else { return .build }
        return .open(threadId: pick.threadId)
    }

    /// The confirmation's title, since a press starts a thread: `Build "Two modes"?`.
    public static func buildQuestion(_ look: Look) -> String { "Build \u{201C}\(look.title)\u{201D}?" }

    /// The look was pinned again while he confirmed (`seen`, the revision on screen at his press, is not the one held
    /// now): nothing is built, and these words say why, as the host's refusal does (looks.ts `build`). Nil while the
    /// picture is the one he saw, and on a host that keeps no revisions.
    public static func changed(seen: String?, _ look: Look) -> String? {
        (seen ?? "") == (look.rev ?? "") ? nil : "\u{201C}\(look.title)\u{201D} was pinned again since you saw it. Look at it again, then pick it."
    }

    /// A look's caption title: its letter and its title, `A  Two modes`.
    public static func caption(_ doc: ThreadLooks, _ look: Look) -> (letter: String, title: String) {
        (letterOf(doc.looks, look.id), look.title)
    }

    /// The detail hugs the title unless its text reaches into the action's space.
    public static func inlineCaptionDetailTop(
        titleBottom: CGFloat, actionBottom: CGFloat, detailWidth: CGFloat, actionLeading: CGFloat, gap: CGFloat
    ) -> CGFloat {
        let bottom = detailWidth > actionLeading ? max(titleBottom, actionBottom) : titleBottom
        return bottom + gap
    }

    /// The notes editor opens high enough for its input and send action at large text sizes.
    public static func notesSheetKind(isAccessibilitySize: Bool) -> SheetKind {
        isAccessibilitySize ? .editor : .picker
    }

    // MARK: widths

    /// The narrowest a tile or a compared frame is drawn.
    public static let tileMin: CGFloat = 320
    /// How many looks compare sets side by side at most (prototypeBoard.ts `COMPARE_MAX`).
    public static let compareMax = 4

    /// How many columns of tiles a width holds, each at least `tileMin` wide: one on a phone.
    public static func gridColumns(width: CGFloat, spacing: CGFloat, minimum: CGFloat = tileMin) -> Int {
        guard width > 0 else { return 1 }
        return max(1, Int(((width + spacing) / (minimum + spacing)).rounded(.down)))
    }

    /// How many looks compare shows side by side at a width: 0 where two frames of `tileMin` do not fit (Compare is
    /// not offered), else up to four, never more than the round holds.
    public static func compareCount(width: CGFloat, spacing: CGFloat, looks: Int) -> Int {
        let fits = min(compareMax, gridColumns(width: width, spacing: spacing), looks)
        return fits >= 2 ? fits : 0
    }

    /// The looks compare opens on: the one he came from and the ones after it in its round, wrapping, `count` in all.
    public static func compareStart(round: [Look], from lookId: String, count: Int) -> [Look] {
        guard let at = round.firstIndex(where: { $0.id == lookId }), count > 0 else { return Array(round.prefix(count)) }
        return (0..<min(count, round.count)).map { round[(at + $0) % round.count] }
    }

    /// A frame's height for a look of a known size at a width; nil before the size is known.
    public static func frameHeight(_ look: Look, width: CGFloat) -> CGFloat? {
        guard let w = look.width, let h = look.height, w > 0, h > 0 else { return nil }
        return width * CGFloat(h) / CGFloat(w)
    }

    private static let landscapeAspect: CGFloat = 1.6

    /// A look's shape, width over height; a 16:10 frame before the size is known.
    public static func aspect(_ look: Look) -> CGFloat {
        guard let w = look.width, let h = look.height, w > 0, h > 0 else { return landscapeAspect }
        return CGFloat(w) / CGFloat(h)
    }

    /// Multi-column previews limit their height to a landscape frame at the column width.
    public static func previewAspect(_ look: Look, inGrid: Bool) -> CGFloat {
        inGrid ? max(aspect(look), landscapeAspect) : aspect(look)
    }

    /// The stage's picture height at this width, bounded by the visible room.
    public static func fittedHeight(_ look: Look, width: CGFloat, limit: CGFloat) -> CGFloat {
        max(0, min(width / aspect(look), limit))
    }

    // MARK: the picture

    /// Which copy of a look's picture to show and which to read next: the small copy first, the picture
    /// itself in its place, never the other way round. `held` says which paths are in memory already.
    public struct PictureStep: Hashable, Sendable {
        /// The path to draw now; nil while nothing is held.
        public let show: String?
        /// The path to read next; nil when nothing more is wanted.
        public let read: String?
    }

    public static func pictureStep(thumb: String?, picture: String?, full: Bool, held: (String) -> Bool) -> PictureStep {
        let small = thumb ?? picture
        let large = full ? (picture ?? thumb) : small
        if let large, held(large) { return PictureStep(show: large, read: nil) }
        if let small, held(small) { return PictureStep(show: small, read: large) }
        return PictureStep(show: nil, read: small)
    }

    /// The bytes of a data URL (`data:image/png;base64,…`); nil for anything else.
    public static func dataURLBytes(_ url: String) -> Data? {
        guard url.hasPrefix("data:"), let comma = url.firstIndex(of: ",") else { return nil }
        let head = url[url.index(url.startIndex, offsetBy: 5)..<comma]
        let body = String(url[url.index(after: comma)...])
        if head.hasSuffix(";base64") { return Data(base64Encoded: body, options: .ignoreUnknownCharacters) }
        return body.removingPercentEncoding.map { Data($0.utf8) }
    }

    // MARK: the Prototypes page (placeModel.ts)

    /// One thread on the Prototypes page: its looks, when its newest look was pinned, its state line.
    public struct PlaceRow: Hashable, Sendable, Identifiable {
        public var id: String { meta.id }
        public let meta: SessionMeta
        public let doc: ThreadLooks
        /// When its newest look was pinned: what "newest first" sorts on.
        public let at: Int
        public let line: String?
        public let rounds: Int

        public init(meta: SessionMeta, doc: ThreadLooks, at: Int, line: String?, rounds: Int) {
            self.meta = meta
            self.doc = doc
            self.at = at
            self.line = line
            self.rounds = rounds
        }

        /// The newest round's looks: what the page shows of the thread.
        public var newest: [Look] { LookRules.looksOfRound(doc.looks, rounds) }
    }

    /// A project's root prototype threads that have pinned a look, the one with the newest look first.
    public static func placeRows(_ threads: [SessionMeta], docOf: (SessionMeta) -> ThreadLooks?, projectIds: Set<String>) -> [PlaceRow] {
        var rows: [PlaceRow] = []
        for meta in threads {
            guard meta.threadType == .prototype, meta.parentId == nil, let project = meta.projectId, projectIds.contains(project),
                  let doc = docOf(meta), !doc.looks.isEmpty
            else { continue }
            rows.append(PlaceRow(meta: meta, doc: doc, at: doc.looks.reduce(0) { max($0, $1.at) }, line: stateLine(LooksThread(meta), doc), rounds: newestRound(doc.looks)))
        }
        return rows.sorted { $0.at != $1.at ? $0.at > $1.at : $0.meta.id < $1.meta.id }
    }

    /// "3 rounds": said only past the first.
    public static func roundsWords(_ rounds: Int) -> String { rounds > 1 ? "\(rounds) rounds" : "" }

    /// How many looks a row holds across its rounds.
    public static func looksIn(_ doc: ThreadLooks) -> Int { doc.looks.count }
}
