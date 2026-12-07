import ActivityKit
import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit
import WidgetKit

/// The Live Activity's presentation, shared by the extension (the lock
/// screen and the Dynamic Island) and the app (the DEBUG gallery that
/// screenshots every state). The desktop's running row, in the design doc's
/// tokens: the type glyph tinted, the title, the elapsed time in tabular
/// digits, the desktop's status mark with the task (or the word, once the
/// thread is no longer working), and a thin tally bar with `3/7` when the
/// thread has a list. Color only where it means something. The lock screen
/// keeps the system's material and its hierarchical inks; the island is
/// always black and takes the dark tokens (`ActivityPlace`). Every glyph is
/// a template asset of the extension's own catalog at an explicit size: an
/// image larger than its presentation can stop the activity starting.
///
/// No `.animation` modifier anywhere here: WidgetKit drives a Live
/// Activity's updates with its own transition and ignores view-level
/// animation; the only motion asked for is `contentTransition` on the text
/// that changes. Reduced motion needs nothing: WidgetKit honors it.

// MARK: - the lock screen card

struct ThreadActivityCard: View {
    let attributes: ThreadActivityAttributes
    let state: ThreadActivityAttributes.ContentState
    /// The glyph's frame plus the 8 pt gap, scaled as the glyph is: the lines under the title start at the title's edge.
    @ScaledMetric(relativeTo: .subheadline) private var indent = ActivityMetrics.indent

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ActivityTitleRow(attributes: attributes, state: state)
            ActivityStatusLine(state: state)
                .padding(.leading, indent)
            if state.hasTasks {
                ActivityTally(type: attributes.threadType, state: state)
                    .padding(.leading, indent)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .activityBackgroundTint(nil)
        .activitySystemActionForegroundColor(attributes.threadType.tint)
    }
}

enum ActivityMetrics {
    /// The glyph's frame (Layout.glyphWidth, 20 pt) plus the 8 pt gap, at the default text size; the card scales it with the glyph.
    static let indent: CGFloat = Layout.glyphWidth + 8
    static let barHeight: CGFloat = 3
    /// The status line's fixed height: its text changes, its height never does.
    static let lineHeight: CGFloat = 18
    /// The compact trailing clock's room: `1:02:33` fits, shrinking a little before it would clip.
    static let compactClockWidth: CGFloat = 60
    /// The status mark's frame, the desktop's 14 pt column.
    static let markWidth: CGFloat = Layout.markWidth
    /// A glyph in the island's compact and minimal regions: the row glyph's 16 pt, fixed, since those
    /// regions do not grow with the text and an image past their size can stop the activity starting.
    static let islandGlyph: CGFloat = GlyphMetrics.row
    /// A group card's rows: three fit the lock screen's 160 pt; past three, two and "and N more".
    static let cardRows = 3
    /// The expanded island's rows.
    static let islandRows = 3
}

/// Glyph, title and the clock, on one baseline.
struct ActivityTitleRow: View {
    let attributes: ThreadActivityAttributes
    let state: ThreadActivityAttributes.ContentState
    @Environment(\.activityPlace) private var place

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            ActivityTypeGlyph(type: attributes.threadType)
            Text(state.title ?? attributes.title)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
            Spacer(minLength: 8)
            ActivityElapsedText(state: state)
                .font(.footnote)
                .foregroundStyle(place.secondary)
        }
    }
}

/// The status mark and one line beside it. Working: the task alone (the
/// spinner already says working, and the desktop row never spells it).
/// Paused and waiting: the word in the mark's ink, then the task or the
/// reason. Finished, failed and stopped: the word alone. One line, never taller.
struct ActivityStatusLine: View {
    let state: ThreadActivityAttributes.ContentState
    @Environment(\.activityPlace) private var place

