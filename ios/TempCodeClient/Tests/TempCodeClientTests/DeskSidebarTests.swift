import Foundation
import Testing
@testable import TempCodeClient

/// The shell in the desk (docs/IOS-DESIGN.md "iPad"): what the split is told about its sidebar and what each source of
/// a write does, where the sidebar button stands, the column the list asks, the measure's margins, the tab bar's one
/// policy and the foot's tabs. Every rule answers as today outside the desk.
@Suite struct DeskSidebarTests {
    private let tiled = ShellPose.split(sidebar: .tiled)

    // MARK: - what the split is told

    @Test func `outside the desk the split shows a held write, else the tab's own answer`() {
        let sides = DeskSides(panel: true, offered: true, width: 951)
        for frame in [ShellFrame.stack, .split] {
            #expect(DeskSidebar.shows(frame: frame, today: true, held: nil, sides: sides))
            #expect(!DeskSidebar.shows(frame: frame, today: false, held: nil, sides: sides))
            #expect(!DeskSidebar.shows(frame: frame, today: true, held: false, sides: sides))
            #expect(DeskSidebar.shows(frame: frame, today: false, held: true, sides: sides))
        }
    }

    @Test func `with room for both the desk shows the tab's own answer`() {
        let sides = DeskSides(panel: true, offered: true, width: 1376)
        #expect(DeskSidebar.shows(frame: .desk, today: true, held: nil, sides: sides))
        #expect(!DeskSidebar.shows(frame: .desk, today: false, held: nil, sides: sides))
    }

    @Test func `in a narrow desk a standing panel keeps the list behind its button until he calls it`() {
        var sides = DeskSides(panel: true, offered: true, width: 1032)
        #expect(!DeskSidebar.shows(frame: .desk, today: true, held: nil, sides: sides))
        sides.guest = true
        #expect(DeskSidebar.shows(frame: .desk, today: true, held: nil, sides: sides))
        // Nothing offered: the list stays docked as he left it.
        #expect(DeskSidebar.shows(frame: .desk, today: true, held: nil, sides: DeskSides(panel: true, offered: false, width: 1032)))
    }

    @Test func `the desk never shows a held write: there is none to hold`() {
        let sides = DeskSides(panel: false, width: 1376)
        #expect(!DeskSidebar.shows(frame: .desk, today: false, held: true, sides: sides))
    }

    // MARK: - each source of a write

    @Test func `a split's write is kept by today's time rule outside the desk and never in it`() {
        #expect(DeskSidebar.keepsWrite(frame: .split, byTime: true))
        #expect(!DeskSidebar.keepsWrite(frame: .split, byTime: false))
        #expect(!DeskSidebar.keepsWrite(frame: .stack, byTime: false))
        #expect(!DeskSidebar.keepsWrite(frame: .desk, byTime: true))
        #expect(!DeskSidebar.keepsWrite(frame: .desk, byTime: false))
    }

    @Test func `his press in a narrow desk over a standing panel calls the guest and writes nothing of his`() {
        var sides = DeskSides(list: true, panel: true, offered: true, width: 1032)
        #expect(sides.pressSidebar() == .guest(true))
        #expect(sides.list)
        #expect(sides.pressSidebar() == .guest(false))
    }

    @Test func `his press with room for both is his toggle`() {
        var sides = DeskSides(list: true, panel: true, offered: true, width: 1376)
        #expect(sides.pressSidebar() == .toggle(false))
    }

    @Test func `a turn or a resize in the desk settles; a width outside it never did`() {
        #expect(DeskSidebar.settles(frame: .desk, wasFrame: .desk, from: 1376, to: 1032))
        #expect(!DeskSidebar.settles(frame: .desk, wasFrame: .desk, from: 1376, to: 1376.5))
        #expect(!DeskSidebar.settles(frame: .split, wasFrame: .split, from: 951, to: 669))
        #expect(!DeskSidebar.settles(frame: .stack, wasFrame: .stack, from: 466, to: 678))
    }

