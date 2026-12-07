import SwiftUI
import TempCodeClient
import TempCodeContract

// The sheets that make or name a thread: Start a build from a plan, New
// thread from a workspace or a project, Rename. Each is the system sheet
// at medium and large, 16 pt corners, on the popover ground (`tcSheet`),
// Cancel on the left and the one confirming verb on the right, off until the
// form is valid. Each form is a plain list (`tcList`) of bare rows; the type
// is an inline picker with the type's glyph and the desktop's one-line hint;
// the model and reasoning rows open the host's catalog (ComposerStyles.swift).

/// The model row and the reasoning row of a sheet, over the catalog: each
/// a native-looking value row whose menu is the same one the composer's
/// chips open. The reasoning row shows only for a model with levels.
struct ModelReasoningRows: View {
    let client: EnvironmentClient
    @Bindable var choice: CatalogChoice

    var body: some View {
        Group {
            if choice.catalog == nil {
                // The composer's row's words: the host's wait, the spinner, else Couldn't load models with Retry.
                LabeledContent("Model") {
                    if let wait = CatalogLoad.waitLine(hostName: client.environment.name, transport: client.status.transport, hasCatalog: false) {
                        Text(wait)
                            .foregroundStyle(.secondary)
                    } else if choice.loading || choice.retrying {
                        ProgressView()
                            .controlSize(.small)
                    } else {
                        HStack(spacing: Layout.tagGap) {
                            Text(CatalogLoad.failedLine)
                                .foregroundStyle(.secondary)
                            Button("Retry") { Task { await choice.retry(client) } }
                                .fontWeight(.medium)
                        }
                    }
                }
            } else {
                LabeledContent("Model") {
                    ModelMenu(choice: choice) {
                        ValueChevron(text: choice.modelLabel)
                    }
                }
                .accessibilityElement(children: .combine)
                if choice.levels.count > 1, let level = choice.reasoning {
                    LabeledContent("Effort") {
                        ReasoningMenu(choice: choice) {
                            ValueChevron(text: level.label)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .task { await choice.load(client) }
    }
}

/// A row's value as the system draws a menu picker's: the value in
/// muted, the up-down chevron beside it in the faint ink (it may be missed).
private struct ValueChevron: View {
    let text: String

    var body: some View {
        HStack(spacing: 5) {
            Text(text)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Glyph(.chevronUpChevronDown, size: .small)
                .foregroundStyle(.tertiary)
        }
        .contentShape(Rectangle())
    }
}

extension PermissionPolicy {
    /// The desktop's words, shared with the row under the composer.
    nonisolated var label: String { PermissionWords.label(self) }

    static let choices = PermissionWords.choices

    /// The mode's glyph, the desktop's AccessPicker icons.
    nonisolated var symbol: String {
        switch self {
        case .safe: "lock"
        case .edits: "pencil"
        case .auto: "lock.open"
        case .unknown: "lock"
        }
    }
}

extension ThreadChoices.Pick {
    /// Master is said as a type: its own word, hint and mark over the chat it is.
    var label: String { master ? "Master" : type.label }
    var hint: String { master ? "Start and supervise a batch of threads" : type.hint }
    var icon: Icon { master ? .crown : type.icon }
    /// The crown is a mark and no type's glyph: muted, as on a board's row.
    var tint: Color { master ? Ink.muted : type.tint }
}

/// One thread type with its tinted glyph, title, and hint. A choice on the New thread
/// sheet also draws its check on the title's line.
struct ThreadTypeRow: View {
    let pick: ThreadChoices.Pick
    let checked: Bool?
    @ScaledMetric(relativeTo: .subheadline) private var glyphWidth = Layout.glyphWidth

    init(type: ThreadType) {
        self.init(pick: ThreadChoices.Pick(type: type))
    }

    init(pick: ThreadChoices.Pick, checked: Bool? = nil) {
        self.pick = pick
        self.checked = checked
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            Glyph(pick.icon, label: pick.label)
                .foregroundStyle(pick.tint)
                .frame(width: glyphWidth)
            VStack(alignment: .leading, spacing: 2) {
                Text(pick.label)
                    .textStep(.title)
                Text(pick.hint)
                    .textStep(.meta)
                    .lineLimit(2)
            }
            Spacer(minLength: 0)
            if let checked {
                Glyph(.checkmark)
                    .foregroundStyle(Ink.foreground)
                    .opacity(checked ? 1 : 0)
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .accessibilityElement(children: .combine)
    }
}

/// The row draws the check with its title so both marks share the first baseline.
private struct ThreadTypeList: View {
    let picks: [ThreadChoices.Pick]
    @Binding var pick: ThreadChoices.Pick

    var body: some View {
        Section {
            ForEach(picks) { candidate in
                let chosen = candidate == pick
                Button {
                    pick = candidate
                } label: {
                    ThreadTypeRow(pick: candidate, checked: chosen)
                        .frame(minHeight: Layout.rowHeight)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.pressable)
                .accessibilityAddTraits(chosen ? .isSelected : [])
                .tcRow()
            }
        }
    }
}

/// The footer under a sheet's form: the host's refusal, else a hint.
private struct SheetFooter: View {
    let error: String?
    let hint: String?

    var body: some View {
        if let error {
            FailureWords(error)
        } else if let hint {
            Text(hint)
        }
    }
}

// MARK: - Start a build

/// The plan header's Start: who builds it and how hard it thinks, then
/// `plan.implement` starts an implementation thread the way the desktop does
/// (the host picks the title, the seed and the project's plan settings), and
/// the build is pushed.
struct StartBuildSheet: View {
    let client: EnvironmentClient
    let plan: SessionMeta
    let onStarted: (SessionMeta) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var choice: CatalogChoice
    @State private var busy = false
    @State private var error: String?

    init(client: EnvironmentClient, plan: SessionMeta, onStarted: @escaping (SessionMeta) -> Void) {
        self.client = client
        self.plan = plan
        self.onStarted = onStarted
        _choice = State(initialValue: CatalogChoice(provider: plan.provider, model: plan.model, reasoning: plan.reasoning))
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ModelReasoningRows(client: client, choice: choice)
                        .tcRow(.ruled)
                } footer: {
                    SheetFooter(error: error, hint: nil)
                }
            }
            .tcList()
            .navigationTitle("Start building")
            .tcTitle("Start building")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if busy {
                        ProgressView()
                    } else {
                        Button("Start") { Task { await start() } }
                            .font(.body.weight(.semibold))
                            .disabled(choice.model == nil)
                    }
                }
                .highVisibility()
            }
            .interactiveDismissDisabled(busy)
        }
        .tcSheet(.form)
    }

    private func start() async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let built = try await client.implementPlan(plan.id, type: .implementation, provider: choice.key.provider, model: choice.key.model, reasoning: choice.reasoning)
            dismiss()
            onStarted(built)
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}

// MARK: - New thread

/// A thread from a workspace or a project: what it will be (the draft's
/// choices: Chat, Master and Prototype, then the other types), the project (or none
/// for a chat in the workspace), the model and reasoning the host offers,
/// and the access policy when the key may grant it. Created, then pushed.
/// Opened prefilled (the Inbox's "Start a thread from an issue": the
/// item's repository as the project, its title, a one-line reference as
/// the first message) it fills the name and shows the message as a row the
/// person can still edit, and sends the message right after the create. The
/// name row is always there, as the desktop draft row's is.
struct NewThreadSheet: View {
    let client: EnvironmentClient
    let workspace: WorkspaceMeta
    let onCreated: (SessionMeta) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var pick = ThreadChoices.chat
    @State private var projectId: String?
    @State private var permission: PermissionPolicy = .edits
    @State private var choice: CatalogChoice
    @State private var title: String
    @State private var message: String
    /// Which field holds the caret, so its edge takes the accent (`tcField(focused:)`).
    @FocusState private var naming: Bool
    @FocusState private var writing: Bool
    @State private var busy = false
    @State private var error: String?
    /// The sheet opened with a title or a message: the message row shows.
    private let prefilled: Bool

