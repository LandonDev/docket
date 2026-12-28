import SwiftUI
import TempCodeClient
import TempCodeContract

/// The slot above the composer, the desktop's (surfaces/threads/
/// WorkingStrip.tsx over `composerSlotOf`): while a turn works or waits,
/// the turn's elapsed time counted from the click (`ThreadState.sentAt`,
/// never stepped back by the host's `busySince`) and Stop, which says
/// Stopping… while its interrupt is out; Paused in the warning tint with
/// its frozen time (on a master, how many batch threads paused with it),
/// Stop and Continue; Stopped when the harness is gone, with Resume;
/// Queued with the host's reason and Start now. Nothing else: what the
/// thread does is the transcript's working line. While empty, a locked
/// relayed host's one line. One row, 28 pt at least (it grows with a large text size), in the detail type on the
/// transcript's column edges, its actions small floating glass buttons at the
/// trailing edge (the one to do is the prominent `primary` glass). Between states and as it empties only opacity moves, over
/// `fast` (at once under reduced motion); the outgoing row stays inert
/// while it fades. BottomDock decides whether the slot takes room.
struct WorkingStripView: View {
    let client: EnvironmentClient
    let sessionId: String
    let chrome: ComposerChrome
    let dock: DockState
    let slot: ComposerSlot
    /// The slot action out on the wire, so only its control says so.
    @State private var acting: Acting?
    /// The block as the composer's field shows it: a read key or a halt at
    /// once, a dropped link only past the field's grace, so the two change together.
    @State private var block: ActionBlock?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// At an accessibility size a held state's reason wraps to three lines instead of cutting a word.
    @Environment(\.dynamicTypeSize) private var typeSize

    private enum Acting {
        case stop, resume, start
    }

    private var fade: AnyTransition {
        reduceMotion ? .identity : .opacity.animation(Motion.fast)
    }

    var body: some View {
        ZStack {
            switch slot {
            case .empty:
                // Thread 29: a locked relayed host's one line.
                RelayStripLine(client: client)
                    .transition(fade)
            case .timer:
                timerRow
                    .transition(fade)
            case .paused:
                pausedRow
                    .transition(fade)
            case .stopped:
                stoppedRow
                    .transition(fade)
            case .queued:
                queuedRow
                    .transition(fade)
            }
        }
        // 28 pt at least, taller with a large text size, never clipped, and never
        // more than its words: the bottom bar offers the whole column, and an empty
        // slot (reserved at regular width) took it after an unfold, a 347 pt band.
        .frame(minHeight: ComposerMetrics.slot)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
        .animation(reduceMotion ? nil : Motion.fast, value: slot)
        .accessibilityElement(children: .contain)
        .task(id: client.operateBlock) { await settleBlock() }
    }

    /// The composer field's rule (`ComposerBar.settleBlock`): at once for a
    /// read key or a halt, past `ComposerBar.blockGraceMs` for a dropped link.
    private func settleBlock() async {
        let now = client.operateBlock
        if now == nil || now?.isTransient == false || block != nil {
            block = now
            return
        }
        try? await Task.sleep(for: .milliseconds(ComposerBar.blockGraceMs))
        guard !Task.isCancelled else { return }
        block = client.operateBlock
    }

    /// The open turn's time from the click, then Stop.
    private var timerRow: some View {
        row {
            Tick(every: 1) { tick in
                let now = Int(tick.timeIntervalSince1970 * 1000)
                if let ms = ComposerSlot.elapsedMs(.timer, sentAt: dock.sentAt, busySince: chrome.busySince, sentTurn: dock.sentTurn, frozen: nil, now: now) {
                    let shown = TimeFormat.duration(ms: ms)
                    // Tabular digits that step with the second and do not roll: this clock changes
                    // every second for as long as a turn works, and a roll each time redrew its
                    // glyphs through half of every second (about 45 ms of main-thread CPU a second).
                    Text(shown)
                        .transcriptType(TranscriptType.detail)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                        .accessibilityLabel("Working for \(shown)")
                }
            }
        } actions: {
            StripButton(acting == .stop ? ComposerSlot.stopping : "Stop", icon: .stopFill) {
                run(.stop) { try await client.stop(sessionId) }
            }
        }
    }

