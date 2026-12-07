import SwiftUI
import TempCodeClient
import TempCodeContract

// Also send to (docs/agents/master-threads.md "Also send to."): a master's composer sends one message of his to other
// masters as well; the rules are the client package's Rendering/AlsoSend.swift.

/// What the box needs of a master's picks: this thread, the picks, and the two presses. The masters themselves are
/// read by the menu and the line alone, so a push on any host re-runs those two bodies and never the composer's.
struct AlsoPicks {
    let this: ThreadRef
    let picked: [ThreadRef]
    let toggle: (ThreadRef) -> Void
    let clear: () -> Void
}

extension ClientRegistry {
    /// Every host's listed threads, for the pickers that look across hosts.
    @MainActor var listedHosts: [(environmentId: String, metas: [SessionMeta])] {
        ordered.map { (environmentId: $0.environment.id, metas: $0.listedSessions) }
    }
}

/// The `+` menu's last row: a submenu of the other masters, each a tick that keeps the menu open so several can be
/// picked, the computer one runs on under its name where that is not this thread's. With none: one held row.
struct AlsoSendMenu: View {
    let also: AlsoPicks
    @Environment(AppModel.self) private var app

    var body: some View {
        let masters = AlsoSend.otherMasters(app.registry.listedHosts, this: also.this)
        Menu {
            if masters.isEmpty {
                Button("No other masters") {}
                    .disabled(true)
            }
            ForEach(masters) { row in
                Toggle(isOn: Binding(get: { also.picked.contains(row.ref) }, set: { _ in also.toggle(row.ref) })) {
                    Text(row.meta.title)
                    if row.ref.environmentId != also.this.environmentId, let host = app.registry.client(row.ref.environmentId)?.environment.name {
                        Text(ForwardTargets.place(nil, host: host))
                    }
                }
                .menuActionDismissBehavior(.disabled)
            }
        } label: {
            Label("Also send to", icon: .person2)
        }
    }
}

/// The picks, in the box over the field (the desktop's `AlsoLine`): one line in the detail type on the field's text
/// edge, "Also to" muted, the masters in foreground as one comma run (they follow a rename), then a close that sends
/// to this thread only.
struct AlsoLine: View {
    let also: AlsoPicks
    @Environment(AppModel.self) private var app

    var body: some View {
        let titles = also.picked.compactMap { app.registry.client($0.environmentId)?.session($0.sessionId)?.title }
        HStack(spacing: TranscriptMetrics.wordGap) {
            Text("Also to")
                .foregroundStyle(Ink.muted)
                .layoutPriority(1)
            Text(AlsoSend.names(titles, count: also.picked.count))
                .foregroundStyle(Ink.foreground)
                .lineLimit(1)
            Spacer(minLength: 0)
            Button(action: also.clear) {
                Glyph(.xmark, size: .card)
                    .foregroundStyle(Ink.muted)
                    .frame(minWidth: Layout.glyphWidth, minHeight: TranscriptMetrics.composerRow)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityLabel("Send to this thread only")
        }
        .transcriptType(TranscriptType.detail)
        .accessibilityElement(children: .contain)
    }
}

/// Each copy through its thread's host, as that thread's own composer would send it, the thread read again just
/// before its copy goes; then one toast says where they went (`alsoSendTold`). No files.
enum AlsoSendRun {
    @MainActor static func run(_ picks: [ThreadRef], text: String, registry: ClientRegistry) async {
        // All at once, each on its own host; read back in the order he picked them, whichever host answered first.
        let sends = picks.map { ref in Task { await one(ref, text: text, registry: registry) } }
        var outcomes: [AlsoSend.Outcome] = []
        for send in sends { outcomes.append(await send.value) }
        guard let toast = AlsoSend.toast(outcomes) else { return }
        if toast.failed { FleetToastCenter.shared.post(message: toast.line) } else { FleetToastCenter.shared.post(note: toast.line) }
    }

    @MainActor private static func one(_ ref: ThreadRef, text: String, registry: ClientRegistry) async -> AlsoSend.Outcome {
        guard let client = registry.client(ref.environmentId) else { return .failed(title: nil, words: ForwardSend.gone) }
        // The host's own word on this connection first: a master archived while the phone was away is still idle in
        // the list until it catches up, and a send would bring it back.
        // A read that fails sends nothing: an old idle record must not bring an archived master back.
        let checked = await client.loadMasters()
        let meta = client.currentSession(ref.sessionId) ?? client.session(ref.sessionId)
        let title = meta?.title
        guard checked else { return .failed(title: title, words: AlsoSend.unchecked) }
        let way = AlsoSend.way(meta, stillMaster: client.masters.briefs.contains { $0.id == ref.sessionId })
        do {
            switch way {
            case .none: return .failed(title: title, words: AlsoSend.noLongerAMaster)
            case .queue:
                try await client.queue(ref.sessionId, text: text)
                return .held(title: title ?? "")
            case .steer:
                try await client.steer(ref.sessionId, text: text)
                return .sent(title: title ?? "")
            case .send:
                try await client.send(ref.sessionId, text: text)
                return .sent(title: title ?? "")
            }
        } catch {
            return .failed(title: title, words: AlsoSend.failureWords(ActionError.wrap(error).message, live: way == .steer))
        }
    }
}
