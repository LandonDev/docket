@testable import AXText
import ComputerProtocol
import Foundation
import Testing

/// src/main/server/computer/fixtures/diff/*.json, read in place: the same table diff.test.ts holds
/// src/shared/computer/diff.ts (the browser's port of this diff) to.
enum DiffTable {
    struct Expect: Decodable, Sendable {
        var kind: String
        var reason: String?
        var text: String?
    }

    struct Case: Decodable, Sendable, CustomTestStringConvertible {
        var name: String
        var prev: String?
        var next: String
        var navigated: Bool?
        var expect: Expect
        var testDescription: String { name }
    }

    static let dir = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("src/main/server/computer/fixtures/diff")

    static func cases() -> [Case] {
        let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
            .compactMap { try? JSONDecoder().decode(Case.self, from: Data(contentsOf: $0)) }
    }
}

/// A full observation's text back into the rows `Diff` reads. The diff compares an element by its
/// `Compare` and prints it by `Facts.body`; a line's whole body as its role gives both exactly, so
/// nothing here parses names, values or states. Element, range, summary and truncation lines only:
/// what the fixtures hold.
enum TextLayout {
    static func string(_ quoted: Substring) -> String {
        (try? JSONDecoder().decode(String.self, from: Data(quoted.utf8))) ?? ""
    }

    static func match(_ pattern: String, _ s: String) -> [Substring]? {
        guard let m = try? NSRegularExpression(pattern: pattern).firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        return (0..<m.numberOfRanges).map { Range(m.range(at: $0), in: s).map { s[$0] } ?? "" }
    }

    static func facts(_ role: String) -> ElementFacts {
        ElementFacts(line: LineFacts(role: role), rawName: nil, nameSource: nil, rawValue: nil, fullValue: nil, valueTotal: 0, valueHash: 0,
                     hasRoleDefault: false, cls: .other)
    }