    var body: some View {
        HStack(spacing: 6) {
            PhaseMark(phase: state.phase)
            if state.phase != .working {
                Text(state.phase.word)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(place.ink(state.phase))
                    .lineLimit(1)
                    .contentTransition(.opacity)
            }
            if let line = state.line {
                Text(line)
                    .font(.footnote)
                    .foregroundStyle(place.secondary)
                    .lineLimit(1)
                    .truncationMode(.tail)
                    .contentTransition(.opacity)
            }
            Spacer(minLength: 0)
        }
        .frame(minHeight: ActivityMetrics.lineHeight)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ThreadActivityText.statusLabel(phase: state.phase, task: state.task, reason: state.reason))
    }
}

/// The thin bar and the count, when the thread has a list (or a master its batch).
struct ActivityTally: View {
    let type: ThreadType
    let state: ThreadActivityAttributes.ContentState
    @Environment(\.activityPlace) private var place

    var body: some View {
        HStack(spacing: 8) {
            TallyBar(fraction: state.fraction, fill: place.tally(state.phase, type: type), track: place.track)
            Text(state.tally ?? "")
                .font(.caption2)
                .monospacedDigit()
                .foregroundStyle(state.phase == .finished && state.allDone ? AnyShapeStyle(place.success) : place.secondary)
                .contentTransition(.numericText())
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(state.tallyLabel)
    }
}

struct TallyBar: View {
    let fraction: Double
    let fill: AnyShapeStyle
    let track: AnyShapeStyle

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(track)
                Capsule()
                    .fill(fill)
                    .frame(width: max(ActivityMetrics.barHeight, geometry.size.width * fraction))
            }
        }
        .frame(height: ActivityMetrics.barHeight)
    }
}

/// The desktop's status table (Design/StatusDot.swift) in the activity:
/// the system's spinner in the primary ink while working; needs you in
/// warning; failed in destructive; paused and stopped quiet in the secondary
/// ink; done the check in success, since a settled activity still shows how
/// it ended. Each a template asset in a 14 pt frame.
struct PhaseMark: View {
    let phase: ThreadActivityAttributes.Phase
    @Environment(\.activityPlace) private var place

    var body: some View {
        ZStack {
            if let icon = phase.icon {
                Image(icon: icon)
                    .resizable()
                    .scaledToFit()
                    .foregroundStyle(place.ink(phase))
            } else {
                ProgressView()
                    .controlSize(.mini)
                    .tint(place.primary)
            }
        }
        .frame(width: ActivityMetrics.markWidth, height: ActivityMetrics.markWidth)
    }
}

/// A thread's type glyph in its type's tint, in the 20 pt glyph column,
/// scaling with the title beside it (the app's `TypeGlyph`, in the place's tint).
struct ActivityTypeGlyph: View {
    let type: ThreadType
    @Environment(\.activityPlace) private var place
    @ScaledMetric(relativeTo: .subheadline) private var width = Layout.glyphWidth

    var body: some View {
        Glyph(type.icon)
            .foregroundStyle(place.tint(type))
            .frame(width: width)
            .accessibilityLabel(type.label)
    }
}

/// A glyph at a fixed size, for the island's compact and minimal regions.
struct ActivityGlyph: View {
    let icon: Icon
    var side: CGFloat = ActivityMetrics.islandGlyph

    var body: some View {
        Image(icon: icon)
            .resizable()
            .scaledToFit()
            .frame(width: side, height: side)
    }
}

/// The elapsed time, ticking on the device from `since`. A working thread's
/// clock runs; a paused or settled one is frozen at the state's time, so the
/// final state reads as it was (a waiting end shows the work time, not the
/// time spent waiting: that count belongs to the app's Needs-you row).
struct ActivityElapsedText: View {
    let state: ThreadActivityAttributes.ContentState

    var body: some View {
        let since = Date(timeIntervalSince1970: Double(state.since) / 1000)
        let frozen = Date(timeIntervalSince1970: Double(state.ts) / 1000)
        Text(timerInterval: since...Date.distantFuture, pauseTime: state.phase == .working ? nil : max(since, frozen), countsDown: false, showsHours: true)
            .monospacedDigit()
    }
}

