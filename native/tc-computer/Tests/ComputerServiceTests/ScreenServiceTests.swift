import ComputerCore
import ComputerProtocol
@testable import ComputerService
import ComputerServiceKit
import Foundation
import Testing

/// A whole screen (§30): `capture.screen.start` through the handlers, and the input records on the bytes pipe.
@Suite(.serialized) struct ScreenServiceTests {
    private func screen(_ rig: ServiceRig, _ params: String = #""mode":"budget","maxEdge":1920"#) async -> (stream: Int?, width: Int?, height: Int?, error: RPCErrorObject?) {
        let answer = await rig.call("capture.screen.start", "{\(params)}")
        return (answer.result?["stream"]?.intValue, answer.result?["width"]?.intValue, answer.result?["height"]?.intValue, answer.error)
    }

    private func ready(_ rig: ServiceRig) async {
        await rig.ready(features: ["video", "screen"])
    }

    private func send(_ rig: ServiceRig, _ stream: Int, _ record: ScreenInputRecord) {
        rig.hostWrite(VideoRecord.input(stream: UInt32(stream), record))
    }

    @Test func screenIsNamedWithThePipeAlone() async throws {
        let piped = ServiceRig(videoPipe: true)
        let named = try #require(await piped.call("initialize", #"{"protocol":1,"client":{"name":"t","version":"0"},"dataDir":"\#(piped.dataDir.path)","features":["video","screen"]}"#).result)
        #expect(named["features"]?.arrayValue?.compactMap(\.stringValue).contains("screen") == true)
        let bare = ServiceRig()
        await bare.ready(features: ["video", "screen"])
        #expect(await screen(bare).error?.code == ComputerDefaults.RPCErrorCode.methodNotFound)
    }

    @Test func aScreenStreamJoinsTheTableAndStopsLikeAWindows() async throws {
        let rig = ServiceRig(videoPipe: true)
        rig.capture.videos.pixels = PixelSize(width: 6_400, height: 3_600)
        await ready(rig)
        let window = try #require(await rig.call("capture.video.start", "{\(docTarget),\"mode\":\"quality\",\"maxEdge\":1280}").result?["stream"]?.intValue)
        let first = await screen(rig)
        #expect(first.stream == window + 1 && first.width == 1_920 && first.height == 1_080)
        // a second shares the one capture; `budget` keeps to the screen's edge across a link, not a window's
        let second = await screen(rig, #""mode":"budget","maxEdge":2576"#)
        #expect(second.width == 2_560 && second.height == 1_440)
        #expect(rig.log.count("startScreenVideo") == 1)
        let capture = try #require(rig.capture.videos.capture(0))
        #expect(capture.encoders.count == 2)
        // no session holds it: closing the agent's leaves it running
        _ = await rig.call("session.close", #"{"session":"s1"}"#)
        #expect(rig.service.lock.withLock { rig.service.videos[first.stream!] } != nil)
        _ = await rig.call("capture.video.stop", "{\"stream\":\(first.stream!)}")
        _ = await rig.call("capture.video.stop", "{\"stream\":\(second.stream!)}")
        #expect(await eventually { capture.stopped })
        #expect(rig.lines.notifications("capture/videoEnded").isEmpty)
    }

    @Test func theDisplayGoingAwayEndsTheStreamWindowClosed() async throws {
        let rig = ServiceRig(videoPipe: true)
        await ready(rig)
        let stream = try #require(await screen(rig).stream)
        rig.capture.videos.capture(0)?.end(.windowClosed)
        #expect(await eventually { rig.lines.notifications("capture/videoEnded").count == 1 })
        let ended = try #require(rig.lines.notifications("capture/videoEnded").first)
        #expect(ended["stream"]?.intValue == stream && ended["reason"]?.stringValue == "window-closed")
    }

    @Test func withoutTheGrantsItAnswersPermissionMissing() async throws {
        let denied = ServiceRig(screenRecording: false, videoPipe: true)
        await ready(denied)
        #expect(await screen(denied).error?.data?.kind == .permissionMissing)
        // input needs Accessibility; the picture alone does not
        let blind = ServiceRig(accessibility: false, videoPipe: true)
        await ready(blind)
        #expect(await screen(blind, #""mode":"budget","maxEdge":1920,"input":true"#).error?.data?.kind == .permissionMissing)
        #expect(await screen(blind).stream != nil)
        #expect(denied.log.count("startScreenVideo") == 0 && blind.log.count("startScreenVideo") == 1)
    }

    @Test func inputIsPostedOnlyForAStreamThatTookIt() async throws {
        let rig = ServiceRig(videoPipe: true)
        await ready(rig)
        let watching = try #require(await screen(rig).stream)
        let driving = try #require(await screen(rig, #""mode":"budget","maxEdge":1920,"input":true"#).stream)
        send(rig, watching, ScreenInputRecord(kind: .keyDown(4)))
        send(rig, driving, ScreenInputRecord(kind: .keyDown(4)))
        send(rig, driving, ScreenInputRecord(kind: .buttonDown(.left), x: 32_768, y: 0))
        // a record that does not decode is dropped, and the pipe keeps its place
        rig.hostWrite(VideoRecord.input(stream: UInt32(driving), ScreenInputRecord(kind: .keyDown(4))).dropLast(16) + Data([9, 0]) + Data(count: 14))
        send(rig, driving, ScreenInputRecord(kind: .text("x")))
        #expect(await eventually { rig.screenInput.posted.count == 3 })
        let at = ScreenBounds(x: 0, y: 0, width: 1_600, height: 1_000).point(x: 32_768, y: 0)
        #expect(rig.screenInput.posted == [
            .key(code: 0x00, down: true, modifier: false, autorepeat: false, flags: 0),
            .mouse(.down, button: .left, at: at, clicks: 1, flags: 0),
            .text("x")
        ])
        // the stream's end lets go of what it holds, and nothing after
        _ = await rig.call("capture.video.stop", "{\"stream\":\(driving)}")
        #expect(await eventually { rig.screenInput.posted.count == 5 })
        #expect(Array(rig.screenInput.posted.suffix(2)) == [
            .mouse(.up, button: .left, at: at, clicks: 1, flags: 0),
            .key(code: 0x00, down: false, modifier: false, autorepeat: false, flags: 0)
        ])
        send(rig, driving, ScreenInputRecord(kind: .keyDown(5)))
        try await Task.sleep(for: .milliseconds(50))
        #expect(rig.screenInput.posted.count == 5)
    }

    @Test func aWindowStreamNeverPostsInput() async throws {
        let rig = ServiceRig(videoPipe: true)
        await rig.ready(features: ["video"])
        let stream = try #require(await rig.call("capture.video.start", "{\(docTarget),\"mode\":\"quality\",\"maxEdge\":1280}").result?["stream"]?.intValue)
        send(rig, stream, ScreenInputRecord(kind: .keyDown(4)))
        rig.ack(stream: stream, sequence: 1)
        try await Task.sleep(for: .milliseconds(50))
        #expect(rig.screenInput.posted.isEmpty)
    }
}
