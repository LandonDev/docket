import Foundation
import Testing
@testable import TempCodeClient

/// The iPad's frame (docs/IOS-DESIGN.md "iPad"): which frame a window gets, which of the desk's sides show,
/// where the tabs are drawn and the width a screen reads at.
@Suite struct DeskFrameTests {
    private let tiled = ShellPose.split(sidebar: .tiled)

    private func frame(_ width: CGFloat, _ height: CGFloat, horizontal: SizeClass = .regular, vertical: SizeClass = .regular) -> ShellFrame {
        let size = CGSize(width: width, height: height)
        return ShellFrame.of(pose: ShellPose.of(horizontal: horizontal, vertical: vertical, size: size), width: width)
    }

    // MARK: - the frame

    @Test func `every size an iPad can be gets the frame the table gives it`() {
        // 13-inch, 11-inch and mini in landscape; the 13-inch upright.
        #expect(frame(1376, 1032) == .desk)
        #expect(frame(1210, 834) == .desk)
        #expect(frame(1133, 744) == .desk)
        #expect(frame(1032, 1376) == .desk)
        // Two thirds of a 13-inch, the 11-inch and the mini upright, a windowed scene.
        #expect(frame(917, 1032) == .split)
        #expect(frame(834, 1210) == .split)
        #expect(frame(744, 1133) == .split)
        #expect(frame(700, 700) == .split)
        // A half, a third and Slide Over read compact.
        #expect(frame(688, 1032, horizontal: .compact) == .stack)
        #expect(frame(459, 1032, horizontal: .compact) == .stack)
        #expect(frame(375, 900, horizontal: .compact) == .stack)
    }

    @Test func `the desk starts at 1,000 pt and not a point under`() {
        #expect(ShellFrame.of(pose: tiled, width: 999) == .split)
        #expect(ShellFrame.of(pose: tiled, width: 999.5) == .split)
        #expect(ShellFrame.of(pose: tiled, width: 1000) == .desk)
    }

    @Test func `a short window that is wide enough is a desk`() {
        #expect(frame(1100, 500) == .desk)
    }

    @Test func `a stack is a stack at any width`() {
        #expect(ShellFrame.of(pose: .stack(short: false), width: 1400) == .stack)
        #expect(ShellFrame.of(pose: .stack(short: true), width: 1400) == .stack)
    }

    @Test func `every Duo pose answers split or stack, never desk`() {
        // Open on its side and upright, half open, folded upright and on its side.
        #expect(frame(951, 669) == .split)
        #expect(frame(669, 951) == .split)
        #expect(frame(466, 678, horizontal: .compact) == .stack)
        #expect(frame(678, 466, horizontal: .compact, vertical: .compact) == .stack)
        #expect(ShellFrame.of(pose: .split(sidebar: .overlay), width: 951) == .split)
    }

    @Test func `a phone is never a desk, on its side too`() {
        #expect(frame(440, 956, horizontal: .compact) == .stack)
        #expect(frame(956, 440, vertical: .compact) == .split)
        #expect(frame(874, 402, horizontal: .compact, vertical: .compact) == .stack)
    }

    @Test func `in the desk a write of the split's own is never kept`() {
        #expect(!ShellFrame.desk.keepsSplitWrite)
        #expect(ShellFrame.split.keepsSplitWrite)
        #expect(ShellFrame.stack.keepsSplitWrite)
    }

    @Test func `a turn or a resize is a change of more than a point`() {
        #expect(Desk.resized(from: 1376, to: 1032))
        #expect(Desk.resized(from: 1032, to: 1100))
        #expect(!Desk.resized(from: 1376, to: 1376.5))
        #expect(!Desk.resized(from: 1376, to: 1376))
    }

    @Test func `the lengths add up: both sides stand from the two columns and the thread's floor`() {
        #expect(Desk.width == 1000)
        #expect(Desk.sidebar == 320)
        #expect(Desk.panel == 320)
        #expect(Desk.thread == 480)
        #expect(Desk.bothSides == 1120)
        #expect(Desk.twoPane == 800)
        #expect(Desk.chatBeside == 420)
        #expect(Desk.companion == 900)
        // Above the open Duo, under the 13-inch upright.
        #expect(Desk.width > 951)
        #expect(Desk.width < 1032)
    }

