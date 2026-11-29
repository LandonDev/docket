import SwiftUI
import TempCodeClient

/// The type and spacing of a set document: the plan page and the research
/// report, on the desktop's document ladder (`TranscriptType.document…`):
/// prose 16 on 24, headings 20, 17 and 16, weight and ink making the
/// hierarchy, each heading with more space above than below; code is the
/// standard's code step (14 on 20), the same as in the transcript.
/// Lives beside the plan screen so the design foundations can lift it.
enum PlanType {
    /// The widest measure a page takes; on a phone the width is the measure.
    static let measure = ReadingMeasure.cap(for: .plan)
    /// The page's horizontal inset: the screen's 16 pt text edge, the bar's and the strip's.
    static let inset: CGFloat = Layout.textEdge
    /// Above the first block and below the last.
    static let pageTop: CGFloat = 12
    static let pageBottom: CGFloat = 32

    /// Between two blocks of prose.
    static let gap: CGFloat = 12
    /// Between the items of one list.
    static let itemGap: CGFloat = 6
    /// Prose: 16 on 24, its line box the token's.
    static let prose = TranscriptType.document

    /// A heading's token, with its weight and tracking: 20 semibold, 17
    /// semibold, then 16 medium for every deeper level.
    static func heading(_ level: Int) -> TypeSpec {
        switch level {
        case 1: TranscriptType.documentH1
        case 2: TranscriptType.documentH2
        default: TranscriptType.documentH3
        }
    }

    /// Space above a heading, over the block gap: more than below it, more
    /// the larger it is.
    static func spaceAbove(_ level: Int) -> CGFloat {
        switch level {
        case 1: 16
        case 2: 14
        case 3: 10
        default: 6
        }
    }

    /// Space a heading leaves before the block under it, over the gap.
    static let spaceBelowHeading: CGFloat = -4

    /// A rule's breathing room on both sides.
    static let ruleInset: CGFloat = 6

    /// A fence's type: the code step, 14 on 20.
    static let code = TranscriptType.code
    /// A table: one step down from the document.
    static let table: Font = .subheadline

    /// A code block folds past this many lines.
    static let codeFold = 40
    /// Inside a code block, around the text.
    static let codePadding: CGFloat = 10
    /// A table cell longer than a short phrase wraps at this width.
    static let cellWrap: CGFloat = 280
    static let cellWrapAfter = 40
    /// The status and action row above the first block.
    static let headerHeight: CGFloat = 32
    static let headerBelow: CGFloat = 8
}
