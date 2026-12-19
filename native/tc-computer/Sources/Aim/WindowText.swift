#if canImport(AppKit)
import ApplicationServices
import AXText
import Foundation

// A whole window's text, as today's appshot collects it (resources/native/appshot-helper.swift, kept until S2 shows
// parity). One change: no single-line entry field's value is ever read (`mayReadValue`, §32.6), and a secure field
// says nothing (`mayName`); a text area's value, a document's body, is kept as today.
enum WindowText {
    static func axString(_ el: AXUIElement, _ attr: String) -> String? {
        var v: CFTypeRef?
        guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success else { return nil }
        if let s = v as? String { return s }
        if let n = v as? NSNumber { return n.stringValue }
        return nil
    }

    /// The attributes whose text is read: the value only where `mayReadValue` allows it.
    static func textAttributes(_ el: AXUIElement) -> [String] {
        let value = mayReadValue(role: axString(el, kAXRoleAttribute), subrole: axString(el, kAXSubroleAttribute))
        return (value ? [kAXValueAttribute] : []) + [kAXTitleAttribute, kAXDescriptionAttribute]
    }

    static func axChildren(_ el: AXUIElement) -> [AXUIElement] {
        var v: CFTypeRef?
        guard AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &v) == .success,
            let arr = v as? [AXUIElement]
        else { return [] }
        return arr
    }

    static let textCapBytes = 200_000
    static let nodeCap = 30_000
    static let indentCap = 4

    /// Tags for elements whose text is uninterpretable without its role — a
    /// bare "2353" reads as nothing until it says it was a button or a menu
    /// item. Plain static text stays untagged.
    static let roleTags: [String: String] = [
        "AXButton": "button",
        "AXPopUpButton": "menu button",
        "AXMenuButton": "menu button",
        "AXMenuItem": "menu item",
        "AXMenuBarItem": "menu",
        "AXLink": "link",
        "AXTextField": "input",
        "AXTextArea": "input",
        "AXComboBox": "input",
        "AXSearchField": "input",
        "AXCheckBox": "checkbox",
        "AXRadioButton": "option",
        "AXTab": "tab",
        "AXHeading": "heading",
        "AXSlider": "slider",
        "AXDisclosureTriangle": "disclosure",
        "AXToolbar": "toolbar",
    ]

    /// Some apps (IntelliJ and other JetBrains IDEs with screen-reader support
    /// off) publish tree/table rows as empty stubs — descending yields nothing.
    /// A bounded probe tells us whether a container has any text at all, so the
    /// dump can say so instead of emitting a bare container title.
    static func subtreeHasText(_ root: AXUIElement, budget: Int = 200) -> Bool {
        var stack = axChildren(root)
        var visited = 0
        while visited < budget, let el = stack.popLast() {
            visited += 1
            for attr in textAttributes(el) {
                if let s = axString(el, attr as String),
                    s.trimmingCharacters(in: .whitespacesAndNewlines).count > 1
                {
                    return true
                }
            }
            stack.append(contentsOf: axChildren(el))
        }
        return false
    }

    static let containerRoles: Set<String> = ["AXOutline", "AXTable", "AXList"]

    /// Depth-first walk collecting every visible string the tree exposes,
    /// in tree order (≈ reading order), deduped, capped at ~200 KB. Lines are
    /// indented by containment (one level per text-bearing ancestor) and
    /// interactive elements carry a [role] tag, so the flat dump keeps some
    /// of the tree's shape.
    static func collectText(root: AXUIElement) -> String {
        var lines: [String] = []
        var seen = Set<String>()
        var bytes = 0
        var visited = 0
        var stack: [(AXUIElement, String, Int)] = [(root, "", 0)]
        while bytes < textCapBytes, visited < nodeCap, let (el, context, depth) = stack.popLast() {
            visited += 1
            var own: [String] = []
            let role = axString(el, kAXRoleAttribute)
            // A tree/table whose rows are all textless stubs: say so and move on,
            // rather than leaving a bare title that looks like an empty panel.
            if let r = role, containerRoles.contains(r), !axChildren(el).isEmpty, !subtreeHasText(el) {
                let indent = String(repeating: "  ", count: min(depth, indentCap))
                let what = axString(el, kAXDescriptionAttribute) ?? "list"
                lines.append("\(indent)[\(what) — items not exposed to accessibility; see the screenshot]")
                bytes += 64
                continue
            }
            if mayName(role: role, subrole: axString(el, kAXSubroleAttribute)) {
                let tag = role.flatMap { roleTags[$0] }.map { "[\($0)] " } ?? ""
                let indent = String(repeating: "  ", count: min(depth, indentCap))
                for attr in textAttributes(el) {
                    guard let s = axString(el, attr as String)?.trimmingCharacters(in: .whitespacesAndNewlines),
                        s.count > 1
                    else { continue }
                    own.append(s)
                    // A container's title/value usually aggregates its children's text —
                    // skip anything the nearest text-bearing ancestor already said.
                    guard !context.contains(s), seen.insert(s).inserted else { continue }
                    let line = indent + tag + s
                    lines.append(line)
                    bytes += line.utf8.count + 1
                }
            }
            // popLast is LIFO — push reversed to keep document order.
            let childContext = own.isEmpty ? context : own.joined(separator: "\n")
            let childDepth = own.isEmpty ? depth : depth + 1
            stack.append(contentsOf: axChildren(el).reversed().map { ($0, childContext, childDepth) })
        }
        return lines.joined(separator: "\n")
    }

    static func axWindowElement(app: AXUIElement, title: String) -> AXUIElement {
        for attr in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] {
            var v: CFTypeRef?
            if AXUIElementCopyAttributeValue(app, attr as CFString, &v) == .success, let v,
                CFGetTypeID(v) == AXUIElementGetTypeID()
            {
                return (v as! AXUIElement)
            }
        }
        var v: CFTypeRef?
        if AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &v) == .success,
            let wins = v as? [AXUIElement]
        {
            if let match = wins.first(where: { axString($0, kAXTitleAttribute) == title }) { return match }
            if let first = wins.first { return first }
        }
        return app
    }

    static let thinThreshold = 200

    static func axText(pid: pid_t, windowTitle: String) -> (text: String, thin: Bool) {
        let app = AXUIElementCreateApplication(pid)
        // Chromium/Electron apps only build their AX tree when this attribute is
        // set, and take a few seconds the first time. Native apps reject the set
        // (their tree is always live), so they get a single immediate walk.
        let chromium =
            AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
            == .success
        var best = ""
        for wait: UInt32 in chromium ? [0, 500_000, 1_000_000, 1_500_000, 3_000_000] : [0] {
            usleep(wait)
            let text = collectText(root: axWindowElement(app: app, title: windowTitle))
            // Stop once the tree stops growing and has real content.
            if text.utf8.count <= best.utf8.count && best.utf8.count >= thinThreshold { break }
            if text.utf8.count > best.utf8.count { best = text }
        }
        return (best, best.utf8.count < thinThreshold)
    }
}
#endif
