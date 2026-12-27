import SwiftUI
import TempCodeClient
import TempCodeContract

/// System, light or dark, remembered.
enum Appearance: String, CaseIterable {
    case system
    case light
    case dark

    var scheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }

    var label: String {
        switch self {
        case .system: "System"
        case .light: "Light"
        case .dark: "Dark"
        }
    }
}

/// The look chosen for a workspace on this phone, by `HomeWorkspace.id`. A workspace with none wears the phone's own.
@MainActor @Observable
final class WorkspaceLookStore {
    static let shared = WorkspaceLookStore()
    private static let key = "workspaceLooks"
    private(set) var choices: [String: String]

    init() {
        choices = UserDefaults.standard.dictionary(forKey: Self.key) as? [String: String] ?? [:]
    }

    func set(_ look: Appearance?, for workspace: HomeWorkspace) {
        // A choice made on one copy, before the copies were linked, goes with the new one.
        for copy in workspace.members { choices["\(copy.environmentId):\(copy.workspace.id)"] = nil }
        choices[workspace.id] = look?.rawValue
        UserDefaults.standard.set(choices, forKey: Self.key)
    }
}

/// The window wears the look of the workspace on screen (docs/agents/appearance.md), else the phone's own. A leaf of
/// the root (RootWatchers.swift): with no workspace's look chosen it reads the phone's alone.
struct WornLook: ViewModifier {
    let tab: AppTab
    let navigators: [ShellNavigator]
    @Environment(AppModel.self) private var model
    @AppStorage("appearance") private var appearance = Appearance.system
    @State private var worn: Appearance?

    func body(content: Content) -> some View {
        content
            .preferredColorScheme((worn ?? appearance).scheme)
            .onChange(of: place, initial: true) { _, place in worn = place.flatMap(look) }
    }

    /// What the look follows: the route on screen, the choices, and the lists that say which workspace holds it.
    private struct Place: Equatable {
        let route: Route?
        let choices: [String: String]
        let lists: [Int]
    }

    private var place: Place? {
        let choices = WorkspaceLookStore.shared.choices
        guard !choices.isEmpty, let navigator = navigators.first(where: { $0.tab == tab }) else { return nil }
        return Place(route: navigator.detailRoot ?? navigator.sidebarPath.last, choices: choices, lists: model.registry.ordered.map { $0.completeLists &+ $0.catalogStamp })
    }

    private func look(_ place: Place) -> Appearance? {
        let hosts = HomeRows.inputs(model.registry.ordered, current: true)
        return WorkspaceLooks.choice(WorkspaceLooks.key(of: place.route, hosts: hosts), in: place.choices, hosts: hosts).flatMap(Appearance.init)
    }
}

/// Settings → Appearance: the phone's look, then each workspace's own.
struct AppearanceSettingsScreen: View {
    @Environment(AppModel.self) private var model
    @AppStorage("appearance") private var appearance = Appearance.system

    var body: some View {
        let hosts = HomeRows.inputs(model.registry.ordered, current: true)
        let workspaces = HomeSections.workspaces(of: hosts)
        List {
            Section {
                // A choice in a set: the tick at the end of the chosen row, as the desktop's Appearance page has it.
                ForEach(Appearance.allCases, id: \.self) { choice in
                    Button { appearance = choice } label: {
                        PageRow(choice.label, detail: choice == .system ? "Follows \(ThisDevice.thePhone)'s setting" : nil, checked: appearance == choice)
                    }
                    .buttonStyle(.pressable)
                    .tcRow(.ruled)
                }
            }
            if !workspaces.isEmpty {
                Section {
                    ForEach(workspaces) { workspace in
                        let look = WorkspaceLooks.choice(workspace.id, in: WorkspaceLookStore.shared.choices, hosts: hosts).flatMap(Appearance.init)
                        PageRow(workspace.name, value: look?.label ?? "Same") {
                            Menu {
                                Picker(workspace.name, selection: Binding(get: { look }, set: { WorkspaceLookStore.shared.set($0, for: workspace) })) {
                                    Text("Same as Above").tag(Appearance?.none)
                                    Text(Appearance.light.label).tag(Appearance?.some(.light))
                                    Text(Appearance.dark.label).tag(Appearance?.some(.dark))
                                }
                            } label: {
                                MenuValue(look?.label ?? "Same")
                            }
                        }
                        .accessibilityIdentifier("look-\(workspace.id)")
                        .tcRow(.ruled)
                    }
                } header: {
                    SectionHeader("Workspaces")
                }
            }
        }
        .tcList()
        .pageMeasure(.page)
        .navigationTitle("Appearance")
        .tcTitle("Appearance")
        .accessibilityIdentifier("appearance-settings")
    }
}
