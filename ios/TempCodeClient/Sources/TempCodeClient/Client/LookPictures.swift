import Foundation
import TempCodeContract

/// A look's pictures, read from its host with `attachment.read` (a data URL)
/// and kept in memory by path. A pin never reuses a path (a replaced picture
/// gets names of its own), so a path held is never stale. Nothing is written
/// to disk. Which copy to show is `LookRules.pictureStep`: the small one
/// first, the picture itself in its place, never the other way round.
@MainActor
public final class LookPictures {
    private weak var client: EnvironmentClient?
    private let cache = NSCache<NSString, NSData>()
    private var reads: [String: Task<Data?, Never>] = [:]
    /// Paths whose read failed on this socket: not asked again until it reopens (`forgetFailures`).
    private var failed: Set<String> = []

    init(client: EnvironmentClient) {
        self.client = client
        cache.countLimit = 120
        // Encoded bytes, not bitmaps: a picture is at most 10 MiB, a small copy far less.
        cache.totalCostLimit = 96 * 1024 * 1024
    }

    /// The bytes held for a path, with nothing read.
    public func held(_ path: String) -> Data? {
        cache.object(forKey: path as NSString) as Data?
    }

    /// Whether a read of the path failed on this socket.
    public func didFail(_ path: String) -> Bool { failed.contains(path) }

    /// The bytes of a path: from memory, else one read shared by every caller. nil when the read fails or what
    /// came is no data URL.
    public func read(_ path: String) async -> Data? {
        if let hit = held(path) { return hit }
        if failed.contains(path) { return nil }
        if let out = reads[path] { return await out.value }
        let task = Task { [weak self] () -> Data? in
            guard let client = self?.client,
                  let url = try? await client.request(Methods.AttachmentRead.self, .init(path: path))
            else { return nil }
            return LookRules.dataURLBytes(url)
        }
        reads[path] = task
        let data = await task.value
        reads[path] = nil
        if let data {
            cache.setObject(data as NSData, forKey: path as NSString, cost: data.count)
        } else {
            failed.insert(path)
        }
        return data
    }

    /// A new socket: a read that failed while the host was away is made again.
    public func forgetFailures() {
        failed.removeAll()
    }
}
