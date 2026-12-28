import Foundation
import TempCodeClient
import SwiftUI
import UIKit

/// DEBUG-only hooks the simulator proof drives through the process
/// environment: which segment to open, what to open inside it, and the
/// scroll run that measures frames. Release builds read nothing. The
/// recorder and the drivers themselves are in Sources/Perf, compiled in
/// every configuration.
///
/// Reports land in the app's Documents as `<name>.json`, each written once
/// its value settles: `dock-report` / `dock-report-focused` (the dock's
/// height), `transcript-report` (atBottom, the top row and the reflow
/// anchor), `navigation-report`, `board-history-report`, `scroll-report`,
/// and `pose-<sessionId>` (the thread screen's pose: mode, width,
/// regularWidth, compactHeight, columns, division, segmentBarShown,
/// dockWidth, barInset; rewritten on every change, so the Duo runner reads
/// it at each stop of a fold run).
enum TestHooks {
    #if DEBUG
    private static let env = ProcessInfo.processInfo.environment
    /// `board`, `chat`, `plan`, `fleet`, `log` or `sources`.
    static let segment = env["TC_TEST_SEGMENT"].flatMap(ThreadSegment.init(rawValue:))
    /// `chip` opens the first tool chip with a held-back body, `group` opens
    /// the first activity group and lands on it, `diff` pushes
    /// the first edit's diff, `agent` pushes the first subagent, `agents`
    /// pushes the subagent list from the toolbar button once the thread has
    /// children, `rename` opens the inline title field once the thread is
    /// loaded (the proof types nothing), `report` opens the research report,
    /// `source` the first source's page, `page` pushes the first agent page
    /// (html_render) full screen, `account` opens the header's
    /// account menu sheet, `composer` focuses the chat field (the keyboard
    /// up; an operate key). With `TC_TEST_ROUTE=thread` in the unfolded
    /// portrait pose, `sidebar` shows the overlay sidebar over the thread. On a master's board, `rules`, `add-thread`,
    /// `adopt` and `archive-done` open that sheet once the batch has landed, and `timeline` opens the board on its
    /// Timeline page. On a pinned master with an operate key, `new-master` opens New master from this… once the
    /// thread has loaded.
    static let open = env["TC_TEST_OPEN"].flatMap { $0.isEmpty ? nil : $0 }
    /// With `TC_TEST_ROUTE=thread`: `shown` or `hidden`, the split's sidebar
    /// for the shot (tiled beside the thread unfolded, over it in portrait),
    /// set after the thread opens whatever the launch memory says.
    static let sidebar = env["TC_TEST_SIDEBAR"].flatMap { $0 == "shown" ? true : $0 == "hidden" ? false : nil }
    /// Scrolls the whole transcript top and back while a display link
    /// records every frame; the report lands in Documents/scroll-report.json.
    static let scroll = env["TC_TEST_SCROLL"] == "1"
    /// The transcript proof's scrolled-up run: once the thread lands, the
    /// reader scrolls 700 pt up, and every content offset after that is held
    /// in Documents/scroll-hold.json (it must never move while rows arrive below).
    static let scrollUp = env["TC_TEST_SCROLL_UP"] == "1"
    /// The stream driver: once the thread lands, a display link records
    /// every frame for `TC_TEST_STREAM_SECONDS` (22) with the reader pinned at
    /// the bottom while the proof's `POST /stream` plays; Documents/stream-report.json.
    static let stream = env["TC_TEST_STREAM"] == "1"
    static let streamSeconds = env["TC_TEST_STREAM_SECONDS"].flatMap(Double.init) ?? 22
    /// With `stream`: 4 s in, a finger stands in for a slow drag 40 pt up
    /// (inside the bottom's slack) and holds 3 s while the reply streams;
    /// Documents/drag-hold.json says whether anything pulled it back.
    static let streamDrag = env["TC_TEST_STREAM_DRAG"] == "1"
    /// The drawn-rows proof: what the list draws, twenty times a second, in Documents/drawn-rows.json (`DrawnRows`).
    static let drawnRows = env["TC_TEST_DRAWN_ROWS"] == "1"
    static let targetSeq = env["TC_TEST_TARGET_SEQ"].flatMap(Int.init)
    /// A second search hit in the same thread, opened once the first has landed.
    static let targetSeqNext = env["TC_TEST_TARGET_SEQ_NEXT"].flatMap(Int.init)
    static let history = env["TC_TEST_HISTORY"] == "1"
    /// A workspace's page opens its finished threads and is scrolled end to end (`WorkListCheck.page`); the value is
    /// the rows it holds at the least. Documents/page-check.json.
    static let pageCheck = env["TC_TEST_PAGE_CHECK"].flatMap(Int.init)
    /// An action the thread screen performs once its rows are in, through the
    /// same calls the buttons make: `send:<text>`, `stop`, `approve`, `deny`,
    /// `answer:<label>`, `start-build`, `rename:<title>`, `pin`, `archive`,
    /// `start-now` (a queued thread), `resume` (a stopped or paused one),
    /// `stop-step` (a master's running step), `set-master` (toggles the pin; an admin key),
    /// `draft:<text>` (types the text into the composer and focuses it, sending nothing, so a
    /// fold shot proves the draft and the keyboard survive).
    /// On the Outbox (OutboxScreen.swift): `outbox-select` turns Select on with the first three rows that take a
    /// tick ticked, two seconds after the list has rows; `outbox-summary` does the same and opens the summary sheet
    /// on a phone (on the open Duo the summary is the detail already). Neither presses Send.
    static let action = env["TC_TEST_ACTION"].flatMap { $0.isEmpty ? nil : $0 }
    /// `new-chat-held`: how long the draft's create is held before it goes out.
    static let draftHoldSeconds = 15.0
    /// `new-chat-wait`: how many 100 ms looks the draft takes for its host's catalog (60 s).
    static let catalogWaitTicks = 600
    /// A sheet to open for the shot: `start` on a planning thread, `new` on Home,
    /// `fleet:pause|fleet:stop|fleet:archive` (the fleet confirm on Home),
    /// `resources` (the Resources sheet on a thread).
    /// For the iPhone Duo set: `rename` (the first thread row on screen), `notes` (a root thread's notes),
    /// `project-settings` (the first project), `preamble` (project settings with the editor pushed),
    /// `milestone` (Plan the milestone for a project plan's first undone one).
    /// Work on Home: `new-work` (New Work workspace), `voice-note` (the voice note, while a host has Work on).
    /// Actions, in the list above: `batch:pause|batch:resume|batch:stop|batch:archive` on Home run the host-scope
    /// batch without the sheet. Only `remove-resources` removes resources.
    static let sheet = env["TC_TEST_SHEET"].flatMap { $0.isEmpty ? nil : $0 }
    /// The phone's sheet of the thread's things opens on this page (`TC_TEST_SHEET=things|notes|changes|review|results`).
    static let thingsPage: ThreadThingsSheet.Page? = switch sheet {
    case "notes": .notes
    case "changes": .changes
    case "review": .review
    case "results": .results
    default: nil
    }
    /// With `TC_TEST_ROUTE=notification`: "title part|seq", a payload the delegate routes like a tap;
    /// "title part|seq|words" is a master's needs-you item of those words.
    static let notification = env["TC_TEST_NOTIFICATION"].flatMap { $0.isEmpty ? nil : $0 }
    /// With `TC_TEST_ROUTE=payload`: a whole APNs payload as JSON (`aps` and `tc`), routed like a tap on it.
    static let payload = env["TC_TEST_PAYLOAD"].flatMap { $0.isEmpty ? nil : $0 }
    /// The glide proof: `bottom` or `up` (the reader 700 pt up first). Once the
    /// thread lands, a tool group on screen (the lowest at the bottom, the
    /// highest up) is tapped open and shut three times through the line's own
    /// path (`TranscriptFollow.resize`), the list's offset, content height and
    /// each visible cell's presentation frame sampled every 8 ms through each;
    /// Documents/group-glide.json (scripts/lib/group_glide_check.py reads it).
    static let groupGlide = env["TC_TEST_GROUP_GLIDE"].flatMap { $0.isEmpty ? nil : $0 }
    /// A performance run (`PerfRun`): the thread the launch route opens runs it once it has
    /// landed and writes Documents/perf/<run>.json. The proof's probes stand down for the
    /// whole launch (`LayoutProbe`, `rowInitProbe`, `transcriptTrace`), so the run times the
    /// views a Release build has.
    static let perf = env["TC_TEST_PERF"].flatMap(PerfRun.init(rawValue:))
    /// The test server's control panel: a performance run plays its own stream and load through it.
    static let controlURL = env["TC_TEST_CONTROL_URL"].flatMap(URL.init(string:))
    /// The work set's LifeOS screens: LifeKit's own fixture day, since the test server has no LifeOS.
    static let lifeFixtures = env["TC_TEST_LIFE_FIXTURES"] == "1"
    /// The work set: a Work workspace's view to open over its screen (`mail`, `tasks`, `agenda`, `routines`).
    static let workView = env["TC_TEST_WORK_VIEW"].flatMap { $0.isEmpty ? nil : $0 }
    /// The work set: the Item segment's item to show, by kind (`pdf`, `media`, …) or a part of its title.
    static let item = env["TC_TEST_ITEM"].flatMap { $0.isEmpty ? nil : $0 }
    /// The Files proof (with `TC_TEST_WORK_VIEW=files`): a walk from the Files screen by names, a place first
    /// ("Dummy Esports/Budgets/Plan.pdf"), each folder pushed and a last file opened.
    static let files = env["TC_TEST_FILES"].flatMap { $0.isEmpty ? nil : $0 }
    /// The Files proof: words typed into the Files place's own search field once it shows (`TC_TEST_FILES_QUERY`).
    static let filesQuery = env["TC_TEST_FILES_QUERY"].flatMap { $0.isEmpty ? nil : $0 }
    /// The reader's set (`TC_TEST_ROUTE=reader`): `TC_TEST_ACTION=reader-page:<n>` takes the open PDF or deck to
    /// that page two seconds after it shows, as a swipe would; `reader-tap` is the tap that hides the bars.
    static let readerPage = action.flatMap { $0.hasPrefix("reader-page:") ? Int($0.dropFirst("reader-page:".count)) : nil }
    static let readerTap = action == "reader-tap"
    /// `TC_TEST_CLICKER=<state>`: the clicker on a fake show over Home (ClickerFake: show, first, last, blank,
    /// ended, refused, nonotes).
    static let clicker = env["TC_TEST_CLICKER"].flatMap { $0.isEmpty ? nil : $0 }
    /// Save to TempCode's sheet over Home, in one state (`ShareProofSheet`): `one`, `several`, `saving`, `saved`,
    /// `waiting`, `refused`, `earlier`, `empty`, or `save` for a real save into the first Work workspace's folder.
    static let share = env["TC_TEST_SHARE"].flatMap { $0.isEmpty ? nil : $0 }
    /// The Work fold cycle: a place's list (`placeTop`, WorkPlaceScreen.swift) scrolled once it lands so its row at
    /// this index is the top row, as a settled scroll would leave it.
    static let placeTop = env["TC_TEST_PLACE_TOP"].flatMap(Int.init)
    /// The Work fold cycle: a chip of this name in a Work thread's box, as an `@` pick would put it.
    static let chip = env["TC_TEST_CHIP"].flatMap { $0.isEmpty ? nil : $0 }
    /// The proof parts m2 to m5: the Work workspace a `place` or `work-view` route narrows to, by a part of its name.
    static let job = env["TC_TEST_JOB"].flatMap { $0.isEmpty ? nil : $0 }
    /// The files-anywhere set: the computer the route opens on, by its whole name (`TC_TEST_COMPUTER`), and an address
    /// followed three seconds after the thread shows, as a tap on it in a reply would (`TC_TEST_LINK`).
    static let computer = env["TC_TEST_COMPUTER"].flatMap { $0.isEmpty ? nil : $0 }
    static let link = env["TC_TEST_LINK"].flatMap { $0.isEmpty ? nil : URL(string: $0) }
    // MARK: The iPad's Frame piece (pad axis): read only inside #if DEBUG callers.
    /// `TC_TEST_SIDEBAR=guest`: the list called as a guest over the standing panel once a screen offers one.
    static let sidebarGuest = env["TC_TEST_SIDEBAR"] == "guest"
    /// `TC_TEST_WINDOW=<w>x<h>`: the root framed at that size inside the window (the arithmetic at 1,000 and
    /// 1,120); the frame, the desk and the pose are computed from the framed size. Nil when unset or unreadable.
    static let window: CGSize? = env["TC_TEST_WINDOW"].flatMap { value in
        let parts = value.lowercased().split(separator: "x").compactMap { Double($0) }
        guard parts.count == 2, parts[0] > 0, parts[1] > 0 else { return nil }
        return CGSize(width: parts[0], height: parts[1])
    }
    /// `TC_TEST_COMMANDS`: the proof's live presses (`pad_press`) arrive as a word in Documents/pad-command.
    static let commands = env["TC_TEST_COMMANDS"] == "1"
    /// The word waiting in Documents/pad-command (`panel`, `sidebar`), taken: the file is removed as it is read.
    static func takePadCommand() -> String? {
        guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
        let url = documents.appending(path: "pad-command")
        guard let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        try? FileManager.default.removeItem(at: url)
        let word = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return word.isEmpty ? nil : word
    }
    // MARK: end of the Frame piece's hooks.
    // MARK: The iPad's Panel piece: read only inside #if DEBUG callers.
    /// `TC_TEST_PANEL=agents|results|changes|notes|shut`: at launch the thread's panel opens on that section, or
    /// shuts (`PanelWatch`); `comments|frameNotes|meeting` (and `notes` on a reader) turn the window's toggle on for
    /// the reader's column (`ReaderDesk`); nil when unset.
    static let panel = env["TC_TEST_PANEL"].flatMap { $0.isEmpty ? nil : $0 }
    // MARK: end of the Panel piece's hooks.
    // MARK: The iPad's Beside piece: read only inside #if DEBUG callers.
    /// `TC_TEST_BESIDE=diff|file`: at launch the thread's first edit opens beside the chat (pushed where the desk has
    /// no room), or its first item is the one beside it; nil when unset.
    static let beside = env["TC_TEST_BESIDE"].flatMap { $0 == "diff" || $0 == "file" ? $0 : nil }
    // MARK: end of the Beside piece's hooks.
    // MARK: The iPad's Keys piece: read only inside #if DEBUG callers.
    /// `TC_TEST_KEYLOG=<path>`: each Return the composer's field hears is a line appended to this file, outside the
    /// app's container (the proof removes that), which the key test reads back itself: what came and what it did.
    static let keyLog = env["TC_TEST_KEYLOG"].flatMap { $0.isEmpty ? nil : URL(fileURLWithPath: $0) }
    /// `TC_TEST_MARKED=<text>`: once the composer's field has the keys, the text is set as marked text through
    /// UITextInput (an input method's unconfirmed words), so the Return rule's marked case runs with no input method.
    static let markedText = env["TC_TEST_MARKED"].flatMap { $0.isEmpty ? nil : $0 }
    /// `TC_TEST_DESK_FLAGS=returnSends,settingsKey` (either or both): the key test's launch under the flags it proves,
    /// before they ship.
    static let deskFlags: DeskKeys.Flags? = env["TC_TEST_DESK_FLAGS"].map { words in
        let on = Set(words.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) })
        return DeskKeys.Flags(settingsKey: on.contains("settingsKey"), returnSends: on.contains("returnSends"))
    }
    /// `TC_TEST_HARDWARE_KEYBOARD`: the app takes a hardware keyboard as attached (1, the key test's launches) or as
    /// absent (0), whatever the simulator says of the Mac's.
    static let hardwareKeyboard = env["TC_TEST_HARDWARE_KEYBOARD"].map { $0 == "1" }
    // MARK: end of the Keys piece's hooks.
    #else
    static let computer: String? = nil
    static let link: URL? = nil
    static let segment: ThreadSegment? = nil
    static let open: String? = nil
    static let sidebar: Bool? = nil
    static let scroll = false
    static let scrollUp = false
    static let stream = false
    static let streamSeconds = 0.0
    static let streamDrag = false
    static let drawnRows = false
    static let targetSeq: Int? = nil
    static let targetSeqNext: Int? = nil
    static let history = false
    static let action: String? = nil
    static let sheet: String? = nil
    static let thingsPage: ThreadThingsSheet.Page? = nil
    static let notification: String? = nil
    static let payload: String? = nil
    static let groupGlide: String? = nil
    static let perf: PerfRun? = nil
    static let controlURL: URL? = nil
    static let lifeFixtures = false
    static let workView: String? = nil
    static let item: String? = nil
    static let files: String? = nil
    static let filesQuery: String? = nil
    static let readerPage: Int? = nil
    static let readerTap = false
    static let clicker: String? = nil
    static let share: String? = nil
    static let placeTop: Int? = nil
    static let chip: String? = nil
    static let job: String? = nil
    #endif
    /// True once per key: a hook that several rows read fires on the first.
    /// The send set's `message-menu`: the long-press menu of the tallest message on screen (the settled reply), shown
    /// a second after the call through the context menu interaction that owns it, as a long press would. DEBUG
    /// only, through UIKit's own presenter, since no public call opens a context menu.
    @MainActor static func presentMessageMenu() {
        #if DEBUG
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(1))
            guard let window = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first else { return }
            var targets: [(interaction: UIContextMenuInteraction, view: UIView, rect: CGRect)] = []
            func walk(_ view: UIView) {
                for case let interaction as UIContextMenuInteraction in view.interactions {
                    if let list = view as? UICollectionView {
                        for cell in list.visibleCells { targets.append((interaction, view, cell.frame)) }
                    } else {
                        targets.append((interaction, view, view.bounds))
                    }
                }
                view.subviews.forEach(walk)
            }
            walk(window)
            let onScreen = targets.filter { target in
                let frame = target.view.convert(target.rect, to: window)
                return window.bounds.intersects(frame) && frame.height < window.bounds.height * 0.8
            }
            guard let pick = onScreen.max(by: { $0.rect.height < $1.rect.height }) else { return }
            let selector = NSSelectorFromString("_presentMenuAtLocation:")
            guard pick.interaction.responds(to: selector) else { return }
            typealias Present = @convention(c) (AnyObject, Selector, CGPoint) -> Void
            unsafeBitCast(pick.interaction.method(for: selector), to: Present.self)(pick.interaction, selector, CGPoint(x: pick.rect.midX, y: pick.rect.midY))
        }
        #endif
    }

    static func once(_ key: String) -> Bool {
        #if DEBUG
        guard !fired.contains(key) else { return false }
        fired.insert(key)
        return true
        #else
        return false
        #endif
    }

    #if DEBUG
    @MainActor private static var fired: Set<String> = []
    #endif

    /// `pause`, `resume`, `stop` or `archive` as the fleet's action.
    static func batchAction(_ name: String) -> BatchAction? {
        switch name {
        case "pause": .pause
        case "resume": .resume
        case "stop": .stop
        case "archive": .archiveDone
        default: nil
        }
    }

    /// The bottom dock's height in points (the chat bar's resting height
    /// when nothing is typed), written once it settles: dock-report.json
    /// holds it in tenths of a point beside the composer's focus state.
    static func recordDock(height: CGFloat, focused: Bool) {
        #if DEBUG
        guard env["TC_TEST_ROUTE"] == "thread" else { return }
        writeReport(focused ? "dock-report-focused" : "dock-report", ["height10": Int((height * 10).rounded())])
        #endif
    }

    /// Whether the transcript is at its bottom one second after it landed,
    /// the app came back to the foreground, or its width changed
    /// (transcript-report.json: atBottom 1 or 0, topRow the stable key of the row at
    /// the top edge or -1, reflowAnchor 1 for the end, 2 for a row, 0 for
    /// none). Written under a launch route, or with
    /// `TC_TEST_TRANSCRIPT_REPORT=1` for a plain launch that restores a thread.
    @MainActor static func recordTranscript(sessionId: String, state: TranscriptScrollState) {
        #if DEBUG
        // The layout report reads the position live at each of its writes (the fold cycle's B, C, D).
        LayoutProbe.transcript { state.atBottom }
        guard env["TC_TEST_ROUTE"] == "thread" || env["TC_TEST_TRANSCRIPT_REPORT"] == "1" else { return }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(1))
            let anchor: Int = switch state.reflowAnchor {
            case .end?: 1
            case .row?: 2
            case nil: 0
            }
            writeReport("transcript-report", ["atBottom": state.atBottom ? 1 : 0, "topRow": state.topRow?.key ?? -1, "reflowAnchor": anchor])
        }
        #endif
    }

    /// The thread screen's pose as the rules decided it, `pose-<sessionId>.json`,
    /// rewritten on every change (a fold run reads it at each stop).
    static func recordPose(sessionId: String, _ pose: PoseRecord) {
        #if DEBUG
        guard env["TC_TEST_ROUTE"] == "thread" || env["TC_TEST_POSE_REPORT"] == "1",
              let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
              let data = try? JSONEncoder().encode(pose) else { return }
        try? data.write(to: documents.appending(path: "pose-\(sessionId).json"), options: .atomic)
        #endif
    }

    /// What `recordPose` writes. Lengths in points, rounded to tenths.
    struct PoseRecord: Codable, Equatable {
        struct Columns: Codable, Equatable {
            var hero: Double
            var gap: Double
            var chat: Double
        }

        struct Band: Codable, Equatable {
            var x: Double
            var y: Double
            var width: Double
            var height: Double
        }

        var mode: String
        var width: Double
        var regularWidth: Bool
        var compactHeight: Bool
        var columns: Columns?
        var division: Band?
        var segmentBarShown: Bool
        var dockWidth: Double
        var barInset: Double
        /// The pager's scroll container, which must equal `width` (a scroll view that extends under a side bar would page wrong).
        var pagerContainer: Double
        /// The pager's leading content inset and offset: both zero on Board, the inset zero on every page.
        var pagerInset: Double = 0
        var pagerOffset: Double = 0

        static func tenths(_ value: CGFloat) -> Double { (Double(value) * 10).rounded() / 10 }
    }

    static func recordNavigation(target: Int, item: Int?, oldest: Int?) {
        #if DEBUG
        guard targetSeq != nil || notification != nil else { return }
        writeReport("navigation-report", ["target": target, "item": item ?? -1, "oldest": oldest ?? -1])
        #endif
    }

    static func recordHistory(_ thread: ThreadState) {
        #if DEBUG
        guard history, !thread.rows.isEmpty, !thread.isLoading, !thread.isLoadingHistory else { return }
        writeReport("board-history-report", ["oldest": thread.rows.first?.seq ?? -1, "rows": thread.rows.count,
            "rounds": thread.fold.board.rounds.count, "todos": thread.fold.board.todos.count,
            "sources": thread.fold.board.sources.count, "complete": thread.moreBefore ? 0 : 1])
        #endif
    }

    /// The scrolled-up run's offsets (`TC_TEST_SCROLL_UP`): the offset the
    /// reader was left at, the lowest and highest seen since, how many, and
    /// the rows and last seq at the start and now. Rewritten on each sample.
    static func recordScrollHold(_ hold: ScrollHold) {
        #if DEBUG
        guard scrollUp, let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
              let data = try? JSONEncoder().encode(hold) else { return }
        try? data.write(to: documents.appending(path: "scroll-hold.json"), options: .atomic)
        #endif
    }

    struct ScrollHold: Codable {
        var startOffset: Double
        var minOffset: Double
        var maxOffset: Double
        var samples: Int
        var rowsAtStart: Int
        var rows: Int
        var seqAtStart: Int
        var seq: Int
        var atBottom: Bool
    }

    /// The drag-hold run's samples (`TC_TEST_STREAM_DRAG`), offsets in tenths of a point.
    static func recordDragHold(_ fields: [String: Int]) {
        #if DEBUG
        guard streamDrag else { return }
        writeReport("drag-hold", fields)
        #endif
    }

    /// Outbox 2's `request-send` run: the request sheet has its rows (Documents/request-sheet.json, its ticked
    /// count), so the proof's looks start on the sheet and never on the relaunch's empty launch screen.
    static func recordRequestLoaded(ticked: Int) {
        #if DEBUG
        guard action == "request-send" else { return }
        writeReport("request-sheet", ["ticked": ticked])
        #endif
    }

    /// A Work place's list has its first answer (`WorkPlaceScreen`): Documents/place-<place>.json holds its row count and
    /// whether the read failed, rewritten as either changes. The proof's ready file for a place shot, and the count
    /// scripts/lib/work_place_check.py holds. Written under a proof's launch route alone.
    static func recordPlaceLoaded(_ place: String, rows: Int, failed: Bool) {
        #if DEBUG
        guard env["TC_TEST_ROUTE"] != nil else { return }
        writeReport("place-\(place)", ["rows": rows, "failed": failed ? 1 : 0])
        #endif
    }

    #if DEBUG
    private static func writeReport(_ name: String, _ fields: [String: Int]) {
        guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
              let data = try? JSONEncoder().encode(fields) else { return }
        try? data.write(to: documents.appending(path: "\(name).json"), options: .atomic)
    }
    #endif

}
