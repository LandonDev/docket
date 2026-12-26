import SwiftUI
import TempCodeClient
import UIKit

/// The visual system of docs/IOS-DESIGN.md: the desktop's colours by role,
/// the text steps, the radius ladder, hairlines, and the few lengths every row
/// shares. Nothing else in the app names a color, a radius, a font step or a
/// row inset; it names these. Every colour is a token of the desktop's
/// index.css with its value in each theme (TokenValues.swift, written by
/// scripts/gen-ios-tokens.ts); under Increase Contrast a hairline takes
/// `input` and faint ink takes muted.
enum Surface {
    /// The ground of a page.
    static let background = Color(token: TokenValues.background)
    /// The ground of a column that stands beside content (the open Duo's sidebar).
    static let sidebar = Color(token: TokenValues.sidebar)
    /// A region inside a page.
    static let card = Color(token: TokenValues.card)
    /// A sheet, or a floating layer that is not glass.
    static let popover = Color(token: TokenValues.popover)
    /// A track, inline code, a chosen row on a page.
    static let muted = Color(token: TokenValues.muted)
    /// The secondary button's fill.
    static let secondary = Color(token: TokenValues.secondary)
    /// A container on the rail's ground (a project card, a workspace row):
    /// its resting step, the pressed step one further, the selected step.
    /// Never animated.
    static let group = Color(token: TokenValues.sidebarGroup)
    static let groupPressed = Color(token: TokenValues.sidebarGroupHover)
    static let groupSelected = Color(token: TokenValues.sidebarGroupSelected)
    /// The dim behind a dialog or a sheet.
    static let scrim = Color(token: TokenValues.scrim)
    /// The needs-you row: warning at 8 %.
    static let needsYou = Tint.warning.opacity(0.08)
    /// A row under the pointer (the iPad's keys and pointer): the desktop's `--chrome-hover`, the foreground at 5 %.
    static let hover = Ink.foreground.opacity(0.05)
    /// A pressed row or quiet control: foreground at 12 %, drawn by `PressableStyle`.
    static let press = Ink.foreground.opacity(pressShare)
    /// The press wash's share of `foreground`, the chosen tab's and the floating segment's too.
    static let pressShare = 0.12
}

/// Three inks and no more; text is never an opacity of `foreground`. The root
/// sets them as SwiftUI's primary, secondary and tertiary styles.
enum Ink {
    /// Text that matters.
    static let foreground = Color(token: TokenValues.foreground)
    /// Text that supports it, and any small text that carries a fact (a time,
    /// a count): 4.5:1 on every ground.
    static let muted = Color(token: TokenValues.mutedForeground)
    /// What may be missed: a placeholder, a line number, a done task.
    static let faint = Color(token: TokenValues.faintForeground, firmer: TokenValues.mutedForeground)
}

/// Every hairline, and a field's edge.
enum Edge {
    static let border = Color(token: TokenValues.border, firmer: TokenValues.input)
    static let input = Color(token: TokenValues.input)
    /// A glass track's rim: `border` in light, where white glass vanishes on a white page; none in dark.
    static let glassRim = Color(token: TokenValue(dark: TokenColor(0x000000, alpha: 0), light: TokenValues.border.light))
}

enum Tint {
    /// The one primary action: near-white in dark, near-black in light. The
    /// app's AccentColor asset holds the same pair.
    static let primary = Color(token: TokenValues.primary)
    /// Words and glyphs on `primary`.
    static let primaryInk = Color(token: TokenValues.primaryForeground)
    /// A caret, a selection, a focused field's edge.
    static let accent = Color(token: TokenValues.accent)
    /// A link's words.
    static let link = Color(token: TokenValues.link)
    /// He is needed, and nothing else.
    static let warning = Color(token: TokenValues.warning)
    /// Parked on someone else.
    static let waiting = Color(token: TokenValues.waiting)
    /// Failed, removed, `−m`.
    static let destructive = Color(token: TokenValues.destructive)
    /// Added, passed, `+n`.
    static let success = Color(token: TokenValues.success)
    /// A bar's fill by how far along, on the master board: red, orange, yellow, green (index.css `--done-low` …).
    /// A fill is seen, never read.
    static let doneLow = Color(token: TokenValues.doneLow)
    static let doneSome = Color(token: TokenValues.doneSome)
    static let doneMost = Color(token: TokenValues.doneMost)
    static let doneNear = Color(token: TokenValues.doneNear)
    /// Informs.
    static let info = Color(token: TokenValues.info)
    static let violet = Color(token: TokenValues.threadViolet)
    static let cyan = Color(token: TokenValues.threadCyan)
    /// A state with no urgency: the queued dot, the stopped square.
    static let quiet = Ink.muted
    /// Words and glyphs on the destructive fill (a Delete chip, the voice note's listening mic): the desktop's white reads
    /// 2.8:1 on the dark theme's light red, so dark ink there (`#161616`, the
    /// dark primary's ink, 6.6:1); white on the light theme's deep red (6.5:1).
    static let onDestructive = Color(token: TokenValue(dark: TokenValues.primaryForeground.dark, light: TokenValues.destructiveForeground.light))
    /// A glyph on the accent fill (the composer's Send, a chat's Send): the
    /// accent asset is `primary`, so this is its ink.
    static let onAccent = primaryInk
    /// A swipe action's one neutral fill, under the system's white glyph:
    /// muted ink in light, the secondary step in dark.
    static let swipe = Color(token: TokenValue(dark: TokenValues.secondary.dark, light: TokenValues.mutedForeground.light))
    /// A switch's on track: `primary` in light, muted ink in dark, where the
    /// white thumb would vanish on the near-white primary.
    static let switchOn = Color(token: TokenValue(dark: TokenValues.mutedForeground.dark, light: TokenValues.primary.light))
    /// The words on a control filled with `fill`: `primaryInk` on the
    /// primary (the accent asset is the primary too), white on a status fill.
    static func ink(on fill: Color) -> Color {
        fill == primary ? primaryInk : fill == destructive ? onDestructive : .white
    }
    /// Status as small text. The desktop's status colours already read
    /// 4.5:1 on every ground in both themes, so these are the same tokens.
    static let warningText = warning
    static let destructiveText = destructive
    static let successText = success
}