    @Test func `crossing in or out of the desk settles; a fold between stack and split is the pose's own`() {
        #expect(DeskSidebar.settles(frame: .desk, wasFrame: .split, from: 999, to: 999))
        #expect(DeskSidebar.settles(frame: .split, wasFrame: .desk, from: 999, to: 999))
        #expect(!DeskSidebar.settles(frame: .split, wasFrame: .stack, from: 951, to: 951))
    }

    // MARK: - the sidebar button and the column

    @Test func `the sidebar button keeps today's places outside the desk`() {
        for shown in [true, false] {
            #expect(SidebarButtonPlace.shows(in: .sidebar, pose: tiled, sidebarShown: shown) == shown)
            #expect(SidebarButtonPlace.shows(in: .detail, pose: tiled, sidebarShown: shown) == !shown)
            #expect(SidebarButtonPlace.shows(in: .sidebar, pose: tiled, sidebarShown: shown, frame: .split) == shown)
            #expect(!SidebarButtonPlace.shows(in: .detail, pose: .stack(short: false), sidebarShown: shown, frame: .stack))
        }
    }

    @Test func `in the desk the detail's bar holds the sidebar button at its leading end in both states`() {
        for shown in [true, false] {
            #expect(SidebarButtonPlace.shows(in: .detail, pose: tiled, sidebarShown: shown, frame: .desk))
            #expect(!SidebarButtonPlace.shows(in: .sidebar, pose: tiled, sidebarShown: shown, frame: .desk))
        }
        #expect(SidebarButtonPlace.edge(of: .detail) == .leading)
    }

    @Test func `the list asks 320 in the desk and today's widths elsewhere`() {
        let desk = SidebarColumn.of(halfOpen: false, foldX: 0, desk: true)
        #expect(desk == SidebarColumn(min: 320, ideal: 320, max: 320))
        #expect(SidebarColumn.of(halfOpen: false, foldX: 0) == SidebarColumn(min: 260, ideal: 260, max: 320))
        #expect(SidebarColumn.of(halfOpen: false, foldX: 0, tall: true) == SidebarColumn(min: 320, ideal: 320, max: 320))
        #expect(SidebarColumn.of(halfOpen: true, foldX: 475) == SidebarColumn(min: 260, ideal: 475, max: 475))
    }

    @Test func `the Inbox's own list takes the desk's 320 in the desk and its own 320 to 420 elsewhere`() {
        #expect(InboxList.column(frame: .desk) == SidebarColumn(min: 320, ideal: 320, max: 320))
        #expect(InboxList.column(frame: .split) == SidebarColumn(min: 320, ideal: 360, max: 420))
        #expect(InboxList.column(frame: .stack) == SidebarColumn(min: 320, ideal: 360, max: 420))
    }

    @Test func `on an iPad the Inbox's one split shows the item over the list while one is picked, and Back clears it`() {
        #expect(InboxColumns.compactColumn([String]()) == .list)
        #expect(InboxColumns.compactColumn(["pr"]) == .detail)
        #expect(InboxColumns.compactColumn(["pr", "diff"]) == .detail)
        #expect(InboxColumns.moved(["pr", "diff"], to: .list) == [])
        #expect(InboxColumns.moved(["pr", "diff"], to: .detail) == ["pr", "diff"])
        #expect(InboxColumns.moved([String](), to: .list) == [])
    }

    // MARK: - the probe's column rules