// MARK: - the Dynamic Island's slots

/// Compact leading: the type glyph while the thread is at work or held; once
/// it settled, the mark of its final state.
struct ActivityCompactLeading: View {
    let type: ThreadType
    let state: ThreadActivityAttributes.ContentState
    @Environment(\.activityPlace) private var place

    var body: some View {
        if state.phase.isSettled {
            PhaseMark(phase: state.phase)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(state.phase.word)
        } else {
            ActivityGlyph(icon: type.icon)
                .foregroundStyle(place.tint(type))
                .accessibilityLabel(type.label)
        }
    }
}

/// Compact trailing: the tally when the thread has a list, else the clock,
/// bounded so an hour-long thread's `1:02:33` shrinks instead of clipping;
/// the phase inks it once the thread stops working.
struct ActivityCompactTrailing: View {
    let type: ThreadType
    let state: ThreadActivityAttributes.ContentState
    @Environment(\.activityPlace) private var place

    var body: some View {
        Group {
            if let tally = state.tally {
                Text(tally)
                    .contentTransition(.numericText())
            } else {
                ActivityElapsedText(state: state)
                    .frame(maxWidth: ActivityMetrics.compactClockWidth)
                    .minimumScaleFactor(0.8)
            }
        }
        .font(.caption2.weight(.medium))
        .monospacedDigit()
        .foregroundStyle(place.ink(state.phase))
        .lineLimit(1)
    }
}

/// Minimal: the type glyph in its tint while the thread works, else the mark
/// of its state.
struct ActivityMinimal: View {
    let type: ThreadType
    let state: ThreadActivityAttributes.ContentState
    @Environment(\.activityPlace) private var place

    var body: some View {
        Group {
            if state.phase == .working {
                ActivityGlyph(icon: type.icon)
                    .foregroundStyle(place.tint(type))
            } else {
                PhaseMark(phase: state.phase)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(state.phase.word)
    }
}

/// Expanded bottom: the status line and the tally, as on the card.
struct ActivityExpandedBottom: View {
    let type: ThreadType
    let state: ThreadActivityAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ActivityStatusLine(state: state)
            if state.hasTasks { ActivityTally(type: type, state: state) }
        }
        .padding(.horizontal, 4)
        .padding(.bottom, 2)
    }
}

// MARK: - several threads

/// The lock screen for any state: one thread's card, or the group card once
/// two or more threads share the activity. One thread links to itself and
/// its row; the group card links to Home and each row to its thread.
struct ThreadActivityLockScreen: View {
    let attributes: ThreadActivityAttributes
    let state: ThreadActivityAttributes.ContentState

    var body: some View {
        if state.isGroup {
            ThreadActivityGroupCard(attributes: attributes, state: state)
                .widgetURL(ThreadActivityAttributes.homeURL)
        } else {
            let single = attributes.single(state)
            ThreadActivityCard(attributes: single.attributes, state: single.state)
                .widgetURL(single.attributes.url(seq: single.state.seq))
        }
    }
}

/// Several threads: a row per thread in the card's own two lines (glyph,
/// title and clock; the status mark with the task or the reason under the
/// title), needs-you first. Three rows fit the lock screen's height; past
/// three, two rows and "and N more", so the card never grows past it.
struct ThreadActivityGroupCard: View {
    let attributes: ThreadActivityAttributes
    let state: ThreadActivityAttributes.ContentState
    @Environment(\.activityPlace) private var place
    @ScaledMetric(relativeTo: .subheadline) private var indent = ActivityMetrics.indent

