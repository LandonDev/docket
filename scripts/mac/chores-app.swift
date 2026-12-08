// chores-app: "TC Chores", the scratch app the computer-use bench drives for chores modelled on the
// person's own (a slider and a reorderable list, a menu bar item, a contacts table with a sheet). Built by
// scripts/lib/tcProbeApp.ts `buildChoresApp` into `<dir>/TC Chores.app` (bundle id
// dev.landon.tempcode.chores), signed ad hoc, never shipped.
//
//   --mode slider|menubar|people --state <path> --nonce <word>
//   [--rows a,b,c,d,e] [--items a,b,c] [--people "First Last|Phone;First Last|Phone"]
//
// The bench judges the outcome by the state file alone, never by the model's word: the app writes it
// atomically (`<path>.tmp`, then a rename) at launch and after every change the mode counts. Each mode's
// shape is in its class below.
//
// It never activates itself: `open -n -g` launches it in the background, and its window is ordered in
// with `orderFront`, which in an inactive app puts it behind the person's front app. Unlike TC Probe its
// windows take clicks and may become key, since the bench clicks, drags and types into them. A regular
// app, except `--mode menubar`, which is an accessory with a status item and no window. It keeps no saved
// state; SIGTERM ends it through `terminate`, so the status item goes with it, and only the state file is
// left behind.
import AppKit

/// The command line `open --args` passes on. A missing `--mode` or `--state` exits 2.
struct ChoresOptions {
    let mode: String
    let state: String
    let nonce: String
    let rows: [String]
    let items: [String]
    let people: [Person]

    static func parse(_ args: [String]) -> ChoresOptions {
        func value(_ flag: String) -> String? {
            guard let at = args.firstIndex(of: flag), at + 1 < args.count else { return nil }
            return args[at + 1]
        }
        func list(_ flag: String, _ separator: Character) -> [String] {
            (value(flag) ?? "").split(separator: separator).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        }
        guard let mode = value("--mode"), ["slider", "menubar", "people"].contains(mode), let state = value("--state") else {
            FileHandle.standardError.write(Data("usage: --mode slider|menubar|people --state <path> --nonce <word> [--rows a,b] [--items a,b] [--people \"First Last|Phone;...\"]\n".utf8))
            exit(2)
        }
        // "First Last|Phone": the name splits at its first space, so a last name may hold more
        let people = list("--people", ";").map { entry -> Person in
            let parts = entry.split(separator: "|", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
            let name = (parts.first ?? "").split(separator: " ", maxSplits: 1).map(String.init)
            return Person(first: name.first ?? "", last: name.count > 1 ? name[1] : "", phone: parts.count > 1 ? parts[1] : "")
        }
        return ChoresOptions(mode: mode, state: state, nonce: value("--nonce") ?? "", rows: list("--rows", ","), items: list("--items", ","), people: people)
    }
}

struct Person {
    var first: String
    var last: String
    var phone: String

    var json: [String: String] { ["first": first, "last": last, "phone": phone] }
}

/// The state file the bench reads: pretty-printed JSON, written to `<path>.tmp` and renamed over `<path>`,
/// so a reader never sees half a file.
struct StateFile {
    let path: String