    @Test func `the probe takes a vertical list, never a tall horizontal pager`() {
        // The thread's segment pager: two pages across, as tall as the column.
        #expect(!ProbeRules.holdsRows(contentSize: CGSize(width: 1424, height: 1100), bounds: CGSize(width: 712, height: 1100), paging: true))
        #expect(!ProbeRules.holdsRows(contentSize: CGSize(width: 1424, height: 1100), bounds: CGSize(width: 712, height: 1100), paging: false))
        // The transcript's list: long or short, it holds rows.
        #expect(ProbeRules.holdsRows(contentSize: CGSize(width: 712, height: 9000), bounds: CGSize(width: 712, height: 1100), paging: false))
        #expect(ProbeRules.holdsRows(contentSize: CGSize(width: 712, height: 300), bounds: CGSize(width: 712, height: 1100), paging: false))
        // A view with no size holds nothing.
        #expect(!ProbeRules.holdsRows(contentSize: .zero, bounds: .zero, paging: false))
    }

    @Test func `a column off the window, or with no width, is not on screen and keeps no notes`() {
        #expect(ProbeRules.columnShows(minX: 0, maxX: 320, windowWidth: 1376))
        #expect(ProbeRules.columnShows(minX: 320, maxX: 1376, windowWidth: 1376))
        #expect(!ProbeRules.columnShows(minX: -320, maxX: 0, windowWidth: 1376))
        #expect(!ProbeRules.columnShows(minX: 1376, maxX: 1696, windowWidth: 1376))
        #expect(!ProbeRules.columnShows(minX: 10, maxX: 10, windowWidth: 1376))
        #expect(ProbeRules.columnKeys("sidebar") == ["bar.bottom.sidebar", "content.top.sidebar", "sidebar.width"])
        #expect(ProbeRules.columnKeys("detail") == ["bar.bottom.detail", "content.top.detail", "detail.width", "tabs.band"])
    }

    @Test func `the detail's room is its span less what the visible sidebar and the panel's own bounds cover`() {
        // 13-inch landscape, the column 0...1376 under a floating 320 pt sidebar, the panel standing at 1056.
        let both = ProbeRules.room(column: 0...1376, sidebar: 0...320, panel: 1056...1376)
        #expect(both == 320...1056)
        #expect(ProbeRules.room(column: 0...1376, sidebar: 0...320, panel: nil) == 320...1376)
        #expect(ProbeRules.room(column: 0...1376, sidebar: nil, panel: 1056...1376) == 0...1056)
        // A docked sidebar already displaces the detail: nothing more is taken.
        #expect(ProbeRules.room(column: 320...1376, sidebar: 0...320, panel: nil) == 320...1376)
        // A panel mid-move takes what it covers now, not its nominal 320.
        #expect(ProbeRules.room(column: 0...1376, sidebar: 0...320, panel: 1200...1520) == 320...1200)
        // A panel off the column takes nothing; a room never turns inside out.
        #expect(ProbeRules.room(column: 0...1376, sidebar: nil, panel: 1400...1720) == 0...1376)
        #expect(ProbeRules.room(column: 0...400, sidebar: 0...320, panel: 300...620) == 320...320)
        // The panel's own list lies outside it; the transcript's inside; a list under the floating sidebar too.
        #expect(!ProbeRules.inRoom(minX: 1056, maxX: 1376, room: both))
        #expect(ProbeRules.inRoom(minX: 320, maxX: 1056, room: both))
        #expect(ProbeRules.inRoom(minX: 0, maxX: 1376, room: 320...1376))
    }

    @Test func `the content is read from the widest list in the room: never a panel's or Comments' column`() {
        // A pushed agent page: its panel writes no frame; it stands at the trailing 320.
        let panel = ProbeRules.standingPanel(column: 0...1376, shown: true, width: 320)
        #expect(panel == 1056...1376)
        #expect(ProbeRules.standingPanel(column: 0...1376, shown: false, width: 320) == nil)
        #expect(ProbeRules.room(column: 0...1376, sidebar: 0...320, panel: panel) == 320...1056)
        // The transcript (320...1056) beats the panel's list (1056...1376, outside the room anyway).
        #expect(ProbeRules.widest([1056...1376, 320...1056], in: 320...1056) == 1)
        // A reader with Comments beside it, the room 320...1376: the document holds more of it than the column.
        #expect(ProbeRules.widest([1056...1376, 320...1056], in: 320...1376) == 1)
        #expect(ProbeRules.widest([1400...1720], in: 320...1376) == nil)
        // A file pane beside a 420 pt chat: the chat's column is what is read, so its transcript is chosen.
        let chat = ProbeRules.contentRoom(0...1376, chatBeside: 420)
        #expect(chat == 956...1376)
        #expect(ProbeRules.widest([0...956, 956...1376], in: chat) == 1)
        #expect(ProbeRules.contentRoom(320...1056, chatBeside: nil) == 320...1056)
    }

