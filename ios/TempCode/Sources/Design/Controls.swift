import SwiftUI
import UIKit

/// Where a segmented control stands: in content (a `muted` track, a
/// `background` pill, as wide as its container) or floating over content (a
/// glass capsule sized to its words, the chosen pill solid `foreground` at
/// 12 %, never glass on glass, and in light a 0.5 pt `border` rim so the
/// glass does not vanish on white).
enum TCSegmentedStyle: Hashable, Sendable {
    case content
    case floating
}

/// The desktop's segmented control: a 32 pt track with a 44 pt touch on
/// each segment, the words `footnote` medium, the chosen one in `foreground`
/// and the rest `muted`, the pill gliding on the layout spring (a cross-fade
/// in place under Reduce Motion). VoiceOver reads it as the system's
/// segmented picker, its title and its choices.
///
///     TCSegmented("View", selection: $tab, options: [(.all, "All"), (.unread, "Unread")])
///     TCSegmented("Segment", selection: $segment, options: …, style: .floating)
struct TCSegmented<Value: Hashable>: View {
    let title: String
    @Binding var selection: Value
    let options: [(Value, String)]
    var style: TCSegmentedStyle = .content
    @Namespace private var pill
    @Environment(\.accessibilityReduceMotion) private var reduced

    /// A segment's height inside the 32 pt track.
    private static var segment: CGFloat { SegmentMetrics.track - 2 * SegmentMetrics.inset }

    init(_ title: String, selection: Binding<Value>, options: [(Value, String)], style: TCSegmentedStyle = .content) {
        self.title = title
        _selection = selection
        self.options = options
        self.style = style
    }

    private var floats: Bool { style == .floating }

    var body: some View {
        let track = HStack(spacing: 0) {
            ForEach(options.indices, id: \.self) { index in
                let value = options[index].0
                let words = options[index].1
                let chosen = value == selection
                Button {
                    withAnimation(reduced ? Motion.crossFade : Motion.layout) { selection = value }
                } label: {
                    Text(words)
                        .font(SegmentMetrics.font)
                        .foregroundStyle(chosen ? Ink.foreground : Ink.muted)
                        // At a large text size the words grow the segment rather than clip.
                        .lineLimit(2)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, ButtonMetrics.smallPadding)
                        .frame(maxWidth: floats ? nil : .infinity, minHeight: Self.segment)
                        .frame(maxHeight: .infinity)
                        .background {
                            if chosen {
                                pillShape
                                    // The pill glides; under Reduce Motion it cross-fades where it stands.
                                    .modifier(PillGlide(on: !reduced, namespace: pill))
                                    .allowsHitTesting(false)
                            }
                        }
                        // Each segment's own touch is 44 pt tall, inside the button, while the track stays 32 pt.
                        .contentShape(HitShape(radius: 0, outset: (Layout.hitTarget - Self.segment) / 2))
                }
                .buttonStyle(.plain)
            }
        }
        .fixedSize(horizontal: floats, vertical: true)
        .padding(SegmentMetrics.inset)
        Group {
            if floats {
                track.tcFloatingTrack()
            } else {
                track.background(Surface.muted, in: RoundedRectangle.corner(Radius.row))
            }
        }
        .accessibilityRepresentation {
            Picker(title, selection: $selection) {
                ForEach(options.indices, id: \.self) { index in
                    Text(options[index].1).tag(options[index].0)
                }
            }
            .pickerStyle(.segmented)
        }
    }

    @ViewBuilder
    private var pillShape: some View {
        if floats {
            Capsule().fill(SegmentMetrics.floatingPill)
        } else {
            RoundedRectangle.corner(Radius.inside(Radius.row, padding: SegmentMetrics.inset)).fill(Surface.background)
        }
    }
}

/// The segmented control's numbers, for `TCSegmented` and for a switcher
/// that draws its own pill (the thread's, which follows its pager).
enum SegmentMetrics {
    /// The track: 32 pt at the default size; each segment's touch reaches 44 pt.
    static let track = ButtonMetrics.small
    static let inset = ButtonMetrics.segmentInset
    /// The words: footnote medium.
    static let font = Font.footnote.weight(.medium)
    /// The chosen pill on glass: solid foreground at 12 %.
    static let floatingPill = Surface.press
    /// The glass track's rim, in light alone.
    static let rim: CGFloat = 0.5
}

extension View {
    /// A floating segmented track: a glass capsule with, in light, a 0.5 pt
    /// `border` rim so it does not vanish on a white page.
    func tcFloatingTrack() -> some View {
        tcGlass(in: Capsule())
            .overlay {
                Capsule()
                    .strokeBorder(Edge.glassRim, lineWidth: SegmentMetrics.rim)
                    .allowsHitTesting(false)
            }
    }
}

