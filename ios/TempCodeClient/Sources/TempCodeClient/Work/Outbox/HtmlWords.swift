import Foundation

/// An html body as the words a person reads (the desktop's `htmlWords`,
/// work/outbox/model.ts): every link keeps its target beside its words and
/// every image, background included, its source, so nothing in the html hides
/// from the one who approves it. Plain text out. Used for a LifeOS reply's
/// `quote`, the answered mail that goes under his words.
public enum HtmlWords {
    public nonisolated static func of(_ raw: String) -> String {
        let html = quotedTagsSafe(raw)
        // A background goes with the mail as surely as an <img>: named before the tags go,
        // read through character references and CSS escapes as the mail's reader will.
        let plain = cssUnescape(decode(html))
        var backgrounds: [String] = []
        for m in matches(Pattern.backgroundAttr, in: plain) { backgrounds.append(m.firstGroup.trimmingCharacters(in: .whitespaces)) }
        for m in matches(Pattern.cssUrl, in: plain) { backgrounds.append(m.firstGroup.trimmingCharacters(in: .whitespaces)) }

        // A <head>'s content stays: the outgoing html keeps it and a browser shows a <p> found there. Only what
        // never shows (script, style, the title) goes, named whole: the name ends at a space, a slash or the tag's
        // end, so `<title-note>` or `<style-x>` is no title or style and its words read.
        var out = replace(Pattern.hidden, in: html) { _ in "" }
        out = replace(Pattern.comment, in: out) { _ in "" }
        out = replace(Pattern.img, in: out) { m in
            let src = decode(attr(m.whole, "src") ?? "").trimmingCharacters(in: .whitespaces)
            let alt = decode(attr(m.whole, "alt") ?? "").trimmingCharacters(in: .whitespaces)
            return "[image\(alt.isEmpty ? "" : " \(alt)")\(src.isEmpty ? "" : ": \(src)")]"
        }
        // A link's words run to its own close, never across another link's start: an unclosed one before
        // it is named where it stands by the rule below, and the inner one keeps its own target.
        out = replace(Pattern.link, in: out) { m in
            let open = m.whole.firstIndex(of: ">").map { String(m.whole[...$0]) } ?? m.whole
            let href = decode(attr(open, "href") ?? "").trimmingCharacters(in: .whitespaces)
            let words = decode(replace(Pattern.tag, in: m.groups[0] ?? "") { _ in "" }).trimmingCharacters(in: .whitespacesAndNewlines)
            if href.isEmpty || href == words || href == "mailto:\(words)" { return words.isEmpty ? href : words }
            return words.isEmpty ? href : "\(words) (\(href))"
        }
        // A link the html never closes still goes where it points: named where it stands.
        out = replace(Pattern.linkOpen, in: out) { m in
            let href = decode(attr(m.whole, "href") ?? "").trimmingCharacters(in: .whitespaces)
            return href.isEmpty ? "" : "[link: \(href)] "
        }
        out = replace(Pattern.br, in: out) { _ in "\n" }
        out = replace(Pattern.li, in: out) { _ in "\n- " }
        out = replace(Pattern.blockEnd, in: out) { _ in "\n\n" }
        out = replace(Pattern.rowEnd, in: out) { _ in "\n" }
        out = replace(Pattern.tag, in: out) { _ in "" }
        var text = decode(out)
            .components(separatedBy: "\n")
            .map { line in replace(Pattern.trailingSpace, in: line) { _ in "" } }
            .joined(separator: "\n")
        text = replace(Pattern.blankRuns, in: text) { _ in "\n\n" }.trimmingCharacters(in: .whitespacesAndNewlines)
        var seen = Set<String>()
        for url in backgrounds where !url.isEmpty && seen.insert(url).inserted { text += "\n[background image: \(url)]" }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private nonisolated static let entities: [String: String] = [
        "amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": " ", "lpar": "(", "rpar": ")", "colon": ":", "sol": "/", "bsol": "\\",
        "semi": ";", "comma": ",", "period": ".", "lowbar": "_", "num": "#", "excl": "!", "quest": "?", "equals": "=", "plus": "+", "percnt": "%",
        "lsqb": "[", "rsqb": "]", "lcub": "{", "rcub": "}", "hyphen": "-", "dash": "-", "Tab": "\t", "NewLine": "\n",
    ]

    /// Character references; a numeric one needs no semicolon, as HTML reads it.
    nonisolated static func decode(_ s: String) -> String {
        replace(Pattern.reference, in: s) { m in
            var e = m.groups[0] ?? ""
            if e.hasSuffix(";") { e.removeLast() }
            if e.hasPrefix("#") {
                let hex = e.dropFirst().first.map { $0 == "x" || $0 == "X" } ?? false
                let n = hex ? UInt32(e.dropFirst(2), radix: 16) : UInt32(e.dropFirst())
                guard let n, n > 0, n < 0x110000, let scalar = Unicode.Scalar(n) else { return m.whole }
                return String(Character(scalar))
            }
            return entities[e] ?? entities[e.lowercased()] ?? m.whole
        }
    }

    /// CSS's own escapes, `\72` and `\r`, read as the characters they stand for.
    nonisolated static func cssUnescape(_ s: String) -> String {
        replace(Pattern.cssEscape, in: s) { m in
            if let ch = m.groups[1] { return ch }
            guard let n = UInt32(m.groups[0] ?? "", radix: 16), n > 0, n < 0x110000, let scalar = Unicode.Scalar(n) else { return "" }
            return String(Character(scalar))
        }
    }

    /// A tag's quoted values with their `<` and `>` written as references, so a tag is read whole
    /// wherever its quotes put them (`<a title="><span" href=…>`), as HTML reads it (the desktop's
    /// `quotedTagsSafe`). Text outside tags is left as it is.
    nonisolated static func quotedTagsSafe(_ html: String) -> String {
        let chars = Array(html)
        var out = ""
        var i = 0
        while i < chars.count {
            let c = chars[i]
            if c == "<", i + 1 < chars.count, chars[i + 1].isASCII, chars[i + 1].isLetter || chars[i + 1] == "/" || chars[i + 1] == "!" {
                var quote: Character?
                // the last character outside a value that was not a space: a quote opens a value only after `=`
                var last: Character = "<"
                var j = i + 1
                out.append("<")
                while j < chars.count {
                    let d = chars[j]
                    if let open = quote {
                        if d == open { quote = nil }
                        out += d == ">" ? "&gt;" : d == "<" ? "&lt;" : String(d)
                    } else if d == "\"" || d == "'" {
                        quote = last == "=" ? d : nil
                        out.append(d)
                    } else if d == ">" {
                        out.append(">")
                        break
                    } else {
                        out.append(d)
                        if !d.isWhitespace { last = d }
                    }
                    j += 1
                }
                i = j + 1
                continue
            }
            out.append(c)
            i += 1
        }
        return out
    }

    /// An attribute of a start tag, read as HTML reads it: names and values in order, a quoted value
    /// read whole, so a value holding text like ` href='…'` is never taken for an attribute of its own
    /// (the desktop's `attr`). Nil when absent.
    nonisolated static func attr(_ tag: String, _ name: String) -> String? {
        let body = replace(Pattern.tagEnd, in: replace(Pattern.tagName, in: tag) { _ in "" }) { _ in "" }
        for m in matches(Pattern.attribute, in: body) where !m.whole.isEmpty {
            if m.groups[0]?.lowercased() == name.lowercased() { return m.groups[1] ?? m.groups[2] ?? m.groups[3] ?? "" }
        }
        return nil
    }

    private struct Match {
        var whole: String
        var groups: [String?]
        var firstGroup: String { groups.lazy.compactMap { $0 }.first ?? "" }
    }

    /// Every pattern compiled once: a body once compiled about 15 of them afresh, plus one per line.
    /// All are read case-insensitively, as HTML is. `NSRegularExpression` is immutable and safe to share.
    private enum Pattern {
        static let backgroundAttr = compile(#"\sbackground\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#)
        static let cssUrl = compile(#"url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)"#)
        static let hidden = compile(#"<(script|style|title)(?=[\s/>])[\s\S]*?</\1\s*>"#)
        static let comment = compile(#"<!--[\s\S]*?-->"#)
        static let img = compile(#"<img\b[^>]*>"#)
        static let link = compile(#"<a\b[^>]*>((?:(?!<a\b)[\s\S])*?)</a\s*>"#)
        static let tag = compile("<[^>]*>")
        static let linkOpen = compile(#"<a\b[^>]*>"#)
        static let br = compile(#"<br\s*/?>"#)
        static let li = compile(#"<li\b[^>]*>"#)
        static let blockEnd = compile(#"</(p|h[1-6]|blockquote|pre|ul|ol|table)\s*>"#)
        static let rowEnd = compile(#"</(div|tr)\s*>"#)
        static let trailingSpace = compile(#"[ \t]+$"#)
        static let blankRuns = compile(#"\n{3,}"#)
        static let reference = compile("&(#x[0-9a-f]+;?|#[0-9]+;?|[a-z]+;)")
        static let cssEscape = compile(#"\\([0-9a-f]{1,6})\s?|\\([^\n0-9a-f])"#)
        static let tagEnd = compile(#"/?>$"#)
        static let tagName = compile(#"^<[^\s/>]+"#)
        static let attribute = compile(#"[\s/]*([^\s/>"'=]+)(?:\s*=\s*(?:"([^"]*)"?|'([^']*)'?|([^\s>]*)))?"#)

        private static func compile(_ pattern: String) -> NSRegularExpression? {
            try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive])
        }
    }

    private nonisolated static func match(_ r: NSTextCheckingResult, in s: String) -> Match {
        let ns = s as NSString
        let groups: [String?] = (1..<max(1, r.numberOfRanges)).map { i in
            let range = r.range(at: i)
            return range.location == NSNotFound ? nil : ns.substring(with: range)
        }
        return Match(whole: ns.substring(with: r.range), groups: groups)
    }

    private nonisolated static func matches(_ r: NSRegularExpression?, in s: String) -> [Match] {
        guard let r else { return [] }
        return r.matches(in: s, range: NSRange(location: 0, length: (s as NSString).length)).map { match($0, in: s) }
    }

    private nonisolated static func replace(_ r: NSRegularExpression?, in s: String, _ with: (Match) -> String) -> String {
        guard let r else { return s }
        let ns = s as NSString
        var out = ""
        var at = 0
        for found in r.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: at, length: found.range.location - at))
            out += with(match(found, in: s))
            at = found.range.location + found.range.length
        }
        return out + ns.substring(from: at)
    }
}
