import Foundation
import TempCodeContract

/// The rows of the kinds the generic reader would leak ids, revisions and
/// raw values for (a form's publish, a Google share, a Frame.io post): what
/// he approves, in his words, the same as the desktop's `kindRows`
/// (work/acts/kindRows.ts). None of these kinds is editable, so a body here is
/// read only. A Teams post stays with the generic reader, which reads it the
/// same way ("In", the post as the body) and keeps both editable.
public extension OutboxModel {
    nonisolated static func kindView(kind: OutboxItem.Kind, payload: JSONValue?) -> PayloadView? {
        guard case .object(let o)? = payload else { return nil }
        var rows: [(String, String)] = []
        var body: String?
        /// the rows that start a group of their own: each change of a held file change
        var gaps = Set<Int>()
        let addEdits = { (edits: [JSONValue], places: JSONValue?) in
            let (got, starts) = editRows(edits, places: places)
            gaps.formUnion(starts.map { $0 + rows.count })
            rows += got
        }
        switch kind {
        case .formPublish:
            // The form's name is the heading's (`kindHeading`), said once.
            if case .number(let n)? = o["questions"] { rows.append(("Questions", String(Int(n)))) }
            body = word(o["content"])
        case .shareGoogle:
            // The file is in the title already ("Share Budget.xlsx with …"): the person, the access, the
            // mail, and the account it is shared from (two shares alike but for it differ there alone).
            if let email = word(o["email"]) { rows.append(("Person", email)) }
            if let role = word(o["role"]) { rows.append(("Access", access[role] ?? role)) }
            if let account = word(o["account"]) { rows.append(("Account", account)) }
            if case .bool(true)? = o["notify"] { rows.append(("Notice", "Tells them by mail")) }
        case .frameioPost:
            if word(o["what"]) == "version" {
                if let onto = word(o["ontoName"]) { rows.append(("On top of", onto)) }
                if let name = word(o["name"]) { rows.append(("File", name)) }
                if case .number(let size)? = o["size"] { rows.append(("Size", megabytes(size))) }
                if let from = word(o["from"]) { rows.append(("From", from)) }
            } else {
                if let file = word(o["fileName"]) { rows.append(("File", file)) }
                // Everything the post carries: how long it spans and each mark, in words, and what Frame.io
                // draws otherwise, so two comments alike in words differ on screen where they differ there.
                if let at = word(o["clock"]) {
                    let span: Double? = if case .number(let n)? = o["durationFrames"] { n } else { nil }
                    rows.append(("At", span.map { $0 > 1 ? "\(at), for \(Int($0)) frames" : at } ?? at))
                }
                // Each mark where it lands and how big, so two posts that differ only there never read the same.
                rows += markRows(pin: o["pin"], shapes: o["shapes"], height: o["height"])
                if let changes = marksWords(pin: o["pin"], shapes: o["shapes"]).changes { rows.append(("Goes as", changes)) }
                body = word(o["text"])
            }
        case .computerAct:
            // The app, the window, the address and what the press lands on; the title (the heading), the
            // label (Send's word) and the call's raw targets are not his to read twice.
            let app: String? = if case .object(let a)? = o["app"] { word(a["name"]) } else { word(o["app"]) }
            if let app { rows.append(("App", app)) }
            if let window = word(o["window"]) { rows.append(("Window", window)) }
            if case .object(let args)? = o["args"], let url = word(args["url"]) { rows.append(("URL", url)) }
            // (and what the read left out of it, in the host's words)
            let on: String? = if case .object(let read)? = o["read"] { word(read["on"]) } else { nil }
            let said = [on, word(o["unread"])].compactMap { $0 }
            if !said.isEmpty { rows.append(("On", said.joined(separator: ". "))) }
            // Every step in order, what it types in full: a batch's tail never hides behind its cut title.
            if case .object(let args)? = o["args"] { rows += stepRows(args: args, targets: o["targets"]) }
        case .officeEdit:
            // An agent's change to a shared file: a Word insert's text is the body, a find and replace are rows,
            // each in full (the desktop's `kindRows`). Held through the Windows VM, the In row says so.
            if let app = editApp[word(o["app"]) ?? ""] { rows.append(("In", o["vm"] == .bool(true) ? "\(app) in the Windows VM" : app)) }
            if case .object(let e)? = o["edit"] {
                if case .string(let insert)? = e["insert"] {
                    // An insert is a change of its own group like any other: where it goes, its words the body.
                    gaps.insert(rows.count)
                    rows.append(("Where", word(e["at"]) == "start" ? "At the start" : "At the end"))
                    // words with nothing to see are shown by their escapes, never as a blank body
                    let seen = String(String.UnicodeScalarView(insert.unicodeScalars.filter { $0.properties.generalCategory != .format }))
                    body = seen.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? exactQuote(insert) : insert
                } else {
                    var withSlides = e
                    if let on = o["on"] { withSlides["on"] = on }
                    addEdits([.object(withSlides)], o["places"])
                }
            }
        case .googleEdit:
            if let app = editApp[word(o["app"]) ?? ""] { rows.append(("In", app)) }
            if let account = word(o["account"]) { rows.append(("Account", account)) }
            if case .array(let edits)? = o["edits"] { addEdits(edits, nil) }
        default:
            return nil
        }
        // Each row its own id (its label and place): a batch's steps and a comment's marks share labels, and a
        // list keyed by the label alone draws one of them in each of their places.
        var view = PayloadView(fields: rows.enumerated().map { i, row in Field(key: row.0.lowercased(), path: [row.0, String(i)], label: row.0, value: row.1, edit: nil, gap: gaps.contains(i)) })
        if let body { view.body = .init(path: ["body"], text: body, readOnly: true) }
        return view
    }