    // MARK: - the sides

    @Test func `with room for both, each side follows its own toggle`() {
        let both = DeskSides(list: true, panel: true, offered: true, width: 1376)
        #expect(both.shown == .init(sidebar: true, sidebarOver: false, panel: true, detail: 736))
        #expect(!both.listIsGuest)
        #expect(both.resting == nil)
        #expect(DeskSides(list: false, panel: true, offered: true, width: 1376).shown == .init(sidebar: false, sidebarOver: false, panel: true, detail: 1056))
        #expect(DeskSides(list: true, panel: false, offered: true, width: 1376).shown == .init(sidebar: true, sidebarOver: false, panel: false, detail: 1056))
        #expect(DeskSides(list: false, panel: false, offered: true, width: 1376).shown.detail == 1376)
        // The 11-inch and the mini in landscape: the thread keeps its floor between them.
        #expect(DeskSides(list: true, panel: true, offered: true, width: 1210).shown.detail == 570)
        #expect(DeskSides(list: true, panel: true, offered: true, width: 1133).shown.detail == 493)
    }

    @Test func `both sides stand from 1,120 pt and one at a time under it`() {
        let at = DeskSides(list: true, panel: true, offered: true, width: 1120)
        #expect(at.roomForBoth)
        #expect(at.shown == .init(sidebar: true, sidebarOver: false, panel: true, detail: 480))
        let under = DeskSides(list: true, panel: true, offered: true, width: 1119)
        #expect(!under.roomForBoth)
        #expect(under.shown == .init(sidebar: false, sidebarOver: false, panel: true, detail: 799))
    }

    @Test func `a panel is drawn only where the screen offers one`() {
        // His toggle is on, the screen has nothing to show: no column, and the list keeps its place.
        let plain = DeskSides(list: true, panel: true, offered: false, width: 1032)
        #expect(plain.shown == .init(sidebar: true, sidebarOver: false, panel: false, detail: 712))
        #expect(plain.resting == .sidebar)
        #expect(!plain.listIsGuest)
        #expect(!DeskSides(list: true, panel: true, offered: false, width: 1376).shown.panel)
    }

    @Test func `the upright walk: open the panel, call the list, pick a row, shut the panel, turn`() {
        // The 13-inch upright, his list docked beside a 712 pt thread, the panel shut.
        var sides = DeskSides(list: true, panel: false, offered: true, width: 1032)
        #expect(sides.shown == .init(sidebar: true, sidebarOver: false, panel: false, detail: 712))
        #expect(sides.resting == .sidebar)

        // He opens the panel: the panel is what stays, the list waits behind its button.
        sides.pressPanel()
        #expect(sides.panel)
        #expect(sides.shown == .init(sidebar: false, sidebarOver: false, panel: true, detail: 712))
        #expect(sides.resting == .panel)
        #expect(sides.listIsGuest)

        // He calls the list: it stands in the panel's place; the thread keeps its width; nothing of his is written.
        #expect(sides.pressSidebar() == .guest(true))
        #expect(sides.shown == .init(sidebar: true, sidebarOver: false, panel: false, detail: 712))
        #expect(sides.list)
        #expect(sides.panel)

        // He picks a row: the guest goes.
        sides.picked()
        #expect(sides.shown == .init(sidebar: false, sidebarOver: false, panel: true, detail: 712))
        #expect(sides.list)
        #expect(sides.panel)

        // He shuts the panel: the list has its place back.
        sides.pressPanel()
        #expect(!sides.panel)
        #expect(sides.shown == .init(sidebar: true, sidebarOver: false, panel: false, detail: 712))

        // He opens it again and turns to landscape: both show, as he chose.
        sides.pressPanel()
        sides.resized(to: 1376)
        #expect(sides.shown == .init(sidebar: true, sidebarOver: false, panel: true, detail: 736))
        #expect(!sides.guest)
    }

