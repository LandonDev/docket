import Foundation

// A sister's answer as the phone draws it (docs/agents/sister.md "Her
// answers", "What she cannot leak"): one piece of markdown. A page she drew
// from the app's parts becomes its words and tables; the words she would have
// him send the master are left out, since the phone sends nothing for her.
// What she read could have put any address in her words, so none is a link
// and no picture is fetched: an address stays, as plain code. Pure.
public enum SisterAnswer {
    /// Her markdown, safe to draw. `titleOf` names a thread she mentions by its id.
    public static func markdown(_ text: String, ended: Bool, titleOf: (String) -> String? = { _ in nil }) -> String {
        var out: [String] = []
        var fence: String?
        var part: (kind: String, body: [String])?
        for line in text.components(separatedBy: "\n") {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if let open = part {
                guard trimmed == "```" else { part?.body.append(line); continue }
                part = nil
                if open.kind == "page" { out.append(page(open.body.joined(separator: "\n"))) }
            } else if let open = fence {
                out.append(line)
                if trimmed.hasPrefix(open), trimmed.allSatisfy({ $0 == "`" || $0 == "~" }) { fence = nil }
            } else if trimmed == "```page" || trimmed == "```tell" {
                part = (String(trimmed.dropFirst(3)), [])
            } else {
                if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") { fence = String(trimmed.prefix(3)) }
                out.append(line)
            }
        }
        // A page cut short is shown as what it is; one still coming is not shown yet.
        if let part, ended, part.kind == "page" { out.append(page(part.body.joined(separator: "\n"))) }
        return named(plain(out.joined(separator: "\n")), titleOf).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: a page of hers, as words

    static func page(_ raw: String) -> String {
        guard let data = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any], let title = data["title"] as? String, let parts = data["parts"] as? [Any] else {
            return "```json\n\(raw)\n```"
        }
        return (["## \(title)"] + parts.compactMap(part)).joined(separator: "\n\n")
    }

    private static func cell(_ value: Any?) -> String {
        switch value {
        case let words as String: words
        case let number as NSNumber: number.doubleValue.formatted()
        default: ""
        }
    }

    private static func part(_ value: Any) -> String? {
        if let words = value as? String { return words }
        guard let part = value as? [String: Any] else { return nil }
        if let heading = part["heading"] as? String {
            return ["### \(heading)", part["detail"] as? String].compactMap { $0 }.joined(separator: "\n\n")
        }
        if let table = part["table"] as? [String: Any], let columns = table["columns"] as? [Any], let rows = table["rows"] as? [[Any]] {
            let line = { (cells: [Any]) in "| \(cells.map { cell($0).replacingOccurrences(of: "|", with: "\\|") }.joined(separator: " | ")) |" }
            return ([line(columns), "|\(String(repeating: " --- |", count: columns.count))"] + rows.map(line)).joined(separator: "\n")
        }
        let unit = part["unit"] as? String
        let pairs: [String]? = if let scores = part["scores"] as? [[String: Any]] {
            scores.map { score in "- **\(cell(score["value"]))** \(cell(score["label"]))\((score["note"] as? String).map { ", \($0)" } ?? "")" }
        } else if let bars = part["bars"] as? [[Any]] {
            bars.map { bar in "- \(cell(bar.first)): \(cell(bar.dropFirst().first))\(unit.map { " \($0)" } ?? "")" }
        } else if let rows = (part["facts"] ?? part["timeline"]) as? [[Any]] {
            rows.map { row in "- \(cell(row.first)): \(row.dropFirst().map(cell).joined(separator: ", "))" }
        } else {
            nil
        }
        return pairs?.joined(separator: "\n")
    }

    // MARK: no picture, no link (markdown.ts)

    static func plain(_ text: String) -> String {
        outsideCode(outsideCode(text) { words in
            var out = words
            out = out.replacing(#/!\[([^\]]*)\]\(([^)\s]*)[^)]*\)/#) { match in match.1.isEmpty ? "`\(match.2)`" : "\(match.1) `\(match.2)`" }
            out = out.replacing(#/!\[([^\]]*)\]\[[^\]]*\]/#) { match in String(match.1) }
            out = out.replacing(#/\[([^\]]+)\]\(([^)\s]*)[^)]*\)/#) { match in "\(match.1) (`\(match.2)`)" }
            out = out.replacing(#/(?m)^[ \t]*\[[^\]]+\]:[ \t]*\S+.*$/#, with: "")
            out = out.replacing(#/<((?:https?|ftp|wss?):[^>\s]+)>/#.ignoresCase()) { match in "`\(match.1)`" }
            // Her h1 reads as an h2: nothing in an answer stands at the level of his question.
            return out.replacing(#/(?m)^([ \t]{0,3})#(?=[ \t])/#) { match in "\(match.1)##" }
        }) { words in
            words.replacing(#/\b(?:(?:https?|ftp|wss?):\/\/|www\.)[^\s<>()`]+/#.ignoresCase()) { match in "`\(match.0)`" }
        }
    }

    /// `change` over the words outside code: nothing in a fence or a span is drawn as a picture or a link.
    private static func outsideCode(_ text: String, _ change: (String) -> String) -> String {
        var out = ""
        var at = text.startIndex
        for match in text.matches(of: #/```[\s\S]*?(?:```|$)|`[^`\n]*`/#) {
            out += change(String(text[at..<match.range.lowerBound])) + text[match.range]
            at = match.range.upperBound
        }
        return out + change(String(text[at...]))
    }

    private static func named(_ text: String, _ titleOf: (String) -> String?) -> String {
        text.replacing(#/@thread:(?:env_[A-Za-z0-9_-]{22}:)?([A-Za-z0-9_-]{6,})/#) { match in titleOf(String(match.1)) ?? "a thread" }
    }
}
