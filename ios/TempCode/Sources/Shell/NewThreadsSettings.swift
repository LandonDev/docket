import SwiftUI
import TempCodeClient
import TempCodeContract

/// The settings every computer keeps alike (New threads, the models agents may run on): read from a computer in reach,
/// written through one whose key may, which passes them on (docs/agents/new-thread-access.md).
@MainActor
enum SharedSettings {
    static func writer(_ clients: [EnvironmentClient]) -> EnvironmentClient? {
        clients.first { !$0.environment.isRelayed && $0.status.transport == .open && $0.environment.allows(.admin) }
    }

    static func reader(_ clients: [EnvironmentClient]) -> EnvironmentClient? {
        writer(clients) ?? clients.first { !$0.environment.isRelayed && $0.status.transport == .open }
    }

    /// What locks the rows: no key here may change them. Nil when one may, or while no computer is in reach.
    static func lock(_ clients: [EnvironmentClient]) -> String? {
        guard writer(clients) == nil, reader(clients) != nil else { return nil }
        return "\(ThisDevice.Opening.thisPhone) may not change these. Sign in again with a link that may manage the computer."
    }
}

/// Settings → New threads: the model, effort and access a new thread takes where nothing was picked, in every
/// workspace without a choice of its own.
struct NewThreadsSettingsScreen: View {
    @Environment(AppModel.self) private var model
    @State private var defaults: ThreadDefaults?
    @State private var choice: CatalogChoice?
    @State private var failed: String?
    @State private var saving = false
    @State private var askingFull = false

    var body: some View {
        let clients = model.registry.ordered
        let reader = SharedSettings.reader(clients)
        let lock = SharedSettings.lock(clients)
        List {
            if let defaults, let choice, let reader {
                Section {
                    PageRow("Model", value: choice.modelLabel) {
                        ModelMenu(choice: choice) { MenuValue(choice.modelLabel) }
                    }
                    .accessibilityIdentifier("new-threads-model")
                    .tcRow(.ruled)
                    if choice.levels.count > 1, let level = choice.reasoning {
                        PageRow("Effort", value: level.label) {
                            ReasoningMenu(choice: choice) { MenuValue(level.label) }
                        }
                        .accessibilityIdentifier("new-threads-effort")
                        .tcRow(.ruled)
                    }
                }
                .disabled(lock != nil || saving)
                .task(id: CatalogChoice.trigger(reader)) { await choice.load(reader) }
                .onChange(of: Pick(key: choice.key, reasoning: choice.reasoning)) { _, pick in
                    guard choice.picked else { return }
                    save { NewThreadDefaults.setting($0, provider: pick.key.provider, model: pick.key.model, reasoning: pick.reasoning) }
                }
                Section {
                    ForEach(PermissionPolicy.choices, id: \.rawValue) { policy in
                        Button { pick(policy) } label: {
                            PageRow(policy.label, detail: PermissionWords.hint(policy), checked: defaults.permission == policy)
                        }
                        .buttonStyle(.pressable)
                        .accessibilityIdentifier("new-threads-\(policy.rawValue)")
                        .tcRow(.ruled)
                    }
                    if let lock { SectionNote(lock) }
                } header: {
                    SectionHeader("Access")
                }
                .disabled(lock != nil || saving)
            } else if let failed {
                FailedRead(words: failed, retry: { await read() }, identifier: "new-threads-failed")
            } else if reader == nil {
                SectionNote("No computer is in reach.")
            } else {
                Section { SettingsPlaceholderRows(labels: ["Model", "Effort"], look: .ruled) }
                Section {
                    SettingsPlaceholderRows(labels: PermissionPolicy.choices.map(\.label), look: .ruled)
                } header: {
                    SectionHeader("Access")
                }
            }
        }
        .tcList()
        .pageMeasure(.page)
        .navigationTitle("New Threads")
        .tcTitle("New Threads")
        .accessibilityIdentifier("new-threads")
        .task(id: reader?.environment.id) { await read() }
        .confirmationDialog("Start new threads at Full access?", isPresented: $askingFull, titleVisibility: .visible) {
            Button("Use Full Access") { save { NewThreadDefaults.setting($0, permission: .auto) } }
        } message: {
            Text("They change files and run commands without asking.")
        }
    }

    private struct Pick: Equatable {
        let key: ModelKey
        let reasoning: Reasoning?
    }

