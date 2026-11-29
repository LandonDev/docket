import SwiftUI
import UIKit

/// The transcript's shared ingredients, the desktop's `index.css` and
/// `chip.ts` in SwiftUI: the content wash a code block or an edit card sits
/// on, the quiet line's type, the 1 px image outline, and the divider
/// a compaction or a handoff sits in. Shared across every row kind so the
/// transcript reads as one surface; lifted into Design/ at integration.
enum TranscriptStyle {
    /// A block that sits on the page (a code block, a table, an edit card, a lone body): the desktop's `card`.
    static let wash = Surface.card
    /// A control at rest, and a well or chip inside a block: the desktop's `muted`.
    static let control = Surface.muted
    /// The border every bordered block shares: the desktop's `border`.
    static let edge = Edge.border
    /// Images carry a 1 px outline: the desktop's `image-outline` has no token of its own on the
    /// phone, and `border` is its value within a percent in both themes.
    static let imageOutline = Edge.border
    /// The desktop's 8 pt frame: a code block, a table, a lone row's body, an edit card.
    static let blockRadius = TranscriptMetrics.bodyRadius
    /// The icon box in an edit card: 20 pt square, 6 pt radius.
    static let iconBox: CGFloat = 20
    static let iconBoxRadius = Radius.inner
}

/// A row-height chip inside a line, a bubble or a card (the desktop's composer chip on
/// `muted`): the file in a chip, the title of a spawned agent, an attachment in a bubble.
struct InlineWash: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.horizontal, 5)
            .padding(.vertical, 2)
            .background(TranscriptStyle.control, in: .corner(Radius.inner))
    }
}

extension View {
    func inlineWash() -> some View { modifier(InlineWash()) }

    /// A bordered block: `card`, a hairline edge, the 8 pt radius.
    func transcriptBlock(radius: CGFloat = TranscriptStyle.blockRadius, tint: Color? = nil) -> some View {
        modifier(TranscriptBlock(radius: radius, tint: tint))
    }
}

private struct TranscriptBlock: ViewModifier {
    let radius: CGFloat
    let tint: Color?

    func body(content: Content) -> some View {
        content
            .background(TranscriptStyle.wash, in: .corner(radius))
            .hairlineBorder(RoundedRectangle.corner(radius), color: tint ?? TranscriptStyle.edge)
    }
}

/// A divider with words in it: "Context compacted", then "142k → 38k" and "2s" quieter, a
/// handoff. Hairlines either side, the text in the quiet step.
struct LabeledDivider<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        HStack(spacing: 12) {
            Hairline().frame(minWidth: 16)
            content
                .font(.footnote)
                .lineLimit(1)
                .layoutPriority(1)
            Hairline().frame(minWidth: 16)
        }
        .padding(.vertical, 10)
    }
}

extension TranscriptStyle {
    /// A glyph in a line: the desktop's 14 pt.
    static let glyph = TranscriptMetrics.glyphSlot
    /// A chevron, or a mark beside a count: the desktop's 12 pt.
    static let mark = CardMetrics.mark
    /// A card's glyph (failure, approval, question): the desktop's 16 pt.
    static let cardGlyph = GlyphMetrics.row
    /// Where a card's words under its title start: past the glyph and its 8 pt gap, 24 pt in.
    static let cardTextEdge = GlyphMetrics.row + TranscriptMetrics.glyphGap
    /// Half the line type's capital height at the default text size, measured once: a
    /// transcript glyph in a first-baseline stack centres on the capitals by it.
    nonisolated static let capMiddle = UIFont.preferredFont(forTextStyle: .footnote).capHeight / 2
}

/// A glyph in a transcript row: the kit's drawing as a plain template image at a
/// fixed side. It reads no environment and computes no font metrics, so a row does
/// no more work than it did with a system symbol. Hidden from VoiceOver unless it
/// is given words (a checklist's "Done").
struct TranscriptGlyph: View {
    let icon: Icon
    var side: CGFloat
    var label: String?

    init(_ icon: Icon, side: CGFloat = TranscriptStyle.glyph, label: String? = nil) {
        self.icon = icon
        self.side = side
        self.label = label
    }

    var body: some View {
        let lift = TranscriptStyle.capMiddle
        Image(icon: icon)
            .resizable()
            .scaledToFit()
            .frame(width: side, height: side)
            .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + lift }
            .accessibilityHidden(label == nil)
            .accessibilityLabel(label ?? "")
    }
}
