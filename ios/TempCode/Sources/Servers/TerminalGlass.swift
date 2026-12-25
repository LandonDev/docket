import GameController
@preconcurrency import SwiftTerm
import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

extension Notification.Name {
    /// Ctrl was held for one key, and that key has gone: SwiftTerm's own notice.
    static let terminalControlDone = Notification.Name.terminalViewControlModifierReset
}

/// A server's terminal as the phone draws it: SwiftTerm's view under the rules of the desktop's
/// (src/renderer/src/surfaces/servers/serverXterm.ts). A stranger is at the other end, so what a server prints is
/// drawn and does nothing else here: it sets no title, reaches no clipboard, recolours nothing and is answered nothing
/// (the service answers a program's questions, once, for every screen). A link opens on his press alone.
final class TerminalSheet: SwiftTerm.TerminalView {
    /// This phone has the keyboard: only then does one come up, and only then does a tap reach the program.
    var mine = false {
        didSet {
            guard mine != oldValue else { return }
            // watched, it may still be selected and copied from, with no keyboard in the way
            inputView = mine ? nil : UIView()
            reloadInputViews()
            caretColor = mine ? UIColor(Tint.accent) : .clear
            mouse()
        }
    }
    var type: (Data) -> Void = { _ in }
    var focusMoved: (Bool) -> Void = { _ in }
    private var drawing = false

    override func becomeFirstResponder() -> Bool {
        let took = super.becomeFirstResponder()
        if took { focusMoved(true) }
        return took
    }

    override func resignFirstResponder() -> Bool {
        let gave = super.resignFirstResponder()
        if gave { focusMoved(false) }
        return gave
    }

    func draw(_ bytes: Data) {
        drawing = true
        feed(byteArray: ArraySlice(bytes))
        drawing = false
    }

    /// While a page is drawn anything the terminal says is an answer to a program, and none is his.
    override func send(source: SwiftTerm.Terminal, data: ArraySlice<UInt8>) {
        if !drawing { type(Data(data)) }
    }

    override func paste(_ sender: Any?) {
        guard mine, let text = UIPasteboard.general.string else { return }
        type(TerminalPaste.bytes(text, bracketed: getTerminal().bracketedPasteMode))
    }

    override func bell(source: SwiftTerm.Terminal) {}

    /// The caret stands still, whatever a program asks: SwiftTerm's blink is an endless animation that starts itself
    /// again at once where it cannot run, and then the app is never at rest.
    override func cursorStyleChanged(source: SwiftTerm.Terminal, newStyle: CursorStyle) {
        let steady: CursorStyle = switch newStyle {
        case .blinkBar: .steadyBar
        case .blinkBlock: .steadyBlock
        case .blinkUnderline: .steadyUnderline
        default: newStyle
        }
        super.cursorStyleChanged(source: source, newStyle: steady)
    }

    // MARK: - a keyboard that is attached

    /// Return and the arrows up and down are key commands of the app's too (its lists'), and a view's own come first.
    private static let ours = ["\r", UIKeyCommand.inputUpArrow, UIKeyCommand.inputDownArrow].map { input in
        let command = UIKeyCommand(input: input, modifierFlags: [], action: #selector(typed))
        command.wantsPriorityOverSystemBehavior = true
        return command
    }

    override var keyCommands: [UIKeyCommand]? { mine && markedTextRange == nil ? Self.ours : super.keyCommands }

    @objc private func typed(_ command: UIKeyCommand) {
        let application = getTerminal().applicationCursor
        switch command.input {
        case UIKeyCommand.inputUpArrow: type(TerminalKey.up.bytes(application: application))
        case UIKeyCommand.inputDownArrow: type(TerminalKey.down.bytes(application: application))
        default: type(Data(returnByteSequence))
        }
    }

    override func mouseModeChanged(source: SwiftTerm.Terminal) {
        super.mouseModeChanged(source: source)
        mouse()
    }

    /// Off, a selection stays while output comes; on, his taps are the program's.
    private func mouse() {
        allowMouseReporting = mine && getTerminal().mouseMode != .off
    }
}

/// One terminal's place on the phone: its sheet at exactly the size its driver gave it, in the room this phone has.
/// When he drives, the room makes the size; when he watches, the type shrinks until it fits and then he pans, and the
/// shell hears nothing of it. It outlives the screen that shows it (`TerminalGlasses`).
final class TerminalGlass: UIView, TerminalSink, TerminalViewDelegate, UIGestureRecognizerDelegate {
    let terminalId: String
    private(set) var stream: TerminalStream?
    private let sheet = TerminalSheet(frame: .zero, options: TerminalOptions(cursorStyle: .steadyBar, scrollback: 5000, enableSixelReported: false, kittyImageCacheLimitBytes: 8 * 1024 * 1024))
    private let pan = UIScrollView()
    /// It holds nothing of this terminal yet.
    private var blank = true
    private var size: TerminalStream.Size?
    private var font: Double = 0
    private var fitting: Task<Void, Never>?
    /// The type size he chose, for the terminals he drives.
    var chosen = TerminalRoom.usual { didSet { if chosen != oldValue { setNeedsLayout() } } }
    var onLink: (URL) -> Void = { _ in }
    var onZoom: (Double) -> Void = { _ in }
    var onFocus: (Bool) -> Void = { _ in }
    private var zoomFrom = TerminalRoom.usual

