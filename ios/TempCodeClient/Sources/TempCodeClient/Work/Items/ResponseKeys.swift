import Foundation

/// Stable keys for rows that carry no id of their own (a form's responses, newest first).
public enum ResponseKeys {
    /// A key per row from its content; the same row again gets "#2", "#3", so keys stay unique, and a row keeps its
    /// key when another is added above it.
    public static func of(_ rows: [[String]]) -> [String] {
        var seen: [String: Int] = [:]
        return rows.map { row in
            let base = row.joined(separator: "\u{1F}")
            let n = (seen[base] ?? 0) + 1
            seen[base] = n
            return n == 1 ? base : "\(base)#\(n)"
        }
    }
}
