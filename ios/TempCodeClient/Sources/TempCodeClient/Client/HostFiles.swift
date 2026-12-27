import Foundation
import TempCodeContract

/// Why a page or a file of a thread is not on screen, in words he can act on.
public enum HostFileProblem: Error, Sendable, Hashable {
    /// The computer cannot be reached now; the reader asks again by itself once it is back.
    case away(HostState)
    /// The computer, or the box on the way to it, runs a Docket too old for this read.
    case needsNewest(String)
    case missing(String)
    /// Outside the folders this phone's key may read there.
    case outside(String)
    case folder
    case tooLarge(Double)
    case said(String)

    /// The one line a row or a page says.
    public var words: String {
        switch self {
        case .away(let state): state.words().sentence
        case .needsNewest(let host): "\(nameAtStart(host)) needs the newest Docket to show this"
        case .missing(let host): "It is not on \(nameInLine(host))"
        case .outside(let host): "It is outside the folders \(nameInLine(host)) shows \(ThisDevice.thisPhone)"
        case .folder: "This is a folder"
        case .tooLarge(let size): "Too large to open here (\(Self.megabytes(size)))"
        case .said(let words): words
        }
    }

    /// The computer coming back may be all it takes.
    public var waitsForLink: Bool {
        if case .away = self { true } else { false }
    }

    static func megabytes(_ size: Double) -> String {
        ByteCountFormatStyle(style: .file).format(Int64(size))
    }
}

/// Some of a file's bytes, and the size of the whole.
public struct HostFilePart: Sendable, Hashable {
    public let bytes: Data
    public let size: Double
}

/// The live page of an HTML file: the token its own files are read by, its address under its root, and whether its
/// computer lets it use the web.
public struct LivePage: Sendable, Hashable {
    public let token: String
    public let path: String
    public let web: Bool
}

/// The files of a thread, read from the computer they are on (docs/agents/ios-client.md "Files anywhere").
///
/// One rule for every kind: the read goes over this client's own socket, which for a computer behind the box is that
/// computer's lane. The box's `/asset` address serves the box's own files alone, so nothing of another computer is asked there.
extension EnvironmentClient {
    /// Whether a read asked now would be answered. A sleeping computer's lane stays open (the box refuses each read), so
    /// the socket alone does not say when it is back.
    public var isUp: Bool { hostState.link.takesWork }

    /// The most one read asks for: small enough that a reply streaming on the same socket is not held behind it.
    nonisolated static let filePart = 512 * 1024

    /// Part of a file by its path. `attachment.readRange` reads any file inside the fence and is carried to every
    /// computer since 1.0.572; a picture in the host's scratch folder is outside that fence and inside `fs.media`'s.
    public func filePart(_ path: String, offset: Int, length: Int) async throws(HostFileProblem) -> HostFilePart {
        do {
            let part = try await request(Methods.AttachmentReadRange.self, .init(path: path, offset: offset, length: length))
            return try Self.part(part.dataBase64, size: part.size)
        } catch let error as TransportError where error.isOutsideFence {
            return try await mediaPart(path, offset: offset, length: length)
        } catch {
            throw problem(error)
        }
    }

    private func mediaPart(_ path: String, offset: Int, length: Int) async throws(HostFileProblem) -> HostFilePart {
        do {
            guard let media = try await request(Methods.FsMedia.self, .init(path: path)),
                  let token = URL(string: media.url)?.pathComponents.dropFirst().first,
                  let range = try await request(Methods.MediaRead.self, .init(token: token, offset: offset, length: length))
            else { throw HostFileProblem.outside(environment.name) }
            return try Self.part(range.dataBase64, size: range.size)
        } catch {
            throw problem(error)
        }
    }

    /// The whole file, a part at a time and three at once, so a far computer's round trip is not paid for every part.
    public func file(_ path: String, limit: Int, progress: ((Double) -> Void)? = nil) async throws(HostFileProblem) -> Data {
        let first = try await filePart(path, offset: 0, length: Self.filePart)
        guard first.size <= Double(limit) else { throw .tooLarge(first.size) }
        let size = Int(first.size)
        guard first.bytes.count < size else { return first.bytes }
        progress?(Double(first.bytes.count) / Double(size))
        do {
            return try await withThrowingTaskGroup(of: (Int, Data).self) { group in
                var parts = [0: first.bytes]
                var next = first.bytes.count
                let step = max(1, first.bytes.count)
                func ask() {
                    guard next < size else { return }
                    let offset = next
                    next += step
                    group.addTask { (offset, try await self.filePart(path, offset: offset, length: min(step, size - offset)).bytes) }
                }
                for _ in 0 ..< 3 { ask() }
                var have = first.bytes.count
                while let (offset, bytes) = try await group.next() {
                    parts[offset] = bytes
                    have += bytes.count
                    progress?(Double(have) / Double(size))
                    ask()
                }
                var whole = Data(capacity: size)
                for offset in parts.keys.sorted() { whole.append(parts[offset]!) }
                // The file was written while it was read: half of each is neither.
                guard whole.count == size else { throw HostFileProblem.said("The file changed while it opened") }
                return whole
            }
        } catch {
            throw problem(error)
        }
    }

