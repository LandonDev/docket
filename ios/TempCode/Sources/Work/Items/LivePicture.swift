import AVFoundation
import LocalAuthentication
import Network
import SwiftUI
import TempCodeClient
import TempCodeContract

/// A stream's samples on an `AVSampleBufferDisplayLayer` (docs/agents/live-video.md "The viewer"): each sample is shown
/// as it comes, and the layer keeps the last one, so a stream that ends leaves its last picture as the still. `LiveVideo`
/// hands it samples off the main actor; the layer's renderer takes them on any thread.
final class DisplayLayerView: UIView, nonisolated VideoSampleSink {
    override class var layerClass: AnyClass { AVSampleBufferDisplayLayer.self }
    var display: AVSampleBufferDisplayLayer { layer as! AVSampleBufferDisplayLayer }
    /// the layer's renderer, taken once at init so no sample reaches for the view
    nonisolated(unsafe) private var renderer: AVSampleBufferVideoRenderer?

    override init(frame: CGRect) {
        super.init(frame: frame)
        display.videoGravity = .resizeAspect
        renderer = display.sampleBufferRenderer
        isUserInteractionEnabled = false
    }

    required init?(coder: NSCoder) { nil }

    nonisolated func enqueue(_ sample: CMSampleBuffer) -> Bool {
        guard let renderer, renderer.status != .failed else { return false }
        renderer.enqueue(sample)
        return renderer.status != .failed
    }

    nonisolated func flush() {
        renderer?.flush()
    }
}

/// The display layer in SwiftUI. One layer per stream, moved to whichever place holds it: the list's picture gives it
/// to its full screen while that is open, so both show the same stream (`LiveLayer`).
struct DisplayLayer: UIViewRepresentable {
    let view: DisplayLayerView
    /// this place holds the layer now
    var holds = true

    func makeUIView(context: Context) -> UIView {
        let host = UIView()
        host.isUserInteractionEnabled = false
        adopt(host)
        return host
    }

    func updateUIView(_ host: UIView, context: Context) { adopt(host) }

    private func adopt(_ host: UIView) {
        guard holds, view.superview !== host else { return }
        view.removeFromSuperview()
        view.frame = host.bounds
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        host.addSubview(view)
    }
}

/// A picture's one layer, and whether its full screen holds it now.
@MainActor @Observable
final class LiveLayer {
    @ObservationIgnored let view = DisplayLayerView()
    var full = false
}

/// Whether the phone's path costs him money now (`NWPath.isExpensive`: mobile data, a hotspot): a stream then waits
/// for his tap instead of starting by itself.
@MainActor @Observable
final class NetworkCost {
    static let shared = NetworkCost()
    private(set) var expensive = false
    @ObservationIgnored private let monitor = NWPathMonitor()

    private init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let expensive = path.isExpensive
            Task { @MainActor in self?.expensive = expensive }
        }
        monitor.start(queue: DispatchQueue(label: "tc.network-cost"))
    }
}

