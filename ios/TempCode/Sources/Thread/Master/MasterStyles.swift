import SwiftUI
import TempCodeClient
import TempCodeContract

/// The pieces the master board shares (docs/IOS-DESIGN.md "Master: the batch
/// is the hero"): its lengths, a step's mark, the model mark beside a row's
/// title, the pin in a root thread's menu and the console's transition. Every color, radius, step and duration is the design kit's.

enum MasterLayout {
    /// The running step's console grows with its lines up to this, then scrolls inside.
    static let consoleMaxHeight: CGFloat = 220
    static let consoleMinHeight: CGFloat = 60
    static let consolePadding: CGFloat = 10
    /// A step's console starts at its row's text: past the row's leading column.
    static let stepInset: CGFloat = Layout.textEdge + Layout.glyphWidth + Layout.rowGap
    /// Between the things on the head's quiet line; and a page's room over its first words.
    static let headGap: CGFloat = 8
    static let headTop: CGFloat = 10
    /// Between a row's two lines.
    static let lineGap: CGFloat = 2
    /// Where a waiting or landed row's cause starts after its title on a wide list (an iPad's board); a phone's
    /// row is narrower than this and a cause, so there it goes under the title.
    static let causeEdge: CGFloat = 240
    /// The account's time column, wide enough for "59 min ago" and "12:08 PM" in the stamp step.
    static let timeColumn: CGFloat = 68
    /// How often the rows' clocks and the status's age are read again, in seconds.
    static let tick: Double = 30
    /// How long the row a notice opened keeps its wash.
    static let markHold: Duration = .seconds(3)
    /// How far the head's menu and its press reach past their line, above and below: their touch stays 44 pt and
    /// 32 pt while the line is as tall as its words.
    static let menuTuck: CGFloat = 12
    /// A clock's column under "Done by", wide enough for "12:40 PM" in the stamp step: a row with no finish keeps
    /// it empty, so nothing else stands under that word.
    static let clockColumn: CGFloat = 62
    /// How far a heading's press reaches past its words, each way, without making the heading taller.
    static let pressReach: CGFloat = 10
    /// The unseen foot of a console's text, which a follow-the-tail scroll lands on.
    static let tailAnchor: CGFloat = 1
    /// How long the batch must hold still before the account's newest page is read again.
    static let feedSettle: Duration = .milliseconds(400)
    /// How many lines a live row's status may take: a thread's status of the cap's hundred characters is whole on a phone.
    static let statusLines = 2
    /// How many lines a thread's own status may take beside its time column: the column narrows the sentence, and a
    /// status of the cap's hundred characters is still whole.
    static let postedLines = 4
    /// How long a moved time must hold still before Working, sorted by finish, is ordered again.
    static let orderSettle: Duration = .milliseconds(400)
    /// The board's head: 14 pt over the sentence, 6 pt to its quiet line, 10 pt under that. More room over it than
    /// under: the sentence leads the board.
    static let leadTop: CGFloat = 14
    static let leadGap: CGFloat = 6
    static let leadFoot: CGFloat = 10
    /// How many lines one of the master's updates may take in the account: a status of the cap's hundred characters is whole.
    static let updateLines = 3
    /// What the heading that stays at the list's top covers of it: a row under it cannot be read.
    static let stickyHeading: CGFloat = 32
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
}
