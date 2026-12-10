import Foundation
import TempCodeContract

/// One computer being driven now, on one connected host (`ComputerTile` in src/renderer/src/lib/computers.ts): the
/// phone's Computers list draws one per live session.
public struct ComputerTile: Identifiable, Equatable, Sendable {
    /// the host and the thread, as one key
    public let id: String
    public let host: String
    public let threadId: String
    /// the thread's title, as the thread list says it
    public let title: String
    /// what it is doing now, in the step's own words; nil between calls and while he drives
    public let doing: String?
    /// where it runs, said once: the Mac a box thread drives, else the thread's host
    public let place: String
    /// he drives this page himself
    public let driving: Bool
    /// when it acted last, epoch ms: the tiles run newest first
    public let lastCallAt: Int
    /// its name on its host, which outlives a session: `browser:<pane>`, `vm:windows`, `window:<thread>`
    public let computer: String
    /// a page of the box's browser, which a Work pane holds
    public let browser: Bool
    /// the thread whose pane holds that browser
    public let pane: String
    /// nothing drives it now: the box's page after its last act, still there to watch and take over
    public let idle: Bool

    /// He can take over this computer from its picture: the box's browser's page and the Windows VM. A Mac's or a PC's
    /// own window takes no input (`canTakeOver` in src/renderer/src/lib/computers.ts).
    public var drivable: Bool { browser || computer.hasPrefix("vm:") }

    /// The name the host knows its wheel by (`driveName`, computer/drive.ts): a browser tile's pane's page.
    public var driveName: String { computer.hasPrefix("window:") ? "browser:\(pane)" : computer }
}

public enum ComputerTiles {
    public static func tileId(_ host: String, _ threadId: String) -> String { "\(host)\n\(threadId)" }

    /// The Work browser's bundle (`BOX_BROWSER_BUNDLE` in src/renderer/src/lib/computerSessions.ts).
    public static let boxBrowserBundle = "org.chromium.Chromium"

    /// The host a bridge key names (`macComputerKey` in contract-maccomputer.ts: `env_…:thread`), or nil.
    static func bridgedFrom(_ threadId: String) -> String? {
        guard let colon = threadId.firstIndex(of: ":") else { return nil }
        let env = String(threadId[..<colon])
        let tail = threadId[threadId.index(after: colon)...]
        let idChars = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
        guard env.hasPrefix("env_"), env.count == 26, env.dropFirst(4).unicodeScalars.allSatisfy(idChars.contains), !tail.isEmpty else { return nil }
        return env
    }

    /// The tiles, the one that acted last first (`computerTiles`). A session a box thread drives on a Mac is on both
    /// hosts' rows when the phone reaches both: the box's under the thread, the Mac's under the bridge's key. It is one
    /// tile, the box's: the Mac's row is dropped while the box it names is one of the phone's hosts.
    public static func tiles(
        byHost: [String: [ComputerSessionRow]],
        titleOf: (String, String) -> String?,
        nameOf: (String) -> String,
        paneOf: (String, String) -> String = { _, thread in thread }
    ) -> [ComputerTile] {
        var tiles: [ComputerTile] = []
        for (host, rows) in byHost {
            for row in rows {
                if let box = bridgedFrom(row.threadId), box != host, byHost[box] != nil { continue }
                let owner = row.driver == "owner"
                tiles.append(ComputerTile(
                    id: tileId(host, row.threadId),
                    host: host,
                    threadId: row.threadId,
                    title: titleOf(host, row.threadId) ?? row.apps.first?.window ?? row.apps.first?.name ?? "Untitled",
                    doing: owner ? nil : row.running?.words,
                    place: row.macName ?? nameOf(host),
                    driving: owner,
                    lastCallAt: row.lastCallAt,
                    computer: row.computer ?? "window:\(row.threadId)",
                    browser: row.macPeer == nil && row.apps.contains { $0.bundleId == boxBrowserBundle },
                    pane: paneOf(host, row.threadId),
                    idle: row.idle == true
                ))
            }
        }
        return tiles.sorted { $0.lastCallAt != $1.lastCallAt ? $0.lastCallAt > $1.lastCallAt : $0.id < $1.id }
    }

    /// The tile a full screen opened on `threadId` shows now: that thread's, else the browser page of its pane. Take
    /// Over moves a page's row from the thread that drove it to the pane's own thread, and the full screen opened before
    /// it is still looking at that page (`findComputer`).
    public static func find(_ tiles: [ComputerTile], host: String, threadId: String, pane: String) -> ComputerTile? {
        tiles.first { $0.id == tileId(host, threadId) } ?? tiles.first { $0.browser && $0.host == host && $0.pane == pane }
    }
}

/// What the Computers list says with no computer in use, by its hosts (docs/IOS-DESIGN.md "A job's small places"): a
/// failed read is that host's failed-read row, a first read is a wait, hosts that are all away are named, and the rest
/// is idle, naming the ones away.
public enum ComputersState: Equatable, Sendable {
    /// A connected host's read failed: its failed-read row says so, and the list claims no idle.
    case failed
    /// A connected host has not said yet.
    case reading
    /// No Work host is connected: these, by name.
    case away([String])
    /// Every connected host said none is in use; the hosts away, by name, if any.
    case idle(away: [String])

    /// One Work host as the list reads it.
    public struct Host: Sendable {
        public var name: String
        /// a live socket to it
        public var linked: Bool
        /// it answered or pushed its computers this run
        public var read: Bool
        /// why its last read failed, until one lands
        public var failure: String?
        public init(name: String, linked: Bool, read: Bool, failure: String? = nil) {
            self.name = name
            self.linked = linked
            self.read = read
            self.failure = failure
        }
    }

    public static func of(_ hosts: [Host]) -> ComputersState {
        let away = hosts.filter { !$0.linked }.map(\.name)
        let linked = hosts.filter(\.linked)
        if linked.isEmpty, !away.isEmpty { return .away(away) }
        if linked.contains(where: { $0.failure != nil }) { return .failed }
        if linked.contains(where: { !$0.read }) { return .reading }
        return .idle(away: away)
    }

    /// The Work hosts away, named under live tiles in one quiet line, so a list that shows one computer's tiles
    /// never reads as every computer's ("Mac is offline.").
    public static func away(_ hosts: [Host]) -> [String] {
        hosts.filter { !$0.linked }.map(\.name)
    }

    /// A failed host's row: what did not load, then why in Work's words (`readComputers`), the host named once
    /// ("Computers did not load. The box did not answer. …"), and by the lead where the words do not name it.
    public static func failedLine(_ host: String, failure: String) -> String {
        failure.localizedCaseInsensitiveContains(host)
            ? "Computers did not load. \(failure)"
            : "Computers on \(host) did not load. \(failure)"
    }

    /// The computers away, said once in their one state's words (`awaySentence`, the desktop's `awayWords`): "The box
    /// is offline", "Mac mini is asleep and the box is offline". One Work counts away whose own link still reads open
    /// is said offline.
    public static func awayWords(_ hosts: [HostState]) -> String {
        let away = hosts.map { $0.link.takesWork ? HostState(name: $0.name, link: .offline(since: nil, why: nil)) : $0 }
        return awaySentence(away) ?? ""
    }

    /// "The box", "The box and Mac": the hosts named in one line.
    public static func names(_ hosts: [String]) -> String {
        guard let last = hosts.last else { return "" }
        return hosts.count == 1 ? last : "\(hosts.dropLast().joined(separator: ", ")) and \(last)"
    }
}