    init(client: EnvironmentClient, workspace: WorkspaceMeta, project: ProjectMeta? = nil, title: String? = nil, message: String? = nil, onCreated: @escaping (SessionMeta) -> Void) {
        self.client = client
        self.workspace = workspace
        self.onCreated = onCreated
        prefilled = title != nil || message != nil
        _projectId = State(initialValue: project?.id)
        _pick = State(initialValue: ThreadChoices.Pick(type: project == nil ? .chat : .implementation))
        _choice = State(initialValue: CatalogChoice(provider: .claude, model: "", reasoning: nil))
        _title = State(initialValue: title ?? "")
        _message = State(initialValue: message ?? "")
    }

    private var projects: [ProjectMeta] {
        client.projects.filter { $0.workspaceId == workspace.id && !$0.archived }
    }

    static let picks = ThreadChoices.first + ThreadChoices.others
    /// The desktop's DRAFT_TITLE_MAX.
    static let titleMax = 80

    var body: some View {
        NavigationStack {
            List {
                ThreadTypeList(picks: Self.picks, pick: $pick)
                Section {
                    Picker("Project", selection: $projectId) {
                        Text("None").tag(String?.none)
                        ForEach(projects, id: \.id) { project in
                            Text(project.name).tag(String?.some(project.id))
                        }
                    }
                    .pickerStyle(.menu)
                    .tcRow(.ruled)
                    ModelReasoningRows(client: client, choice: choice)
                        .tcRow(.ruled)
                    if client.environment.allows(.approve) {
                        Picker("Permission mode", selection: $permission) {
                            ForEach(PermissionPolicy.choices, id: \.rawValue) { policy in
                                Text(policy.label).tag(policy)
                            }
                        }
                        .pickerStyle(.menu)
                        .tcRow(.ruled)
                    }
                } footer: {
                    SheetFooter(error: error, hint: nil)
                }
                Section {
                    // The desktop draft row's name, in step: empty leaves the host to name it.
                    TextField("Name this thread", text: $title)
                        .onChange(of: title) { if title.count > Self.titleMax { title = String(title.prefix(Self.titleMax)) } }
                        .focused($naming)
                        .tcField(focused: naming)
                        .tcRow()
                    if prefilled {
                        TextField("First message", text: $message, axis: .vertical)
                            .lineLimit(1...4)
                            .focused($writing)
                            .tcField(focused: writing)
                            .tcRow()
                    }
                }
            }
            .tcList()
            .navigationTitle("New thread")
            .tcTitle("New thread")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if busy {
                        ProgressView()
                    } else {
                        Button("Create") { Task { await create() } }
                            .font(.body.weight(.semibold))
                            .disabled(choice.model == nil)
                    }
                }
                .highVisibility()
            }
            .interactiveDismissDisabled(busy)
        }
        .tcSheet(.form)
    }

    private func create() async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        let policy: PermissionPolicy? = client.environment.allows(.approve) ? permission : nil
        var draft = ThreadDraft.thread(type: pick.type, workspaceId: workspace.id, projectId: projectId, provider: choice.key.provider, model: choice.key.model, reasoning: choice.reasoning, permission: policy, title: title, brief: prefilled ? message : nil)
        draft.master = pick.master ? true : nil
        do {
            let created = try await client.createThread(draft)
            dismiss()
            onCreated(created)
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}

