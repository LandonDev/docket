import SwiftUI
import UIKit
import TempCodeClient
import TempCodeContract

/// A turn's end row, one row from Send to the turn's close (the desktop's
/// TurnEnd.tsx over WorkingLine.tsx's `TurnLine`; the rules are the client
/// package's `TurnLineInput` and `TurnLineModel`). While the turn runs: one
/// 28 pt line at the prose edge, `WorkingMark` in the glyph slot and the
/// phase's words in `WorkingText`, morphing (`MorphText`) as the phase
/// changes, each phase held 300 ms. A card that waits on the person, or a
/// pause, folds it closed with its words kept; the resume opens it again. A
/// Stop morphs it to Stopped. Once the turn is over and every row of it has
/// finished revealing (`RevealDrain`), the mark leaves as an icon swap and
/// the words morph into "Worked for 2m 4s" ("Worked" until the time lands)
/// and slide to the prose edge. No clock time. The thread's last turn
/// carries the busy line under it while the thread watches. A settled turn
/// that is not the last (`SettledTurnLine`) mounts none of this: the
/// transcript's history is mostly these, prefetched as it scrolls.
struct TurnLineRow: View {
    let end: TurnEnd
    let client: EnvironmentClient
    let sessionId: String

    var body: some View {
        if end.open || end.last {
            LiveTurnLine(end: end, client: client, sessionId: sessionId)
        } else {
            SettledTurnLine(end: end, client: client, sessionId: sessionId)
        }
    }
}

/// A settled turn above the thread's last: its closing line as it mounts in
/// `LiveTurnLine` (one never live draws its closing words at once, and a
/// time still to land draws nothing), with Copy Answer when it has one. No
/// session read, no morph, no sheet, no clock, no tap.
private struct SettledTurnLine: View {
    let end: TurnEnd
    let client: EnvironmentClient
    let sessionId: String
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if end.stopped || end.durationMs != nil {
            let line = Text(end.stopped ? TurnEndWords.stopped : TurnEndWords.worked(ms: end.durationMs))
                .transcriptType(TranscriptType.line)
                .foregroundStyle(Ink.muted)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                .frame(maxWidth: .infinity, minHeight: TranscriptMetrics.line, alignment: .leading)
                .padding(.top, TranscriptMetrics.Gap.closing)
            if end.answer.isEmpty {
                line
            } else {
                line
                    .contentShape(Rectangle())
                    .contextMenu {
                        Button("Copy Answer", icon: .docOnDoc) { UIPasteboard.general.string = end.answer }
                        ForwardMenuItems(source: ForwardSource(thread: ThreadRef(environmentId: client.environment.id, sessionId: sessionId), seq: end.answerSeq,
                                                               text: end.answer, wrote: .thread, whole: true))
                    }
            }
        }
    }
}

/// The open turn's row, and the thread's last.
private struct LiveTurnLine: View {
    let end: TurnEnd
    let client: EnvironmentClient
    let sessionId: String
    @Environment(\.revealDrain) private var drain
    /// The rows stand as iOS photographed them: so does this line, which reads the thread's status live.
    @Environment(\.transcriptHeld) private var held
    @Environment(\.transcriptCwd) private var cwd
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The row's line model, outside observation: the body reads and moves it.
    @State private var box = TurnLineBox()
    /// Bumped when a hold ends or the drain is due another look.
    @State private var wake = 0
    /// The command the open turn waits on, whose output he opened.
    @State private var output: TaskOutputTarget?