/// A thread's type, on its glyph alone: never a status, a title, a fill or an edge.
enum TypeTint {
    static let chat = Color(token: TokenValues.typeChat)
    static let plan = Color(token: TokenValues.typePlanning)
    static let implement = Color(token: TokenValues.typeImplementation)
    static let orchestrate = Color(token: TokenValues.typeOrchestration)
    static let research = Color(token: TokenValues.typeResearch)
    static let prototype = Color(token: TokenValues.typePrototype)
}

/// A file's kind, on its glyph alone.
enum KindTint {
    static let doc = Color(token: TokenValues.kindDoc)
    static let sheet = Color(token: TokenValues.kindSheet)
    static let slides = Color(token: TokenValues.kindSlides)
    static let pdf = Color(token: TokenValues.kindPdf)
    static let image = Color(token: TokenValues.kindImage)
    static let video = Color(token: TokenValues.kindVideo)
    static let audio = Color(token: TokenValues.kindAudio)
    static let text = Color(token: TokenValues.kindText)
    static let folder = Color(token: TokenValues.kindFolder)
}

/// A LifeOS sector's dot, LifeOS's six hues; any other key draws the quiet ink.
enum SectorTint {
    static let cosmic = Color(token: TokenValues.sectorCosmic)
    static let hypixel = Color(token: TokenValues.sectorHypixel)
    static let purdue = Color(token: TokenValues.sectorPurdue)
    static let ref = Color(token: TokenValues.sectorRef)
    static let unify = Color(token: TokenValues.sectorUnify)
    static let life = Color(token: TokenValues.sectorLife)

    static func of(_ key: String?) -> Color {
        switch key {
        case "cosmic": cosmic
        case "hypixel": hypixel
        case "purdue": purdue
        case "ref": ref
        case "unify": unify
        case "life": life
        default: Tint.quiet
        }
    }
}

/// The washes behind a line: a diff's added and removed lines, a selection.
enum Wash {
    static let add = Color(token: TokenValues.addBg)
    static let addSoft = Color(token: TokenValues.addBgSoft)
    static let del = Color(token: TokenValues.delBg)
    static let selection = Color(token: TokenValues.selBg)
}

/// A loading bone and the sweep that crosses it.
enum Bone {
    static let fill = Color(token: TokenValues.skeleton)
    static let sheen = Color(token: TokenValues.skeletonSheen)
    /// The sweep's band: half its region's width, never under 80 pt, and tall
    /// enough past the region's diagonal to cover it leaning.
    static let bandShare: CGFloat = 0.5
    static let bandLeast: CGFloat = 80
    static let bandReach: CGFloat = 1.2
}

extension Color {
    /// A token as a colour that follows the theme, taking `firmer` under Increase Contrast.
    init(token: TokenValue, firmer: TokenValue? = nil) {
        self.init(uiColor: UIColor(token: token, firmer: firmer))
    }
}

extension UIColor {
    /// A token as a dynamic colour: its dark or light value by the trait
    /// collection, and `firmer`'s under Increase Contrast. The four colours
    /// are made once, so resolving one allocates nothing. Nonisolated:
    /// SwiftUI resolves colours on its render thread too, where a provider
    /// tied to the main actor traps.
    nonisolated convenience init(token: TokenValue, firmer: TokenValue? = nil) {
        let made = [false, true].flatMap { high in
            [false, true].map { dark in UIColor(token.of(dark: dark, highContrast: high, firmer: firmer)) }
        }
        self.init { @Sendable traits in
            let high = traits.accessibilityContrast == .high ? 2 : 0
            return made[high + (traits.userInterfaceStyle == .dark ? 1 : 0)]
        }
    }

    nonisolated convenience init(_ colour: TokenColor) {
        self.init(red: colour.red, green: colour.green, blue: colour.blue, alpha: colour.alpha)
    }
}

