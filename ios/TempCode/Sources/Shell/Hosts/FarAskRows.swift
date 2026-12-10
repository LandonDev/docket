import LocalAuthentication
import SwiftUI
import TempCodeClient
import TempCodeContract

/// On a box's detail, first: what waits for an answer on his computers (lane D1a, `macBridge.far.list`), each with
/// the asking host and the computer it waits on, the command in mono and the thread that asks, then Deny and Allow.
/// An always-ask (`sudo`, `launchctl`, a credential path) asks the system first (Face ID, else the passcode); a
/// cancel sends nothing. Absent while nothing waits.
struct FarAskSection: View {
    let client: EnvironmentClient
    @State private var actionError: String?

    var body: some View {
        let extras = client.extras
        if let asks = extras.farAsks, !asks.isEmpty {
            Section {
                ForEach(asks, id: \.request.id) { ask in
                    FarAskRow(ask: ask, busy: extras.answering.contains(ask.request.id), canAnswer: canAnswer) { allow in
                        answer(ask, allow: allow)
                    }
                    .rowAppearTransition()
                    .tcRow(.ruled)
                }
                .animation(Motion.rowAppear, value: asks.map(\.request.id))
                RowErrorLine(message: $actionError)
            } header: {
                SectionHeader("Waiting for you")
            }
        }
    }

    private var canAnswer: Bool {
        HostExtrasAccess.farAnswer.allowed(client.environment) && client.status.transport == .open
    }

    private func answer(_ ask: FarAsk, allow: Bool) {
        let extras = client.extras
        Task {
            let faceId = FarAskWords.needsFaceID(ask)
            if faceId {
                let context = LAContext()
                let passed = (try? await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: FarAskWords.faceIDReason(ask, allow: allow))) ?? false
                guard passed else { return }
            }
            do {
                try await extras.answerFarAsk(ask, allow: allow, faceId: faceId)
                actionError = nil
            } catch {
                withAnimation(Motion.rowAppear) { actionError = ActionError.wrap(error).message }
            }
        }
    }
}

/// One ask: what it wants and where, the command, the thread that asks, and the two answers.
struct FarAskRow: View {
    let ask: FarAsk
    let busy: Bool
    let canAnswer: Bool
    let answer: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(FarAskWords.title(ask))
                    .textStep(.title)
                MonoLine(FarAskWords.code(ask))
                Text(ask.request.threadTitle)
                    .textStep(.meta)
                    .lineLimit(1)
            }
            TCButtonRow {
                Button("Deny") { answer(false) }
                    .tcButton(.secondary)
                Button("Allow") { answer(true) }
                    .tcButton(.primary)
            }
            .disabled(busy || !canAnswer)
        }
        .padding(.vertical, 6)
    }
}