/// The computer a thread drives, live (docs/IOS-DESIGN.md "Work on the phone"): the stream while the picture is on
/// screen and the app is active, at the phone's own width; a tap opens it full screen on the same stream. On mobile
/// data it waits for the one control that starts it. A stream that is over leaves its last picture, or says in one
/// muted line why there is none. A computer's whole screen (`screen`) waits for Watch on any network, and on mobile
/// data asks once more before it plays.
struct LivePicture: View {
    let client: EnvironmentClient
    let threadId: String
    /// where the computer runs, for the line a refused stream shows
    let place: String
    /// the computer whose whole screen this is (`threadId` is its `screen:` key); nil for a thread's computer
    var screen: ScreenMachine?
    @State private var video: LiveVideo?
    @State private var askingData = false
    @State private var width: CGFloat = 0
    @State private var layer = LiveLayer()
    @State private var onScreen = false
    @State private var asked = false
    @State private var fullScreen = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.displayScale) private var displayScale
    private let cost = NetworkCost.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            picture
            if let line = video.flatMap({ LiveWords.line($0.phase, place: place, screen: screen != nil) }) {
                QuietNote(text: line.text, action: line.retry ? (title: "Try Again", run: { restart() }) : nil)
            }
        }
        .onAppear {
            onScreen = true
            follow()
        }
        .onDisappear {
            onScreen = false
            follow()
        }
        .onChange(of: scenePhase) { follow() }
        .onChange(of: cost.expensive) { follow() }
        #if DEBUG
        .task {
            // the video set: `TC_TEST_OPEN=live-full` (or `live-drive`, which then takes over) opens the picture full
            // screen once it plays, as a tap would
            guard TestHooks.open == "live-full" || TestHooks.open == "live-drive" else { return }
            for _ in 0..<150 {
                if video?.hasFrames == true, TestHooks.once("live-full") {
                    openFull()
                    return
                }
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
        #endif
        .fullScreenCover(isPresented: $fullScreen, onDismiss: {
            layer.full = false
            follow()
        }) {
            if let video {
                FullScreenLive(client: client, threadId: threadId, place: place, screen: screen, video: video, layer: layer)
            }
        }
        .confirmationDialog(ScreenMachines.mobileDataTitle, isPresented: $askingData, titleVisibility: .visible) {
            Button(ScreenMachines.mobileDataPress) { watch() }
        } message: {
            Text(ScreenMachines.mobileDataDetail)
        }
    }

    /// He pressed Watch: a whole screen on mobile data asks first.
    private func pressWatch() {
        if screen != nil, cost.expensive { askingData = true } else { watch() }
    }

    private func watch() {
        asked = true
        follow()
    }

    private var picture: some View {
        ZStack {
            // The desktop's stage under the picture, which keeps its own colours.
            RoundedRectangle.fieldCorner.fill(Surface.sidebar)
            DisplayLayer(view: layer.view, holds: !layer.full)
            if waitsForTap {
                PillButton("Watch", icon: .playFill) { pressWatch() }
                .accessibilityIdentifier("live-watch")
            } else if video?.phase == .opening, video?.hasFrames != true {
                ProgressView()
            }
        }
        .aspectRatio(aspect, contentMode: .fit)
        .clipShape(RoundedRectangle.fieldCorner)
        .overlay { RoundedRectangle.fieldCorner.stroke(Edge.border, lineWidth: Hairline.thickness(scale: displayScale)) }
        .contentShape(RoundedRectangle.fieldCorner)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onTapGesture {
            // a picture that plays, or one the display shows another page in place of: full screen takes it
            guard !waitsForTap, video?.hasFrames == true || video?.phase == .refused(.busy) else { return }
            openFull()
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(screen.map { "\($0.name)’s screen" } ?? "The computer the agent is using")
        .accessibilityIdentifier("live-picture")
        #if DEBUG
        .task(id: video.map(ObjectIdentifier.init)) { await video?.noteFrames() }
        .onChange(of: phaseName) { _, name in LayoutProbe.note("videoPhase", name) }
        #endif
    }

    private var aspect: CGFloat { LiveWords.aspect(video) }

    private var waitsForTap: Bool { (cost.expensive || screen != nil) && !asked && !(video?.isRunning ?? false) && video?.hasFrames != true }

    private var phaseName: String {
        switch video?.phase {
        case nil, .idle?: "idle"
        case .opening?: "opening"
        case .playing?: "playing"
        case .refused?: "refused"
        case .over(let face, _)?: "over-\(face.rawValue)"
        }
    }

    private func openFull() {
        layer.full = true
        fullScreen = true
    }

    /// Runs the stream while it is on screen (here or full screen), the app active and (on mobile data) he asked; stops
    /// it otherwise.
    private func follow() {
        let wanted = (onScreen || fullScreen) && scenePhase == .active && ((!cost.expensive && screen == nil) || asked)
        let video = self.video ?? LiveVideo(client: client, threadId: threadId)
        if self.video == nil { self.video = video }
        if wanted, !video.isRunning, !isOver(video.phase) {
            video.start(sink: layer.view, maxEdge: video.asked?.maxEdge ?? LiveWords.edge(width: width, scale: displayScale, screen: screen != nil), take: video.asked?.take ?? false, drive: video.asked?.drive ?? false)
        } else if !wanted, video.isRunning {
            video.stop()
        }
    }

    private func restart() {
        video?.stop()
        video = LiveVideo(client: client, threadId: threadId)
        follow()
    }

    private func isOver(_ phase: LiveVideo.Phase) -> Bool {
        if case .over = phase { return true }
        if case .refused = phase { return true }
        return false
    }
}

/// What a stream's place says, in the desktop's words (surfaces/threads/computer/Viewport.tsx).
enum LiveWords {
    static let stopped = "The preview stopped"
    static let permission = "Turn on Screen Recording for Docket in System Settings"
    /// `busy`: the box's one display shows another page; full screen takes it
    static let busy = "Another page is on screen"

    /// The one muted line in the picture's place, and whether Retry goes with it; nil while it plays. A whole screen's
    /// refusal is the watched computer's (`ScreenMachines.refusedLine`).
    static func line(_ phase: LiveVideo.Phase, place: String, screen: Bool = false) -> (text: String, retry: Bool)? {
        if screen, case .refused(let reason) = phase, let text = ScreenMachines.refusedLine(reason, name: place) { return (text, false) }
        return switch phase {
        case .refused(.busy?): (busy, false)
        case .refused(.permission?): (permission, false)
        case .refused: ("Shown on \(place) only", false)
        case .over(.stopped, let retry): (stopped, retry)
        case .over(.permission, _): (permission, false)
        default: nil
        }
    }

    static func aspect(_ video: LiveVideo?) -> CGFloat {
        guard let video, video.width > 0, video.height > 0 else { return 1.6 }
        return CGFloat(video.width) / CGFloat(video.height)
    }

    /// The long edge to ask for: the picture's width in pixels, in steps of 64, inside the wire's bounds (`videoEdge`
    /// in src/renderer/src/lib/video/support.ts); before it is measured, the wire's link edge.
    static func edge(width: CGFloat, scale: CGFloat, screen: Bool = false) -> Int {
        guard width > 0 else { return 1_280 }
        let edge = min(3_840, max(256, Int((width * scale / 64).rounded(.up) * 64)))
        return screen ? ScreenMachines.edge(edge) : edge
    }
}

/// The picture full screen, on black, on the list's own stream (docs/IOS-DESIGN.md "Work on the phone"): it asks to
/// take the box's display, and opens the stream again at the new size when he turns the phone. Its foot holds Take
/// Over where the computer takes input and Stop; while he drives, the keyboard, Paste, Copy and Hand Back. His touches go to
/// the computer as `PhoneDriving` maps them; a pinch zooms the picture here alone. A computer's whole screen has no Stop:
/// Take Over asks Face ID each time, and while he drives the foot holds the keyboard, its Keys and Hand Back.
private struct FullScreenLive: View {
    let client: EnvironmentClient
    let threadId: String
    let place: String
    let screen: ScreenMachine?
    let video: LiveVideo
    let layer: LiveLayer
    /// his Take over of a whole screen holds: the box said yes (a screen has no session row to say it)
    @State private var screenDriving = false
    @State private var surface = DriveControl()
    @State private var input: PhoneDriving
    @State private var landscape: Bool?
    @State private var pressing = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.displayScale) private var displayScale

    init(client: EnvironmentClient, threadId: String, place: String, screen: ScreenMachine?, video: LiveVideo, layer: LiveLayer) {
        self.client = client
        self.threadId = threadId
        self.place = place
        self.screen = screen
        self.video = video
        self.layer = layer
        // A paste from the keyboard (⌘V) is the Paste button's press: `video.paste` needs approve.
        let pastes = client.work.may(.videoPaste)
        _input = State(initialValue: PhoneDriving(send: { [weak video] in video?.input($0) }, paste: { [weak video] text in
            guard pastes else { return }
            Task { try? await video?.paste(text) }
        }, typesText: screen != nil))
    }

    /// The tile this screen shows now: its thread's, or its pane's page once Take Over moved the row there.
    private var tile: ComputerTile? {
        ComputerTiles.find(ComputerEntries.tiles([client]), host: client.environment.id, threadId: threadId, pane: ComputerEntries.pane(of: threadId, on: client))
    }

    private var driving: Bool { screen != nil ? screenDriving : Self.drives(tile) }

    private static func drives(_ tile: ComputerTile?) -> Bool { tile?.driving == true && tile?.drivable == true }

    var body: some View {
        // one scan of the computer entries a pass: the surface, the foot and the watches read the same tile
        let tile = self.tile
        let driving = screen != nil ? screenDriving : Self.drives(tile)
        ZStack {
            Color.black.ignoresSafeArea()
            DriveSurface(control: surface, layer: layer, aspect: LiveWords.aspect(video), input: driving && video.asked?.drive == true ? input : nil)
                .ignoresSafeArea(.keyboard)
                .onGeometryChange(for: CGSize.self) { $0.size } action: { turned($0) }
            if video.phase == .opening, !video.hasFrames {
                // Dark is set for the whole cover: the root's spinner turns in its light ink on the black.
                ProgressView()
            }
        }
        .overlay(alignment: .topTrailing) {
            Button("Done") { dismiss() }
                .tcButton(.floating(.plain))
                .padding(Layout.textEdge)
                .accessibilityIdentifier("live-done")
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { foot(tile, driving: driving) }
        .environment(\.colorScheme, .dark)
        .onChange(of: driving) { ask() }
        .onChange(of: tile?.threadId) { ask() }
        .onDisappear {
            input.release()
            surface.keyboard(false)
            // a whole screen is handed back as he leaves it, as the desktop's last place showing it does
            if screenDriving { driveScreen(owner: false) }
        }
        .accessibilityIdentifier("live-full-screen")
        #if DEBUG
        .onChange(of: driving, initial: true) { _, on in LayoutProbe.note("videoDriving", on ? "1" : "0") }
        .task { await video.noteFrames() }
        .task { await testDrive() }
        #endif
    }

    /// One row at the foot: the line a stream that is not playing says, then the buttons, at their full size.
    private func foot(_ tile: ComputerTile?, driving: Bool) -> some View {
        VStack(spacing: 8) {
            if let line = LiveWords.line(video.phase, place: place) {
                Text(line.text).textStep(.meta).multilineTextAlignment(.center)
            }
            if let error {
                Text(error).textStep(.meta, tint: Tint.destructiveText).multilineTextAlignment(.center)
            }
            // Each press as the host judges it (KeyMay): drive and Stop need operate, Paste approve.
            if let screen {
                screenFoot(screen, driving: driving).disabled(pressing)
            } else if let tile {
                HStack(spacing: 12) {
                    if driving, client.work.may(.computerDrive) {
                        iconButton(surface.keyboardUp ? "keyboard.chevron.compact.down" : "keyboard", label: surface.keyboardUp ? "Hide Keyboard" : "Keyboard", id: "live-keyboard") {
                            surface.keyboard(!surface.keyboardUp)
                        }
                        if client.work.may(.videoPaste) {
                            iconButton("doc.on.clipboard", label: "Paste", id: "live-paste") {
                                if let text = UIPasteboard.general.string, !text.isEmpty { Task { try? await video.paste(text) } }
                            }
                        }
                        // His copy in the page, onto this phone's clipboard (`video.copy`, approve; M5b).
                        if client.work.may(.videoCopy) {
                            iconButton("doc.on.doc", label: "Copy", id: "live-copy") { copy() }
                        }
                        Button("Hand Back") { drive(tile, owner: false) }
                            .tcButton(.floating(.primary))
                            .accessibilityIdentifier("live-hand-back")
                    } else {
                        if !tile.idle, client.work.may(.computerStop) {
                            iconButton("stop.fill", label: "Stop", id: "live-stop") { stop(tile) }
                        }
                        if tile.drivable, client.work.may(.computerDrive) {
                            Button("Take Over") { drive(tile, owner: true) }
                                .tcButton(.floating(.plain))
                                .accessibilityIdentifier("live-take-over")
                        }
                    }
                }
                .disabled(pressing)
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.bottom, 8)
    }

    /// A whole screen's foot: Take Over while he watches; while he drives, the keyboard, the keys it has not, and Hand
    /// Back. No Paste or Copy: ⌘V and Ctrl+V in Keys paste that computer's own clipboard.
    private func screenFoot(_ screen: ScreenMachine, driving: Bool) -> some View {
        HStack(spacing: 12) {
            if driving {
                iconButton(surface.keyboardUp ? "keyboard.chevron.compact.down" : "keyboard", label: surface.keyboardUp ? "Hide Keyboard" : "Keyboard", id: "live-keyboard") {
                    surface.keyboard(!surface.keyboardUp)
                }
                Menu {
                    ForEach(ScreenKeys.of(screen.platform)) { chord in
                        Button(chord.label) { input.chord(chord.keys) }
                    }
                } label: {
                    Image(icon: .command)
                }
                .tcButton(.floating(.plain))
                .accessibilityLabel("Keys")
                .accessibilityIdentifier("live-keys")
                Button("Hand Back") { driveScreen(owner: false) }
                    .tcButton(.floating(.primary))
                    .accessibilityIdentifier("live-hand-back")
            } else if !screen.locked, client.work.key.drivesScreen {
                Button("Take Over") { driveScreen(owner: true) }
                    .tcButton(.floating(.plain))
                    .accessibilityIdentifier("live-take-over")
            }
        }
    }

    private func iconButton(_ glyph: String, label: String, id: String, run: @escaping () -> Void) -> some View {
        Button(action: run) {
            // The keyboard's own dismiss key stays the system's drawing (IOS_SYSTEM_SYMBOLS); every other is ours.
            if glyph == "keyboard.chevron.compact.down" {
                Image(systemName: "keyboard.chevron.compact.down")
            } else {
                Image(icon: Icon(named: glyph))
            }
        }
        .tcButton(.floating(.plain))
            .accessibilityLabel(label)
            .accessibilityIdentifier(id)
    }

    /// The first size sets what a turn is; a turn asks the stream again at the picture's new width.
    private func turned(_ size: CGSize) {
        guard size.width > 0, size.height > 0 else { return }
        let now = size.width > size.height
        let was = landscape
        landscape = now
        if was == nil || was != now { ask(width: min(size.width, size.height * LiveWords.aspect(video)), turned: was != nil) }
    }

    /// What this screen needs of the stream: the display taken, his wheel when he drives, the size after a turn.
    private func ask(width: CGFloat? = nil, turned: Bool = false) {
        let edge = turned ? LiveWords.edge(width: width ?? 0, scale: displayScale, screen: screen != nil) : (video.asked?.maxEdge ?? LiveWords.edge(width: width ?? 0, scale: displayScale, screen: screen != nil))
        if !driving {
            input.release()
            surface.keyboard(false)
        }
        // the box's one display is taken for its own pages alone; a whole screen is the computer's
        video.want(.init(threadId: tile?.threadId ?? threadId, maxEdge: edge, take: screen == nil, drive: driving))
    }

    /// Take Over or Hand Back, one call on the host (`computer.drive`), which stops what drove it after he has it.
    private func drive(_ tile: ComputerTile, owner: Bool) {
        pressing = true
        error = nil
        Task {
            defer { pressing = false }
            do {
                _ = try await client.request(Methods.ComputerDrive.self, .init(computer: tile.driveName, driver: owner ? .owner : .agent))
            } catch {
                self.error = ActionError.wrap(error).message
            }
        }
    }

    /// Take Over or Hand Back of a whole screen: `computer.drive` on the lane the box relays it on, which asks that
    /// computer. Take Over asks Face ID first, each time; the box carries it only then (`faceId`).
    private func driveScreen(owner: Bool) {
        guard let screen else { return }
        pressing = true
        error = nil
        Task {
            defer { pressing = false }
            if owner {
                let passed = (try? await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: ScreenMachines.faceIDReason(screen))) ?? false
                guard passed else { return }
            } else {
                // nothing more goes down: what he holds is let go before the computer hears the Hand back
                input.release()
                screenDriving = false
            }
            do {
                _ = try await client.request(Methods.ComputerDrive.self, .init(computer: screen.key, driver: owner ? .owner : .agent, faceId: owner ? true : nil))
                if owner { screenDriving = true }
            } catch {
                if owner { self.error = ActionError.wrap(error).message }
            }
        }
    }

    /// The far clipboard's text after his copy there, onto this phone's clipboard.
    private func copy() {
        error = nil
        Task {
            do {
                if let text = try await video.copy(), !text.isEmpty {
                    UIPasteboard.general.string = text
                    FleetToastCenter.shared.post(note: "Copied")
                } else {
                    FleetToastCenter.shared.post(message: "Nothing to copy")
                }
            } catch {
                self.error = ActionError.wrap(error).message
            }
        }
    }

    /// Stop: computer use ends for the thread's turn, on the thread's own host (`computer.stop`).
    private func stop(_ tile: ComputerTile) {
        pressing = true
        error = nil
        Task {
            defer { pressing = false }
            do {
                _ = try await client.request(Methods.ComputerStop.self, .init(sessionId: tile.threadId))
            } catch {
                self.error = ActionError.wrap(error).message
            }
        }
    }

    #if DEBUG
    /// The video set: `TC_TEST_OPEN=live-drive` takes over once the picture plays, then, once a stream he drives shows
    /// frames, taps its middle and types "Hi", so the server counts his input.
    private func testDrive() async {
        guard TestHooks.open == "live-drive" else { return }
        for _ in 0..<200 {
            if let tile, tile.drivable, !driving, video.hasFrames, TestHooks.once("live-take-over") { drive(tile, owner: true) }
            if driving, video.asked?.drive == true, video.phase == .playing, video.hasFrames, TestHooks.once("live-tap") {
                try? await Task.sleep(for: .milliseconds(500))
                input.tap(0.5, 0.5)
                input.type("Hi")
                return
            }
            try? await Task.sleep(for: .milliseconds(100))
        }
    }
    #endif
}

#if DEBUG
extension LiveVideo {
    /// The video set's count of frames shown (`videoFrames`), four times a second while a place shows the stream.
    func noteFrames() async {
        guard !LayoutProbe.off else { return }
        await watchFrames(every: .milliseconds(250)) { LayoutProbe.note("videoFrames", "\($0)") }
    }
}
#endif

/// What the full screen's buttons ask of its touch surface: the keyboard up or down.
@MainActor @Observable
final class DriveControl {
    private(set) var keyboardUp = false
    @ObservationIgnored weak var view: DriveView?

    func keyboard(_ up: Bool) {
        guard let view else { return }
        if up { view.keys.becomeFirstResponder() } else if view.keys.isFirstResponder { view.keys.resignFirstResponder() }
        keyboardUp = view.keys.isFirstResponder
    }

    func keyboardLeft() { keyboardUp = false }
}

/// The full screen's picture and his touches on it, in UIKit for its gestures.
private struct DriveSurface: UIViewRepresentable {
    let control: DriveControl
    let layer: LiveLayer
    let aspect: CGFloat
    /// his input while he drives; nil while he watches
    let input: PhoneDriving?

    func makeUIView(context: Context) -> DriveView {
        let view = DriveView()
        control.view = view
        view.control = control
        updateUIView(view, context: context)
        return view
    }

    func updateUIView(_ view: DriveView, context: Context) {
        if layer.full, layer.view.superview !== view.picture {
            layer.view.removeFromSuperview()
            layer.view.frame = view.picture.bounds
            layer.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.picture.addSubview(layer.view)
        }
        view.aspect = aspect
        view.input = input
    }
}

/// The picture at its own aspect inside the screen, zoomed by a pinch, and the gestures that drive it: a tap clicks, a
/// long press right-clicks, one finger drags with the button down, two scroll. Watching, one finger pans a zoomed
/// picture instead.
final class DriveView: UIView {
    let picture = UIView()
    let keys = KeyCatcher()
    weak var control: DriveControl?
    var aspect: CGFloat = 1.6 {
        didSet { if aspect != oldValue { setNeedsLayout() } }
    }
    var input: PhoneDriving? {
        didSet { [tap, press, scroll].forEach { $0.isEnabled = input != nil } }
    }
    private var zoom: CGFloat = 1
    private var offset = CGPoint.zero
    private var pinchFrom: (zoom: CGFloat, point: CGPoint)?
    private var panFrom = CGPoint.zero
    private lazy var tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
    private lazy var press = UILongPressGestureRecognizer(target: self, action: #selector(pressed))
    private lazy var drag = UIPanGestureRecognizer(target: self, action: #selector(dragged))
    private lazy var scroll = UIPanGestureRecognizer(target: self, action: #selector(scrolled))
    private lazy var pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched))

    override init(frame: CGRect) {
        super.init(frame: frame)
        picture.isUserInteractionEnabled = false
        addSubview(picture)
        addSubview(keys)
        keys.typed = { [weak self] in self?.input?.type($0) }
        keys.deleted = { [weak self] in self?.input?.deleteBackward() }
        keys.left = { [weak self] in self?.control?.keyboardLeft() }
        drag.maximumNumberOfTouches = 1
        scroll.minimumNumberOfTouches = 2
        scroll.maximumNumberOfTouches = 2
        for gesture in [tap, press, drag, scroll, pinch] as [UIGestureRecognizer] { addGestureRecognizer(gesture) }
        isAccessibilityElement = true
        accessibilityLabel = "The computer the agent is using"
    }

    required init?(coder: NSCoder) { nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        let fit = AVMakeRect(aspectRatio: CGSize(width: aspect, height: 1), insideRect: bounds)
        picture.transform = .identity
        picture.frame = fit
        applyZoom()
    }

    /// Where a gesture is, as shares of the picture: its own coordinates undo the zoom.
    private func share(_ gesture: UIGestureRecognizer) -> (Double, Double) {
        let p = gesture.location(in: picture)
        let size = picture.bounds.size
        guard size.width > 0, size.height > 0 else { return (0, 0) }
        return (p.x / size.width, p.y / size.height)
    }

    @objc private func tapped(_ g: UITapGestureRecognizer) {
        let (x, y) = share(g)
        input?.tap(x, y)
    }

    @objc private func pressed(_ g: UILongPressGestureRecognizer) {
        guard g.state == .began else { return }
        let (x, y) = share(g)
        input?.longPress(x, y)
    }

    @objc private func dragged(_ g: UIPanGestureRecognizer) {
        guard let input else {
            // watching: one finger moves a zoomed picture
            guard zoom > 1 else { return }
            if g.state == .began { panFrom = offset }
            let t = g.translation(in: self)
            offset = CGPoint(x: panFrom.x + t.x, y: panFrom.y + t.y)
            applyZoom()
            if g.state == .ended || g.state == .cancelled { settle() }
            return
        }
        let (x, y) = share(g)
        switch g.state {
        case .began:
            // where the finger came down, before the pan's own slop
            let t = g.translation(in: picture)
            let size = picture.bounds.size
            input.dragBegan(x - t.x / max(size.width, 1), y - t.y / max(size.height, 1))
            input.dragMoved(x, y)
        case .changed: input.dragMoved(x, y)
        case .ended, .cancelled, .failed: input.dragEnded(x, y)
        default: break
        }
    }

    @objc private func scrolled(_ g: UIPanGestureRecognizer) {
        guard g.state == .changed || g.state == .ended else { return }
        let t = g.translation(in: picture)
        g.setTranslation(.zero, in: picture)
        let (x, y) = share(g)
        input?.scroll(dx: t.x, dy: t.y, x, y)
    }

    /// The pinch zooms the picture here alone, about the point between the fingers, which it follows.
    @objc private func pinched(_ g: UIPinchGestureRecognizer) {
        // a point of the picture at `q` from its middle shows at center + offset + zoom × q
        let at = g.location(in: self)
        let center = picture.center
        switch g.state {
        case .began:
            pinchFrom = (zoom, CGPoint(x: (at.x - center.x - offset.x) / zoom, y: (at.y - center.y - offset.y) / zoom))
        case .changed:
            guard let from = pinchFrom else { return }
            zoom = min(4, max(1, from.zoom * g.scale))
            offset = CGPoint(x: at.x - center.x - zoom * from.point.x, y: at.y - center.y - zoom * from.point.y)
            applyZoom()
        default:
            pinchFrom = nil
            settle()
        }
    }

    /// Back inside the screen: no edge of a zoomed picture leaves a gap, and a picture zoomed out all the way is centered.
    private func settle() {
        if zoom < 1.02 { zoom = 1 }
        let room = CGPoint(x: (zoom - 1) * picture.bounds.width / 2, y: (zoom - 1) * picture.bounds.height / 2)
        offset = CGPoint(x: min(room.x, max(-room.x, offset.x)), y: min(room.y, max(-room.y, offset.y)))
        UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.25, delay: 0, options: [.curveEaseOut, .beginFromCurrentState]) {
            self.applyZoom()
        }
    }

    private func applyZoom() {
        picture.transform = CGAffineTransform(translationX: offset.x, y: offset.y).scaledBy(x: zoom, y: zoom)
    }
}

/// The keyboard he raises while he drives: what it types, as the keys say it, with nothing changed on the way (no
/// autocorrection, capitals, smart quotes or dashes).
final class KeyCatcher: UIView, UIKeyInput {
    var typed: ((String) -> Void)?
    var deleted: (() -> Void)?
    var left: (() -> Void)?

    var autocorrectionType: UITextAutocorrectionType = .no
    var autocapitalizationType: UITextAutocapitalizationType = .none
    var spellCheckingType: UITextSpellCheckingType = .no
    var smartQuotesType: UITextSmartQuotesType = .no
    var smartDashesType: UITextSmartDashesType = .no
    var smartInsertDeleteType: UITextSmartInsertDeleteType = .no
    var inlinePredictionType: UITextInlinePredictionType = .no
    var keyboardAppearance: UIKeyboardAppearance = .dark

    override var canBecomeFirstResponder: Bool { true }
    // always text before the caret, so delete always reaches the page
    var hasText: Bool { true }
    func insertText(_ text: String) { typed?(text) }
    func deleteBackward() { deleted?() }

    override func resignFirstResponder() -> Bool {
        let done = super.resignFirstResponder()
        if done { left?() }
        return done
    }
}
