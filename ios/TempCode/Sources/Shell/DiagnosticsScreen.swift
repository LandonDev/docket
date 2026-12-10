import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

/// Settings → Diagnostics. Two checks run on the
/// thread the person last opened, with the drivers the simulator's `perf`
/// proof uses (Sources/Perf): the scroll check moves the transcript at
/// 3,000 pt/s up and back twice, the typing check types 120 characters into
/// its composer and takes them out again. Each pushes that thread, runs, and
/// comes back with what the phone measured. Work Checks holds this launch's
/// marks, the list check (`WorkListCheck`: 1,000 sample files in the Files
/// place's frame, pushed, scrolled and counted, then popped), the repeating
/// tasks alive (`TickLedger`) and the Work cache's size and protection; under
/// them is iOS's own scroll hitch measure from MetricKit, when it has sent
/// one. Settings' grammar: the desktop's Page rows, a heading over each
/// group, each check's Run a row in its place, one closing sentence.
struct DiagnosticsScreen: View {
    @Environment(AppModel.self) private var model
    @State private var scroll: PerfReport?
    @State private var typing: PerfReport?
    /// The thread pushed for the check that is running.
    @State private var running: ThreadKey?
    @State private var failure: String?
    @State private var shared: URL?
    /// The list check's fixture, pushed while it runs.
    @State private var listing = false
    @State private var listCheck = WorkListCheck()
    /// The Work cache's file facts, read from disk as the screen shows, never in its body.
    @State private var workCache = WorkCacheFile.Facts()
    private let session = PerfSession.shared

    var body: some View {
        let target = session.lastThread
        let title = target.flatMap { key in model.registry.client(key.environmentId)?.session(key.sessionId)?.title }
        let hitch = HitchMetrics.stored
        ScrollViewReader { proxy in
        List {
            Section {
                fact("Thread", title ?? "None")
                if let failure {
                    InlineFieldError(message: failure)
                        .padding(.vertical, 6)
                        .tcRow()
                        .rowAppearTransition()
                }
                SectionNote(title == nil ? "Open a thread, then come back here." : "Both checks run on the thread you last opened.")
            }

            // Each check's run is a row of its own, first in its group, as the act the facts under it answer.
            Section {
                Button("Run Scroll Check") { start(.scrollCheck) }
                    .tcButton(.secondary, fill: true)
                    .disabled(title == nil)
                    .padding(.vertical, Layout.pageRowVertical)
                    .tcRow()
                if let scroll {
                    fact("Late Frames", DiagnosticsText.late(scroll.late, of: scroll.frames.count))
                    fact("Longest Frame", DiagnosticsText.ms(scroll.frames.worst))
                    fact("Hitch Time", DiagnosticsText.hitch(scroll.hitchMsPerS))
                    fact("Main Thread", DiagnosticsText.ms(scroll.cpuMs.p95))
                }
                SectionNote("Smooth is under 1% late, no frame over 34 ms, under 5 ms of hitches per second and 4 ms of main thread in most frames.")
            } header: {
                SectionHeader("Scrolling")
            }

            Section {
                Button("Run Typing Check") { start(.typingCheck) }
                    .tcButton(.secondary, fill: true)
                    .disabled(title == nil)
                    .padding(.vertical, Layout.pageRowVertical)
                    .tcRow()
                if let typing {
                    fact("Key to Screen", DiagnosticsText.ms(typing.keyWallMs.p95))
                    fact("Slowest Key", DiagnosticsText.ms(typing.keyWallMs.worst))
                }
                SectionNote("Smooth is 17 ms for most keys and 34 ms for the slowest, not counting the keyboard's own delay.")
            } header: {
                SectionHeader("Typing")
            }

            Section {
                fact("First Frame", DiagnosticsText.mark(LaunchClock.marks.firstFrameMs))
                fact("Cached Row", DiagnosticsText.mark(LaunchClock.marks.cachedRowMs))
                Button("Run List Check") { listing = true }
                    .tcButton(.secondary, fill: true)
                    .disabled(listCheck.running)
                    .padding(.vertical, Layout.pageRowVertical)
                    .tcRow()
                if let list = listCheck.report {
                    if let note = list.note {
                        InlineFieldError(message: "The check did not run: \(note).")
                            .padding(.vertical, 6)
                            .tcRow()
                    } else {
                        fact("Rows Built", DiagnosticsText.rows(list))
                        if let misses = DiagnosticsText.listMisses(list) { fact("Rebuilt", misses) }
                        fact("Late Frames", DiagnosticsText.late(list.late, of: list.frames))
                        fact("Hitch Time", DiagnosticsText.hitch(list.hitchMsPerS))
                    }
                }
                fact("Repeating Tasks", DiagnosticsText.clocks(TickLedger.names))
                fact("Work Cache", DiagnosticsText.size(workCache.bytes))
                fact("Protection", DiagnosticsText.protection(workCache.protection))
                SectionNote("Times from this launch's start. The list check scrolls 1,000 sample files.")
            } header: {
                SectionHeader("Work Checks")
            }
            .id(Self.workChecks)

            Section {
                fact("Display", DiagnosticsText.display(maxFramesPerSecond: screenRate, medianMs: (scroll ?? typing)?.frames.p50))
                fact("Scroll Hitches", hitch.map { DiagnosticsText.hitch($0.msPerSecond) } ?? "No Report Yet")
                SectionNote(iosFooter(hitch))
            } header: {
                SectionHeader("From iOS")
            }

            // The wire version this app speaks; the app's own version is Settings' Diagnostics row.
            Section {
                fact("Contract", "\(contractVersion)")
            }

            if let shared {
                Section {
                    ShareLink(item: shared) {
                        Label("Share Report", icon: .squareAndArrowUp)
                    }
                    .tcButton(.secondary, fill: true)
                    .padding(.vertical, Layout.headingAbove)
                    .tcRow()
                }
            }
        }
        .tcList()
        #if DEBUG
        // The access proof's `diagnostics` route: Work Checks at the top, below the fold at the largest text size.
        .task {
            guard ProcessInfo.processInfo.environment["TC_TEST_ROUTE"] == "diagnostics" else { return }
            try? await Task.sleep(for: .milliseconds(300))
            proxy.scrollTo(Self.workChecks, anchor: .top)
        }
        #endif
        }
        .monospacedDigit()
        .pageMeasure(.page)
        .navigationTitle("Diagnostics")
        .tcTitle("Diagnostics")
        .animation(Motion.rowAppear, value: failure)
        .navigationDestination(item: $running) { key in
            if let client = model.registry.client(key.environmentId) {
                ThreadScreen(client: client, sessionId: key.sessionId, performsLaunchAction: false).sidebarButtonPage()
            }
        }
        .navigationDestination(isPresented: $listing) { WorkListFixture(check: listCheck).sidebarButtonPage() }
        .onChange(of: listCheck.report) { _, report in
            guard report != nil else { return }
            listing = false
            shared = DiagnosticsFile.write(scroll: scroll, typing: typing, list: listCheck.report, hitch: HitchMetrics.stored)
        }
        .onChange(of: session.report) { _, report in
            if let report { land(report) }
        }
        .task(id: running) { await giveUp() }
        .onAppear { workCache = WorkCacheFile.facts() }
    }

