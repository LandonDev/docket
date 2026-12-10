import Foundation

/// Work's date formatters, made once per form and kept. A `DateFormatter` costs tens of microseconds to make and a
/// localized template lookup more again; Today, the Outbox, the digest and the review once made one per row (or
/// per comparison inside a sort). Formatting with a kept formatter is thread-safe, so the cache is shared by every
/// actor behind a lock.
public enum WorkFormatters {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var dates: [String: DateFormatter] = [:]

    /// A formatter for a localized template ("EEEMMMd", "jmm"), keyed by template, locale and time zone.
    public nonisolated static func template(_ template: String, locale: Locale = .current, timeZone: TimeZone = .current, calendar: Calendar? = nil) -> DateFormatter {
        let cal = calendar ?? Calendar(identifier: .gregorian)
        let key = "t|\(template)|\(locale.identifier)|\(timeZone.identifier)|\(cal.identifier)"
        return kept(key) {
            let f = DateFormatter()
            f.calendar = cal
            f.locale = locale
            f.timeZone = timeZone
            f.setLocalizedDateFormatFromTemplate(template)
            return f
        }
    }

    /// A formatter for a fixed pattern ("yyyy-MM-dd"), in en_US_POSIX and the gregorian calendar.
    public nonisolated static func fixed(_ pattern: String, timeZone: TimeZone = .current) -> DateFormatter {
        kept("f|\(pattern)|\(timeZone.identifier)") {
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.calendar = Calendar(identifier: .gregorian)
            f.timeZone = timeZone
            f.dateFormat = pattern
            return f
        }
    }

    /// An ISO 8601 time, with or without fractions of a second ("2026-11-20T14:00:00.250-05:00").
    public nonisolated static func iso(_ text: String) -> Date? {
        if let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
        return try? Date(text, strategy: Date.ISO8601FormatStyle())
    }

    private nonisolated static func kept(_ key: String, _ make: () -> DateFormatter) -> DateFormatter {
        lock.lock()
        defer { lock.unlock() }
        if let f = dates[key] { return f }
        // A few dozen forms at most; a bound keeps a stray caller from growing it without end.
        if dates.count > 256 { dates.removeAll() }
        let f = make()
        dates[key] = f
        return f
    }
}
