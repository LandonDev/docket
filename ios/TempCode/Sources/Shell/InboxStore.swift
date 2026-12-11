import SwiftUI
import TempCodeClient
import TempCodeContract

/// What the inbox holds across the app: every host's last snapshot, kept on
/// disk so the tab paints at once on the next launch and never flashes; the
/// seen marks that decide a row's weight; and what the detail screens have
/// already loaded, so going back and in again paints from memory. The rules
/// are `InboxModel` in the client package; this is the storage.
@MainActor @Observable
final class InboxStore {
    static let shared = InboxStore()

    private(set) var snapshots: [String: GithubInboxSnapshot] = [:]
    /// What each host's read of its stored snapshot came to in this process.
    private(set) var reads: [String: InboxModel.Read] = [:]
    /// When each host was last asked, so a reopened tab asks again only after a while.
    private var askedAt: [String: Date] = [:]
    /// A stored snapshot older than this is read again when the tab opens (the desktop may have refreshed it).
    static let reaskInterval: TimeInterval = 60
    private(set) var seen: [String: Int]
    /// What each item's screen loaded, a box per key, so one item's load redraws that item's screen alone.
    @ObservationIgnored private var items: [String: InboxItemData] = [:]
    /// The last sort and the hosts (id and name, in order) it was made for; dropped when a snapshot changes.
    @ObservationIgnored private var sorted: (hosts: [String], entries: [InboxEntry])?

    private let defaults: UserDefaults
    private let directory: URL
    /// Snapshots go to disk here, off the main thread and in the order they came.
    private let writer = DispatchQueue(label: "inbox.snapshots", qos: .utility)
    private static let seenKey = "inbox.seen"
    private static let seededKey = "inbox.seen.seeded"

    init(defaults: UserDefaults = .standard, directory: URL? = nil) {
        self.defaults = defaults
        self.directory = directory ?? Self.defaultDirectory()
        seen = (defaults.dictionary(forKey: Self.seenKey) as? [String: Int]) ?? [:]
        snapshots = Self.readSnapshots(in: self.directory)
    }

    // MARK: snapshots

    func snapshot(for environmentId: String) -> GithubInboxSnapshot? { snapshots[environmentId] }

    /// A host's snapshot, written through to disk. The first one ever seeds the seen marks.
    func put(_ snapshot: GithubInboxSnapshot, for environmentId: String) {
        reads[environmentId] = .answered
        askedAt[environmentId] = .now
        if !defaults.bool(forKey: Self.seededKey) {
            let now = Int(Date.now.timeIntervalSince1970 * 1000)
            seen.merge(InboxModel.seedSeen(snapshot, environmentId: environmentId, now: now)) { _, seeded in seeded }
            defaults.set(true, forKey: Self.seededKey)
            saveSeen()
        }
        // The same snapshot again (a reopened tab, a pull with nothing new): no redraw, no write.
        guard snapshots[environmentId] != snapshot else { return }
        snapshots[environmentId] = snapshot
        sorted = nil
        let directory = directory
        writer.async { Self.write(snapshot, to: directory, as: environmentId) }
    }

    nonisolated private static func write(_ snapshot: GithubInboxSnapshot, to directory: URL, as environmentId: String) {
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? data.write(to: directory.appending(path: "\(environmentId).json"), options: .atomic)
    }

    func markAsked(_ environmentId: String) {
        reads[environmentId] = .asking
        askedAt[environmentId] = .now
    }

    /// A read cut off before it answered: as if never asked, so the next open asks.
    func forgetAsk(_ environmentId: String) {
        reads[environmentId] = nil
        askedAt[environmentId] = nil
    }

    /// A read that came to nothing: it says so, and the next open asks again at once.
    func markFailed(_ environmentId: String) {
        reads[environmentId] = .failed
        askedAt[environmentId] = nil
    }

    /// The host's stored snapshot is worth asking for: never asked in this process, or not for a minute.
    func shouldAsk(_ environmentId: String, now: Date = .now) -> Bool {
        guard let at = askedAt[environmentId] else { return true }
        return now.timeIntervalSince(at) >= Self.reaskInterval
    }

    /// The clients as the model reads them: id, name, and the snapshot held for each.
    func hosts(_ clients: [EnvironmentClient]) -> [InboxModel.Host] {
        clients.map { InboxModel.Host(environmentId: $0.environment.id, name: $0.environment.name, snapshot: snapshots[$0.environment.id]) }
    }

    /// The clients as the list's states read them: the link, a held snapshot, the read.
    func hostReads(_ clients: [EnvironmentClient]) -> [InboxModel.HostRead] {
        clients.map { client in
            let id = client.environment.id
            let link: InboxModel.HostRead.Link = switch client.status.transport {
            case .open: .open
            case .connecting, .reconnecting, .suspended: .connecting
            case .offline, .unauthorized: .away
            }
            return InboxModel.HostRead(environmentId: id, name: client.environment.name, link: link, held: InboxModel.holds(snapshots[id]), read: reads[id])
        }
    }

    /// Every item of every client, newest first, as the desktop sorts; sorted once per change of snapshots or hosts.
    func entries(clients: [EnvironmentClient]) -> [InboxEntry] {
        let held = hosts(clients)
        let order = held.map { "\($0.environmentId)\n\($0.name)" }
        if let sorted, sorted.hosts == order { return sorted.entries }
        let entries = InboxModel.entries(held)
        sorted = (order, entries)
        return entries
    }

