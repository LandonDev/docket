import Foundation

// `tc-computer aim`'s wire (docs/computer-protocol.md §32.7): one JSON object per line on stdin and stdout, each
// with a `type`. Hand-written, as the framing is: Electron's side is src/main/aim (slice S2).

/// One fact of a placed mark; the record Docket keeps (src/shared/aim.ts) is built from these.
public struct AimMarkLine: Codable, Hashable, Sendable {
    public var n: Int
    /// `thing` or `area`
    public var kind: String
    /// global screen points
    public var frame: Rect
    /// fractions of the picture; set in `done` alone
    public var rect: Rect?
    public var what: String
    public var `where`: String?
    /// `ax`, `docket` or `picture`
    public var source: String
    public var app: String?
    public var bundle: String?
    public var window: String?
    public var role: String?
    public var name: String?
    public var url: String?
    public var domId: String?
    public var classes: [String]?

    public init(n: Int, kind: String, frame: Rect, rect: Rect? = nil, what: String, where: String? = nil, source: String, app: String? = nil, bundle: String? = nil,
                window: String? = nil, role: String? = nil, name: String? = nil, url: String? = nil, domId: String? = nil, classes: [String]? = nil) {
        self.n = n
        self.kind = kind
        self.frame = frame
        self.rect = rect
        self.what = what
        self.where = `where`
        self.source = source
        self.app = app
        self.bundle = bundle
        self.window = window
        self.role = role
        self.name = name
        self.url = url
        self.domId = domId
        self.classes = classes
    }
}

public struct AimPicture: Codable, Hashable, Sendable {
    public var path: String
    public var width: Int
    public var height: Int
    /// `window`, `display` or `area`
    public var of: String

    public init(path: String, width: Int, height: Int, of: String) {
        self.path = path
        self.width = width
        self.height = height
        self.of = of
    }
}

public struct AimCrop: Codable, Hashable, Sendable {
    public var n: Int
    public var path: String
    public var width: Int
    public var height: Int

    public init(n: Int, path: String, width: Int, height: Int) {
        self.n = n
        self.path = path
        self.width = width
        self.height = height
    }
}

/// The whole window's text, as today's appshot gives it (a take with no mark).
public struct AimWindowText: Codable, Hashable, Sendable {
    public var app: String
    public var bundle: String?
    public var title: String
    public var text: String
    public var thin: Bool

    public init(app: String, bundle: String?, title: String, text: String, thin: Bool) {
        self.app = app
        self.bundle = bundle
        self.title = title
        self.text = text
        self.thin = thin
    }
}

/// How long each part took, ms from `t0`.
public struct AimTimings: Codable, Hashable, Sendable {
    public var outlinedMs: Double?
    public var elementMs: Double?
    public var frozenMs: Double?

    public init(outlinedMs: Double? = nil, elementMs: Double? = nil, frozenMs: Double? = nil) {
        self.outlinedMs = outlinedMs
        self.elementMs = elementMs
        self.frozenMs = frozenMs
    }
}

/// A line the engine writes.
public enum AimOut: Hashable, Sendable {
    /// the process is up; what it may do
    case ready(accessibility: Bool, screenRecording: Bool, displays: Int)
    /// an aim began; `t0` is the key event's own time (seconds since boot), `via` `double-command` or `begin`
    case started(t0: Double, via: String, outlinedMs: Double?)
    /// name the thing at a point of Docket's own window
    case ask(id: Int, windowId: Int, x: Double, y: Double)
    case mark(AimMarkLine)
    /// mark `n` is gone; `moved` lists the numbers that moved up, old to new
    case unmark(n: Int, moved: [[Int]])
    case done(picture: AimPicture, crops: [AimCrop], marks: [AimMarkLine], window: AimWindowText?, timings: AimTimings)
    /// the aim ended unsent: `why` is `escape`, `end`, `stalled` (the tap's fail-safe), `sleep`, `lock`, `session`
    /// or `displays`
    case cancelled(why: String)
    /// `accessibility`, `screen-recording`, `app` (a never-captured app), `busy`
    case refused(why: String)
    /// a click or a drag on a never-captured app made no mark; `app` names it for the sheet's one line
    case skipped(app: String)
}