/// The tab bar's chosen tab: `foreground` at 12 % in both themes, where the
/// system's own selection drew darker than the bar in dark (a hole). Through
/// UIKit's appearance proxy (`selectionIndicatorImage`), set once before the
/// first window (`Caret.accent` calls it); the system `TabView` stays. If the
/// Liquid Glass tab bar draws its own pill and ignores the image, turn
/// `indicator` off: the proxy then sets only the chosen tab's ink.
enum TabBarLook {
    // Off: the glass tab bar draws its own pill and ignores the image (batch 3 shot the system's pill, unchanged).
    static let indicator = false
    /// The pill's side before it stretches, and its corner: a capsule.
    static let pillSide: CGFloat = 32

    /// The digits on the warning fill: the page's own ground, dark ink in dark and white in light.
    static let badgeInkToken = TokenValues.background
    static let badgeInk = Color(token: badgeInkToken)

    static func apply() {
        let bar = UITabBar.appearance()
        bar.tintColor = UIColor(token: TokenValues.foreground)
        // A count on a tab is what needs him: the warning colour, never the system's red, which means failed. The glass
        // bar reads it from the bar's appearance alone and passes over `UITabBarItem.appearance().badgeColor`.
        let look = UITabBarAppearance()
        look.configureWithDefaultBackground()
        for items in [look.stackedLayoutAppearance, look.inlineLayoutAppearance, look.compactInlineLayoutAppearance] {
            for state in [items.normal, items.selected] {
                state.badgeBackgroundColor = UIColor(token: TokenValues.warning)
                state.badgeTextAttributes = [.foregroundColor: UIColor(token: badgeInkToken)]
            }
        }
        bar.standardAppearance = look
        bar.scrollEdgeAppearance = look
        if indicator { bar.selectionIndicatorImage = pill() }
    }

    /// A stretchable capsule in `foreground` at 12 %, one drawing a theme, which the bar resolves by its traits.
    private static func pill() -> UIImage {
        let asset = UIImageAsset()
        let side = pillSide
        let corner = side / 2
        for style in [UIUserInterfaceStyle.light, .dark] {
            let traits = UITraitCollection(userInterfaceStyle: style)
            let fill = UIColor(token: TokenValues.foreground).resolvedColor(with: traits).withAlphaComponent(Surface.pressShare)
            let drawn = UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
                fill.setFill()
                UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: side, height: side), cornerRadius: corner).fill()
            }
            asset.register(drawn.resizableImage(withCapInsets: UIEdgeInsets(top: corner, left: corner, bottom: corner, right: corner), resizingMode: .stretch), with: traits)
        }
        return asset.image(with: UITraitCollection(userInterfaceStyle: .light))
    }
}

/// The segmented pill's glide between segments, or nothing (a cross-fade in place) under Reduce Motion.
private struct PillGlide: ViewModifier {
    let on: Bool
    let namespace: Namespace.ID

    func body(content: Content) -> some View {
        if on {
            content.matchedGeometryEffect(id: "pill", in: namespace)
        } else {
            content.transition(.opacity)
        }
    }
}

/// An empty screen, the desktop's: at most a 20 pt muted glyph, a medium
/// title, one muted line, at most one button. The words are the screen's
/// own. Every `ContentUnavailableView` but the search form's becomes one.
///
///     EmptyState("No threads yet", icon: .bubbleLeft, detail: "Start one from the composer.")
///     EmptyState("Couldn’t load", icon: .exclamationmarkTriangle, detail: message) { Button("Retry") { … }.tcButton(.secondary, size: .small) }
struct EmptyState<Action: View>: View {
    let title: String
    var icon: Icon?
    var detail: String?
    let action: Action

    init(_ title: String, icon: Icon? = nil, detail: String? = nil, @ViewBuilder action: () -> Action) {
        self.title = title
        self.icon = icon
        self.detail = detail
        self.action = action()
    }

    var body: some View {
        VStack(spacing: Layout.emptyGap) {
            if let icon {
                Glyph(icon, size: .large)
                    .foregroundStyle(Ink.muted)
                    .padding(.bottom, Layout.emptyGap)
                    .accessibilityHidden(true)
            }
            Text(title)
                .textStep(.title, weight: .medium)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            if let detail, !detail.isEmpty {
                Text(detail)
                    .textStep(.meta)
                    .multilineTextAlignment(.center)
            }
            action
                .padding(.top, Layout.emptyActionGap - Layout.emptyGap)
        }
        .padding(Layout.emptyPadding)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
    }
}

extension EmptyState where Action == EmptyView {
    init(_ title: String, icon: Icon? = nil, detail: String? = nil) {
        self.init(title, icon: icon, detail: detail) { EmptyView() }
    }
}
