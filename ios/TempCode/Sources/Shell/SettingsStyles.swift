import SwiftUI

/// The SwiftUI pieces Settings, Computers and the sign-in sheet share. The
/// words they say (the connection word, the fixes, the build line, the
/// capability titles) are the client package's `Shell/HostPresentation.swift`,
/// where they have tests.

/// A refusal under a field: glyph and one sentence in destructive, footnote
/// size, inside the field's own section so it reads as part of the field.
/// The caller gives it `.rowAppearTransition()`: it arrives with the
/// needs-you row motion (200 ms, 8 pt of travel) and leaves with a 150 ms
/// fade; reduced motion fades both ways.
struct InlineFieldError: View {
    let message: String

    var body: some View {
        // The glyph sits on the first line, a glyph gap from the words, however many lines they wrap to.
        HStack(alignment: .firstTextBaseline, spacing: ButtonMetrics.glyphGap) {
            Glyph(.exclamationmarkCircle, size: .small)
            Text(message)
                .font(.footnote)
                .fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(Tint.destructive)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("field-error")
    }
}

/// A row's value that opens a menu: the value in muted, the up-down chevron beside it.
struct MenuValue: View {
    let text: String
    @Environment(\.pageRowValueLines) private var lines
    @Environment(\.pageRowValueUnder) private var under

    init(_ text: String) { self.text = text }

    var body: some View {
        HStack(spacing: ButtonMetrics.glyphGap) {
            Text(text)
                .textStep(.title, tint: Ink.muted)
                .lineLimit(lines)
                .multilineTextAlignment(under ? .leading : .trailing)
                .fixedSize(horizontal: lines == 1, vertical: true)
            Glyph(.chevronUpChevronDown, size: .small)
                .foregroundStyle(Ink.faint)
                .accessibilityHidden(true)
        }
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
        // A full row to press, in a row no taller than its neighbours: the row's own pad is inside it.
        .padding(.vertical, under ? 0 : -Layout.pageRowVertical)
    }
}

/// A section's rows while its first read is out: the rows' own shape as
/// bones (`PageRow` from a sample), so the section holds its place instead
/// of arriving late and pushing the screen down (docs/IOS-DESIGN.md
/// "Settings"). `labels` are the words the rows will carry, so the bones are
/// the right length; one region, so one "Loading" for VoiceOver stands for all of them.
struct SettingsPlaceholderRows: View {
    let labels: [String]
    /// A trailing switch's shape (Away, Work's switches) in place of a value.
    var toggles = false
    /// The row look each bone row takes in a `tcList` (Settings' rows are `.ruled`); nil leaves the rows as they
    /// are, for a list not yet on the kit's rows.
    var look: RowLook? = nil

    var body: some View {
        if let look {
            region.tcRow(look)
        } else {
            region
        }
    }

    /// Every sample row in one `Bones` region: one sweep, one "Loading", the rows landing top-down. In a `List` the
    /// region is one row.
    private var region: some View {
        Bones {
            ForEach(Array(labels.enumerated()), id: \.offset) { _, label in
                if toggles {
                    // The system's own switch, off and still: the row is the shape it will be.
                    PageRow(label) {
                        Toggle(label, isOn: .constant(false))
                            .labelsHidden()
                            .disabled(true)
                    }
                } else {
                    PageRow(label, value: "Value")
                }
            }
        }
    }
}

/// A section's closing sentences: the desktop's muted line under a group, as
/// a bare row after the section's rows (a plain list's footer would pin to
/// the screen's foot). Meta step, one sentence a line; `tint` for a refusal.
/// Nothing at all when there are no lines.
struct SectionNote: View {
    let lines: [String]
    var tint: Color?
    @Environment(\.columnGround) private var ground

    init(_ text: String, tint: Color? = nil) {
        lines = [text]
        self.tint = tint
    }

    init(lines: [String], tint: Color? = nil) {
        self.lines = lines
        self.tint = tint
    }

    var body: some View {
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(lines, id: \.self) { line in
                    Text(line)
                        .textStep(.meta, tint: tint)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            // Edge to edge with its own pad and its own opaque ground, so it is the column's ground wherever it
            // stands: a row, or a section's footer (whose system ground is black in dark: council 1). Its ground
            // reaches a point up over the rule the ruled row above it draws at its foot.
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Layout.textEdge)
            .padding(.vertical, Layout.footerVertical)
            .background(ground.color.padding(.top, -Layout.ruleCover))
            .tcRow(.full)
            .listRowBackground(ground.color.padding(.top, -Layout.ruleCover))
        }
    }
}
