import SwiftUI
import TempCodeClient
import TempCodeContract

/// A Work workspace's house rules (rules.html, on the phone; milestone 39's
/// wire): what the host's reading of his edits proposes, each with the edits
/// it was drawn from, then the rules in order, each one line with its switch.
/// A rule opens to reword it; swipe deletes it; Edit reorders. Only a key
/// that may approve changes anything; the rest read.
struct HouseRulesScreen: View {
    @Environment(AppModel.self) private var model
    let environmentId: String
    let workspaceId: String
    @State private var page: Methods.WorkRulesList.Output?
    @State private var error: String?
    @State private var editing: RuleEdit?
    /// The workspace's voice switch (milestone 47): drafts written in his voice. Nil until read.
    @State private var voice: Bool?

    private var client: EnvironmentClient? { model.registry.client(environmentId) }
    private var canWrite: Bool { client?.work.may(.rulesAdd) == true }

    var body: some View {
        Group {
            if let page, let client {
                list(page, client: client)
            } else if let error {
                EmptyState("Can’t Read House Rules", icon: .exclamationmarkTriangle, detail: error) {
                    Button("Try Again") { self.error = nil; Task { await load() } }
                        .tcButton(.secondary, size: .small)
                }
            } else {
                PageBones(label: "Loading house rules")
            }
        }
        .tcGround()
        .navigationTitle("House Rules")
        .tcTitle("House Rules")
        .toolbar {
            if canWrite, page != nil {
                ToolbarItem(placement: .primaryAction) {
                    Button("Add Rule", icon: .plus) { editing = RuleEdit(rule: nil, proposal: nil) }
                        .accessibilityIdentifier("rules-add")
                }
                if page?.rules.isEmpty == false {
                    ToolbarItem(placement: .secondaryAction) { EditButton() }
                }
            }
        }
        // Inside the screen's sheet, which never reads at its measure.
        .pageMeasure(.page)
        .sheet(item: $editing) { edit in
            if let client { RuleEditSheet(client: client, workspaceId: workspaceId, edit: edit) }
        }
        .readsHost(client, rev: client?.work.rulesRev[workspaceId] ?? 0, holds: page != nil) { await load() }
        .accessibilityIdentifier("house-rules")
    }