    @Test func `content may start at the list's top under its chrome, whatever its rows do, and a band fails`() {
        // A page under the bar (Settings), a conversation anchored at its foot: the bar's foot.
        #expect(ProbeRules.clearance(visibleTop: 0, safeTop: 96) == 96)
        // A short transcript at its foot, its first cell at 600: the list starts at 82.
        #expect(ProbeRules.clearance(visibleTop: 82, safeTop: 0) == 82)
        // A transcript under the strip, scrolled or not: the strip's foot.
        #expect(ProbeRules.clearance(visibleTop: 102, safeTop: 34) == 136)
        // The system's band is safe area: it raises the line, and the checker fails it against the bar.
        #expect(ProbeRules.clearance(visibleTop: 0, safeTop: 150) == 150)
        #expect(ProbeRules.clearance(visibleTop: 40, safeTop: -4) == 40)
    }

    // MARK: - the measure

    @Test func `outside the desk the measure sets no margin and caps no bar`() {
        for frame in [ShellFrame.stack, .split] {
            for measure in PageMeasure.allCases {
                #expect(PageMeasureInsets.scrollMargin(measure, width: 951, frame: frame) == nil)
                #expect(PageMeasureInsets.barCap(measure, frame: frame) == nil)
                #expect(PageMeasureInsets.columnFrame(measure, width: 951, frame: frame) == 951)
            }
        }
        #expect(PageMeasureInsets.barCap(nil, frame: .desk) == nil)
    }

    @Test func `in the desk a page's rows sit on its 720 column, centred, beyond their own edge`() {
        // 1,056 pt of detail with one side away: (1056 - 720) / 2 = 168 from each side, less the row's own 16.
        #expect(PageMeasureInsets.scrollMargin(.page, width: 1056, frame: .desk) == 152)
        #expect(PageMeasureInsets.scrollMargin(.chat, width: 1056, frame: .desk) == 128)
        #expect(PageMeasureInsets.scrollMargin(.document, width: 1056, frame: .desk) == 192)
        #expect(PageMeasureInsets.scrollMargin(.mail, width: 1056, frame: .desk) == 172)
        // A narrow column keeps the edge alone.
        #expect(PageMeasureInsets.scrollMargin(.page, width: 600, frame: .desk) == 0)
    }

    @Test func `a column fills its width, and nothing is set before the width is known`() {
        #expect(PageMeasureInsets.scrollMargin(.column, width: 1056, frame: .desk) == nil)
        #expect(PageMeasureInsets.barCap(.column, frame: .desk) == nil)
        #expect(PageMeasureInsets.scrollMargin(.page, width: 0, frame: .desk) == nil)
    }

    @Test func `a bottom bar spans the measure's column and its edges in the desk`() {
        #expect(PageMeasureInsets.barCap(.page, frame: .desk) == 752)
        #expect(PageMeasureInsets.barCap(.chat, frame: .desk) == 800)
        #expect(PageMeasureInsets.columnFrame(.page, width: 1056, frame: .desk) == 752)
        #expect(PageMeasureInsets.columnFrame(.page, width: 600, frame: .desk) == 600)
    }

