import SwiftUI
import UIKit

/// Which ground a column wears (docs/IOS-DESIGN.md "Visual system", rule 2).
/// A column that stands beside content (the open Duo's sidebar) wears
/// `sidebar` and its containers rest on `sidebar-group` with no edge; a
/// phone's one column wears `background` and a container there is the
/// desktop's card; a sheet rests on `popover`. `ShellSplit` sets it for each
/// column, `tcSheet` inside every sheet; the kit reads it, screens rarely do.
enum ColumnGround: Sendable, Hashable {
    case page
    case sidebar
    case popover

    var color: Color {
        switch self {
        case .page: Surface.background
        case .sidebar: Surface.sidebar
        case .popover: Surface.popover
        }
    }
}

extension EnvironmentValues {
    @Entry var columnGround: ColumnGround = .page
}

/// How a list row draws (`tcRow`): bare on navigation lists; with a hairline
/// under it from the text edge on settings and tables (`ruled`); with the
/// selected step behind it in the split poses (`selected`).
enum RowLook: Hashable, Sendable {
    case plain
    case ruled
    case selected(Bool)
    /// Bare and edge to edge: no inset at all, the content pads itself to the text edge (a note that may
    /// stand as a row or as a section's footer, `SectionNote`).
    case full
}

/// Where a screen's title is drawn (`tcTitle`). One switch, so the Mac's
/// spike can move every title at once. `false` (the default): the bar's own
/// inline title, drawn in the title recipe by the bar's appearance
/// (`BarTitle.apply`), so a screen's `principal` item, its `toolbarTitleMenu`,
/// the back button's history, VoiceOver and the Duo's vertical bar all keep
/// the system's title. `true`: the title as an item at the bar's leading edge,
/// the system's own title drawn clear (its menu then has no visible anchor).
enum TitleBar {
    static let leading = true
}

/// A swipe action's fill (`tcSwipe`).
enum SwipeKind {
    case neutral
    case destructive
}

extension View {
    /// The screen's title in the title recipe, beside its `.navigationTitle`
    /// (which the back button's history, VoiceOver and the Duo's vertical
    /// bar read): an inline bar, no large title anywhere.
    func tcTitle<S: StringProtocol>(_ title: S) -> some View {
        modifier(TitleModifier(title: String(title)))
    }

    /// The same, at the leading edge even in a sheet: for a page whose bar's
    /// middle holds a control of its own (a segmented Edit / Preview, a strip),
    /// which a centred title would push out (council 1).
    func tcTitle<S: StringProtocol>(_ title: S, leading: Bool) -> some View {
        modifier(TitleModifier(title: String(title), forceLeading: leading))
    }

    /// The title of a page that a cover may open: Close stands before it where `close` is given, as Back does on a
    /// pushed page. One toolbar for both: the bar puts an outer modifier's items first.
    func tcTitle<S: StringProtocol>(_ title: S, close: (@MainActor () -> Void)?) -> some View {
        modifier(TitleModifier(title: String(title), close: close))
    }

    /// A title that opens a menu (a workspace's switcher): the whole leading
    /// title is the menu's label, with a 13 pt chevron in muted 6 pt after
    /// the words and no disc. It takes the place of `.toolbarTitleMenu`;
    /// `.navigationTitle` stays for Back's history and VoiceOver.
    func tcTitle<M: View>(_ title: String, @ViewBuilder menu: () -> M) -> some View {
        modifier(TitleMenuModifier(title: title, menu: menu()))
    }

    /// The same title, a menu only while `opensMenu` (a workspace's switcher
    /// once there is another to switch to): one modifier either way, so the
    /// screen under it keeps its identity when the menu comes or goes.
    func tcTitle<M: View>(_ title: String, opensMenu: Bool, @ViewBuilder menu: () -> M) -> some View {
        modifier(TitleMenuModifier(title: title, menu: menu(), opensMenu: opensMenu))
    }

