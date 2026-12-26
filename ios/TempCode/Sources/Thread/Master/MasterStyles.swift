import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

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
    /// A Working row is one object: this much air over and under it, more than any gap inside it, and a hairline
    /// over it.
    static let rowAir: CGFloat = 12
    /// Over each section's heading: more than any gap between its rows, so sections are parted by air alone.
    static let sectionAir: CGFloat = 36
    /// A finish's column on a row's trailing edge, wide enough for "12:40 PM" in the row's own size, semibold.
    static let finishColumn: CGFloat = 76
    /// A Working row's bar: one length on every row, so the eye can run down them.
    static let barWidth: CGFloat = 112
    static let barHeight: CGFloat = 4
    /// A timed subagent's line under its row, in the meta step: its percent's column, wide enough for "99%", so
    /// percents line up down the lines; its bar, short, one length on every line; its finish's column, wide
    /// enough for "12:40 PM", so the bars before it line up too and it ends on the row's finish edge.
    static let agentPercentColumn: CGFloat = 30
    static let agentBarWidth: CGFloat = 32
    static let agentDueColumn: CGFloat = 60
    /// The account's time column, wide enough for "59 min ago" and "12:08 PM" in the stamp step.
    static let timeColumn: CGFloat = 68
    /// How often the rows' clocks and the status's age are read again, in seconds.
    static let tick: Double = 30
    /// How long the row a notice opened keeps its wash.
    static let markHold: Duration = .seconds(3)
    /// How far the head's menu and its press reach past their line, above and below: their touch stays 44 pt and
    /// 32 pt while the line is as tall as its words.
    static let menuTuck: CGFloat = 12
    /// The room Clear's cross takes at a row's end; its touch reaches past it to 44 pt.
    static let crossReach: CGFloat = 20
    /// How far a heading's press reaches past its words, each way, without making the heading taller.
    static let pressReach: CGFloat = 10
    /// How soon an answer of the sister's still under way is asked for again while its page shows.
    static let answerPoll: Duration = .seconds(3)
    /// The unseen foot of a console's text, which a follow-the-tail scroll lands on.
    static let tailAnchor: CGFloat = 1
    /// How long the batch must hold still before the account's newest page is read again.
    static let feedSettle: Duration = .milliseconds(400)
    /// How many lines a live row's line may take beside the row's trailing column: a status of the cap's hundred
    /// characters is whole.
    static let postedLines = 4
    /// The longest his Stop of a step holds the board still while its process ends; a step that stops sooner, or a
    /// refusal, lets go at once.
    static let stopGrace: Duration = .seconds(60)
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

// MARK: - a menu that says when it opens and closes

/// The press that opens one of the board's menus, laid clear over the glyph SwiftUI draws for it: a `UIButton`
/// whose menu is its primary action, so the menu is the system's own, and whose presenter tells when the menu is
/// about to show and when it has ended (`onOpen`). SwiftUI's `Menu` tells neither, and the board must know: a
/// row under an open menu is not before him (`BoardFeed.menu`), however the menu was opened, by a finger, by
/// VoiceOver or by a key. It is the control a reader hears (`name`); the glyph under it is hidden from one.
struct MenuPress: UIViewRepresentable {
    /// One row of the menu. `on`: a tick while true, for a row that is a choice; nil for a plain action.
    struct Row {
        let title: String
        var icon: Icon?
        var on: Bool?
        var disabled = false
        var id: String?
        /// nil: a line of words that does nothing (why the menu's rows are off).
        var action: (() -> Void)?
    }

    let name: String
    let id: String
    /// The menu's rows in groups, a hairline between groups.
    let groups: [[Row]]
    let onOpen: (Bool) -> Void

    func makeUIView(context: Context) -> Button {
        let button = Button(type: .custom)
        button.showsMenuAsPrimaryAction = true
        return button
    }

    func updateUIView(_ button: Button, context: Context) {
        button.onOpen = onOpen
        button.accessibilityLabel = name
        button.accessibilityIdentifier = id
        button.menu = UIMenu(children: groups.filter { !$0.isEmpty }.map { rows in
            UIMenu(options: .displayInline, children: rows.map { row in
                let action = UIAction(title: row.title, image: row.icon.flatMap { UIImage(icon: $0) }, state: row.on == true ? .on : .off) { _ in row.action?() }
                if row.disabled || row.action == nil { action.attributes = .disabled }
                action.accessibilityIdentifier = row.id
                return action
            })
        })
    }

    final class Button: UIButton {
        var onOpen: (Bool) -> Void = { _ in }

