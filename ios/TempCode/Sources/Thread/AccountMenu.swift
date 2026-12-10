import SwiftUI
import TempCodeClient
import TempCodeContract

/// The account menu: where the thread's account comes from, three scopes
/// (This thread reads the route and offers Route automatically, or for a
/// held provider takes his pick of an account; Project and Workspace pin),
/// and the provider's accounts as rows with a headroom bar each. Reads the host's live snapshot; pins show at once and revert with
/// the reason when the host refuses. A held thread's rows take his pick only
/// between turns (`AccountPick`): while its turn is live the host refuses a
/// move, so the rows read and the line under the scope says when they open.
/// docs/IOS-DESIGN.md "The account chip and menu".
struct AccountMenu: View {
    let client: EnvironmentClient
    let session: SessionMeta
    @State private var scopeKind: AccountScopeKind = .thread
    /// The optimistic check until the push lands, or 10 s pass.
    @State private var pending: PendingPin?
    /// The refusal, or the reroute's word; the key's block while none.
    @State private var reason: String?
    @State private var reasonTone: ReasonLine.Tone = .secondary
    /// False through the first body, so nothing animates on first paint.
    @State private var appeared = false
    @Environment(\.dismiss) private var dismiss

    private struct PendingPin: Hashable {
        let kind: AccountScopeKind
        let name: String?
    }