    /// A turn or a keyboard passes through many sizes: the shell hears the one it stops at.
    private static let settle: Duration = .milliseconds(140)

    init(terminalId: String) {
        self.terminalId = terminalId
        super.init(frame: .zero)
        clipsToBounds = true
        pan.contentInsetAdjustmentBehavior = .never
        pan.bounces = false
        pan.showsVerticalScrollIndicator = false
        addSubview(pan)
        pan.addSubview(sheet)
        sheet.contentInsetAdjustmentBehavior = .never
        sheet.inputAccessoryView = nil
        sheet.inputView = UIView()
        sheet.linkHighlightMode = .always
        sheet.terminalDelegate = self
        sheet.type = { [weak self] in self?.stream?.type($0) }
        sheet.focusMoved = { [weak self] in self?.onFocus($0) }
        // The window's title, its icon, his clipboard, a notice, the app's own colours: not a server's to set or read.
        for code in [0, 1, 2, 4, 5, 9, 10, 11, 12, 13, 14, 17, 19, 52, 99, 104, 105, 110, 111, 112, 117, 119, 777, 1337] {
            sheet.getTerminal().registerOscHandler(code: code) { _ in }
        }
        addGestureRecognizer(UIPinchGestureRecognizer(target: self, action: #selector(pinched)))
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        tap.delegate = self
        sheet.addGestureRecognizer(tap)
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (glass: TerminalGlass, _) in glass.paintTheme() }
        paintTheme()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("made in code") }

    private func paintTheme() {
        let light = traitCollection.userInterfaceStyle == .light
        traitCollection.performAsCurrent {
            let ground = UIColor(Surface.background).resolvedColor(with: traitCollection)
            backgroundColor = ground
            sheet.backgroundColor = ground
            sheet.installColors((light ? TerminalPalette.light : TerminalPalette.dark).map { hex in
                SwiftTerm.Color(red8: UInt16(hex >> 16 & 0xff), green8: UInt16(hex >> 8 & 0xff), blue8: UInt16(hex & 0xff))
            })
            sheet.nativeForegroundColor = UIColor(Ink.foreground).resolvedColor(with: traitCollection)
            sheet.nativeBackgroundColor = ground
            sheet.selectedTextBackgroundColor = UIColor(Tint.accent.opacity(0.3)).resolvedColor(with: traitCollection)
            sheet.caretColor = sheet.mine ? UIColor(Tint.accent).resolvedColor(with: traitCollection) : .clear
            sheet.keyboardAppearance = light ? .light : .dark
        }
        sheet.setNeedsDisplay()
    }

    /// One he just opened takes his keys as it appears; the stream keeps them until the shell is his.
    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, NewTerminal.typesIn == terminalId else { return }
        NewTerminal.typesIn = nil
        Task { focus(true) }
    }

    // MARK: - the stream

    /// On screen, drawing this stream.
    func show(_ stream: TerminalStream) {
        self.stream = stream
        stream.show(self, blank: blank)
        blank = false
        setNeedsLayout()
    }