/// A line the engine reads.
public enum AimIn: Hashable, Sendable {
    /// aim now (the settable key, or Docket's own button)
    case begin
    case answer(id: Int, frame: Rect?, what: String?, where: String?, source: String?)
    /// the note sheet's frame in global points; clicks inside it reach the sheet, nil clears it
    case panel(frame: Rect?)
    /// close the aim: `send` writes `done`, else `cancelled`
    case end(send: Bool)
    /// Docket's own processes: their windows are asked about, never hit tested
    case pids([Int32])
}

extension AimOut: Encodable {
    private enum Key: String, CodingKey {
        case type, accessibility, screenRecording, displays, t0, via, outlinedMs, id, windowId, x, y, mark, n, moved, picture, crops, marks, window, timings, why, app
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        switch self {
        case let .ready(ax, screen, displays):
            try c.encode("ready", forKey: .type)
            try c.encode(ax, forKey: .accessibility)
            try c.encode(screen, forKey: .screenRecording)
            try c.encode(displays, forKey: .displays)
        case let .started(t0, via, outlined):
            try c.encode("started", forKey: .type)
            try c.encode(t0, forKey: .t0)
            try c.encode(via, forKey: .via)
            try c.encodeIfPresent(outlined, forKey: .outlinedMs)
        case let .ask(id, windowId, x, y):
            try c.encode("ask", forKey: .type)
            try c.encode(id, forKey: .id)
            try c.encode(windowId, forKey: .windowId)
            try c.encode(x, forKey: .x)
            try c.encode(y, forKey: .y)
        case let .mark(line):
            try c.encode("mark", forKey: .type)
            try c.encode(line, forKey: .mark)
        case let .unmark(n, moved):
            try c.encode("unmark", forKey: .type)
            try c.encode(n, forKey: .n)
            try c.encode(moved, forKey: .moved)
        case let .done(picture, crops, marks, window, timings):
            try c.encode("done", forKey: .type)
            try c.encode(picture, forKey: .picture)
            try c.encode(crops, forKey: .crops)
            try c.encode(marks, forKey: .marks)
            try c.encodeIfPresent(window, forKey: .window)
            try c.encode(timings, forKey: .timings)
        case .cancelled(let why):
            try c.encode("cancelled", forKey: .type)
            try c.encode(why, forKey: .why)
        case let .refused(why):
            try c.encode("refused", forKey: .type)
            try c.encode(why, forKey: .why)
        case let .skipped(app):
            try c.encode("skipped", forKey: .type)
            try c.encode(app, forKey: .app)
        }
    }

    /// One line, newline ended, keys sorted.
    public func line() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        var data = try encoder.encode(self)
        data.append(0x0A)
        return data
    }
}

public enum AimWireError: Error, Hashable, Sendable {
    case unknownType(String)
}

extension AimIn: Decodable {
    private enum Key: String, CodingKey { case type, id, frame, what, `where`, source, send, pids }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        let type = try c.decode(String.self, forKey: .type)
        switch type {
        case "begin":
            self = .begin
        case "answer":
            self = .answer(id: try c.decode(Int.self, forKey: .id), frame: try c.decodeIfPresent(Rect.self, forKey: .frame),
                           what: try c.decodeIfPresent(String.self, forKey: .what), where: try c.decodeIfPresent(String.self, forKey: .where),
                           source: try c.decodeIfPresent(String.self, forKey: .source))
        case "panel":
            self = .panel(frame: try c.decodeIfPresent(Rect.self, forKey: .frame))
        case "end":
            self = .end(send: try c.decodeIfPresent(Bool.self, forKey: .send) ?? false)
        case "pids":
            self = .pids(try c.decode([Int32].self, forKey: .pids))
        default:
            throw AimWireError.unknownType(type)
        }
    }

    /// One line read; throws on bad JSON or an unknown type.
    public static func parse(_ line: Data) throws -> AimIn {
        try JSONDecoder().decode(AimIn.self, from: line)
    }
}
