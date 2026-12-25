import SwiftUI
import TempCodeClient
import TempCodeContract

// An agent's act on a server that waits for his press (docs/agents/servers.md "An act that waits"), over the composer
// of the thread that asks. The words are the client package's `ServerWaitWords`, the desktop card's own.

/// The client that keeps his servers: the box (a paired host that is not a Mac), else the first host paired here. The
/// phone asks it on its own socket; the relay carries no server call.
@MainActor
func serversHome(_ registry: ClientRegistry) -> EnvironmentClient? {
    fleetSource(registry)
}

/// A thread's waits over its composer, the oldest first. Mounted only while the thread's row says one waits
/// (`SessionMeta.serverAsks`), in `ThreadServers`, which asks for them. What is known to wait and cannot be shown
/// is said, never left out.
struct ThreadServerWaits: View {
    let sessionId: String
    @Environment(AppModel.self) private var model
    @State private var content: CGFloat = 0

    /// Tall ones scroll with their presses at the end, so what would run is passed whole before it is allowed.
    private static let tallest: CGFloat = 340

    var body: some View {
        let home = serversHome(model.registry)
        let state = home?.servers.state
        let waits = state.map { ServerWaits.of(sessionId, in: $0.waits) } ?? []
        // a sign-in one of its acts brought on: the row says that one waits, not whose it is
        let signIns = home.flatMap { home in state.map { signInsWaiting($0, home: home, model.registry) } } ?? []
        Group {
            if let home, let state, !waits.isEmpty || !signIns.isEmpty {
                ScrollView {
                    VStack(spacing: Layout.rowGap) {
                        ServerSignInCards(home: home, asks: signIns)
                        ForEach(waits, id: \.id) { wait in
                            ServerWaitCard(wait: wait, words: ServerWaitWords(wait, servers: state.servers), home: home)
                                .rowAppearTransition()
                        }
                    }
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { content = $0 }
                }
                .scrollBounceBehavior(.basedOnSize)
                .frame(height: min(content, Self.tallest))
                .animation(Motion.rowAppear, value: waits.map(\.id))
            } else if let why = blocked(home) {
                ThreadCard {
                    HStack(spacing: Layout.rowGap) {
                        Text("A server act waits for you. \(why)")
                            .textStep(.meta)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if let home, home.servers.refused != nil {
                            Button("Try again") { Task { await home.servers.again() } }
                                .tcButton(.secondary, size: .small)
                        }
                    }
                }
            }
        }
    }

    /// Why no card can stand here; nil while the first answer is on its way, or once nothing waits.
    private func blocked(_ home: EnvironmentClient?) -> String? {
        guard let home else { return ServersError.outOfReach }
        if home.servers.state != nil { return nil }
        if let refused = home.servers.refused { return refused }
        guard case let block? = home.approveBlock else { return nil }
        // a link that is only opening says nothing yet
        if home.status.transport != .open, block.isTransient, home.status.lastError == nil { return nil }
        return ServersError.outOfReach
    }
}

/// One act that waits: where, exactly what, and his answers. `owner` takes a single yes; `secret` a password typed
/// here, which goes to the service alone and is kept nowhere on the phone.
struct ServerWaitCard: View {
    let wait: ServerWait
    let words: ServerWaitWords
    let home: EnvironmentClient
    @State private var sent: ServerWaitWords.Answer?
    @State private var pressed = 0
    @State private var failure: String?

    var body: some View {
        let block = home.approveBlock
        ThreadCard {
            VStack(alignment: .leading, spacing: Layout.rowGap) {
                HStack(alignment: .firstTextBaseline, spacing: TranscriptMetrics.glyphGap) {
                    TranscriptGlyph(wait.act == .secret ? .key : .shield, side: TranscriptStyle.cardGlyph)
                        .foregroundStyle(Tint.warning)
                    Text(words.title)
                        .textStep(.meta, weight: .medium, tint: Ink.foreground)
                }
                .accessibilityElement(children: .combine)
                VStack(alignment: .leading, spacing: Layout.rowGap) {
                    if wait.act == .secret {
                        ServerSecretForm(wait: wait, words: words, home: home, off: sent != nil || block != nil) { answers($0, block: block) }
                    } else {
                        ExactWords(pieces: words.exactly, note: words.note)
                        answers(words.allows, block: block)
                    }
                    if let line = failure ?? block?.answerText(now: Date().timeIntervalSince1970 * 1000, host: home.environment.name) {
                        QuietLine(icon: .exclamationmarkCircle, text: line, tint: failure == nil ? Ink.muted : Tint.destructiveText)
                            .transition(.opacity)
                    }
                }
                .padding(.leading, TranscriptStyle.cardTextEdge)
            }
        }
        .animation(Motion.crossFade, value: failure)
        .sensoryFeedback(.impact(weight: .light), trigger: pressed)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("server-wait")
    }

