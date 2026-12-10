import SwiftUI
import TempCodeClient

/// The host tone's colours (`HostTone`, the one dot rule the desktop shares): the kit's colours, nothing new.
extension HostTone {
    var color: Color {
        switch self {
        // Online and locked: the quiet dot. No green: a computer that works says nothing.
        case .quiet: Tint.quiet
        case .faint: Ink.faint
        case .amber: Tint.warning
        case .red: Tint.destructive
        }
    }
}

/// A computer's one state as a dot (`HostState`, docs/DESIGN.md "A computer's state"). Cross-fades 150 ms between
/// tones after the first paint; never on it. VoiceOver reads the state's word.
struct HostDot: View {
    let state: HostState
    var size: CGFloat = Layout.dotSize
    @State private var painted = false

    var body: some View {
        let words = state.words()
        Circle()
            .fill(words.tone.color)
            .frame(width: size, height: size)
            .animation(painted ? Motion.crossFade : nil, value: words.tone)
            .task { painted = true }
            .accessibilityLabel(words.shown)
    }
}

/// The host a thread or agent runs on, as one small monochrome glyph: a laptop for a Mac, a desktop for a PC, a
/// rack for anything else (the box), from the platform the host's hello named and the paired environment
/// remembers. Drawn only when two or more hosts are paired; colour stays for the status dots. VoiceOver reads
/// "On box".
struct HostGlyph: View {
    let environmentId: String
    @Environment(AppModel.self) private var app

    var body: some View {
        if ProjectPairs.showsHost(hostCount: app.registry.ordered.count), let client = app.registry.client(environmentId) {
            MetaGlyph(Icon(named: HostKind(platform: app.registry.platform(environmentId)).symbol), tint: Ink.muted, label: "On \(client.environment.name)")
        }
    }
}