    /// A plain list on the column's ground: the scroll background hidden, no
    /// rules between rows (each row says so with `tcRow`), rows 44 pt at least.
    /// `minRowHeight` replaces that floor for a list whose rows size
    /// themselves (a transcript passes 0).
    func tcList(minRowHeight: CGFloat? = nil) -> some View {
        modifier(ListGround(minRowHeight: minRowHeight ?? Layout.rowHeight))
    }

    /// A screen that is not a `List`: the column's ground behind it, to the edges.
    func tcGround() -> some View {
        modifier(ScreenGround())
    }

    /// One list row's root: the cell's own background cleared, no vertical
    /// inset, the text edge either side, and its rule (none, or a hairline
    /// from the text edge), or the selected step in a column beside content.
    func tcRow(_ look: RowLook = .plain) -> some View {
        modifier(RowModifier(look: look))
    }

    /// A container on a page (`card` with a hairline) or on the sidebar's
    /// ground (`sidebar-group`, no edge), at the field corner.
    func tcGroup() -> some View {
        modifier(GroupModifier())
    }

    /// A section's footer on the column's ground: edge to edge with its own
    /// pad to the text edge, opaque, its ground reaching a point up over the
    /// rule the section's last row draws. A plain list's footer otherwise
    /// falls to the system's own footer ground, black in dark (council 1:
    /// Review's hours note, Digest settings' note).
    func tcFooter() -> some View {
        modifier(FooterGround())
    }

    /// A swipe action's fill: the one neutral fill, or red for a destructive
    /// action (which keeps its role). The system fills a swipe action with the
    /// environment's tint, the root's primary, even over a destructive role:
    /// a destructive one drew black in light (batch 3), so it names its red.
    func tcSwipe(_ kind: SwipeKind = .neutral) -> some View {
        tint(kind == .destructive ? Tint.destructive : Tint.swipe)
    }
}

/// Where the drawn title stands: at the leading edge on a screen; centred in
/// a sheet (`ColumnGround.popover`), so its bar reads Cancel, the title, the verb.
private func titlePlacement(_ ground: ColumnGround) -> ToolbarItemPlacement {
    ground == .popover ? .principal : .topBarLeading
}

private struct TitleModifier: ViewModifier {
    let title: String
    var forceLeading = false
    var close: (@MainActor () -> Void)?
    @Environment(\.columnGround) private var ground

    func body(content: Content) -> some View {
        if TitleBar.leading {
            content
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    if let close { ToolbarItem(placement: .topBarLeading) { CoverClose(close: close) } }
                    ToolbarItem(placement: forceLeading ? .topBarLeading : titlePlacement(ground)) { TitleText(title: title, centred: !forceLeading && ground == .popover) }
                        .sharedBackgroundVisibility(.hidden)
                }
        } else {
            content
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { if let close { ToolbarItem(placement: .topBarLeading) { CoverClose(close: close) } } }
        }
    }
}

private struct CoverClose: View {
    let close: @MainActor () -> Void

    var body: some View {
        Button("Close", icon: .xmark) { close() }
            .labelStyle(.iconOnly)
            .accessibilityIdentifier("cover-close")
    }
}

private struct TitleMenuModifier<M: View>: ViewModifier {
    let title: String
    let menu: M
    var opensMenu = true
    @Environment(\.columnGround) private var ground

    func body(content: Content) -> some View {
        if TitleBar.leading {
            content
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: titlePlacement(ground)) {
                        if opensMenu {
                            titleMenu
                        } else {
                            TitleText(title: title, centred: ground == .popover)
                        }
                    }
                    .sharedBackgroundVisibility(.hidden)
                }
        } else if opensMenu {
            content
                .navigationBarTitleDisplayMode(.inline)
                .toolbarTitleMenu { menu }
        } else {
            content.navigationBarTitleDisplayMode(.inline)
        }
    }

    private var titleMenu: some View {
        Menu {
            menu
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: Layout.titleChevronGap) {
                TitleText(title: title)
                Glyph(.chevronDown, size: .small)
                    .foregroundStyle(Ink.muted)
            }
            .contentShape(Rectangle())
        }
        .menuIndicator(.hidden)
        .accessibilityLabel(title)
    }
}

