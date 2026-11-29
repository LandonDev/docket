import Foundation

/// What goes with an open file in the desk (docs/IOS-DESIGN.md "iPad"): a document's comments, a deck's notes, a
/// video's frame notes, a meeting's tasks and transcript, in a trailing column the panel's width, where the
/// reader's own width (before its paper's cap) has room for it (`ReaderHalves.companion`). The column is the
/// panel in everything but its content: the window's one panel toggle shows and hides it. Pure: the reader page
/// hands its own width, the frame and the toggle; the kind says whether it has anything to put beside the file.
public enum ReaderCompanionRule {
    /// What stands beside the file, by its head's name.
    public enum Kind: String, Sendable, CaseIterable {
        /// A document's comment threads.
        case comments
        /// A deck's speaker notes.
        case notes
        /// A video's notes, pinned to frames.
        case frameNotes
        /// A meeting's tasks and its transcript.
        case meeting

        /// The column's head.
        public var title: String {
            switch self {
            case .comments, .frameNotes: "Comments"
            case .notes: "Notes"
            case .meeting: "Transcript"
            }
        }
    }

    /// Where the column goes in a reader `width` wide.
    public struct Place: Equatable, Sendable {
        /// The viewer's width: the reader's less the hairline and the column.
        public var thing: CGFloat
        /// The column's: `Desk.panel`.
        public var with: CGFloat
        /// The column is on screen: the window's panel toggle is on.
        public var stands: Bool

        public init(thing: CGFloat, with: CGFloat, stands: Bool) {
            self.thing = thing
            self.with = with
            self.stands = stands
        }
    }

    /// nil outside the desk, under `Desk.companion`, or with nothing to go beside the file: the file keeps its one
    /// column as before and the bar draws no Panel button. Else the column's place, standing while `wanted`.
    public static func place(width: CGFloat, hairline: CGFloat, frame: ShellFrame, has: Bool, wanted: Bool) -> Place? {
        guard has, let fit = ReaderHalves.companion(width: width, hairline: hairline, frame: frame) else { return nil }
        return Place(thing: fit.thing, with: fit.with, stands: wanted)
    }

    /// Whether a kind that lays out its own file and companion (a deck, a video, a meeting) stands the column
    /// in the width it was given: only once the page has lifted its paper cap for it, so a first frame still under
    /// the cap never squeezes a column into 640 pt.
    public static func standsIn(_ place: Place?, own: CGFloat, reader: CGFloat) -> Bool {
        guard let place, place.stands else { return false }
        return own >= reader - 0.5
    }

    /// Where a kind's own column goes in a reader `width` wide: the viewer's width while the column stands (`thing`),
    /// else the whole; under the paper's `cap` once the page has lifted its own for it, centred. With neither, the
    /// whole width from the leading edge: the old direct path, exactly.
    public static func fileColumn(width: CGFloat, thing: CGFloat?, cap: CGFloat?) -> (x: CGFloat, width: CGFloat) {
        let region = max(0, thing ?? width)
        guard let cap, cap < region else { return (0, region) }
        return ((region - cap) / 2, cap)
    }

    /// The proof's `reader.ready`: the current viewer has drawn its page, and has not since failed or been refused.
    /// Whether the companion stands is its own note (`companion`), judged by size.
    public static func paintReady(drawn: Bool, failed: Bool, refused: Bool) -> Bool {
        drawn && !failed && !refused
    }

    /// The paper's width in a thread's Item pane in the desk: a paper kind (a PDF, a document) reads at the document
    /// measure, centred, as the comps draw it, however wide the pane; a sheet, a deck, a picture or a video takes the
    /// pane. nil (the pane) outside the desk, where the pane is as it was.
    public static func paneCap(paper: Bool, frame: ShellFrame) -> CGFloat? {
        guard paper, frame.isDesk else { return nil }
        return PageMeasure.document.cap
    }

    /// The viewer's width in that pane for a kind that draws its own stage around the paper (a PDF, its pages `margins`
    /// in from the viewer's sides): the cap and both margins, so the paper itself reads at the measure. The pane's
    /// ground is that stage edge to edge, so the viewer's edge never shows. nil where `paneCap` is nil.
    public static func paneViewer(paper: Bool, margins: CGFloat, frame: ShellFrame) -> CGFloat? {
        paneCap(paper: paper, frame: frame).map { $0 + 2 * margins }
    }

    /// The paper's cap on the reader page: none for the hosted editor; none while a kind's own spread stands its
    /// column, since that kind caps the file itself inside the viewer's width; else the measure, as before.
    public static func pageCap(keepsMeasure: Bool, spreadStands: Bool, measure: CGFloat) -> CGFloat? {
        guard keepsMeasure, !spreadStands else { return nil }
        return measure
    }

    /// More's rows: Comments goes only in the desk while the comments truly stand in the column beside the file. A
    /// window shrunk under the desk, or a column shut or without room, has Comments back in More.
    public static func verbs(_ verbs: [ReaderVerb], frame: ShellFrame, claim: Claim<some Hashable & Sendable>) -> [ReaderVerb] {
        frame.isDesk && claim.kind == .comments && claim.stands ? verbs.filter { $0 != .comments } : verbs
    }

    /// What the file's views offer the reader page: what one has to stand beside the file where there is room (the
    /// bar draws the Panel button for it) and whether it stands. One owner at a time, the last to offer: a kind
    /// seated in place of another may appear before the old one leaves, and the old one's leaving clears nothing of
    /// the new one's; a document's comments take the column from a deck's notes inside it the same way.
    public struct Claim<Owner: Hashable & Sendable>: Equatable, Sendable {
        public private(set) var kind: Kind?
        public private(set) var stands = false
        /// The kind lays out its own file beside the column (a deck, a video, a meeting).
        public private(set) var ownsLayout = false
        public private(set) var owner: Owner?

        public init() {}

        /// The page lifts its paper's cap for a kind that stands its own column.
        public var spreadStands: Bool { stands && ownsLayout }

        public mutating func offer(_ kind: Kind, stands: Bool, ownsLayout: Bool, by owner: Owner) {
            self.kind = kind
            self.stands = stands
            self.ownsLayout = ownsLayout
            self.owner = owner
        }

        /// The owner left, or has nothing to stand: the claim is cleared only if it is still that owner's.
        public mutating func withdraw(by owner: Owner) {
            guard self.owner == owner else { return }
            self = Claim()
        }
    }
}
