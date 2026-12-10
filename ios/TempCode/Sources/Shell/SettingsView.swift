import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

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

/// Settings, from the Home navigation bar, in the desktop's Page anatomy: a
/// row's title, one muted line under it where the row needs one, one control
/// at its end; a heading over each group; hairlines between the rows from the
/// text edge. The computers, Work and Away; Notifications; Appearance; About
/// with Diagnostics, the app's version as its value. The words are the
/// Settings 2 glossary's: a computer, never a host.
struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @AppStorage("appearance") private var appearance = Appearance.system
    /// Where the switch sits while the permission prompt and the computers are
    /// asked; nil once they have answered and the registrar's word is true.
    @State private var pushPending: Bool?
    /// Diagnostics, from its row (and the proof's route).
    @State private var showsDiagnostics = false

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
                    // Away (the host menu's switches, `away.get` and `away.set`): Code and Work threads per computer.
                    // Its value is the computers' answers: bones while one is still out, never Off before it is known.
                    NavigationLink {
                        AwaySettingsScreen().sidebarButtonPage()
                    } label: {
                        let word = AwayWords.summary(clients.map(Self.awaySection))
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
                // A choice in a set: the tick at the end of the chosen row, as the desktop's Appearance page has it.
                ForEach(Appearance.allCases, id: \.self) { choice in
                    Button { appearance = choice } label: {
                        PageRow(choice.label, checked: appearance == choice)
                    }
                    .buttonStyle(.pressable)
                    .tcRow(.ruled)
                }
                SectionNote("System follows \(ThisDevice.thePhone)'s setting.")
            } header: {
                SectionHeader("Appearance")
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
        .navigationDestination(isPresented: $showsDiagnostics) { DiagnosticsScreen().sidebarButtonPage() }
        #if DEBUG
        // The proof's `diagnostics` route: Settings opens straight onto Diagnostics and its Work Checks.
        .task { if ProcessInfo.processInfo.environment["TC_TEST_ROUTE"] == "diagnostics" { showsDiagnostics = true } }
        #endif
    }

    /// One computer's Away as Settings shows it: its switches only once this link's read answered.
    static func awaySection(_ client: EnvironmentClient) -> AwayWords.Section {
        AwayWords.section(away: client.work.away.map { AwayKinds.any($0.state) }, read: client.work.awayRead, transport: client.status.transport)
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

/// Settings → Away: each computer's switches, the host menu's own
/// (`AwayMenuItem`, `away.get` and `away.set`): Code threads, and Work
/// threads while Work is on there. A flip goes to that computer alone, as the
/// menu's does; a refusal puts the switch back and says so in a toast.
struct AwaySettingsScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let clients = model.registry.ordered
        List {
            ForEach(clients, id: \.environment.id) { client in
                AwayComputerSection(client: client, named: clients.count > 1, last: client.environment.id == clients.last?.environment.id)
            }
        }
        .tcList()
        .pageMeasure(.page)
        .navigationTitle("Away")
        .tcTitle("Away")
        .accessibilityIdentifier("away-settings")
    }
}

/// One computer's Away: its switches once `away.get` has answered, their shape while it has not, and a line when it
/// will not (out of reach, or a computer from before Away).
private struct AwayComputerSection: View {
    let client: EnvironmentClient
    let named: Bool
    /// The last section carries the screen's one footer, what Away does.
    let last: Bool

    var body: some View {
        let work = client.work
        // A thread's scope is stamped once at create: read untracked, so a session publish never redraws Away.
        let switches = work.awaySwitches { id in client.currentSession(id)?.scope }
            .filter { $0.kind != .work || work.isOn }
        Section {
            // Switches only once this link's read answered; old-release words only for a reply that says so; a read
            // still out is bones; a failed one keeps its line and Retry, whatever was held before (the council's rounds
            // 3 and 4).
            switch SettingsView.awaySection(client) {
            case .switches:
                ForEach(switches) { item in
                    let title = AwayWords.title(item.kind)
                    PageRow(title, detail: item.tally) {
                        Toggle(title, isOn: Binding(get: { item.on }, set: { on in Task { await flip(item.kind, on) } }))
                            .labelsHidden()
                            .disabled(!work.may(.awaySet))
                            .accessibilityIdentifier("away-settings-\(item.id)")
                    }
                    .tcRow(.ruled)
                }
            case .unreachable:
                SectionNote(ConnectionSentence.text(name: client.environment.name, status: client.status, now: .now))
            case .unsupported:
                SectionNote("Away needs a newer Docket on \(nameInLine(client.environment.name)).")
            case .failed:
                HStack(spacing: Layout.pageRowGap) {
                    Text("\(nameAtStart(client.environment.name)) did not answer.")
                        .textStep(.meta, tint: Tint.destructiveText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button("Retry") { Task { await work.readAway() } }
                        .tcButton(.secondary, size: .small)
                }
                .padding(.vertical, Layout.pageRowVertical)
                .tcRow(.ruled)
            case .waiting:
                SettingsPlaceholderRows(labels: [AwayWords.title(.code)], toggles: true, look: .ruled)
            }
            let lines = (SettingsView.awaySection(client).answered && !work.may(.awaySet) ? ["\(ThisDevice.Opening.thisPhone) may not change Away on \(nameInLine(client.environment.name))."] : []) + (last ? [AwayWords.footer] : [])
            SectionNote(lines: lines)
        } header: {
            if named { SectionHeader(client.environment.name) }
        }
    }

    private func flip(_ kind: AwayKinds.Kind?, _ on: Bool) async {
        do { try await client.work.setAway(kind, on) } catch {
            FleetToastCenter.shared.post(message: "Away not changed: \(ActionError.wrap(error).message)")
        }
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