/// The radius ladder, and the arithmetic that keeps nested corners
/// concentric: the outer corner is the inner corner plus the padding between
/// them, always. Four steps are chosen (4, 8, 12, 16); every other corner is
/// derived from one of them with `around` or `inside`, and anything that is
/// round at both ends is a real `Capsule` (a pill, the chat bar at one line,
/// the segment switcher), never a large number. No screen writes a radius
/// literal; it names a step here.
enum Radius {
    /// An inline token on a line of text: a file:line, a code span's wash.
    static let inline: CGFloat = 4
    /// Chips and rows.
    static let row: CGFloat = 8
    /// Fields and cards: a row plus 4 pt of padding.
    static let field: CGFloat = 12
    /// Sheets.
    static let sheet: CGFloat = 16

    /// A bordered block in the transcript (code, an edit card, a chip's
    /// body): a row plus 2 pt, the desktop's 10 px.
    static let block = around(row, padding: 2)
    /// A wash or an icon box inside a block, 4 pt in from its edge.
    static let inner = inside(block, padding: 4)

    /// The stopped status mark: a 6 pt square whose corners only soften.
    static let mark: CGFloat = 1

    /// A square icon tile (a favicon, a workspace icon): a quarter of its side.
    static func tile(_ side: CGFloat) -> CGFloat { side / 4 }

    /// A field that is a capsule at its one-line `height` and keeps those
    /// round ends as it grows taller (the chat bar, the way Messages does it).
    static func capsuleEnds(_ height: CGFloat) -> CGFloat { height / 2 }

    /// The system shapes the DEBUG activity gallery stands in for: the lock
    /// screen's Live Activity card and the expanded Dynamic Island.
    static let liveActivity: CGFloat = 24
    static let island: CGFloat = 44

    /// The outer radius around a corner of `inner` with `padding` between them.
    static func around(_ inner: CGFloat, padding: CGFloat) -> CGFloat {
        inner + padding
    }

    /// The inner radius inside a corner of `outer` with `padding` between them.
    static func inside(_ outer: CGFloat, padding: CGFloat) -> CGFloat {
        max(0, outer - padding)
    }
}

/// Every corner in the app is continuous (Apple's superellipse), never circular.
extension Shape where Self == RoundedRectangle {
    static func corner(_ radius: CGFloat) -> RoundedRectangle {
        RoundedRectangle(cornerRadius: radius, style: .continuous)
    }

    /// `Radius.row` corners.
    static var rowCorner: RoundedRectangle { corner(Radius.row) }
    /// `Radius.field` corners.
    static var fieldCorner: RoundedRectangle { corner(Radius.field) }
    /// `Radius.sheet` corners.
    static var sheetCorner: RoundedRectangle { corner(Radius.sheet) }
    /// `Radius.block` corners.
    static var blockCorner: RoundedRectangle { corner(Radius.block) }
    /// `Radius.inline` corners.
    static var inlineCorner: RoundedRectangle { corner(Radius.inline) }
}

/// The desktop's type ladder at touch size (docs/IOS-DESIGN.md "Visual
/// system"), each step naming its ink outright. `screen` is the one title
/// recipe (a screen, a sheet, an item): `headline` semibold, tracked −0.01 of
/// its size. A row's `title` is `subheadline` in foreground; `meta`, a second
/// line, is `footnote` in muted; a group's `heading` is `footnote` medium in
/// muted; a `stamp` (a time, a count, a cost) is `caption` in muted with
/// tabular digits. Weight and ink carry the hierarchy; size never jumps.
enum TextStep {
    case screen
    case title
    case meta
    case heading
    case stamp

    var font: Font {
        switch self {
        case .screen: .headline
        case .title: .subheadline
        case .meta, .heading: .footnote
        case .stamp: .caption
        }
    }

    /// The step's own weight, which a caller's weight replaces.
    var weight: Font.Weight {
        switch self {
        case .screen: .semibold
        case .heading: .medium
        case .title, .meta, .stamp: .regular
        }
    }

    var ink: Color {
        switch self {
        case .screen, .title: Ink.foreground
        case .meta, .heading, .stamp: Ink.muted
        }
    }

    /// Tracking as a share of the point size (the desktop's em).
    var tracking: CGFloat {
        self == .screen ? -0.01 : 0
    }
}

extension View {
    /// One of the text steps, at a weight (the step's own when nil). `tint`
    /// replaces the step's ink and nothing else (a failure summary in destructive).
    func textStep(_ step: TextStep, weight: Font.Weight? = nil, tint: Color? = nil) -> some View {
        modifier(TextStepModifier(step: step, weight: weight ?? step.weight, tint: tint))
    }
}

private struct TextStepModifier: ViewModifier {
    let step: TextStep
    let weight: Font.Weight
    let tint: Color?
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.boneLayer) private var bone

    func body(content: Content) -> some View {
        // A real row takes the step as it always did; only a sample under `Bones` draws its bar.
        if bone == .none {
            styled(content)
        } else {
            styled(content).modifier(BoneBar(style: step.uiTextStyle, layer: bone, typeSize: typeSize))
        }
    }

    @ViewBuilder
    private func styled(_ content: Content) -> some View {
        let styled = content.font(step.font.weight(weight)).foregroundStyle(tint ?? step.ink)
        switch step {
        case .screen:
            let size = UIFont.preferredFont(forTextStyle: .headline, compatibleWith: UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))).pointSize
            styled.tracking(step.tracking * size)
        case .title, .meta, .heading:
            styled
        case .stamp:
            styled.monospacedDigit()
        }
    }
}

