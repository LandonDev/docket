import Foundation
import Synchronization
import Testing
import TempCodeContract
@testable import TempCodeClient

/// The service's end of a terminal's socket, scripted.
private final class Pipe: VideoStreamSocket {
    private let inbox: AsyncThrowingStream<Data, any Error>
    private let feed: AsyncThrowingStream<Data, any Error>.Continuation
    private let out = Mutex<[Data]>([])
    let url: URL

    init(_ url: URL) {
        self.url = url
        (inbox, feed) = AsyncThrowingStream<Data, any Error>.makeStream()
    }

    var closeCode: Int? { nil }
    var sent: [Data] { out.withLock { $0 } }
    func say(_ data: Data) { feed.yield(data) }
    func drop() { feed.finish(throwing: URLError(.networkConnectionLost)) }
    func send(_ data: Data) async throws { out.withLock { $0.append(data) } }
    func receive() async throws -> Data {
        for try await message in inbox { return message }
        throw URLError(.cancelled)
    }
    func cancel() { feed.finish(throwing: URLError(.cancelled)) }
}

@MainActor
private final class Service {
    nonisolated let pipes = Mutex<[Pipe]>([])
    private(set) var attached: [Bool] = []
    private(set) var drove: [(stream: String, take: Bool)] = []
    var refusal: (any Error)?
    var driver: TerminalDriver?
    private var opened = 0

    var pipe: Pipe { pipes.withLock { $0.last! } }
    var count: Int { pipes.withLock { $0.count } }

    func stream(drives: Bool = true, pace: TerminalStream.Pace = .quick) -> TerminalStream {
        TerminalStream(terminalId: "t1", drives: drives, home: .init(
            attach: { [self] drive in
                attached.append(drive)
                if let refusal { throw refusal }
                opened += 1
                return StreamOpenAnswer(stream: "s\(opened)", kind: .terminal, ticket: "k y", drive: drive, on: nil)
            },
            drive: { [self] stream, take in
                drove.append((stream, take))
                driver = take ? .owner(.init(stream: stream)) : nil
                return ServersSamples.terminal("t1", driver: driver)
            },
            rpc: { URL(string: "wss://box.example/rpc") },
            socket: { [self] url in
                let pipe = Pipe(url)
                pipes.withLock { $0.append(pipe) }
                return pipe
            }
        ), pace: pace)
    }
}

private extension TerminalStream.Pace {
    /// `typed` is far past any run: no test here is about a key's age, and a crowded suite can hold the main actor for
    /// longer than the app's five seconds between two keys.
    static let quick = Self(again: [.zero, .milliseconds(20)], beat: .seconds(9), hiddenBeat: .seconds(9), prompt: .milliseconds(60), ack: .milliseconds(10), typed: .seconds(3600))
}

@MainActor
private final class Glass: TerminalSink {
    var drawn = Data()
    var sizes: [TerminalStream.Size] = []
    func write(_ bytes: Data) { drawn.append(bytes) }
    func resize(cols: Int, rows: Int) { sizes.append(.init(cols: cols, rows: rows)) }
    var text: String { String(decoding: drawn, as: UTF8.self) }
}