    /// The detail's heading for a kind whose rows carry the rest, so each fact is said once there (the
    /// list keeps the whole summary): a form's publish names the form, a Google share the file (Person and
    /// Access are rows), a Teams post nothing but the act (the chat is the In row, the post the body). Nil
    /// for any other kind. `sent` gives the past. The desktop's `kindHeading`, word for word.
    nonisolated static func kindHeading(kind: OutboxItem.Kind, payload: JSONValue?, sent: Bool) -> String? {
        let o: [String: JSONValue] = if case .object(let o)? = payload { o } else { [:] }
        switch kind {
        case .formPublish:
            return word(o["title"]).map { "\(sent ? "Published" : "Publish") \($0)" }
        case .shareGoogle:
            return word(o["name"]).map { "\(sent ? "Shared" : "Share") \($0)" }
        case .teamsPost:
            if case .string? = o["html"] { return nil }
            return sent ? "Posted in Teams" : "Post in Teams"
        case .officeEdit, .googleEdit:
            return word(o["name"]).map { "\(sent ? "Changed" : "Change") \($0)" }
        default:
            return nil
        }
    }

    /// A Google share's row (the desktop's `rowWords`): its summary ("Share Budget Q3 final.xlsx with dana@… (can
    /// edit)") has no colon, so a long file name would cut the person off. Its title is who and how ("Share with
    /// dana@purdue.edu (can edit)") and the file its second line; the detail keeps its own heading.
    nonisolated static func shareWords(_ item: OutboxItem) -> (act: String, about: String?)? {
        guard item.kind == .shareGoogle, case .object(let o)? = item.payload,
              case .string(let email)? = o["email"], case .string(let name)? = o["name"] else { return nil }
        // The role is the summary's last parenthesis, as the desktop reads it.
        let role = item.summary.range(of: #"\(([^)]*)\)\s*$"#, options: .regularExpression).map { found in
            String(String(item.summary[found]).trimmingCharacters(in: .whitespaces).dropFirst().dropLast())
        }
        return ("\(item.verb) with \(email)\(role.map { " (\($0))" } ?? "")", name)
    }

    /// What a row's second line says from the summary: the words after its first ": " ("Share
    /// Budget.xlsx with dana@purdue.edu (can edit): …"), the act itself before them. The desktop's
    /// `splitSummary`.
    nonisolated static func splitSummary(_ summary: String) -> (act: String, about: String?) {
        guard let at = summary.range(of: ": "), at.lowerBound > summary.startIndex else { return (summary, nil) }
        return (String(summary[..<at.lowerBound]), String(summary[at.upperBound...]))
    }

    /// An Outbox row's two lines. The title is the act, the summary before its ": "; the line is the
    /// failure's reason, a calendar act's When, a mail's subject, and for every other kind the
    /// summary's words after the ": " (the desktop's row), never the first text of its payload (an
    /// account, an id).
    nonisolated static func rowWords(_ item: OutboxItem) -> (title: String, line: String?) {
        RowWordsMemo.words(item) { freshRowWords(item) }
    }

