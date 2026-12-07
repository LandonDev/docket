import SwiftUI
import TempCodeClient
import TempCodeContract

/// New master from this… (the master's ⋯, the desktop's NewMasterDialog): the
/// next master for the same work. The host suggests the title and folder and
/// says what the old master has to carry (`session.successorPlan`); he
/// changes what he likes and writes the first message, and Continue starts
/// it on the old master's host (`session.create { master, successor }`,
/// `MasterSuccessor`). The old master's fate is the title's footer; a refusal
/// stands under the message.
struct NewMasterSheet: View {
    let client: EnvironmentClient
    let master: SessionMeta
    var onCreated: (SessionMeta) -> Void = { _ in }
    @Environment(\.dismiss) private var dismiss
    @State private var plan: SuccessorPlan?
    @State private var failed: String?
    @State private var form = MasterSuccessor.Form()
    @State private var message = ""
    @State private var busy = false
    @State private var error: String?
    @FocusState private var field: Field?

    private enum Field { case title, folder, message }

    var body: some View {
        let block = client.operateBlock
        NavigationStack {
            List {
                if let plan {
                    fields(plan)
                } else if let failed {
                    Section {
                        FailureWords(failed)
                            .textStep(.meta)
                            .tcRow()
                    }
                } else {
                    bones
                }
                Section {
                    TextField("", text: $message, axis: .vertical)
                        .lineLimit(3...8)
                        .focused($field, equals: .message)
                        .tcField(focused: field == .message)
                        .tcRow()
                        .accessibilityLabel("First message")
                } header: {
                    SectionHeader("First message")
                } footer: {
                    Group {
                        if let error {
                            Text(error).foregroundStyle(Tint.destructiveText)
                        } else if let block {
                            Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                        }
                    }
                    .textStep(.meta)
                    .tcFooter()
                }
            }
            .tcList()
            // The first heading sits under the bar with its own room above, no more.
            .contentMargins(.top, 0, for: .scrollContent)
            .navigationTitle("New master")
            .tcTitle("New master")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if busy {
                        ProgressView()
                    } else {
                        Button("Continue") { Task { await start() } }
                            .font(.body.weight(.semibold))
                            .disabled(!MasterSuccessor.canContinue(plan: plan, form: form, message: message) || block != nil)
                    }
                }
                .highVisibility()
            }
            .interactiveDismissDisabled(busy)
            .task { await load() }
        }
        .tcSheet(.editor)
    }

    /// Title and folder, then what it carries: each switch only where the old master has it.
    @ViewBuilder
    private func fields(_ plan: SuccessorPlan) -> some View {
        Section {
            TextField("Title", text: Binding(get: { form.title ?? plan.title }, set: { form.title = $0 }))
                .focused($field, equals: .title)
                .tcField(focused: field == .title)
                .tcRow()
        } header: {
            SectionHeader("Title")
        } footer: {
            Text(MasterSuccessor.oldMasterWords(title: MasterSuccessor.oldTitle(master), open: plan.open))
                .textStep(.meta)
                .tcFooter()
        }
        if plan.folder != nil {
            Section {
                // Empty stays in the old folder: the dialog's hint, said where the empty field shows it.
                TextField("Leave empty to stay in the old folder", text: Binding(get: { form.folder ?? plan.folder ?? "" }, set: { form.folder = String($0.prefix(MasterSuccessor.folderMax)) }))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($field, equals: .folder)
                    .tcField(focused: field == .folder)
                    .tcRow()
            } header: {
                SectionHeader("Folder")
            }
        }
        if plan.carry.rules || plan.carry.steps || plan.carry.notes {
            Section {
                if plan.carry.rules {
                    Toggle("Standing rules", isOn: $form.rules).tcRow(.ruled)
                }
                if plan.carry.steps {
                    Toggle("Batch steps", isOn: $form.steps).tcRow(.ruled)
                }
                if plan.carry.notes {
                    Toggle("Notes", isOn: $form.notes).tcRow(.ruled)
                }
            } header: {
                SectionHeader("Carry over")
            }
        }
    }

    /// The form's shape from the dialog's sample while the host reads the old master.
    @ViewBuilder
    private var bones: some View {
        Section {
            Bones(label: nil) {
                TextField("Title", text: .constant(MasterSuccessor.sample.title))
                    .tcField()
            }
            .tcRow()
        } header: {
            SectionHeader("Title")
        }
        Section {
            SettingsPlaceholderRows(labels: ["Standing rules", "Batch steps", "Notes"], toggles: true, look: .ruled)
        } header: {
            SectionHeader("Carry over")
        }
    }

    private func load() async {
        guard plan == nil else { return }
        do {
            plan = try await client.successorPlan(master.id)
        } catch {
            failed = ActionError.wrap(error).message
        }
    }

    private func start() async {
        guard !busy, let plan else { return }
        busy = true
        error = nil
        defer { busy = false }
        let pick = MasterSuccessor.pick(fromId: master.id, plan: plan, form: form)
        let params = MasterSuccessor.params(master: master, title: MasterSuccessor.title(plan: plan, form: form), pick: pick, firstMessage: message)
        do {
            let created = try await client.createSuccessor(params)
            dismiss()
            onCreated(created)
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}
