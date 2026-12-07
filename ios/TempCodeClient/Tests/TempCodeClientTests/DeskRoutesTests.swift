import CoreGraphics
import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// A thread whose fold holds `events`.
private func folded(_ events: [AgentEvent]) -> ThreadState {
    var state = ThreadState()
    state.fold = ThreadFold.fold(rows(events))
    return state
}

/// The desk's routes and panes (docs/IOS-DESIGN.md "iPad"): which routes still put the sidebar away, where a
/// thread's two panes start and how a pane shares the body with its chat, an orchestration thread's segments,
/// and a reader's companion column. Each rule's new argument defaults to the answer it gave before.
@Suite struct DeskRoutesTests {
    private let hairline: CGFloat = 0.5
    private let bare = Route.thread(environmentId: "e", sessionId: "s", seq: nil)

    // MARK: - wide routes

    @Test func `in the desk Mail, Tasks, Agenda and a file keep the sidebar as he left it`() throws {
        let item = try JSONDecoder().decode(CanvasItem.self, from: Data(#"{"id":"i1","sessionId":"s1","workspaceId":"w1","kind":"pdf","title":"Rules","source":{"at":"file","host":"box","path":"/w/rules.pdf"},"state":"open","position":0,"rev":1,"createdAt":1,"updatedAt":1}"#.utf8))
        let pdf = FileEntry(key: "file:box:/w/A.pdf", ref: .file(.init(host: "box", path: "/w/A.pdf")), folder: nil, name: "A.pdf", kind: .pdf)
        var routes: [Route] = [
            .file(environmentId: "e", item: item, sessionId: nil),
            .filesFile(environmentId: "e", workspaceId: "w", placeId: "folder", entry: pdf)
        ]
        for view in ["mail", "tasks", "agenda"] { routes.append(.workView(environmentId: "e", workspaceId: "w", view: view)) }
        for place in [WorkPlace.mail, .tasks, .agenda] { routes.append(.place(place)) }
        for route in routes {
            #expect(!ShellPaths.wide(of: route, frame: .desk))
            // The split and the stack answer as they did, and so does a caller that names no frame.
            #expect(ShellPaths.wide(of: route, frame: .split))
            #expect(ShellPaths.wide(of: route, frame: .stack))
            #expect(ShellPaths.wide(of: route))
        }
    }

    @Test func `in the desk a thread is wide with a file or a diff beside its chat, and only then`() {
        let shell = Route.project(key: "p", thread: "e:s")
        for route in [bare, shell] {
            #expect(!ShellPaths.wide(of: route, frame: .desk))
            #expect(ShellPaths.wide(of: route, hasItem: true, frame: .desk))
            #expect(ShellPaths.wide(of: route, frame: .desk, beside: true))
        }
        // A project's draft has no thread; Settings has no pane.
        #expect(!ShellPaths.wide(of: .project(key: "p"), hasItem: true, frame: .desk, beside: true))
        #expect(!ShellPaths.wide(of: .settings, hasItem: true, frame: .desk, beside: true))
        #expect(!ShellPaths.wide(of: nil, frame: .desk))
    }

    @Test func `outside the desk a diff beside changes nothing: there is no such pane`() {
        for frame in [ShellFrame.split, .stack] {
            #expect(!ShellPaths.wide(of: bare, frame: frame, beside: true))
            #expect(ShellPaths.wide(of: bare, hasItem: true, frame: frame))
        }
    }

    // MARK: - two panes

    @Test func `two panes start at 800 pt in the desk and at 680 where they did`() {
        #expect(ThreadPose.mode(segments: 2, regularWidth: true, width: 799, frame: .desk) == .pager)
        #expect(ThreadPose.mode(segments: 2, regularWidth: true, width: 800, frame: .desk) == .twoPane)
        // Both sides open on the 13-inch leave 736 pt: the pager. One side away: two real panes.
        #expect(ThreadPose.mode(segments: 2, regularWidth: true, width: 736, frame: .desk) == .pager)
        #expect(ThreadPose.mode(segments: 2, regularWidth: true, width: 1056, frame: .desk) == .twoPane)
        // The Duo's line is untouched, by name and by default.
        #expect(ThreadPose.mode(segments: 2, regularWidth: true, width: 680, frame: .split) == .twoPane)
        #expect(ThreadPose.mode(segments: 2, regularWidth: true, width: 679, frame: .split) == .pager)
        #expect(ThreadPose.mode(segments: 2, regularWidth: true, width: 690) == .twoPane)
        #expect(ThreadPose.mode(segments: 1, regularWidth: true, width: 1376, frame: .desk) == .single)
        #expect(ThreadPose.twoPaneLine(frame: .desk) == 800)
        #expect(ThreadPose.twoPaneLine(frame: .split) == 680)
        #expect(ThreadPose.twoPaneLine(frame: .stack) == 680)
    }

    @Test func `a pane beside the chat takes the body less a 420 pt chat, the hairline counted`() throws {
        // The 13-inch on its side, the sidebar away: the panel shut, then open.
        let shut = try #require(ThreadPose.besideColumns(width: 1376, hairline: hairline))
        #expect(shut.chat == 420)
        #expect(shut.hero == 955.5)
        #expect(shut.hero + shut.gap + shut.chat == 1376)
        #expect(!shut.gapIsDivision)
        let open = try #require(ThreadPose.besideColumns(width: 1056, hairline: hairline))
        #expect(open.chat == 420)
        #expect(open.hero == 635.5)
    }

    @Test func `the pane never goes under 320 and the chat gives way to keep it, down to 360`() throws {
        // 800 pt of body: the chat keeps its 420 and the pane has 379.5.
        let line = try #require(ThreadPose.besideColumns(width: 800, hairline: hairline))
        #expect(line.chat == 420)
        #expect(line.hero == 379.5)
        // 720: the chat yields to 399 so the pane keeps 320 and a hair.
        let tight = try #require(ThreadPose.besideColumns(width: 720, hairline: hairline))
        #expect(tight.chat == 399)
        #expect(tight.hero >= 320)
        #expect(tight.hero + tight.gap + tight.chat == 720)
        // The floors and the hairline: 680.5 holds both, 680 does not.
        #expect(ThreadPose.besideColumns(width: 680.5, hairline: hairline)?.chat == 360)
        #expect(ThreadPose.besideColumns(width: 680, hairline: hairline) == nil)
        #expect(ThreadPose.besideColumns(width: 500, hairline: hairline) == nil)
    }

    @Test func `a diff opens beside the chat only in the desk, by the window's width less a standing panel`() {
        #expect(ThreadPose.besideFits(frame: .desk, window: 1376, panelShown: true))
        #expect(ThreadPose.besideFits(frame: .desk, window: 1376, panelShown: false))
        // The 13-inch upright: with the panel away, 1,032; with it standing, 712, and the diff pushes.
        #expect(ThreadPose.besideFits(frame: .desk, window: 1032, panelShown: false))
        #expect(!ThreadPose.besideFits(frame: .desk, window: 1032, panelShown: true))
        #expect(ThreadPose.besideFits(frame: .desk, window: 1120, panelShown: true))
        #expect(!ThreadPose.besideFits(frame: .desk, window: 1119, panelShown: true))
        // Never on the Duo or the phone, whatever the width.
        #expect(!ThreadPose.besideFits(frame: .split, window: 951, panelShown: false))
        #expect(!ThreadPose.besideFits(frame: .stack, window: 1376, panelShown: false))
    }

    // MARK: - orchestration

    @Test func `in the desk an orchestration thread is its log alone, and its pager elsewhere`() {
        #expect(ThreadSegment.segments(for: .orchestration, hasItems: false, frame: .desk) == [.log])
        #expect(ThreadSegment.segments(for: .orchestration, hasItems: true, frame: .desk) == [.log])
        #expect(ThreadSegment.segments(for: .orchestration, hasItems: false, frame: .split) == [.fleet, .log])
        #expect(ThreadSegment.segments(for: .orchestration, hasItems: false, frame: .stack) == [.fleet, .log])
        #expect(ThreadSegment.segments(for: .orchestration, hasItems: false) == [.fleet, .log])
    }

    @Test func `every other kind has the segments it had, in the desk too`() {
        let kinds: [ThreadKind] = [.subagent, .master, .chat, .planning, .projectPlan, .implementation, .research, .prototype, .other("x")]
        for kind in kinds {
            for items in [false, true] {
                #expect(ThreadSegment.segments(for: kind, hasItems: items, frame: .desk) == ThreadSegment.segments(for: kind, hasItems: items))
            }
        }
    }

    @Test func `with no Fleet page the log is the segment shown, agents or not`() {
        let spawned = ThreadPhase(
            session: meta("t", threadType: .orchestration),
            thread: folded([user("go"), .agentSpawned(AgentSpawnedEvent(childSessionId: "c1"))]),
            document: nil
        )
        #expect(spawned.hasAgents)
        #expect(spawned.defaultSegment(in: [.log]) == .log)
        #expect(spawned.defaultSegment(in: [.fleet, .log]) == .fleet)
        #expect(SegmentRules.segment(chosen: .fleet, in: [.log], phase: spawned) == .log)
    }

    // MARK: - the reader's companion

    @Test func `a reader 900 pt wide in the desk stands its companion in a 320 pt column`() throws {
        // Files beside a document on the 13-inch on its side: 1,056 pt of reader.
        let wide = try #require(ReaderHalves.companion(width: 1056, hairline: hairline, frame: .desk))
        #expect(wide.with == 320)
        #expect(wide.thing == 735.5)
        #expect(ReaderHalves.companion(width: 900, hairline: hairline, frame: .desk)?.thing == 579.5)
        // The 13-inch upright beside its list is 712: one column, the companion behind its button.
        #expect(ReaderHalves.companion(width: 899, hairline: hairline, frame: .desk) == nil)
        #expect(ReaderHalves.companion(width: 712, hairline: hairline, frame: .desk) == nil)
    }

    @Test func `the Duo's reader keeps its fold's halves and gains no column`() {
        #expect(ReaderHalves.companion(width: 951, hairline: hairline, frame: .split) == nil)
        #expect(ReaderHalves.companion(width: 1376, hairline: hairline, frame: .stack) == nil)
        // The fold's own rule is as it was.
        let band = CGRect(x: 469, y: 0, width: 13, height: 669)
        #expect(ReaderHalves.of(size: CGSize(width: 951, height: 669), division: band) != nil)
        #expect(ReaderHalves.of(size: CGSize(width: 1376, height: 1032), division: nil) == nil)
    }

    // MARK: - one measure

    @Test func `the desk's chat and document measures are the reading measure's own`() {
        #expect(PageMeasure.chat.cap == ReadingMeasure.cap)
        #expect(PageMeasure.document.cap == ReadingMeasure.documentCap)
        #expect(PageMeasure.edge == ReadingMeasure.edge)
        for width: CGFloat in [402, 690, 951, 1056, 1376] {
            for frame in [ShellFrame.stack, .split, .desk] {
                #expect(PageMeasure.chat.sideInset(width: width, frame: frame) == ReadingMeasure.sideInset(width: width))
                #expect(PageMeasure.chat.columnFrame(width: width, frame: frame) == ReadingMeasure.columnFrame(width: width))
                #expect(PageMeasure.document.sideInset(width: width, frame: frame) == ReadingMeasure.sideInset(width: width, cap: ReadingMeasure.documentCap))
            }
        }
    }
}
