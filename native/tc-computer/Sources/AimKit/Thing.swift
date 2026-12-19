import AXText
import ComputerProtocol
import Foundation

/// What is known of a marked thing. A fact not known stays nil: never guessed (§32.5).
public struct ThingFacts: Hashable, Sendable {
    public var role: String?
    public var subrole: String?
    /// the first non-empty of title, description, placeholder; never a typed value
    public var name: String?
    /// the names of up to three things it sits in, nearest first
    public var path: [String]
    public var url: String?
    public var domId: String?
    public var classes: [String]

    public init(role: String? = nil, subrole: String? = nil, name: String? = nil, path: [String] = [], url: String? = nil, domId: String? = nil, classes: [String] = []) {
        self.role = role
        self.subrole = subrole
        self.name = name
        self.path = path
        self.url = url
        self.domId = domId
        self.classes = classes
    }

    /// The same facts with everything a secure field may not say dropped (`mayName`).
    public var named: ThingFacts {
        guard !mayName(role: role, subrole: subrole) else { return self }
        return ThingFacts(role: role, subrole: subrole, path: path, url: url)
    }
}

/// The one line a person reads for a mark (§32.5).
public enum WhatLine {
    public static let nameCut = 80

    /// `button "Book a mooring"`; `a password field`; an area with nothing known says its size and place.
    public static func of(_ facts: ThingFacts?, frame: Rect) -> String {
        guard let facts, let role = facts.role else { return area(frame) }
        guard mayName(role: role, subrole: facts.subrole) else { return "a password field" }
        let word = Facts.roleWord(role, facts.subrole)
        guard let name = facts.name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return word }
        let quoted = String(name.prefix(nameCut)).replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
        return "\(word) \"\(quoted)\""
    }

    /// `area 240 × 96 at 1136, 318 · picture only`
    public static func area(_ r: Rect) -> String {
        "area \(Int(r.w.rounded())) × \(Int(r.h.rounded())) at \(Int(r.x.rounded())), \(Int(r.y.rounded())) · picture only"
    }

    /// `in "Settings" › "General"`, nearest last as a person reads a path; nil with nothing known.
    public static func whereLine(_ facts: ThingFacts?, app: String?, window: String?) -> String? {
        var parts: [String] = []
        if let app, !app.isEmpty { parts.append(app) }
        if let window, !window.isEmpty, window != app { parts.append("\"\(window.prefix(nameCut))\"") }
        if let facts, mayName(role: facts.role, subrole: facts.subrole) {
            parts += facts.path.reversed().map { "\"\($0.prefix(nameCut))\"" }
        }
        if let url = facts?.url { parts.append(url) }
        return parts.isEmpty ? nil : parts.joined(separator: " › ")
    }
}

/// The frozen picture and the live app drift apart when a window moves after the freeze (§32.4): a thing whose
/// window no longer sits where the picture shows it becomes an area mark of what was drawn.
public enum Drift {
    public static let tolerance = 1.0

    public static func keepsThing(frozen: Rect, live: Rect?) -> Bool {
        guard let live else { return false }
        return abs(frozen.x - live.x) <= tolerance && abs(frozen.y - live.y) <= tolerance
            && abs(frozen.w - live.w) <= tolerance && abs(frozen.h - live.h) <= tolerance
    }
}
