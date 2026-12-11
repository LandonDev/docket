import SwiftUI
import TempCodeClient

/// Text that changes while the user looks at it, done the one way the doc
/// allows: digits roll with `numericText` on `Motion.numeric` in tabular
/// figures; a line that is replaced cross-fades and never changes height. A sibling writes `ElapsedText(since:)` and nothing jitters.
extension View {
    /// Counts, elapsed, costs: tabular digits that roll instead of jumping.
    /// `value` is what changes; the animation rides on it.
    func numeric(_ value: some Equatable) -> some View {
        monospacedDigit()
            .contentTransition(.numericText())
            .animation(Motion.numeric, value: value)
    }
}

/// A number that rolls when it changes, in the stamp step (or any step
/// passed in). "3/7", "12", "$0.42": the caller formats, this animates.
struct CountText: View {
    let text: String
    var step: TextStep = .stamp
    var weight: Font.Weight = .regular

    init(_ text: String, step: TextStep = .stamp, weight: Font.Weight = .regular) {
        self.text = text
        self.step = step
        self.weight = weight
    }

    init(_ value: Int, step: TextStep = .stamp, weight: Font.Weight = .regular) {
        self.init(value.formatted(), step: step, weight: weight)
    }

    var body: some View {
        Text(text)
            .textStep(step, weight: weight)
            .numeric(text)
    }
}

/// A running elapsed since `since` (epoch ms), ticking each second in the
/// stamp step. Only live rows use it; a settled row shows `AgoText`.
struct ElapsedText: View {
    let since: Int
    var step: TextStep = .stamp

    init(since: Int, step: TextStep = .stamp) {
        self.since = since
        self.step = step
    }

    var body: some View {
        Tick(every: 1) { tick in
            let text = TimeFormat.elapsed(since: since, now: tick)
            // Tabular digits and no roll: a numericText transition re-rasterises with a CPU blur on every
            // beat, about 140 ms a second of the main thread on a screen of clocks.
            Text(text)
                .textStep(step)
                .monospacedDigit()
        }
    }
}

/// How long ago `ms` (epoch) was, refreshed every 30 s: "now", "3m", "2h", "Oct 3".
struct AgoText: View {
    let ms: Int
    var step: TextStep = .stamp

    init(_ ms: Int, step: TextStep = .stamp) {
        self.ms = ms
        self.step = step
    }

    var body: some View {
        Tick(every: 30) { tick in
            Text(TimeFormat.ago(ms, now: tick))
                .textStep(step)
                .monospacedDigit()
        }
    }
}

/// A line that is replaced in place (the last activity, a flavour word, a
/// status): the new text cross-fades over the old on `Motion.crossFade`, and
/// the line keeps one height throughout. `nil` leaves the space empty, at
/// the same height. `tint` replaces the step's color (a failure summary in
/// destructive); the size and weight stay the step's. One `Text` whose
/// content cross-fades: no blur pass and no hidden sizer per row, since
/// `reservesSpace` holds the line's height empty or not.
struct SwapText: View {
    let text: String?
    var step: TextStep = .meta
    var weight: Font.Weight = .regular
    var tint: Color?

    init(_ text: String?, step: TextStep = .meta, weight: Font.Weight = .regular, tint: Color? = nil) {
        self.text = text
        self.step = step
        self.weight = weight
        self.tint = tint
    }

    var body: some View {
        Text(text ?? "")
            .textStep(step, weight: weight, tint: tint)
            .lineLimit(1, reservesSpace: true)
            .contentTransition(.opacity)
            .animation(Motion.crossFade, value: text)
    }
}

