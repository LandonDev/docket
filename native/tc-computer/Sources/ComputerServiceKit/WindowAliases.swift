/// §27.6: a window keeps answering to the titles the service gave it. Per session × app, the titles answered for each
/// window (by its id); §2.1's match, tabs included, gains one last step: a kept title of a live window, when no live
/// title or tab matched. Two live windows that once shared the title match neither; a gone window matches nothing.
public struct WindowAliases: Sendable, Equatable {
    /// the most windows kept; past it the ones answered longest ago go
    public static let maxWindows = 64

    private var titles: [Int: [String]] = [:]
    private var order: [Int] = []

    public init() {}

    /// The service answered for window `id` under `title` (a resolution, an observation).
    public mutating func answered(id: Int, title: String) {
        guard !title.isEmpty else { return }
        if !(titles[id]?.contains(title) ?? false) { titles[id, default: []].append(title) }
        order.removeAll { $0 == id }
        order.append(id)
        while order.count > Self.maxWindows { titles[order.removeFirst()] = nil }
    }

    /// The live window a title names by a kept title, or nil: none, or more than one. A kept title equal to it first,
    /// then one it is part of ("Windows found again": a thread names `Untitled · Web` of `Untitled · Web · Tracker -
    /// Aside`, as §2.1's substring step lets it, and the page's title moved after its read).
    public func match(_ title: String, live: [Int]) -> Int? {
        guard !title.isEmpty else { return nil }
        let exact = live.filter { titles[$0]?.contains(title) ?? false }
        if !exact.isEmpty { return exact.count == 1 ? exact[0] : nil }
        let part = live.filter { titles[$0]?.contains { $0.contains(title) } ?? false }
        return part.count == 1 ? part[0] : nil
    }

    /// Drops the windows no longer live.
    public mutating func keep(live: [Int]) {
        let set = Set(live)
        for id in titles.keys where !set.contains(id) { titles[id] = nil }
        order.removeAll { !set.contains($0) }
    }
}
