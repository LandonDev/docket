import Foundation
import TempCodeContract

/// The bytes of a server's terminal (docs/agents/servers.md "The wire"): one WebSocket message holds one frame, a type
/// byte and its payload, integers big-endian. The port of src/shared/servers/wire.ts, for a viewer of a terminal.
public enum ServerStreamFrame: Hashable, Sendable {
    public static let path = "/server-stream/"
    public static let subprotocol = "docket-servers-1"
    /// No message is larger.
    public static let maxBytes = 8 * 1024 * 1024
    /// Drawn output is acknowledged at least this often.
    public static let ackEvery = 64 * 1024

    /// The whole screen with what is above it, as terminal codes for an empty terminal of this size.
    case screen(seq: Int, cols: Int, rows: Int, codes: Data)
    case output(seq: Int, bytes: Data)
    case size(cols: Int, rows: Int)
    /// Whether this viewer holds the keyboard, and who does.
    case driver(mine: Bool, TerminalDriver?)
    case end(End)
    case pong(UInt32)
    case input(Data)
    case resize(cols: Int, rows: Int)
    case redraw
    /// Every byte before `upTo` is drawn.
    case ack(upTo: Int)
    case ping(UInt32)

    /// How a shell ended.
    public struct End: Codable, Hashable, Sendable {
        /// The shell's exit code; nil for a stream that just ended.
        public let code: Int?
        public let error: String?
        public let words: String?

        public init(code: Int? = nil, error: String? = nil, words: String? = nil) {
            self.code = code
            self.error = error
            self.words = words
        }

        /// In his words.
        public var line: String {
            if let words { return words }
            if let code, code != 0 { return "The shell ended with code \(code)." }
            return "The shell ended."
        }
    }

    private struct Drives: Decodable {
        let mine: Bool
        let driver: TerminalDriver?
    }

    /// A message from the service; nil for a frame this build does not know or cannot read, which the reader skips.
    public init?(_ message: Data) {
        guard let type = message.first, message.count <= Self.maxBytes else { return nil }
        let body = message.dropFirst()
        switch type {
        case 1:
            guard body.count >= 12 else { return nil }
            self = .screen(seq: body.count64(0), cols: body.count16(8), rows: body.count16(10), codes: body.dropFirst(12))
        case 2:
            guard body.count >= 8 else { return nil }
            self = .output(seq: body.count64(0), bytes: body.dropFirst(8))
        case 3:
            guard body.count >= 4 else { return nil }
            self = .size(cols: body.count16(0), rows: body.count16(2))
        case 4:
            guard let said = try? JSONDecoder().decode(Drives.self, from: body) else { return nil }
            self = .driver(mine: said.mine, said.driver)
        case 5:
            guard let end = try? JSONDecoder().decode(End.self, from: body) else { return nil }
            self = .end(end)
        case 6:
            guard body.count >= 4 else { return nil }
            self = .pong(UInt32(truncatingIfNeeded: body.big(0, 4)))
        default:
            return nil
        }
    }

    /// What a viewer sends; nil for a frame only the service does.
    public var message: Data? {
        switch self {
        case .input(let bytes): Data([17]) + bytes
        case .resize(let cols, let rows): Data([18]).adding(UInt64(cols), 2).adding(UInt64(rows), 2)
        case .redraw: Data([19])
        case .ack(let upTo): Data([8]).adding(UInt64(upTo), 8)
        case .ping(let nonce): Data([20]).adding(UInt64(nonce), 4)
        case .screen, .output, .size, .driver, .end, .pong: nil
        }
    }

    /// What of an output frame is new to a viewer that has every byte below `have`.
    public enum News: Equatable, Sendable {
        case none, gap
        case bytes(Data, have: Int)
    }

    public static func news(have: Int, seq: Int, bytes: Data) -> News {
        let end = seq + bytes.count
        if end <= have { return .none }
        if seq > have { return .gap }
        return .bytes(bytes.dropFirst(have - seq), have: end)
    }

    /// `ws(s)://<host>/server-stream/<stream>?ticket=<ticket>`, on the host the RPC socket is on.
    public static func url(rpc: URL, stream: String, ticket: String) -> URL? {
        VideoRules.streamURL(rpc: rpc, path: path, stream: stream, ticket: ticket)
    }
}

private extension Data {
    /// Big-endian, by offset from this slice's own start.
    func big(_ at: Int, _ size: Int) -> UInt64 {
        self[(startIndex + at)..<(startIndex + at + size)].reduce(0) { $0 << 8 | UInt64($1) }
    }

    func count16(_ at: Int) -> Int { Int(big(at, 2)) }

    /// The service counts in what JavaScript holds exactly; anything else is held to that.
    func count64(_ at: Int) -> Int { Int(Swift.min(big(at, 8), 1 << 53)) }

    func adding(_ value: UInt64, _ size: Int) -> Data {
        self + (0..<size).reversed().map { UInt8(truncatingIfNeeded: value >> (UInt64($0) * 8)) }
    }
}
