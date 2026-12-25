import Foundation
import Observation
import TempCodeContract

/// Paths on a server, as the desktop's files screen says them (src/renderer/src/surfaces/servers/files/paths.ts): `/`
/// between names on every machine.
public enum ServerPath {
    public static func join(_ folder: String, _ name: String) -> String { folder.hasSuffix("/") ? folder + name : "\(folder)/\(name)" }

    public static func name(_ path: String) -> String {
        path.split(separator: "/").last.map(String.init) ?? path
    }

    /// The way down to a folder, its top first.
    public static func crumbs(_ folder: String) -> [(name: String, path: String)] {
        var at = folder.hasPrefix("/") ? "/" : ""
        var out: [(name: String, path: String)] = at.isEmpty ? [] : [("/", "/")]
        for part in folder.split(separator: "/") {
            at = at.isEmpty ? String(part) : join(at, String(part))
            out.append((String(part), at))
        }
        return out
    }

    /// A name no row has yet: "photo 2.jpg" where "photo.jpg" is taken.
    public static func free(_ name: String, among taken: Set<String>) -> String {
        guard taken.contains(name) else { return name }
        let dot = name.lastIndex(of: ".").flatMap { $0 == name.startIndex ? nil : $0 } ?? name.endIndex
        for n in 2... {
            let next = "\(name[..<dot]) \(n)\(name[dot...])"
            if !taken.contains(next) { return next }
        }
        return name
    }

    /// Why a name cannot be one; nil when it can.
    public static func problem(_ name: String) -> String? {
        if name.isEmpty { return "Type a name." }
        if name == "." || name == ".." || name.contains("/") || name.contains("\0") { return "A name cannot hold a slash." }
        return nil
    }
}

/// What a server's file is, by its name (rows.ts there).
public enum ServerFileKind {
    private static let kinds: [(FileEntry.Kind, String)] = [
        (.document, "docx doc odt rtf docm"), (.sheet, "xlsx xlsm csv xls ods tsv xlsb"), (.deck, "pptx ppt pps ppsx odp key pptm"), (.pdf, "pdf"),
        (.picture, "png jpg jpeg gif webp avif heic heif tif tiff bmp psd svg ico"), (.video, "mp4 m4v mov webm mkv mxf avi mts m2ts ogv"),
        (.audio, "wav mp3 m4a aac flac ogg opus wma aiff amr"), (.archive, "zip tar gz tgz 7z rar xz bz2 zst deb rpm dump jar iso"),
        (.text, "md markdown txt json xml html htm log yaml yml toml ini css js jsx ts tsx py rb go rs java c h cpp sh sql conf cfg cnf config env properties service timer socket rules list lock bash zsh fish php pl lua kt swift cs scss less vue svelte graphql proto tf hcl gradle crt pem pub csr diff patch pid out err"),
    ]
    private static let byExtension: [String: FileEntry.Kind] = Dictionary(kinds.flatMap { kind, names in names.split(separator: " ").map { (String($0), kind) } }, uniquingKeysWith: { first, _ in first })

    public static func isFolder(_ file: ServerFile) -> Bool { file.kind == .folder || (file.kind == .link && file.leadsTo == .folder) }

    public static func of(_ file: ServerFile) -> FileEntry.Kind { isFolder(file) ? .folder : of(name: file.name) }

    public static func of(name: String) -> FileEntry.Kind {
        guard let dot = name.lastIndex(of: "."), dot != name.startIndex else { return name.hasPrefix(".") ? .text : .other }
        return byExtension[name[name.index(after: dot)...].lowercased()] ?? (isLog(name) ? .text : .other)
    }

    /// A file that grows at its end: shown from there, and followed.
    public static func isLog(_ name: String) -> Bool {
        name.firstMatch(of: /(?i)\.log(\.\d+)?$|^(syslog|messages|dmesg|auth|kern|catalina\.out)(\.\d+)?$/) != nil
    }

    /// Quick Look has a view for it; the rest is read as text.
    public static func looks(_ kind: FileEntry.Kind) -> Bool {
        switch kind {
        case .document, .sheet, .deck, .pdf, .picture, .video, .audio: true
        case .folder, .text, .archive, .form, .other, .unknown: false
        }
    }
}

/// A server's file as text an editor takes, and back to the bytes it was: the port of src/shared/servers/text.ts. A
/// file with Windows' line ends, or a mark of its encoding at the start, keeps them.
public struct ServerText: Hashable, Sendable {
    public enum Ends: Hashable, Sendable { case unix, windows, mixed }

    public var text: String
    public let ends: Ends
    public let mark: Bool

