import SwiftUI
import TempCodeClient
import TempCodeContract

/// The row a failed turn ends on, the desktop's FailureCard recipe: a card
/// at radius 8, 12 in, the summary in footnote medium beside the red 16 pt
/// glyph, the likely cause in footnote muted 2 pt under it on the 24 pt text edge, and at most three actions
/// this key can take on the summary's text edge, each sized to its label:
/// the first the `primary` chip, the rest `secondary` chips, Retry last. Continue on another model
/// opens the composer's model menu and continues on the pick
/// (`session.continue` with the model); a held thread's Pick another account
/// lists the host's other accounts and continues on the pick
/// (`session.reroute` with the account, then `session.continue`). The words
/// are the host's (failureKind.ts), and a held thread signed out adds where
/// to sign in (`FailureActions.note`); nothing here reads the error text.
struct FailureCard: View {
    let line: SystemLine
    let failure: Failure
    let client: EnvironmentClient
    let sessionId: String
    @State private var pending: FailureAction.ID?
    @State private var outcome: String?
    @State private var outcomeIsError = false
    /// The composer's catalog, for Continue on another model.
    @State private var choice = CatalogChoice(provider: .claude, model: "", reasoning: nil)
    /// The cause sits 2 pt under the summary (the desktop's `mt-0.5`).
    private static let causeGap: CGFloat = 2

    /// Where the thread's accounts come from: Meta's keys for a Meta row. A
    /// thread this client cannot see is unrouted: Retry alone, no account note.
    private var routed: RoutedProvider? {
        client.session(sessionId).flatMap { RoutedProvider(provider: $0.provider, model: $0.model, catalog: client.catalog) }
    }
    /// A thread whose account moves only by his pick (Antigravity).
    private var held: Bool {
        client.session(sessionId).map { PickedProvider.holds($0.provider) } ?? false
    }
    /// A held thread's other accounts on its host; none before the snapshot lands or under a pin.
    private var accountChoices: [AccountProfile] {
        let scope = client.session(sessionId).flatMap { client.accountScope($0) }
        return FailureActions.accountChoices(scope: scope, accounts: scope.flatMap { client.providerAccounts($0) })
    }
    /// The thread is working again: the buttons rest.
    private var busy: Bool { Fleet.isLive(client.session(sessionId)?.status ?? .idle) }
    /// Its tree is paused, as its root last published it: no Retry, no Continue on another model, no Route and continue.
    private var treePaused: Bool {
        guard let meta = client.session(sessionId) else { return false }
        return LimitResume.rootPaused(meta) { client.session($0) }
    }