    func write(_ state: [String: Any]) {
        let tmp = path + ".tmp"
        do {
            let data = try JSONSerialization.data(withJSONObject: state, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
            try data.write(to: URL(fileURLWithPath: tmp))
            guard rename(tmp, path) == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        } catch {
            try? FileManager.default.removeItem(atPath: tmp)
            FileHandle.standardError.write(Data("TC Chores: could not write \(path): \(error)\n".utf8))
        }
    }
}

/// A plain titled window in the background: ordered in behind the person's front app, never made key by
/// the app itself, nothing restored.
@MainActor
func choresWindow(_ title: String, width: CGFloat, height: CGFloat, content: NSView) -> NSWindow {
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
    window.title = title
    window.isReleasedWhenClosed = false
    window.isRestorable = false
    window.contentView = content
    window.center()
    // orderFront, not orderFrontRegardless or makeKeyAndOrderFront: an inactive app's window stays behind the front app's
    window.orderFront(nil)
    return window
}

/// A vertical stack pinned to a content view's edges with the probe's 16-point inset.
@MainActor
func stacked(_ views: [NSView], spacing: CGFloat = 12) -> (content: NSView, stack: NSStackView) {
    let stack = NSStackView(views: views)
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = spacing
    stack.edgeInsets = NSEdgeInsets(top: 16, left: 16, bottom: 16, right: 16)
    stack.translatesAutoresizingMaskIntoConstraints = false
    let content = NSView()
    content.addSubview(stack)
    NSLayoutConstraint.activate([
        stack.leadingAnchor.constraint(equalTo: content.leadingAnchor),
        stack.trailingAnchor.constraint(equalTo: content.trailingAnchor),
        stack.topAnchor.constraint(equalTo: content.topAnchor),
        stack.bottomAnchor.constraint(lessThanOrEqualTo: content.bottomAnchor),
    ])
    return (content, stack)
}

/// A single-selection, cell-based table in a bordered scroll view; one column per (identifier, title).
@MainActor
func choresTable(_ columns: [(String, String)], width: CGFloat, label: String) -> (table: NSTableView, scroll: NSScrollView) {
    let table = NSTableView()
    for (identifier, title) in columns {
        let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier(identifier))
        column.title = title
        column.width = width / CGFloat(columns.count) - 4
        column.isEditable = false
        table.addTableColumn(column)
    }
    table.rowHeight = 24
    table.allowsEmptySelection = true
    table.allowsMultipleSelection = false
    table.usesAlternatingRowBackgroundColors = true
    table.setAccessibilityLabel(label)
    let scroll = NSScrollView()
    scroll.documentView = table
    scroll.hasVerticalScroller = true
    scroll.borderType = .bezelBorder
    scroll.translatesAutoresizingMaskIntoConstraints = false
    return (table, scroll)
}

// MARK: --mode slider

/// One window, "TC Chores slider <nonce>": a Volume slider (0…100, from 20) with its value beside it, a
/// one-column table "Order" of `--rows` the person reorders by dragging, and Apply. Only Apply records:
///   {"mode":"slider","volume":<Int>,"order":[...],"applied":<presses>}
/// The launch write has the starting values and applied 0.
@MainActor
final class SliderMode: NSObject, NSTableViewDataSource {
    private static let rowType = NSPasteboard.PasteboardType("dev.landon.tempcode.chores.row")
    private let file: StateFile
    private var rows: [String]
    private var applied = 0
    private let slider = NSSlider(value: 20, minValue: 0, maxValue: 100, target: nil, action: nil)
    private let value = NSTextField(labelWithString: "20")
    private var table = NSTableView()
    private var window: NSWindow?

    init(_ options: ChoresOptions) {
        file = StateFile(path: options.state)
        rows = options.rows
        super.init()
        write()

        let title = NSTextField(labelWithString: "Volume")
        slider.isContinuous = true
        slider.target = self
        slider.action = #selector(slid(_:))
        slider.setAccessibilityLabel("Volume")
        value.font = .monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
        value.setAccessibilityLabel("Volume value")
        let volume = NSStackView(views: [slider, value])
        volume.spacing = 8

        let made = choresTable([("name", "Name")], width: 448, label: "Order")
        table = made.table
        table.dataSource = self
        table.registerForDraggedTypes([Self.rowType])
        table.setDraggingSourceOperationMask(.move, forLocal: true)
        table.draggingDestinationFeedbackStyle = .gap
        table.reloadData()

        let apply = NSButton(title: "Apply", target: self, action: #selector(apply(_:)))
        let (content, _) = stacked([title, volume, made.scroll, apply])
        NSLayoutConstraint.activate([
            slider.widthAnchor.constraint(equalToConstant: 380),
            value.widthAnchor.constraint(equalToConstant: 40),
            made.scroll.widthAnchor.constraint(equalToConstant: 448),
            made.scroll.heightAnchor.constraint(equalToConstant: 220),
        ])
        window = choresWindow("TC Chores slider \(options.nonce)", width: 480, height: 420, content: content)
    }

    private func write() {
        file.write(["mode": "slider", "volume": Int(slider.doubleValue.rounded()), "order": rows, "applied": applied])
    }

    @objc private func slid(_ sender: NSSlider) {
        value.stringValue = String(Int(sender.doubleValue.rounded()))
    }

    @objc private func apply(_ sender: Any?) {
        applied += 1
        write()
    }

    func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

    func tableView(_ tableView: NSTableView, objectValueFor tableColumn: NSTableColumn?, row: Int) -> Any? { rows[row] }

    /// A drag carries the row's index; only this table takes it.
    func tableView(_ tableView: NSTableView, pasteboardWriterForRow row: Int) -> (any NSPasteboardWriting)? {
        let item = NSPasteboardItem()
        item.setString(String(row), forType: Self.rowType)
        return item
    }

    func tableView(_ tableView: NSTableView, validateDrop info: any NSDraggingInfo, proposedRow row: Int, proposedDropOperation dropOperation: NSTableView.DropOperation) -> NSDragOperation {
        guard (info.draggingSource as? NSTableView) === tableView else { return [] }
        // between rows, never onto one
        if dropOperation == .on { tableView.setDropRow(row, dropOperation: .above) }
        return .move
    }

    func tableView(_ tableView: NSTableView, acceptDrop info: any NSDraggingInfo, row: Int, dropOperation: NSTableView.DropOperation) -> Bool {
        guard let text = info.draggingPasteboard.pasteboardItems?.first?.string(forType: Self.rowType),
              let from = Int(text), rows.indices.contains(from) else { return false }
        // `row` counts the dragged row still in place: past it, one less once it is out
        let to = min(from < row ? row - 1 : row, rows.count - 1)
        guard to != from else { return false }
        let moved = rows.remove(at: from)
        rows.insert(moved, at: to)
        tableView.reloadData()
        tableView.selectRowIndexes(IndexSet(integer: to), byExtendingSelection: false)
        return true
    }
}

// MARK: --mode menubar

/// No window: a status item "TC <nonce>" whose menu holds "Mark <item>" per `--items`, then a separator.
/// Each choice appends its item:
///   {"mode":"menubar","marked":[...]}
@MainActor
final class MenubarMode: NSObject {
    private let file: StateFile
    private var marked: [String] = []
    private var item: NSStatusItem?

