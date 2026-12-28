import SwiftUI
import TempCodeClient
import TempCodeContract

/// The shell's section furniture: dim push rows, quiet notes with one action, a heading's plus and menu. Shared by the
/// lists; every length and step is a kit name, and nothing here paints a band of chrome.

/// A quiet row that shows more: "3 archived", "12 finished".
struct DimRow: View {
    let text: String

    init(_ text: String) { self.text = text }

    var body: some View {
        // A count that pushes is a fact: muted, never faint.
        Text(text)
            .textStep(.meta)
            .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
    }
}

/// One calm sentence and, when one helps, the one action: an empty workspace,
/// a host with nothing, a Home with nothing to do, a note after a restart.
/// Never a blank.
struct QuietNote: View {
    let text: String
    var action: (title: String, run: () -> Void)?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(text)
                .textStep(.meta)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if let action {
                // A quiet action: the ghost button's words in foreground, their edge on the text edge.
                Button(action.title, action: action.run)
                    .tcButton(.ghost, size: .small)
                    .padding(.trailing, -ButtonMetrics.smallPadding)
            }
        }
        .frame(minHeight: Layout.rowHeight)
    }
}

/// A heading's trailing menu: the ellipsis in the same 44 pt target as the plus beside it.
struct HeaderMenu<Content: View>: View {
    let icon: Icon
    let label: String
    let content: () -> Content

    init(icon: Icon, label: String, @ViewBuilder content: @escaping () -> Content) {
        self.icon = icon
        self.label = label
        self.content = content
    }


    var body: some View {
        Menu(content: content) {
            Glyph(icon)
                .foregroundStyle(Ink.muted)
                .frame(width: Layout.hitTarget, height: Layout.hitTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.pressableControl)
        .accessibilityLabel(label)
    }
}
