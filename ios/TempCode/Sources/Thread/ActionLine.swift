import SwiftUI
import TempCodeClient
import TempCodeContract

/// The one line every step of the agent's work draws, the desktop's
/// `ActionLine` on the step grid (transcript/stepLine.ts): the 14 pt glyph
/// slot, 8 pt to the verb in the muted ink, the object in primary (it
/// truncates first), the counts 4 pt apart in tabular digits (+n in green,
/// −m in red, a todo tally muted, a failed count red), and the chevron 8 pt
/// after the last value, turning 90° over `base` when the row opens a body.
/// A slot with nothing to draw takes no room. 28 pt alone at the prose's
/// edge; 32 pt in a group's table, its words 12 pt in.
struct ActionLine: View {
    /// The glyph slot: the kind's symbol, or the running dot, or the failed mark.
    var glyph: ActionGlyph?
    let verb: String
    var object = ""
    /// The object is a path: it truncates in the middle.
    var isFile = false
    var tally: String?
    var adds = 0
    var dels = 0
    var failed = 0
    /// The chevron: nil draws none; false points right, true turns down.
    var chevron: Bool?
    var inTable = false
    /// An agent's or a task's state in the glyph slot, in the glyph's place.
    var mark: StepStateMark?
    /// Where a spawned child stands, still, after the words.
    var trailing: StepStateMark.State?

    var body: some View {
        HStack(spacing: TranscriptMetrics.wordGap) {
            Group {
                if let mark { mark } else { glyph }
            }
            .frame(width: TranscriptMetrics.glyphSlot, height: TranscriptMetrics.glyphSlot)
            .padding(.trailing, TranscriptMetrics.glyphGap - TranscriptMetrics.wordGap)
            if !verb.isEmpty {
                Text(verb)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .fixedSize(horizontal: !object.isEmpty, vertical: false)
            }
            if !object.isEmpty {
                Text(object)
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .truncationMode(isFile ? .middle : .tail)
                    .layoutPriority(-1)
            }
            StepCounts(tally: tally, adds: adds, dels: dels, failed: failed)
            if let trailing {
                StepStateMark(state: trailing)
                    .padding(.leading, TranscriptMetrics.afterValue - TranscriptMetrics.wordGap)
            }
            if let chevron {
                TranscriptGlyph(.chevronRight, side: TranscriptStyle.mark)
                    .foregroundStyle(.secondary)
                    .rotationEffect(.degrees(chevron ? 90 : 0))
                    .animation(Motion.base, value: chevron)
                    .padding(.leading, TranscriptMetrics.afterValue - TranscriptMetrics.wordGap)
                    .accessibilityHidden(true)
            }
            Spacer(minLength: 0)
        }
        .transcriptType(TranscriptType.line)
        .padding(.horizontal, inTable ? TranscriptMetrics.tableInset : 0)
        // A minimum, never a clip: at a large text size the line grows with its type.
        .frame(minHeight: inTable ? TranscriptMetrics.tableRow : TranscriptMetrics.line)
        .contentShape(Rectangle())
    }
}

/// `Counts`: what a line adds up to, tabular, nothing when there is nothing to say.
struct StepCounts: View {
    var tally: String?
    var adds = 0
    var dels = 0
    var failed = 0

    var body: some View {
        if tally != nil || adds > 0 || dels > 0 || failed > 0 {
            HStack(spacing: TranscriptMetrics.wordGap) {
                if let tally { Text(tally).foregroundStyle(.secondary) }
                if adds > 0 { Text("+\(adds)").foregroundStyle(Tint.successText) }
                if dels > 0 { Text("−\(dels)").foregroundStyle(Tint.destructiveText) }
                if failed > 0 {
                    HStack(spacing: TranscriptMetrics.wordGap) {
                        TranscriptGlyph(.xmarkCircleFill, side: TranscriptStyle.mark)
                        Text("\(failed)")
                    }
                    .foregroundStyle(Tint.destructiveText)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(failed) failed")
                }
            }
            .monospacedDigit()
            .fixedSize()
        }
    }
}

/// What a step's glyph slot holds. A running step is the still 6 pt dot:
/// the working line under the turn is the transcript's one moving mark.
struct ActionGlyph: View {
    /// `symbol` is a glyph's old name arriving as data (a sibling's line names one); it draws
    /// through `Icon(named:)`, the same drawing as `.icon`.
    enum Look: Equatable { case icon(Icon), symbol(String), running, failed }
    let look: Look

    var body: some View {
        switch look {
        case .icon(let icon):
            TranscriptGlyph(icon)
                .foregroundStyle(.secondary)
        case .symbol(let name):
            TranscriptGlyph(Icon(named: name))
                .foregroundStyle(.secondary)
        case .running:
            Circle()
                .fill(.secondary)
                .frame(width: TranscriptMetrics.stepDot, height: TranscriptMetrics.stepDot)
                .accessibilityLabel("Working")
        case .failed:
            TranscriptGlyph(.xmark, side: TranscriptStyle.mark, label: "Failed")
                .foregroundStyle(Tint.destructive)
        }
    }
}

extension ActionRow {
    /// The row's glyph, by what it did; running and failed take the slot first.
    var look: ActionGlyph.Look {
        if failed { return .failed }
        if running { return .running }
        return .icon(icon)
    }

    /// The desktop's tool glyphs, by what the step did.
    var icon: Icon {
        if agent { return .person2 }
        switch glyph {
        case .delete: return .trash
        case .app: return .squareGrid2x2
        case .kind(let kind):
            switch kind {
            case .run: return .terminal
            case .read: return .docText
            case .list: return .folder
            case .write: return .docBadgePlus
            case .edit, .patch: return .pencilLine
            case .search, .glob: return .magnifyingglass
            case .fetch, .web: return .globe
            case .todo: return .checklist
            case .question: return .questionmarkBubble
            case .skill: return .sparkles
            case .mcp: return connector == nil ? .wrench : .puzzlepieceExtension
            case .tool: return connector == nil ? .wrench : .puzzlepieceExtension
            }
        }
    }
}

extension ActivityGroup.Kind {
    /// The group line's glyph: the work it did most.
    var icon: Icon {
        switch self {
        case .edit: .pencilLine
        case .research: .magnifyingglass
        case .run: .terminal
        case .agents: .person2
        case .other: .wrench
        case .think: .sparkles
        }
    }
}
