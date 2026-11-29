import Foundation

/// The ground of a page in an iPad's shell (Shell/ShellSplit.swift `deskColumnGround`): the column whose stack drew
/// it decides, never the route's ordinary column (a sidebar route pushed on the detail's stack is a detail page).
/// The sidebar's ground beside content; in a stack (the columns collapsed) every page is the page.
public enum DeskColumnGround {
    public static func sidebar(column: SidebarButtonPlace.Column, split: Bool) -> Bool {
        split && column == .sidebar
    }
}
