import SwiftUI

/// A comment's dock: the field and the solid send control in one box at the field corner, as Messages' reply
/// dock draws it. Pinned under a document's comments it floats on glass (`.glass`); on a page above the thread's own
/// glass composer (a frame's note on a video) it is the kit's field, a 1 pt edge on no fill (`.field`), so two glass
/// boxes never stack. The send is the composer's own button (`ComposerButton`): `primary` with the `primaryInk`
/// arrow, `muted` while off.
struct CommentDock: View {
    enum Look { case glass, field }

    let prompt: String
    @Binding var text: String
    let focused: FocusState<Bool>.Binding
    var look: Look = .glass
    /// The field is locked while a post is on its way: the words sent are the words he sees.
    var locked = false
    /// Send takes a press: words to send and nothing on its way.
    let sends: Bool
    /// A post is on its way: a spinner holds the arrow's place.
    var busy = false
    let sendLabel: String
    let fieldIdentifier: String
    let sendIdentifier: String
    let send: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let shape = RoundedRectangle.corner(Radius.field)
        HStack(alignment: .bottom, spacing: ComposerMetrics.gap) {
            TextField(prompt, text: $text, prompt: Text(prompt).foregroundStyle(Ink.faint), axis: .vertical)
                .font(.body)
                .lineLimit(1...4)
                .focused(focused)
                .disabled(locked)
                .padding(.vertical, ComposerMetrics.fieldPad)
                .padding(.leading, ComposerMetrics.gap)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier(fieldIdentifier)
            ComposerButton(intent: .send, enabled: sends, offersQueue: false, holding: .constant(false), reduced: reduceMotion, busy: busy, onTap: send, onQueue: {})
                .accessibilityLabel(sendLabel)
                .accessibilityIdentifier(sendIdentifier)
        }
        .padding(.horizontal, ComposerMetrics.inset)
        .padding(.vertical, ComposerMetrics.edge)
        .modifier(DockSurface(look: look, shape: shape, focused: focused.wrappedValue))
        .contentShape(shape)
        .onTapGesture { if !locked { focused.wrappedValue = true } }
    }
}

private struct DockSurface: ViewModifier {
    let look: CommentDock.Look
    let shape: RoundedRectangle
    let focused: Bool

    func body(content: Content) -> some View {
        switch look {
        case .glass:
            content.tcGlass(in: shape)
        case .field:
            // The kit's field: the `input` edge on no fill, `accent` while it holds the caret.
            content.overlay {
                shape.strokeBorder(focused ? Tint.accent : Edge.input, lineWidth: 1).allowsHitTesting(false)
            }
        }
    }
}