    /// nil for what is no UTF-8 text: a picture, a program.
    public init?(_ bytes: Data) {
        let mark = bytes.starts(with: [0xef, 0xbb, 0xbf])
        guard let text = String(validating: mark ? bytes.dropFirst(3) : bytes[...], as: UTF8.self), !text.utf8.contains(0) else { return nil }
        self.mark = mark
        // counted in bytes: a Character holds \r\n as one
        var windows = 0, all = 0, last: UInt8 = 0
        for byte in text.utf8 {
            if byte == 10 {
                all += 1
                if last == 13 { windows += 1 }
            }
            last = byte
        }
        ends = windows == 0 ? .unix : windows < all ? .mixed : .windows
        self.text = ends == .windows ? text.replacing("\r\n", with: "\n") : text
    }

    /// The bytes to save, with the line ends and the mark the file had.
    public func bytes(_ typed: String) -> Data {
        let ended = ends == .windows ? typed.replacing("\r\n", with: "\n").replacing("\n", with: "\r\n") : typed
        return (mark ? Data([0xef, 0xbb, 0xbf]) : Data()) + Data(ended.utf8)
    }
}

/// One folder of a server as the phone shows it: the service's pages gathered and put in order, folders first.
@MainActor @Observable
public final class ServerFolder {
    public struct Upload: Identifiable, Hashable, Sendable {
        public let id: UUID
        public let name: String
        public var failed: String?
    }

    /// nil until the first rows are here.
    public private(set) var files: [ServerFile]?
    /// The folder's real path; what he asked for until it is known.
    public private(set) var path: String
    public private(set) var failed: String?
    /// The folder holds more than one listing gives.
    public private(set) var cut = false
    public private(set) var uploads: [Upload] = []

    public let serverId: String
    private let store: ServersStore
    private var round = 0

    init(serverId: String, path: String, store: ServersStore) {
        self.serverId = serverId
        self.path = path
        self.store = store
    }

    /// Reads it again; what shows stays until the answer.
    public func load() async {
        round += 1
        let mine = round
        do {
            var got: [ServerFile] = []
            var next: String?
            repeat {
                let page = try await store.call(Methods.ServersFilesList.self, .init(serverId: serverId, folder: path, pages: true, next: next))
                guard mine == round else { return }
                got += page.files
                next = page.next
                if path != page.folder { path = page.folder }
                cut = page.more && page.next == nil
                // the first rows show at once; a folder read before keeps its rows until all are here
                if files == nil || next == nil { put(got) }
            } while next != nil
            failed = nil
        } catch is CancellationError {
        } catch {
            if mine == round { failed = ServersError.line(error) }
        }
    }

    private func put(_ got: [ServerFile]) {
        let next = Self.ordered(got)
        if next != files { files = next }
    }

    nonisolated static func ordered(_ files: [ServerFile]) -> [ServerFile] {
        files.sorted { a, b in
            let (x, y) = (ServerFileKind.isFolder(a), ServerFileKind.isFolder(b))
            return x == y ? a.name.localizedStandardCompare(b.name) == .orderedAscending : x
        }
    }

    // MARK: - what he does in it

    public func make(folder name: String) async throws { try await change(.folder(.init(at: ServerPath.join(path, name)))) }
    public func rename(_ file: ServerFile, to name: String) async throws { try await change(.move(.init(from: ServerPath.join(path, file.name), to: ServerPath.join(path, name)))) }
    /// `all`: a folder goes with everything in it, and he was told.
    public func delete(_ file: ServerFile) async throws { try await change(.delete(.init(at: [ServerPath.join(path, file.name)], all: true))) }

    private func change(_ change: Methods.ServersFilesChange.Params.Change) async throws {
        _ = try await store.call(Methods.ServersFilesChange.self, .init(serverId: serverId, change: change))
        await load()
    }

    /// The most one write carries (`SERVERS_EDIT_MAX_BYTES`).
    public nonisolated static let largest = 8 * 1024 * 1024
    public nonisolated static let tooLarge = ServersError(code: "too-large", words: "It is over 8 MB. Copy it with Docket on your computer.")

    /// Puts a file of the phone's in this folder, under a name nothing there has. Its row shows until it is there.
    public func upload(_ name: String, _ bytes: @escaping () async throws -> Data) async {
        let row = Upload(id: UUID(), name: ServerPath.free(name, among: Set((files ?? []).map(\.name) + uploads.map(\.name))))
        uploads.append(row)
        do {
            let data = try await bytes()
            guard data.count <= Self.largest else { throw Self.tooLarge }
            _ = try await store.call(Methods.ServersFilesWrite.self, .init(serverId: serverId, file: ServerPath.join(path, row.name), data: data.base64EncodedString(), base: nil))
            await load()
            dismiss(row.id)
        } catch {
            if let at = uploads.firstIndex(where: { $0.id == row.id }) { uploads[at].failed = ServersError.line(error) }
        }
    }

    public func dismiss(_ id: UUID) { uploads.removeAll { $0.id == id } }
}