    private nonisolated static func freshRowWords(_ item: OutboxItem) -> (title: String, line: String?) {
        // An agent's change to a shared file leads with the file, so a long verb never cuts its name off (the desktop's `rowWords`).
        let changed = item.kind == .officeEdit || item.kind == .googleEdit ? kindHeading(kind: item.kind, payload: item.payload, sent: item.state == .sent) : nil
        let (act, about) = changed.map { ($0, changeLine(item)) } ?? shareWords(item) ?? splitSummary(item.summary)
        if item.state == .failed { return (act, checkFirst(item) ?? item.error ?? "Didn’t send") }
        if let when = calendarWhen(kind: item.kind, payload: item.payload) { return (act, when) }
        switch item.kind {
        case .mailSend, .officeMailSend:
            // The subject is read where the payload's own view would find it, so a list title never turns a whole
            // html body into words; only a mail with no subject, no summary words and no plain text reads it whole.
            switch mailSubject(item.payload) {
            case .found(let subject): return (act, subject)
            case .none:
                if let line = about ?? plainFirstLine(item.payload) { return (act, line) }
            case .unsure: break
            }
            let view = payloadView(item.payload)
            let subject = view.fields.first { $0.key == "subject" }?.value
            return (act, subject ?? about ?? view.body.flatMap { $0.text.split(separator: "\n").first.map(String.init) })
        case .addonCall, .teamsPost, .chatReply:
            // What tells two alike apart: an add-on call's subject, else the first line of what it sends.
            if let about { return (act, about) }
            let view = payloadView(item.payload)
            let subject = view.fields.first { $0.key == "subject" }?.value
            let first = (view.body?.text ?? view.fields.first { $0.key == "text" }?.value).flatMap { $0.split(separator: "\n").first.map(String.init) }
            return (act, about ?? subject ?? first)
        default:
            return (act, about)
        }
    }

    enum MailSubject: Equatable { case found(String), none, unsure }

    /// A mail's subject as `payloadView` lists it, read without walking the body: the top level's, else its
    /// `message`'s. `.unsure` for a shape whose fields only the whole walk orders (arguments, a non-string subject).
    nonisolated static func mailSubject(_ payload: JSONValue?) -> MailSubject {
        guard case .object(let o)? = payload else { return .none }
        if o["arguments"] != nil || o["args"] != nil { return .unsure }
        func read(_ value: JSONValue?) -> MailSubject {
            switch value {
            case nil, .null?: return .none
            case .string(let s)?: return s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? .none : .found(s)
            default: return .unsure
            }
        }
        let top = read(o["subject"])
        guard top == .none else { return top }
        guard case .object(let message)? = o["message"] else { return .none }
        if case .string? = message["address"] { return .unsure }
        return read(message["subject"])
    }

    /// The first line of a mail's plain `text` (top level, else its `message`'s), never its html.
    nonisolated static func plainFirstLine(_ payload: JSONValue?) -> String? {
        guard case .object(let o)? = payload else { return nil }
        let message: [String: JSONValue]? = if case .object(let m)? = o["message"] { m } else { nil }
        for case .string(let text)? in [o["text"], message?["text"]] {
            if let first = text.split(separator: "\n").first { return String(first) }
        }
        return nil
    }

    private nonisolated static let shapeWords: [String: (one: String, many: String)] = [
        "rect": ("a box", "boxes"), "ellipse": ("an oval", "ovals"), "line": ("a line", "lines"), "arrow": ("an arrow", "arrows"), "pen": ("a drawn line", "drawn lines"),
    ]
    /// What Frame.io cannot draw as drawn, said as the host's post makes it (frameio/map.ts `annotationOf`).
    private nonisolated static let lossy = ["ellipse": "an oval as its box", "pen": "a drawn line as straight lines"]

    /// A comment's marks in words ("A pin, 2 boxes and an oval") and what Frame.io draws otherwise
    /// ("An oval as its box"): the desktop's `marksWords`.
    nonisolated static func marksWords(pin: JSONValue?, shapes: JSONValue?) -> (words: String?, changes: String?) {
        var order: [String] = []
        var counts: [String: Int] = [:]
        if case .array(let list)? = shapes {
            for shape in list {
                guard case .object(let o) = shape, case .string(let tool)? = o["tool"] else { continue }
                if counts[tool] == nil { order.append(tool) }
                counts[tool, default: 0] += 1
            }
        }
        var parts: [String] = []
        if case .object? = pin { parts.append("a pin") }
        for tool in order {
            let n = counts[tool] ?? 0
            parts.append(n == 1 ? (shapeWords[tool]?.one ?? "a \(tool)") : "\(n) \(shapeWords[tool]?.many ?? "\(tool)s")")
        }
        let words: String? = parts.isEmpty ? nil : parts.count == 1 ? parts[0] : "\(parts.dropLast().joined(separator: ", ")) and \(parts[parts.count - 1])"
        let changes = order.compactMap { lossy[$0] }.joined(separator: "; ")
        let cap = { (t: String) in t.prefix(1).uppercased() + t.dropFirst() }
        return (words.map(cap), changes.isEmpty ? nil : cap(changes))
    }

    // MARK: - a computer act's steps (the desktop's `stepRows`)

