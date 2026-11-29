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

extension View {
    /// The screen's title in the title recipe, beside its `.navigationTitle`
    /// (which the back button's history, VoiceOver and the Duo's vertical
    /// bar read): an inline bar, no large title anywhere.
    func tcTitle<S: StringProtocol>(_ title: S) -> some View {
        modifier(TitleModifier(title: String(title)))
    }

    /// A title that opens a menu (a workspace's switcher): the whole leading
    /// title is the menu's label, with a 13 pt chevron in muted 6 pt after
    /// the words and no disc. It takes the place of `.toolbarTitleMenu`;
    /// `.navigationTitle` stays for Back's history and VoiceOver.
    func tcTitle<M: View>(_ title: String, @ViewBuilder menu: () -> M) -> some View {
        modifier(TitleMenuModifier(title: title, menu: menu()))
    }

    /// A plain list on the column's ground: the scroll background hidden, no
    /// rules between rows (each row says so with `tcRow`), rows 44 pt at least.
    func tcList() -> some View {
        modifier(ListGround())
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

    /// A swipe action's one neutral fill; a destructive action keeps its role
    /// and takes none.
    func tcSwipe() -> some View {
        tint(Tint.swipe)
    }
}

private struct TitleModifier: ViewModifier {
    let title: String

    func body(content: Content) -> some View {
        if TitleBar.leading {
            content
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) { TitleText(title: title) }
                        .sharedBackgroundVisibility(.hidden)
                }
        } else {
            content.navigationBarTitleDisplayMode(.inline)
        }
    }
}

private struct TitleMenuModifier<M: View>: ViewModifier {
    let title: String
    let menu: M

    func body(content: Content) -> some View {
        if TitleBar.leading {
            content
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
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
                    .sharedBackgroundVisibility(.hidden)
                }
        } else {
            content
                .navigationBarTitleDisplayMode(.inline)
                .toolbarTitleMenu { menu }
        }
    }
}

/// The title recipe as an item: `headline` semibold, tracked, one line.
private struct TitleText: View {
    let title: String

    var body: some View {
        Text(title)
            .textStep(.screen)
            .lineLimit(1)
            // The bar gives a leading item only its content's ideal width when it asks for it: without this the title was cut to "H…".
            .fixedSize(horizontal: true, vertical: false)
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
    @Environment(\.columnGround) private var ground

    func body(content: Content) -> some View {
        content
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(ground.color.ignoresSafeArea())
            .environment(\.defaultMinListRowHeight, Layout.rowHeight)
            .listSectionSpacing(0)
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
            .listRowInsets(Layout.rowInsets)
            .environment(\.washReachesRow, true)
            .listRowBackground(background)
            .listRowSeparator(look == .ruled ? .visible : .hidden)
            .listRowSeparatorTint(Edge.border)
            // No rule under a section's last row, none above its first.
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
    let title: String
    var branch: String?
    var worktree = false
    let trailing: Trailing
    @Environment(\.columnGround) private var ground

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
                .lineLimit(1)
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
            trailing
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.top, Layout.headingAbove)
        .padding(.bottom, Layout.headingBelow)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ground.color)
        .listRowInsets(EdgeInsets())
        .textCase(nil)
        .accessibilityAddTraits(.isHeader)
    }
}

extension SectionHeader where Trailing == EmptyView {
    init(_ title: String, branch: String? = nil, worktree: Bool = false) {
        self.init(title, branch: branch, worktree: worktree) { EmptyView() }
    }
}

/// The same heading over a group on a page (Settings, a sheet, a detail):
/// `footnote` medium in muted, sentence case, 24 pt above it, on the text edge.
struct GroupHeader<Trailing: View>: View {
    let title: String
    let trailing: Trailing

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
            trailing
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.top, Layout.headingAbove)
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

    init(_ title: String, detail: String? = nil, @ViewBuilder control: () -> Control) {
        self.title = title
        self.detail = detail
        self.control = control()
    }

    var body: some View {
        HStack(alignment: .center, spacing: 0) {
            // The words take their width first; a long value then wraps beside them.
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .textStep(.title)
                if let detail {
                    Text(detail)
                        .textStep(.meta)
                }
            }
            .layoutPriority(1)
            Spacer(minLength: Layout.pageRowGap)
            control
        }
        .padding(.vertical, Layout.pageRowVertical)
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
        // One VoiceOver stop: the title and the line, with the control's value and its action.
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}

/// The end of a value row or a choice row: the value in muted and the
/// chevron, or the tick.
struct PageRowEnd: View {
    var value: String?
    var chevron = false
    var checked: Bool?

    var body: some View {
        HStack(spacing: ButtonMetrics.glyphGap) {
            if let value {
                Text(value)
                    .textStep(.title, tint: Ink.muted)
                    .lineLimit(3)
                    .multilineTextAlignment(.trailing)
                    .fixedSize(horizontal: false, vertical: true)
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
    }

    /// A choice in a set: the tick at the end when chosen.
    init(_ title: String, detail: String? = nil, checked: Bool) {
        self.init(title, detail: detail) { PageRowEnd(checked: checked) }
        chosen = checked
    }
}

extension View {
    /// A field (the desktop's input): a 1 pt `input` edge on no fill at the
    /// field corner, its words 12 pt in, 44 pt tall. The field's focus stays
    /// the caller's own: pass `focused:` from the caller's focus binding
    /// (`.tcField(focused: field == .name)`) and the edge takes `accent` while
    /// it holds the caret; with no `focused:` the edge stays `input`.
    func tcField(focused: Bool? = nil) -> some View {
        modifier(FieldModifier(focused: focused == true))
    }
}

private struct FieldModifier: ViewModifier {
    let focused: Bool

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, Layout.fieldPadding)
            .frame(minHeight: Layout.rowHeight)
            .overlay {
                RoundedRectangle.corner(Radius.field)
                    .strokeBorder(focused ? Tint.accent : Edge.input, lineWidth: 1)
                    .allowsHitTesting(false)
            }
    }
}