/// The title recipe as an item: `headline` semibold, tracked, one line.
private struct TitleText: View {
    let title: String
    /// Centred in a sheet's bar: the bar gives it the room between Cancel and the verb, and a long one ends in "…" there.
    var centred = false

    var body: some View {
        Text(title)
            .textStep(.screen)
            .lineLimit(1)
            // The bar gives a leading item only its content's ideal width when it asks for it: without the fixed size
            // the title was cut to "H…". Its ideal width up to the bar's measure, so a long one truncates there
            // instead of running under the trailing buttons.
            .frame(maxWidth: centred ? nil : Layout.barTitleMax, alignment: .leading)
            .fixedSize(horizontal: !centred, vertical: false)
            .layoutPriority(1)
            .accessibilityHidden(true)
    }
}

/// The bar's own title in the title recipe: `headline` semibold, tracked
/// −0.01 of its size, in `foreground` (clear when `TitleBar.leading` draws it
/// as an item). UIKit's appearance proxy, set once before the first window
/// (`Caret.accent` calls it), so no screen styles its title.
enum BarTitle {
    static func apply() {
        // The headline at the default text size, scaled to the size in use by its metrics.
        let base = UIFont.preferredFont(forTextStyle: .headline, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large))
        let semibold = UIFont.systemFont(ofSize: base.pointSize, weight: .semibold)
        let scaled = UIFontMetrics(forTextStyle: .headline).scaledFont(for: semibold)
        let ink = TitleBar.leading ? UIColor.clear : UIColor(token: TokenValues.foreground)
        UINavigationBar.appearance().titleTextAttributes = [
            .font: scaled,
            .kern: TextStep.screen.tracking * scaled.pointSize,
            .foregroundColor: ink,
        ]
    }
}

private struct ListGround: ViewModifier {
    let minRowHeight: CGFloat
    @Environment(\.columnGround) private var ground

    func body(content: Content) -> some View {
        content
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(ground.color.ignoresSafeArea())
            .environment(\.defaultMinListRowHeight, minRowHeight)
            // A list that opens on a heading puts it `headingAbove - sectionGap` under the bar, where an opening row's words
            // sit: no system minimum header height adds to it.
            .environment(\.defaultMinListHeaderHeight, 0)
            // The gap between sections; a heading in this list pads only the rest of `headingAbove` (Tokens.swift).
            .listSectionSpacing(Layout.sectionGap)
            .environment(\.listSectionGap, Layout.sectionGap)
    }
}

private struct FooterGround: ViewModifier {
    @Environment(\.columnGround) private var ground

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Layout.textEdge)
            .padding(.vertical, Layout.footerVertical)
            .background(ground.color.padding(.top, -Layout.ruleCover))
            .listRowInsets(EdgeInsets())
            .listRowBackground(ground.color)
            .textCase(nil)
    }
}

private struct ScreenGround: ViewModifier {
    @Environment(\.columnGround) private var ground

    func body(content: Content) -> some View {
        content.background(ground.color.ignoresSafeArea())
    }
}

private struct RowModifier: ViewModifier {
    let look: RowLook
    @Environment(\.columnGround) private var ground

