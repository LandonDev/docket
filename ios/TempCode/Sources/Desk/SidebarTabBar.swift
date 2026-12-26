import SwiftUI
import TempCodeClient

// The tab bar in the sidebar's foot (docs/IOS-DESIGN.md "iPad"). Where the system would float its tab bar as a pill
// over the top of an iPad's window (`TabChrome.foot`), its bar is hidden on every tab (`tabBarChrome`) and the same
// tabs, with the phone's glyphs, labels and order, stand in a glass capsule pinned at the foot of the sidebar column.
// `TabView`, its selection and the navigators stay as they are: a press here sets the same selection the system's bar
// did, so Work's press-again rule and every rule that hangs on a tab are untouched.

/// The switch for the foot. The spike (findings/ipad-ui/plan/spike.md §1 to §3) found the band comes back with the
/// bar hidden on each tab's content, Search keeps its field, focus, scopes and Return, and every tab is reached through
/// the selection: on. Off, the system's bar stays everywhere and nothing else changes.
enum TabFoot {
    static let enabled = true

    /// Where the tabs are drawn for this window: the pure rule, unless the foot is switched off.
    static func chrome(horizontal: SizeClass?, vertical: SizeClass?, systemBar: TabChrome.SystemBar) -> TabChrome {
        enabled ? TabChrome.of(horizontal: horizontal, vertical: vertical, systemBar: systemBar) : .system
    }
}

/// What the foot draws and where a press goes, published by RootView: the tab on screen, whether Work shows, and the
/// tab bar's own selection setter (which keeps Work's press-again rule).
struct TabFootSelection {
    var selected: AppTab
    var showsWork: Bool
    var select: (AppTab) -> Void
}

extension EnvironmentValues {
    /// The foot's selection; nil outside RootView. Read by `SidebarTabBar` alone, so a change of tab redraws the foot
    /// and nothing above it.
    @Entry var tabFoot: TabFootSelection? = nil
}

extension View {
    /// The foot under a sidebar column's page (`shows`: the tabs are the foot's and the window is split). Its rows
    /// scroll clear above it and it rides above the keyboard. On a phone nothing is installed (`DeskDevice.pad` is fixed
    /// for the launch); on an iPad the inset stays mounted through every size, with no content and no spacing, so
    /// zero high, while the foot does not stand. `mounted`, fixed for the page (a page of the detail column never wears
    /// a foot), keeps it off a page that could never show one.
    /// `shows` is read on an iPad alone (a phone gets the view back untouched and asks nothing).
    /// `pinned`, fixed for the page: its column draws the one foot itself (`sidebarFootPinned`), and the page keeps
    /// only the foot's room, so a push in the column slides its rows and never the tabs.
    @ViewBuilder
    func sidebarFoot(_ shows: @autoclosure () -> Bool, mounted: Bool = true, pinned: Bool = false) -> some View {
        if DeskDevice.pad, mounted {
            let shows = shows()
            safeAreaInset(edge: .bottom, spacing: 0) { if shows { SidebarTabBar(room: pinned) } }
        } else {
            self
        }
    }

    /// The one foot of a sidebar column whose pages push (`ShellSplit`'s stack), over the stack, where a push cannot
    /// move it; each page keeps its room with `sidebarFoot(_:mounted:pinned:)`. `split`: the window is split. On a
    /// phone nothing is installed.
    @ViewBuilder
    func sidebarFootPinned(split: @autoclosure () -> Bool) -> some View {
        if DeskDevice.pad {
            let split = split()
            overlay(alignment: .bottom) { SidebarFootPin(split: split) }
        } else {
            self
        }
    }
}

/// The pinned foot: it reads where the tabs are drawn itself, so a change of chrome redraws the foot and not the
/// column's stack. It stands under the rule each page keeps its room by (`FootTabs.shows`).
private struct SidebarFootPin: View {
    let split: Bool
    @Environment(\.tabChrome) private var tabChrome

    var body: some View {
        if FootTabs.shows(chrome: tabChrome, split: split, sidebarVisible: true) { SidebarTabBar() }
    }
}

/// The capsule of tabs at the foot of a sidebar column, put there by a bottom inset on each of the column's pages
/// (`SidebarButtonItem`), so the rows scroll clear above it and it rides above the keyboard.
/// `room`: the foot's room alone, laid out as the capsule is (so it is as tall at every text size) and never drawn,
/// pressed or read out: the page's part where its column pins the one foot (`sidebarFootPinned`).
struct SidebarTabBar: View {
    var room = false
    @Environment(\.tabFoot) private var foot

    var body: some View {
        if room {
            bar.hidden().allowsHitTesting(false).accessibilityHidden(true)
        } else {
            bar
        }
    }

