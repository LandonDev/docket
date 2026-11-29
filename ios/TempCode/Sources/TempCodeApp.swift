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
    }

    var body: some Scene {
        WindowGroup {
            RootView()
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