extension TextStep {
    var uiTextStyle: UIFont.TextStyle {
        switch self {
        case .screen: .headline
        case .title: .subheadline
        case .meta, .heading: .footnote
        case .stamp: .caption1
        }
    }
}

/// Under `Bones`, a line of text in a text step is a bar from its cap height
/// to its baseline with the inline corner, in `skeleton` (or opaque, for the
/// sweep's mask); the words keep their place and are not drawn.
private struct BoneBar: ViewModifier {
    let style: UIFont.TextStyle
    let layer: BoneLayer
    let typeSize: DynamicTypeSize

    func body(content: Content) -> some View {
        switch layer {
        case .none:
            content
        case .bones, .mask:
            let font = UIFont.preferredFont(forTextStyle: style, compatibleWith: UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize)))
            content
                .hidden()
                .overlay(alignment: .topLeading) {
                    RoundedRectangle.corner(Radius.inline)
                        .fill(layer == .mask ? Color.black : Bone.fill)
                        .frame(height: font.capHeight)
                        .padding(.top, max(0, font.ascender - font.capHeight))
                }
        }
    }
}

/// The lengths every list shares, so rows, headers and separators meet on
/// the same edges.
enum Layout {
    /// The text edge: where a row's content and a header's title begin.
    static let textEdge: CGFloat = 16
    /// A row's minimum height.
    static let rowHeight: CGFloat = 44
    /// The least a lone glyph button or a bar's text button takes for a finger: Apple's 44 pt.
    static let hitTarget: CGFloat = 44
    /// Between the status mark, the type glyph and the text.
    static let rowGap: CGFloat = 10
    /// The status dot or spinner's column.
    static let markWidth: CGFloat = 14
    /// The status dot itself.
    static let dotSize: CGFloat = 7
    /// The type or agent glyph's column.
    static let glyphWidth: CGFloat = 20
    /// How far a subagent steps in under its root.
    static let indent: CGFloat = 16
    /// Where a thread row's title begins, from the row's leading edge: the
    /// mark, the glyph and the two gaps. Separators start here.
    static let rowTextEdge: CGFloat = markWidth + rowGap + glyphWidth + rowGap
    /// A thread row's vertical padding; with two lines a row lands near 50 pt.
    static let rowVertical: CGFloat = 6
    /// Between a row's title and the one muted word after it ("Master").
    static let tagGap: CGFloat = 6
    /// A list row's insets: the text edge on both sides, nothing vertical.
    static let rowInsets = EdgeInsets(top: 0, leading: textEdge, bottom: 0, trailing: textEdge)
    /// A reading measure for a list of hits at regular width (Search): a 951 pt
    /// row would run a snippet across the whole display.
    static let listMeasure: CGFloat = 720
    /// A footer note's pad above and below its words.
    static let footerVertical: CGFloat = 6
    /// How far a note row's ground reaches up over the rule the ruled row above it draws (`SectionNote`).
    static let ruleCover: CGFloat = 1
    /// The most a title of its own may take at the bar's leading edge (a diff's path, an agent's name): about
    /// what a phone's bar leaves beside Back and two trailing buttons, so a long one truncates instead of
    /// pushing them.
    static let barTitleMax: CGFloat = 240
    /// A usage bar.
    static let meterHeight: CGFloat = 6
    /// Between a title and the chevron of its menu.
    static let titleChevronGap: CGFloat = 6
    /// A pressed or selected row's wash stands this far in from the screen's edges.
    static let washInset: CGFloat = 8
    /// Above a section's heading, and under it to the first row.
    static let headingAbove: CGFloat = 24
    /// How `headingAbove` is laid in a list (`tcList`): the list's gap between sections, then the heading's own
    /// top padding for the rest. A list's opening heading has no section above it, so it sits where an opening
    /// row's words do, and every heading after a section still has the whole 24 pt above it.
    static let sectionGap: CGFloat = 12
    static let headingBelow: CGFloat = 8
    /// A settings row's (`PageRow`) vertical padding, and the gap between its words and its control.
    static let pageRowVertical: CGFloat = 10
    static let pageRowGap: CGFloat = 12
    /// A field's words from its edge.
    static let fieldPadding: CGFloat = 12
    /// An empty state's room around its words, and between its title, its line and its button.
    static let emptyPadding: CGFloat = 32
    static let emptyGap: CGFloat = 6
    static let emptyActionGap: CGFloat = 12
}

/// Home's furniture lengths (Shell/HomeStyles.swift).
enum HomeMetrics {
    /// A project's sub-header: this far below what precedes it, at least this tall.
    static let projectHeaderTop: CGFloat = 10
    static let projectHeader: CGFloat = 36
}