    /// A page an agent drew. The paired computer answers its `/asset/page` address with this phone's key; another
    /// computer's page is read on its own lane, which 1.0.574 was the first to carry.
    public func page(_ render: HtmlRender) async throws(HostFileProblem) -> String {
        do {
            if environment.isRelayed {
                return try await request(Methods.PageRead.self, .init(sessionId: render.sessionId, pageId: render.pageId)).html
            }
            guard let request = assetRequest(host: "page", path: render.assetPath) else { throw HostFileProblem.away(hostState) }
            let (data, response) = try await URLSession.shared.data(for: request)
            switch (response as? HTTPURLResponse)?.statusCode {
            case 200: return String(decoding: data, as: UTF8.self)
            case 404: throw HostFileProblem.said("This page is no longer on \(nameInLine(environment.name))")
            default: throw HostFileProblem.said("\(nameAtStart(environment.name)) could not show this page")
            }
        } catch {
            throw problem(error)
        }
    }

    /// An HTML file as its live page.
    public func livePage(_ path: String, cwd: String?) async throws(HostFileProblem) -> LivePage {
        do {
            guard let page = try await request(Methods.FsPage.self, .init(path: path, cwd: cwd)) else { throw HostFileProblem.missing(environment.name) }
            return LivePage(token: page.token, path: page.path, web: page.web)
        } catch {
            throw problem(error)
        }
    }

    /// One of a live page's own files, whole; nil when the page may not read it. The host judges every address.
    public func livePageFile(_ page: LivePage, at address: String) async -> (bytes: Data, mime: String)? {
        var whole = Data()
        var mime = ""
        while true {
            guard let part = try? await request(Methods.FsPagePart.self, .init(token: page.token, at: address, offset: whole.count, length: Self.filePart)) else { return nil }
            if part.redirect == true { return address.hasSuffix("/") ? nil : await livePageFile(page, at: address + "/") }
            guard let text = part.dataBase64, let bytes = Data(base64Encoded: text), let size = part.size, size <= Double(Self.livePageFileMost) else { return nil }
            if whole.isEmpty { mime = part.mime ?? "application/octet-stream" }
            whole.append(bytes)
            if bytes.isEmpty || Double(whole.count) >= size { return (whole, mime) }
        }
    }

    nonisolated private static let livePageFileMost = 64 * 1024 * 1024

    nonisolated private static func part(_ text: String, size: Double) throws -> HostFilePart {
        guard let bytes = Data(base64Encoded: text) else { throw HostFileProblem.said(ActionError.plainFallback) }
        return HostFilePart(bytes: bytes, size: size)
    }

    /// What a failed read says. The link's own state comes first: a read cut by a computer going to sleep says that.
    public func problem(_ error: any Error) -> HostFileProblem {
        if let known = error as? HostFileProblem { return known }
        if case .decoding? = error as? TransportError { return .needsNewest(environment.name) }
        guard case .server(_, let message)? = error as? TransportError else {
            return .away(hostState.link == .online ? HostState(name: environment.name, platform: environment.platform, link: .trying(first: false, retryAt: nil)) : hostState)
        }
        return HostFileProblem(host: hostState, message: message)
    }
}

extension HostFileProblem {
    /// A host's refusal, read: the box's word that a computer is away, a method one of them does not know or carry yet
    /// (an older Docket), the fence, a file that is not there.
    init(host: HostState, message: String) {
        if let refusal = RelayRefusal(message: message) {
            self = switch refusal.kind {
            case .asleep: .away(HostState(name: host.name, platform: host.platform, link: .asleep))
            case .unreachable, .linkDown: .away(HostState(name: host.name, platform: host.platform, link: .offline(since: nil, why: nil)))
            case .locked: .away(HostState(name: host.name, platform: host.platform, link: .locked))
            }
        } else if message.isOutsideFence {
            self = .outside(host.name)
        } else if Self.isOlder(message) {
            // Every read here needs `read` alone, which each key has: a host that asks for more, or does not know the
            // call or carry it, is older than it.
            self = .needsNewest(host.name)
        } else if message.contains(/\bENOENT\b|\bENOTDIR\b/) {
            self = .missing(host.name)
        } else if message.contains(/Not a file|\bEISDIR\b/) {
            self = .folder
        } else {
            self = .said(message)
        }
    }
}