        override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, willDisplayMenuFor configuration: UIContextMenuConfiguration, animator: (any UIContextMenuInteractionAnimating)?) {
            super.contextMenuInteraction(interaction, willDisplayMenuFor: configuration, animator: animator)
            onOpen(true)
        }

        override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration, animator: (any UIContextMenuInteractionAnimating)?) {
            super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
            // Gone once its dismissal has finished: while it still slides away it covers what is under it.
            if let animator {
                animator.addCompletion { [weak self] in self?.onOpen(false) }
            } else {
                onOpen(false)
            }
        }
    }
}

// MARK: - motion when something changes while he looks

private struct BoardMotionKey: EnvironmentKey {
    static let defaultValue: BoardFeed? = nil
}

extension EnvironmentValues {
    /// The board whose changes may move, for the views under it to ask at the moment a change reaches them
    /// (`BoardFeed.live`, `BoardLive`; docs/IOS-DESIGN.md "Master: the batch is the hero", "Motion"). The answer is
    /// never handed down as a value: a view drawn again by a change of its own would read one as old as its
    /// parent's last draw. nil off the board: nothing there moves for a change.
    var boardMotion: BoardFeed? {
        get { self[BoardMotionKey.self] }
        set { self[BoardMotionKey.self] = newValue }
    }
}

/// A time or a line that changed in place: the new words fade in over `Motion.crossFade` and nothing travels. It
/// is the words' opacity alone, a pulse from clear to whole: no animation is set on the subtree, so a line that
/// wraps differently, a clock or a tally beside it takes its new place at once. Only for a change that arrived by
/// itself (`BoardFeed.live`, asked as the change reaches the view); `value` is what the host said (a finish's
/// time, a line's words), never the words drawn from it, so a clock's own tick is no change and never fades.
private struct LiveFade<Value: Equatable>: ViewModifier {
    let value: Value
    @Environment(\.boardMotion) private var board
    /// Bumped at each live change: one pulse a bump, and nothing between.
    @State private var pulse = 0

    private enum Phase { case rest, clear, whole }

    func body(content: Content) -> some View {
        content
            .phaseAnimator([Phase.rest, .clear, .whole], trigger: pulse) { view, phase in
                view.opacity(phase == .clear ? 0 : 1)
            } animation: { phase in
                phase == .whole ? Motion.crossFade : nil
            }
            .onChange(of: value) {
                if board?.live() == true { pulse &+= 1 }
            }
    }
}

extension View {
    func liveFade(_ value: some Equatable) -> some View {
        modifier(LiveFade(value: value))
    }
}

/// The entrance of the update the head held as it joins Updates: the head's own fade up (`Motion.rowAppear`, 4 pt;
/// under reduced motion the fade alone), with no wash, since he saw it arrive in the head. `active`: the row was
/// made by a live arrival; any other row is whole from its first frame. A row made for an arrival that he scrolls
/// to only later comes in still.
struct ArrivalRise: ViewModifier {
    let active: Bool
    @State private var shown: Bool
    @State private var born = Date()
    @Environment(\.accessibilityReduceMotion) private var reduced

    init(active: Bool) {
        self.active = active
        _shown = State(initialValue: !active)
    }

    func body(content: Content) -> some View {
        content
            .opacity(shown ? 1 : 0)
            .offset(y: shown || reduced ? 0 : Motion.travel)
            .onAppear {
                guard !shown else { return }
                if Date().timeIntervalSince(born) < MotionValues.base {
                    withAnimation(Motion.rowAppear) { shown = true }
                } else {
                    shown = true
                }
            }
    }
}

/// The arrival mark: a soft wash of a row's own pressed fill behind what has just arrived, which stands
/// `Motion.arrivalHold` and then fades by itself, so his eye finds the change a second later. No glow, no colour,
/// no badge; the one wash on the board. `arrivals` is bumped at each arrival; a second one while the wash stands
/// starts its hold again. It ends by itself and leaves nothing running.
struct ArrivalWash: ViewModifier {
    let arrivals: Int
    @State private var on = false
    /// The arrival the wash now stands for.
    @State private var current = 0

    func body(content: Content) -> some View {
        content
            .background {
                if on {
                    Surface.press
                        .transition(.asymmetric(insertion: .identity, removal: .opacity))
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .task(id: arrivals) {
                guard arrivals > 0, arrivals != current else { return }
                let mine = arrivals
                current = mine
                on = true
                try? await Task.sleep(for: Motion.arrivalHold)
                // A newer arrival keeps the wash; this one's hold is over, or the head left the screen.
                guard current == mine else { return }
                if Task.isCancelled {
                    on = false
                } else {
                    withAnimation(Motion.arrivalFade) { on = false }
                }
            }
    }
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