public extension ServersStore {
    /// A folder he had open is there at once when he comes back to it.
    func folder(_ path: String, on serverId: String) -> ServerFolder {
        let key = "\(serverId)\n\(path)"
        if let kept = folders[key] { return kept }
        let made = ServerFolder(serverId: serverId, path: path, store: self)
        if folders.count >= 40 { folders.removeAll() }
        folders[key] = made
        return made
    }

    /// A whole file, in pieces of one version. `told` hears how much is here, from 0 to 1.
    func whole(_ file: String, on serverId: String, most: Int, told: (Double) -> Void = { _ in }) async throws -> Data {
        var out = Data()
        var version: String?
        while true {
            let piece = try await call(Methods.ServersFilesRead.self, .init(serverId: serverId, file: file, offset: out.count))
            guard piece.size <= most else { throw ServersError(code: "too-large", words: "It is \(FilesRules.size(Int64(piece.size))): too large to open on \(ThisDevice.thePhone).") }
            guard version == nil || version == piece.version, let bytes = Data(base64Encoded: piece.data) else { throw OriginalFiles.Failure.changed }
            version = piece.version
            out += bytes
            told(piece.size == 0 ? 1 : Double(out.count) / Double(piece.size))
            if out.count >= piece.size { return out }
            if bytes.isEmpty { throw OriginalFiles.Failure.short }
            try Task.checkCancellation()
        }
    }
}

/// A copy between machines, as its row says it: the port of copyWords.ts there.
public enum CopyWords {
    public static func name(_ copy: ServerTransfer) -> String {
        guard let first = copy.from.first.flatMap(path) else { return "A copy" }
        return copy.from.count == 1 ? ServerPath.name(first) : "\(ServerPath.name(first)) and \(copy.from.count - 1) more"
    }

    private static func path(_ place: TransferPlace) -> String? {
        switch place {
        case .server(let at): at.file
        case .computer(let at): at.file
        case .unknown: nil
        }
    }

    public static func route(_ copy: ServerTransfer, servers: [ServerRow], computer: (String) -> String?) -> String {
        func place(_ place: TransferPlace?) -> String {
            switch place {
            case .server(let at)?: servers.first { $0.id == at.serverId }?.name ?? "a server that is gone"
            case .computer(let at)?: computer(at.env) ?? "another computer"
            case .unknown?, nil: "somewhere else"
            }
        }
        let (from, to) = (place(copy.from.first), place(copy.to))
        // two servers that do not reach each other; a small file always goes this way, and says nothing
        let round = copy.route == .through && copy.routeWhy?.isEmpty == false
        return from == to ? "on \(to)" : "\(from) to \(to)\(round ? ", through Docket" : "")"
    }

    public static func touches(_ copy: ServerTransfer, _ serverId: String) -> Bool {
        (copy.from + [copy.to]).contains { if case .server(let at) = $0 { at.serverId == serverId } else { false } }
    }

    public static func over(_ copy: ServerTransfer) -> Bool { copy.state == .done || copy.state == .failed || copy.state == .stopped }

    /// Newest first, with what still moves or asks above what ended.
    public static func ordered(_ all: [ServerTransfer]) -> [ServerTransfer] {
        all.sorted { over($0) == over($1) ? $0.startedAt > $1.startedAt : !over($0) }
    }

    public static func fraction(_ copy: ServerTransfer) -> Double? {
        copy.totalBytes.map { $0 == 0 ? 1 : min(1, Double(copy.bytes) / Double($0)) }
    }

    /// A bar moves only while bytes do.
    public static func moves(_ copy: ServerTransfer) -> Bool { copy.state == .running && copy.error == nil && copy.totalBytes != nil }

    public static func left(_ copy: ServerTransfer) -> String {
        guard let total = copy.totalBytes, let speed = copy.bytesPerSecond, speed > 0 else { return "" }
        let s = Int((Double(max(0, total - copy.bytes)) / Double(speed)).rounded(.up))
        if s < 60 { return "\(max(1, s)) s left" }
        if s < 3600 { return "\((s + 59) / 60) min left" }
        return s < 86_400 ? "\(s / 3600) h \(s % 3600 / 60) min" : "over a day"
    }

    public static func line(_ copy: ServerTransfer) -> String {
        switch copy.state {
        case .running: copy.error.map { "Waiting. \($0)" } ?? "Copying"
        case .queued: "Waiting"
        case .waiting: "An agent asks to copy"
        case .clash: clash(copy)
        case .paused: fraction(copy).map { "Paused at \(Int($0 * 100))%" } ?? "Paused"
        case .failed: copy.error ?? "Failed"
        case .stopped: "Stopped"
        case .done: copy.error ?? "Copied, \(FilesRules.size(Int64(copy.bytes)))"
        case .unknown(let word): word
        }
    }

    /// The names that are taken where it goes.
    public static func clash(_ copy: ServerTransfer) -> String {
        copy.clashes.count == 1 ? "“\(copy.clashes[0])” is already there" : "\(copy.clashes.count >= 100 ? "100 or more" : "\(copy.clashes.count)") names are already there"
    }
}
