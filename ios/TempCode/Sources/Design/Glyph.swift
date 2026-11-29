import SwiftUI
import UIKit

/// `Icon` under another name, for the one place `Icon` means something else:
/// inside `extension Label`, where `Icon` is Label's own generic parameter.
typealias TCIcon = Icon

/// How big a glyph is beside the text it sits with. Each size scales with its
/// text style, so a glyph keeps its place at every Dynamic Type size.
enum GlyphSize: Sendable {
    /// In a row, beside `subheadline` text: 16 pt at the default size.
    case row
    /// Beside `footnote` text (a branch, a host, a count): 13 pt.
    case small
    /// The project card's and the strip's 12 pt column, beside `caption` text.
    case card
    /// An empty state's mark: 20 pt.
    case large

    var points: CGFloat {
        switch self {
        case .row: GlyphMetrics.row
        case .small: GlyphMetrics.small
        case .card: GlyphMetrics.card
        case .large: GlyphMetrics.large
        }
    }

    var textStyle: Font.TextStyle {
        switch self {
        case .row: .subheadline
        case .small: .footnote
        case .card: .caption
        case .large: .body
        }
    }

    var uiTextStyle: UIFont.TextStyle {
        switch self {
        case .row: .subheadline
        case .small: .footnote
        case .card: .caption1
        case .large: .body
        }
    }
}

/// The glyph sizes, the desktop's 16 px row glyph at touch size.
enum GlyphMetrics {
    static let row: CGFloat = 16
    static let small: CGFloat = 13
    static let card: CGFloat = 12
    static let large: CGFloat = 20
    /// The drawing's own box (the SVG's 24 × 24 pt): what a `Label` the
    /// system or `.titleAndIcon` lays out draws it at.
    static let asset: CGFloat = 24
}

/// One of the desktop's Hugeicons drawings (Icons.xcassets, `Icon`), a
/// template image that takes the foreground style. It sizes itself with the
/// text beside it and, in an `HStack(alignment: .firstTextBaseline)`, sits
/// centred on that text's first line. One stroke everywhere: `weight` is
/// taken so a call reads like the text beside it, and draws nothing
/// different. A filled or chosen state is shown by ink or a fill behind the
/// glyph, never by a second drawing.
///
/// Decorative unless it says something: with no `label` VoiceOver skips it
/// (its asset's name is never read); `Glyph(.circle, label: "Watching")` is
/// one element that reads its label. Under `Bones` the system's placeholder
/// draws it as a block.
///
/// Cheap in a row: one scaled metric and nothing else; the cap height its
/// baseline guide needs is a fixed share of its own side (`GlyphMetrics.capShare`).
struct Glyph: View {
    let icon: Icon
    let size: GlyphSize
    let label: String?
    @ScaledMetric private var side: CGFloat

    init(_ icon: Icon, size: GlyphSize = .row, weight: Font.Weight = .regular, label: String? = nil) {
        self.icon = icon
        self.size = size
        self.label = label
        _ = weight
        _side = ScaledMetric(wrappedValue: size.points, relativeTo: size.textStyle)
    }

    var body: some View {
        let drawn = Image(icon: icon)
            .resizable()
            .scaledToFit()
            .frame(width: side, height: side)
            // In a first-baseline stack the glyph's centre meets the middle of the first line's capitals.
            .centredOnFirstLine(side: side, base: size.points, beside: size)
        if let label {
            drawn
                .accessibilityElement()
                .accessibilityLabel(label)
                .accessibilityAddTraits(.isImage)
        } else {
            drawn
        }
    }
}

extension View {
    /// A box of `side` (scaled from `base` with `size`'s text style) centred
    /// on the middle of the capitals of the first line beside it, in an
    /// `HStack(alignment: .firstTextBaseline)`: a glyph, a status mark or a
    /// dot leading a two-line row sits on the title's line, never between the
    /// lines. Constant at layout: the cap height is a share measured once.
    func centredOnFirstLine(side: CGFloat, base: CGFloat, beside size: GlyphSize = .row) -> some View {
        let cap = side / base * size.points * GlyphMetrics.capShare(size)
        let lift = side / 2 + cap / 2
        return alignmentGuide(.firstTextBaseline) { _ in lift }
            .alignmentGuide(.lastTextBaseline) { _ in lift }
    }
}

extension GlyphMetrics {
    /// A heading's (footnote's) cap height at the default text size, for a `@ScaledMetric(relativeTo: .footnote)`.
    static var headingCap: CGFloat { capShare(.small) * GlyphSize.small.points }

    /// The cap height of a size's text style over the glyph's side, at the
    /// default text size. Both scale with the same style, so the share holds
    /// at every size; measured once per size, never during layout.
    static func capShare(_ size: GlyphSize) -> CGFloat {
        switch size {
        case .row: rowCapShare
        case .small: smallCapShare
        case .card: cardCapShare
        case .large: largeCapShare
        }
    }