    var body: some View {
        let _ = wake
        let meta = box.meta(client.session(sessionId), held: held)
        let now = Date().timeIntervalSinceReferenceDate
        let (look, due) = box.update(end: end, meta: meta, revealing: drain?.revealing(turn: end.userKey) ?? false, phase: phase(meta), at: now)
        // Slides only for a line that was live in this row; one that mounts settled stands still.
        let slide = box.everLive && !reduced ? Motion.settleSlide : nil
        VStack(alignment: .leading, spacing: 0) {
            if look.visible {
                line(look, busy: end.open ? meta?.busyWith : nil)
                    // While the turn waits on a command the host names (its line says so), a tap opens what it prints.
                    .onTapGesture {
                        if look.saying, let meta, let target = TaskOutputTarget.of(meta) { output = target }
                    }
                    // Held (a card, a pause) the line is folded out of sight: its mark and shimmer stand still.
                    .environment(\.workingStill, !look.open)
                    // Open, the line's minimum (it grows with a large text size); closed, folded to nothing.
                    .frame(minHeight: look.open ? TranscriptMetrics.line : 0, maxHeight: look.open ? nil : 0, alignment: .top)
                    .clipped()
                    .opacity(look.open ? 1 : 0)
                    // The 8 pt from the turn's last row is the row's own, folding with it.
                    .padding(.top, look.open ? TranscriptMetrics.Gap.closing : 0)
                    .animation(slide, value: look.saying)
            }
            if end.last, let meta {
                WatchingLine(meta: meta, client: client)
                // When the thread expects to be done, in the board's own words (ThreadFinishLine.swift).
                ThreadFinishLine(meta: meta, client: client)
            }
        }
        .animation(reduced ? Motion.fast : Motion.layout, value: look.open)
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(item: $output) { target in
            TaskOutputSheet(client: client, sessionId: target.sessionId, taskId: target.taskId, title: target.title)
        }
        .task(id: due) {
            guard let due else { return }
            try? await Task.sleep(for: .seconds(max(0, due - Date().timeIntervalSinceReferenceDate)))
            if !Task.isCancelled { wake &+= 1 }
        }
        .contextMenu {
            if !look.saying, !end.answer.isEmpty {
                Button("Copy Answer", icon: .docOnDoc) { UIPasteboard.general.string = end.answer }
                // The whole reply, as Copy takes it: its words go, with its last row.
                if !end.open {
                    ForwardMenuItems(source: ForwardSource(thread: ThreadRef(environmentId: client.environment.id, sessionId: sessionId), seq: end.answerSeq,
                                                           text: end.answer, wrote: .thread, whole: true))
                }
            }
        }
    }

