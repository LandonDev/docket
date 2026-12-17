import SwiftUI
import TempCodeClient
import TempCodeContract

/// LifeOS's six sectors, in the order its own screens list them.
enum Sectors {
    static let all: [(key: String, name: String)] = [
        ("cosmic", "Cosmic"), ("hypixel", "Hypixel"), ("purdue", "Purdue"), ("ref", "Ref"), ("unify", "Unify"), ("life", "Life")
    ]
}

/// The hosts with Work on, and which one a new thing lands on: the first,
/// unless there are several, when a Host row asks.
private struct WorkHostPicker: View {
    let hosts: [EnvironmentClient]
    @Binding var hostId: String

    var body: some View {
        if hosts.count > 1 {
            Picker("Host", selection: $hostId) {
                ForEach(hosts, id: \.environment.id) { Text($0.environment.name).tag($0.environment.id) }
            }
            .tcRow(.ruled)
        }
    }
}

/// New Job (a Work workspace), from the "Jobs" band's +: a name and the LifeOS
/// sector it serves (one Work workspace per sector per host). The host makes
/// its folder; the workspace opens when it lands.
struct NewWorkWorkspaceSheet: View {
    /// The field being typed in: its edge takes the accent (`tcField(focused:)`).
    @FocusState private var focus: String?
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var selection = JobSectorSelection()
    @State private var loaded: (review: Review, read: SectorRead)?
    @State private var operation = UUID().uuidString
    @State private var retry = 0
    private struct Review: Equatable {
        let host: String
        let connected: Bool
        let link: Int
        let status: LifeosStatus?
        let retry: Int
    }
    private var review: Review {
        let client = model.registry.client(hostId)
        let work = client?.work
        let connected = client?.hostState.link.takesWork == true && work?.linked == true && work?.keyRevoked == false
        return Review(host: hostId, connected: connected, link: work?.linkUps ?? 0, status: work?.lifeos, retry: retry)
    }

    /// Hide the old account's rows immediately, even before the replacement task starts.
    private var directory: SectorRead? {
        guard !hostId.isEmpty else { return nil }
        guard review.connected else { return .offline }
        guard let loaded, loaded.review == review else { return nil }
        return JobSectorSelection.visibleRead(loaded.read, lifeos: loaded.review.status?.lifeos)
    }
    private var choices: [(key: String, name: String)] {
        switch directory {
        case .ready(let value):
            return value.active.filter { $0.builtIn || value.canManage }.map { ($0.key, $0.label) }
        case .legacy: return Sectors.all
        default: return []
        }
    }
    private var choice: JobSectorSelection.Tag { selection.tag(in: directory, host: hostId) }
    private var validChoice: Bool { choice != .unavailable }

    private var pickerChoice: Binding<JobSectorSelection.Tag> {
        let shown = review
        let offered = directory
        return Binding(get: { choice }, set: { tag in
            guard shown == review, offered == directory, selection.choose(tag, in: offered, host: hostId) else { return }
            operation = UUID().uuidString
            error = nil
        })
    }

    @State private var hostId = ""
    @State private var saving = false
    @State private var error: JobSectorSelection.CreateFailure?

    /// Only a host whose key may make one (`workspace.create`, operate).
    private var hosts: [EnvironmentClient] { model.registry.ordered.filter { $0.work.isOn && $0.work.may(.workspaceCreate) } }

