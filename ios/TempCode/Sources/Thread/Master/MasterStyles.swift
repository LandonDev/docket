import SwiftUI
import TempCodeClient
import TempCodeContract

/// The pieces the master board shares (docs/IOS-DESIGN.md "Master: the batch
/// is the hero"): its lengths, a step's mark, the model mark at a row's right,
/// the pin in a root thread's menu and the body transition. Every color, radius, step and duration is the design kit's.

enum MasterLayout {
    /// The running step's console grows with its lines up to this, then scrolls inside.
    static let consoleMaxHeight: CGFloat = 220
    static let consoleMinHeight: CGFloat = 60
    static let consolePadding: CGFloat = 10
    /// The board's bar under the segment control: + Thread and the batch's ⋯.
    static let barHeight: CGFloat = 44
    /// The foot's step rows have a mark and no type glyph: the fleet's inset.
    static let stepInset: CGFloat = FleetLayout.textInset
}

/// A step's state in the mark column, the desktop's status table: a check
/// once passed, the spinner in `foreground` while running, the ring with a
/// bang in `destructive` once failed, a dashed ring pending or skipped; the
/// still marks in `muted`. Marks cross-fade in a frame that never changes
/// size; `weight` and `dim` are kept for the call's sake (one stroke, one ink).
struct StepGlyph: View {
    let status: BatchStepStatus
    var weight: Font.Weight = .regular
    var dim = false
    @ScaledMetric(relativeTo: .subheadline) private var column = Layout.markWidth

    var body: some View {
        ZStack {
            switch status {
            case .passed:
                Glyph(.checkmark, size: .small)
                    .foregroundStyle(Ink.muted)
                    .transition(.opacity)
            case .running:
                ProgressView()
                    .controlSize(.mini)
                    .tint(Ink.foreground)
                    .transition(.opacity)
            case .failed:
                Glyph(.exclamationmarkCircle, size: .small)
                    .foregroundStyle(Tint.destructive)
                    .transition(.opacity)
            default:
                Glyph(.circleDashed, size: .small)
                    .foregroundStyle(Ink.muted)
                    .transition(.opacity)
            }
        }
        .frame(width: column, height: column)
        .animation(Motion.crossFade, value: status)
        .accessibilityLabel(label)
    }

    private var label: String {
        switch status {
        case .passed: "Passed"
        case .running: "Running"
        case .failed: "Failed"
        case .skipped: "Skipped"
        default: "Pending"
        }
    }
}

/// The provider's mark, the model, its effort and the 1M window in the stamp
/// step; the host's name first when the thread runs on another host. At an
/// accessibility size it never cuts a word: the host drops first, then the
/// effort, and the rest wraps as groups.
struct ModelMark: View {
    let provider: ProviderId
    let model: String
    var reasoning: String = ""
    var context1m = false
    var hostName: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let large = typeSize.isAccessibilitySize
        // The effort in the composer's word ("Low"), never the wire's ("low").
        let rest = large ? "" : [reasoning.isEmpty ? nil : Reasoning(rawValue: reasoning).title, context1m ? "1M" : nil].compactMap { $0 }.joined(separator: " ")
        let layout = large ? AnyLayout(FlowLayout(spacing: 4)) : AnyLayout(HStackLayout(spacing: 4))
        layout {
            if let hostName, !large {
                MetaGlyph(.desktopcomputer, label: "Host")
                Text(hostName)
            }
            ProviderGlyph(provider: provider)
            Text(ModelName.short(model))
            if !rest.isEmpty {
                Text(rest)
            }
        }
        .textStep(.stamp)
        .lineLimit(1)
        .fixedSize(horizontal: !large, vertical: false)
        .accessibilityElement(children: .combine)
    }
}

/// "Make master thread" / "Not the master" for a root thread in a project.
/// Any key that steers threads (operate): a read key sees the row disabled
/// with the reason as its hint. A refusal goes to `onFailure`; a menu with no alert of its own
/// passes nil and the pin simply stays as it was.
struct MasterPinButton: View {
    let client: EnvironmentClient
    let session: SessionMeta
    var onFailure: ((String) -> Void)? = nil

    var body: some View {
        if session.parentId == nil, session.projectId != nil {
            let pinned = session.isMaster == true
            Button {
                Task {
                    do {
                        try await client.setMaster(session.id, !pinned)
                    } catch {
                        onFailure?(ActionError.wrap(error).message)
                    }
                }
            } label: {
                Label(pinned ? "Not the master" : "Make master thread", icon: pinned ? .crownSlash : .crown)
            }
            .disabled(client.operateBlock != nil)
            .accessibilityHint(client.operateBlock.map { $0.text(now: Date().timeIntervalSince1970 * 1000) } ?? "")
        }
    }
}

extension AnyTransition {
    /// The step console opening under its step: a spring in with a short drop, out on collapse.
    static func console(reduced: Bool) -> AnyTransition {
        reduced
            ? .opacity
            : .asymmetric(insertion: AnyTransition.opacity.combined(with: .move(edge: .top)).animation(Motion.expand), removal: AnyTransition.opacity.animation(Motion.collapse))
    }

    /// A row body opening under its row: fades in on the kit's expand timing, out on collapse.
    static func expandBody(reduced: Bool) -> AnyTransition {
        reduced
            ? .opacity
            : .asymmetric(insertion: .opacity.animation(Motion.expandContent), removal: .opacity.animation(Motion.collapse))
    }
}