    var body: some View {
        let busy = busy
        let block = client.operateBlock
        // Another model needs the thread's own model to start the menu from.
        let held = held
        let choices = accountChoices
        // Another account shows once the host's accounts say there is one to pick.
        let actions = FailureActions.actions(kind: failure.kind, routed: routed, roomElsewhere: failure.roomElsewhere, treePaused: treePaused, held: held)
            .filter { $0.id != .pickModel || client.session(sessionId) != nil }
            .filter { $0.id != .pickAccount || !choices.isEmpty }
        let note = FailureActions.note(kind: failure.kind, held: held, host: client.environment.name)
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: TranscriptMetrics.glyphGap) {
                TranscriptGlyph(.exclamationmarkCircle, side: TranscriptStyle.cardGlyph)
                    .foregroundStyle(Tint.destructive)
                Text(failure.summary)
                    .textStep(.meta, weight: .medium, tint: Ink.foreground)
                    .lineLimit(3)
            }
            // Everything under the summary hangs on its text edge, as the desktop's `pl-5.5`.
            VStack(alignment: .leading, spacing: 0) {
                // Where to sign in reads on as the cause's next sentence.
                Text([failure.cause, note].compactMap { $0 }.joined(separator: " "))
                    .textStep(.meta)
                    .padding(.top, Self.causeGap)
                Group {
                    if let block, block.isKeyLimit {
                        // The key may not act: the composer says so once; the card's missing presses say nothing.
                        EmptyView()
                    } else if let block, !block.isTransient {
                        Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                            .textStep(.meta)
                    } else {
                        // As many on a line as fit, 8 pt apart, the next line under it (the desktop's flex-wrap); each as wide as its label, a label longer than the line wrapping inside its button.
                        FlowLayout(spacing: TranscriptMetrics.glyphGap) { actionButtons(actions, choices: choices) }
                        .disabled(busy || pending != nil || block != nil)
                        if let block {
                            Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                                .textStep(.meta)
                        }
                    }
                }
                .padding(.top, TranscriptMetrics.Gap.block)
                if let outcome {
                    Text(outcome)
                        .transcriptType(TranscriptType.detail)
                        .foregroundStyle(outcomeIsError ? Tint.destructiveText : Ink.muted)
                        .padding(.top, TranscriptMetrics.glyphGap)
                }
            }
            .padding(.leading, TranscriptStyle.cardTextEdge)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(TranscriptMetrics.tableInset)
        .background(Surface.card, in: .rowCorner)
        .hairlineBorder(RoundedRectangle.rowCorner, color: Edge.border)
        .animation(Motion.crossFade, value: outcome)
        .onChange(of: busy) { _, now in
            if now { pending = nil }
        }
        .task {
            // A held thread's cap: the host's accounts say whether another can be picked.
            if held { await client.loadAccounts() }
            guard actions.contains(where: { $0.id == .pickModel }) else { return }
            await choice.load(client)
            if let session = client.session(sessionId) { choice.follow(session) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(failure.summary)
    }

    @ViewBuilder
    private func actionButtons(_ actions: [FailureAction], choices: [AccountProfile]) -> some View {
        ForEach(Array(actions.enumerated()), id: \.element.id) { index, action in
            if action.id == .pickAccount {
                // The host's other accounts; the pick moves the thread and continues it there.
                Menu {
                    ForEach(choices, id: \.name) { profile in
                        Button(AccountName.short(profile)) { moveTo(profile) }
                    }
                } label: {
                    Text(label(action))
                }
                .menuStyle(.button)
                .failureAction(solid: index == 0)
            } else if action.id == .pickModel {
                // The composer's model menu; the pick continues the thread on it.
                ModelMenu(choice: choice, onPick: continueOn) {
                    Text(label(action))
                }
                .menuStyle(.button)
                .failureAction(solid: index == 0)
                .disabled(choice.catalog == nil)
            } else {
                Button { act(action.id) } label: {
                    Text(label(action))
                }
                .failureAction(solid: index == 0)
            }
        }
    }

    private func label(_ action: FailureAction) -> String {
        pending == action.id ? FailureActions.pendingLabel(action.id) : action.label
    }

    private func act(_ id: FailureAction.ID) {
        guard pending == nil, id != .pickModel, id != .pickAccount else { return }
        pending = id
        outcome = nil
        outcomeIsError = false
        Task {
            do {
                switch id {
                case .retry:
                    try await client.continueThread(sessionId)
                case .route:
                    let answer = try await client.reroute(sessionId)
                    guard answer.moved else {
                        say("No other account has room right now.")
                        pending = nil
                        return
                    }
                    if let account = answer.account { say("Now on \(account)") }
                    pending = .retry
                    try await client.continueThread(sessionId)
                case .pickModel, .pickAccount:
                    break // the menus' picks run `continueOn` and `moveTo`
                }
            } catch {
                settle(error)
            }
        }
    }

    /// Pick another account: the thread takes the account for its next start,
    /// which the continue is.
    private func moveTo(_ profile: AccountProfile) {
        guard pending == nil else { return }
        pending = .pickAccount
        outcome = nil
        outcomeIsError = false
        Task {
            do {
                _ = try await client.rerouteAccount(sessionId, account: profile.name)
                say("Now on \(AccountName.short(profile))")
                pending = .retry
                try await client.continueThread(sessionId)
            } catch {
                settle(error)
            }
        }
    }

    /// Continue on another model: the thread continues on the pick (a pick of
    /// its own model is a plain continue).
    private func continueOn(_ key: ModelKey) {
        guard pending == nil else { return }
        pending = .pickModel
        outcome = nil
        outcomeIsError = false
        let model = client.session(sessionId).flatMap { TurnModel.override(for: $0, provider: key.provider, model: key.model, reasoning: choice.reasoning) }
        Task {
            do {
                try await client.continueThread(sessionId, model: model)
            } catch {
                settle(error)
            }
        }
    }

    /// The call failed: the buttons come back with the reason under them.
    private func settle(_ error: any Error) {
        pending = nil
        outcomeIsError = true
        say((error as? ActionError)?.message ?? "That did not work.")
    }

    /// The outcome line, read out as well as shown.
    private func say(_ text: String) {
        outcome = text
        AccessibilityNotification.Announcement(text).post()
    }
}

private extension View {
    /// The card's first action is the solid `primary` chip, the rest `secondary` chips: the
    /// desktop's small raised buttons, flat in the transcript.
    @ViewBuilder
    func failureAction(solid: Bool) -> some View {
        if solid {
            tcButton(.primary, size: .small)
        } else {
            tcButton(.secondary, size: .small)
        }
    }
}