    /// A string as it goes, in quotes: JSON's escapes for quotes, backslashes and the C0 controls (as
    /// `JSON.stringify` writes them), then an escape for every other character that cannot be seen or looks like a
    /// space, by its Unicode class: any format character (Cf: soft hyphen, zero-width and invisible operators, bidi
    /// marks, tags), control (Cc), line or paragraph separator (Zl, Zp), and any space (Zs) but U+0020. Written as
    /// `\uXXXX`, or `\u{XXXXX}` past the first plane, one per code point, so " " and "\u00a0" never read alike. The
    /// desktop's `exactQuote`.
    nonisolated static func exactQuote(_ text: String) -> String {
        var out = "\""
        for scalar in text.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            case "\u{08}": out += "\\b"
            case "\u{0C}": out += "\\f"
            case " ": out += " "
            default:
                if scalar.value < 0x20 || unseen(scalar) {
                    out += scalar.value > 0xFFFF ? "\\u{" + String(scalar.value, radix: 16) + "}" : "\\u" + String(format: "%04x", scalar.value)
                } else {
                    out.unicodeScalars.append(scalar)
                }
            }
        }
        return out + "\""
    }

    /// Cf, Cc, Zl, Zp and Zs: what cannot be seen or looks like a space.
    private nonisolated static func unseen(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .format, .control, .lineSeparator, .paragraphSeparator, .spaceSeparator: true
        default: false
        }
    }

    private nonisolated static let clicks = ["left_click": "Clicks", "right_click": "Right-clicks", "middle_click": "Middle-clicks", "double_click": "Double-clicks", "triple_click": "Triple-clicks"]

    /// An element as the host bound it: its own role and name, `button "Send"`. The host writes the chain as JSON
    /// tuples (`[["button","Send"],["group","Compose"]]`); an act held before that has `button:Send < group:Compose`.
    nonisolated static func sigWords(_ sig: JSONValue?) -> String? {
        guard case .string(let sig)? = sig, !sig.isEmpty else { return nil }
        let role: String, name: String
        if sig.hasPrefix("[") {
            guard let data = sig.data(using: .utf8), let chain = try? JSONDecoder().decode([[String]].self, from: data),
                  let own = chain.first, let first = own.first else { return nil }
            role = first
            name = own.count > 1 ? own[1] : ""
        } else {
            let own = sig.components(separatedBy: " < ")[0]
            guard let colon = own.firstIndex(of: ":") else { return own }
            role = String(own[..<colon])
            name = String(own[own.index(after: colon)...])
        }
        return name.isEmpty ? role : "\(role) \(json(.string(name)))"
    }

    /// Every step of the call in order, as he approves it: what each types or pastes in full (never
    /// cut), what each clicks by the element the host bound, the keys it presses. A batch is a list of
    /// these; a single act is one. Steps that send nothing (a screenshot, a zoom) are left out.
    nonisolated static func stepRows(args: [String: JSONValue], targets: JSONValue?) -> [(String, String)] {
        let steps: [[String: JSONValue]]
        if case .array(let list)? = args["actions"] {
            steps = list.compactMap { if case .object(let o) = $0 { o } else { nil } }
        } else if case .string? = args["action"] {
            steps = [args]
        } else {
            steps = []
        }
        let bound: [[String: JSONValue]] = if case .array(let list)? = targets { list.compactMap { if case .object(let o) = $0 { o } else { nil } } } else { [] }
        var rows: [(String, String)] = []
        // Where the focus is as the steps run: the element the host bound as focused when the call was held, then
        // whatever a step puts it on (a click, a set value, a typed text into a named element); a Tab or a step on no
        // named element leaves it unknown, said plainly.
        var focus: String? = sigWords(bound.first { $0["param"] == .string("focus") }?["sig"])
        for (i, a) in steps.enumerated() {
            func target(_ param: String) -> [String: JSONValue]? {
                bound.first { $0["step"] == .number(Double(i)) && $0["param"] == .string(param) }
            }
            func whereAt(_ param: String, _ point: JSONValue?, _ element: JSONValue?) -> String {
                let t = target(param) ?? (param == "element" ? target("point") : nil)
                if let name = sigWords(t?["sig"]) { return name }
                if case .array(let xy)? = point, xy.count == 2 { return "the point \(number(xy[0])),\(number(xy[1]))" }
                if case .number? = element { return "element \(number(element!))" }
                return "where the cursor is"
            }
            let on = { whereAt("element", a["coordinate"], a["element"]) }
            let text: String? = if case .string(let t)? = a["text"] { t } else { nil }
            // A typed text, a paste or a key goes to its own element when it names one (bound by the host), else to the focus.
            let own = sigWords((target("element") ?? target("point"))?["sig"])
            let elementWords: String? = if case .number? = a["element"] { "element \(number(a["element"]!))" } else { nil }
            let into = own ?? elementWords ?? focus ?? "the focus"
            let count: (JSONValue?) -> Double? = { if case .number(let n)? = $0, n.isFinite, n != 0 { n } else { nil } }
            guard case .string(let action)? = a["action"] else { continue }
            switch action {
            case "type": if let text { rows.append(("Types", "into \(into): \(text)")) }
            case "paste": if let text { rows.append(("Pastes", "into \(into): \(text)")) }
            case "set_value":
                let value: String = if case .string(let v)? = a["value"] { v } else { text ?? "" }
                rows.append(("Sets", "\(on()) to \(json(.string(value)))"))
            case "key":
                if let text { rows.append(("Presses", text + (count(a["repeat"]).map { $0 > 1 ? ", \(number(.number($0))) times" : "" } ?? "") + ", in \(into)")) }
            case "hold_key":
                if let text { rows.append(("Holds", text + (count(a["duration"]).map { " for \(number(.number($0))) s" } ?? "") + ", in \(into)")) }
            case "left_click_drag":
                rows.append(("Drags", "from \(whereAt("start_element", a["start_coordinate"], a["start_element"])) to \(on())"))
            case "scroll":
                let direction = word(a["scroll_direction"]) ?? "down"
                rows.append(("Scrolls", "\(direction)\(count(a["scroll_amount"]).map { " \(number(.number($0)))" } ?? "") at \(on())"))
            case "perform":
                rows.append(("Performs", "\(word(a["name"]) ?? "an action") on \(on())"))
            case "select_text":
                // What it finds (its first match, narrowed by the words right around it, or a span of characters), in
                // which field, and whether it selects that or only puts the caret beside it: "select Pay" and "caret
                // after Pay" then paste the same text to different ends (the desktop's words).
                let range: String? = if case .array(let ends)? = a["range"], ends.count == 2 { "characters \(number(ends[0])) to \(number(ends[1]))" } else { nil }
                // Every prefix and suffix given is shown as it is, spaces alone included: the matcher compares them unit
                // for unit, so " Pay" and the first "Pay" can be different occurrences.
                let around = [("right after", a["prefix"]), ("right before", a["suffix"])].compactMap { words, value -> String? in
                    guard case .string(let given)? = value, !given.isEmpty else { return nil }
                    return "\(words) \(exactQuote(given))"
                }.joined(separator: " and ")
                let match = range ?? "the first \(exactQuote(text ?? ""))\(around.isEmpty ? "" : " \(around)")"
                let place = word(a["place"])
                if place == "before" || place == "after" {
                    rows.append(("Puts the caret", "\(place!) \(match) in \(into)"))
                } else {
                    rows.append(("Selects", "\(match) in \(into)"))
                }
            case "save_as":
                rows.append(("Saves as", word(a["path"]) ?? word(a["named"]) ?? "a file"))
            case "mouse_move":
                rows.append(("Moves to", on()))
            case "left_mouse_down", "left_mouse_up":
                rows.append((action == "left_mouse_down" ? "Presses the mouse" : "Lets go of the mouse", on()))
            default:
                if let click = clicks[action] {
                    rows.append((click, on()))
                } else if !["screenshot", "zoom", "cursor_position", "wait"].contains(action) {
                    let label = action.replacingOccurrences(of: "_", with: " ")
                    rows.append((label.prefix(1).uppercased() + label.dropFirst(), text ?? on()))
                }
            }
            // Where this step leaves the focus, for the steps after it.
            let named = own ?? elementWords
            if clicks[action] != nil || ["set_value", "select_text", "left_mouse_down"].contains(action) {
                focus = named
            } else if ["type", "paste", "key", "hold_key"].contains(action), let named {
                focus = named
            }
            if action == "key" || action == "hold_key", let text, text.range(of: #"\btab\b"#, options: [.regularExpression, .caseInsensitive]) != nil {
                focus = nil
            }
        }
        return rows
    }

    /// A number as the desktop prints it: 3, 1.5.
    private nonisolated static func number(_ value: JSONValue) -> String {
        guard case .number(let n) = value else { return json(value) }
        return n.rounded() == n && abs(n) < 1e15 ? String(Int(n)) : String(n)
    }

    // MARK: - a Frame.io comment's marks (the desktop's `markRows`)

    /// A share of the frame as a percentage, exact (the value that goes, float noise trimmed): 31%, 15.5%,
    /// 12.3456%. The desktop's `+(n * 100).toPrecision(10)`.
    private nonisolated static func pct(_ value: JSONValue?) -> String {
        guard case .number(let n)? = value else { return "?" }
        return "\(percentFormat.string(from: NSNumber(value: n * 100)) ?? String(n * 100))%"
    }

    private nonisolated static let percentFormat: NumberFormatter = {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.numberStyle = .decimal
        f.usesGroupingSeparator = false
        f.usesSignificantDigits = true
        f.maximumSignificantDigits = 10
        return f
    }()

    /// A mark's line as Frame.io draws it: its share of the frame's height in pixels, at least 1 (frameio/map.ts `pixels`).
    private nonisolated static func thickness(_ width: JSONValue?, _ height: Double) -> String {
        guard case .number(let w)? = width else { return "" }
        return ", \(max(1, Int((w * height).rounded()))) px thick"
    }

    private nonisolated static func at2(_ x: JSONValue?, _ y: JSONValue?) -> String { "\(pct(x)) across, \(pct(y)) down" }

    /// A mark's colour as a word: the hue's name, or white, grey or black.
    nonisolated static func colourWord(_ hex: JSONValue?) -> String {
        guard case .string(let hex)? = hex, hex.count == 7, hex.hasPrefix("#"), let rgb = Int(hex.dropFirst(), radix: 16) else { return "" }
        let r = Double((rgb >> 16) & 0xff) / 255, g = Double((rgb >> 8) & 0xff) / 255, b = Double(rgb & 0xff) / 255
        let high = max(r, g, b), low = min(r, g, b)
        let light = (high + low) / 2
        let sat = high == low ? 0 : (high - low) / (1 - abs(2 * light - 1))
        if sat < 0.2 { return light > 0.85 ? "white" : light < 0.15 ? "black" : "grey" }
        let d = high - low
        let hue = (high == r ? ((g - b) / d).truncatingRemainder(dividingBy: 6) : high == g ? (b - r) / d + 2 : (r - g) / d + 4) * 60
        let h = (hue + 360).truncatingRemainder(dividingBy: 360)
        return h < 15 || h >= 345 ? "red" : h < 45 ? "orange" : h < 70 ? "yellow" : h < 160 ? "green" : h < 200 ? "teal" : h < 255 ? "blue" : h < 290 ? "purple" : "pink"
    }

    /// One row per mark: the pin, then each shape's kind, where it is, how big and its colour.
    nonisolated static func markRows(pin: JSONValue?, shapes: JSONValue?, height: JSONValue? = nil) -> [(String, String)] {
        let frame: Double = if case .number(let h)? = height, h > 0 { h } else { 1080 }
        var rows: [(String, String)] = []
        if case .object(let p)? = pin { rows.append(("Pin", "at \(at2(p["x"], p["y"]))")) }
        guard case .array(let list)? = shapes else { return rows }
        for raw in list {
            guard case .object(let s) = raw else { continue }
            let colour = colourWord(s["color"])
            let tail = (colour.isEmpty ? "" : ", \(colour)") + thickness(s["width"], frame)
            let doubled: (JSONValue?) -> JSONValue? = { if case .number(let n)? = $0 { .number(n * 2) } else { nil } }
            var words: String?
            switch word(s["tool"]) {
            case "rect": words = "A box at \(at2(s["x"], s["y"])), \(pct(s["w"])) wide and \(pct(s["h"])) high\(tail)"
            case "ellipse": words = "An oval centred \(at2(s["cx"], s["cy"])), \(pct(doubled(s["rx"]))) wide and \(pct(doubled(s["ry"]))) high\(tail)"
            case "line": words = "A line from \(at2(s["x1"], s["y1"])) to \(at2(s["x2"], s["y2"]))\(tail)"
            case "arrow": words = "An arrow from \(at2(s["x1"], s["y1"])) to \(at2(s["x2"], s["y2"]))\(tail)"
            case "pen":
                // Every point, in order: Frame.io gets a straight line between each pair (frameio/map.ts), so the whole path is what goes.
                let points: [String] = if case .array(let list)? = s["points"] {
                    list.map { point in
                        guard case .array(let xy) = point else { return at2(nil, nil) }
                        return at2(xy.count > 0 ? xy[0] : nil, xy.count > 1 ? xy[1] : nil)
                    }
                } else { [] }
                if points.count == 1 {
                    words = "A single point at \(points[0]), which Frame.io does not draw\(tail)"
                } else if points.count > 1 {
                    words = "A drawn line through \(points.joined(separator: "; "))\(tail)"
                }
            default: break
            }
            if let words { rows.append(("Mark", words)) }
        }
        return rows
    }

    private nonisolated static let access = ["reader": "Can view", "commenter": "Can comment", "writer": "Can edit"]
    /// A held change's line (the desktop's `rowWords`): the summary after the file's own name, which may hold ": "
    /// itself, its count first when there are several.
    nonisolated static func changeLine(_ item: OutboxItem) -> String? {
        guard case .object(let o)? = item.payload, case .string(let name)? = o["name"], let at = item.summary.range(of: " in \(name): ") else { return splitSummary(item.summary).about }
        let about = String(item.summary[at.upperBound...])
        guard case .array(let edits)? = o["edits"], edits.count > 1 else { return about }
        // the first change's own reach ("3 boxes, ") is the detail's, not the line's beside the count
        let first = about.replacingOccurrences(of: #" and \d+ more$"#, with: "", options: .regularExpression).replacingOccurrences(of: #"^\d+ (boxes|places), "#, with: "", options: .regularExpression)
        return "\(edits.count) changes: \(first)"
    }

    private nonisolated static let editApp = ["word": "Word", "powerpoint": "PowerPoint", "doc": "Google Docs", "slides": "Google Slides"]

    /// Each change as he approves it, in full and in one grammar (the desktop's `editRows`): where, when it is
    /// not the whole file once (a box's slide, or how many places or boxes the words stand in), then Replace and
    /// With, or Take out. Words of spaces alone are quoted with their escapes, so they never read as nothing.
    nonisolated static func editRows(_ edits: [JSONValue], places: JSONValue? = nil) -> (rows: [(String, String)], starts: [Int]) {
        var rows: [(String, String)] = []
        var starts: [Int] = []
        // nothing to see (spaces, breaks, a zero-width space): its escapes
        let shown = { (v: String) in String(String.UnicodeScalarView(v.unicodeScalars.filter { $0.properties.generalCategory != .format })).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? exactQuote(v) : v }
        // What reads alike on screen: spaces squeezed, characters that cannot be seen dropped (the desktop's `looksAlike`).
        let seen = { (v: String) in String(String.UnicodeScalarView(v.unicodeScalars.filter { $0.properties.generalCategory != .format })).split(whereSeparator: { $0.isWhitespace }).joined(separator: " ") }
        let count: Double? = if case .number(let n)? = places { n } else { nil }
        for case .object(let e) in edits {
            // Every change is a group of its own, apart from the rows above it and the change before.
            let start = rows.count
            let from: String
            var to: String?
            if case .string(let find)? = e["find"] {
                from = find
                if case .string(let r)? = e["replace"] { to = r }
                let boxes: Double? = if case .number(let n)? = e["boxes"] { n } else { nil }
                let on: [Int] = if case .array(let a)? = e["on"] { a.compactMap { if case .number(let n) = $0 { Int(n) } else { nil } } } else { [] }
                // Where: a Doc's sentence the words stand in, the slides a replace-all reaches, or how many places.
                // judged on the whole sentence, shown cut: a long replace never shows its own words twice
                let within: String? = if case .string(let w)? = e["within"], !w.isEmpty { w } else { nil }
                if let within, addsWords(sentenceOf(within, find), find) { rows.append(("Where", sentenceAround(within, find))) }
                else if !on.isEmpty {
                    // a deck's replace by its slides, and how far it reaches in places, as both apps count them
                    let spots: Double? = if case .number(let n)? = e["count"] { n } else { nil }
                    let many = spots ?? count ?? boxes
                    rows.append(("Where", (many ?? 1) > 1 ? "\(Int(many!)) places on \(slidesWords(on))" : (on.count == 1 ? "Slide \(on[0])" : "S" + slidesWords(on).dropFirst())))
                }
                else if let many = boxes ?? count, many > 1 { rows.append(("Where", "\(Int(many)) \(boxes != nil ? "boxes" : "places")")) }
            } else if case .string? = e["shape"] {
                from = if case .string(let w)? = e["was"] { w } else { "" }
                if case .string(let t)? = e["text"] { to = t }
                if case .number(let n)? = e["slide"] { rows.append(("Where", "Slide \(Int(n))")) }
            } else {
                continue
            }
            starts.append(start)
            let alike = to.map { $0 != from && !$0.isEmpty && seen($0) == seen(from) } ?? false
            let say = { (v: String) in alike ? exactQuote(v) : shown(v) }
            if let to, !to.isEmpty { rows += [("Replace", say(from)), ("With", say(to))] } else { rows.append(("Take out", shown(from))) }
        }
        return (rows, starts)
    }

    /// Whether a sentence says more than the words it holds: two words at least beside them, past stops, quotes and
    /// brackets (the desktop's `addsWords`).
    nonisolated static func addsWords(_ sentence: String, _ words: String) -> Bool {
        // two words at least beside the change: stops, quotes, brackets and a cut's "…" are not words
        let trimmed = words.trimmingCharacters(in: .whitespaces)
        let rest = trimmed.isEmpty ? sentence : sentence.range(of: trimmed).map { sentence.replacingCharacters(in: $0, with: " ") } ?? sentence
        let quiet: Set<Character> = [".", "!", "?", ",", ";", ":", "\"", "'", "(", ")", "[", "]", "\u{2018}", "\u{2019}", "\u{201C}", "\u{201D}", "\u{2026}"]
        let words = rest.map { quiet.contains($0) ? " " : $0 }.split(whereSeparator: { $0.isWhitespace }).filter { $0.contains { $0.isLetter || $0.isNumber } }
        return words.count >= 2
    }


    /// "slide 4", "slides 2 and 5", "slides 1, 3 and 6" (the desktop's `slidesWords`).
    nonisolated static func slidesWords(_ on: [Int]) -> String {
        on.count == 1 ? "slide \(on[0])" : "slides \(on.dropLast().map(String.init).joined(separator: ", ")) and \(on.last!)"
    }

    /// The sentence of a paragraph that holds the words, whole (the desktop's `sentenceOf`): it starts after the last
    /// stop (and any closing quote or bracket) and space before them, and ends at the first stop with a space or the
    /// paragraph's end after it, looking from the words' own last character.
    nonisolated static func sentenceOf(_ paragraph: String, _ words: String) -> String {
        let p = Array(paragraph)
        let w = Array(words)
        guard let hitRange = paragraph.range(of: words) else { return paragraph }
        let at = paragraph.distance(from: paragraph.startIndex, to: hitRange.lowerBound)
        let enders: Set<Character> = [".", "!", "?"]
        let closers: Set<Character> = ["\"", "'", "\u{2019}", "\u{201D}", ")", "]"]
        var start = 0
        var i = 0
        while i < at {
            if enders.contains(p[i]) {
                var j = i + 1
                while j < at, closers.contains(p[j]) { j += 1 }
                if j < at, p[j].isWhitespace {
                    while j < at, p[j].isWhitespace { j += 1 }
                    start = j
                }
            }
            i += 1
        }
        var end = p.count
        var k = at + Swift.max(0, w.count - 1)
        while k < p.count {
            if enders.contains(p[k]) {
                var j = k + 1
                while j < p.count, closers.contains(p[j]) { j += 1 }
                if j == p.count || p[j].isWhitespace { end = j; break }
            }
            k += 1
        }
        return String(p[start..<end]).trimmingCharacters(in: .whitespaces)
    }

    /// That sentence for the card (the desktop's `sentenceAround`): whole when it fits in `max` characters, else cut
    /// around the words at spaces within 20 characters, using the window's whole width. Words past 40 characters are
    /// shown as "[…]" in it, since Replace shows them in full below.
    nonisolated static func sentenceAround(_ paragraph: String, _ words: String, max: Int = 120) -> String {
        var text = paragraph.contains(words) ? sentenceOf(paragraph, words) : paragraph
        // where the words stand, kept through the "[…]": an earlier "[…]" of the text never moves the window
        let at = text.range(of: words).map { text.distance(from: text.startIndex, to: $0.lowerBound) } ?? 0
        var key = words
        // the first place the words stand, as "[…]" with the sentence's own spacing; a bare "…" only marks a cut
        if words.count > 40, let r = text.range(of: words) {
            text = text.replacingCharacters(in: r, with: "[\u{2026}]")
            key = "[\u{2026}]"
        }
        let s = Array(text)
        if s.count <= max { return text }
        var from = Swift.max(0, at - Swift.max(0, (max - key.count) / 2))
        var to = Swift.min(s.count, from + max)
        // near the end: the window moves back so it is used whole
        if to == s.count { from = Swift.max(0, to - max) }
        let space = { (i: Int) -> Int in var k = Swift.min(i, s.count - 1); while k >= 0, s[k] != " " { k -= 1 }; return k }
        if from > 0, space(from) >= 0, space(from) >= from - 20 { from = space(from) + 1 }
        if to < s.count, space(to) > from, space(to) >= to - 20 { to = space(to) }
        return (from > 0 ? "\u{2026}" : "") + String(s[from..<to]).trimmingCharacters(in: .whitespaces) + (to < s.count ? "\u{2026}" : "")
    }

    private nonisolated static func word(_ value: JSONValue?) -> String? {
        guard case .string(let s)? = value else { return nil }
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }

    /// "700 MB", "1.5 MB": whole from 100 MB, one place below (the desktop's `megabytes`, in MiB).
    nonisolated static func megabytes(_ bytes: Double) -> String {
        let mb = bytes / (1024 * 1024)
        return String(format: bytes >= 100 * 1024 * 1024 ? "%.0f MB" : "%.1f MB", mb)
    }
}