    private func pick(_ policy: PermissionPolicy) {
        guard policy != defaults?.permission else { return }
        if policy == .auto { askingFull = true } else { save { NewThreadDefaults.setting($0, permission: policy) } }
    }

    private func read() async {
        guard let client = SharedSettings.reader(model.registry.ordered) else { return }
        do {
            take(try await client.globalDefaults(), catalog: client.catalog)
            failed = nil
        } catch {
            if defaults == nil { failed = ActionError.wrap(error).message }
        }
    }

    private func take(_ set: ThreadDefaults, catalog: Catalog?) {
        defaults = set
        if let choice {
            choice.follow(provider: set.provider, model: set.model, reasoning: set.reasoning)
        } else {
            choice = CatalogChoice(provider: set.provider, model: set.model, reasoning: set.reasoning, catalog: catalog, follows: true)
        }
    }

    /// Written over the set as it stands on the computer now; a refusal puts the rows back and says why.
    private func save(_ change: @escaping (ThreadDefaults) -> ThreadDefaults) {
        guard !saving, let client = SharedSettings.writer(model.registry.ordered), let shown = defaults else { return }
        saving = true
        defaults = change(shown)
        Task {
            do {
                let next = change(try await client.globalDefaults())
                try await client.setGlobalDefaults(next)
                take(next, catalog: client.catalog)
            } catch {
                take(shown, catalog: client.catalog)
                FleetToastCenter.shared.post(message: "New threads not changed: \(ActionError.wrap(error).message)")
            }
            saving = false
        }
    }
}

/// Settings → "Models agents may run on": the catalog by agent app, a switch per model.
struct AgentModelsScreen: View {
    @Environment(AppModel.self) private var model
    @State private var rules: OrchestrationRules?
    @State private var choice: CatalogChoice?
    @State private var failed: String?
    /// Where a pressed switch sits until the computer has answered, by row.
    @State private var pressed: [String: Bool] = [:]

    var body: some View {
        let clients = model.registry.ordered
        let reader = SharedSettings.reader(clients)
        let lock = SharedSettings.lock(clients)
        let groups = rules.flatMap { rules in choice.map { AgentModels.groups(rules, providers: $0.providers) } } ?? []
        List {
            if !groups.isEmpty {
                if let lock { SectionNote(lock) }
                ForEach(groups) { group in
                    Section {
                        ForEach(group.rows) { row in
                            PageRow(row.name, detail: row.leadOnly && pressed[row.id] == nil ? "Lead threads only" : nil) {
                                Toggle(row.name, isOn: Binding(get: { pressed[row.id] ?? row.on }, set: { flip(row, $0) }))
                                    .labelsHidden()
                                    .accessibilityIdentifier("agent-model-\(row.id)")
                            }
                            // One write at a time: each is the whole set, read and put back.
                            .disabled(lock != nil || !pressed.isEmpty)
                            .tcRow(.ruled)
                        }
                    } header: {
                        SectionHeader(group.name)
                    }
                }
            } else if let failed {
                FailedRead(words: failed, retry: { await read() }, identifier: "agent-models-failed")
            } else if reader == nil {
                SectionNote("No computer is in reach.")
            } else {
                SettingsPlaceholderRows(labels: ["A model", "Another model", "A third", "One more"], toggles: true, look: .ruled)
            }
        }
        .tcList()
        .pageMeasure(.page)
        .navigationTitle("Models")
        .tcTitle("Models")
        .accessibilityIdentifier("agent-models")
        .task(id: reader?.environment.id) { await read() }
    }

    private func read() async {
        guard let client = SharedSettings.reader(model.registry.ordered) else { return }
        do {
            let now = try await client.agentRules()
            let choice = choice ?? CatalogChoice(provider: .claude, model: "", reasoning: nil, catalog: client.catalog)
            await choice.load(client)
            guard choice.catalog != nil else {
                failed = CatalogLoad.failedLine
                return
            }
            self.choice = choice
            rules = now
            failed = nil
        } catch {
            if rules == nil { failed = ActionError.wrap(error).message }
        }
    }

    private func flip(_ row: AgentModels.Row, _ on: Bool) {
        guard pressed.isEmpty, let client = SharedSettings.writer(model.registry.ordered) else { return }
        pressed[row.id] = on
        Task {
            do {
                rules = try await client.allowModel(row.provider, row.model, on)
            } catch {
                FleetToastCenter.shared.post(message: "\(row.name) not changed: \(ActionError.wrap(error).message)")
            }
            pressed = [:]
        }
    }
}