    private func list(_ page: Methods.WorkRulesList.Output, client: EnvironmentClient) -> some View {
        let proposals = page.proposals.filter { $0.state == .open || $0.state == .later }
        return List {
            if let voice {
                Section {
                    // The system's labelled switch: one name for VoiceOver, the whole row its hit area.
                    Toggle(isOn: Binding(get: { voice }, set: { on in Task { await setVoice(on, client: client) } })) {
                        Text("Write in My Voice").textStep(.title)
                    }
                    .disabled(!client.work.may(.workspaceSet))
                    .accessibilityIdentifier("rules-voice")
                    .tcRow(.ruled)
                }
            }
            if !proposals.isEmpty {
                Section {
                    ForEach(proposals, id: \.id) { proposal in
                        ProposalRow(proposal: proposal, canWrite: canWrite,
                                    add: { editing = RuleEdit(rule: nil, proposal: proposal) },
                                    decide: { to in Task { await decide(proposal, to: to, client: client) } })
                            .tcRow(.ruled)
                    }
                } header: {
                    SectionHeader("Proposed")
                }
            }
            Section {
                ForEach(page.rules, id: \.id) { rule in
                    Toggle(isOn: Binding(get: { rule.on }, set: { on in Task { await run(client) { try await client.work.editRule(rule.id, on: on) } } })) {
                        Button { editing = RuleEdit(rule: rule, proposal: nil) } label: {
                            Text(rule.text)
                                .textStep(.title, tint: rule.on ? nil : Ink.muted)
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .buttonStyle(.pressable)
                        .disabled(!canWrite)
                    }
                    .disabled(!canWrite)
                    .padding(.vertical, Layout.rowVertical)
                    .tcRow(.ruled)
                }
                .onDelete(perform: canWrite ? { offsets in
                    let ids = offsets.map { page.rules[$0].id }
                    Task { for id in ids { await run(client) { try await client.work.removeRule(id) } } }
                } : nil)
                .onMove(perform: canWrite ? { from, to in
                    var ids = page.rules.map(\.id)
                    ids.move(fromOffsets: from, toOffset: to)
                    self.page = .init(rules: ids.compactMap { id in page.rules.first { $0.id == id } }, proposals: page.proposals)
                    Task { await run(client) { try await client.work.orderRules(workspaceId, ids: ids) } }
                } : nil)
            } header: {
                if !proposals.isEmpty { SectionHeader("Rules") }
            } footer: {
                // On the column's ground, never the system's footer band (`tcFooter`).
                Group {
                    if page.rules.isEmpty { Text("No house rules yet.").textStep(.meta) }
                }
                .tcFooter()
            }
        }
        .tcList()
    }

    private func load() async {
        guard let client else { error = "This workspace is not on a paired host."; return }
        do {
            page = try await client.work.rules(workspaceId)
            error = nil
            voice = try? await client.work.workspaceSettings(workspaceId).voice
        } catch {
            if page == nil { self.error = WorkErrorWords.readFailure(ActionError.wrap(error).message, host: client.environment.name) }
        }
    }

    private func setVoice(_ on: Bool, client: EnvironmentClient) async {
        let was = voice
        voice = on
        do {
            voice = try await client.work.setVoice(workspaceId, on).voice
        } catch {
            voice = was
            // The page has loaded: a failure is a toast, never the page's error state (which only a first read shows).
            FleetToastCenter.shared.post(message: "Voice not changed: \(ActionError.wrap(error).message)")
        }
    }

    private func decide(_ proposal: RuleProposal, to: Methods.WorkRulesDecide.Params.To, client: EnvironmentClient) async {
        await run(client) { try await client.work.decide(proposal.id, to: to) }
    }

    /// One write, then the page as the host holds it (the push brings it too; this is the reader's own).
    private func run(_ client: EnvironmentClient, _ write: () async throws -> Void) async {
        do {
            try await write()
        } catch {
            FleetToastCenter.shared.post(message: ActionError.wrap(error).message)
        }
        await load()
    }
}

/// A rule to write: a new one, one from a proposal, or a rewording.
struct RuleEdit: Identifiable {
    var rule: HouseRule?
    var proposal: RuleProposal?
    var id: String { rule?.id ?? proposal?.id ?? "new" }
}

/// A proposal: the sentence a rule would say, what he did again, and the
/// edits behind it (opened in place); Add opens the sentence to adjust, Not
/// now keeps it on this page only, Dismiss never offers it again.
private struct ProposalRow: View {
    let proposal: RuleProposal
    let canWrite: Bool
    let add: () -> Void
    let decide: (Methods.WorkRulesDecide.Params.To) -> Void
    @State private var open = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(proposal.text)
                .textStep(.title)
                .fixedSize(horizontal: false, vertical: true)
            Button {
                withAnimation(reduceMotion ? Motion.crossFade : Motion.expand) { open.toggle() }
            } label: {
                HStack(spacing: 4) {
                    Text(proposal.edits.count == 1 ? "From 1 edit" : "From \(proposal.edits.count) edits")
                    Glyph(.chevronRight, size: .small)
                        .rotationEffect(.degrees(open ? 90 : 0))
                }
                .textStep(.meta)
                // The words keep their size; the hit area reaches 44 pt, as a row's text action does.
                .rowActionHit()
            }
            .buttonStyle(.pressable)
            .accessibilityValue(open ? "Open" : "Closed")
            if open {
                ForEach(proposal.edits, id: \.draftId) { edit in
                    VStack(alignment: .leading, spacing: 2) {
                        // Who, what and when as three texts told apart by weight and step, never a dotted join.
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(edit.to).textStep(.meta, weight: .medium).lineLimit(1)
                            Text(edit.subject).textStep(.meta).lineLimit(1)
                            Spacer(minLength: 8)
                            Text(HeldTime.of(edit.sentAt)).textStep(.stamp)
                        }
                        diff(edit.ops.map { (kind: $0.op.rawValue, text: $0.text) })
                            .font(.footnote)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.top, 4)
                }
            }
            if canWrite {
                // Solid chips, not glass: a row is content, and glass never sits on a row. Dismiss is plain words.
                HStack(spacing: 8) {
                    PillButton("Add Rule…", action: add)
                    if proposal.state == .open {
                        PillButton("Not Now") { decide(.later) }
                    }
                    Spacer(minLength: 0)
                    Button("Dismiss", role: .destructive) { decide(.dismissed) }
                        .tcButton(.ghost, size: .small)
                }
            }
        }
        .padding(.vertical, Layout.rowVertical)
    }

    /// The edit as one paragraph: what he took out struck through, what he put in underlined.
    private func diff(_ ops: [(kind: String, text: String)]) -> Text {
        ops.reduce(Text("")) { line, op in
            switch op.kind {
            case "-": line + Text(op.text).strikethrough().foregroundStyle(Tint.destructiveText)
            case "+": line + Text(op.text).underline().foregroundStyle(Tint.success)
            default: line + Text(op.text).foregroundStyle(.secondary)
            }
        }
    }
}

/// Add or reword a rule: one line, what every thread here is told.
private struct RuleEditSheet: View {
    /// The field being typed in: its edge takes the accent (`tcField(focused:)`).
    @FocusState private var focus: String?
    @Environment(\.dismiss) private var dismiss
    let client: EnvironmentClient
    let workspaceId: String
    let edit: RuleEdit
    @State private var text = ""
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TextField("Rule", text: $text, axis: .vertical)
                        .lineLimit(2...6)
                        .focused($focus, equals: "rule")
                        .workFieldRow(focused: focus == "rule")
                        .accessibilityIdentifier("rule-text")
                } footer: {
                    // On the column's ground, never the system's footer band (`tcFooter`).
                    Group {
                        if let error { Text(error).textStep(.meta, tint: Tint.destructiveText) } else if text.count >= 250 { Text("One line, at most 300 characters.").textStep(.meta) }
                    }
                    .tcFooter()
                }
            }
            .tcList()
            .navigationTitle(edit.rule == nil ? "Add Rule" : "Edit Rule")
            .tcTitle(edit.rule == nil ? "Add Rule" : "Edit Rule")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button(edit.rule == nil ? "Add" : "Save") { Task { await save() } }
                            .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.count > 300)
                    }
                }
            }
            .onAppear { text = edit.rule?.text ?? edit.proposal?.text ?? "" }
        }
        .tcSheet(.form)
    }

    private func save() async {
        saving = true
        defer { saving = false }
        let line = text.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            if let rule = edit.rule {
                try await client.work.editRule(rule.id, text: line)
            } else {
                try await client.work.addRule(workspaceId, text: line, proposalId: edit.proposal?.id)
            }
            dismiss()
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}
