import Foundation

/// A file a reply names: its whole path as the thread's computer spells it.
public struct LinkedFile: Sendable, Hashable, Codable {
    public var path: String
    public var line: Int?
    /// The computer the address itself names (`file://macbook-pro/Users/…`), as its slug.
    public var computer: String?

    public init(path: String, line: Int? = nil, computer: String? = nil) {
        self.path = path
        self.line = line
        self.computer = computer
    }

    public var name: String { FileKind.name(of: path) }
}

/// What a tap on a link in a reply opens. The desktop's rules (src/renderer/src/lib/paths.ts `parseLinkHref`,
/// lib/threadMentions.ts), so a link leads to the same thing on both.
public enum LinkTarget: Sendable, Hashable {
    case web(URL)
    /// `mailto:`, `tel:`: the system's own app.
    case system(URL)
    case thread(String)
    case file(LinkedFile)
    /// An address no tap can follow here: it does nothing.
    case nothing

    static let threadPrefix = "#thread:"
    /// Marks an address the parse of a reply wrote itself: inline code that names a file, a picture's address.
    static let filePrefix = "#docket-file:"

    /// `cwd` is the thread's folder: a name alone is read against it.
    public init(_ url: URL, cwd: String?) {
        self.init(address: url.relativeString, cwd: cwd)
    }