    @Test func `a list's margin counts its safe inset in, a scroll view's does not, and the system's own stays`() {
        // The detail runs under a 320 pt sidebar: a list's cards start 152 into the detail, not on its edge.
        #expect(PageMeasureInsets.side(152, safe: 320) == 472)
        #expect(PageMeasureInsets.side(152, safe: 0) == 152)
        #expect(PageMeasureInsets.side(0, safe: 0) == 0)
        #expect(PageMeasureInsets.side(152, safe: -4) == 152)
        #expect(PageMeasureInsets.side(nil, safe: 320) == nil)
        // A scroll view adds its margin to the safe inset itself.
        #expect(PageMeasureInsets.side(152, safe: 320, holder: .scrollView) == 152)
        #expect(PageMeasureInsets.side(nil, safe: 320, holder: .scrollView) == nil)
    }

    @Test func `under its measure a list's rows and headings stand on the same 16 pt edge as a scroll page's`() {
        func margin(_ width: CGFloat) -> CGFloat? { PageMeasureInsets.scrollMargin(.page, width: width, frame: .desk) }
        func side(_ width: CGFloat, safe: CGFloat = 0, holder: PageMeasureInsets.Holder = .list) -> CGFloat? {
            PageMeasureInsets.side(margin(width), safe: safe, holder: holder)
        }
        // 13-inch upright: the 712 pt detail beside a docked list. No extra margin: a kit row's own 16 pt text edge is
        // the edge, as a ScrollView page's 16 pt padding is; the heading steps in by the same extra (0), so both 16 in.
        #expect(side(712) == 0)
        #expect(side(712, holder: .scrollView) == 0)
        #expect((margin(712) ?? 0) + PageMeasure.edge == 16)
        #expect(side(736) == 0)
        #expect(side(784) == 16)
        // Landscape, the detail under the floating 320 pt sidebar: the rows' margin counts its inset in, the heading's
        // extra does not (the list insets a header row by its safe area itself): both land on 320 + 152 + 16.
        #expect(side(1056) == 152)
        #expect(side(1056, safe: 320) == 472)
        #expect(margin(1056) == 152)
        #expect(side(1056, safe: 320, holder: .scrollView) == 152)
    }

    @Test func `the Panel button says what is on screen, never his toggle`() {
        #expect(PanelButtonWords.label(shown: true, agentWaits: false) == "Hide Panel")
        // A docked guest stands in the panel's place: the panel is not shown, so the button offers to show it.
        #expect(PanelButtonWords.label(shown: false, agentWaits: false) == "Show Panel")
        #expect(PanelButtonWords.label(shown: false, agentWaits: true) == "Show Panel, an agent needs you")
    }

    // MARK: - the list beside the detail shows where he is

    @Test func `the detail names the row it belongs to, and a page no list holds names none`() {
        #expect(ListMark.holder(of: .project(key: "env:p1", thread: "t", seq: nil)) == .project("env:p1"))
        #expect(ListMark.holder(of: .thread(environmentId: "env", sessionId: "s1", seq: 4)) == .thread(environmentId: "env", sessionId: "s1"))
        #expect(ListMark.holder(of: .workView(environmentId: "env", workspaceId: "w1", view: "mail")) == .workspace(environmentId: "env", workspaceId: "w1"))
        // Every job's Mail takes the detail and marks its place row; a job's own place marks the job.
        #expect(ListMark.holder(of: .place(.mail)) == .place(.mail))
        #expect(ListMark.holder(of: .place(.mail, job: "env:w1")) == .job("env:w1"))
        // A place that pushes in the list's own column, Settings and an empty detail mark nothing.
        #expect(ListMark.holder(of: .place(.outbox)) == nil)
        #expect(ListMark.holder(of: .settings) == nil)
        #expect(ListMark.holder(of: .hosts) == nil)
        #expect(ListMark.holder(of: nil) == nil)
    }

    // MARK: - the tab bar and the foot

