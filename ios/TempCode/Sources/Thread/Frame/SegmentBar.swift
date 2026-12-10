import SwiftUI
import TempCodeClient

/// The segmented control under the header, the desktop's small segment on
/// the phone's floating glass: a glass track 32 pt tall (each segment's touch
/// 44 pt), sized to its words and set on the text edge, the words in
/// footnote medium, muted with the chosen one in `foreground`, the chosen
/// segment a flat pill inside the track, and in light a 0.5 pt `border` edge
/// so the track holds its shape on white. The system control cannot follow a
/// pager's offset, so this one does: `pager` holds the pager's offset in
/// pages, so during a swipe the pill follows the finger and on a tap it
/// settles with the drawer curve the screen animates the page with. Each
/// label's ink follows the same offset (a `foreground` copy over a muted
/// one, weighted by how much of the pill is under it), so the recolour is
/// one movement with the pill, never a swap of two states. A warning dot
/// beside the inactive segment's label marks a new needs-you card there; the
/// label itself never moves. The geometry is `SegmentRules`; this file only
/// draws it. Segments are equal, each as wide as the widest word
/// (`EqualSegments`).
///
/// The offset moves on every frame of a swipe. Only the pill and the labels'
/// inks read it (`SegmentPill`, `SegmentInk`), each a view of its own, so a
/// swipe runs those and neither this body nor the screen's.
struct SegmentBar: View {
    let segments: [ThreadSegment]
    let selected: ThreadSegment
    let dot: ThreadSegment?
    /// The pager's offset in pages, 0 ... segments.count - 1, continuous: the pill and the inks read it, this body never does.
    let pager: PagerProgress
    /// The Item segment's label: the item's name (milestone 47).
    var itemTitle: String?
    let onSelect: (ThreadSegment) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    /// The needs-you dot and its gap from the label, scaling with the label.
    @ScaledMetric(relativeTo: .footnote) private var dotSize: CGFloat = 6
    @ScaledMetric(relativeTo: .footnote) private var dotGap: CGFloat = 4

    /// Both ends are capsules, so the selection sits concentric in the
    /// track at any height: its radius is the track's less this inset.
    static let inset = ButtonMetrics.segmentInset
    /// The track's edge in light, the comps' glass edge.
    static let edge: CGFloat = 0.5
    /// The track at the default text size, the small control's 32 pt; it grows with the words.
    @ScaledMetric(relativeTo: .footnote) private var height: CGFloat = ButtonMetrics.small