    public init(address: String, cwd: String?) {
        let address = address.trimmingCharacters(in: .whitespaces)
        let lower = address.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") {
            self = URL(string: address).map(LinkTarget.web) ?? .nothing
        } else if lower.hasPrefix("mailto:") || lower.hasPrefix("tel:") {
            self = URL(string: address).map(LinkTarget.system) ?? .nothing
        } else if address.hasPrefix(Self.threadPrefix) {
            let id = Self.decoded(String(address.dropFirst(Self.threadPrefix.count)))
            self = id.isEmpty ? .nothing : .thread(id)
        } else {
            let bare = address.hasPrefix(Self.filePrefix) ? String(address.dropFirst(Self.filePrefix.count)) : address
            self = Self.file(bare, cwd: cwd).map(LinkTarget.file) ?? .nothing
        }
    }

    /// `parseLinkHref`: a whole path, `~/…`, `C:\…`, `file://…` with or without a computer's name, and a bare name
    /// against `cwd`, each with its `:12`, `:12:4` or `#L12`.
    static func file(_ href: String, cwd: String?) -> LinkedFile? {
        var path = href
        if path.lowercased().hasPrefix("sandbox:") { path = String(path.dropFirst("sandbox:".count)) }
        var line: Int?
        if let tail = path.firstMatch(of: /(?::(\d+)(?::\d+)?|#L(\d+)(?:-L\d+)?)$/) {
            let isColon = path[tail.range.lowerBound] == ":"
            let before = String(path[..<tail.range.lowerBound])
            // A bare word and a number is another address (`tel:1`, `localhost:3000`), but for the files known by such a name.
            if isColon, before.wholeMatch(of: /[^.\/\\~]+/) != nil, !FileKind.isKnownName(before) { return nil }
            line = (tail.1 ?? tail.2).flatMap { Int($0) }
            path = before
        }
        var computer: String?
        if path.lowercased().hasPrefix("file://") {
            let rest = path.dropFirst("file://".count)
            let host = decoded(String(rest.prefix { $0 != "/" && $0 != "\\" }))
            let after = String(rest.drop { $0 != "/" && $0 != "\\" })
            if host.wholeMatch(of: /[A-Za-z]:|~|\.{1,2}/) != nil {
                path = host + after
            } else {
                path = after.hasPrefix("/~/") ? String(after.dropFirst()) : after
                if !host.isEmpty, host.lowercased() != "localhost" { computer = HostName.slug(host) }
            }
        }
        path = decoded(path).replacing("\\", with: "/")
        if path.firstMatch(of: /^\/[A-Za-z]:\//) != nil { path.removeFirst() }
        guard !path.isEmpty, !path.hasPrefix("#"), !path.hasPrefix("?"), !path.contains("\0"), !path.contains("://") else { return nil }
        let drive = path.firstMatch(of: /^[A-Za-z]:\//) != nil
        if !drive, path.firstMatch(of: /^[A-Za-z][A-Za-z0-9+.-]*:/) != nil { return nil }
        if !drive, !path.hasPrefix("/"), path != "~", !path.hasPrefix("~/") {
            guard let cwd, !cwd.isEmpty else { return nil }
            path = cwd.replacing("\\", with: "/") + "/" + path
        }
        guard let whole = normalized(path, home: home(of: cwd)) else { return nil }
        return LinkedFile(path: whole, line: line, computer: computer)
    }

    /// `~` spelled out and `.` and `..` walked, since a read by range takes a path as it is written.
    private static func normalized(_ path: String, home: String?) -> String? {
        var path = path
        if path == "~" || path.hasPrefix("~/"), let home { path = home + path.dropFirst() }
        let drive = path.firstMatch(of: /^[A-Za-z]:/).map { String($0.output) }
        let body = drive == nil ? path : String(path.dropFirst(2))
        let rooted = body.hasPrefix("/")
        var steps: [Substring] = []
        for step in body.split(separator: "/") where step != "." {
            if step == ".." { _ = steps.popLast() } else { steps.append(step) }
        }
        let joined = steps.joined(separator: "/")
        if let drive { return drive + "\\" + joined.replacing("/", with: "\\") }
        return (rooted ? "/" : "") + joined
    }

    /// The home folder a thread's own folder shows; nil where it lies outside one.
    static func home(of cwd: String?) -> String? {
        guard let cwd = cwd?.replacing("\\", with: "/") else { return nil }
        return cwd.firstMatch(of: /^(?:\/Users\/[^\/]+|\/home\/[^\/]+|\/root|[A-Za-z]:\/Users\/[^\/]+)(?=\/|$)/).map { String($0.output) }
    }

    private static func decoded(_ text: String) -> String { text.removingPercentEncoding ?? text }

    /// The address inline code links to when it names a file, else nil. Narrower than the desktop's, whose code shows a
    /// link only under the pointer: here a link has a colour, so a name wears it only when it can hardly be anything
    /// else. `console.log` and `origin/master` stay code.
    static func inlineCode(_ code: String) -> URL? {
        let text = code.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty, text.count <= 240, !text.contains(where: \.isWhitespace), !text.contains("://") else { return nil }
        let bare = text.replacing(/(?::\d+(?::\d+)?|#L\d+(?:-L\d+)?)$/, with: "")
        guard bare.wholeMatch(of: /[\w@+().,~\/\\:\[\]-]+/) != nil else { return nil }
        let name = FileKind.name(of: bare)
        let ext = FileKind.ext(of: bare)
        let hasFolder = bare.contains("/") || bare.contains("\\")
        let whole = bare.firstMatch(of: /^(?:~\/|\/[^\/]+\/|\.{1,2}\/|[A-Za-z]:[\\\/])/) != nil
        let known = FileKind.isKnownName(name) || FileKind.knownExtensions.contains(ext)
        guard whole || (known && (hasFolder || !FileKind.ambiguousAlone.contains(ext))) else { return nil }
        return fileAddress(text)
    }

    static func fileAddress(_ path: String) -> URL? {
        path.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed).flatMap { URL(string: filePrefix + $0) }
    }
}

/// A computer's name as a link's address says it (src/shared/linkOpens.ts `computerSlug`).
public enum HostName {
    public static func slug(_ name: String) -> String {
        name.decomposedStringWithCompatibilityMapping
            .replacing(/[\u{0300}-\u{036f}'’‘]/, with: "")
            .lowercased()
            .replacing(/[^a-z0-9]+/, with: "-")
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    }
}

/// How the phone shows a file, by its name (src/shared/linkOpens.ts).
public enum FileKind: Sendable, Hashable {
    case picture, clip, sound, pdf, page, office, text
    /// The name does not say: its first bytes do.
    case unknown

    public init(path: String) {
        let ext = Self.ext(of: path)
        self = if Self.pictures.contains(ext) { .picture }
        else if Self.clips.contains(ext) { .clip }
        else if Self.sounds.contains(ext) { .sound }
        else if ext == "pdf" { .pdf }
        else if ["html", "htm", "xhtml"].contains(ext) { .page }
        else if Self.documents.contains(ext) { .office }
        else if Self.texts.contains(ext) || Self.isKnownName(Self.name(of: path)) { .text }
        else { .unknown }
    }

    static let pictures = words("png jpg jpeg gif webp svg bmp ico avif heic heif tif tiff")
    static let clips = words("mp4 m4v mov webm mkv ogv")
    static let sounds = words("mp3 m4a aac wav ogg oga flac aif aiff")
    static let documents = words("doc docx dotx rtf odt pages xls xlsx xltx ods numbers ppt pptx potx odp key")
    static let texts = words(
        "txt text md markdown mdx log json jsonc json5 jsonl ndjson xml yaml yml toml ini conf cfg env lock diff patch srt vtt tex csv tsv "
            + "ts tsx mts cts js jsx mjs cjs css scss sass less vue svelte astro py pyi rb rs go java kt kts scala swift m mm c h cc cpp cxx hpp cs fs php lua r jl "
            + "dart ex exs erl clj hs ml pl sql graphql gql proto sh bash zsh fish ps1 bat cmd gradle groovy cmake make mk dockerfile tf hcl nix"
    )
    static let knownExtensions = pictures.union(clips).union(sounds).union(documents).union(texts).union(["pdf", "html", "htm", "xhtml", "zip"])
    /// Endings that are as often a member's name (`console.log`, `process.env`): alone they stay code.
    static let ambiguousAlone = words("log env lock key pages numbers text make patch diff m h c r fs ml")

    static func isKnownName(_ name: String) -> Bool {
        name.wholeMatch(of: /(?i)(?:dockerfile|makefile|gemfile|rakefile|procfile|license|licence|readme|changelog|codeowners|\.[a-z]+(?:rc|ignore|attributes))/) != nil
    }

    public static func name(of path: String) -> String {
        path.split { $0 == "/" || $0 == "\\" }.last.map(String.init) ?? path
    }

    public static func ext(of path: String) -> String {
        let name = name(of: path).drop { $0 == "." }
        guard let dot = name.lastIndex(of: "."), name.index(after: dot) < name.endIndex else { return "" }
        return name[name.index(after: dot)...].lowercased()
    }

    public static func isMarkdown(_ name: String) -> Bool { ["md", "markdown", "mdx"].contains(ext(of: name)) }

    /// Whether the first bytes of a file read as text (`readsAsText`).
    public static func readsAsText(_ head: Data) -> Bool { !head.contains(0) }

    private static func words(_ text: String) -> Set<String> { Set(text.split(separator: " ").map(String.init)) }
}

extension AttributedString {
    /// A reply's own marks on its links: inline code that names a file, and a picture's address, open that file.
    mutating func linkFiles() {
        for run in runs where run.link == nil {
            if let picture = run.imageURL {
                let address = picture.relativeString
                self[run.range].link = LinkTarget.file(address, cwd: "/") == nil ? picture : LinkTarget.fileAddress(address.removingPercentEncoding ?? address)
            } else if run.inlinePresentationIntent?.contains(.code) == true, let address = LinkTarget.inlineCode(String(self[run.range].characters)) {
                self[run.range].link = address
            }
        }
    }
}