/// The button ladder (`tcButton`): 44 pt tall at the field corner, 32 pt at
/// the row corner; the words this far from the sides; a small button's touch
/// reaching 44 pt.
enum ButtonMetrics {
    static let regular: CGFloat = 44
    static let small: CGFloat = 32
    static let regularPadding: CGFloat = 16
    static let smallPadding: CGFloat = 12
    static let glyphGap: CGFloat = 6
    /// A bar control's chosen disc (`tcChosen`), centred behind its glyph.
    static let chosenDisc: CGFloat = 34
    /// The words' pad above and below: under the minimum height at the default size, kept as they grow.
    static let regularVertical: CGFloat = 10
    static let smallVertical: CGFloat = 6
    /// The raised button's lip of light along its top inside edge.
    static let lip: CGFloat = 1
    /// A disabled button, the desktop's 50 %. A literal here: Tokens.swift is compiled into the Live Activity,
    /// which has no RootLook.swift; `InkStyle.disabled` holds the same step off the main actor.
    static let disabled: Double = 0.5
    /// A small button's touch reaches this far above and below it.
    static let smallOutset: CGFloat = (Layout.hitTarget - small) / 2
    /// The segmented control: its track's padding around the pill.
    static let segmentInset: CGFloat = 2
    /// A toast's height and its words from its sides.
    static let toast: CGFloat = 44
    static let toastPadding: CGFloat = 16
}

/// The project card's lengths (the desktop's `ProjectCardView`): 12 × 8 in,
/// 4 pt apart, the branch line 2 pt under the name, 24 pt lines in a 12 pt
/// mark column, a step of 16 for a batch thread, and the fold under the cards
/// 16 pt below them. Type is `TranscriptType.line` for the name and
/// `TranscriptType.detail` for the rest.
enum CardMetrics {
    static let padding = EdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12)
    static let gap: CGFloat = 4
    static let branchGap: CGFloat = 2
    /// Above the first line and above the count line.
    static let linesGap: CGFloat = 4
    static let line: CGFloat = 24
    /// The name line's box.
    static let nameLine: CGFloat = 20
    /// A line under a line (the tally, the subagents, a needs-you detail).
    static let subline: CGFloat = 16
    static let mark: CGFloat = 12
    static let dot: CGFloat = 6
    /// Between the mark, the glyph and the words.
    static let glyphGap: CGFloat = 8
    /// How far a batch thread steps in under its master.
    static let step: CGFloat = 16
    /// Where a line's words begin: the mark, the glyph and the two gaps.
    static let textEdge: CGFloat = mark + glyphGap + mark + glyphGap
    /// The fold that follows the cards starts this far below them.
    static let foldGap: CGFloat = 16
    /// The ellipsis' hit area grows this far past its glyph on every side: a
    /// 17 pt glyph reaches 45 pt.
    static let menuSlop: CGFloat = 14
}

/// The project shell's thread strip, the desktop's title-bar strip
/// (ThreadHeaderStrip.tsx): a 40 pt live row of 28 pt chips, 2 pt apart, and
/// at regular width a 32 pt shelf row of 24 pt chips.
enum StripMetrics {
    static let row: CGFloat = 40
    static let shelfRow: CGFloat = 32
    static let chip: CGFloat = 28
    static let shelfChip: CGFloat = 24
    static let chipPadding: CGFloat = 12
    static let shelfPadding: CGFloat = 8
    static let chipGap: CGFloat = 2
    /// The one glyph slot: the type glyph at rest, the status mark in its place.
    static let glyph: CGFloat = 14
    static let shelfGlyph: CGFloat = 12
    static let glyphGap: CGFloat = 8
    static let shelfGlyphGap: CGFloat = 6
    static let chipMax: CGFloat = 224
    static let shelfTitleMax: CGFloat = 160
    /// A status dot inside the 14 pt slot.
    static let dot: CGFloat = 7
}

/// A one-pixel rule in `separator`: horizontal, inset from the leading edge
/// to the text edge; or vertical (`axis: .vertical`), the full height, between
/// two panes side by side.
struct Hairline: View {
    var inset: CGFloat = 0
    var axis: Axis = .horizontal
    @Environment(\.displayScale) private var scale

    /// The rule's thickness: one device pixel.
    static func thickness(scale: CGFloat) -> CGFloat { 1 / scale }

    var body: some View {
        switch axis {
        case .horizontal:
            Edge.border
                .frame(height: Self.thickness(scale: scale))
                .padding(.leading, inset)
        case .vertical:
            Edge.border
                .frame(width: Self.thickness(scale: scale))
                .padding(.top, inset)
        }
    }
}

extension View {
    /// A list row's separator starts at `offset` from the row's leading edge,
    /// the text edge, never under the status mark.
    func separatorAtTextEdge(_ offset: CGFloat = Layout.rowTextEdge) -> some View {
        alignmentGuide(.listRowSeparatorLeading) { $0[.leading] + offset }
    }

    /// A one-pixel ring in `separator` (or `color`) just inside `shape`.
    func hairlineBorder(_ shape: some InsettableShape, color: Color = Edge.border) -> some View {
        modifier(HairlineBorder(shape: shape, color: color))
    }

    /// A layer that floats and is not glass (a card over content): the
    /// popover ground, a hairline ring and the overlay shadow in both themes.
    func raised(radius: CGFloat = Radius.field) -> some View {
        modifier(Raised(radius: radius))
    }
}