    private func line(_ look: TurnLineModel.Look, busy: SessionMeta.BusyWith? = nil) -> some View {
        // The fact stands under the line, on its words' edge, at every size: a second fact goes under the first,
        // never after it.
        return VStack(alignment: .leading, spacing: 0) {
            ZStack(alignment: .leading) {
                if look.saying {
                    WorkingMark()
                        .frame(width: TranscriptMetrics.glyphSlot)
                        .iconSwapTransition()
                }
                // At an accessibility size the line wraps whole: the command's name is the part that matters.
                MorphText(key: look.key, value: LineWords(look: look), lines: typeSize.isAccessibilitySize ? nil : 1) { words in
                    words.view
                }
                .padding(.leading, look.saying ? TranscriptMetrics.glyphSlot + TranscriptMetrics.glyphGap : 0)
            }
            // While the turn waits on a command the host names: the one fact of whether it is alive, as its busy
            // line says it (`RunWords.lineFact`), amber only once it has gone quiet.
            if look.saying, let busy, busy.item != nil {
                Tick(every: MasterLayout.tick) { tick in
                    if let fact = RunWords.lineFact(busy, now: Int(tick.timeIntervalSince1970 * 1000), heard: client.status.transport == .open) {
                        Text(fact.text)
                            .transcriptType(TranscriptType.line)
                            .foregroundStyle(fact.warn ? Tint.warningText : Ink.muted)
                            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                            .padding(.leading, TranscriptMetrics.glyphSlot + TranscriptMetrics.glyphGap)
                            .accessibilityIdentifier("working-line-fact")
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: TranscriptMetrics.line, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(look.saying ? (look.phase.spoken ?? (look.words.isEmpty ? "Working" : look.words)) : look.words)
        .accessibilityAddTraits(look.saying ? .updatesFrequently : [])
    }

    /// What the line says while the turn runs: the host's words for a wait
    /// before the turn's own content, the turn's open wait on agents by
    /// title (`WaitSteps.waitOn`, read from the turn, drawn like a call),
    /// else what the turn's rows say (`LinePhase.of`). The session's meta
    /// changes far more often than the turn (every push for the thread runs
    /// this body), so the phase is kept by the turn's stamp and the words it
    /// was made of (`LinePhaseMemo`): a push that changed neither reads it back.
    private func phase(_ meta: SessionMeta?) -> LinePhase {
        guard end.open else { return .thinking }
        let waitOn = WaitSteps.waitOn(end.turn) { client.session($0)?.title }
        return box.phase(end, statusDetail: meta?.statusDetail, activity: meta?.activity, waitOn: waitOn, cwd: cwd)
    }
}

/// The row's `TurnLineTracker`, plain storage the body moves.
@MainActor
final class TurnLineBox {
    private var tracker = TurnLineTracker()
    private var lastKey: String?
    private var memo = LinePhaseMemo()

    var everLive: Bool { tracker.everLive }
    private var drawnMeta: SessionMeta?

    /// The thread's status now, or as it was last drawn while the rows are held.
    func meta(_ live: SessionMeta?, held: Bool) -> SessionMeta? {
        if !held || drawnMeta == nil { drawnMeta = live }
        return drawnMeta
    }

    func phase(_ end: TurnEnd, statusDetail: String?, activity: String?, waitOn: String?, cwd: String?) -> LinePhase {
        memo.phase(end, statusDetail: statusDetail, activity: activity, waitOn: waitOn, cwd: cwd)
    }

    func update(end: TurnEnd, meta: SessionMeta?, revealing: Bool, phase: LinePhase, at now: Double) -> (TurnLineModel.Look, Double?) {
        let paused = [.paused, .stopped, .queued].contains(meta?.status)
        let (look, due) = tracker.update(end, paused: paused, revealing: revealing, phase: phase, at: now)
        #if DEBUG
        if let lastKey, lastKey != look.key {
            LayoutProbe.count("turnLine.morph")
            if look.key == TurnLineModel.closedKey { LayoutProbe.count("turnLine.closed") }
        }
        if end.last { LayoutProbe.note("turnLine", look.visible ? (look.open ? (look.saying ? "working" : "closed") : "folded") : "none") }
        #endif
        lastKey = look.key
        return (look, due)
    }
}

/// The words a line shows, as `MorphText` takes them.
private struct LineWords: Equatable {
    var words: String
    var verb: String?
    var object: String?
    var saying: Bool

    init(look: TurnLineModel.Look) {
        words = look.words
        saying = look.saying
        if look.saying, let verb = look.phase.verb, let object = look.phase.object, look.words == "\(verb) \(object)" {
            self.verb = verb
            self.object = object
        }
    }

    @ViewBuilder var view: some View {
        if saying {
            WorkingText(words: words, verb: verb, object: object)
        } else {
            Text(words)
                .transcriptType(TranscriptType.line)
                .foregroundStyle(Ink.muted)
        }
    }
}

/// The working line's mark, the desktop's `WorkingMark`: three 3 pt dots
/// in a 14 pt box that gather into one and part again every 1.6 s, the
/// right one running behind the left, each moved by offset and scale alone.
/// Core Animation moves them (`MarkLoopView`): the render server draws each
/// frame, and no body or closure runs for one. Still, the three dots at
/// rest, under reduced motion, while the scene is not active and while its
/// line is folded (`workingStill`).
struct WorkingMark: View {
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.workingStill) private var still

    var body: some View {
        Group {
            if reduced || still || scenePhase != .active {
                ZStack {
                    dot.offset(x: Motion.markDots[0].restX)
                    dot
                    dot.offset(x: Motion.markDots[2].restX)
                }
            } else {
                MarkLoop()
            }
        }
        .frame(width: TranscriptMetrics.glyphSlot, height: TranscriptMetrics.glyphSlot)
        .accessibilityHidden(true)
    }

    private var dot: some View {
        Circle()
            .fill(.primary)
            .frame(width: Motion.markDot, height: Motion.markDot)
    }
}

private struct MarkLoop: UIViewRepresentable {
    func makeUIView(context: Context) -> MarkLoopView { MarkLoopView() }
    func updateUIView(_ view: MarkLoopView, context: Context) {}
}

/// The mark's dots as layers, each on its two loops (`Motion.MarkDot`).
/// A layer drops its animations when it leaves its window, so they are
/// added each time the view joins one.
private final class MarkLoopView: UIView {
    private let dots = Motion.markDots.map { _ in UIView() }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        for (dot, loop) in zip(dots, Motion.markDots) {
            dot.backgroundColor = UIColor(token: TokenValues.foreground)
            dot.bounds.size = CGSize(width: Motion.markDot, height: Motion.markDot)
            dot.layer.cornerRadius = Motion.markDot / 2
            // At rest whenever nothing animates it.
            dot.transform = CGAffineTransform(translationX: loop.restX, y: 0)
            addSubview(dot)
        }
    }

    required init?(coder: NSCoder) { return nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        for dot in dots { dot.center = CGPoint(x: bounds.midX, y: bounds.midY) }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil else { return }
        for (dot, loop) in zip(dots, Motion.markDots) {
            dot.layer.add(Motion.repeating(loop.x, keyPath: "transform.translation.x"), forKey: "x")
            dot.layer.add(Motion.repeating(loop.scale, keyPath: "transform.scale"), forKey: "scale")
        }
    }
}

/// The one "words being produced" text, the desktop's `WorkingText`: the
/// words muted (a call's object in the primary step), and over them the
/// primary step seen through a band that crosses every 3 s, the band moved
/// by its offset alone. The band is a layer Core Animation moves
/// (`ShimmerBandView`), cut to the words' shape, so the render server draws
/// each frame and no body or closure runs for one. Still muted words under
/// reduced motion, while the scene is not active and while its line is
/// folded (`workingStill`).
struct WorkingText: View {
    let words: String
    var verb: String?
    var object: String?
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.workingStill) private var still
    @Environment(\.measuring) private var measuring

    var body: some View {
        base
            .transcriptType(TranscriptType.line)
            .overlay {
                if !reduced, !measuring, !still, scenePhase == .active, !words.isEmpty {
                    ShimmerBand()
                        .mask {
                            Text(words)
                                .transcriptType(TranscriptType.line)
                        }
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
    }

    private var base: Text {
        if let verb, let object {
            return Text("\(Text(verb).foregroundStyle(Ink.muted)) \(Text(object).foregroundStyle(.primary))")
        }
        return Text(words).foregroundStyle(Ink.muted)
    }
}

private struct ShimmerBand: UIViewRepresentable {
    func makeUIView(context: Context) -> ShimmerBandView { ShimmerBandView() }
    func updateUIView(_ view: ShimmerBandView, context: Context) {}
}

/// The shimmer's band: the label color through a soft-edged window as wide
/// as the words, resting off their leading edge and crossing on
/// `MotionValues.shimmerLoop`. The loop is in points, so it is made again
/// when the width changes, and added again when the view joins a window.
private final class ShimmerBandView: UIView {
    private let band = CAGradientLayer()
    private var width: CGFloat = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        clipsToBounds = true
        band.startPoint = CGPoint(x: 0, y: 0.5)
        band.endPoint = CGPoint(x: 1, y: 0.5)
        band.locations = [0, 0.4, 0.6, 1]
        layer.addSublayer(band)
        tint()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) { (view: ShimmerBandView, _: UITraitCollection) in
            view.tint()
        }
    }

    required init?(coder: NSCoder) { return nil }

    private func tint() {
        let ink = UIColor(token: TokenValues.foreground).resolvedColor(with: traitCollection)
        let clear = ink.withAlphaComponent(0).cgColor
        band.colors = [clear, ink.cgColor, ink.cgColor, clear]
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width != width || band.bounds.height != bounds.height else { return }
        width = bounds.width
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        band.bounds = bounds
        band.position = CGPoint(x: bounds.midX, y: bounds.midY)
        // Off the words whenever nothing animates it.
        band.transform = CATransform3DMakeTranslation(-width, 0, 0)
        CATransaction.commit()
        sweep()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        sweep()
    }

    private func sweep() {
        band.removeAnimation(forKey: "sweep")
        guard window != nil, width > 0 else { return }
        band.add(Motion.repeating(MotionValues.shimmerLoop.scaled(by: width), keyPath: "transform.translation.x"), forKey: "sweep")
    }
}

/// The thread still busy, under its last closing line (the desktop's
/// `WatchingLine` in a kept fold): the ring, then what it runs or waits on as
/// one line (`WatchWords.busyLine`: the host's `busyWith.line`), its lead in
/// medium ("Running" then "the commit-tier gate"; a line with no lead of ours
/// said whole), a comma and how long (seconds for the first minute, whole
/// minutes after, `RunWords.lineAge`), and under the line on its words' edge
/// one fact of whether it is alive (`RunWords.lineFact`), amber only when it
/// has gone quiet; the lead itself is amber when its command never started. A tap opens the agents list when it waits
/// on subagents, and what a command of its own prints when the line names one
/// (`TaskOutputSheet`). Once shown it stays mounted, folding closed when the wait
/// ends; folded, its clock stops (`Tick`).
private struct WatchingLine: View {
    let meta: SessionMeta
    let client: EnvironmentClient
    @Environment(\.openAgents) private var openAgents
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var opened = false
    /// The command whose output he opened.
    @State private var output: TaskOutputTarget?