    @Test func `with the foot the system's bar is hidden whatever the screen asked; else the screen's ask`() {
        #expect(TabChrome.foot.hidesSystemBar(asked: false))
        #expect(TabChrome.foot.hidesSystemBar(asked: true))
        #expect(TabChrome.system.hidesSystemBar(asked: true))
        #expect(!TabChrome.system.hidesSystemBar(asked: false))
    }

    @Test func `the foot draws the phone's tabs in its order, Work only while it shows`() {
        #expect(FootTabs.tabs(showsWork: true) == [.home, .work, .inbox, .search])
        #expect(FootTabs.tabs(showsWork: false) == [.home, .inbox, .search])
        #expect(FootTabs.position(of: .inbox, showsWork: true) == "3 of 4")
        #expect(FootTabs.position(of: .inbox, showsWork: false) == "2 of 3")
        #expect(FootTabs.position(of: .work, showsWork: false) == nil)
    }

    @Test func `the foot stands only over a split whose list shows, and only where the tabs are the foot's`() {
        #expect(FootTabs.shows(chrome: .foot, split: true, sidebarVisible: true))
        #expect(!FootTabs.shows(chrome: .foot, split: true, sidebarVisible: false))
        #expect(!FootTabs.shows(chrome: .foot, split: false, sidebarVisible: true))
        #expect(!FootTabs.shows(chrome: .system, split: true, sidebarVisible: true))
    }

    @Test func `at an accessibility text size the foot's tabs are their glyphs alone`() {
        #expect(FootTabs.showsLabels(accessibilitySize: false))
        #expect(!FootTabs.showsLabels(accessibilitySize: true))
    }

    @Test func `a tab's target clears the 44 pt floor`() {
        #expect(FootTabs.target >= 44)
    }

    // MARK: - a reveal, and the width the sides follow

    @Test func `a reveal opens a shut panel, wanted and offered, and sends a guest back`() {
        var shut = DeskSides(panel: false, offered: false, width: 1376)
        shut.reveal()
        #expect(shut.panel && shut.offered && shut.shown.panel)
        // At 1,032 pt with the list called over the panel: the guest goes back and the panel takes its place.
        var guest = DeskSides(list: true, panel: true, offered: true, guest: true, width: 1032)
        #expect(!guest.shown.panel)
        guest.reveal()
        #expect(!guest.guest && guest.panel && guest.shown.panel && !guest.shown.sidebar)
    }

    @Test func `a reveal of a panel already showing moves nothing and never shuts it`() {
        let showing = DeskSides(list: true, panel: true, offered: true, width: 1376)
        var revealed = showing
        revealed.reveal()
        #expect(revealed == showing)
        revealed.reveal()
        #expect(revealed.shown.panel)
    }

    @Test func `the sides follow the exact width across 1,120 pt; only the settle ignores a point`() {
        let change = DeskWidth.change(from: 1119.5, to: 1120.5)
        #expect(change.sides)
        #expect(!change.settles)
        #expect(!DeskSides(panel: true, offered: true, width: 1119.5).roomForBoth)
        #expect(DeskSides(panel: true, offered: true, width: 1120.5).roomForBoth)
        #expect(DeskWidth.change(from: 1376, to: 1032) == DeskWidth.Change(sides: true, settles: true))
        #expect(DeskWidth.change(from: 1032, to: 1032) == DeskWidth.Change(sides: false, settles: false))
    }

    // MARK: - the line over the detail

    @Test func `a line over the whole tab centres on the detail in the desk and on the window elsewhere`() {
        #expect(DeskColumns.detailEdges(frame: .desk, sidebar: true, panel: true) == DeskColumns.Edges(leading: 320, trailing: 320))
        #expect(DeskColumns.detailEdges(frame: .desk, sidebar: false, panel: true) == DeskColumns.Edges(leading: 0, trailing: 320))
        #expect(DeskColumns.detailEdges(frame: .split, sidebar: true, panel: true) == DeskColumns.Edges(leading: 0, trailing: 0))
    }
}