    var body: some View {
        let asked = review
        NavigationStack {
            List {
                Section {
                    TextField("Name", text: $name)
                        .textInputAutocapitalization(.words)
                        .focused($focus, equals: "name")
                        .workFieldRow(focused: focus == "name")
                        .accessibilityIdentifier("new-work-name")
                    Picker("Sector", selection: pickerChoice) {
                        Text("None").tag(JobSectorSelection.Tag.none)
                        if !validChoice {
                            Text("Unavailable").tag(JobSectorSelection.Tag.unavailable).disabled(true)
                        }
                        ForEach(choices, id: \.key) { sector in
                            Label { Text(sector.name) } icon: { SectorDot(sector: sector.key) }
                                .tag(JobSectorSelection.Tag.sector(sector.key))
                        }
                    }
                    .tcRow(.ruled)
                    WorkHostPicker(hosts: hosts, hostId: $hostId)
                } footer: {
                    // On the column's ground, never the system's footer band (`tcFooter`).
                    Group {
                        switch JobSectorSelection.feedback(for: choice, read: directory, host: model.registry.client(hostId)?.hostState) {
                        case .failedRead:
                            FailedRead(words: "Couldn’t load sectors.", retry: { retry += 1 }, insets: nil)
                        case .note(let words):
                            Text(words).textStep(.meta)
                        case nil:
                            EmptyView()
                        }
                        if let error, validChoice {
                            Text(error.message(for: asked.status?.lifeos)).textStep(.meta, tint: Tint.destructiveText)
                        }
                    }
                    .tcFooter()
                }
            }
            .tcList()
            .navigationTitle("New Job")
            .tcTitle("New Job")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button("Create") { Task { await create() } }
                            .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || hosts.isEmpty || !validChoice)
                    }
                }
            }
            .task(id: asked) {
                guard !Task.isCancelled, review == asked else { return }
                loaded = nil
                guard asked.connected, let client = model.registry.client(hostId) else { return }
                let value = await client.work.readSectors()
                guard !Task.isCancelled, review == asked else { return }
                loaded = (asked, value)
            }
            .onChange(of: hostId) { error = nil }
            .onAppear { if hostId.isEmpty { hostId = hosts.first?.environment.id ?? "" } }
        }
        .tcSheet(.form)
    }

    private func create() async {
        guard let client = model.registry.client(hostId) else { return }
        let submitted = review
        let submittedOperation = operation
        saving = true
        defer { saving = false }
        do {
            guard validChoice else { return }
            let title = name.trimmingCharacters(in: .whitespaces)
            let workspace: WorkspaceMeta
            if let sector = selection.key, let selectedFrom = selection.directory, selectedFrom.canManage {
                workspace = try await client.work.createJob(name: title, sector: sector, directory: selectedFrom, operation: operation)
            } else {
                workspace = try await client.work.createWorkspace(name: title, sector: selection.key)
            }
            dismiss()
            navigator.open(.workspace(key: ProjectPairs.key(client.environment.id, workspace)))
        } catch {
            guard submitted.host == hostId, submittedOperation == operation else { return }
            self.error = JobSectorSelection.CreateFailure(ActionError.wrap(error).message, lifeos: submitted.status?.lifeos)
            // The final read may have caught a change before the next status event.
            if selection.directory != nil { retry += 1 }
        }
    }
}

/// New Work Chat: a Work thread in no workspace, started with what he types.
/// It opens on its thread when the host has made it.
struct NewWorkChatSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var hostId = ""
    @State private var saving = false
    @State private var error: String?
    @FocusState private var focused: Bool

    /// Only a host whose key may start one (`session.create`, operate).
    private var hosts: [EnvironmentClient] { model.registry.ordered.filter { $0.work.isOn && $0.work.may(.sessionCreate) } }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TextField("What should it do?", text: $text, axis: .vertical)
                        .lineLimit(4...12)
                        .focused($focused)
                        .workFieldRow(focused: focused)
                        .accessibilityIdentifier("new-work-chat-text")
                    WorkHostPicker(hosts: hosts, hostId: $hostId)
                } footer: {
                    // On the column's ground, never the system's footer band (`tcFooter`).
                    Group {
                        if let error { Text(error).textStep(.meta, tint: Tint.destructiveText) }
                    }
                    .tcFooter()
                }
            }
            .tcList()
            .navigationTitle("New Chat")
            .tcTitle("New Chat")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button("Start") { Task { await start() } }
                            .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || hosts.isEmpty)
                    }
                }
            }
            .onAppear {
                if hostId.isEmpty { hostId = hosts.first?.environment.id ?? "" }
                focused = true
            }
        }
        .tcSheet(.form)
    }

    private func start() async {
        guard let client = model.registry.client(hostId) else { return }
        saving = true
        defer { saving = false }
        do {
            let session = try await client.work.newWorkChat(firstMessage: text.trimmingCharacters(in: .whitespacesAndNewlines))
            dismiss()
            navigator.open(.thread(environmentId: client.environment.id, sessionId: session.id, seq: nil))
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}