    /// The presses in the desktop card's order: what allows, then Deny.
    @ViewBuilder private func answers(_ allows: [ServerWaitWords.Answer], block: ActionBlock?) -> some View {
        Group {
            if let first = allows.first {
                WideButton(words.label(first), prominent: true, busy: sent == first, corner: Radius.row) { decide(first) }
            }
            TCButtonRow {
                ForEach(allows.dropFirst() + [.deny], id: \.self) { answer in
                    WideButton(words.label(answer), busy: sent == answer, corner: Radius.row) { decide(answer) }
                        // one that would wrap puts them under each other
                        .lineLimit(1)
                }
            }
        }
        .disabled(sent != nil || block != nil)
    }

    private func decide(_ answer: ServerWaitWords.Answer) {
        guard sent == nil else { return }
        sent = answer
        failure = nil
        pressed += 1
        Task {
            do {
                // the push that takes the card away follows; the presses stay down until it does
                try await home.servers.decide(wait.id, answer)
            } catch {
                sent = nil
                failure = ServersError.line(error)
            }
        }
    }
}

/// What would run, whole: nothing cut, and what would not show drawn as its name.
struct ExactWords: View {
    let pieces: [OddText.Piece]
    let note: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Layout.emptyGap) {
            // One run of text, so it wraps and selects as one: a named character in brackets, in amber.
            pieces.reduce(Text("")) { line, piece in
                guard let odd = piece.odd else { return Text("\(line)\(Text(piece.text))") }
                let quiet = odd == "Enter" || odd == "Tab"
                return Text("\(line)\(Text("[\(odd)]").foregroundStyle(quiet ? Ink.muted : Tint.warningText))")
            }
            .transcriptType(TranscriptType.rowCode)
            .foregroundStyle(Ink.foreground)
            .textSelection(.enabled)
            .environment(\.layoutDirection, .leftToRight)
            .frame(maxWidth: .infinity, alignment: .leading)
            if let note {
                Text(note).textStep(.meta)
            }
        }
    }
}

/// A password or a passphrase a thread asks him for. It goes to the service alone, and that answers the ask: the
/// thread hears that it is there and never sees it.
private struct ServerSecretForm<Answers: View>: View {
    let wait: ServerWait
    let words: ServerWaitWords
    let home: EnvironmentClient
    let off: Bool
    @ViewBuilder let answers: ([ServerWaitWords.Answer]) -> Answers

    var body: some View {
        VStack(alignment: .leading, spacing: Layout.rowGap) {
            SecretEntry(home: home, target: target, label: words.exactly.map { $0.odd.map { "[\($0)]" } ?? $0.text }.joined(), words: "The thread never sees it.", press: "Save")
            answers([])
        }
        .disabled(off)
    }

    private var target: Methods.ServersSecretSet.Params.Of? {
        switch wait.of?.at {
        case .server?: wait.of.map { .server(.init(id: $0.id)) }
        case .key?: wait.of.map { .key(.init(id: $0.id)) }
        case .unknown?, nil: nil
        }
    }
}

/// A password or a passphrase, typed where it is needed: it goes to the service alone, and is kept there only if he
/// says so. The phone keeps none of it.
struct SecretEntry: View {
    let home: EnvironmentClient
    /// nil where this build does not know what it is for.
    let target: Methods.ServersSecretSet.Params.Of?
    let label: String
    let words: String
    let press: String
    @State private var typed = ""
    @State private var keep = true
    @State private var busy = false
    @State private var failure: String?
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Layout.rowGap) {
            VStack(alignment: .leading, spacing: Layout.emptyGap) {
                Text(label)
                    .textStep(.meta, tint: Ink.foreground)
                    .accessibilityHidden(true)
                SecureField("", text: $typed)
                    .textStep(.title)
                    // no kind: the phone neither offers one nor asks to keep this one
                    .textContentType(nil)
                    .focused($focused)
                    .submitLabel(.send)
                    .onSubmit(send)
                    .tcField(focused: focused, invalid: failure != nil)
                    .accessibilityLabel(label)
                    .accessibilityIdentifier("server-secret")
                Text(failure ?? words)
                    .textStep(.meta, tint: failure == nil ? Ink.muted : Tint.destructiveText)
            }
            Toggle("Keep it for next time", isOn: $keep)
                .textStep(.title)
            WideButton(press, prominent: true, busy: busy, corner: Radius.row, action: send)
                .disabled(typed.isEmpty)
        }
        .disabled(busy || target == nil)
    }

    private func send() {
        guard let target, !typed.isEmpty, !busy else { return }
        busy = true
        failure = nil
        Task {
            defer { busy = false }
            do {
                _ = try await home.servers.call(Methods.ServersSecretSet.self, .init(of: target, secret: typed, keep: keep))
                // once taken it is gone from here before the card is; while it is wrong it stays, so he can mend it
                typed = ""
            } catch {
                failure = ServersError.line(error)
            }
        }
    }
}