    @Test func `a guest sent back by its button writes nothing, and a turn ends it`() {
        var sides = DeskSides(list: true, panel: true, offered: true, width: 1032)
        #expect(sides.pressSidebar() == .guest(true))
        #expect(sides.pressSidebar() == .guest(false))
        #expect(sides.list)
        #expect(sides.pressSidebar() == .guest(true))
        sides.resized(to: 1376)
        #expect(!sides.guest)
        // Back upright the list is not a guest left over from before the turn.
        sides.resized(to: 1032)
        #expect(sides.shown == .init(sidebar: false, sidebarOver: false, panel: true, detail: 712))
    }

    @Test func `a list he hid still comes as a guest, and stays hidden once the panel shuts`() {
        var sides = DeskSides(list: false, panel: true, offered: true, width: 1032)
        #expect(sides.pressSidebar() == .guest(true))
        #expect(sides.shown.sidebar)
        #expect(!sides.list)
        // The Panel button brings the panel back in the guest's place; a second press shuts it.
        sides.pressPanel()
        #expect(sides.shown == .init(sidebar: false, sidebarOver: false, panel: true, detail: 712))
        sides.pressPanel()
        #expect(sides.shown == .init(sidebar: false, sidebarOver: false, panel: false, detail: 1032))
    }

    @Test func `a guest is docked unless told otherwise`() {
        #expect(DeskSides(width: 1032).guestPlace == .docked)
    }

    @Test func `a guest laid over the thread leaves the panel and the thread unmoved`() {
        var sides = DeskSides(list: true, panel: true, offered: true, width: 1032, guestPlace: .over)
        #expect(sides.pressSidebar() == .guest(true))
        #expect(sides.shown == .init(sidebar: true, sidebarOver: true, panel: true, detail: 712))
        sides.picked()
        #expect(sides.shown == .init(sidebar: false, sidebarOver: false, panel: true, detail: 712))
    }

    @Test func `a docked guest takes the panel's place and the thread keeps its width`() {
        var sides = DeskSides(list: true, panel: true, offered: true, width: 1032, guestPlace: .docked)
        #expect(sides.shown == .init(sidebar: false, sidebarOver: false, panel: true, detail: 712))
        #expect(sides.pressSidebar() == .guest(true))
        #expect(sides.shown == .init(sidebar: true, sidebarOver: false, panel: false, detail: 712))
        sides.picked()
        #expect(sides.shown == .init(sidebar: false, sidebarOver: false, panel: true, detail: 712))
        // The Panel button answers what is on screen: with the guest docked the panel is hidden, so a press brings
        // it back in the guest's place; his toggle stays on and the guest goes. It never turns a hidden panel off.
        #expect(sides.pressSidebar() == .guest(true))
        sides.pressPanel()
        #expect(sides.panel)
        #expect(!sides.guest)
        #expect(sides.shown == .init(sidebar: false, sidebarOver: false, panel: true, detail: 712))
        // Pressed again, with the panel standing, it shuts, and the list has its place back.
        sides.pressPanel()
        #expect(!sides.panel)
        #expect(sides.shown == .init(sidebar: true, sidebarOver: false, panel: false, detail: 712))
    }

    @Test func `outside a standing panel the sidebar button is his toggle`() {
        var wide = DeskSides(list: true, panel: true, offered: true, width: 1376)
        #expect(wide.pressSidebar() == .toggle(false))
        #expect(wide.pressSidebar() == .toggle(true))
        var narrow = DeskSides(list: true, panel: false, offered: true, width: 1032)
        #expect(narrow.pressSidebar() == .toggle(false))
        #expect(narrow.shown == .init(sidebar: false, sidebarOver: false, panel: false, detail: 1032))
        // His toggle on, nothing to show: still his toggle, never a guest.
        var plain = DeskSides(list: false, panel: true, offered: false, width: 1032)
        #expect(plain.pressSidebar() == .toggle(true))
    }

    @Test func `the Panel button is never dead: on a screen with nothing to show it opens for the visit`() {
        var plain = DeskSides(list: true, panel: true, offered: false, width: 1376)
        #expect(!plain.shown.panel)
        plain.pressPanel()
        #expect(plain.offered)
        #expect(plain.panel)
        #expect(plain.shown.panel)
        var off = DeskSides(list: true, panel: false, offered: false, width: 1376)
        off.pressPanel()
        #expect(off.panel)
        #expect(off.shown.panel)
        off.pressPanel()
        #expect(!off.panel)
        #expect(!off.shown.panel)
    }