    private static let rowCapShare = measured(.row)
    private static let smallCapShare = measured(.small)
    private static let cardCapShare = measured(.card)
    private static let largeCapShare = measured(.large)

    private static func measured(_ size: GlyphSize) -> CGFloat {
        let traits = UITraitCollection(preferredContentSizeCategory: .large)
        return UIFont.preferredFont(forTextStyle: size.uiTextStyle, compatibleWith: traits).capHeight / size.points
    }
}

extension Image {
    /// The glyph as a template `Image`, where an `Image` is required (a `Label`'s
    /// icon closure, a `Tab`). Decorative: VoiceOver never reads its asset's
    /// name; give `label` where the image alone carries a meaning. A plain
    /// `Image` either way. Size it yourself; in a row use `Glyph`.
    init(icon: Icon, label: String? = nil) {
        if let label {
            self = Image(icon.assetName, label: Text(label)).renderingMode(.template)
        } else {
            self = Image(decorative: icon.assetName).renderingMode(.template)
        }
    }
}

extension UIImage {
    /// The glyph for UIKit (a menu, an action), nil when the asset is missing,
    /// as `UIImage(systemName:)` is.
    convenience init?(icon: Icon) {
        self.init(named: icon.assetName)
    }
}

extension Label where Title == Text, Icon == Image {
    /// A label the system draws (a menu row, a bar button, a swipe action, a
    /// toolbar item) with one of our glyphs; the title is kept for VoiceOver and
    /// for the places that show the title alone.
    // Nonisolated, as the system's own `Label` inits are: a picker's label closure is built off the main actor.
    nonisolated init(_ titleKey: LocalizedStringKey, icon: TCIcon) {
        self.init(titleKey, image: icon.assetName)
    }

    nonisolated init<S: StringProtocol>(_ title: S, icon: TCIcon) {
        self.init(title, image: icon.assetName)
    }
}

/// A `Label` in content (`Label("Edit", icon: .pencil)` beside small text):
/// the title, and the glyph scaled from its 24 pt box to `size`, which
/// follows Dynamic Type with that size's text. Where the system draws the
/// label (a menu, a bar, a swipe action) it sizes the glyph itself.
struct GlyphLabelStyle: LabelStyle {
    var size: GlyphSize = .row

    func makeBody(configuration: Configuration) -> some View {
        GlyphLabelBody(size: size, configuration: configuration)
    }
}

private struct GlyphLabelBody: View {
    let size: GlyphSize
    let configuration: LabelStyleConfiguration
    @ScaledMetric private var side: CGFloat

    init(size: GlyphSize, configuration: LabelStyleConfiguration) {
        self.size = size
        self.configuration = configuration
        _side = ScaledMetric(wrappedValue: size.points, relativeTo: size.textStyle)
    }

    var body: some View {
        HStack(spacing: ButtonMetrics.glyphGap) {
            configuration.icon
                .frame(width: GlyphMetrics.asset, height: GlyphMetrics.asset)
                .scaleEffect(side / GlyphMetrics.asset)
                .frame(width: side, height: side)
            configuration.title
        }
    }
}

extension LabelStyle where Self == GlyphLabelStyle {
    /// Title and glyph, the glyph at `size` (`.row` beside row text, `.small` beside footnote text).
    static func tcGlyph(_ size: GlyphSize = .row) -> GlyphLabelStyle { GlyphLabelStyle(size: size) }
}

extension Button where Label == SwiftUI.Label<Text, Image> {
    /// `Button("Archive", systemImage: "archivebox")` with our glyph:
    /// `Button("Archive", icon: .archivebox) { … }`, its role kept.
    init(_ titleKey: LocalizedStringKey, icon: TCIcon, role: ButtonRole? = nil, action: @escaping () -> Void) {
        self.init(role: role, action: action) { SwiftUI.Label(titleKey, image: icon.assetName) }
    }

    init<S: StringProtocol>(_ title: S, icon: TCIcon, role: ButtonRole? = nil, action: @escaping () -> Void) {
        self.init(role: role, action: action) { SwiftUI.Label(title, image: icon.assetName) }
    }
}

extension Menu where Label == SwiftUI.Label<Text, Image> {
    /// `Menu("Sort", systemImage: …) { … }` with our glyph.
    init(_ titleKey: LocalizedStringKey, icon: TCIcon, @ViewBuilder content: () -> Content) {
        self.init(content: content) { SwiftUI.Label(titleKey, image: icon.assetName) }
    }

    init<S: StringProtocol>(_ title: S, icon: TCIcon, @ViewBuilder content: () -> Content) {
        self.init(content: content) { SwiftUI.Label(title, image: icon.assetName) }
    }
}

/// What a view inside `Bones` draws: itself (`none`), its bones, or the
/// opaque shape of its bones for the sweep's mask. Set by `Bones` alone; read
/// by `textStep` and `Glyph`, which draw a bar or a block in their own frame.
enum BoneLayer: Sendable, Hashable {
    case none
    case bones
    case mask
}

extension EnvironmentValues {
    @Entry var boneLayer: BoneLayer = .none
}