    var body: some View {
        let rows = state.threads ?? []
        let total = rows.count + (state.more ?? 0)
        let shown = Array(rows.prefix(total > ActivityMetrics.cardRows ? ActivityMetrics.cardRows - 1 : ActivityMetrics.cardRows))
        VStack(alignment: .leading, spacing: 8) {
            ForEach(shown) { row in
                if let url = attributes.url(sessionId: row.id) {
                    Link(destination: url) { ActivityGroupCardRow(row: row, state: state.state(of: row), indent: indent) }
                } else {
                    ActivityGroupCardRow(row: row, state: state.state(of: row), indent: indent)
                }
            }
            if total > shown.count {
                Text(ThreadActivityText.more(total - shown.count))
                    .font(.caption)
                    .foregroundStyle(place.secondary)
                    .padding(.leading, indent)
                    .contentTransition(.numericText())
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .activityBackgroundTint(nil)
        .activitySystemActionForegroundColor(state.groupTint(place))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(ThreadActivityText.groupLabel(state.counts, total: total, host: attributes.host))
    }
}

/// One thread on the group card: the single card's first two rows, one step smaller in the title.
struct ActivityGroupCardRow: View {
    let row: ThreadActivityRow
    let state: ThreadActivityAttributes.ContentState
    let indent: CGFloat
    @Environment(\.activityPlace) private var place

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                ActivityTypeGlyph(type: row.threadType)
                Text(row.title ?? "")
                    .font(.footnote.weight(.semibold))
                    .lineLimit(1)
                Spacer(minLength: 8)
                ActivityElapsedText(state: state)
                    .font(.caption2)
                    .foregroundStyle(place.secondary)
            }
            ActivityStatusLine(state: state)
                .padding(.leading, indent)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Compact leading for a group: what is at work and how many. The spinner
/// and the count of working threads; with none working, the pause mark and
/// the held count; once nothing runs, the mark of the final state.
struct ActivityGroupLeading: View {
    let state: ThreadActivityAttributes.ContentState

    var body: some View {
        let counts = state.counts
        HStack(spacing: 4) {
            if counts.working > 0 {
                PhaseMark(phase: .working)
                Text("\(counts.working)")
            } else if counts.paused > 0 {
                PhaseMark(phase: .paused)
                Text("\(counts.paused)")
            } else {
                PhaseMark(phase: state.phase)
            }
        }
        .font(.caption2.weight(.semibold))
        .monospacedDigit()
        .contentTransition(.numericText())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ThreadActivityText.groupLabel(counts, total: (state.threads?.count ?? 0) + (state.more ?? 0)))
    }
}

/// Compact trailing for a group: how many threads need the person, the
/// needs-you mark and the count in warning, whenever one does; otherwise the
/// longest-running thread's clock.
struct ActivityGroupTrailing: View {
    let state: ThreadActivityAttributes.ContentState
    @Environment(\.activityPlace) private var place

    var body: some View {
        let waiting = state.counts.waiting
        Group {
            if waiting > 0 {
                HStack(spacing: 3) {
                    ActivityGlyph(icon: .tcStatusNeedsYou, side: ActivityMetrics.markWidth)
                    Text("\(waiting)")
                        .contentTransition(.numericText())
                }
                .foregroundStyle(place.warning)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(waiting) \(waiting == 1 ? "needs" : "need") you")
            } else {
                ActivityElapsedText(state: state.longestRunning)
                    .frame(maxWidth: ActivityMetrics.compactClockWidth)
                    .minimumScaleFactor(0.8)
                    .foregroundStyle(place.ink(state.phase))
            }
        }
        .font(.caption2.weight(.medium))
        .monospacedDigit()
        .lineLimit(1)
    }
}

/// Minimal for a group: the needs-you mark while anyone needs the person,
/// else the count of threads at work in the lead thread's tint (quiet when
/// all of them are held); once nothing runs, the final state's mark.
struct ActivityGroupMinimal: View {
    let state: ThreadActivityAttributes.ContentState
    @Environment(\.activityPlace) private var place