    var body: some View {
        let watching = WatchWords.isWatching(meta)
        Group {
            if opened || watching {
                content(ticking: watching)
                    .frame(minHeight: watching ? TranscriptMetrics.line : 0, maxHeight: watching ? nil : 0, alignment: .top)
                    .clipped()
                    .opacity(watching ? 1 : 0)
                    .padding(.top, watching ? TranscriptMetrics.Gap.line : 0)
            }
        }
        .animation(reduced ? Motion.fast : Motion.layout, value: watching)
        .onChange(of: watching, initial: true) { _, now in if now { opened = true } }
        .sheet(item: $output) { target in
            TaskOutputSheet(client: client, sessionId: target.sessionId, taskId: target.taskId, title: target.title)
        }
    }

    @ViewBuilder private func content(ticking: Bool) -> some View {
        let agents = meta.background?.agents ?? []
        // A line that names a command of the thread's own opens what it prints; a line about agents, the agents.
        if let target = TaskOutputTarget.of(meta) {
            Button { output = target } label: { words(ticking: ticking) }
                .buttonStyle(.pressable)
                .accessibilityHint("Opens its output")
                .accessibilityIdentifier("busy-line-output")
        } else if let openAgents, !agents.isEmpty {
            Button(action: openAgents) { words(ticking: ticking) }
                .buttonStyle(.pressable)
                .accessibilityHint("Opens the agents")
        } else {
            words(ticking: ticking)
        }
    }