private struct HairlineBorder<S: InsettableShape>: ViewModifier {
    let shape: S
    let color: Color
    @Environment(\.displayScale) private var scale

    func body(content: Content) -> some View {
        content.overlay(shape.strokeBorder(color, lineWidth: 1 / scale).allowsHitTesting(false))
    }
}

private struct Raised: ViewModifier {
    let radius: CGFloat

    func body(content: Content) -> some View {
        content
            .background(Surface.popover, in: RoundedRectangle.corner(radius))
            .hairlineBorder(RoundedRectangle.corner(radius))
            .shadow(color: OverlayShadow.near.color, radius: OverlayShadow.near.radius, y: OverlayShadow.near.y)
            .shadow(color: OverlayShadow.far.color, radius: OverlayShadow.far.radius, y: OverlayShadow.far.y)
    }
}

/// The desktop's `--shadow-overlay`, the one shadow a floating layer casts,
/// as two SwiftUI shadows: a tight one for the edge and a wide one for the
/// lift. CSS's negative spread has no SwiftUI form, so each blur is the
/// CSS blur less its spread, halved, and each colour a little lighter.
struct OverlayShadow {
    let color: Color
    let radius: CGFloat
    let y: CGFloat

    /// `0 2px 6px -2px`: black 30 % in dark, slate 10 % in light.
    static let near = OverlayShadow(color: Color(token: TokenValue(dark: TokenColor(0x000000, alpha: 0.24), light: TokenColor(0x0f172a, alpha: 0.08))), radius: 2, y: 2)
    /// `0 8px 24px -8px` in dark (black 50 %), `0 12px 32px -12px` in light (slate 22 %).
    static let far = OverlayShadow(color: Color(token: TokenValue(dark: TokenColor(0x000000, alpha: 0.36), light: TokenColor(0x0f172a, alpha: 0.16))), radius: 8, y: 10)
}

/// The desktop's raised button (`--raise-*` in index.css), on the phone: a
/// 1 pt lip of light along the top inside edge and a hairline edge around
/// it, per kind and theme. No drop: nothing docked casts a shadow.
enum Raise {
    static let primaryLip = Color(token: TokenValue(dark: TokenColor(0xffffff, alpha: 0.95), light: TokenColor(0xffffff, alpha: 0.14)))
    static let secondaryLip = Color(token: TokenValue(dark: TokenColor(0xffffff, alpha: 0.12), light: TokenColor(0xffffff, alpha: 0.9)))
    static let destructiveLip = Color(token: TokenValue(dark: TokenColor(0xffffff, alpha: 0.16), light: TokenColor(0xffffff, alpha: 0.16)))
    /// Black 40 % in dark; the primary mixed 40 % toward black in light.
    static let primaryEdge = Color(token: TokenValue(dark: TokenColor(0x000000, alpha: 0.4), light: TokenColor(0x0d0e12)))
    static let secondaryEdge = Color(token: TokenValue(dark: TokenColor(0x000000, alpha: 0.35), light: TokenColor(0x000000, alpha: 0.06)))
    /// Black 35 % in dark; the destructive mixed 30 % toward black in light.
    static let destructiveEdge = Color(token: TokenValue(dark: TokenColor(0x000000, alpha: 0.35), light: TokenColor(0x821414)))
}

/// The transcript's type, the desktop's ladder on iOS text styles
/// (`TranscriptScale` in the client package holds the numbers): prose 15 on
/// 22, lines 13 on 20, details 12 on 16, code in mono. Each size scales with
/// Dynamic Type relative to its style and its line box keeps its ratio, so
/// nothing clips at an accessibility size. A view names a token,
/// `.transcriptType(.line)`, and never a size.
enum TranscriptType {
    static let prose = TranscriptScale.prose
    static let line = TranscriptScale.line
    static let detail = TranscriptScale.detail
    static let code = TranscriptScale.code
    static let rowCode = TranscriptScale.rowCode
    static let proseH1 = TranscriptScale.proseH1
    static let proseH2 = TranscriptScale.proseH2
    static let proseH3 = TranscriptScale.proseH3
    static let document = TranscriptScale.document
    static let documentH1 = TranscriptScale.documentH1
    static let documentH2 = TranscriptScale.documentH2
    static let documentH3 = TranscriptScale.documentH3
}

