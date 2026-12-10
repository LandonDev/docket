import SwiftUI
import TempCodeClient

@main
struct TempCodeApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) private var pushDelegate
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        Caret.accent()
        // The device's words ("this iPad"), once, before the first scene draws a string (Support/ThisDevice.swift).
        ThisDevice.set(DeskDevice.pad ? .pad : .phone)
        // Whether the keyboard is up, from before any board is drawn (Shell/TouchClock.swift).
        _ = KeyboardWatch.shared
        // The font's weights and a glyph loaded off the main thread, before the first rows mount (Shell/RenderWarmup.swift).
        RenderWarmup.start()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                // When he last touched the app: what a board on screen counts as read (Shell/TouchClock.swift).
                .background(TouchClockAnchor())
                .environment(model)
                .environment(model.router)
                .task { await model.start() }
        }
        .onChange(of: scenePhase) { _, phase in
            Task { await model.scenePhaseChanged(phase) }
        }
        // The iPad's menus and the held-⌘ sheet, from the key table (Desk/DeskCommands.swift). Off the iPad nothing is
        // installed: the system's New group and its menus stay as they were.
        .commands {
            if DeskDevice.pad { DeskCommands() }
        }
    }
}
