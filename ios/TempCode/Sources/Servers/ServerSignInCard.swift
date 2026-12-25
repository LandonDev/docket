import SwiftUI
import TempCodeClient
import TempCodeContract

/// The sign-ins that wait for him, one card each: over every Servers screen, and over the composer of a thread whose act
/// brought one on. Each has its time limit, so they stand before what can wait.
struct ServerSignInCards: View {
    let home: EnvironmentClient
    let asks: [ServerSignIn]

    var body: some View {
        ForEach(asks) { ServerSignInCard(home: home, ask: $0) }
    }
}

@MainActor
func signInsWaiting(_ state: ServersState, home: EnvironmentClient, _ registry: ClientRegistry) -> [ServerSignIn] {
    ServerSignIn.of(state) { env in
        guard let env, env != home.environment.id else { return home.environment.name }
        return registry.client(env)?.environment.name ?? "the computer it connects from"
    }
}

private struct ServerSignInCard: View {
    let home: EnvironmentClient
    let ask: ServerSignIn
    @State private var typed = ""
    /// What he pressed, until the push that takes the card away: true to sign in.
    @State private var sent: Bool?
    @State private var failure: String?
    @FocusState private var focused: Bool

    var body: some View {
        let block = home.approveBlock
        ThreadCard {
            VStack(alignment: .leading, spacing: Layout.rowGap) {
                HStack(alignment: .firstTextBaseline, spacing: TranscriptMetrics.glyphGap) {
                    TranscriptGlyph(.key, side: TranscriptStyle.cardGlyph)
                        .foregroundStyle(Tint.warning)
                    Text(ask.title)
                        .textStep(.meta, weight: .medium, tint: Ink.foreground)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    TimelineView(.periodic(from: .now, by: 1)) { clock in
                        Text("\(ask.left(clock.date)) s left").textStep(.stamp).monospacedDigit()
                    }
                }
                VStack(alignment: .leading, spacing: Layout.rowGap) {
                    if let detail = ask.detail {
                        Text(verbatim: detail).textStep(.meta).fixedSize(horizontal: false, vertical: true)
                    }
                    if let field = ask.field {
                        SecureField("", text: $typed)
                            .textStep(.title)
                            // no kind: the phone neither offers one nor asks to keep this one
                            .textContentType(nil)
                            .focused($focused)
                            .submitLabel(.send)
                            .onSubmit { if !typed.isEmpty { answer(typed) } }
                            .tcField(focused: focused, invalid: failure != nil)
                            .accessibilityLabel(field)
                            .accessibilityIdentifier("server-sign-in-field")
                    }
                    TCButtonRow {
                        if ask.field != nil {
                            WideButton("Sign In", prominent: true, busy: sent == true, corner: Radius.row) { answer(typed) }
                                .disabled(typed.isEmpty)
                        }
                        WideButton("Cancel", busy: sent == false, corner: Radius.row) { answer(nil) }
                    }
                    if let line = failure ?? block?.answerText(now: Date().timeIntervalSince1970 * 1000, host: home.environment.name) {
                        QuietLine(icon: .exclamationmarkCircle, text: line, tint: failure == nil ? Ink.muted : Tint.destructiveText)
                    }
                }
                .padding(.leading, TranscriptStyle.cardTextEdge)
                .disabled(sent != nil || block != nil)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("server-sign-in")
    }

    private func answer(_ said: String?) {
        guard sent == nil else { return }
        sent = said != nil
        failure = nil
        Task {
            do {
                try await home.servers.answer(ask, said)
                // taken: it is gone from here before the card is
                typed = ""
            } catch {
                sent = nil
                failure = ServersError.line(error)
            }
        }
    }
}