    func body(content: Content) -> some View {
        content
            .listRowInsets(look == .full ? EdgeInsets() : Layout.rowInsets)
            .environment(\.washReachesRow, true)
            .listRowBackground(background)
            // Rules between ruled rows only: the system's separator under a ruled row, from the text edge (the
            // row's content starts there), none above a section's first row and none under its last (the section
            // separator hidden). A row drawn after a ruled row in the same section (a note) gets the rule above
            // it: `SectionNote` covers it; a navigation row is `.plain`, bare. (Taste round 2 drew the rule at each
            // row's top and covered the first with the heading's ground; the heading draws under the cell, so the
            // first row showed its rule: m0-work-settings-light.)
            .listRowSeparator(look == .ruled ? .visible : .hidden)
            .listRowSeparatorTint(Edge.border)
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
            .listSectionSeparator(.hidden)
    }

    @ViewBuilder
    private var background: some View {
        // Only a column beside content shows what is chosen: on a phone's one column the row pushes, and the
        // chosen step would stay on it after Back.
        if case .selected(true) = look, ground == .sidebar {
            RoundedRectangle.corner(Radius.row)
                .fill(Surface.groupSelected)
                .padding(.horizontal, Layout.washInset)
        } else {
            Color.clear
        }
    }
}

private struct GroupModifier: ViewModifier {
    @Environment(\.columnGround) private var ground

    func body(content: Content) -> some View {
        switch ground {
        case .sidebar:
            content.background(Surface.group, in: RoundedRectangle.corner(Radius.field))
        case .page, .popover:
            content
                .background(Surface.card, in: RoundedRectangle.corner(Radius.field))
                .hairlineBorder(RoundedRectangle.corner(Radius.field))
        }
    }
}

/// A list section's heading (the desktop's): `footnote` medium in muted,
/// sentence case, 24 pt above it, on an opaque fill of the column's ground so
/// rows pass under it cleanly when it pins. Its branch, its worktree mark and
/// whatever trails (a count, a fold, a `+`) sit on the same line. In a
/// `List` it spans the row's full width (`listRowInsets` of zero) and pads
/// itself to the text edge.
struct SectionHeader<Trailing: View>: View {
    /// The list's own gap above a section (`tcList`): a heading in a list pads the rest of `headingAbove`; elsewhere, all of it.
    @Environment(\.listSectionGap) private var sectionGap
    let title: String
    var branch: String?
    var worktree = false
    let trailing: Trailing
    @Environment(\.columnGround) private var ground
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The heading's cap height at the size in use: its trailing action centres on the text's line.
    @ScaledMetric(relativeTo: .footnote) private var cap = GlyphMetrics.headingCap

    init(_ title: String, branch: String? = nil, worktree: Bool = false, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.branch = branch
        self.worktree = worktree
        self.trailing = trailing()
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: ButtonMetrics.glyphGap) {
            Text(title)
                .textStep(.heading)
                // A name longer than the line wraps at an accessibility text size, where a cut leaves a word of it.
                .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
            if worktree {
                MetaGlyph(.arrowTrianglePull, weight: .medium, label: "Worktree")
            }
            if let branch {
                Text(branch)
                    .textStep(.meta)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            Spacer(minLength: Layout.rowGap)
            // A trailing action (the Jobs heading's 44 pt `+`) centres on the heading's line: a button forwards
            // no baseline, so in a first-baseline stack its foot sat on the text's baseline, ~15 pt high.
            trailing.alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + cap / 2 }
        }
        .padding(.horizontal, Layout.textEdge)
        #if !TC_SHARE_EXTENSION
        // On an iPad's measured page the rows stand at the measure (the list's content margins) but a section's
        // header does not take them: it steps in by the measure's extra itself (0 off a measured page).
        .padOnly { $0.modifier(MeasuredHeaderInset()) }
        #endif
        .padding(.top, Layout.headingAbove - sectionGap)
        .padding(.bottom, Layout.headingBelow)
        .frame(maxWidth: .infinity, alignment: .leading)
        // Opaque: rows pass under it cleanly when it pins.
        .background(ground.color)
        .listRowInsets(EdgeInsets())
        .textCase(nil)
        .accessibilityAddTraits(.isHeader)
    }
}