/// The transcript's lengths (`TranscriptLengths` in the client package):
/// rows, gaps, radii, the bubble, the column and the composer's.
enum TranscriptMetrics {
    /// A row's minimum height, never a fixed frame: a row grows with its
    /// type at a large Dynamic Type size instead of clipping it.
    static let line = CGFloat(TranscriptLengths.line)
    /// A table row's minimum height, as `line`.
    static let tableRow = CGFloat(TranscriptLengths.tableRow)
    static let glyphSlot = CGFloat(TranscriptLengths.glyphSlot)
    /// The line type's line box: a notice's glyph sits centred in its first line.
    static let glyphLine = CGFloat(TranscriptScale.line.lineHeight)
    static let glyphGap = CGFloat(TranscriptLengths.glyphGap)
    static let wordGap = CGFloat(TranscriptLengths.wordGap)
    static let afterValue = CGFloat(TranscriptLengths.afterValue)
    static let tableInset = CGFloat(TranscriptLengths.tableInset)
    static let tableRadius = CGFloat(TranscriptLengths.tableRadius)
    static let bodyRadius = CGFloat(TranscriptLengths.bodyRadius)
    static let bodyInset = CGFloat(TranscriptLengths.bodyInset)
    static let bodyGap = CGFloat(TranscriptLengths.bodyGap)
    static let outputCap = CGFloat(TranscriptLengths.outputCap)
    static let stepDot = CGFloat(TranscriptLengths.stepDot)
    static let bubbleRadius = CGFloat(TranscriptLengths.bubbleRadius)

    enum Gap {
        static let first = CGFloat(TranscriptLengths.gapFirst)
        static let turn = CGFloat(TranscriptLengths.gapTurn)
        static let reply = CGFloat(TranscriptLengths.gapReply)
        static let block = CGFloat(TranscriptLengths.gapBlock)
        static let line = CGFloat(TranscriptLengths.gapLine)
        static let closing = CGFloat(TranscriptLengths.gapClosing)
        static let last = CGFloat(TranscriptLengths.gapLast)
    }

    static let bubbleMaxShare = CGFloat(TranscriptLengths.bubbleMaxShare)
    static let bubblePadding = EdgeInsets(
        top: CGFloat(TranscriptLengths.bubblePaddingV), leading: CGFloat(TranscriptLengths.bubblePaddingH),
        bottom: CGFloat(TranscriptLengths.bubblePaddingV), trailing: CGFloat(TranscriptLengths.bubblePaddingH)
    )
    static let column = CGFloat(TranscriptLengths.column)
    static let documentColumn = CGFloat(TranscriptLengths.documentColumn)
    static let slot = CGFloat(TranscriptLengths.slot)
    static let composerRow = CGFloat(TranscriptLengths.composerRow)
    static let composerControl = CGFloat(TranscriptLengths.composerControl)
    static let composerBox = CGFloat(TranscriptLengths.composerBox)
    static let hitArea = CGFloat(TranscriptLengths.hitArea)
}

/// The composer's box, the desktop's (`ComposerHeight` in the client
/// package): one glass shape at the field radius, `+` and the button as
/// 28 pt controls 6 pt from its sides and 8 pt from its top and bottom
/// inside a 1 pt ring (counted on iOS 26 too, so the empty box is 46 pt
/// on either side of the availability check), the field in the prose type
/// 3 pt inside its line. The slot above it is 28 pt.
enum ComposerMetrics {
    static let radius = CGFloat(ComposerHeight.radius)
    /// From the box's outer edge to a control: the gap and the ring.
    static let inset = CGFloat(ComposerHeight.side + ComposerHeight.ring)
    static let edge = CGFloat(ComposerHeight.edge + ComposerHeight.ring)
    static let fieldPad = CGFloat(ComposerHeight.fieldPad)
    static let gap = CGFloat(ComposerHeight.gap)
    /// `+` and the button: 28 pt at the default text size; read it through
    /// `@ScaledMetric(relativeTo: .subheadline)` and `side(_:)`.
    static let control = TranscriptMetrics.composerControl
    /// A control at the text size in use, grown with the prose type up to the 44 pt touch.
    static func side(_ scaled: CGFloat) -> CGFloat { CGFloat(ComposerHeight.control(scaled: Double(scaled))) }
    /// What a control's touch reaches beyond its side on each side, to 44.
    static func hitOutset(_ side: CGFloat) -> CGFloat { CGFloat(ComposerHeight.hitOutset(control: Double(side))) }
    /// The glyphs stop growing here, where they still sit inside a 44 pt control.
    static let glyphCap = DynamicTypeSize.accessibility1
    static let maxLines = ComposerHeight.maxLines
    static let slot = TranscriptMetrics.slot
    /// Between the slot and the box.
    static let slotGap = TranscriptMetrics.Gap.line
    /// The row under the box: 24 pt, 4 pt under it (`ComposerRow`), its
    /// controls' touch reaching 44 pt; the context meter's ring.
    static let row = CGFloat(ComposerRow.height)
    static let rowGap = CGFloat(ComposerRow.gap)
    static let rowHitOutset = (TranscriptMetrics.hitArea - CGFloat(ComposerRow.height)) / 2
    static let ring = TranscriptMetrics.glyphSlot
    static let ringStroke: CGFloat = 2
    /// The ring's track under its arc.
    static let ringTrack = 0.25
    /// The draft row's name field never narrows below two touch widths, so its placeholder reads.
    static let titleMin = TranscriptMetrics.hitArea * 2
}

extension TypeSpec.Style {
    var textStyle: Font.TextStyle {
        switch self {
        case .subheadline: .subheadline
        case .footnote: .footnote
        case .caption: .caption
        case .callout: .callout
        }
    }
    var uiTextStyle: UIFont.TextStyle {
        switch self {
        case .subheadline: .subheadline
        case .footnote: .footnote
        case .caption: .caption1
        case .callout: .callout
        }
    }
}