    /// The words of a held state: its status mark in muted (the desktop's
    /// table: paused two bars, stopped a square, queued a dashed ring), the
    /// title at medium weight unless the mark already says it
    /// (`StripWords.drawn`), the detail and an optional stamp in muted, the
    /// stamp in tabular digits.
    /// VoiceOver hears the state word first either way.
    private func words(_ words: StripWords, icon: Icon, stamp: String? = nil, markSaysIt: Bool = false) -> some View {
        let drawn = words.drawn(markSaysIt: markSaysIt)
        return HStack(alignment: .firstTextBaseline, spacing: TranscriptMetrics.wordGap) {
            Glyph(icon, size: .small)
                .foregroundStyle(Ink.muted)
                .accessibilityLabel(words.title)
                .accessibilityHidden(drawn.title != nil)
            if let title = drawn.title {
                Text(title)
                    .transcriptType(TranscriptType.detail, weight: .medium)
            }
            if let detail = drawn.detail {
                Text(detail)
                    .transcriptType(TranscriptType.detail)
                    .foregroundStyle(.secondary)
                    .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                    .truncationMode(.tail)
            }
            if let stamp {
                Text(stamp)
                    .transcriptType(TranscriptType.detail)
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .layoutPriority(1)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var frozen: String? {
        ComposerSlot.elapsedMs(slot, sentAt: nil, busySince: nil, frozen: chrome.frozen, now: 0).map { TimeFormat.duration(ms: $0) }
    }

    /// Paused: the quiet mark, the frozen time, the batch
    /// on a master, then Stop and Continue.
    private var pausedRow: some View {
        row {
            words(.paused(batch: chrome.pausedBatch), icon: .pause, stamp: frozen)
        } actions: {
            StripButton("Stop", icon: .stopFill) {
                run(.stop) { try await client.stop(sessionId) }
            }
            StripButton(acting == .resume ? "Continuing…" : "Continue", icon: .playFill, prominent: true) {
                run(.resume) { try await client.resume(sessionId) }
            }
        }
    }

    /// Stopped: the harness is gone and Resume brings it back on the same
    /// transcript (the host's one resume path for a dead harness).
    private var stoppedRow: some View {
        row {
            words(.stopped, icon: .square, stamp: frozen, markSaysIt: true)
        } actions: {
            StripButton(acting == .resume ? "Resuming…" : "Resume", icon: .arrowClockwise, prominent: true) {
                run(.resume) { try await client.resume(sessionId) }
            }
        }
    }

    /// Queued: the host's reason (the sibling it waits for, the running
    /// cap, memory) after the word; Start now runs it ahead.
    private var queuedRow: some View {
        row {
            words(chrome.queued ?? StripWords(title: "Queued"), icon: .circleDashed, markSaysIt: true)
        } actions: {
            StripButton(acting == .start ? "Starting…" : "Start now", icon: .playFill) {
                run(.start) { try await client.start(sessionId) }
            }
        }
    }

    /// The words on the column's leading edge, the actions at its trailing
    /// edge. A key that can only read sees no actions; a dropped link held
    /// past the grace leaves them disabled, which dims their glass.
    private func row<Words: View, Actions: View>(@ViewBuilder _ words: () -> Words, @ViewBuilder actions: () -> Actions) -> some View {
        HStack(spacing: TranscriptMetrics.glyphGap) {
            words()
            Spacer(minLength: 0)
            if block?.isTransient != false {
                actions()
                    .disabled(acting != nil || block != nil)
            }
        }
    }

    /// A refused action re-enables the control and says why in the app's own
    /// toast: the row has no room for a line.
    private func run(_ action: Acting, _ body: @escaping () async throws -> Void) {
        guard acting == nil else { return }
        acting = action
        Task {
            defer { acting = nil }
            do {
                try await body()
            } catch {
                FleetToastCenter.shared.post(message: ActionError.wrap(error).message)
            }
        }
    }
}

/// One line over the composer that says what waits (`WaitingLine`, `ThreadNeedLine`): a glyph and its words, and one
/// button at the trailing edge. At an accessibility size, with no room for both on one line, the button goes under the
/// words: squeezed beside them it broke its own word into letters.
struct DockLine<Words: View, Action: View>: View {
    let identifier: String
    @ViewBuilder let words: Words
    @ViewBuilder let action: Action
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ZStack {
            if typeSize.isAccessibilitySize {
                ViewThatFits(in: .horizontal) {
                    beside
                    VStack(alignment: .leading, spacing: TranscriptMetrics.wordGap) {
                        line
                        action.frame(maxWidth: .infinity, alignment: .trailing)
                    }
                }
            } else {
                beside
            }
        }
        .frame(maxWidth: .infinity, minHeight: ComposerMetrics.slot)
        .padding(.horizontal, ComposerBar.edge)
        .padding(.top, BottomDock.edgePadding)
        .background { DockGround() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }

    private var line: some View {
        HStack(spacing: TranscriptMetrics.wordGap) { words }
            .transcriptType(TranscriptType.detail)
    }

    private var beside: some View {
        HStack(spacing: TranscriptMetrics.wordGap) {
            line
            Spacer(minLength: 0)
            action.fixedSize(horizontal: true, vertical: false)
        }
    }
}

/// A small glass button in the slot over the composer, pinned outside the
/// content: a glyph and a word on the kit's floating glass at the small size,
/// the prominent `primary` glass when it is the one thing to do; a 44 pt
/// touch around it.
struct StripButton: View {
    let title: String
    let icon: Icon
    var prominent = false
    let action: () -> Void

    init(_ title: String, icon: Icon, prominent: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.icon = icon
        self.prominent = prominent
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            // The glyph beside the word, 4 pt apart; the button reads its title.
            HStack(spacing: TranscriptMetrics.wordGap) {
                Glyph(icon, size: .small)
                    .accessibilityHidden(true)
                Text(title)
            }
        }
        // The small button carries its own 44 pt touch: no outset past it, so a tap
        // on the composer's top edge is the composer's.
        .tcButton(.floating(prominent ? .primary : .plain), size: .small)
    }
}