#if !TC_SHARE_EXTENSION
/// The iPad's: a section header on a measured page steps in by the measure's extra (`pageMeasureExtra`,
/// Desk/PageMeasureModifier.swift), so it starts on the rows' edge.
private struct MeasuredHeaderInset: ViewModifier {
    @Environment(\.pageMeasureExtra) private var extra

    func body(content: Content) -> some View {
        content.padding(.horizontal, extra)
    }
}
#endif

extension SectionHeader where Trailing == EmptyView {
    init(_ title: String, branch: String? = nil, worktree: Bool = false) {
        self.init(title, branch: branch, worktree: worktree) { EmptyView() }
    }
}

/// The same heading over a group on a page (Settings, a sheet, a detail):
/// `footnote` medium in muted, sentence case, 24 pt above it, on the text edge.
struct GroupHeader<Trailing: View>: View {
    /// The list's own gap above a section (`tcList`): a heading in a list pads the rest of `headingAbove`; elsewhere, all of it.
    @Environment(\.listSectionGap) private var sectionGap
    let title: String
    let trailing: Trailing
    /// The heading's cap height at the size in use: its trailing action centres on the text's line.
    @ScaledMetric(relativeTo: .footnote) private var cap = GlyphMetrics.headingCap

    init(_ title: String, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.trailing = trailing()
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: ButtonMetrics.glyphGap) {
            Text(title)
                .textStep(.heading)
                .lineLimit(1)
            Spacer(minLength: Layout.rowGap)
            // A trailing action (a 44 pt `+`) centres on the heading's line, not its foot on the baseline.
            trailing.alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + cap / 2 }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.top, Layout.headingAbove - sectionGap)
        .padding(.bottom, Layout.headingBelow)
        .listRowInsets(EdgeInsets())
        .textCase(nil)
        .accessibilityAddTraits(.isHeader)
    }
}

extension GroupHeader where Trailing == EmptyView {
    init(_ title: String) {
        self.init(title) { EmptyView() }
    }
}

/// A settings row (the desktop's `PageRow`): its title, one muted line under
/// it, one control at its end. Three forms: a control (a `Toggle` with its
/// label hidden, a `Menu`, a button), a value that leads somewhere (put the
/// row in a `NavigationLink` or a `Button`'s label), or a choice in a set
/// with the tick at its end.
struct PageRow<Control: View>: View {
    let title: String
    var detail: String?
    let control: Control
    /// A choice row that is chosen: VoiceOver reads it as selected.
    fileprivate(set) var chosen = false
    /// A row with a value: the value drops under the title when the two do not fit on one line. Its title and
    /// value's length in characters, nil without a value.
    fileprivate(set) var valueSpan: Int?
    /// Title and value this short fit side by side on the narrowest phone at every type size short of the
    /// accessibility sizes (about 12 pt a character at the largest, in 272 pt), so the row skips the second
    /// layout `ViewThatFits` costs.
    static var shortSpan: Int { 20 }
    @Environment(\.dynamicTypeSize) private var typeSize

    init(_ title: String, detail: String? = nil, @ViewBuilder control: () -> Control) {
        self.title = title
        self.detail = detail
        self.control = control()
    }

    /// A row whose value opens a menu (`MenuValue(value)` its label): it drops under the title as any value does.
    init(_ title: String, detail: String? = nil, value: String, @ViewBuilder menu: () -> Control) {
        self.init(title, detail: detail, control: menu)
        valueSpan = title.count + value.count
    }

