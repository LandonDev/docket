import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

/// Settings, from the Home navigation bar, in the desktop's Page anatomy: a
/// row's title, one muted line under it where the row needs one, one control
/// at its end; a heading over each group; hairlines between the rows from the
/// text edge. The computers and what they have used; what a thread starts on;
/// Away and Work; Notifications; Appearance; About with Diagnostics, the app's
/// version as its value. The words are the Settings 2 glossary's: a computer,
/// never a host.
struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @AppStorage("appearance") private var appearance = Appearance.system
    /// Where the switch sits while the permission prompt and the computers are
    /// asked; nil once they have answered and the registrar's word is true.
    @State private var pushPending: Bool?
    /// Diagnostics, from its row (and the proof's route).
    @State private var showsDiagnostics = false
    #if DEBUG
    @State private var proofPage: String?
    #endif
    /// The values of the two rows every computer keeps alike, read each time Settings shows.
    @State private var shared = (newThreads: String?.none, models: String?.none)

    var body: some View {
        let clients = model.registry.ordered
        let push = model.registry.push
        let summary = HostsSummary.text(clients)
        List {
            Section {
                NavigationLink(value: Route.hosts) {
                    // The value stays at the end while it fits and drops under the title by the kit's one rule, as
                    // Away's does; with no computer the line under the title says how to add one. The link draws its
                    // own chevron.
                    PageRow("Computers", detail: clients.isEmpty ? "Sign \(ThisDevice.thisPhone) in to a computer to see its threads here." : nil, value: summary)
                }
                .monospacedDigit()
                .accessibilityIdentifier("hosts-row")
                .tcRow(.ruled)

                if !clients.isEmpty {
                    NavigationLink {
                        UsageScreen().sidebarButtonPage()
                    } label: {
                        PageRow("Usage", value: Usage.summary(Usage.rows(clients.compactMap(\.accounts.snapshot), now: Int(Date.now.timeIntervalSince1970 * 1000))))
                    }
                    .monospacedDigit()
                    .accessibilityIdentifier("usage-row")
                    .tcRow(.ruled)
                }

                // Work (milestone 46): each computer's switch, LifeOS, grants and tool rules. It holds its place, in the
                // row's shape, until a computer has answered.
                if !clients.isEmpty {
                    switch WorkRowState.of(clients.map { (answered: $0.work.settings != nil, settled: Self.settled($0.status)) }) {
                    case .shown:
                        NavigationLink(value: Route.workSettings) { PageRow("Work") { EmptyView() } }
                            .accessibilityIdentifier("work-settings-row")
                            .tcRow(.ruled)
                    case .waiting:
                        SettingsPlaceholderRows(labels: ["Work"], look: .ruled)
                    case .hidden:
                        EmptyView()
                    }
                    // Away (`away.get` and `away.set`): one state over every computer, a switch per workspace on its page.
                    // Its value is the computers' answers: bones while one is still out, never Off before it is known.
                    NavigationLink {
                        AwaySettingsScreen().sidebarButtonPage()
                    } label: {
                        let word = AwayWords.summary(clients.map(Self.awaySection), sheet: AwayPresses.sheet(clients))
                        PageRow("Away") {
                            if let word {
                                Text(word)
                                    .textStep(.title, tint: Ink.muted)
                                    .lineLimit(1)
                            } else {
                                Bones { Text("Off").textStep(.title) }
                                    .fixedSize()
                                    // The link's name stands alone while its value is out (the kit's `Bones(label: nil)` replaces this).
                                    .accessibilityHidden(true)
                            }
                        }
                    }
                    .accessibilityIdentifier("away-settings-row")
                    .tcRow(.ruled)
                }

                NavigationLink {
                    AppearanceSettingsScreen().sidebarButtonPage()
                } label: {
                    PageRow("Appearance", value: appearance.label)
                }
                .accessibilityIdentifier("appearance-row")
                .tcRow(.ruled)
            }

            if !clients.isEmpty {
                Section {
                    NavigationLink {
                        NewThreadsSettingsScreen().sidebarButtonPage()
                    } label: {
                        PageRow("New Threads", value: shared.newThreads)
                    }
                    .accessibilityIdentifier("new-threads-row")
                    .tcRow(.ruled)
                    NavigationLink {
                        AgentModelsScreen().sidebarButtonPage()
                    } label: {
                        PageRow("Models Agents May Run On", value: shared.models)
                    }
                    .monospacedDigit()
                    .accessibilityIdentifier("agent-models-row")
                    .tcRow(.ruled)
                } header: {
                    SectionHeader("Threads")
                }
            }

            Section {
                // One row: the switch, and under the title the registration's state when the switch cannot say it,
                // then what the switch does or what stands in its way. Both are the row's line, so the switch's
                // combined element reads them.
                PageRow("Notify \(ThisDevice.thisPhone)", detail: [pushWord(push), pushDetail(push)].compactMap { $0 }.joined(separator: "\n")) {
                    Toggle("Notify \(ThisDevice.thisPhone)", isOn: pushBinding)
                        .labelsHidden()
                        .accessibilityIdentifier("push-row")
                }
                .animation(Motion.crossFade, value: pushWord(push))
                .tcRow(.ruled)
                if push.enabled, push.permission == .denied {
                    Button { openSystemSettings() } label: {
                        PageRow("Allow in Settings", chevron: true)
                    }
                    .buttonStyle(.pressable)
                    .tcRow(.ruled)
                }
            } header: {
                SectionHeader("Notifications")
            }

            Section {
                // The app's version is the row's value: the first thing to read off a screenshot when a computer says
                // the app is too old, and clear of the tab bar (the council's round 1). The contract it speaks is on
                // Diagnostics.
                NavigationLink {
                    DiagnosticsScreen().sidebarButtonPage()
                } label: {
                    PageRow("Diagnostics", value: AppVersion.line)
                        .monospacedDigit()
                }
                .accessibilityIdentifier("diagnostics-row")
                .tcRow(.ruled)
            } header: {
                SectionHeader("About")
            }
        }
        .tcList()
        .pageMeasure(.page)
        .navigationTitle("Settings")
        .tcTitle("Settings")
        // Again as each link opens: a read made before it fails at once, and the row would stay without its value.
        .task(id: clients.filter { $0.status.transport == .open }.map(\.environment.id)) { for client in clients { await client.loadAccounts() } }
        .task(id: SharedSettings.reader(clients)?.environment.id) { await readShared() }
        .navigationDestination(isPresented: $showsDiagnostics) { DiagnosticsScreen().sidebarButtonPage() }
        #if DEBUG
        // The proof's `diagnostics` route: Settings opens straight onto Diagnostics and its Work Checks. Under
        // `settings`, TC_TEST_OPEN names one of its pages (`SettingsProofPage`).
        .task {
            switch ProcessInfo.processInfo.environment["TC_TEST_ROUTE"] {
            case "diagnostics": showsDiagnostics = true
            case "settings": if let page = TestHooks.open, TestHooks.once("settings-page") { proofPage = page }
            default: break
            }
        }
        .navigationDestination(item: $proofPage) { SettingsProofPage(name: $0).sidebarButtonPage() }
        #endif
    }

    private func readShared() async {
        guard let client = SharedSettings.reader(model.registry.ordered) else { return }
        let choice = CatalogChoice(provider: .claude, model: "", reasoning: nil, catalog: client.catalog)
        await choice.load(client)
        if let defaults = try? await client.globalDefaults() { shared.newThreads = NewThreadDefaults.summary(defaults, catalog: choice.catalog) }
        if let rules = try? await client.agentRules(), choice.catalog != nil { shared.models = AgentModels.summary(AgentModels.groups(rules, providers: choice.providers)) }
    }

    /// One computer's Away as Settings shows it: its switches only once this link's read answered.
    static func awaySection(_ client: EnvironmentClient) -> AwayWords.Section {
        AwayWords.section(away: client.work.away.map { _ in client.work.awayOn }, read: client.work.awayRead, transport: client.status.transport)
    }

    /// A link that has answered or stopped trying: its Work settings will not come by waiting.
    static func settled(_ status: EnvironmentStatus) -> Bool {
        switch status.transport {
        case .open, .offline, .unauthorized: true
        case .connecting, .reconnecting, .suspended: false
        }
    }

    private var pushBinding: Binding<Bool> {
        Binding(
            get: { pushPending ?? model.registry.push.enabled },
            set: { on in
                guard pushPending == nil else { return }
                pushPending = on
                Task {
                    await model.setPushEnabled(on)
                    pushPending = nil
                }
            }
        )
    }

    private func pushWord(_ push: PushRegistrar) -> String? {
        if let pending = pushPending { return pending ? "Turning on…" : "Turning off…" }
        return NotificationWords.beside(push.summary)
    }

    /// The one muted line under the row: what the switch does, or what stands in its way.
    private func pushDetail(_ push: PushRegistrar) -> String {
        guard push.enabled else { return "Approvals, questions, errors and finished work from every computer." }
        if push.permission == .denied { return "Notifications for Docket are turned off in \(ThisDevice.thePhone)'s Settings." }
        if let error = push.tokenError { return "\(ThisDevice.Opening.thePhone) could not register for push: \(sentence(error))" }
        if push.device == nil { return "Waiting for \(ThisDevice.thePhone)'s push token." }
        if let failure = push.failures.values.first { return "A computer refused the registration: \(sentence(failure))" }
        let registered = push.statuses.values.filter(\.registered)
        if registered.contains(where: { $0.relay == .ok }) { return "Approvals, questions, errors and finished work come here from every computer." }
        if let failed = registered.first(where: { $0.relay == .failed }) {
            return failed.error.map { "A computer could not reach the relay: \(sentence($0))" } ?? "A computer could not reach the relay."
        }
        if !registered.isEmpty { return "A computer has no relay to Apple; its notifications stay on it." }
        return "Registering with the computers."
    }

    private func openSystemSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        openURL(url)
    }
}

/// The Computers row's value: the single computer's name, or the count.
/// Each one's state is on the Computers list, said once there.
enum HostsSummary {
    @MainActor
    static func text(_ clients: [EnvironmentClient]) -> String {
        clients.isEmpty ? "None" : clients.count == 1 ? clients[0].environment.name : "\(clients.count)"
    }
}

/// The app's version and build, "1.0.401 (5)", read from the bundle.
enum AppVersion {
    static var line: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "0"
        let build = info?["CFBundleVersion"] as? String ?? "0"
        return "\(version) (\(build))"
    }
}

#if DEBUG
/// A page of Settings by name, for the proof's shots: what its row opens.
private struct SettingsProofPage: View {
    let name: String

    var body: some View {
        switch name {
        case "usage": UsageScreen()
        case "usage-accounts": UsageAccounts(provider: "claude")
        case "away": AwaySettingsScreen()
        case "away-history": AwayHistoryScreen()
        case "appearance": AppearanceSettingsScreen()
        case "new-threads": NewThreadsSettingsScreen()
        case "models": AgentModelsScreen()
        default: EmptyView()
        }
    }
}
#endif