    func hide() {
        stream?.hide(self)
        // a stream let go while nobody looked is asked for whole when this comes back
        stream = nil
        fitting?.cancel()
    }

    /// Who drives moved.
    func drives(_ mine: Bool) {
        guard sheet.mine != mine else { return }
        sheet.mine = mine
        setNeedsLayout()
    }

    func write(_ bytes: Data) { sheet.draw(bytes) }

    func resize(cols: Int, rows: Int) {
        let next = TerminalStream.Size(cols: cols, rows: rows)
        size = next
        place(next)
        setNeedsLayout()
    }

    // MARK: - the room

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 1, bounds.height > 1 else { return }
        pan.frame = bounds
        guard let size else { return ask() }
        let want = sheet.mine ? chosen : TerminalRoom.watched(cols: size.cols, width: bounds.width, cellWidth: Self.cell(chosen).width, at: chosen)
        if want != font { setFont(want) }
        place(size)
        ask()
    }

    /// Tells the stream what this phone could hold, once the room stands still. It passes it on only while he drives.
    private func ask() {
        fitting?.cancel()
        fitting = Task { [weak self] in
            try? await Task.sleep(for: Self.settle)
            guard !Task.isCancelled, let self, window != nil else { return }
            let cell = Self.cell(chosen)
            guard let room = TerminalRoom.size(width: bounds.width, height: bounds.height, cellWidth: cell.width, cellHeight: cell.height) else { return }
            stream?.fit(room)
        }
    }

    /// The sheet at exactly this many cells: its own layout then counts the same, and never tells anyone another size.
    private func place(_ size: TerminalStream.Size) {
        if font == 0 { setFont(chosen) }
        let cell = Self.cell(font)
        // a hair over, so a whole count of cells never reads as one less
        let frame = CGRect(x: 0, y: 0, width: cell.width * CGFloat(size.cols) + 0.25, height: cell.height * CGFloat(size.rows) + 0.25)
        let atEnd = pan.contentOffset.y >= pan.contentSize.height - pan.bounds.height - cell.height
        if sheet.frame != frame {
            sheet.frame = frame
            sheet.layoutIfNeeded()
        }
        pan.contentSize = CGSize(width: max(frame.width.rounded(.down), 1), height: frame.height.rounded(.down))
        // taller than the room, it stands at its last rows: the prompt is there
        let lowest = max(0, pan.contentSize.height - pan.bounds.height)
        if atEnd || pan.contentOffset.y > lowest { pan.contentOffset.y = lowest }
        pan.contentOffset.x = min(pan.contentOffset.x, max(0, pan.contentSize.width - pan.bounds.width))
    }

    private func setFont(_ points: Double) {
        font = points
        // Sized to nothing first: SwiftTerm would else refit its terminal to the old frame and reset the program's modes.
        sheet.frame = .zero
        sheet.font = Self.face(points)
    }

    /// What a room of this many points holds: a first guess for a shell not open yet.
    static func holds(_ room: CGSize, at points: Double) -> TerminalStream.Size? {
        let cell = cell(points)
        return TerminalRoom.size(width: room.width, height: room.height, cellWidth: cell.width, cellHeight: cell.height)
    }

    private static func face(_ points: Double) -> UIFont { .monospacedSystemFont(ofSize: points, weight: .regular) }

    /// A cell of this type size, as SwiftTerm measures it.
    private static func cell(_ points: Double) -> CGSize {
        if let known = cells[points] { return known }
        let font = face(points)
        let scale = UIScreen.main.scale
        let width = ("W" as NSString).size(withAttributes: [.font: font]).width
        let height = ceil(CTFontGetAscent(font) + CTFontGetDescent(font) + CTFontGetLeading(font))
        let cell = CGSize(width: max(1, (width * scale).rounded() / scale), height: max(1, ceil(height * scale) / scale))
        cells[points] = cell
        return cell
    }
    private static var cells: [Double: CGSize] = [:]

    @objc private func pinched(_ pinch: UIPinchGestureRecognizer) {
        guard sheet.mine else { return }
        if pinch.state == .began { zoomFrom = chosen }
        let next = min(TerminalRoom.largest, max(TerminalRoom.smallest, (zoomFrom * pinch.scale).rounded()))
        if next != chosen {
            chosen = next
            onZoom(next)
        }
    }

