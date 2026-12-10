import SwiftUI
import TempCodeClient
import TempCodeContract

/// Discard asks once, with one optional line for the thread: "Why, for the thread". The thread is told it was
/// discarded, with his line when he wrote one (`work.outbox.discard { reason }`). The list, the item screen and the
/// held line in a thread all ask this way. Generic over what is presented (an item, or the list's entry with its
/// host), so the Discard acts on the value the alert hands it, never on state the alert may already have cleared.
struct OutboxDiscardPrompt<Value>: ViewModifier {
    @Binding var item: Value?
    let itemOf: (Value) -> OutboxItem
    let discard: (Value, String?) -> Void
    @State private var reason = ""

    func body(content: Content) -> some View {
        content
            .alert("Discard this?", isPresented: Binding(get: { item != nil }, set: { if !$0 { item = nil } }), presenting: item) { item in
                TextField("Why, for the thread", text: $reason)
                    .textInputAutocapitalization(.sentences)
                    .accessibilityIdentifier("outbox-discard-reason")
                Button("Discard", role: .destructive) {
                    discard(item, reason)
                    reason = ""
                }
                Button("Cancel", role: .cancel) { reason = "" }
            } message: { item in
                Text(OutboxModel.discardLine(itemOf(item)))
            }
    }
}

extension View {
    /// Discard's one question, with its optional reason for the thread, while `item` is set.
    func outboxDiscardPrompt(_ item: Binding<OutboxItem?>, discard: @escaping (OutboxItem, String?) -> Void) -> some View {
        modifier(OutboxDiscardPrompt(item: item, itemOf: { $0 }, discard: discard))
    }

    /// The list's prompt over its entry, so the host goes with the item into the action.
    func outboxDiscardPrompt(_ entry: Binding<OutboxModel.Entry?>, discard: @escaping (OutboxModel.Entry, String?) -> Void) -> some View {
        modifier(OutboxDiscardPrompt(item: entry, itemOf: \.item, discard: discard))
    }
}
