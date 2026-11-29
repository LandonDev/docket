import Testing
@testable import TempCodeClient

/// A page a screen pushes itself (an agent's detail, a diff) asks the same rule as the column's root page
/// (`SidebarButtonPlace.pageColumn`, then `shows`).
@Suite struct SidebarButtonPageTests {
    @Test func `a pushed page in the desk keeps the button, whether the list shows or not`() {
        for named in [SidebarButtonPlace.Column.detail, nil] {
            let column = SidebarButtonPlace.pageColumn(named: named, inShell: true, frame: .desk)
            #expect(column == .detail)
            for shown in [true, false] {
                #expect(SidebarButtonPlace.shows(in: column!, pose: .split(sidebar: .tiled), sidebarShown: shown, frame: .desk))
            }
        }
    }

    @Test func `a column the stack names wins`() {
        #expect(SidebarButtonPlace.pageColumn(named: .sidebar, inShell: true, frame: .desk) == .sidebar)
        #expect(SidebarButtonPlace.pageColumn(named: .sidebar, inShell: true, frame: .split) == .sidebar)
    }

    @Test func `off the desk a page with no column has none`() {
        #expect(SidebarButtonPlace.pageColumn(named: nil, inShell: true, frame: .split) == nil)
        #expect(SidebarButtonPlace.pageColumn(named: nil, inShell: true, frame: .stack) == nil)
        #expect(SidebarButtonPlace.pageColumn(named: nil, inShell: false, frame: .desk) == nil)
    }

    @Test func `a pushed detail page in the desk draws the sidebar button, then its own Back`() {
        #expect(SidebarButtonPlace.drawsBack(in: .detail, pushed: true, frame: .desk))
        // The column's root has no Back; the sidebar's pages and every other frame keep the system's.
        #expect(!SidebarButtonPlace.drawsBack(in: .detail, pushed: false, frame: .desk))
        #expect(!SidebarButtonPlace.drawsBack(in: .sidebar, pushed: true, frame: .desk))
        #expect(!SidebarButtonPlace.drawsBack(in: .detail, pushed: true, frame: .split))
        #expect(!SidebarButtonPlace.drawsBack(in: .detail, pushed: true, frame: .stack))
    }

    @Test func `a page no stack value reaches finds the desk's detail through the shell on screen, and none off the desk`() {
        #expect(SidebarButtonPlace.pageColumn(named: nil, inShell: true, frame: .desk) == .detail)
        #expect(SidebarButtonPlace.pageColumn(named: nil, inShell: false, frame: .desk) == nil)
        #expect(SidebarButtonPlace.pageColumn(named: nil, inShell: true, frame: .split) == nil)
    }
}
