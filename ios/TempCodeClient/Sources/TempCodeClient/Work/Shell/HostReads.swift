/// When a page's read from one computer goes. A launch, a return to the app and a tap from a notice all draw a page
/// before the link is up: a read sent then fails at once ("Reconnecting…"), so it waits for the link a moment, and
/// goes when the link comes.
public nonisolated enum HostReads {
    public enum Turn: Hashable, Sendable {
        case now
        /// The link is on its way: read when it is up, or after `patience`, whose failure says why.
        case afterPatience
        /// The page keeps what it has: a computer that goes away takes nothing off it.
        case keep
    }

    public static let patience: Duration = .seconds(4)

    /// `holds`: the page has its rows from an earlier read. A refused key is asked at once: waiting mends nothing.
    public static func turn(_ transport: TransportState, holds: Bool) -> Turn {
        switch transport {
        case .open: .now
        case _ where holds: .keep
        case .connecting, .reconnecting, .offline, .suspended: .afterPatience
        case .unauthorized: .now
        }
    }
}