    var body: some View {
        Group {
            if valueSpan != nil && typeSize.isAccessibilitySize {
                under
            } else if let valueSpan, valueSpan > Self.shortSpan {
                // One rule for every value row: beside the title while both fit on one line, else under it.
                ViewThatFits(in: .horizontal) {
                    beside.environment(\.pageRowValueLines, 1)
                    under
                }
            } else {
                beside.environment(\.pageRowValueLines, valueSpan == nil ? nil : 1)
            }
        }
        .padding(.vertical, Layout.pageRowVertical)
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
        // One VoiceOver stop: the title and the line, with the control's value and its action.
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .textStep(.title)
            if let detail {
                Text(detail)
                    .textStep(.meta)
            }
        }
    }

    private var beside: some View {
        HStack(alignment: .center, spacing: 0) {
            // The words take their width first; the control sits at the end.
            words.layoutPriority(1)
            Spacer(minLength: Layout.pageRowGap)
            control
        }
    }

    private var under: some View {
        VStack(alignment: .leading, spacing: 2) {
            words
            control.environment(\.pageRowValueUnder, true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension EnvironmentValues {
    /// A value row's value, beside its title: one line (the row drops it under the title past that).
    @Entry var pageRowValueLines: Int? = nil
    /// A value row's value, under its title: leading, up to three lines.
    @Entry var pageRowValueUnder = false
}

/// The end of a value row or a choice row: the value in muted and the
/// chevron, or the tick.
struct PageRowEnd: View {
    var value: String?
    var chevron = false
    var checked: Bool?
    @Environment(\.pageRowValueLines) private var lines
    @Environment(\.pageRowValueUnder) private var under

    var body: some View {
        HStack(spacing: ButtonMetrics.glyphGap) {
            if let value {
                Text(value)
                    .textStep(.title, tint: Ink.muted)
                    .lineLimit(lines ?? 3)
                    .multilineTextAlignment(under ? .leading : .trailing)
                    .fixedSize(horizontal: lines == 1, vertical: true)
            }
            if chevron {
                Glyph(.chevronRight, size: .small)
                    .foregroundStyle(Ink.faint)
                    .accessibilityHidden(true)
            }
            if checked == true {
                Glyph(.checkmark)
                    .foregroundStyle(Ink.foreground)
                    .accessibilityHidden(true)
            }
        }
    }
}

extension PageRow where Control == PageRowEnd {
    /// A row that leads somewhere, with its value and the chevron.
    init(_ title: String, detail: String? = nil, value: String? = nil, chevron: Bool = false) {
        self.init(title, detail: detail) { PageRowEnd(value: value, chevron: chevron) }
        valueSpan = value.map { title.count + $0.count }
    }

    /// A choice in a set: the tick at the end when chosen.
    init(_ title: String, detail: String? = nil, checked: Bool) {
        self.init(title, detail: detail) { PageRowEnd(checked: checked) }
        chosen = checked
    }
}

extension View {
    /// A field (the desktop's input): a 1 pt `input` edge on no fill at the
    /// field corner, its words 12 pt in and 6 from the top, at least 44 pt tall. The field's focus stays
    /// the caller's own: pass `focused:` from the caller's focus binding
    /// (`.tcField(focused: field == .name)`) and the edge takes `accent` while
    /// it holds the caret; with no `focused:` the edge stays `input`.
    /// `invalid: true` (a refused code, a bad address) draws it in `destructive`.
    func tcField(focused: Bool? = nil, invalid: Bool = false) -> some View {
        modifier(FieldModifier(focused: focused == true, invalid: invalid))
    }
}

private struct FieldModifier: ViewModifier {
    let focused: Bool
    /// The field holds what cannot be taken (a bad code, a bad address): the edge in `destructive`, over focus.
    let invalid: Bool

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, Layout.fieldPadding)
            // A field of several lines starts its words at the top: never on the edge.
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
            .overlay {
                RoundedRectangle.corner(Radius.field)
                    .strokeBorder(invalid ? Tint.destructive : focused ? Tint.accent : Edge.input, lineWidth: 1)
                    .allowsHitTesting(false)
            }
    }
}

extension EnvironmentValues {
    /// The gap `tcList` puts between sections; zero outside a list (a heading in a stack pads all of `headingAbove`).
    @Entry var listSectionGap: CGFloat = 0
}