    var body: some View {
        // The live row: a reroute's `sessions` push moves the check.
        let live = client.session(session.id) ?? session
        NavigationStack {
            Group {
                if let scope = client.accountScope(live) {
                    content(scope: scope, session: live)
                } else {
                    Text("This thread's provider has no accounts here.")
                        .textStep(.meta)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .navigationTitle("Account")
            .tcTitle("Account")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
                .highVisibility()
            }
        }
        .tcSheet(.picker)
        .task { appeared = true }
        .task(id: pending) {
            // A second pick cancels this sleep; only an uncancelled wait clears.
            guard pending != nil, (try? await Task.sleep(for: .seconds(10))) != nil else { return }
            pending = nil
        }
    }

    private func content(scope: AccountScope, session: SessionMeta) -> some View {
        let (project, workspace) = AccountScope.context(of: session, projects: client.projects, workspaces: client.workspaces)
        let scopes = AccountMenuModel.scopes(session: session, project: project, workspace: workspace, provider: scope.provider)
        let accounts = client.providerAccounts(scope)
        let pinOnScreen = pinned(scopeKind, provider: scope.provider, project: project, workspace: workspace)
        let held = AccountMenuModel.picksAccount(scope: scope, kind: scopeKind)
        // The host refuses a held thread's move while its turn is live: the rows read until it ends.
        let picks = held && AccountPick.open(status: session.status)
        let closed: String? = held && !picks ? AccountPick.closedLine : nil
        return VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                if let source = scope.sourceLine {
                    Text(source)
                        .textStep(.meta)
                        .lineLimit(1)
                }
                if scopes.count > 1 {
                    TCSegmented("Scope", selection: $scopeKind, options: scopes.map { ($0, $0.title) })
                }
                ReasonLine(text: reason ?? closed ?? blockLine, tone: reason == nil ? .secondary : reasonTone)
            }
            .padding(.horizontal, Layout.textEdge)
            .padding(.top, 8)
            Tick(every: 30) { tick in
                let now = Int(tick.timeIntervalSince1970 * 1000)
                let rows = AccountMenuModel.rows(scope: scope, kind: scopeKind, session: session, project: project, workspace: workspace, accounts: accounts, now: now)
                List {
                    ForEach(rows) { row in
                        let checked = pending.map { $0.kind == scopeKind ? row.name == $0.name : row.checked } ?? row.checked
                        Group {
                            if picks, case .account(let name, let shortName, _, _) = row.kind {
                                // A held thread's pick, between turns: it moves from its next start.
                                Button { pick(name, shortName: shortName, sessionId: session.id) } label: {
                                    AccountRow(row: row, checked: checked, appeared: appeared)
                                }
                                .buttonStyle(.pressable)
                            } else if scopeKind == .thread {
                                AccountRow(row: row, checked: checked, appeared: appeared)
                            } else {
                                Button { choose(row.name, provider: scope.provider, project: project, workspace: workspace) } label: {
                                    AccountRow(row: row, checked: checked, appeared: appeared)
                                }
                                .buttonStyle(.pressable)
                            }
                        }
                        // A choice in a set: a hairline between neighbours from the text edge.
                        .tcRow(.ruled)
                    }
                }
                .tcList()
            }
            if AccountMenuModel.offersRoute(scope: scope, kind: scopeKind) {
                HStack {
                    Spacer()
                    PillButton("Route automatically", icon: .arrowTriangle2Circlepath) { reroute(session.id) }
                }
                .padding(.horizontal, Layout.textEdge)
                .padding(.bottom, 16)
            }
        }
        .onChange(of: pinOnScreen) {
            // The host's push caught up with the optimistic check.
            if let pending, pending.kind == scopeKind, pinned(pending.kind, provider: scope.provider, project: project, workspace: workspace) == pending.name { self.pending = nil }
        }
        .onChange(of: session.account) {
            // The host's push caught up with his pick for this thread.
            if let pending, pending.kind == .thread, pending.name == session.account { self.pending = nil }
        }
        .onChange(of: scopeKind) { reason = nil }
    }

    /// The key's block while a pin scope shows and the key cannot pin.
    private var blockLine: String? {
        guard scopeKind != .thread, let block = client.pinBlock else { return nil }
        return block.text(now: Date().timeIntervalSince1970 * 1000)
    }

    private func pinned(_ kind: AccountScopeKind, provider: PickedProvider, project: ProjectMeta?, workspace: WorkspaceMeta?) -> String? {
        switch kind {
        case .thread: return nil
        case .project: return project?.accountPins?[provider.rawValue]
        case .workspace: return workspace?.accountPins?[provider.rawValue]
        }
    }

    /// Pin `name` (nil = Automatic) at the scope on screen: the check moves at
    /// once and comes back with the reason if the host says no.
    private func choose(_ name: String?, provider: PickedProvider, project: ProjectMeta?, workspace: WorkspaceMeta?) {
        if let block = client.pinBlock {
            say(block.text(now: Date().timeIntervalSince1970 * 1000), tone: .secondary)
            return
        }
        let kind = scopeKind
        pending = PendingPin(kind: kind, name: name)
        reason = nil
        Task {
            do {
                switch kind {
                case .project:
                    guard let project else { return }
                    try await client.setProjectAccount(project.id, provider: provider, name: name)
                case .workspace:
                    guard let workspace else { return }
                    try await client.setWorkspaceAccount(workspace.id, provider: provider, name: name)
                case .thread:
                    return
                }
            } catch {
                pending = nil
                say((error as? ActionError)?.message ?? "Couldn't change the pin", tone: .destructive)
            }
        }
    }

    /// His pick for a held thread: `session.reroute` with the account. The
    /// check moves at once and comes back with the reason if the host says
    /// no; the thread takes the account at its next start, as the line says.
    private func pick(_ name: String, shortName: String, sessionId: String) {
        if let block = client.operateBlock {
            say(block.text(now: Date().timeIntervalSince1970 * 1000), tone: .secondary)
            return
        }
        let live = client.currentSession(sessionId) ?? session
        // A turn that began after the rows were drawn: the host would refuse, so the line says when instead.
        guard AccountPick.open(status: live.status) else {
            say(AccountPick.closedLine, tone: .secondary)
            return
        }
        guard name != live.account else { return }
        pending = PendingPin(kind: .thread, name: name)
        reason = nil
        Task {
            do {
                if try await client.rerouteAccount(sessionId, account: name) {
                    say("Moves to \(shortName) at its next start", tone: .secondary)
                }
            } catch {
                pending = nil
                say((error as? ActionError)?.message ?? "Couldn't move the thread", tone: .destructive)
            }
        }
    }

    /// `session.reroute`: the host re-picks; its `sessions` push moves the check.
    private func reroute(_ sessionId: String) {
        if let block = client.operateBlock {
            say(block.text(now: Date().timeIntervalSince1970 * 1000), tone: .secondary)
            return
        }
        reason = nil
        Task {
            do {
                let moved = try await client.rerouteAccount(sessionId)
                if !moved { say("Already on the best account", tone: .secondary) }
            } catch {
                say((error as? ActionError)?.message ?? "Couldn't reroute", tone: .destructive)
            }
        }
    }

    /// The reserved line's text: a refusal in destructive, information in secondary.
    private func say(_ text: String, tone: ReasonLine.Tone) {
        reasonTone = tone
        reason = text
    }
}

/// The account chip with its tap handed up: what the thread header's line draws, in the chip's own look
/// (AccountChip.swift). The sheet it asks for hangs off the header, outside the forms the line is fitted in, so
/// the line fitting again never closes it. It loads the host's accounts and catalog as the chip does. Nothing
/// renders for a provider whose threads name no account.
struct AccountChipButton: View {
    let client: EnvironmentClient
    let session: SessionMeta
    let open: () -> Void

    var body: some View {
        Group {
            if let scope = client.accountScope(session) {
                chip(scope)
            }
        }
        .task(id: client.status.transport) {
            guard client.status.transport == .open else { return }
            // The catalog names a Meta row, whose accounts are Meta's keys; the
            // snapshot names the harnesses with logins of their own.
            async let catalog = client.loadCatalog()
            await client.loadAccounts()
            _ = await catalog
        }
    }

