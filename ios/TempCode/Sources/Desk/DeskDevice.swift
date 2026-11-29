import SwiftUI

/// Whether this device's windows can ever be a desk or wear the foot: an iPad. The one read of the idiom in the shell,
/// made once per launch. Every iPhone window, the open Duo's 951 pt included, is under `Desk.width`, and the foot is
/// where an iPad floats its tab bar as a pill (`TabChrome.SystemBar`): nothing the root can measure says that. It
/// decides where four tabs are drawn, and whether the desk's wrappers are mounted at all: on a phone they never are,
/// so the phone's tree is the one it had; on an iPad they stay mounted through every size, so crossing 1,000 pt or
/// compact never changes a view's identity. Layout itself is decided by the window's width and size classes alone.
enum DeskDevice {
    static let pad = UIDevice.current.userInterfaceIdiom == .pad
}

extension View {
    /// `apply` on an iPad alone (`DeskDevice.pad`, fixed at launch); a phone and the Duo get the view untouched.
    @ViewBuilder
    func padOnly<Modified: View>(_ apply: (Self) -> Modified) -> some View {
        if DeskDevice.pad { apply(self) } else { self }
    }

    /// `apply` on a phone and the Duo alone: what master does there, which an iPad does its own way.
    @ViewBuilder
    func offPad<Modified: View>(_ apply: (Self) -> Modified) -> some View {
        if DeskDevice.pad { self } else { apply(self) }
    }
}
