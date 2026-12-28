import SwiftUI
import TempCodeClient
import TempCodeContract

/// Settings → Work's jobs (M5b): one row a Work workspace of the computer, pushing its settings to read. They are set
/// on the computer, where its folders, Start places and Mail's settings are too.
struct JobSettingsSection: View {
    let client: EnvironmentClient

    var body: some View {
        let jobs = client.workspaces.filter { $0.kind == .work }
        if client.work.isOn, !jobs.isEmpty, client.work.may(.workspaceGet) {
            Section {
                ForEach(jobs, id: \.id) { job in
                    NavigationLink {
                        JobSettingsView(client: client, workspace: job)
                    } label: {
                        // A bare navigation row; the job's dot beside its name, never in a mark column.
                        HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                            SectorDot(sector: job.sector, size: Layout.dotSize)
                            Text(job.name).textStep(.title)
                        }
                    }
                    .tcRow()
                    .accessibilityIdentifier("work-settings-job")
                }
            } header: {
                SectionHeader("Jobs")
            }
        }
    }
}

/// A job's settings, read only: the model its threads start on, its effort, whether it learns his writing from his sent
/// mail, the Windows VM, the computers its threads may use. Its one press is "Open on <computer>", which opens Settings
/// → Work there. While the read is out the rows hold their shape. The settings anatomy: `PageRow`s, ruled.
struct JobSettingsView: View {
    @Environment(AppModel.self) private var model
    let client: EnvironmentClient
    let workspace: WorkspaceMeta
    @State private var settings: Methods.WorkWorkspaceGet.Output?
    @State private var error: String?
    @State private var revealing = false

    var body: some View {
        List {
            if let settings {
                Section {
                    PageRow("Model", value: settings.model ?? "Default").tcRow(.ruled)
                    if let reasoning = settings.reasoning { PageRow("Effort", value: reasoning.capitalized).tcRow(.ruled) }
                    PageRow("Learn how I write from my sent mail", value: settings.voice ? "On" : "Off").tcRow(.ruled)
                    if let vm = settings.windowsVm { PageRow("Windows VM", value: vm ? "On" : "Off").tcRow(.ruled) }
                }
                if !settings.mayUseDesktop.isEmpty {
                    Section {
                        ForEach(settings.mayUseDesktop, id: \.self) { id in
                            PageRow(model.registry.client(id)?.environment.name ?? id).tcRow(.ruled)
                        }
                    } header: {
                        SectionHeader("Computers its threads may use")
                    }
                }
                // Settings → Work on the computer: the host asks admin for a Settings target (reveal.ts), beyond reveal.
                if client.work.may(.reveal), client.environment.caps.contains(.admin) {
                    Section {
                        Button {
                            Task { await reveal() }
                        } label: {
                            PageRow("Open on \(client.environment.name)") {
                                if revealing { ProgressView() }
                            }
                        }
                        .buttonStyle(.pressable)
                        .disabled(revealing)
                        .tcRow()
                        .accessibilityIdentifier("job-settings-reveal")
                    }
                }
            } else if let error {
                Section {
                    Text(error).textStep(.meta, tint: Tint.destructiveText).tcRow()
                    Button("Try Again") { self.error = nil; Task { await load() } }
                        .tcButton(.secondary, size: .small)
                        .tcRow()
                }
            } else {
                Section { SettingsPlaceholderRows(labels: ["Model", "Effort", "Learn how I write from my sent mail"]).tcRow() }
            }
        }
        .tcList()
        .pageMeasure(.page)
        .navigationTitle(workspace.name)
        .tcTitle(workspace.name)
        .readsHost(client, rev: 0, holds: settings != nil) { await load() }
        .accessibilityIdentifier("job-settings")
    }

    private func load() async {
        do {
            settings = try await client.work.workspaceSettings(workspace.id)
            error = nil
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }

    private func reveal() async {
        revealing = true
        defer { revealing = false }
        do {
            try await client.work.reveal(RevealTarget(settings: .work))
            FleetToastCenter.shared.post(note: "Opened on \(client.environment.name)")
        } catch {
            FleetToastCenter.shared.post(message: ActionError.wrap(error).message)
        }
    }
}
