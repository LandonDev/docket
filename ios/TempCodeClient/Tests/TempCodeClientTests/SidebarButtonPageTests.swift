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
}