    @ViewBuilder
    private var bar: some View {
        if let foot {
            let tabs = FootTabs.tabs(showsWork: foot.showsWork)
            HStack(spacing: 0) {
                ForEach(tabs, id: \.self) { tab in
                    FootTab(tab: tab, chosen: tab == foot.selected) { foot.select(tab) }
                }
            }
            .padding(FootTabs.inset)
            .tcGlass(in: Capsule(), interactive: true)
            .accessibilityElement(children: .contain)
            .accessibilityAddTraits(.isTabBar)
            .padding(.horizontal, FootTabs.side)
            .padding(.bottom, FootTabs.gap)
        }
    }
}

/// One tab: its glyph over its label, as the system's bar draws it under the kit (`TabBarLook`): the chosen one in
/// `foreground` on the bar's own pill, the rest in `muted`, one drawing either way (a choice shows by ink, never a
/// second drawing). The pill and the press are one fill (`FootTabStyle`).
private struct FootTab: View {
    let tab: AppTab
    let chosen: Bool
    let press: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: press) {
            VStack(spacing: FootTabs.labelGap) {
                // The icon RootView's `Tab` names, at its drawing's own size, as the system's bar draws it.
                Image(icon: tab.footIcon)
                    .overlay(alignment: .topTrailing) { if tab == .inbox { NeedsYouCount() } }
                // At an accessibility size the glyph alone, as the system's bar draws it there: the name is VoiceOver's
                // and the large-content viewer's (below), never a label spilling out of its fill.
                if FootTabs.showsLabels(accessibilitySize: typeSize.isAccessibilitySize) {
                    Text(tab.footLabel)
                        .textStep(.stamp, weight: .medium, tint: chosen ? Ink.foreground : Ink.muted)
                }
            }
            .foregroundStyle(chosen ? Ink.foreground : Ink.muted)
            .frame(maxWidth: .infinity, minHeight: FootTabs.target)
        }
        // One fill a tab, in its own capsule: chosen or held (`FootTabStyle`).
        .buttonStyle(FootTabStyle(chosen: chosen))
        // The system's own bar stops its tabs growing and shows them large on a long press; so does the foot.
        .dynamicTypeSize(...FootMetrics.typeCap)
        .accessibilityShowsLargeContentViewer()
        .accessibilityLabel(tab.footLabel)
        .accessibilityAddTraits(chosen ? .isSelected : [])
        .accessibilityIdentifier("foot-tab-\(tab.rawValue)")
        // Its name to the pointer, as to VoiceOver (the Keys piece).
        .help(tab.footLabel)
    }
}

/// A foot tab's one treatment, in the capsule's own shape: the bar's pill (`Surface.press`, the `foreground` at 12 %
/// that `TabBarLook` draws for the chosen tab) stands while the tab is chosen or held, and nothing else is drawn over
/// it. It comes at once on the touch and lets go on the wash's release; a choice never animates (a tab is pressed many
/// times a day, and the system's bar does not animate its choice either). The pointer's highlight takes the capsule.
private struct FootTabStyle: ButtonStyle {
    let chosen: Bool

    func makeBody(configuration: Configuration) -> some View {
        let lit = chosen || configuration.isPressed
        configuration.label
            .background {
                Capsule()
                    .fill(Surface.press)
                    .opacity(lit ? 1 : 0)
                    .animation(configuration.isPressed ? nil : Motion.washRelease, value: configuration.isPressed)
            }
            .contentShape(Capsule())
            .contentShape(.hoverEffect, Capsule())
            .hoverEffect(.highlight)
    }
}

/// How many things need him, at the glyph's corner, as the system's bar badges its own tab; nothing at none.
private struct NeedsYouCount: View {
    var body: some View {
        let count = NeedsYouFeed.shared.count
        if count > 0 {
            Text(count, format: .number)
                .textStep(.stamp, weight: .medium, tint: TabBarLook.badgeInk)
                .monospacedDigit()
                .padding(.horizontal, Layout.tagGap)
                .background(Tint.warning, in: Capsule())
                .fixedSize()
                .alignmentGuide(.trailing) { $0.width / 2 }
                .alignmentGuide(.top) { $0.height / 3 }
        }
    }
}

/// The foot's own metrics beside `FootTabs`'s lengths.
enum FootMetrics {
    /// Where the foot's tabs stop growing with Dynamic Type, as the system's tab bar stops its own; past it a long
    /// press shows the tab large (`accessibilityShowsLargeContentViewer`).
    static let typeCap = DynamicTypeSize.accessibility1
}

extension AppTab {
    /// The phone's tab bar's icon, as RootView's `Tab`s name it (Search's role draws the magnifying glass).
    var footIcon: Icon {
        switch self {
        case .home: .house
        case .work: .briefcase
        case .inbox: .tray
        case .search: .magnifyingglass
        }
    }

    /// The phone's tab bar's label.
    var footLabel: LocalizedStringKey {
        switch self {
        case .home: "Home"
        case .work: "Work"
        case .inbox: "Needs You"
        case .search: "Search"
        }
    }
}