    private func words(ticking: Bool) -> some View {
        let busy = WatchWords.busyLine(meta) { client.session($0)?.title }
        let split = RunWords.lead(of: busy.line)
        let neverStarted = ticking && busy.busy?.notStarted == true
        return Tick(every: 1, ticking: ticking) { tick in
            let nowMs = Int(tick.timeIntervalSince1970 * 1_000)
            let aged = ticking && busy.since != nil
            let age = busy.since.map { RunWords.lineAge(ms: max(0, nowMs - $0)) }
            let fact = aged ? RunWords.lineFact(busy.busy, now: nowMs, heard: client.status.transport == .open) : nil
            let comma = aged ? "," : ""
            VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                Circle()
                    .strokeBorder(.secondary, lineWidth: 1.5)
                    .frame(width: TranscriptMetrics.glyphSlot - TranscriptMetrics.wordGap, height: TranscriptMetrics.glyphSlot - TranscriptMetrics.wordGap)
                    .frame(width: TranscriptMetrics.glyphSlot)
                    .padding(.trailing, TranscriptMetrics.glyphGap)
                    .accessibilityHidden(true)
                Group {
                    if let lead = split.lead {
                        let rest = split.about.isEmpty ? "" : " \(split.about)"
                        Text("\(Text(lead).fontWeight(.medium).foregroundStyle(neverStarted ? AnyShapeStyle(Tint.warningText) : AnyShapeStyle(Ink.muted)))\(Text(rest + comma))")
                    } else {
                        Text(split.about + comma)
                    }
                }
                .foregroundStyle(Ink.muted)
                .lineLimit(1)
                if aged, let age {
                    // The line and the age are two facts of one style, a comma between.
                    // Tabular digits, no rolling: a roll each second redraws the line through a blur.
                    Text(age)
                        .foregroundStyle(Ink.muted)
                        .monospacedDigit()
                        .padding(.leading, TranscriptMetrics.wordGap)
                        .layoutPriority(1)
                }
                Spacer(minLength: 0)
            }
            // Whether it is alive stands under the line on its words' edge, amber only when quiet.
            if let fact {
                Text(fact.text)
                    .foregroundStyle(fact.warn ? Tint.warningText : Ink.muted)
                    .lineLimit(1)
                    .padding(.leading, TranscriptMetrics.glyphSlot + TranscriptMetrics.glyphGap)
                    .accessibilityIdentifier("busy-line-fact")
            }
            }
            .transcriptType(TranscriptType.line)
            .frame(minHeight: TranscriptMetrics.line)
            .contentShape(Rectangle())
            // The line alone, then its fact, as the desktop's status reads: never the state's word before it.
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(fact.map { "\(busy.line), \($0.text)" } ?? busy.line)
        }
    }
}

extension EnvironmentValues {
    /// Opens the thread's agents list (the thread screen's), for the busy line.
    @Entry var openAgents: (() -> Void)? = nil
    /// The working line is folded (held): its mark and its shimmer stand still.
    @Entry var workingStill: Bool = false
}