    /// A web address printed as plain words: SwiftTerm opens only one a program marked as a link.
    @objc private func tapped(_ tap: UITapGestureRecognizer) {
        guard !sheet.allowMouseReporting, !sheet.hasActiveSelection else { return }
        let cell = Self.cell(font)
        let at = tap.location(in: sheet)
        let place = Position(col: Int(at.x / cell.width), row: Int(at.y / cell.height))
        let terminal = sheet.getTerminal()
        guard terminal.link(at: .buffer(place), mode: .explicitOnly) == nil,
              let words = terminal.link(at: .buffer(place), mode: .explicitAndImplicit), let url = WebAddress.read(words) else { return }
        onLink(url)
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    // MARK: - his hands

    func focus(_ on: Bool) { _ = on ? sheet.becomeFirstResponder() : sheet.resignFirstResponder() }
    var typing: Bool { sheet.isFirstResponder }

    var control: Bool {
        get { sheet.controlModifier }
        set { sheet.controlModifier = newValue }
    }

    func press(_ key: TerminalKey) {
        stream?.type(key.bytes(application: sheet.getTerminal().applicationCursor, control: control))
        control = false
    }

    func paste() { sheet.paste(nil) }

    /// What stands on the screen now, as words.
    var screen: String {
        let terminal = sheet.getTerminal()
        let top = Int((sheet.contentOffset.y / Self.cell(font).height).rounded())
        return terminal.getText(start: Position(col: 0, row: top), end: Position(col: terminal.cols, row: top + terminal.rows - 1))
            .replacing(/[ \t]+(?=\n|$)/, with: "")
            .trimmingCharacters(in: .newlines)
    }

    // MARK: - what SwiftTerm tells

    func send(source: SwiftTerm.TerminalView, data: ArraySlice<UInt8>) { stream?.type(Data(data)) }
    func requestOpenLink(source: SwiftTerm.TerminalView, link: String, params: [String: String]) {
        if let url = WebAddress.read(link) { onLink(url) }
    }
    func sizeChanged(source: SwiftTerm.TerminalView, newCols: Int, newRows: Int) {}
    func setTerminalTitle(source: SwiftTerm.TerminalView, title: String) {}
    func hostCurrentDirectoryUpdate(source: SwiftTerm.TerminalView, directory: String?) {}
    func scrolled(source: SwiftTerm.TerminalView, position: Double) {}
    func rangeChanged(source: SwiftTerm.TerminalView, startY: Int, endY: Int) {}
    func clipboardCopy(source: SwiftTerm.TerminalView, content: Data) {}
    func clipboardRead(source: SwiftTerm.TerminalView) -> Data? { nil }
    func bell(source: SwiftTerm.TerminalView) {}
    func iTermContent(source: SwiftTerm.TerminalView, content: ArraySlice<UInt8>) {}
}

/// The last few terminals he had open, as they looked, so going back to one, or coming back to the app, shows it at once.
final class TerminalGlasses {
    static let shared = TerminalGlasses()
    private static let most = 4
    private var kept: [TerminalGlass] = []

    func of(_ terminalId: String) -> TerminalGlass {
        let glass = kept.first { $0.terminalId == terminalId } ?? TerminalGlass(terminalId: terminalId)
        kept.removeAll { $0 === glass }
        kept.append(glass)
        if kept.count > Self.most, let old = kept.firstIndex(where: { $0.superview == nil }) { kept.remove(at: old) }
        return glass
    }

    private var resting: Task<Void, Never>?

    /// The app left the front: a glance at another app keeps the keyboard, and after that the shell is let go, so his
    /// Mac has it back at its own size.
    func appLeft(_ registry: ClientRegistry) {
        resting?.cancel()
        guard let home = serversHome(registry) else { return }
        let time = UIApplication.shared.beginBackgroundTask(withName: "terminal")
        resting = Task {
            try? await Task.sleep(for: .seconds(20))
            if !Task.isCancelled { home.servers.terminals.pause() }
            UIApplication.shared.endBackgroundTask(time)
        }
    }

    func appCame(_ registry: ClientRegistry) {
        resting?.cancel()
        resting = nil
        serversHome(registry)?.servers.terminals.check()
    }
}
