import SwiftUI
import TempCodeClient
import TempCodeContract

/// The one row shape every list shares: 44 pt minimum, the status dot or
/// spinner, the tinted type glyph at the title's weight, the title
/// (medium while unseen) with one muted word after it when the thread is
/// a master, a dim line with the model and the tasks or activity (or the
/// host's verdict in destructive when the thread failed) that cross-fades
/// without changing height, the time trailing in tabular digits that roll.
/// Subagents step in with the agent glyph. No chevron: every row pushes. The
/// separator starts at the title. The model is `ThreadRowModel` in the
/// client package; this file only draws it.
///
/// `accessory` sits between the second line and the pin: an account mark, a
/// count, nothing by default. A sibling that needs more puts it there or in
/// the `menu:` slot of `.threadRowActions`, never in this file.
struct ThreadRow<Accessory: View>: View {
    let row: ThreadRowModel
    let accessory: Accessory
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var gap = Layout.rowGap
    @ScaledMetric(relativeTo: .subheadline) private var textEdge = Layout.rowTextEdge

    /// A quiet row (an archived thread, one out of reach): its title in muted.
    var quiet = false

    init(row: ThreadRowModel, quiet: Bool = false, @ViewBuilder accessory: () -> Accessory) {
        self.row = row
        self.quiet = quiet
        self.accessory = accessory()
    }

    /// The weight of the title, and of every glyph beside it: medium while unseen.
    private var weight: Font.Weight { row.emphasized ? .medium : .regular }

    var body: some View {
        // First baseline: the mark and the glyph sit on the title's line, never between the two lines.
        HStack(alignment: .firstTextBaseline, spacing: gap) {
            StatusDot(status: row.status, running: row.running, weight: weight)
            // At an accessibility size the words need the width: the kind stands beside the time, under the title.
            if !typeSize.isAccessibilitySize { kind }
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    Text(row.title)
                        .textStep(.title, weight: weight, tint: quiet ? Ink.muted : nil)
                        .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                    if !typeSize.isAccessibilitySize, let tag = row.tag {
                        // The tag never truncates; the title does.
                        Text(tag)
                            .textStep(.meta)
                            .fixedSize()
                    }
                }
                if typeSize.isAccessibilitySize, let tag = row.tag { Text(tag).textStep(.meta) }
                ThreadRowSecondLine(line: row.secondLine, model: row.model)
                // At an accessibility size the time and its marks move under the title and its details.
                if typeSize.isAccessibilitySize {
                    trailing
                }
            }
            if !typeSize.isAccessibilitySize {
                Spacer(minLength: 8)
                trailing
            }
        }
        .padding(.leading, CGFloat(row.indent) * Layout.indent)
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .separatorAtTextEdge(textEdge + CGFloat(row.indent) * Layout.indent)
        .accessibilityElement(children: .combine)
    }
}

extension ThreadRow {
    @ViewBuilder
    fileprivate var kind: some View {
        if let agent = row.agent {
            AgentGlyph(type: agent, weight: weight)
        } else {
            TypeGlyph(type: row.type, weight: weight)
        }
    }

    /// The accessory, the pin and the time: trailing on the title's line, or under the details at an accessibility size.
    fileprivate var trailing: some View {
        HStack(spacing: 6) {
            if typeSize.isAccessibilitySize { kind }
            accessory
            if row.pinned {
                Glyph(.pin, size: .small)
                    .foregroundStyle(Ink.muted)
                    .accessibilityLabel("Pinned")
            }
            ThreadRowTime(row: row)
        }
    }
}

extension ThreadRow where Accessory == EmptyView {
    /// The row with nothing in the accessory slot.
    init(row: ThreadRowModel, quiet: Bool = false) {
        self.init(row: row, quiet: quiet) { EmptyView() }
    }
}

/// The model, then the tasks or activity (a watching row's busy line, its
/// lead medium before the rest), or the host's verdict on a failed turn in
/// destructive: two texts in muted (each is a fact) told apart by an 8 pt
/// gap, never joined with a dot. The variable
/// half cross-fades when it changes (2 pt of blur) and the line never
/// changes height, so rows in one list share one.
struct ThreadRowSecondLine: View {
    let line: ThreadRowModel.SecondLine
    let model: String
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At an accessibility size the parts stack whole, each on its own line, so a model's name never breaks
        // inside itself ("claude-fable-5": council 1).
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 2) {
                modelText
                // Nothing to say takes no line here: the rows' heights differ anyway.
                if line != .detail(nil) { detail }
            }
        } else {
            HStack(spacing: 8) {
                modelText.layoutPriority(1)
                detail
            }
        }
    }

    private var modelText: some View {
        Text(model)
            .textStep(.meta)
            .lineLimit(1)
    }

    @ViewBuilder
    private var detail: some View {
        switch line {
        case .failure(let summary):
            SwapText(summary, step: .meta, tint: Tint.destructiveText)
        case .detail(let detail):
            SwapText(detail, step: .meta)
        case .status(let word, let detail):
            // The lead medium, the rest regular beside it: two texts, read as the one sentence they make.
            HStack(spacing: 6) {
                SwapText(word, step: .meta, weight: .medium)
                    .layoutPriority(1)
                SwapText(detail, step: .meta)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(detail.map { "\(word) \($0)" } ?? word)
        }
    }
}

/// A running elapsed that ticks each second, else how long ago the thread
/// moved. One or the other, never both, and the digits roll.
struct ThreadRowTime: View {
    let row: ThreadRowModel

    var body: some View {
        if row.running {
            ElapsedText(since: row.busySince ?? row.updatedAt)
        } else {
            AgoText(row.updatedAt)
        }
    }
}