extension HostFileProblem {
    /// A refusal only a Docket from before the call gives.
    public static func isOlder(_ message: String) -> Bool { ["forbidden", "bad request", "unknown method"].contains { message.lowercased().hasPrefix($0) } }
}

extension String {
    /// The path fence's refusal (server/remote/fence.ts).
    fileprivate var isOutsideFence: Bool { hasPrefix("forbidden") && contains("outside app-managed roots") }
}

extension TransportError {
    fileprivate var isOutsideFence: Bool {
        if case .server(_, let message) = self { message.isOutsideFence } else { false }
    }
}

/// One thing in a folder of a thread's computer.
public struct HostFolderRow: Sendable, Hashable, Identifiable {
    public let name: String
    public let path: String
    public let isFolder: Bool
    /// nil where the host's list does not say.
    public let size: Double?
    public var id: String { path }

    /// Folders first, then names as the system sorts them.
    static func ordered(_ rows: [HostFolderRow]) -> [HostFolderRow] {
        rows.sorted { a, b in a.isFolder != b.isFolder ? a.isFolder : a.name.localizedStandardCompare(b.name) == .orderedAscending }
    }

    /// The one level at `folder` of a whole listing under it, whose names are relative to it.
    static func level(_ files: [String], folder: String) -> [HostFolderRow] {
        var folders: Set<String> = []
        var rows: [HostFolderRow] = []
        for file in files {
            let steps = file.split { $0 == "/" || $0 == "\\" }
            guard let first = steps.first.map(String.init) else { continue }
            if steps.count > 1 {
                if folders.insert(first).inserted { rows.append(HostFolderRow(name: first, path: HostPath.join(folder, first), isFolder: true, size: nil)) }
            } else {
                rows.append(HostFolderRow(name: first, path: HostPath.join(folder, first), isFolder: false, size: nil))
            }
        }
        return ordered(rows)
    }
}

/// A path as its computer spells it: Windows' with its drive and backslashes, any other with slashes.
public enum HostPath {
    public static func isWindows(_ path: String) -> Bool { path.firstMatch(of: /^[A-Za-z]:[\\\/]/) != nil }

    public static func join(_ folder: String, _ name: String) -> String {
        let mark = isWindows(folder) ? "\\" : "/"
        return folder.hasSuffix(mark) ? folder + name : folder + mark + name
    }

    /// The folder a file lies in; nil for a bare name.
    public static func folder(of path: String) -> String? {
        guard let cut = path.lastIndex(where: { $0 == "/" || $0 == "\\" }) else { return nil }
        return cut == path.startIndex ? "/" : String(path[..<cut])
    }

    /// `path` as steps under `root`; nil when it lies outside.
    static func under(_ path: String, _ root: String) -> String? {
        let whole = ProjectPairs.normalize(path.replacing("\\", with: "/")), top = ProjectPairs.normalize(root.replacing("\\", with: "/"))
        if whole == top { return "" }
        guard whole.hasPrefix(top + "/") else { return nil }
        return String(whole.dropFirst(top.count + 1))
    }

    /// Whether a computer could hold the path at all: a drive path is a Windows computer's, any other never is.
    static func couldHold(_ path: String, platform: String?) -> Bool {
        guard let platform, platform != "unknown" else { return true }
        return isWindows(path) == (platform == "win32")
    }

    /// The computers to ask for a linked file, in order: the one its address names, the thread's own, then his others.
    public static func askOrder(_ file: LinkedFile, threadHost: String, computers: [(id: String, name: String, platform: String?)]) -> [String] {
        let named = file.computer.flatMap { word in computers.first { HostName.slug($0.name) == word || $0.id.lowercased() == word } }
        let ids = [named?.id, threadHost].compactMap(\.self) + computers.filter { couldHold(file.path, platform: $0.platform) }.map(\.id)
        var seen: Set<String> = []
        return ids.filter { seen.insert($0).inserted }
    }
}

extension EnvironmentClient {
    /// A folder's own rows. Inside a project the host lists the one level; elsewhere in the fence it lists the files
    /// under it, and the level is read off their names.
    public func folder(_ path: String) async throws(HostFileProblem) -> [HostFolderRow] {
        do {
            let homes = projects.compactMap { project in HostPath.under(path, project.cwd).map { (project.id, $0) } }
            if let (project, dir) = homes.min(by: { $0.1.count < $1.1.count }) {
                let entries = try await request(Methods.FsList.self, .init(projectId: project, dir: dir))
                return HostFolderRow.ordered(entries.map { HostFolderRow(name: $0.name, path: HostPath.join(path, $0.name), isFolder: $0.kind == .dir, size: $0.kind == .dir ? nil : $0.size) })
            }
            return HostFolderRow.level(try await request(Methods.FsProjectFiles.self, .init(cwd: path)).map(\.relative), folder: path)
        } catch {
            throw problem(error)
        }
    }
}