private func big(_ value: Int, _ size: Int) -> Data { Data((0..<size).reversed().map { UInt8(truncatingIfNeeded: value >> ($0 * 8)) }) }
private func screen(_ seq: Int, _ codes: String, cols: Int = 80, rows: Int = 24) -> Data { Data([1]) + big(seq, 8) + big(cols, 2) + big(rows, 2) + Data(codes.utf8) }
private func output(_ seq: Int, _ text: String) -> Data { Data([2]) + big(seq, 8) + Data(text.utf8) }
private func driver(_ mine: Bool, _ json: String) -> Data { Data([4]) + Data(#"{"mine":\#(mine),"driver":\#(json)}"#.utf8) }

@MainActor
private func settle(_ until: () -> Bool) async {
    for _ in 0..<600 where !until() { try? await Task.sleep(for: .milliseconds(5)) }
}

@Suite struct ServerStreamFrameTests {
    @Test func `reads the service's frames, and skips one it does not know or cannot read`() {
        #expect(ServerStreamFrame(screen(258, "hé", cols: 120, rows: 40)) == .screen(seq: 258, cols: 120, rows: 40, codes: Data("hé".utf8)))
        #expect(ServerStreamFrame(output(1 << 40, "x")) == .output(seq: 1 << 40, bytes: Data("x".utf8)))
        #expect(ServerStreamFrame(Data([3]) + big(300, 2) + big(9, 2)) == .size(cols: 300, rows: 9))
        #expect(ServerStreamFrame(driver(false, #"{"who":"agent","sessionId":"abc"}"#)) == .driver(mine: false, .agent(.init(sessionId: "abc"))))
        #expect(ServerStreamFrame(driver(true, "null")) == .driver(mine: true, nil))
        #expect(ServerStreamFrame(Data([5]) + Data(#"{"code":3,"error":null,"words":null}"#.utf8)) == .end(.init(code: 3)))
        #expect(ServerStreamFrame(Data([6]) + big(7, 4)) == .pong(7))
        for bad in [Data(), Data([99, 1]), Data([1, 0, 0]), Data([4]) + Data("{".utf8), Data([2, 1])] { #expect(ServerStreamFrame(bad) == nil) }
        // a message that is a slice of a larger one reads from its own start
        #expect(ServerStreamFrame((Data([0, 0]) + output(5, "ab")).dropFirst(2)) == .output(seq: 5, bytes: Data("ab".utf8)))
    }

    @Test func `writes what a viewer may send`() {
        #expect(ServerStreamFrame.input(Data("ls".utf8)).message == Data([17]) + Data("ls".utf8))
        #expect(ServerStreamFrame.resize(cols: 300, rows: 24).message == Data([18, 1, 44, 0, 24]))
        #expect(ServerStreamFrame.redraw.message == Data([19]))
        #expect(ServerStreamFrame.ack(upTo: 258).message == Data([8, 0, 0, 0, 0, 0, 0, 1, 2]))
        #expect(ServerStreamFrame.ping(1).message == Data([20, 0, 0, 0, 1]))
        #expect(ServerStreamFrame.pong(1).message == nil)
    }

    @Test func `a stream's address is on home's own host, its ticket a query`() {
        #expect(ServerStreamFrame.url(rpc: URL(string: "wss://box.example:8443/rpc?a=1")!, stream: "s/1", ticket: "a b&c")?.absoluteString == "wss://box.example:8443/server-stream/s%2F1?ticket=a+b%26c")
    }

    @Test(arguments: [(ServerStreamFrame.End(), "The shell ended."), (.init(code: 0), "The shell ended."), (.init(code: 130), "The shell ended with code 130."), (.init(code: 1, words: "It was closed."), "It was closed.")])
    func `an end is said in his words`(end: ServerStreamFrame.End, line: String) {
        #expect(end.line == line)
    }
}

@MainActor @Suite struct TerminalStreamTests {
    private func open(_ service: Service, _ glass: Glass, drives: Bool = true, _ text: String = "$ ", seq: Int = 100) async -> TerminalStream {
        let stream = service.stream(drives: drives)
        stream.show(glass, blank: true)
        await settle { service.count == 1 }
        service.pipe.say(screen(seq, text))
        await settle { stream.status == .live }
        return stream
    }

    @Test func `output joins the screen with no gap and nothing twice, and what was drawn is told`() async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass)
        #expect(service.pipe.url.absoluteString == "wss://box.example/server-stream/s1?ticket=k+y")
        #expect(glass.text == "\u{1b}c\u{1b}[?2026h$ \u{1b}[?2026l")
        #expect(stream.size == .init(cols: 80, rows: 24))
        glass.drawn = Data()
        service.pipe.say(output(98, "abcd"))
        service.pipe.say(output(98, "abcd"))
        service.pipe.say(output(102, "e"))
        await settle { glass.text == "cde" }
        #expect(glass.text == "cde")
        await settle { service.pipe.sent.contains(ServerStreamFrame.ack(upTo: 103).message!) }
        #expect(service.pipe.sent.last == ServerStreamFrame.ack(upTo: 103).message)
    }

    @Test func `a gap asks for the whole screen, and nothing is drawn until it comes`() async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass)
        defer { stream.close() }
        glass.drawn = Data()
        service.pipe.say(output(200, "lost"))
        await settle { service.pipe.sent.contains(ServerStreamFrame.redraw.message!) }
        service.pipe.say(output(204, "more"))
        service.pipe.say(screen(208, "whole"))
        await settle { !glass.drawn.isEmpty }
        #expect(glass.text == "\u{1b}c\u{1b}[?2026hwhole\u{1b}[?2026l")
    }

    @Test func `a phone that watches never shapes the terminal, and its keys go nowhere`() async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass, drives: false)
        service.pipe.say(driver(false, #"{"who":"agent","sessionId":"abc"}"#))
        await settle { stream.driver != nil }
        stream.fit(.init(cols: 50, rows: 30))
        stream.type(Data("rm".utf8))
        try? await Task.sleep(for: .milliseconds(30))
        #expect(!service.pipe.sent.contains { $0.first == 17 || $0.first == 18 })
        #expect(service.attached == [false] && service.drove.isEmpty)

        // his press: the keyboard is his, and only now the shell takes this phone's size
        try? await stream.drive(true)
        #expect(stream.mine)
        await settle { service.pipe.sent.contains(ServerStreamFrame.resize(cols: 50, rows: 30).message!) }
        #expect(service.pipe.sent.contains(ServerStreamFrame.resize(cols: 50, rows: 30).message!))
        stream.type(Data("ls".utf8))
        await settle { service.pipe.sent.last == Data([17]) + Data("ls".utf8) }
        #expect(service.pipe.sent.last == Data([17]) + Data("ls".utf8))
    }

    @Test func `his own terminal takes the keyboard while nobody has it, never from another`() async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass)
        service.pipe.say(driver(false, #"{"who":"owner","stream":"mac"}"#))
        await settle { stream.driver != nil }
        #expect(!stream.mine && service.drove.isEmpty)
        service.pipe.say(driver(false, "null"))
        await settle { stream.mine }
        #expect(stream.mine && service.drove.map(\.take) == [true])
    }

    @Test func `after a drop it comes back with the keyboard it had, what he typed meanwhile and the screen he saw`() async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass, drives: false)
        try? await stream.drive(true)
        glass.drawn = Data()
        service.pipe.drop()
        await settle { stream.status == .again }
        stream.type(Data("w".utf8))
        await settle { service.count == 2 }
        #expect(service.attached == [false, true], "it asks for the keyboard it had")
        service.pipe.say(screen(100, "$ "))
        service.pipe.say(driver(false, #"{"who":"owner","stream":"s1"}"#))
        await settle { service.pipe.sent.contains(Data([17]) + Data("w".utf8)) }
        #expect(service.drove.map(\.stream) == ["s1", "s2"])
        #expect(service.pipe.sent.contains(Data([17]) + Data("w".utf8)))
        #expect(glass.drawn.isEmpty, "everything that screen stands for was here already")
    }

    /// What the shell was sent, in its order.
    private func keys(_ pipe: Pipe) -> [String] { pipe.sent.filter { $0.first == 17 }.map { String(decoding: $0.dropFirst(), as: UTF8.self) } }

    @Test func `a key typed between the first screen and the word of who drives is kept`() async {
        let service = Service(), glass = Glass()
        let stream = service.stream()
        stream.show(glass, blank: true)
        stream.type(Data("l".utf8))
        await settle { service.count == 1 }
        service.pipe.say(screen(100, "$ "))
        await settle { stream.status == .live }
        stream.type(Data("s".utf8))
        try? await Task.sleep(for: .milliseconds(30))
        #expect(keys(service.pipe).isEmpty, "nobody has said yet that the keyboard is his")
        service.pipe.say(driver(true, #"{"who":"owner","stream":"s1"}"#))
        await settle { stream.mine }
        stream.type(Data("\r".utf8))
        await settle { keys(service.pipe).last == "\r" }
        #expect(keys(service.pipe) == ["ls", "\r"])
    }

    @Test(arguments: [false, true])
    func `after a drop or a sleep no key overtakes the ones before it, and the shell hears a turn made meanwhile`(slept: Bool) async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass)
        service.pipe.say(driver(true, #"{"who":"owner","stream":"s1"}"#))
        await settle { stream.mine }
        if slept {
            stream.pause()
            stream.check()
        } else {
            service.pipe.drop()
            await settle { stream.status == .again }
        }
        stream.type(Data("a".utf8))
        await settle { service.count == 2 }
        service.pipe.say(screen(100, "$ "))
        await settle { stream.status == .live }
        stream.type(Data("b".utf8))
        stream.fit(.init(cols: 90, rows: 20))
        try? await Task.sleep(for: .milliseconds(30))
        #expect(!service.pipe.sent.contains { $0.first == 17 || $0.first == 18 })
        // the socket that is gone still holds the keyboard: it is asked for, and the keys wait for that answer too
        service.pipe.say(driver(false, #"{"who":"owner","stream":"s1"}"#))
        await settle { !keys(service.pipe).isEmpty }
        stream.type(Data("c".utf8))
        await settle { keys(service.pipe).last == "c" }
        #expect(keys(service.pipe) == ["ab", "c"])
        #expect(service.pipe.sent.contains(ServerStreamFrame.resize(cols: 90, rows: 20).message!))
    }

    @Test func `keys kept for a terminal another drives go nowhere`() async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass)
        stream.type(Data("x".utf8))
        service.pipe.say(driver(false, #"{"who":"owner","stream":"mac"}"#))
        await settle { stream.driver != nil }
        try? await stream.drive(true)
        try? await Task.sleep(for: .milliseconds(30))
        #expect(stream.mine && keys(service.pipe).isEmpty)
    }

    @Test func `a phone put to sleep lets its socket go, and one that wakes opens it at once`() async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass)
        stream.pause()
        #expect(stream.status == .again)
        try? await Task.sleep(for: .milliseconds(60))
        #expect(service.count == 1, "asleep it asks for nothing")
        stream.check()
        await settle { service.count == 2 }
        service.pipe.say(screen(140, "new"))
        await settle { stream.status == .live }
        #expect(glass.text.hasSuffix("new\u{1b}[?2026l"))
    }

    @Test func `a socket that does not answer after a wake is opened again`() async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass)
        stream.check()
        await settle { service.count == 2 }
        #expect(service.count == 2)
        #expect(service.pipes.withLock { $0[0].sent }.contains { $0.first == 20 })
    }

    @Test func `off screen what comes is kept and drawn as it shows, and past the limit the screen is asked for`() async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass)
        stream.hide(glass)
        glass.drawn = Data()
        service.pipe.say(output(100, "later"))
        try? await Task.sleep(for: .milliseconds(30))
        #expect(glass.drawn.isEmpty)
        stream.show(glass, blank: false)
        #expect(glass.text == "later")
        stream.hide(glass)
        service.pipe.say(output(105, String(repeating: "x", count: TerminalStream.heldMax + 1)))
        try? await Task.sleep(for: .milliseconds(30))
        stream.show(glass, blank: false)
        await settle { service.pipe.sent.last == ServerStreamFrame.redraw.message }
        #expect(glass.text == "later" && service.pipe.sent.last == ServerStreamFrame.redraw.message)
    }

    @Test func `an end is kept, and a refusal is said with its words`() async {
        let service = Service(), glass = Glass()
        let stream = await open(service, glass)
        service.pipe.say(Data([5]) + Data(#"{"code":0}"#.utf8))
        await settle { stream.status == .ended(.init(code: 0)) }
        service.pipe.drop()
        try? await Task.sleep(for: .milliseconds(60))
        #expect(service.count == 1 && stream.status == .ended(.init(code: 0)))

        let shut = Service()
        shut.refusal = ServersError(code: "not-found", words: "That terminal is gone.")
        let gone = shut.stream()
        await settle { gone.status != .opening }
        #expect(gone.status == .refused("That terminal is gone."))
    }

    @Test func `while home is away it keeps asking`() async {
        let service = Service(), glass = Glass()
        service.refusal = TransportError.notConnected
        let stream = service.stream()
        stream.show(glass, blank: true)
        await settle { service.attached.count >= 3 }
        #expect(stream.status == .opening)
        service.refusal = nil
        await settle { service.count == 1 }
        #expect(service.count == 1)
        stream.close()
    }
}

@Suite struct TerminalKeyTests {
    @Test func `a key is the bytes a shell expects, and a full-screen program's arrows are its own`() {
        #expect(TerminalKey.escape.bytes(application: true) == Data([0x1b]))
        #expect(TerminalKey.tab.bytes(application: false) == Data([9]))
        #expect(TerminalKey.up.bytes(application: false) == Data("\u{1b}[A".utf8))
        #expect(TerminalKey.up.bytes(application: true) == Data("\u{1b}OA".utf8))
        #expect(TerminalKey.left.bytes(application: true, control: true) == Data("\u{1b}[1;5D".utf8))
    }

    @Test func `a paste carries no control character, and cannot end itself early`() {
        #expect(TerminalPaste.bytes("a\u{1b}[201~\u{3}b\nc\r\nd\té", bracketed: false) == Data("a[201~b\rc\rd\té".utf8))
        #expect(TerminalPaste.bytes("ls", bracketed: true) == Data("\u{1b}[200~ls\u{1b}[201~".utf8))
    }

    @Test func `the driver's room is whole cells, and a watched terminal shrinks to fit and no further`() {
        #expect(TerminalRoom.size(width: 402, height: 500, cellWidth: 7.5, cellHeight: 15) == .init(cols: 53, rows: 33))
        #expect(TerminalRoom.size(width: 3, height: 500, cellWidth: 7.5, cellHeight: 15) == nil)
        #expect(TerminalRoom.watched(cols: 40, width: 400, cellWidth: 7.2, at: 12) == 12)
        #expect(TerminalRoom.watched(cols: 80, width: 400, cellWidth: 7.2, at: 12) == 8)
        #expect(TerminalRoom.watched(cols: 300, width: 400, cellWidth: 7.2, at: 12) == TerminalRoom.watchedLeast)
    }

    @Test(arguments: [("https://a.example/x", true), ("HTTP://a.example", true), ("file:///etc/passwd", false), ("tel:1", false), ("https:", false), ("javascript:alert(1)", false)])
    func `only a web address opens`(text: String, opens: Bool) {
        #expect((WebAddress.read(text) != nil) == opens)
    }
}