    var body: some View {
        let segmentHeight = height - 2 * Self.inset
        // Each segment's touch reaches 44 pt while the track stays 32 (it stays inside the bar's 8 pt).
        let outset = max(0, (Layout.hitTarget - segmentHeight) / 2)
        // Where the pill stands before the pager's first layout: on the segment shown.
        let rest = CGFloat(segments.firstIndex(of: selected) ?? 0)
        EqualSegments {
            ForEach(Array(segments.enumerated()), id: \.element) { index, segment in
                Button {
                    onSelect(segment)
                } label: {
                    label(segment, index: index, rest: rest)
                        .padding(.horizontal, ButtonMetrics.smallPadding)
                        .frame(maxWidth: .infinity, minHeight: segmentHeight)
                        .touchOutset(outset)
                }
                .buttonStyle(.pressableStatic)
                .accessibilityLabel(title(segment))
                .accessibilityValue(segment == dot ? "Needs you" : "")
                .accessibilityAddTraits(segment == selected ? [.isSelected] : [])
                .accessibilityIdentifier("segment-\(segment.rawValue)")
            }
        }
        .padding(Self.inset)
        .animation(reduceMotion ? Motion.crossFade : Motion.expand, value: dot)
        .background { SegmentPill(pager: pager, rest: rest, count: segments.count) }
        .tcGlass(in: Capsule())
        .overlay {
            if scheme == .light {
                Capsule().strokeBorder(Edge.border, lineWidth: Self.edge)
                    .allowsHitTesting(false)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, 8)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Segment")
        .accessibilityIdentifier("thread-segments")
    }

    /// The label: the `foreground` copy fades in over the muted one as the
    /// pill arrives, the two sharing one press (`SegmentInk`). The dot hangs
    /// off the text's trailing edge so the text never moves when it appears.
    private func label(_ segment: ThreadSegment, index: Int, rest: CGFloat) -> some View {
        SegmentInk(title: title(segment), index: index, count: segments.count, pager: pager, rest: rest)
            .font(.footnote.weight(.medium))
            .lineLimit(1)
            .overlay(alignment: .trailing) {
                if segment == dot {
                    Circle()
                        .fill(Tint.warning)
                        .frame(width: dotSize, height: dotSize)
                        .offset(x: dotSize + dotGap)
                        .transition(dotTransition)
                        .accessibilityHidden(true)
                }
            }
    }

    private func title(_ segment: ThreadSegment) -> String {
        segment == .item ? ItemLabel.short(itemTitle ?? segment.title) : segment.title
    }

    /// The selection: a flat capsule inside the glass track (never glass on
    /// glass) with no shadow, as the comps draw the chosen tab on the glass tab bar:
    /// `foreground` at the press wash's 12 %, which reads on the glass in both
    /// themes where a gray step would match it in one. `SegmentPill` draws it.
    static let pillFill = Ink.foreground.opacity(0.12)

    /// The dot appears like an icon trading state (scale, opacity and blur on
    /// `Motion.expand`, no bounce) and leaves by opacity; reduced motion fades both ways.
    private var dotTransition: AnyTransition {
        reduceMotion
            ? .opacity
            : .asymmetric(
                insertion: .modifier(active: DotIn(scale: 0.25, blur: 4, opacity: 0), identity: DotIn(scale: 1, blur: 0, opacity: 1)),
                removal: .opacity.animation(Motion.rowLeave)
            )
    }

    private struct DotIn: ViewModifier {
        let scale: CGFloat
        let blur: CGFloat
        let opacity: Double

        func body(content: Content) -> some View {
            content.scaleEffect(scale).blur(radius: blur).opacity(opacity)
        }
    }
}

/// The pager's offset in pages, as the thread screen's scroll reports it on every frame of a swipe; nil before
/// the pager's first layout. The screen holds one and writes it; the pill and the labels' inks read it and
/// nothing else does, so a swipe never runs the screen or its pages.
@Observable
final class PagerProgress {
    var pages: CGFloat?
}

/// The selection under the labels, at the pager's offset. It reads the offset itself, so a swipe runs this view
/// and not the bar.
private struct SegmentPill: View {
    let pager: PagerProgress
    /// The offset before the pager's first layout: the segment shown.
    let rest: CGFloat
    let count: Int

    var body: some View {
        let progress = pager.pages ?? rest
        GeometryReader { geometry in
            let rect = SegmentRules.pillRect(progress: progress, count: count, size: geometry.size, inset: SegmentBar.inset)
            Capsule()
                .fill(SegmentBar.pillFill)
                .frame(width: rect.width, height: rect.height)
                .offset(x: rect.minX, y: rect.minY)
        }
    }
}

/// One label's words in two inks, the `foreground` copy over the muted one, weighted by how much of the pill is
/// under the segment at the pager's offset. It reads the offset itself, as the pill does.
private struct SegmentInk: View {
    let title: String
    let index: Int
    let count: Int
    let pager: PagerProgress
    /// The offset before the pager's first layout: the segment shown.
    let rest: CGFloat

    var body: some View {
        let weight = SegmentRules.weight(of: index, progress: pager.pages ?? rest, count: count)
        ZStack {
            Text(title)
                .foregroundStyle(Ink.muted)
                .opacity(1 - weight)
                .accessibilityHidden(true)
            Text(title)
                .foregroundStyle(Ink.foreground)
                .opacity(weight)
                .accessibilityHidden(true)
        }
    }
}

/// The segments side by side, each as wide as the widest one wants and no
/// wider than an equal share of what the bar offers, so the pill's geometry
/// (`SegmentRules`, equal pages) holds and the track is sized to its words.
private struct EqualSegments: SwiftUI.Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard !subviews.isEmpty else { return .zero }
        let ideal = subviews.map { $0.sizeThatFits(.unspecified) }
        let count = CGFloat(subviews.count)
        let widest = ideal.map(\.width).max() ?? 0
        let width = min(widest * count, proposal.width ?? .infinity)
        return CGSize(width: width, height: ideal.map(\.height).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard !subviews.isEmpty else { return }
        let share = bounds.width / CGFloat(subviews.count)
        for (index, subview) in subviews.enumerated() {
            subview.place(at: CGPoint(x: bounds.minX + share * CGFloat(index), y: bounds.minY),
                          proposal: ProposedViewSize(width: share, height: bounds.height))
        }
    }
}
