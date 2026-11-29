import SwiftUI
import TempCodeClient

// The one policy for the system's tab bar (docs/IOS-DESIGN.md "iPad"). Where the tabs stand in the sidebar's
// foot (`\.tabChrome == .foot`) the system's bar is hidden on every screen, so its band comes back and the bar
// and a foot are never both drawn. Elsewhere each screen keeps what it asked for on the phone. The spike
// (findings/ipad-ui/plan/spike.md §1) found the hide holds only from each `Tab`'s content or each column's
// pages; RootView puts `tabRootChrome()` on every tab's content.

extension View {
    /// The one policy for the system's tab bar. Every `.toolbar(…, for: .tabBar)` /
    /// `.toolbarVisibility(…, for: .tabBar)` call in the app becomes this: `hidden` is what the screen asked
    /// for on the phone (true where it hid the bar; false where it never said). With the foot, the bar is
    /// hidden whatever the screen asked.
    ///
    /// A screen's own ask, so it writes a value always, as the call it replaces did: `.hidden` where the screen hid
    /// the bar or the foot stands, `.automatic` where it said `.automatic`. Off the foot that is exactly the old call.
    @ViewBuilder
    func tabBarChrome(hidden: Bool = false) -> some View {
        if DeskDevice.pad {
            modifier(TabBarChrome(hidden: hidden))
        } else {
            // A phone and the Duo: master's own call, with no environment read.
            toolbar(hidden ? .hidden : .automatic, for: .tabBar)
        }
    }

    /// The tab's own root, which said nothing before the foot. On a phone it still says nothing: no modifier is
    /// installed (`DeskDevice.pad` is fixed for the launch, so the tree never changes shape). On an iPad one valued
    /// modifier stays mounted through every size, `.hidden` with the foot and `.automatic` without it, so a window
    /// crossing compact keeps its views.
    @ViewBuilder
    func tabRootChrome() -> some View {
        if DeskDevice.pad { modifier(TabRootChrome()) } else { self }
    }
}

private struct TabBarChrome: ViewModifier {
    let hidden: Bool
    @Environment(\.tabChrome) private var chrome

    func body(content: Content) -> some View {
        content.toolbarVisibility(chrome.hidesSystemBar(asked: hidden) ? .hidden : .automatic, for: .tabBar)
    }
}

private struct TabRootChrome: ViewModifier {
    @Environment(\.tabChrome) private var chrome

    func body(content: Content) -> some View {
        content.toolbarVisibility(chrome == .foot ? .hidden : .automatic, for: .tabBar)
    }
}
