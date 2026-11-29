import SwiftUI
import TempCodeClient

/// The shell's one shape fact (`ShellPose`), published by `RootView` from
/// the window's size classes and its own bounds. Every screen reads this,
/// never `horizontalSizeClass`, for a shell decision: the detail column's
/// own size class is the system's and is not promised.
extension EnvironmentValues {
    @Entry var shellPose: ShellPose = .stack(short: false)
}

extension SizeClass {
    init?(_ sizeClass: UserInterfaceSizeClass?) {
        switch sizeClass {
        case .compact?: self = .compact
        case .regular?: self = .regular
        default: return nil
        }
    }
}

extension View {
    /// The old pose-driven title mode, now inline in every pose: a screen takes `.tcTitle` beside its
    /// `.navigationTitle` instead.
    func shellTitleDisplay() -> some View { navigationBarTitleDisplayMode(.inline) } // shim: goes at the Hold
}