    // MARK: seen

    func isUnread(_ entry: InboxEntry) -> Bool { InboxModel.isUnread(entry, seen: seen) }

    func markRead(_ entry: InboxEntry) {
        InboxModel.markRead(entry, in: &seen)
        saveSeen()
    }

    func markUnread(_ entry: InboxEntry) {
        InboxModel.markUnread(entry, in: &seen)
        saveSeen()
    }

    private func saveSeen() {
        defaults.set(seen, forKey: Self.seenKey)
    }

    // MARK: detail

    /// The item's box; made on first ask, outside observation, so a body may ask.
    func item(_ id: String) -> InboxItemData {
        if let held = items[id] { return held }
        let made = InboxItemData()
        items[id] = made
        return made
    }

    func putDetails(_ value: GitHubWorkItemDetails, for id: String) { item(id).details = value }
    func putThread(_ value: GitHubWorkItemThread, for id: String) { item(id).thread = value }
    /// The diff with its files already split, so the screen never parses the patch in a body.
    func putDiff(_ value: GitHubPrDiff, changes: [InboxChange], for id: String) {
        let box = item(id)
        box.diff = value
        box.changes = changes
    }

    // MARK: disk

    static func defaultDirectory() -> URL {
        let base = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)) ?? FileManager.default.temporaryDirectory
        return base.appending(path: "TempCode/inbox", directoryHint: .isDirectory)
    }

    private static func readSnapshots(in directory: URL) -> [String: GithubInboxSnapshot] {
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: directory.path()) else { return [:] }
        var out: [String: GithubInboxSnapshot] = [:]
        let decoder = JSONDecoder()
        for name in names where name.hasSuffix(".json") {
            guard let data = try? Data(contentsOf: directory.appending(path: name)),
                  let snapshot = try? decoder.decode(GithubInboxSnapshot.self, from: data) else { continue }
            out[String(name.dropLast(5))] = snapshot
        }
        return out
    }
}

/// One item's loaded parts; its screen reads these alone.
@MainActor @Observable
final class InboxItemData {
    var details: GitHubWorkItemDetails?
    var thread: GitHubWorkItemThread?
    var diff: GitHubPrDiff?
    /// `InboxPatch.changes(diff)`, split once off the main thread.
    var changes: [InboxChange] = []
}

/// Each tone's one color; `plain` is the muted ink, so the word sits
/// with the rest of the line under the title.
extension InboxTone {
    var color: Color {
        switch self {
        // `info` is the review he owes ("Your review"): he is needed, so warning; never a link's blue for a state.
        case .info: Tint.warning
        // `success` ("Approved") needs nothing of him: muted.
        case .success: Ink.muted
        case .warning: Tint.warning
        case .destructive: Tint.destructive
        case .violet: Tint.violet
        case .plain: Ink.muted
        }
    }
}

/// A person's picture: the GitHub avatar once it lands, a letter until then,
/// both behind the same one-pixel outline (black or white at 10 %) so the
/// edge reads the same on every surface. Loaded once per process and kept.
/// The caller scales `size` with Dynamic Type.
struct InboxAvatar: View {
    let url: String
    let login: String
    let size: CGFloat
    @State private var image: UIImage?
    @Environment(\.colorScheme) private var scheme

    /// A picture already held paints in the first frame, with no letter and no fade.
    init(url: String, login: String, size: CGFloat) {
        self.url = url
        self.login = login
        self.size = size
        _image = State(initialValue: AvatarCache.shared.image(for: url))
    }

    var body: some View {
        ZStack {
            Circle().fill(Surface.muted)
            Text(String(login.prefix(1)).uppercased())
                .font(.system(size: size * 0.42, weight: .medium, design: .rounded))
                .foregroundStyle(.secondary)
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .transition(.opacity)
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .hairlineBorder(Circle(), color: scheme == .dark ? .white.opacity(0.1) : .black.opacity(0.1))
        .accessibilityHidden(true)
        .task(id: url) { await load() }
    }

    private func load() async {
        guard !url.isEmpty, let remote = URL(string: url) else {
            image = nil
            return
        }
        if let held = AvatarCache.shared.image(for: url) {
            if held !== image { image = held }
            return
        }
        guard let (data, _) = try? await URLSession.shared.data(from: remote) else { return }
        // Decoded and downsampled off the main actor (`Thumbnail`): a row scrolled in never decodes on the main thread.
        let side = Int((size * 3).rounded(.up))
        guard let decoded = await Task.detached(priority: .userInitiated, operation: { Thumbnail.make(data: data, maxPixel: side) }).value else { return }
        let prepared = UIImage(cgImage: decoded.image)
        AvatarCache.shared.store(prepared, for: url)
        // Only a picture fetched from the network fades in over the letter.
        if !Task.isCancelled { withAnimation(Motion.crossFade) { image = prepared } }
    }
}

/// Main-actor isolated, as the app's default makes it; the cache is only ever read from views.
final class AvatarCache {
    static let shared = AvatarCache()
    private let cache = NSCache<NSString, UIImage>()

    private init() { cache.countLimit = 200 }

    func image(for key: String) -> UIImage? { cache.object(forKey: key as NSString) }
    func store(_ image: UIImage, for key: String) { cache.setObject(image, forKey: key as NSString) }
}