    static func read(_ text: String, windowID: Int) -> Rendered {
        var lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        let head = lines.removeFirst().components(separatedBy: " · ")
        let size = match(#"^(\d+)×(\d+)$"#, head[2])!
        var header = HeaderFacts()
        for part in head.dropFirst(3) {
            if let f = match(#"^focused \[(\d+)\]$"#, part) { header.focused = Int(f[1]) }
            header.loading = header.loading || part == ObservationTables.headerLoading
            header.notDrawn = header.notDrawn || part == ObservationTables.headerNotDrawn
            header.thin = header.thin || part == ObservationTables.headerThin
        }
        var others: [OtherWindow] = []
        if let o = lines.first, o.hasPrefix(ObservationTables.otherWindowsPrefix) {
            lines.removeFirst()
            let pattern = try! NSRegularExpression(pattern: #"("(?:[^"\\]|\\.)*")( minimized| other Space)?"#)
            for m in pattern.matches(in: o, range: NSRange(o.startIndex..., in: o)) {
                let title = string(o[Range(m.range(at: 1), in: o)!])
                let tail = Range(m.range(at: 2), in: o).map { String(o[$0]) } ?? ""
                others.append(OtherWindow(title: title, minimized: tail == " minimized", otherSpace: tail == " other Space"))
            }
        }

        var rows: [Row] = []
        var depth: [Int] = []
        var stack: [Int] = []
        var footer: String?
        var geometry = false
        for line in lines {
            if line.hasPrefix("(truncated: ") {
                footer = line
                continue
            }
            let body = line.drop { $0 == " " }
            let d = (line.count - body.count) / 2
            let parent = d == 0 ? nil : stack[d - 1]
            func row(_ kind: Row.Kind, index: Int = 0, last: Int = 0, facts: LineFacts = LineFacts(role: ""), frame: Rect? = nil,
                     hidden: Hidden = Hidden(), compares: [Compare] = []) -> Row {
                Row(kind: kind, index: index, last: last, parent: parent, end: 0, facts: facts, fullName: nil, fullValue: nil, valueTotal: 0,
                    nameLimit: ComputerDefaults.ObservationText.nameMaxChars, valueLimit: ComputerDefaults.ObservationText.valueMaxChars,
                    frame: frame, hidden: hidden, cls: .other, isList: false, compares: compares)
            }
            if let m = match(#"^\[(\d+)\]–\[(\d+)\] \d+ × (.+)$"#, String(body)) {
                let first = Int(m[1])!, last = Int(m[2])!
                rows.append(row(.range, index: first, last: last, facts: LineFacts(role: String(m[3])),
                                compares: (first...last).map { _ in Compare(facts(String(m[3]))) }))
            } else if let m = match(#"^\[(\d+)\] (.*?)(?: @(-?\d+),(-?\d+) (\d+)×(\d+))?$"#, String(body)) {
                let frame = m[3].isEmpty ? nil : Rect(x: Double(m[3])!, y: Double(m[4])!, w: Double(m[5])!, h: Double(m[6])!)
                geometry = geometry || frame != nil
                stack = Array(stack.prefix(d)) + [rows.count]
                rows.append(row(.element, index: Int(m[1])!, facts: LineFacts(role: String(m[2])), frame: frame, compares: [Compare(facts(String(m[2])))]))
            } else if let m = match(#"^… (?:(\d+) more below)?(?:, )?(?:(\d+)(?: more)? above)?$"#, String(body)) {
                rows.append(row(.more, hidden: Hidden(above: Int(m[2]) ?? 0, below: Int(m[1]) ?? 0)))
            } else {
                Issue.record("a line the fixture bridge does not read: \(line)")
            }
            depth.append(d)
        }
        for r in rows.indices {
            rows[r].end = (r + 1..<rows.count).first { depth[$0] <= depth[r] } ?? rows.count
        }
        let layout = Layout(rows: rows, app: string(head[0].dropFirst(4)), title: string(head[1].dropFirst(7)), others: others, document: nil,
                            space: CoordinateSpace(width: Int(size[1])!, height: Int(size[2])!, scale: 1),
                            windowFrame: Rect(x: 0, y: 0, w: Double(size[1])!, h: Double(size[2])!), geometry: geometry)
        let base = Diff.base(layout, structure: [:], footer: footer, windowID: windowID, fullBytes: text.utf8.count)
        return Rendered(layout: layout, header: header, text: text, footer: footer, omitted: 0, base: base)
    }
}

@Suite struct DiffFixtureTests {
    @Test func theTableIsThere() {
        #expect(DiffTable.cases().count >= 8)
    }

    @Test func theBridgeGivesTheTextBack() {
        for c in DiffTable.cases() {
            let r = TextLayout.read(c.next, windowID: 1)
            #expect(r.layout.text(r.header, footer: r.footer) == c.next, "\(c.name)")
        }
    }

    @Test(arguments: DiffTable.cases())
    func eachCaseAnswersAsTheBrowsersDoes(_ c: DiffTable.Case) {
        // no base, or a page that navigated: the builder answers full before any diff (`reason = base == nil ? .first : nil`)
        guard let prev = c.prev, c.navigated != true else {
            #expect(c.expect.kind == "full" && c.expect.reason == FullReason.first.rawValue)
            return
        }
        var now = TextLayout.read(c.next, windowID: 1)
        switch Diff.compute(base: TextLayout.read(prev, windowID: 1).base, now: now, moved: false, reordered: false) {
        case .unchanged:
            now.header.change = .unchanged
            #expect(c.expect.kind == "unchanged")
            #expect(now.layout.header(now.header) == c.expect.text)
        case .diff(let text):
            #expect(c.expect.kind == "diff")
            #expect(text == c.expect.text)
        case .full(let why):
            #expect(c.expect.kind == "full")
            #expect(why.rawValue == c.expect.reason)
        }
    }
}