extension TypeSpec.Weight {
    var font: Font.Weight {
        switch self {
        case .regular: .regular
        case .medium: .medium
        case .semibold: .semibold
        }
    }

    var uiFont: UIFont.Weight {
        switch self {
        case .regular: .regular
        case .medium: .medium
        case .semibold: .semibold
        }
    }
}

extension View {
    /// One transcript type token: its scaled size, weight, design, tracking
    /// and line box. `weight` overrides the token's (a title in medium).
    func transcriptType(_ spec: TypeSpec, weight: TypeSpec.Weight? = nil) -> some View {
        modifier(TranscriptTypeModifier(spec: spec, weight: weight ?? spec.weight))
    }
}

extension View {
    /// The token's scaled font alone, for a glyph beside the text: no
    /// tracking and no line box.
    func transcriptFont(_ spec: TypeSpec, weight: TypeSpec.Weight? = nil) -> some View {
        modifier(TranscriptFontModifier(spec: spec, weight: weight ?? spec.weight))
    }
}

private struct TranscriptFontModifier: ViewModifier {
    let spec: TypeSpec
    let weight: TypeSpec.Weight
    @ScaledMetric private var size: CGFloat

    init(spec: TypeSpec, weight: TypeSpec.Weight) {
        self.spec = spec
        self.weight = weight
        _size = ScaledMetric(wrappedValue: spec.size, relativeTo: spec.style.textStyle)
    }

    func body(content: Content) -> some View {
        content.font(.system(size: size, weight: weight.font, design: spec.mono ? .monospaced : .default))
    }
}

extension TypeSpec {
    /// The token as a font at its default size, for an `AttributedString`
    /// run or a `Text` concatenation; a view uses `.transcriptType` instead,
    /// which also scales and sets the line box.
    var font: Font {
        .system(size: size, weight: weight.font, design: mono ? .monospaced : .default)
    }

    /// The token as a font scaled to `typeSize` the way `.transcriptType`
    /// scales it, for a run inside a scaled paragraph (inline code). Kept
    /// per token and size (`ScaledFonts`): a scroll asks it for every block.
    @MainActor
    func scaledFont(_ typeSize: DynamicTypeSize) -> Font {
        ScaledFonts.font(self, typeSize)
    }
}

/// The fonts and line boxes a body would make again on every pass, made once
/// per token and text size: no trait collection, font metrics or `UIFont`
/// while the transcript scrolls.
@MainActor
private enum ScaledFonts {
    private struct Key: Hashable {
        let style: TypeSpec.Style
        let size: Double
        let weight: TypeSpec.Weight
        let mono: Bool
        let typeSize: DynamicTypeSize
    }

    private struct LineKey: Hashable {
        let size: CGFloat
        let weight: TypeSpec.Weight
        let mono: Bool
    }

    private static var fonts: [Key: Font] = [:]
    private static var lines: [LineKey: CGFloat] = [:]

    static func font(_ spec: TypeSpec, _ typeSize: DynamicTypeSize) -> Font {
        let key = Key(style: spec.style, size: spec.size, weight: spec.weight, mono: spec.mono, typeSize: typeSize)
        if let font = fonts[key] { return font }
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))
        let scaled = UIFontMetrics(forTextStyle: spec.style.uiTextStyle).scaledValue(for: spec.size, compatibleWith: traits)
        let font = Font.system(size: scaled, weight: spec.weight.font, design: spec.mono ? .monospaced : .default)
        fonts[key] = font
        return font
    }

    /// The natural line of the system font at an already scaled `size`.
    static func naturalLine(size: CGFloat, weight: TypeSpec.Weight, mono: Bool) -> CGFloat {
        let key = LineKey(size: size, weight: weight, mono: mono)
        if let line = lines[key] { return line }
        let line = (mono
            ? UIFont.monospacedSystemFont(ofSize: size, weight: weight.uiFont)
            : UIFont.systemFont(ofSize: size, weight: weight.uiFont)).lineHeight
        lines[key] = line
        return line
    }
}

private struct TranscriptTypeModifier: ViewModifier {
    let spec: TypeSpec
    let weight: TypeSpec.Weight
    @ScaledMetric private var size: CGFloat

    init(spec: TypeSpec, weight: TypeSpec.Weight) {
        self.spec = spec
        self.weight = weight
        _size = ScaledMetric(wrappedValue: spec.size, relativeTo: spec.style.textStyle)
    }

    func body(content: Content) -> some View {
        let box = spec.lineHeight(atSize: size)
        let styled = content
            .font(.system(size: size, weight: weight.font, design: spec.mono ? .monospaced : .default))
            .tracking(spec.tracking * size)
        if #available(iOS 26.0, *) {
            styled.lineHeight(.exact(points: box))
        } else {
            let natural = ScaledFonts.naturalLine(size: size, weight: weight, mono: spec.mono)
            let spacing = spec.lineSpacing(atSize: size, fontLine: natural)
            // Line spacing goes between lines only; half above and half below
            // give a single line the same box.
            styled.lineSpacing(spacing).padding(.vertical, spacing / 2)
        }
    }
}