    private func chip(_ scope: AccountScope) -> some View {
        let accounts = client.providerAccounts(scope)
        let label = AccountName.chipLabel(scope: scope, accounts: accounts)
        return Button(action: open) {
            HStack(spacing: TranscriptMetrics.wordGap) {
                if let label {
                    Circle()
                        .fill(AccountColor.of(scope.shown, in: accounts))
                        .frame(width: Layout.dotSize, height: Layout.dotSize)
                }
                Text(label ?? "Auto")
                    .transcriptType(TranscriptType.detail, weight: label == nil ? .regular : .medium)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            // The header's bar sets the height; the touch reaches 44 pt both ways around the words.
            .padding(.horizontal, TranscriptMetrics.wordGap)
            .frame(minWidth: Layout.rowHeight)
            .touchOutset(top: AccountChip.hitOutset, bottom: AccountChip.hitOutset)
        }
        .buttonStyle(.pressableStatic)
        .accessibilityLabel("Account: \(label ?? "Auto")")
        .accessibilityHint(scope.sourceLine ?? "")
        .onAppear {
            #if DEBUG
            if TestHooks.open == "account" { open() }
            #endif
        }
    }
}

/// One account row: the dot in its colour, the name, the stamp, the bar (or
/// Automatic's line, or "gone from this host"), and the check on the one
/// that applies.
private struct AccountRow: View {
    let row: AccountRowModel
    let checked: Bool
    let appeared: Bool

    var body: some View {
        HStack(alignment: .top, spacing: Layout.rowGap) {
            mark
                .frame(width: Layout.markWidth, height: 20)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 8) {
                    Text(title)
                        .textStep(.title, weight: checked ? .medium : .regular)
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    if case .account(_, _, _, let look) = row.kind, let stamp = look.stamp {
                        Text(stamp)
                            .textStep(.stamp)
                            .lineLimit(1)
                    }
                }
                switch row.kind {
                case .account(_, _, _, let look):
                    // A key with room has no share to draw: its stamp says "pay as you go".
                    if look.bar { HeadroomBar(look: look, appeared: appeared) }
                case .automatic(let detail):
                    Text(detail)
                        .textStep(.meta)
                        .lineLimit(1)
                case .gone:
                    Text("Gone from this host")
                        .textStep(.meta)
                }
            }
            Glyph(.checkmark)
                .foregroundStyle(.primary)
                .frame(width: 20, height: 20)
                .opacity(checked ? 1 : 0)
                .animation(Motion.crossFade, value: checked)
                .accessibilityHidden(true)
        }
        .frame(minHeight: Layout.rowHeight)
        .padding(.vertical, 8)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(accessibilityValue)
        .accessibilityAddTraits(checked ? .isSelected : [])
    }

    @ViewBuilder private var mark: some View {
        if case .account(_, _, let color, _) = row.kind {
            Circle()
                .fill(color.flatMap(Color.init(accountHex:)) ?? Ink.muted)
                .frame(width: Layout.dotSize, height: Layout.dotSize)
        } else {
            Color.clear
                .frame(width: Layout.dotSize, height: Layout.dotSize)
        }
    }

    private var title: String {
        switch row.kind {
        case .automatic: "Automatic"
        case .account(_, let shortName, _, _): shortName
        case .gone(let name): AccountName.short(raw: name)
        }
    }

    private var accessibilityValue: String {
        switch row.kind {
        case .automatic(let detail): detail
        case .account(_, _, _, let look): look.accessibility
        case .gone: "Gone from this host"
        }
    }
}

/// One account's room: a 3 pt capsule, filled by the least room among the
/// windows its model spends, in the tone's colour. The fill eases 200 ms on
/// a snapshot change, never on the first paint; under reduced motion it snaps.
private struct HeadroomBar: View {
    let look: HeadroomLook
    let appeared: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { track in
            ZStack(alignment: .leading) {
                Capsule().fill(Surface.muted)
                Capsule()
                    .fill(tone)
                    .frame(width: track.size.width * look.fraction)
            }
        }
        .frame(height: 3)
        .animation(appeared && !reduceMotion ? AccountMotion.bar : nil, value: look.fraction)
    }

    private var tone: Color {
        switch look.tone {
        case .none: Ink.muted
        case .success: Tint.success
        case .warning: Tint.warning
        case .destructive: Tint.destructive
        }
    }
}

/// The reserved line under the scope row: the key's block, a refusal, or the
/// reroute's word, cross-faded in place at a fixed height (SwapText with a
/// tone; thread 1's `SwapText(tint:)` replaces it once it lands).
private struct ReasonLine: View {
    enum Tone {
        case secondary
        case destructive
    }

    let text: String?
    let tone: Tone
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack(alignment: .leading) {
            Text(" ")
                .textStep(.meta)
                .hidden()
            if let text {
                Text(text)
                    .font(.footnote)
                    .foregroundStyle(tone == .destructive ? AnyShapeStyle(Tint.destructiveText) : AnyShapeStyle(.secondary))
                    .id(text)
                    .transition(Motion.swap(reduced: reduceMotion))
            }
        }
        .lineLimit(1)
        .animation(Motion.crossFade, value: text)
    }
}

/// The one motion value this surface adds: the headroom bar's fill easing on
/// a snapshot change. Thread 1 absorbs it into `Motion`.
private enum AccountMotion {
    static let bar: Animation = .easeOut(duration: 0.2)
}