    init(_ options: ChoresOptions) {
        file = StateFile(path: options.state)
        super.init()
        write()

        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.title = "TC \(options.nonce)"
        item.button?.setAccessibilityLabel("TC \(options.nonce)")
        let menu = NSMenu(title: "TC \(options.nonce)")
        menu.autoenablesItems = false
        for name in options.items {
            let entry = NSMenuItem(title: "Mark \(name)", action: #selector(mark(_:)), keyEquivalent: "")
            entry.target = self
            entry.representedObject = name
            entry.isEnabled = true
            menu.addItem(entry)
        }
        menu.addItem(.separator())
        item.menu = menu
        item.isVisible = true
        self.item = item
    }

    private func write() {
        file.write(["mode": "menubar", "marked": marked])
    }

    @objc private func mark(_ sender: NSMenuItem) {
        guard let name = sender.representedObject as? String else { return }
        marked.append(name)
        write()
    }

    /// Called at termination: the item leaves the menu bar with the app.
    func remove() {
        if let item { NSStatusBar.system.removeStatusItem(item) }
        item = nil
    }
}

// MARK: --mode people

/// One window, "TC Chores people <nonce>": a table "People" (First, Last, Phone) of `--people` and Add,
/// Edit, Delete under it. Edit and Delete act on the selected row and do nothing without one. Add and Edit
/// open a sheet "Person" (First name, Last name, Phone; Save on Return, Cancel on Escape); Save with an
/// empty first name does nothing. Every Add, saved Edit and Delete records the table in order:
///   {"mode":"people","people":[{"first":..,"last":..,"phone":..}, ...]}
@MainActor
final class PeopleMode: NSObject, NSTableViewDataSource {
    private let file: StateFile
    private var people: [Person]
    private var table = NSTableView()
    private var window: NSWindow?
    private var sheet: NSWindow?
    /// the row the open sheet edits; nil while it adds
    private var editing: Int?
    private let first = NSTextField(string: "")
    private let last = NSTextField(string: "")
    private let phone = NSTextField(string: "")