    @Test func `a move to a screen with no panel ends a guest and gives the list its place`() {
        var sides = DeskSides(list: true, panel: true, offered: true, width: 1032)
        _ = sides.pressSidebar()
        sides.moved(offered: false)
        #expect(!sides.guest)
        #expect(sides.shown == .init(sidebar: true, sidebarOver: false, panel: false, detail: 712))
        #expect(sides.panel)
        // A move between two screens that both offer a panel keeps a guest he called (a pick is what sends it back).
        var kept = DeskSides(list: true, panel: true, offered: true, width: 1032)
        _ = kept.pressSidebar()
        kept.moved(offered: true)
        #expect(kept.guest)
    }

    // MARK: - the tabs

    @Test func `the tabs stand in the sidebar's foot only where the system floats its pill`() {
        #expect(TabChrome.of(horizontal: .regular, vertical: .regular, systemBar: .top) == .foot)
        // A compact iPad window shows the phone's bottom bar.
        #expect(TabChrome.of(horizontal: .compact, vertical: .regular, systemBar: .top) == .system)
        // The open Duo is regular both ways and its bar is at the bottom.
        #expect(TabChrome.of(horizontal: .regular, vertical: .regular, systemBar: .bottom) == .system)
        // A large iPhone on its side keeps the system's bar.
        #expect(TabChrome.of(horizontal: .regular, vertical: .compact, systemBar: .bottom) == .system)
        #expect(TabChrome.of(horizontal: .regular, vertical: .compact, systemBar: .top) == .system)
        #expect(TabChrome.of(horizontal: nil, vertical: nil, systemBar: .top) == .system)
    }

    // MARK: - the measure

    @Test func `each kind reads at its width`() {
        #expect(PageMeasure.chat.cap == 768)
        #expect(PageMeasure.page.cap == 720)
        #expect(PageMeasure.document.cap == 640)
        #expect(PageMeasure.mail.cap == 680)
        #expect(PageMeasure.column.cap == nil)
    }

    @Test func `a page is centred in the desk's detail and never stretched`() {
        // The 13-inch on its side with the panel away: 1,056 pt of detail.
        #expect(PageMeasure.page.sideInset(width: 1056, frame: .desk) == 168)
        #expect(PageMeasure.chat.sideInset(width: 1056, frame: .desk) == 144)
        #expect(PageMeasure.document.sideInset(width: 1056, frame: .desk) == 208)
        #expect(PageMeasure.mail.sideInset(width: 706, frame: .desk) == 16)
        // A column narrower than the measure keeps the edge.
        #expect(PageMeasure.page.sideInset(width: 712, frame: .desk) == 16)
        #expect(PageMeasure.page.sideInset(width: 493, frame: .desk) == 16)
        #expect(PageMeasure.column.sideInset(width: 1056, frame: .desk) == 16)
        // A dock spans the column and its edges.
        #expect(PageMeasure.chat.columnFrame(width: 1056, frame: .desk) == 800)
        #expect(PageMeasure.page.columnFrame(width: 1056, frame: .desk) == 752)
        #expect(PageMeasure.page.columnFrame(width: 600, frame: .desk) == 600)
        #expect(PageMeasure.column.columnFrame(width: 1056, frame: .desk) == 1056)
    }

    @Test func `the phone and the Duo lay a page of rows out as they did`() {
        for frame in [ShellFrame.stack, .split] {
            #expect(PageMeasure.page.sideInset(width: 951, frame: frame) == 16)
            #expect(PageMeasure.mail.sideInset(width: 951, frame: frame) == 16)
            #expect(PageMeasure.page.columnFrame(width: 951, frame: frame) == 951)
            // A chat and a document keep the rule that exists.
            #expect(PageMeasure.chat.sideInset(width: 951, frame: frame) == 91.5)
            #expect(PageMeasure.document.sideInset(width: 951, frame: frame) == 155.5)
        }
    }
}