    private static let workChecks = "work-checks"

    /// One measured fact: the settings row with its value in muted at the end, a hairline under it.
    private func fact(_ title: String, _ value: String) -> some View {
        PageRow(title, value: value)
            .tcRow(.ruled)
    }

    private var screenRate: Int {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        return scene?.screen.maximumFramesPerSecond ?? 60
    }

    private func iosFooter(_ hitch: HitchMetrics.Stored?) -> String {
        if ProcessInfo.processInfo.isLowPowerModeEnabled { return "Low Power Mode holds the screen to 60 Hz." }
        guard let hitch else { return "iOS measures every scroll in the app and reports at most once a day." }
        return "iOS measured every scroll in the app up to \(hitch.end.formatted(date: .abbreviated, time: .omitted))."
    }

    private func start(_ run: PerfRun) {
        guard let target = session.lastThread else { return }
        failure = nil
        session.ask(run, sessionId: target.sessionId)
        running = target
    }

    private func land(_ report: PerfReport) {
        running = nil
        if let note = report.note {
            failure = "The check did not run: \(note)."
            return
        }
        if report.run == PerfRun.scrollCheck.rawValue { scroll = report } else { typing = report }
        shared = DiagnosticsFile.write(scroll: scroll, typing: typing, list: listCheck.report, hitch: HitchMetrics.stored)
    }

    /// A thread that never opened its transcript (it is gone from its host) takes no check.
    private func giveUp() async {
        guard running != nil else { return }
        try? await Task.sleep(for: .seconds(20))
        guard !Task.isCancelled, session.running == nil, session.request != nil else { return }
        session.cancel()
        running = nil
        failure = "The check did not run: the thread did not open."
    }
}

/// The report Share sends: the checks as they were measured, and the phone they ran on.
enum DiagnosticsFile {
    private struct Report: Codable {
        var app: String
        var device: String
        var system: String
        var scroll: PerfReport?
        var typing: PerfReport?
        var list: WorkListReport?
        var scrollHitch: HitchMetrics.Stored?
    }

    static func write(scroll: PerfReport?, typing: PerfReport?, list: WorkListReport?, hitch: HitchMetrics.Stored?) -> URL? {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "0"
        let build = info?["CFBundleVersion"] as? String ?? "0"
        let report = Report(app: "\(version) (\(build))", device: UIDevice.current.model, system: UIDevice.current.systemVersion, scroll: scroll, typing: typing, list: list, scrollHitch: hitch)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .prettyPrinted]
        encoder.dateEncodingStrategy = .iso8601
        let url = FileManager.default.temporaryDirectory.appending(path: "Docket-diagnostics.json")
        guard let data = try? encoder.encode(report), (try? data.write(to: url, options: .atomic)) != nil else { return nil }
        return url
    }
}

/// The Work cache's file as it sits on disk: its bytes with the SQLite sidecars, and the database's protection class.
enum WorkCacheFile {
    struct Facts {
        var bytes: Int64?
        var protection: String?
    }

    static func facts() -> Facts {
        Facts(bytes: bytes(), protection: protection())
    }

    static func bytes() -> Int64? {
        let path = WorkCacheStore.defaultPath().path(percentEncoded: false)
        let sizes = ["", "-wal", "-shm"].compactMap { (try? FileManager.default.attributesOfItem(atPath: path + $0))?[.size] as? Int64 }
        return sizes.isEmpty ? nil : sizes.reduce(0, +)
    }

    static func protection() -> String? {
        let path = WorkCacheStore.defaultPath().path(percentEncoded: false)
        return ((try? FileManager.default.attributesOfItem(atPath: path))?[.protectionKey] as? FileProtectionType)?.rawValue
    }
}