    init(_ options: ChoresOptions) {
        file = StateFile(path: options.state)
        people = options.people
        super.init()
        write()

        let made = choresTable([("first", "First"), ("last", "Last"), ("phone", "Phone")], width: 528, label: "People")
        table = made.table
        table.dataSource = self
        table.reloadData()

        let buttons = NSStackView(views: [
            NSButton(title: "Add", target: self, action: #selector(add(_:))),
            NSButton(title: "Edit", target: self, action: #selector(edit(_:))),
            NSButton(title: "Delete", target: self, action: #selector(delete(_:))),
        ])
        buttons.spacing = 8
        let (content, _) = stacked([made.scroll, buttons])
        NSLayoutConstraint.activate([
            made.scroll.widthAnchor.constraint(equalToConstant: 528),
            made.scroll.heightAnchor.constraint(equalToConstant: 320),
            // the sheet's fields, made once and placed in each new sheet
            first.widthAnchor.constraint(equalToConstant: 220),
            last.widthAnchor.constraint(equalToConstant: 220),
            phone.widthAnchor.constraint(equalToConstant: 220),
        ])
        window = choresWindow("TC Chores people \(options.nonce)", width: 560, height: 420, content: content)
    }

    private func write() {
        file.write(["mode": "people", "people": people.map(\.json)])
    }

    @objc private func add(_ sender: Any?) {
        openSheet(nil)
    }

    @objc private func edit(_ sender: Any?) {
        guard people.indices.contains(table.selectedRow) else { return }
        openSheet(table.selectedRow)
    }

    @objc private func delete(_ sender: Any?) {
        guard people.indices.contains(table.selectedRow) else { return }
        people.remove(at: table.selectedRow)
        table.reloadData()
        table.deselectAll(nil)
        write()
    }

    /// The "Person" sheet on the window, prefilled from `row` when it edits.
    private func openSheet(_ row: Int?) {
        guard let window, sheet == nil else { return }
        editing = row
        let person = row.map { people[$0] } ?? Person(first: "", last: "", phone: "")
        var rows: [[NSView]] = []
        for (field, label, text) in [(first, "First name", person.first), (last, "Last name", person.last), (phone, "Phone", person.phone)] {
            field.stringValue = text
            field.setAccessibilityLabel(label)
            let title = NSTextField(labelWithString: label)
            field.setAccessibilityTitleUIElement(title)
            rows.append([title, field])
        }
        let grid = NSGridView(views: rows)
        grid.rowSpacing = 8
        grid.columnSpacing = 8
        grid.column(at: 0).xPlacement = .trailing
        grid.rowAlignment = .firstBaseline

        let cancel = NSButton(title: "Cancel", target: self, action: #selector(cancel(_:)))
        cancel.keyEquivalent = "\u{1b}"
        let save = NSButton(title: "Save", target: self, action: #selector(save(_:)))
        save.keyEquivalent = "\r"
        let buttons = NSStackView(views: [cancel, save])
        buttons.spacing = 8
        let (content, stack) = stacked([grid, buttons], spacing: 16)
        stack.alignment = .trailing

        let sheet = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 360, height: 180), styleMask: [.titled], backing: .buffered, defer: false)
        sheet.title = "Person"
        sheet.isReleasedWhenClosed = false
        sheet.isRestorable = false
        sheet.contentView = content
        sheet.initialFirstResponder = first
        self.sheet = sheet
        window.beginSheet(sheet, completionHandler: nil)
    }

    @objc private func save(_ sender: Any?) {
        let person = Person(
            first: first.stringValue.trimmingCharacters(in: .whitespacesAndNewlines),
            last: last.stringValue.trimmingCharacters(in: .whitespacesAndNewlines),
            phone: phone.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        )
        guard !person.first.isEmpty else { return }
        let row: Int
        if let editing, people.indices.contains(editing) {
            people[editing] = person
            row = editing
        } else {
            people.append(person)
            row = people.count - 1
        }
        closeSheet()
        table.reloadData()
        table.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
        write()
    }

    @objc private func cancel(_ sender: Any?) {
        closeSheet()
    }

    private func closeSheet() {
        if let sheet, let window { window.endSheet(sheet) }
        sheet = nil
        editing = nil
    }

    func numberOfRows(in tableView: NSTableView) -> Int { people.count }

    func tableView(_ tableView: NSTableView, objectValueFor tableColumn: NSTableColumn?, row: Int) -> Any? {
        switch tableColumn?.identifier.rawValue {
        case "first": return people[row].first
        case "last": return people[row].last
        default: return people[row].phone
        }
    }
}

// MARK: the app

@MainActor
final class ChoresDelegate: NSObject, NSApplicationDelegate {
    private let options: ChoresOptions
    private var mode: NSObject?
    private var termSignal: DispatchSourceSignal?

    init(_ options: ChoresOptions) {
        self.options = options
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // SIGTERM ends the app through terminate, so applicationWillTerminate takes the status item down
        signal(SIGTERM, SIG_IGN)
        let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        term.setEventHandler { MainActor.assumeIsolated { NSApp.terminate(nil) } }
        term.resume()
        termSignal = term

        switch options.mode {
        case "menubar": mode = MenubarMode(options)
        case "people":
            installMenu()
            mode = PeopleMode(options)
        default:
            installMenu()
            mode = SliderMode(options)
        }
    }

    /// Quit, and an Edit menu so ⌘V, ⌘A and the rest reach the text fields as in any Mac app.
    private func installMenu() {
        let bar = NSMenu()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit TC Chores", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let appItem = NSMenuItem()
        appItem.submenu = appMenu
        bar.addItem(appItem)
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let editItem = NSMenuItem(title: "Edit", action: nil, keyEquivalent: "")
        editItem.submenu = edit
        bar.addItem(editItem)
        NSApp.mainMenu = bar
    }

    func applicationWillTerminate(_ notification: Notification) {
        (mode as? MenubarMode)?.remove()
    }

    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { false }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { options.mode != "menubar" }
}

UserDefaults.standard.register(defaults: ["ApplePersistenceIgnoreState": true])
let options = ChoresOptions.parse(CommandLine.arguments)
// Top-level code is not main-actor isolated under Swift 6.4; the delegate is (compiled on the Mac, 2026-12-08).
MainActor.assumeIsolated {
    let app = NSApplication.shared
    app.setActivationPolicy(options.mode == "menubar" ? .accessory : .regular)
    let delegate = ChoresDelegate(options)
    app.delegate = delegate
    app.run()
}