// MARK: - Rename

/// A thread's title: one field with the current title selected, Save off
/// until it reads differently and is not blank. The row's new title arrives
/// with the `sessions` push; a refusal stays in the footer.
struct RenameSheet: View {
    let client: EnvironmentClient
    let session: SessionMeta
    @Environment(\.dismiss) private var dismiss
    @State private var title: String
    @State private var busy = false
    @State private var error: String?
    @FocusState private var focused: Bool

    init(client: EnvironmentClient, session: SessionMeta) {
        self.client = client
        self.session = session
        _title = State(initialValue: session.title)
    }

    private var trimmed: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var valid: Bool { !trimmed.isEmpty && trimmed != session.title && client.operateBlock == nil }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TextField("Title", text: $title)
                        .focused($focused)
                        .submitLabel(.done)
                        .onSubmit { if valid { Task { await save() } } }
                        .onChange(of: title) { error = nil }
                        .tcField(focused: focused)
                        .tcRow()
                } footer: {
                    SheetFooter(error: error, hint: client.operateBlock.map { $0.text(now: Date().timeIntervalSince1970 * 1000) })
                }
            }
            .tcList()
            .navigationTitle("Rename")
            .tcTitle("Rename")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if busy {
                        ProgressView()
                    } else {
                        Button("Save") { Task { await save() } }
                            .font(.body.weight(.semibold))
                            .disabled(!valid)
                    }
                }
                .highVisibility()
            }
            .interactiveDismissDisabled(busy)
            .onAppear { focused = true }
        }
        .tcSheet(.field)
    }

    private func save() async {
        guard !busy, valid else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await client.rename(session.id, title: trimmed)
            dismiss()
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}