/// A view drawn again every `period` seconds, for clocks and ages: its
/// content gets the time of the last tick. Every `Tick` of one period reads
/// one shared `TickClock`, whose task sleeps to the next whole period on the
/// wall clock and writes one piece of state, so every ticker on screen steps
/// together in one update and a screen of ages wakes once, not once a row.
/// A `TimelineView` did this before, and while one was on screen SwiftUI's
/// display link updated the view graph every frame, with no body running:
/// about 90 ms of main-thread CPU a second under a working thread's slot.
/// A row scrolled in costs one body: it joins the clock on appear through a
/// plain `TickMembership` (no state write, no task of its own), and a clock
/// that slept takes the time afresh as it wakes. Not `ticking`, it draws the
/// time it last had and wakes nothing; the clock stops when no `Tick` reads it.
struct Tick<Content: View>: View {
    let period: Double
    var ticking = true
    @ViewBuilder let content: (Date) -> Content
    @State private var membership = TickMembership()

    init(every period: Double, ticking: Bool = true, @ViewBuilder content: @escaping (Date) -> Content) {
        self.period = period
        self.ticking = ticking
        self.content = content
    }

    var body: some View {
        let clock = TickClock.every(period)
        // Only a ticking view reads the clock, so only it is drawn again on a beat.
        let now = ticking ? membership.live(clock.now) : membership.frozen(clock.last)
        // The membership rides a view of its own: content that draws nothing yet (a
        // timer under its first second) never appears, and nothing on it would run.
        ZStack {
            content(now)
            Color.clear
                .frame(width: .zero, height: .zero)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
                .onAppear {
                    membership.shown = true
                    membership.want(ticking, clock)
                }
                .onDisappear {
                    membership.shown = false
                    membership.want(false, clock)
                }
                .onChange(of: ticking) { _, ticking in
                    membership.want(ticking && membership.shown, clock)
                }
        }
    }
}

/// One `Tick`'s place in its clock, kept as a plain reference so joining,
/// leaving and freezing never invalidate the view that holds it.
@MainActor final class TickMembership {
    var shown = false
    private var joined = false
    private var since = Date()
    private var stopped: Date?

    /// The time a ticking view draws: the later of its first draw and the clock's beat.
    func live(_ beat: Date) -> Date {
        stopped = nil
        since = max(since, beat)
        return since
    }

    /// The time a stopped view keeps: what it had when it stopped.
    func frozen(_ beat: Date) -> Date {
        if let stopped { return stopped }
        let time = max(since, beat)
        stopped = time
        return time
    }

    func want(_ ticking: Bool, _ clock: TickClock) {
        guard ticking != joined else { return }
        joined = ticking
        ticking ? clock.join() : clock.leave()
    }
}

/// The one beat every `Tick` of a period reads: a task sleeping to the next
/// whole period, alive while at least one `Tick` has joined.
@MainActor @Observable final class TickClock {
    private(set) var now = Date()
    /// `now`, read without observing it: what a stopped `Tick` freezes on.
    @ObservationIgnored private(set) var last = Date()
    let period: Double
    @ObservationIgnored private var joined = 0
    @ObservationIgnored private var beat: Task<Void, Never>?
    private static var clocks: [Double: TickClock] = [:]

    private init(period: Double) {
        self.period = period
    }

    static func every(_ period: Double) -> TickClock {
        if let clock = clocks[period] { return clock }
        let clock = TickClock(period: period)
        clocks[period] = clock
        return clock
    }

    func join() {
        joined += 1
        guard beat == nil else { return }
        // A clock that slept takes the time afresh, once, so a row joining it never shows an old beat.
        if Date().timeIntervalSince(now) >= period {
            let fresh = Date()
            last = fresh
            withTransaction(Transaction(animation: nil)) { now = fresh }
        }
        let period = period
        beat = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(TickRule.wait(now: Date().timeIntervalSince1970, period: period)))
                guard !Task.isCancelled, let self else { return }
                let fresh = Date()
                self.last = fresh
                self.now = fresh
            }
        }
    }

    func leave() {
        joined = max(joined - 1, 0)
        guard joined == 0 else { return }
        beat?.cancel()
        beat = nil
    }
}
