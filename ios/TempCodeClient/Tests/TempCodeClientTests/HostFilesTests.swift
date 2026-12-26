import Foundation
import Synchronization
import Testing
import TempCodeContract
@testable import TempCodeClient

/// A computer behind the box: its lane open, and every call the phone makes on it answered by the test.
@MainActor
final class LaneRig {
    let sockets = FakeSocketFactory()
    let client: EnvironmentClient
    private let caps: [Capability]

    init(id: String = "env_far", name: String = "GamingPC", caps: [Capability] = [.read]) throws {
        self.caps = caps
        let keys = InMemoryKeyStore()
        let environment = PairedEnvironment(id: id, name: name, origin: URL(string: "https://box.example")!, caps: caps, keyId: "K1", keyName: "iphone", addedAt: 0, via: "env_test")
        try keys.set("tc_K1.secret", for: "env_test")
        let api = RemoteAPI { request in
            (Data(#"{"ticket":"t","expiresIn":30}"#.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        client = EnvironmentClient(environment: environment, keys: keys, cache: try SessionCache.inMemory(), api: api, connect: sockets.factory, clock: ManualClock(random: [0]))
    }

    /// Opens the lane and answers `method` calls with `answer`: a result, or a refusal's words.
    @discardableResult
    func open(features: [String]? = nil, _ answer: @escaping @MainActor (String, JSONValue) -> Result<String, HostSaid>?) async -> FakeWebSocket {
        await client.start()
        let fake = await sockets.socket(0)
        fake.hello(environmentId: client.environment.id, caps: caps.map(\.rawValue), features: features)
        Task {
            var answered: Set<String> = []
            let deadline = ContinuousClock.now.advanced(by: waitDeadline)
            while ContinuousClock.now < deadline {
                for sent in fake.sentRequests where !answered.contains(sent.id) {
                    guard let reply = answer(sent.method, sent.params) else { continue }
                    answered.insert(sent.id)
                    switch reply {
                    case .success(let result): fake.answer(id: sent.id, result: result)
                    case .failure(let said): fake.refuse(id: sent.id, error: said.words)
                    }
                }
                try? await Task.sleep(for: .milliseconds(1))
            }
        }
        _ = await eventually { self.client.status.transport == .open }
        return fake
    }

    struct HostSaid: Error { let words: String }
}

@MainActor
@Suite struct HostFilesTests {
    private let render = HtmlRender(sessionId: "s1", pageId: "p1", title: "Plan", height: 400)

    @Test func `a page on a computer behind the box is read on that computer's lane`() async throws {
        let rig = try LaneRig()
        let fake = await rig.open { method, _ in method == "page.read" ? .success(#"{"html":"<p>hi</p>"}"#) : nil }
        #expect(try await rig.client.page(render) == "<p>hi</p>")
        #expect(fake.sentRequests.first { $0.method == "page.read" }?.params == .object(["sessionId": .string("s1"), "pageId": .string("p1")]))
        await rig.client.stop()
    }

    @Test(arguments: ["forbidden: page.read does not relay to another host", "forbidden: page.read needs admin", "unknown method page.read"])
    func `an older Docket on the way is said by name`(refusal: String) async throws {
        let rig = try LaneRig()
        _ = await rig.open { method, _ in method == "page.read" ? .failure(.init(words: refusal)) : nil }
        let problem = await #expect(throws: HostFileProblem.self) { try await rig.client.page(render) }
        #expect(problem == .needsNewest("GamingPC"))
        #expect(problem?.words == "GamingPC needs the newest Docket to show this")
        await rig.client.stop()
    }

    @Test func `a file comes a part at a time, in order, with its progress`() async throws {
        let whole = Data((0 ..< (EnvironmentClient.filePart * 3 + 7)).map { UInt8(truncatingIfNeeded: $0 &* 31) })
        let rig = try LaneRig()
        _ = await rig.open { method, params in
            guard method == "attachment.readRange", case .number(let offset)? = params["offset"], case .number(let length)? = params["length"] else { return nil }
            let part = whole[Int(offset) ..< min(whole.count, Int(offset + length))]
            return .success(#"{"dataBase64":"\#(Data(part).base64EncodedString())","size":\#(whole.count)}"#)
        }
        let seen = Mutex<[Double]>([])
        let bytes = try await rig.client.file("/w/clip.mov", limit: 10_000_000) { value in seen.withLock { $0.append(value) } }
        #expect(bytes == whole)
        #expect(seen.withLock { $0 }.last == 1)
        #expect(seen.withLock { $0 } == seen.withLock { $0 }.sorted())
        await #expect(throws: HostFileProblem.tooLarge(Double(whole.count))) { try await rig.client.file("/w/clip.mov", limit: 100) }
        await rig.client.stop()
    }

    @Test func `a picture outside the path fence is read by its media token on the same lane`() async throws {
        let rig = try LaneRig()
        let token = String(repeating: "a", count: 32)
        let fake = await rig.open { method, _ in
            switch method {
            case "attachment.readRange": .failure(.init(words: "forbidden: attachment.readRange is outside app-managed roots"))
            case "fs.media": .success(#"{"kind":"image","mime":"image/png","url":"tempcode-asset://file/\#(token)/a.png","size":3,"mtimeMs":1}"#)
            case "media.read": .success(#"{"dataBase64":"AQID","mime":"image/png","size":3,"mtimeMs":1}"#)
            default: nil
            }
        }
        #expect(try await rig.client.file("/tmp/temp-code-media/a.png", limit: 100) == Data([1, 2, 3]))
        #expect(fake.sentRequests.first { $0.method == "media.read" }?.params["token"] == .string(token))
        await rig.client.stop()
    }

    @Test(arguments: [
        ("ENOENT: no such file or directory, open '/w/a'", "It is not on GamingPC", false),
        ("Not a file", "This is a folder", false),
        ("unavailable: GamingPC is asleep", "GamingPC is asleep", true),
        ("linkDown: GamingPC is unreachable since 09:14", "GamingPC is offline", true),
    ])
    func `a refusal is said in plain words`(message: String, words: String, waits: Bool) {
        let problem = HostFileProblem(host: HostState(name: "GamingPC", link: .online), message: message)
        #expect(problem.words == words)
        #expect(problem.waitsForLink == waits)
    }

    @Test func `with no link the read says so and waits for it`() async throws {
        let rig = try LaneRig()
        let problem = await #expect(throws: HostFileProblem.self) { try await rig.client.file("/w/a.png", limit: 100) }
        #expect(problem?.waitsForLink == true)
    }

    @Test func `a live page's file follows a folder's closing slash and stops at a refusal`() async throws {
        let rig = try LaneRig()
        _ = await rig.open { method, params in
            guard method == "fs.pagePart" else { return nil }
            return switch params["at"] {
            case .string("site"): .success(#"{"redirect":true}"#)
            case .string("site/"): .success(#"{"dataBase64":"AQID","mime":"text/html","size":3,"mtimeMs":1}"#)
            default: .success("null")
            }
        }
        let page = LivePage(token: String(repeating: "b", count: 32), path: "site", web: false)
        let file = await rig.client.livePageFile(page, at: "site")
        #expect(file?.bytes == Data([1, 2, 3]))
        #expect(file?.mime == "text/html")
        #expect(await rig.client.livePageFile(page, at: ".env") == nil)
        await rig.client.stop()
    }
}

@Suite struct HostPathTests {
    private let computers: [(id: String, name: String, platform: String?)] = [("env_box", "box", "linux"), ("env_mac", "Sam’s MacBook", "darwin"), ("env_pc", "GamingPC", "win32")]

    @Test func `the thread's computer is asked first, then the others that could hold the path`() {
        #expect(HostPath.askOrder(LinkedFile(path: "/w/a.ts"), threadHost: "env_mac", computers: computers) == ["env_mac", "env_box"])
        #expect(HostPath.askOrder(LinkedFile(path: #"C:\w\a.ts"#), threadHost: "env_mac", computers: computers) == ["env_mac", "env_pc"])
        #expect(HostPath.askOrder(LinkedFile(path: "/w/a.ts", computer: "sams-macbook"), threadHost: "env_box", computers: computers) == ["env_mac", "env_box"])
    }

    @Test func `a folder's level is read off the names under it`() {
        let rows = HostFolderRow.level(["b.txt", "src/a.ts", "src/lib/b.ts", "a10.txt", "a2.txt"], folder: "/w")
        #expect(rows.map(\.name) == ["src", "a2.txt", "a10.txt", "b.txt"])
        #expect(rows.first?.path == "/w/src")
        #expect(HostFolderRow.level([#"src\a.ts"#], folder: #"C:\w"#).first?.path == #"C:\w\src"#)
    }

    @Test func `a path under a root is its steps`() {
        #expect(HostPath.under("/w/app/src", "/w/app") == "src")
        #expect(HostPath.under("/w/app", "/w/app") == "")
        #expect(HostPath.under("/w/apple", "/w/app") == nil)
    }
}
