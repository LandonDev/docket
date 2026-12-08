import Foundation

/// Whether a host takes the board's orders (src/shared/capabilities.ts `queue.order`). An order is his message to a
/// master marked `order` on `queue.add`, which the host never takes as the answer to a question card. A host older
/// than that flag drops it unread and could take the words as the card's answer, so an order goes only to a host whose
/// hello names the feature. Through the box's relay the carrier composes the hello with the features the far host
/// published with its presence (none from an older host), so the same test holds there.
/// Where it fails nothing is sent: the screen says why in one line and opens the master.
public enum OrderGate {
    public static let feature = "queue.order"
    public static let needsUpdate = "Its computer needs an update to take this from the board."

    /// Nil when the host takes orders; else the words to say. `features`: the host's hello, nil before one.
    public static func refusal(features: [String]?) -> String? {
        features?.contains(feature) == true ? nil : needsUpdate
    }
}