    var body: some View {
        let counts = state.counts
        Group {
            if counts.waiting > 0 {
                ActivityGlyph(icon: .tcStatusNeedsYou)
                    .foregroundStyle(place.warning)
            } else if state.phase.isLive {
                Text("\(counts.working + counts.paused)")
                    .font(.caption.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(counts.working > 0 ? AnyShapeStyle(place.tint(state.leadType)) : place.secondary)
                    .contentTransition(.numericText())
            } else {
                PhaseMark(phase: state.phase)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ThreadActivityText.groupLabel(counts, total: (state.threads?.count ?? 0) + (state.more ?? 0)))
    }
}

/// Expanded leading for a group: how many threads the card covers, beside the camera.
struct ActivityGroupHeadline: View {
    let state: ThreadActivityAttributes.ContentState
    var host: String? = nil

    var body: some View {
        let total = (state.threads?.count ?? 0) + (state.more ?? 0)
        Text(ThreadActivityText.groupHeadline(total: total, host: host))
            .font(.subheadline.weight(.semibold))
            .monospacedDigit()
            .lineLimit(1)
            .contentTransition(.numericText())
            .accessibilityLabel(ThreadActivityText.groupLabel(state.counts, total: total, host: host))
    }
}

/// Expanded bottom for a group: one line per thread (the status mark, the
/// title, then what it is doing, what it needs, or how it ended), three at
/// most, "and N more" under them. Each row opens its thread.
struct ActivityGroupExpandedBottom: View {
    let attributes: ThreadActivityAttributes
    let state: ThreadActivityAttributes.ContentState
    @Environment(\.activityPlace) private var place

    var body: some View {
        let rows = state.threads ?? []
        let total = rows.count + (state.more ?? 0)
        let shown = Array(rows.prefix(ActivityMetrics.islandRows))
        VStack(alignment: .leading, spacing: 6) {
            ForEach(shown) { row in
                if let url = attributes.url(sessionId: row.id) {
                    Link(destination: url) { ActivityGroupIslandRow(row: row) }
                } else {
                    ActivityGroupIslandRow(row: row)
                }
            }
            if total > shown.count {
                Text(ThreadActivityText.more(total - shown.count))
                    .font(.caption2)
                    .foregroundStyle(place.secondary)
                    .padding(.leading, ActivityMetrics.markWidth + 6)
            }
        }
        .padding(.horizontal, 4)
        .padding(.bottom, 2)
    }
}

struct ActivityGroupIslandRow: View {
    let row: ThreadActivityRow
    @Environment(\.activityPlace) private var place

    var body: some View {
        HStack(spacing: 6) {
            PhaseMark(phase: row.phase)
            Text(row.title ?? "")
                .font(.footnote.weight(.semibold))
                .lineLimit(1)
                .layoutPriority(1)
            Spacer(minLength: 8)
            if let detail = ThreadActivityText.rowDetail(phase: row.phase, task: row.task, reason: row.reason) {
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(place.ink(row.phase))
                    .lineLimit(1)
                    .truncationMode(.tail)
                    .contentTransition(.opacity)
            }
        }
        .frame(minHeight: ActivityMetrics.lineHeight)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(row.title ?? ""), \(ThreadActivityText.statusLabel(phase: row.phase, task: row.task, reason: row.reason))")
    }
}

extension ThreadActivityRow {
    var threadType: ThreadType { type.map(ThreadType.init(rawValue:)) ?? .chat }
}

extension ThreadActivityAttributes.ContentState {
    /// The type of the thread the group's marks take their tint from: the first working one, else the first row.
    var leadType: ThreadType {
        let rows = threads ?? []
        return (rows.first(where: { $0.phase == .working }) ?? rows.first)?.threadType ?? .chat
    }

    /// The keyline and the system action color: warning while anyone waits, else the lead thread's type, in the place's inks.
    func groupTint(_ place: ActivityPlace) -> Color { counts.waiting > 0 ? place.warning : place.tint(leadType) }

    /// The longest-running thread's clock as a state ActivityElapsedText reads.
    var longestRunning: Self {
        var clock = self
        clock.since = longestSince
        return clock
    }
}

// MARK: - marks and inks

extension ThreadActivityAttributes.Phase {
    /// The desktop's drawing for the phase's mark; nil while working, which is the spinner.
    var icon: Icon? {
        switch self {
        case .working: nil
        case .paused: .pause
        case .waiting: .tcStatusNeedsYou
        case .finished: .checkmarkCircle
        case .failed: .exclamationmarkCircle
        case .stopped: .square
        }
    }
}

/// Where a view of the activity draws. The lock screen keeps the system's
/// material and its hierarchical inks, which the system dims for Always-On;
/// the island is always on black, so it takes the dark tokens in either theme.
/// The island's regions set it with `islandLook()`.
enum ActivityPlace: Sendable {
    case lockScreen
    case island

    /// Text that matters, and the working spinner.
    var primary: AnyShapeStyle { self == .island ? AnyShapeStyle(IslandInk.foreground) : AnyShapeStyle(.primary) }
    /// Text that supports it, the clock, and the quiet marks.
    var secondary: AnyShapeStyle { self == .island ? AnyShapeStyle(IslandInk.muted) : AnyShapeStyle(.secondary) }
    /// The tally's track.
    var track: AnyShapeStyle { self == .island ? AnyShapeStyle(IslandInk.track) : AnyShapeStyle(.quaternary) }
    var warning: Color { self == .island ? IslandInk.warning : Tint.warning }
    var destructive: Color { self == .island ? IslandInk.destructive : Tint.destructive }
    var success: Color { self == .island ? IslandInk.success : Tint.success }

    /// A thread type's tint.
    func tint(_ type: ThreadType) -> Color { self == .island ? IslandInk.tint(type) : type.tint }

    /// A phase's mark and word: needs you in warning, failed in destructive,
    /// done in success; working, paused and stopped quiet in the secondary ink.
    func ink(_ phase: ThreadActivityAttributes.Phase) -> AnyShapeStyle {
        switch phase {
        case .working, .paused, .stopped: secondary
        case .waiting: AnyShapeStyle(warning)
        case .finished: AnyShapeStyle(success)
        case .failed: AnyShapeStyle(destructive)
        }
    }

    /// The tally bar's fill: the type's tint while the thread is live and not held, the phase's ink otherwise.
    func tally(_ phase: ThreadActivityAttributes.Phase, type: ThreadType) -> AnyShapeStyle {
        switch phase {
        case .working, .waiting: AnyShapeStyle(tint(type))
        case .paused, .finished, .failed, .stopped: ink(phase)
        }
    }
}

extension EnvironmentValues {
    @Entry var activityPlace: ActivityPlace = .lockScreen
}

extension View {
    /// An island region's content: the island's place and its foreground ink.
    func islandLook() -> some View {
        environment(\.activityPlace, .island)
            .foregroundStyle(IslandInk.foreground)
    }
}

/// The dark tokens, outright: the island ignores the theme.
enum IslandInk {
    static let foreground = dark(TokenValues.foreground)
    static let muted = dark(TokenValues.mutedForeground)
    /// The tally's track, the desktop's `muted` ground.
    static let track = dark(TokenValues.muted)
    static let warning = dark(TokenValues.warning)
    static let destructive = dark(TokenValues.destructive)
    static let success = dark(TokenValues.success)

    /// A thread type's tint in the dark theme (Glyphs.swift `ThreadType.tint`).
    static func tint(_ type: ThreadType) -> Color {
        switch type {
        case .chat: dark(TokenValues.typeChat)
        case .planning, .projectPlan: dark(TokenValues.typePlanning)
        case .implementation: dark(TokenValues.typeImplementation)
        case .orchestration: dark(TokenValues.typeOrchestration)
        case .research: dark(TokenValues.typeResearch)
        case .prototype: dark(TokenValues.typePrototype)
        case .unknown: muted
        }
    }

    private static func dark(_ token: TokenValue) -> Color {
        Color(uiColor: UIColor(token.dark))
    }
}
