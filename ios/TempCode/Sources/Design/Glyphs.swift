import SwiftUI
import TempCodeContract

/// The desktop's thread type glyphs, labels and tints
/// (src/renderer/src/surfaces/threads/bits.tsx) as its Hugeicons drawings
/// (`Icon`), and the fleet's agent glyphs. One stroke everywhere; a glyph's
/// size follows Dynamic Type with the text beside it (`Glyph`).
extension ThreadType {
    /// The desktop's type glyph (surfaces/threads/bits.tsx), by its `Icon` name:
    /// nonisolated, for code off the main actor that reads it as data.
    nonisolated var symbol: String {
        switch self {
        case .chat, .unknown: "bubble.left"
        case .planning: "map"
        case .projectPlan: "flag.checkered"
        case .implementation: "checklist"
        case .orchestration: "tc.type.orchestrate"
        case .research: "binoculars"
        case .prototype: "rectangle.split.3x1"
        }
    }

    /// The type's glyph: straight to the case, since every row draws it (`symbol` is its name as data).
    var icon: Icon {
        switch self {
        case .chat, .unknown: .bubbleLeft
        case .planning: .map
        case .projectPlan: .flagCheckered
        case .implementation: .checklist
        case .orchestration: .tcTypeOrchestrate
        case .research: .binoculars
        case .prototype: .rectangleSplit3x1
        }
    }

    nonisolated var label: String {
        switch self {
        case .chat: "Chat"
        case .planning: "Plan"
        case .projectPlan: "Project plan"
        case .implementation: "Implement"
        case .orchestration: "Orchestrate"
        case .research: "Research"
        case .prototype: "Prototype"
        case .unknown(let value): value.prefix(1).uppercased() + value.dropFirst()
        }
    }

    /// The desktop's one-line hint per type (THREAD_HINTS in bits.tsx).
    nonisolated var hint: String {
        switch self {
        case .chat: "Ask questions, explore the code"
        case .planning: "Produce a plan document to implement from"
        case .projectPlan: "Survey the whole project, lay out its milestones"
        case .implementation: "Execute a task, todos in focus"
        case .orchestration: "Spawn and direct subagents"
        case .research: "Investigate with parallel explorers, produce a cited report"
        case .prototype: "Build several looks to pick from, nothing lands"
        case .unknown: ""
        }
    }

    var tint: Color {
        switch self {
        case .chat: TypeTint.chat
        case .planning: TypeTint.plan
        case .projectPlan: TypeTint.plan
        case .implementation: TypeTint.implement
        case .orchestration: TypeTint.orchestrate
        case .research: TypeTint.research
        case .prototype: TypeTint.prototype
        case .unknown: Ink.muted
        }
    }
}

extension AgentType {
    /// The desktop's role glyph, by its `Icon` name.
    nonisolated var symbol: String {
        switch self {
        case .orchestrator: "person.2"
        case .implementer: "wrench"
        case .reviewer: "checklist"
        case .explorer: "magnifyingglass"
        case .unknown: "person"
        }
    }

    /// The role's glyph, straight to the case.
    var icon: Icon {
        switch self {
        case .orchestrator: .person2
        case .implementer: .wrench
        case .reviewer: .checklist
        case .explorer: .magnifyingglass
        case .unknown: .person
        }
    }

    nonisolated var label: String {
        switch self {
        case .orchestrator: "Orchestrator"
        case .implementer: "Implementer"
        case .reviewer: "Reviewer"
        case .explorer: "Explorer"
        case .unknown(let value): value.prefix(1).uppercased() + value.dropFirst()
        }
    }
}

/// A thread's type, tinted, in the glyph column. `weight` is the weight of
/// the title beside it, kept for the call's sake (one stroke everywhere).
/// `active` (the selected segment, the open thread's chip) shows by ink, never
/// by a second drawing: the glyph keeps its tint and the caller's text its
/// weight. (This file also builds into the Live Activity extension, which has
/// no Motion.)
struct TypeGlyph: View {
    let type: ThreadType?
    var weight: Font.Weight = .regular
    var active = false
    @ScaledMetric(relativeTo: .subheadline) private var width = Layout.glyphWidth

    var body: some View {
        let type = type ?? .chat
        Glyph(type.icon, weight: weight, label: type.label)
            .foregroundStyle(type.tint)
            .frame(width: width)
    }
}

/// A subagent's role in the glyph column, muted so the type's tint stays the
/// loud one. `weight` is the weight of the title beside it.
struct AgentGlyph: View {
    let type: AgentType
    var weight: Font.Weight = .regular
    @ScaledMetric(relativeTo: .subheadline) private var width = Layout.glyphWidth

    var body: some View {
        Glyph(type.icon, weight: weight, label: type.label)
            .foregroundStyle(Ink.muted)
            .frame(width: width)
    }
}

/// A glyph beside meta text (a branch, a worktree, a host): the small size,
/// the meta ink unless a tint is given.
struct MetaGlyph: View {
    let icon: Icon
    var weight: Font.Weight = .regular
    var tint: Color?
    var label: String

    init(_ icon: Icon, weight: Font.Weight = .regular, tint: Color? = nil, label: String) {
        self.icon = icon
        self.weight = weight
        self.tint = tint
        self.label = label
    }


    var body: some View {
        Glyph(icon, size: .small, weight: weight, label: label)
            .foregroundStyle(tint ?? Ink.muted)
    }
}
