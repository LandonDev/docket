import TempCodeContract

/// The file a Work subagent's page names under its identity (plan "A subagent's file in view", milestone 8): the
/// newest thing it touched, when that thing has an item in its root's pane and the item is still open there. The
/// session row carries ids alone, so the title comes from the root's own list; a stale id, a closed item, or a newest
/// thing with no item names nothing, and the page draws no row.
public enum AgentFile {
    /// The item the newest thing points at, if `items` (the root's pane) holds it open.
    public static func item(_ working: SessionMeta.Working?, in items: [CanvasItem]) -> CanvasItem? {
        guard let id = working?.things.first?.item, let item = items.first(where: { $0.id == id }) else { return nil }
        switch item.state {
        case .open: return item
        case .closed, .unknown: return nil
        }
    }
}
