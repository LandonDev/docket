import SwiftUI
import TempCodeClient

// The iPad's own small kit pieces (docs/IOS-DESIGN.md "iPad"), each drawn from Design/ alone: the one toggle glyph
// every panel switch uses, a chosen row outside a `List` drawn as `tcRow(.selected)` draws one, a launch-fixed
// iPad-only modifier, and the panel's named lengths.

/// The panel's lengths that the kit does not name.
enum PanelMetrics {
    /// Where the needs-you dot sits on a toggle glyph's top trailing corner, past the drawing's own box.
    static let dotOffset = CGSize(width: 3, height: -2)
    /// The quiet space above a section's empty or failed state.
    static let stateTop: CGFloat = Layout.emptyPadding
    /// Between the words and the action of a one-line notice under an editor.
    static let noticeGap: CGFloat = Layout.pageRowGap
    /// A one-line notice's room above and below its words.
    static let noticeVertical: CGFloat = Layout.washInset
    /// A text editor's own inset of its words, which the page's edge takes back: 5 pt at the sides, 8 at the top.
    static let editorTextInset: CGFloat = 5
    static let editorTopInset: CGFloat = 8
    /// The least a one-line reason in a bar shrinks to before it truncates.
    static let fitScale: CGFloat = 0.85
}

/// One toggle drawn as a glyph: the panel head's section buttons, the thread's Panel button and a reader's Panel
/// button. On, it stands on the fill the kit draws for a chosen thing on the sidebar's ground (`Surface.groupSelected`
/// at the row corner, `Layout.washInset` in, as `tcRow(.selected)`), its ink `foreground`; off, muted. It presses
/// with the kit's wash (`.pressable`), never a static dim. A 44 pt target; `dot` lays the needs-you dot on it. VoiceOver
/// reads `label` and the selected trait; the pointer reads `label` too.
///
///     DeskToggleGlyph(.tcSidebarTrailing, on: shown, label: "Panel", size: .large, dot: waiting) { press() }
struct DeskToggleGlyph: View {
    let icon: Icon
    let on: Bool
    let label: String
    var size: GlyphSize = .row
    var dot = false
    let action: () -> Void

    init(_ icon: Icon, on: Bool, label: String, size: GlyphSize = .row, dot: Bool = false, action: @escaping () -> Void) {
        self.icon = icon
        self.on = on
        self.label = label
        self.size = size
        self.dot = dot
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Glyph(icon, size: size)
                .foregroundStyle(on ? Ink.foreground : Ink.muted)
                .overlay(alignment: .topTrailing) {
                    if dot {
                        Circle()
                            .fill(Tint.warning)
                            .frame(width: Layout.dotSize, height: Layout.dotSize)
                            .offset(PanelMetrics.dotOffset)
                            .transition(.identity)
                    }
                }
                .frame(width: Layout.hitTarget, height: Layout.hitTarget)
                .background {
                    if on {
                        RoundedRectangle.corner(Radius.row)
                            .fill(Surface.groupSelected)
                            .padding(Layout.washInset)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
        .deskHelp(label)
    }
}

extension View {
    /// A chosen row that is not a `List` row (a fleet row in its stack), drawn as `tcRow(.selected)` draws one: the
    /// kit's chosen fill at the row corner, `Layout.washInset` in from the row's sides, on the sidebar's ground alone.
    func deskRowSelected(_ on: Bool) -> some View {
        modifier(DeskRowSelected(on: on))
    }
}

private struct DeskRowSelected: ViewModifier {
    let on: Bool
    @Environment(\.columnGround) private var ground

    func body(content: Content) -> some View {
        content.background {
            if on, ground == .sidebar {
                RoundedRectangle.corner(Radius.row)
                    .fill(Surface.groupSelected)
                    .padding(.horizontal, Layout.washInset)
            }
        }
    }
}
